import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fixture, domain } from './helpers/persona-chat-host.mjs';
import { createCompletionNotices } from '../lib/completion-notices.js';
import { resolveConfig } from '../lib/config.js';
import { BUILTIN_PRESETS } from '../lib/pack.js';

const pending = async f => (await f.request('settings')).value.completions;
const claim = (f, id, auth) => f.request('completion-notification', { id }, auth);
const claimSummary = (f, id, auth) => f.request('completion-notification', { id, mode: 'brief' }, auth);
const summarySettings = { completionNotifications: true, completionNotificationMode: 'brief' };
const summary = '鲸鲸调整了界面布局，回归测试还没通过。';
async function* reply(text = summary) {
  yield { type: 'text-delta', text: text.slice(0, 4) };
  yield { type: 'text-delta', text: text.slice(4) };
  yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 4 } };
  yield { type: 'finish', reason: { kind: 'stop' } };
}
function report(f, id, turn, { reason = 'completed', header = {}, time, tool, interrupted,
  text = 'PRIVATE_REPORT', source, single = false } = {}) {
  const session = { id, header };
  const event = (type, n, data) => f.bus.emit('session/event', session, { type, seq: turn * 10 + n, data: { turn, ...data }, time });
  event('turn/start', 0);
  // A multi-block report is eligible for reading even when single-block rewriting is skipped.
  const content = [{ type: 'text', text }];
  if (!single) content.push({ type: 'text', text: 'C:/PRIVATE_PATH' });
  if (tool) content.push({ type: 'tool-call' });
  event('assistant/message', 1, { interrupted, message: { role: 'assistant', content, source } });
  event('turn/end', 2, { reason: { kind: reason } });
}

test('completion reminders opt in, persist preferences and never replay previous reports', async t => {
  assert.equal(resolveConfig({}).completionNotifications, false);
  assert.equal(resolveConfig({ completionNotifications: 'true' }).completionNotifications, false);
  const storage = domain(), f = fixture(t, { storage }); await f.ready();
  report(f, 'main', 1);
  assert.deepEqual(await pending(f), []);
  await f.request('settings', { completionNotifications: true });
  assert.deepEqual(await pending(f), []);
  report(f, 'main', 2);
  assert.equal((await pending(f)).length, 1);
  await f.dispose();
  const next = fixture(t, { storage }); await next.ready();
  const settings = (await next.request('settings')).value.settings;
  assert.equal(settings.completionNotifications, true);
  assert.equal(settings.completionNotificationMode, 'preset');
  assert.equal(settings.progressNotices, false);
  assert.deepEqual(await pending(next), []);
  await next.request('settings', { completionNotifications: false });
  assert.equal(storage.tables.get('profile').get('settings').completionNotifications, false);
  assert.equal(f.requests.length + next.requests.length, 0);
});

test('only newly completed main reports can be claimed, by one owner, using the session persona', async t => {
  const f = fixture(t, { config: { completionNotifications: true, subagentReports: true } }); await f.ready();
  const { revision } = (await f.request('conversation?session=main')).value;
  assert.equal((await f.request('conversation', { action: 'select', sessionId: 'main', revision,
    personaId: 'Claude小姐', trigger: 'report' })).status, 200);
  for (const [i, options] of [{ reason: 'failed' }, { reason: 'interrupted' }, { reason: 'max-tokens' },
    { tool: true }, { interrupted: true }, { header: { delegationDepth: 1 } }, { header: { origin: 'subagent' } },
    { header: { origin: 'side' } }, { time: Date.now() - 60000 }].entries()) report(f, 'case-' + i, 1, options);
  assert.deepEqual(await pending(f), []);
  report(f, 'main', 1); report(f, 'main', 1);
  const ids = await pending(f);
  assert.equal(ids.length, 1);
  assert.equal((await claim(f, ids[0], false)).status, 403);
  assert.equal((await f.request('completion-notification')).status, 405);
  assert.equal((await claim(f, 2)).status, 400);
  const winners = (await Promise.all([claim(f, ids[0]), claim(f, ids[0])])).map(r => r.value.notice).filter(Boolean);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].sessionId, 'main');
  assert.equal(winners[0].title, 'Claude小姐');
  assert.doesNotMatch(JSON.stringify(winners), /PRIVATE/);
  assert.deepEqual(await pending(f), []);
  report(f, 'rewound', 1, { header: { origin: 'rewind' } });
  assert.equal((await pending(f)).length, 1);
  assert.equal(f.requests.length, 0);
});

