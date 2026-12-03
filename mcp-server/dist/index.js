#!/usr/bin/env node
/**
 * erp-mcp-server —— Cloud ERP（cf-erp 进销存）MCP 服务器
 *
 * 通过 MCP 协议向 AI Agent 暴露 ERP 全部功能：
 * 商品/库存、采购、销售、维修、往来单位、资金账户、报表、用户管理、备份与 WebDAV。
 *
 * 配置（环境变量）：
 *   ERP_BASE_URL   ERP 服务地址（如 https://your-erp.workers.dev 或 http://127.0.0.1:8787）【必需】
 *   ERP_USERNAME   登录用户名（默认 admin）
 *   ERP_PASSWORD   登录密码【必需】
 *
 * 传输：stdio（由 TeleAgent 等 MCP 客户端作为子进程拉起）
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerProductTools } from './tools/products.js';
import { registerPurchaseTools } from './tools/purchases.js';
import { registerSalesTools } from './tools/sales.js';
import { registerRepairTools } from './tools/repairs.js';
import { registerPartyTools } from './tools/parties.js';
import { registerAccountTools } from './tools/accounts.js';
import { registerReportTools } from './tools/reports.js';
import { registerUserTools } from './tools/users.js';
import { registerSystemTools } from './tools/system.js';
import { registerBackupTools } from './tools/backup.js';
import { ERP_BASE_URL, ERP_USERNAME, ERP_PASSWORD } from './client.js';
const server = new McpServer({ name: 'erp-mcp-server', version: '1.0.0' }, {
    instructions: 'Cloud ERP（cf-erp 进销存）操作工具集。登录与鉴权由服务器自动处理（使用配置的 ERP_BASE_URL/ERP_USERNAME/ERP_PASSWORD，会话过期自动重连）。写操作注意：①修改类接口（商品/往来单位/账户/用户/维修单等 PUT）多为全量替换语义，未传字段会被重置，改前先查详情、整体回传；②单据类（采购/销售/维修/资金）条件必填：已收/付款（paid>0）必须同时传 account_id；③收款 receipt 必须选客户、付款 payment 必须选供应商；④删除单据会自动全量重算，不可恢复。查询类工具支持 limit/日期范围过滤。',
});
registerProductTools(server);
registerPurchaseTools(server);
registerSalesTools(server);
registerRepairTools(server);
registerPartyTools(server);
registerAccountTools(server);
registerReportTools(server);
registerUserTools(server);
registerSystemTools(server);
registerBackupTools(server);
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    // stdio 模式下 stdout 保留给 JSON-RPC 协议，诊断信息一律走 stderr
    console.error('[erp-mcp-server] stdio 服务已启动');
    if (!ERP_BASE_URL) {
        console.error('[erp-mcp-server] ⚠ 未配置 ERP_BASE_URL 环境变量，请在 MCP 配置 env 中填写 ERP 服务地址');
    }
    else {
        console.error(`[erp-mcp-server] ERP 目标：${ERP_BASE_URL}（用户：${ERP_USERNAME}${ERP_PASSWORD ? '，已配置密码' : '，⚠ 未配置 ERP_PASSWORD'}）`);
    }
}
main().catch((err) => {
    console.error('[erp-mcp-server] 启动失败：', err);
    process.exit(1);
});
