#!/bin/sh
# cf-erp 一键部署到 Cloudflare（Workers + D1）
# 用法：CF_API_TOKEN=xxx CF_ACCOUNT_ID=yyy [ERP_ADMIN_PASSWORD=zzz] sh deploy-cf.sh
#
# 注意：src/auth.ts 的 sha256() 返回 **base64url**（43 字符），不是十六进制。
# 往 users 表写密码哈希时必须用 base64url，否则登录永远 401。
set -eu

: "${CF_API_TOKEN:?需要 CF_API_TOKEN}"
: "${CF_ACCOUNT_ID:?需要 CF_ACCOUNT_ID}"
ERP_ADMIN_PASSWORD="${ERP_ADMIN_PASSWORD:-admin123}"

export CLOUDFLARE_API_TOKEN="$CF_API_TOKEN"
export CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT_ID"

# 本环境默认 NPM_CONFIG_GLOBAL=true / NODE_ENV=production，会让 npx 装到全局并跳过 devDeps
run() { env -u NPM_CONFIG_GLOBAL -u NPM_CONFIG_PREFIX NODE_ENV=development "$@"; }
say() { printf '\n=== %s ===\n' "$1"; }
b64url() { python3 -c "import hashlib,base64,sys;print(base64.urlsafe_b64encode(hashlib.sha256(sys.argv[1].encode()).digest()).decode().rstrip('='))" "$1"; }

cd "$(dirname "$0")"

say "1/6 校验凭据"
run npx wrangler whoami 2>&1 | tail -6 || echo "（whoami 需要 User Details 权限，跳过）"

say "2/6 查找或创建 D1 数据库 cf-erp"
DB_ID=$(run npx wrangler d1 list --json 2>/dev/null | python3 -c '
import json,sys
try: data=json.load(sys.stdin)
except Exception: data=[]
for d in data:
    if d.get("name")=="cf-erp":
        print(d.get("uuid") or d.get("id") or ""); break
' 2>/dev/null || true)

if [ -z "${DB_ID:-}" ]; then
  echo "未找到同名库，创建中..."
  OUT=$(run npx wrangler d1 create cf-erp 2>&1) || { echo "$OUT"; exit 1; }
  DB_ID=$(printf '%s' "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
fi
[ -n "${DB_ID:-}" ] || { echo "拿不到 database_id，中止"; exit 1; }
echo "database_id = $DB_ID"

say "3/6 写入 wrangler.jsonc（database_id + 初始密码 vars）"
cp wrangler.jsonc "wrangler.jsonc.bak.$(date +%s)"
python3 - "$DB_ID" "$ERP_ADMIN_PASSWORD" <<'PY'
import re,sys,pathlib
db,pwd=sys.argv[1],sys.argv[2]
p=pathlib.Path("wrangler.jsonc"); s=p.read_text()
s=re.sub(r'("database_id"\s*:\s*")[^"]*(")', r'\g<1>'+db+r'\g<2>', s)
s=re.sub(r'("ADMIN_PASSWORD"\s*:\s*")[^"]*(")', r'\g<1>'+pwd+r'\g<2>', s)
p.write_text(s); print("database_id 与 ADMIN_PASSWORD 已写入")
PY

say "4/6 远程建表"
run npx wrangler d1 execute cf-erp --remote --file=src/schema.sql -y 2>&1 | tail -5

say "5/6 部署 Worker"
DEPLOY_OUT=$(run npx wrangler deploy 2>&1) || { echo "$DEPLOY_OUT"; exit 1; }
echo "$DEPLOY_OUT" | tail -12
URL=$(printf '%s' "$DEPLOY_OUT" | grep -oE 'https://[a-z0-9.-]+\.workers\.dev' | head -1)

say "6/6 同步管理员密码并验证"
# 首次请求会触发 ensureDefaultAdmin 播种，这里直接按 base64url 覆盖一次，保证幂等
HASH=$(b64url "$ERP_ADMIN_PASSWORD")
run npx wrangler d1 execute cf-erp --remote -y \
  --command "UPDATE users SET password='$HASH' WHERE username='admin'" 2>&1 | grep -E '"changes"' | head -1 || true

if [ -n "${URL:-}" ]; then
  echo "站点: $URL"
  printf 'health: '; curl -s --max-time 20 "$URL/api/health"; echo
  printf 'login : '
  curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 -X POST "$URL/api/login" \
    -H 'Content-Type: application/json' \
    -d "{\"username\":\"admin\",\"password\":\"$ERP_ADMIN_PASSWORD\"}"
fi
echo "完成。"