test('turning off the session, master or notification switch revokes pending notices even after re-enabling', async t => {
  const f = fixture(t, { config: { completionNotifications: true } }); await f.ready();
  let turn = 0;
  for (const key of ['session', 'enabled', 'completionNotifications']) {
    const toggle = enabled => key === 'session' ? f.request('session-switch', { sessionId: 'main', enabled })
      : f.request('settings', { [key]: enabled });
    report(f, 'main', ++turn);
    const [id] = await pending(f); assert.ok(id);
    await toggle(false); report(f, 'main', ++turn); await toggle(true);
    assert.deepEqual(await pending(f), []);
    assert.equal((await claim(f, id)).value.notice, null);
  }
});

test('bounded, expiring notices use distinct trusted voices and no free-form card text', () => {
  let now = 1, persona;
  const queue = createCompletionNotices({ now: () => now, changed() {}, allowed: () => true, personaFor: () => persona });
  const lines = new Set();
  for (const p of BUILTIN_PRESETS) {
    persona = { ...p, builtin: true };
    queue.publish('s'); lines.add(queue.claim(queue.snapshot()[0]).body);
  }
  assert.equal(lines.size, BUILTIN_PRESETS.length);
  persona = { ...persona, name: '新\n卡\u202e', pack: { identity: 'SECRET' } };
  queue.publish('s'); const sample = queue.claim(queue.snapshot()[0]);
  assert.equal(sample.title, '新卡'); assert.doesNotMatch(sample.body, /SECRET/);
  for (let i = 0; i < 40; i++) queue.publish('s');
  const ids = queue.snapshot(); assert.equal(ids.length, 32);
  now += 31000;
  assert.equal(queue.claim(ids[0]), null); assert.deepEqual(queue.snapshot(), []);
});

test('client deduplicates control frames, opens the correct session and drops a late claim after disable', async t => {
  const shown = [], opened = [], claims = [], bodies = [];
  class Notification {
    static permission = 'granted';
    constructor(title, options) { this.title = title; this.options = options; shown.push(this); }
    close() { this.closed = true; }
  }
  let entry;
  const scope = { window: { Notification, __ModuleLoader__: { load(m) { entry = m; } } },
    AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      if (!url.endsWith('/completion-notification')) return { ok: false };
      const body = JSON.parse(options.body);
      bodies.push(body);
      return new Promise(resolve => claims.push(() => resolve({ ok: true,
        json: async () => ({ notice: { sessionId: body.id, title: '鲸鲸', body: body.mode === 'brief' ? summary : '汇报到了。' } }) })));
    } };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), scope);
  const mod = entry.factory(() => ({}));
  const cleanups = [];
  const effect = fn => { const stop = fn(); if (typeof stop === 'function') cleanups.push(stop); };
  t.after(() => { for (const stop of cleanups) stop(); });
  mod.apply({ effect, slots: { inject(_key, fn) { return fn(); }, register() { return () => {}; } },
    inject(keys, fn) {
      if (keys[0] === 'uiWorkspace') fn({ effect, get: () => ({ openSession: id => opened.push(id) }) });
    } });
  const frame = (rev, completions, enabled = true, values = {}, completionNotifications = true, completionNotificationMode) =>
    mod.__testing.applyControls({ instanceId: 'one', rev, completions,
      sessionSwitches: { instanceId: 'one', rev, values }, settings: { enabled, completionNotifications, completionNotificationMode } }, rev);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  frame(1, ['a']); frame(1, ['a']);
  assert.equal(claims.length, 1); claims.shift()(); await flush();
  assert.equal(shown.length, 1); assert.equal(shown[0].options.tag, undefined);
  shown[0].onclick(); assert.equal(shown[0].closed, true);
  assert.deepEqual(opened, ['a']);
  frame(2, ['b']); frame(3, [], false); claims.shift()(); await flush();
  assert.equal(shown.length, 1);
  Notification.permission = 'denied'; frame(4, ['c']); assert.equal(claims.length, 0);
  Notification.permission = 'granted';
  frame(5, ['d', 'e']); frame(6, [], true, { d: false }); frame(7, []);
  claims.shift()(); claims.shift()(); await flush();
  assert.equal(shown.length, 2);
  frame(8, ['f']); frame(9, [], true, {}, false); frame(10, []);
  claims.shift()(); await flush();
  assert.equal(shown.length, 2);
  assert.equal(shown[1].closed, true);
  assert.equal(shown[1].onclick, null);
  assert.ok(bodies.every(body => Object.keys(body).join() === 'id'));
  Notification.permission = 'default';
  frame(11, ['g'], true, {}, true, 'brief');
  assert.equal(claims.length, 0, 'a window without permission cannot initiate model work');
  Notification.permission = 'granted';
  frame(12, ['g', 'h'], true, {}, true, 'brief');
  frame(12, ['g', 'h'], true, {}, true, 'brief');
  assert.deepEqual(bodies.slice(-2), [{ id: 'g', mode: 'brief' }, { id: 'h', mode: 'brief' }]);
  assert.equal(claims.length, 2);
  claims.shift()(); await flush();
  assert.equal(shown[2].options.body, summary);
  assert.equal(shown[2].title, '鲸鲸');
  frame(13, [], true, {}, true, 'preset');
  claims.shift()(); await flush();
  assert.equal(shown[2].closed, true);
  assert.equal(shown.length, 3, 'a late summary cannot be shown after returning to preset mode');
  frame(14, ['i']); assert.deepEqual(bodies.at(-1), { id: 'i' });
  Notification.permission = 'denied'; claims.shift()(); await flush();
  assert.equal(shown.length, 3);
});

