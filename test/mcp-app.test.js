// MCP 应用（WorkBuddy 等 MCP Apps 宿主）守卫：插件清单自洽、协议行为正确、存档语义可靠。
// 这些是"装上即玩"的硬前提——清单漂移会让插件装不上，协议漂移会让面板渲染不出来。
import assert from 'node:assert/strict';
import {existsSync, readFileSync, statSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');
const repo = fileURLToPath(root);

test('WorkBuddy 插件清单：plugin.json / marketplace.json / .mcp.json / SKILL.md 自洽', () => {
  const plugin = JSON.parse(read('.codebuddy-plugin/plugin.json'));
  const market = JSON.parse(read('.codebuddy-plugin/marketplace.json'));
  const mcp = JSON.parse(read('.mcp.json'));
  const skill = read('skills/still-in-business/SKILL.md');

  assert.equal(plugin.name, 'still-in-business');
  assert.equal(plugin.category, 'mcp-app', '与内置 mcp-app 类插件同目录类别');
  const entry = market.plugins.find(p => p.name === plugin.name);
  assert.ok(entry, '市场清单必须收录本插件');
  assert.equal(entry.source, './', '本仓库即插件根：市场条目指向仓库根');
  assert.ok(existsSync(path.join(repo, '.codebuddy-plugin/plugin.json')), 'source=./ 必须能找到 plugin.json');

  const server = mcp.mcpServers[plugin.name];
  assert.ok(server, '.mcp.json 的服务键必须等于插件名');
  assert.equal(server.type, 'stdio');
  assert.match(server.command, /mcp-app\/bin\/run-node$/);
  assert.deepEqual(server.args, ['${CODEBUDDY_PLUGIN_ROOT}/mcp-app/server.mjs']);
  assert.equal(statSync(path.join(repo, 'mcp-app/bin/run-node')).mode & 0o111, 0o111, 'run-node 必须可执行');

  assert.match(skill, /^---\nname: still-in-business\n/);
  const description = /^description: (.+)$/m.exec(skill)?.[1] ?? '';
  assert.ok(description.length > 10 && description.length <= 1024, 'SKILL.md description 须在 WorkBuddy 限长内');
  assert.match(skill, /不要替玩家调用/, '保存工具的边界必须写进技能说明');
});

test('协议：initialize 协商、工具可见性、UI 资源格式、文本降级', async () => {
  const server = await import('../mcp-app/server.mjs');
  const app = await server.createMcpApp({dataDir: mkdtempSync(path.join(tmpdir(), 'sib-test-')), log: () => {}});
  const line = async value => JSON.parse(await app.handleLine(JSON.stringify(value)));

  const init = await line({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18'}});
  assert.equal(init.result.protocolVersion, '2025-06-18', '宿主要的版本在表内就原样回');
  assert.ok(init.result.instructions.length > 0, 'instructions 前 512 字符须自成一体（Codex 文档口径）');

  const tools = await line({jsonrpc: '2.0', id: 2, method: 'tools/list'}).then(r => r.result.tools);
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  assert.deepEqual(Object.keys(byName).sort(), ['get_status', 'open_game', 'save_local_storage']);
  assert.equal(byName.open_game._meta.ui.resourceUri, server.UI_URI, 'open_game 必须声明 UI 资源');
  assert.deepEqual(byName.save_local_storage._meta.ui.visibility, ['app'], '保存工具不得暴露给模型');
  assert.ok(!byName.get_status._meta, '纯文本工具不该挂 UI');

  const ui = await line({jsonrpc: '2.0', id: 3, method: 'resources/read', params: {uri: server.UI_URI}}).then(r => r.result.contents[0]);
  assert.equal(ui.mimeType, 'text/html;profile=mcp-app');
  assert.match(ui.text, /^<!DOCTYPE html>/i);
  assert.ok(ui.text.includes('x-sib-script'), '游戏脚本必须以惰性块随包');
  assert.ok(ui.text.includes('__SIB_HOST__'), '宿主适配层必须随包');
  assert.match(ui.text, /connect-src 'none'/, '包内零连接是安全默认');
  assert.ok(!/\s(?:src|href)="/.test(ui.text.replace(/<(?:script|style)[^>]*>[\s\S]*?<\/(?:script|style)>/g, '')), '骨架不得残留外部引用');
  assert.ok(app.bundle.bytes > 500 * 1024, '整包应含完整前端（three.js + 词典）');

  const open = await line({jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'open_game'}});
  assert.equal(open.result._meta.ui.resourceUri, server.UI_URI, 'toolResult 也要带 _meta.ui');
  assert.match(open.result.content[0].text, /存档概览|还没有存档/, '文本降级：无 UI 的宿主也有内容可读');

  const unknown = await line({jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'nope'}});
  assert.equal(unknown.error.code, -32602);
  const method = await line({jsonrpc: '2.0', id: 6, method: 'bogus/method'});
  assert.equal(method.error.code, -32601);
  const batch = JSON.parse(await app.handleLine(JSON.stringify([
    {jsonrpc: '2.0', id: 7, method: 'ping'},
    {jsonrpc: '2.0', method: 'notifications/initialized'},
  ])));
  assert.ok(Array.isArray(batch) && batch.length === 1, '通知不应答，批量只回 ping');
});

test('存档：幂等、STALE、坏键拦截、简报口径与游戏一致', async () => {
  const store = await import('../mcp-app/store.mjs');
  const server = await import('../mcp-app/server.mjs');
  const app = await server.createMcpApp({dataDir: mkdtempSync(path.join(tmpdir(), 'sib-test-')), log: () => {}});
  const line = async value => JSON.parse(await app.handleLine(JSON.stringify(value)));
  const projects = JSON.stringify({p1: {name: '车库咖啡', day: 12, cash: 84500, customers: 23, price: 45, quality: 18, industry: 'food', preset: 'challenger', cfg: {country: 'us'}, staff: [{}, {}, {}], won: false, over: false, best: 120000}});
  const entries = {'founder-tycoon-projects': projects, 'founder-tycoon-projects-last': JSON.stringify('p1')};

  const save1 = await line({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'save_local_storage', arguments: {requestId: 'r1', baseRev: 0, entries}}}).then(r => r.result);
  assert.equal(save1.structuredContent.rev, 1);
  const dup = await line({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'save_local_storage', arguments: {requestId: 'r1', baseRev: 0, entries: {}}}}).then(r => r.result);
  assert.equal(dup.structuredContent.duplicate, true, '幂等重发必须如实标记且不推进版本');
  assert.equal(dup.structuredContent.rev, 1);
  const stale = await line({jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'save_local_storage', arguments: {requestId: 'r2', baseRev: 0, entries: {}}}}).then(r => r.result);
  assert.equal(stale.isError, true);
  assert.equal(stale.structuredContent.error, 'STALE');
  assert.equal(stale.structuredContent.rev, 1, 'STALE 必须带回服务端当前版本');

  // 坏键走真实线路（JSON.parse 才会在对象上产生 own __proto__）。
  const evil = JSON.parse('{"__proto__":"pwned"}');
  const badkey = await line({jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'save_local_storage', arguments: {requestId: 'r3', baseRev: 1, entries: evil}}}).then(r => r.result);
  assert.equal(badkey.isError, true);
  assert.equal(store.validEntryKey('__proto__'), false);
  assert.equal(store.validEntryKey('__sib_host_mirror__'), false, '适配层的镜像键不进存档');
  assert.equal(store.validEntryKey('founder-tycoon-projects'), true);

  const status = await line({jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'get_status'}}).then(r => r.result);
  assert.match(status.content[0].text, /车库咖啡.*第 12\/365 天/);
  assert.match(status.content[0].text, /月度经常性收入 ¥1,035/, 'MRR = 客户 × 定价，与 fw-economy.js 同口径');
  assert.equal(status.structuredContent.save.current.mrr, 1035);
  assert.equal(status.structuredContent.save.current.staffCount, 3);

  const doc = JSON.parse(await line({jsonrpc: '2.0', id: 6, method: 'resources/read', params: {uri: server.STORE_URI}}).then(r => r.result.contents[0].text));
  assert.equal(doc.rev, 1);
  assert.deepEqual(Object.keys(doc.entries).sort(), ['founder-tycoon-projects', 'founder-tycoon-projects-last']);
  assert.ok(!('applied' in doc), '幂等记录是实现细节，不外发');
});

test('打包：配置行前置、CSP 覆写、脚本顺序与白名单一致', async () => {
  const bundle = await import('../lib/ui-bundle.mjs');
  const config = {disabledFeatures: ['ideaLab'], disabledModules: ['pitch'], lockedFeatures: [], lockedModules: []};
  const built = await bundle.buildUiHtml({frontDir: path.join(repo, 'browser'), config, hostScript: 'window.__SIB_HOST__=1;', version: 'test'});
  assert.match(built.html, /window\.__FW_CONFIG__=\{"disabledFeatures":\["ideaLab"\]/, '部署配置必须前置到第一个惰性块');
  assert.equal(built.scripts[0], 'fw-features.js', '特性开关引导先于所有消费方');
  assert.ok(built.html.includes(bundle.SANDBOX_CSP), '沙箱 CSP 必须整段覆写');
  assert.ok(!/<script defer src=/.test(built.html), '不得残留外部脚本引用');
  assert.ok(built.html.lastIndexOf('window.__SIB_HOST__') > built.html.lastIndexOf('x-sib-script'), '宿主脚本在惰性块之后');
});
