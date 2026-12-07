import { serve } from '@hono/node-server';
import { createApp } from './app';
import { getAppSettings } from './db';

const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
const app = createApp();

serve(
  {
    fetch: app.fetch,
    port,
    hostname: host,
  },
  (info) => {
    const settings = getAppSettings();
    const baseUrl = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${info.port}`;
    console.log('');
    console.log('==============================================================');
    console.log('  Council Studio · 智策工坊 已启动');
    console.log(`  • Web / API 地址 : ${baseUrl}`);
    console.log(`  • Antigravity MCP: ${baseUrl}/mcp`);
    console.log(`  • 本地同步工作区 : ${settings.antigravityWorkspaceDir}`);
    console.log('  • 开箱演示引擎   : Demo Simulator (零 Key 即可运行完整协作)');
    console.log('==============================================================');
    console.log('');
  },
);