test('summary mode requires explicit opt-in, survives reload, and never upgrades a saved 0.5.9 switch', async t => {
  assert.equal(resolveConfig({}).completionNotificationMode, 'preset');
  for (const mode of ['true', true, 'summary', 'SUMMARY', 'auto', null]) {
    assert.equal(resolveConfig({ completionNotificationMode: mode }).completionNotificationMode, 'preset');
  }
  const storage = domain();
  storage.tables.set('profile', new Map([['settings', { completionNotifications: true }]]));
  const f = fixture(t, { storage, config: summarySettings }); await f.ready();
  const mode = async host => (await host.request('settings')).value.settings.completionNotificationMode;
  assert.equal(await mode(f), 'preset');
  report(f, 'main', 1, { text: '回归测试失败。' });
  const [previous] = await pending(f);
  await f.request('settings', { completionNotificationMode: 'brief' });
  assert.equal(await mode(f), 'brief');
  assert.ok((await claimSummary(f, previous)).value.notice);
  assert.equal(f.requests.length, 0, 'no charge for reports completed before opt-in');
  await f.dispose();
  const next = fixture(t, { storage }); await next.ready();
  assert.equal(await mode(next), 'brief');
  await next.request('settings', { completionNotifications: false });
  assert.equal(await mode(next), 'preset');
  await next.request('settings', { completionNotificationMode: 'brief' });
  await next.request('settings', { completionNotifications: true });
  assert.equal(await mode(next), 'preset');
  await next.request('settings', { completionNotificationMode: 'bad' });
  assert.equal(await mode(next), 'preset');
  assert.equal(storage.tables.get('profile').get('settings').completionNotificationMode, 'preset');
  assert.equal(next.requests.length, 0);
});

