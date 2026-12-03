#!/usr/bin/env node
// 把 wrangler.jsonc 里的 database_id 替换成指定值（CI 用，幂等）
// 用法: node scripts/patch-d1-id.mjs <database_id>
import { readFileSync, writeFileSync } from 'node:fs'

const id = (process.argv[2] || '').trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

if (!UUID.test(id)) {
  console.error('用法: node scripts/patch-d1-id.mjs <database_id>')
  console.error(`收到的值不合法: ${JSON.stringify(id)}`)
  process.exit(1)
}

const file = 'wrangler.jsonc'
const src = readFileSync(file, 'utf8')
const re = /("database_id"\s*:\s*")[^"]*(")/

// 先确认字段存在，再看是否需要改动 —— 两者必须分开判断，
// 否则「传入值与现值相同」会被误判成「找不到字段」。
if (!re.test(src)) {
  console.error('未在 wrangler.jsonc 中找到 database_id 字段')
  process.exit(1)
}

const out = src.replace(re, `$1${id}$2`)

if (out === src) {
  console.log(`database_id 已是目标值，无需修改: ${id}`)
} else {
  writeFileSync(file, out)
  console.log(`database_id 已写入: ${id}`)
}
