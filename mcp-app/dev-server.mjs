#!/usr/bin/env node
// 开发用模拟宿主：在真实浏览器里端到端验证内联包与桥协议，不起 WorkBuddy 也能联调。
//
// 【怎么考虑】
// - 按规范当一回宿主：主端口供宿主页与存档 API；bundle 端口只出内联包 HTML——两个端口异源，
//   游戏面板因此跑在与宿主页不同的 origin 上（WorkBuddy 就是异源沙箱）。
// - 宿主页 mcp-app/dev-host.html 实现宿主侧协议：ui/initialize、resources/read、tools/call
//   （首次弹 confirm 模拟授权，可"始终允许"）、尺寸上报、全屏切换、代下载。
// - 零依赖：node:http + 现有 lib/，与 server.mjs 同一套配置来源（env / deployment.json）。
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadDeployment} from '../lib/deployment.mjs';
import {resolveFrontConfig} from '../lib/front-config.mjs';
import {resolveUiConfig} from '../lib/ui-config.mjs';
import {buildUiHtml} from '../lib/ui-bundle.mjs';
import {openStore} from './store.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const dataArg = args.indexOf('--data-dir');
const PORT = portArg >= 0 ? Number(args[portArg + 1]) : 8807;
const DATA_DIR = dataArg >= 0 ? args[dataArg + 1] : '/tmp/sib-dev-data';

const log = message => console.error('[sib-dev] ' + message);
const deployment = loadDeployment(process.env, {root});
const frontConfig = resolveFrontConfig(deployment.env);
const uiConfig = resolveUiConfig(deployment.env);
if (frontConfig.error) log(frontConfig.error + ': feature switches stay fully on.');
const hostScript = await readFile(path.join(root, 'mcp-app', 'fw-host.js'), 'utf8');
const bundle = await buildUiHtml({
  frontDir: path.join(root, 'browser'),
  config: frontConfig.config,
  ui: uiConfig.config,
  hostScript,
  version: 'dev',
});
const store = await openStore({filePath: path.join(DATA_DIR, 'saves', 'local-storage.json'), log});
log('bundle: ' + bundle.bytes + ' bytes, sha256 ' + bundle.sha256.slice(0, 12) + '…');
log('save file: ' + store.filePath);

function json(response, status, value) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(value));
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

// 主端口：宿主页 + 存档 API。宿主页把 /api/* 当作"本 server"的替身。
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1:' + PORT);
  try {
    if (url.pathname === '/dev-host.html') {
      const page = await readFile(path.join(root, 'mcp-app', 'dev-host.html'), 'utf8');
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      return response.end(page.replace(/__BUNDLE_PORT__/g, String(PORT + 1)));
    }
    if (url.pathname === '/api/load' && request.method === 'GET') return json(response, 200, await store.snapshot());
    if (url.pathname === '/api/save' && request.method === 'POST') {
      const outcome = await store.patch(await readBody(request));
      return json(response, 200, outcome);
    }
    return json(response, 404, {error: 'NOT_FOUND'});
  } catch (failure) {
    return json(response, 500, {error: 'INTERNAL', message: failure instanceof Error ? failure.message : String(failure)});
  }
}).listen(PORT, '127.0.0.1', () => {
  log('host page: http://127.0.0.1:' + PORT + '/dev-host.html');
});

// bundle 端口：只出内联包。异源是刻意的——游戏面板里的任何 fetch 都到不了主端口的 API。
createServer(async (request, response) => {
  response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(bundle.html);
}).listen(PORT + 1, '127.0.0.1', () => {
  log('bundle iframe: http://127.0.0.1:' + (PORT + 1) + '/bundle.html (cross-origin by design)');
});