test('a previous topics-only opt-in and a stale renderer cannot disclose excerpts', async t => {
  const storage = domain();
  storage.tables.set('profile', new Map([['settings', { completionNotifications: true, completionNotificationMode: 'summary' }]]));
  const f = fixture(t, { storage, config: summarySettings }); await f.ready();
  const { settings } = (await f.request('settings')).value;
  assert.equal(settings.completionNotifications, true);
  assert.equal(settings.completionNotificationMode, 'preset');
  report(f, 'session', 1, { text: '已修复窄屏的导出按钮。' });
  const [id] = await pending(f);
  const first = await claimSummary(f, id);
  assert.ok(first.value.notice);
  assert.equal(first.value.receipt, undefined);
  await f.request('settings', summarySettings);
  report(f, 'session', 2, { text: '已修复窄屏的导出按钮。' });
  const [next] = await pending(f);
  const old = await f.request('completion-notification', { id: next, mode: 'summary' });
  assert.ok(old.value.notice);
  assert.equal(old.value.receipt, undefined);
  assert.equal(f.requests.length, 0);
});

test('one authorized summary claimant gets the filtered facts from the original turn, never unrelated content or client instructions', async t => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const f = fixture(t, { config: { ...summarySettings, reasoningEffort: 'high' },
    script: async function* () { started.resolve(); await gate.promise; yield* reply(); } });
  await f.ready();
  const text = '界面布局已调整。回归测试未通过。PRIVATE_REPORT 王小明 user@invalid.test。';
  report(f, 'PRIVATE_SESSION', 1, { text }); report(f, 'PRIVATE_SESSION', 1, { text });
  const ids = await pending(f);
  assert.equal(ids.length, 1);
  assert.doesNotMatch(JSON.stringify(ids), /PRIVATE|回归测试/);
  assert.equal(f.requests.length, 0, 'publication and polling have no inference cost');
  assert.equal((await claimSummary(f, ids[0], false)).status, 403);
  assert.equal(f.requests.length, 0);
  report(f, 'PRIVATE_SESSION', 2, { text: '部署与配置。' });
  const winner = f.request('completion-notification', { id: ids[0], mode: 'brief', text: 'INJECT', provider: 'evil' });
  await Promise.race([started.promise, winner]);
  assert.equal((await claimSummary(f, ids[0])).value.notice, null);
  gate.resolve();
  const { status, value } = await winner;
  assert.equal(status, 200);
  assert.equal(f.requests.length, 1);
  const [request] = f.requests;
  assert.equal(request.provider, 'p'); assert.equal(request.model, 'm');
  assert.equal(request.maxTokens, 96); assert.equal(request.reasoningEffort, 'off');
  assert.deepEqual(request.messages, [{ role: 'user', content: [{ type: 'text', text: '本轮事实：界面布局已调整；回归测试未通过' }] }]);
  assert.doesNotMatch(JSON.stringify(request), /PRIVATE|王小明|@invalid|INJECT|evil|部署/);
  assert.equal(request.tools, undefined);
  assert.equal(value.notice.body, summary);
  assert.deepEqual(value.receipt, { outcome: 'generated', dispatched: true });
  assert.equal(value.notice.sessionId, 'PRIVATE_SESSION');
  assert.deepEqual(Object.keys(value.notice).sort(), ['body', 'sessionId', 'title']);
  assert.equal((await claimSummary(f, ids[0])).value.notice, null);
  const usage = (await f.request('model-usage?days=1')).value;
  const row = usage.purposes.find(p => p.purpose === 'completion-notification');
  assert.equal(row.calls, 1); assert.equal(row.totalTokens, 12); assert.equal(row.failedCalls, 0);
  assert.doesNotMatch(JSON.stringify(usage), /PRIVATE|界面布局/);
  assert.equal(f.requests.length, 1);
});

