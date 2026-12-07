import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { sanitizeLogText } from './crypto';
import { getAppSettings, getDb } from './db';
import { createHandoffsRouter, createMcpRouter } from './handoff/index';
import { createProjectsRouter } from './routes/projects';
import { createProvidersRouter } from './routes/providers';
import { createRolesRouter } from './routes/roles';
import { createRoomsRouter } from './routes/rooms';
import { createSettingsRouter } from './routes/settings';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveClientDistDir(): string {
  return path.resolve(process.cwd(), 'client', 'dist');
}

export function createApp(): Hono {
  // 确保 SQLite WAL 数据库与幂等种子数据就绪（若测试已初始化自定义 DB，直接复用）
  getDb();

  const app = new Hono();

  // 本地跨端口（Vite :5173 / Antigravity MCP 客户端）CORS 支持
  app.use(
    '/api/*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Last-Event-ID'],
    }),
  );
  app.use(
    '/mcp*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept', 'Mcp-Session-Id', 'Authorization'],
    }),
  );

  // 健康检查
  app.get('/api/health', (c) => {
    const settings = getAppSettings();
    return c.json({
      ok: true,
      name: 'Council Studio · 智策工坊',
      version: '0.1.0',
      antigravityWorkspaceDir: settings.antigravityWorkspaceDir,
      timestamp: new Date().toISOString(),
    });
  });

  // 挂载全部业务 REST 路由
  app.route('/api/providers', createProvidersRouter());
  app.route('/api/roles', createRolesRouter());
  app.route('/api/projects', createProjectsRouter());
  app.route('/api/rooms', createRoomsRouter());
  app.route('/api/settings', createSettingsRouter());

  // 挂载 @agent-bridge 实现的 Antigravity 交付包与内置 MCP Server
  app.route('/api/handoffs', createHandoffsRouter());
  app.route('/mcp', createMcpRouter());

  // API 与 MCP 404 显式 JSON 返回（绝不误落入前端 SPA fallback）
  app.all('/api/*', (c) => {
    return c.json({ error: `未找到 API 路由: ${c.req.path}`, code: 'NOT_FOUND' }, 404);
  });

  // 生产模式单进程静态托管 client/dist（含安全防目录穿越与 SPA fallback）
  app.get('*', (c) => {
    const distDir = resolveClientDistDir();
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      return c.text(
        'Council Studio API 正在运行。请执行 pnpm build 构建前端，或通过 pnpm dev 访问 http://localhost:5173',
        200,
      );
    }

    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    let decoded: string;
    try {
      decoded = decodeURIComponent(reqPath).replace(/^\/+/, '');
    } catch {
      return c.json({ error: '非法的请求路径编码', code: 'BAD_REQUEST' }, 400);
    }
    const candidate = path.resolve(distDir, decoded);
    const rel = path.relative(distDir, candidate);
    const isWithinDist =
      rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);

    // 防止路径穿越与同前缀兄弟目录绕过（如 /../../.master.key 或 client/dist-other）
    if (isWithinDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase();
      const mime = MIME_MAP[ext] || 'application/octet-stream';
      const content = fs.readFileSync(candidate);
      return new Response(content, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
        },
      });
    }

    const html = fs.readFileSync(indexHtmlPath);
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  });

  // 全局异常拦截与密钥日志脱敏
  app.onError((err, c) => {
    const safeMsg = sanitizeLogText(err instanceof Error ? err.message : String(err));
    console.error(`[server-error] ${c.req.method} ${c.req.path}: ${safeMsg}`);
    return c.json(
      {
        error: safeMsg || '服务器内部错误',
        code: 'INTERNAL_ERROR',
      },
      500,
    );
  });

  return app;
}