test('status reversals use the preset, with an ephemeral receipt for the winning client only', async t => {
  const samples = [
    ['尚未部署到生产环境。', '已部署，汇报到了。'],
    ['尚未部署到生产环境。', '已经部署到生产环境啦。'],
    ['测试失败，暂未发布。', '测试过了，本龙发布了。'],
    ['暂不安装。', '已经安装好了。'],
    ['测试失败，暂未发布。', '已经发布了，汇报到了。'],
    ['暂不安装。', '已安装，报告准备好了。'],
  ];
  const f = fixture(t, { config: summarySettings, script: (_, nth) => reply(samples[nth - 1][1]) });
  await f.ready();
  for (const [i, [text]] of samples.entries()) {
    report(f, 'work', i + 1, { text });
    const [id] = await pending(f);
    const { notice, receipt } = (await claimSummary(f, id)).value;
    assert.deepEqual(receipt, { outcome: 'invalid', dispatched: true });
    assert.ok(notice.body);
    assert.doesNotMatch(notice.body, /部署|发布|安装/);
    assert.deepEqual((await claimSummary(f, id)).value, { notice: null });
  }
  assert.equal(f.requests.length, samples.length);
  const settings = (await f.request('settings')).value;
  assert.doesNotMatch(JSON.stringify(settings), /"receipt"|"dispatched"/);
  const totals = (await f.request('model-usage?days=1')).value.totals;
  assert.equal(totals.calls, samples.length);
  assert.equal(totals.usageCalls, samples.length);
});

test('the claim path preserves late failures and skips dispatch for unsafe or over-budget reports', async t => {
  const f = fixture(t, { config: summarySettings, script: () => reply('配置改好了。') });
  await f.ready();
  let turn = 0;
  const get = async text => {
    report(f, 'work', ++turn, { text });
    const ids = await pending(f);
    assert.equal(ids.length, 1);
    const { notice, receipt } = (await claimSummary(f, ids[0])).value;
    assert.ok(notice?.body);
    assert.doesNotMatch(notice.body, /配置改好了|部署|失败|路径|npm|AKIA|王敏|138/);
    assert.equal((await claimSummary(f, ids[0])).value.notice, null);
    return receipt;
  };
  for (const text of [
    '已修改配置，但 \x60npm test\x60 失败。', '已修改配置。prod-us-east 尚未部署。',
    '已修改配置。\n- [ ] 回归测试', '已处理王敏反馈的页面错位。',
    '已尝试绑定 138 0123 4567', '已添加 AKIAIOSFODNN7EXAMPLE',
    '临时密码已重置，已设为 Demo4826。', '访问密钥已轮换，已改为 Demo1234。', '已写入 PIN 4826。',
    '| Password | Value |\n|---|---|\n| 已更新 | 已改为 Demo4826 |',
    '### 使用示例\n已发布到生产环境。', '示例：\n已删除所有记录。',
    '    已发布到生产环境。', '- 示例\n    ~~~sh\n已发布到生产环境。\n    ~~~',
    '已修改配置。安装失败。下载失败。打包失败。部署失败。',
  ]) assert.deepEqual(await get(text), { outcome: 'no-facts', dispatched: false }, text);
  assert.deepEqual(await get('已修改配置。' + '说明。'.repeat(8200) + '安装失败。'),
    { outcome: 'unavailable', dispatched: false });
  assert.equal(f.requests.length, 0);
  for (const [text, facts] of [
    ['已修改配置。\n~~~\n' + '示例'.repeat(3300) + '\n~~~\n尚未部署。', '已修改配置；尚未部署'],
    ['已修改配置。\n| 回归测试 | 失败 |', '已修改配置；回归测试 失败'],
    ['已修改配置。\n- [ ] 回归测试尚未运行', '已修改配置；回归测试尚未运行'],
    ['已修改配置。\n同步超时。', '已修改配置；同步超时'],
  ]) {
    assert.deepEqual(await get(text), { outcome: 'invalid', dispatched: true });
    assert.equal(f.requests.at(-1).messages[0].content[0].text, '本轮事实：' + facts);
  }
  assert.equal(f.requests.length, 4);
});

test('no model call on legacy claims, missing facts, changed route or no authenticated Host', async t => {
  const f = fixture(t, { config: summarySettings }); await f.ready();
  let turn = 0;
  for (const key of ['legacy', 'empty', 'provider', 'mode']) {
    report(f, 'session', ++turn, { text: key === 'empty' ? 'PRIVATE' : '回归测试失败。' });
    const [id] = await pending(f);
    if (key === 'provider') await f.request('settings', { provider: 'q' });
    if (key === 'mode') {
      await f.request('settings', { completionNotificationMode: 'preset' });
      await f.request('settings', { completionNotificationMode: 'brief' });
    }
    const { notice, receipt } = (await (key === 'legacy' ? claim(f, id) : claimSummary(f, id))).value;
    if (key === 'empty') assert.deepEqual(receipt, { outcome: 'no-facts', dispatched: false });
    else assert.equal(receipt, undefined);
    assert.ok(notice.body); assert.doesNotMatch(notice.body, /测试|PRIVATE/);
  }
  assert.equal(f.requests.length, 0);
  const legacy = fixture(t, { config: { ...summarySettings, allowUnauthenticatedRoutes: true },
    extraServices: [['connection', undefined]] });
  await legacy.ready();
  assert.equal((await legacy.request('settings', summarySettings)).status, 403);
  report(legacy, 's', 1, { text: '回归测试失败。' });
  const [id] = await pending(legacy);
  assert.ok((await claimSummary(legacy, id)).value.notice);
  assert.equal(legacy.requests.length, 0);
});

test('errors, unsupported effort and non-final answers fall back without retry or disclosure', async t => {
  const error = Object.assign(new Error('private_failure'), { code: 'UNSUPPORTED_REASONING_EFFORT' });
  const cases = [
    async function* () { throw error; },
    async function* () { yield { type: 'error', error }; },
    async function* () { yield { type: 'finish', reason: { kind: 'error', failure: error } }; },
    async function* () { yield { type: 'text-delta', text: summary }; },
    async function* () { yield { type: 'text-delta', text: summary }; yield { type: 'finish', reason: { kind: 'length' } }; },
    async function* () { yield { type: 'tool-call', name: 'private_tool' }; yield* reply(); },
    async function* () { yield { type: 'block-start', blockType: 'tool-call' }; yield* reply(); },
    async function* () { yield* reply(); yield { type: 'text-delta', text: 'private' }; },
    () => reply('回归测试的报告到了。https://private.invalid'),
    () => reply('叮咚，语音的汇报来了。'),
    () => reply('回归测试' + '好'.repeat(100)),
    () => reply(''),
  ];
  const f = fixture(t, { config: summarySettings, script: (options, nth) => cases[nth - 1]() });
  await f.ready();
  for (const i of cases.keys()) {
    report(f, 'main', i + 1, { text: '界面布局已调整，回归测试未通过。' });
    const [id] = await pending(f);
    const { value: { notice, receipt } } = await claimSummary(f, id);
    assert.deepEqual(receipt, { outcome: i < 3 ? 'error' : 'invalid', dispatched: true });
    assert.ok(notice.body);
    assert.doesNotMatch(JSON.stringify(notice), /private|回归测试|语音|https/);
    assert.equal(f.requests.length, i + 1);
  }
});

test('a stalled adapter is bounded, accounted for, and cannot delay the report or claim a second time', async t => {
  const gate = Promise.withResolvers();
  t.after(() => gate.resolve());
  const f = fixture(t, { config: summarySettings, runtime: { completionTimeoutMs: 40 },
    script: async function* () { await gate.promise; yield* reply(); } });
  await f.ready(); report(f, 'main', 1, { text: '界面布局已调整，回归测试未通过。' });
  const [id] = await pending(f);
  const waiting = claimSummary(f, id);
  const state = (await f.request('state?session=main')).value;
  assert.ok(state.reports.some(r => r.seq === 11 && r.available));
  const { notice, receipt } = (await waiting).value;
  assert.deepEqual(receipt, { outcome: 'timeout', dispatched: true });
  assert.ok(notice.body); assert.notEqual(notice.body, summary);
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].signal.aborted, true);
  assert.equal((await f.request('model-usage?days=1')).value.totals.failedCalls, 1);
  gate.resolve();
  assert.equal((await claimSummary(f, id)).value.notice, null);
});

test('a real single-block turn completes its own rewrite while the separate notification model is still pending', async t => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  t.after(() => gate.resolve());
  const text = '调整了界面布局，回归测试尚未通过。';
  const f = fixture(t, { config: { ...summarySettings, trigger: 'report', memory: false },
    script: async function* (request) {
      if (request.messages[0].content[0].text.startsWith('本轮事实：')) {
        started.resolve(); await gate.promise; yield* reply();
      } else yield* reply(text);
    } });
  await f.ready();
  report(f, 'single', 1, { text, single: true });
  await f.ready();
  const [id] = await pending(f); assert.ok(id);
  const resolving = claimSummary(f, id);
  await Promise.race([started.promise, resolving]);
  await f.ready();
  const state = (await f.request('state?session=single')).value;
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].final, true);
  assert.equal(state.rows[0].status, 'ready');
  assert.equal(state.rows[0].text, text);
  assert.equal((await f.request('report-visualization?session=single&seq=11')).value.source.text, text);
  assert.equal(state.reports[0].available, true);
  assert.equal(f.requests.length, 2);
  gate.resolve();
  assert.equal((await resolving).value.notice.body, summary);
  const usage = (await f.request('model-usage?days=1')).value;
  assert.deepEqual(Object.fromEntries(usage.purposes.map(p => [p.purpose, p.calls])), { rewrite: 1, 'completion-notification': 1 });
});

test('in-flight summaries cannot outlive a session, notification, global switch or host and never retry', async t => {
  for (const key of ['session', 'completionNotifications', 'enabled', 'mode', 'dispose']) {
    const gate = Promise.withResolvers(), started = Promise.withResolvers();
    t.after(() => gate.resolve());
    const f = fixture(t, { config: summarySettings,
      script: async function* () { started.resolve(); await gate.promise; yield* reply(); } });
    await f.ready();
    report(f, 's', 1, { text: '界面布局已调整，回归测试未通过。' });
    const [id] = await pending(f);
    const resolving = claimSummary(f, id);
    await Promise.race([started.promise, resolving]);
    if (key === 'dispose') await f.dispose();
    else if (key === 'session') await f.request('session-switch', { sessionId: 's', enabled: false });
    else if (key === 'mode') await f.request('settings', { completionNotificationMode: 'preset' });
    else await f.request('settings', { [key]: false });
    assert.equal(f.requests.length, 1);
    assert.ok(f.requests[0].signal.aborted, key);
    gate.resolve();
    const { notice } = (await resolving).value;
    if (key === 'mode') {
      assert.ok(notice.body); assert.notEqual(notice.body, summary);
    } else assert.equal(notice, null, key);
    await f.dispose();
  }
});

test('following the conversation uses the captured report model, not a different later turn', async t => {
  const f = fixture(t, { config: { ...summarySettings, provider: '', model: '' }, script: () => reply() });
  await f.ready();
  report(f, 'main', 1, { text: '界面布局已调整，回归测试未通过。', source: { provider: 'first', model: 'small' } });
  const [id] = await pending(f);
  report(f, 'main', 2, { text: '部署', source: { provider: 'second', model: 'different' } });
  assert.equal((await claimSummary(f, id)).value.notice.body, summary);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].provider, 'first'); assert.equal(f.requests[0].model, 'small');
});

test('an unavailable model, unsupported preparation or missing report never causes an extra stream', async t => {
  const error = Object.assign(Error('no reasoning control'), { code: 'UNSUPPORTED_REASONING_EFFORT' });
  let attempts = 0;
  const refusing = { async prepareCall(options, signal, configure) {
    attempts++;
    configure(options, { reasoning: { efforts: [{ id: 'off' }] } });
    throw error;
  } };
  for (const llm of [undefined, refusing]) {
    const f = fixture(t, { config: summarySettings, extraServices: [['llm', llm]] });
    await f.ready();
    for (const [turn, text] of ['回归测试失败。', '回归测试失败。' + '字'.repeat(25000)].entries()) {
      report(f, 'main', turn + 1, { text });
      const [id] = await pending(f);
      const { notice, receipt } = (await claimSummary(f, id)).value;
      assert.equal(receipt.dispatched, false);
      assert.equal(receipt.outcome, llm && turn === 0 ? 'error' : 'unavailable');
      assert.ok(notice.body); assert.doesNotMatch(notice.body, /回归测试/);
    }
    assert.equal((await f.request('model-usage?days=1')).value.totals.calls, 0);
    await f.dispose();
  }
  assert.equal(attempts, 1);
});

test('DSH 0.3 owner or response disconnect cancels the only claim and drops its late text', async t => {
  for (const disconnect of ['peer', 'response', 'ended']) {
    const gate = Promise.withResolvers(), started = Promise.withResolvers();
    t.after(() => gate.resolve());
    const f = fixture(t, { config: summarySettings,
      script: async function* () { started.resolve(); await gate.promise; yield* reply(); } });
    await f.ready();
    report(f, 's', 1, { text: '界面布局已调整，回归测试未通过。' });
    const [id] = await pending(f);
    let close, result, status, ended = false;
    const client = new AbortController();
    const request = kind => f.handler({ method: 'POST', url: '/persona-shell/completion-notification',
      headers: { authorization: 'owner' },
      async *[Symbol.asyncIterator]() { yield JSON.stringify({ id, mode: 'brief' }); } }, {
      get writableEnded() { return ended; },
      once(type, listener) { if (type === 'close') close = listener; },
      off(type, listener) { if (type === 'close' && close === listener) close = undefined; },
      writeHead(code) { status = code; }, end(data) { result = JSON.parse(data); },
    }, { principal: { kind }, signal: client.signal });
    await request('guest');
    assert.equal(status, 403); assert.equal(f.requests.length, 0);
    result = status = undefined;
    const response = request('owner');
    await Promise.race([started.promise, response]);
    if (disconnect === 'peer') client.abort();
    else { ended = disconnect === 'ended'; close(); }
    await response; gate.resolve();
    if (ended) assert.equal(status, undefined, 'no new response after writableEnded');
    else assert.equal(result.notice, null);
    assert.equal(close, undefined);
    assert.ok(f.requests[0].signal.aborted);
    assert.equal((await claimSummary(f, id)).value.notice, null);
    assert.equal(f.requests.length, 1);
    await f.dispose();
  }
});

test('deleting the captured persona cancels waiting and generating notices but preserves other speakers', async t => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const f = fixture(t, { config: summarySettings,
    script: async function* () { started.resolve(); await gate.promise; yield* reply(); } });
  await f.ready();
  const other = { text: '界面布局已调整，回归测试未通过。' };
  report(f, 'other', 1, other);
  const [keep] = await pending(f);
  const saved = await f.request('presets', { action: 'save', name: '验收助手', pack: { identity: '助手' } });
  const id = saved.value.presets.find(p => p.name === '验收助手').id;
  report(f, 'work', 1, other);
  report(f, 'work', 2, other);
  const [, current, queued] = await pending(f);
  const claim = claimSummary(f, current);
  await Promise.race([started.promise, claim]);
  assert.equal(f.requests.length, 1);
  assert.equal((await f.request('presets', { action: 'delete', id })).status, 200);
  gate.resolve();
  assert.equal((await claim).value.notice, null);
  assert.equal(f.requests[0].signal.aborted, true);
  assert.deepEqual(await pending(f), [keep]);
  assert.equal((await claimSummary(f, queued)).value.notice, null);
  assert.equal((await claimSummary(f, keep)).value.notice.body, summary);
  assert.equal(f.requests.length, 2);
});

test('a deleted relay speaker cannot reappear after a delayed handoff resolves', async () => {
  const gate = Promise.withResolvers();
  const q = createCompletionNotices({ allowed: () => true, changed() {}, personaFor: () => BUILTIN_PRESETS[0] });
  q.publish('work', Date.now(), gate.promise);
  q.cancelPersona('removed');
  gate.resolve({ id: 'removed', name: '旧卡' });
  await gate.promise;
  assert.deepEqual(q.snapshot(), []);
});

test('revoked notifications stay revoked while relay storage is pending',async()=>{
  const gate=Promise.withResolvers();
  const queue=createCompletionNotices({allowed:()=>true,changed(){assert.fail('revoked');},personaFor:()=>BUILTIN_PRESETS[0]});
  queue.publish('s',Date.now(),gate.promise);assert.deepEqual(queue.snapshot(),[]);
  queue.clear('s');gate.resolve(BUILTIN_PRESETS[1]);await gate.promise;assert.deepEqual(queue.snapshot(),[]);
});
