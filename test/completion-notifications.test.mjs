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
function report(f, id, turn, { reason = 'completed', header = {}, time, tool, interrupted } = {}) {
  const session = { id, header };
  const event = (type, n, data) => f.bus.emit('session/event', session, { type, seq: turn * 10 + n, data: { turn, ...data }, time });
  event('turn/start', 0);
  // A multi-block report is eligible for reading even when single-block rewriting is skipped.
  const content = [{ type: 'text', text: 'PRIVATE_REPORT' }, { type: 'text', text: 'C:/PRIVATE_PATH' }];
  if (tool) content.push({ type: 'tool-call' });
  event('assistant/message', 1, { interrupted, message: { role: 'assistant', content } });
  event('turn/end', 2, { reason: { kind: reason } });
}

test('completion reminders opt in, persist only the switch and never replay previous reports', async t => {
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
  const shown = [], opened = [], claims = [];
  class Notification {
    static permission = 'granted';
    constructor(title, options) { this.title = title; this.options = options; shown.push(this); }
    close() { this.closed = true; }
  }
  let entry;
  const scope = { window: { Notification, __ModuleLoader__: { load(m) { entry = m; } } },
    AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => !url.endsWith('/completion-notification') ? { ok: false } : new Promise(resolve => claims.push(() => resolve({ ok: true,
      json: async () => ({ notice: { sessionId: JSON.parse(options.body).id, title: '鲸鲸', body: '汇报到了。' } }) }))) };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), scope);
  const mod = entry.factory(() => ({}));
  const cleanups = [];
  const effect = fn => { const stop = fn(); if (typeof stop === 'function') cleanups.push(stop); };
  t.after(() => { for (const stop of cleanups) stop(); });
  mod.apply({ effect, slots: { inject(_key, fn) { return fn(); }, register() { return () => {}; } },
    inject(keys, fn) {
      if (keys[0] === 'uiWorkspace') fn({ effect, get: () => ({ openSession: id => opened.push(id) }) });
    } });
  const frame = (rev, completions, enabled = true, values = {}, completionNotifications = true) =>
    mod.__testing.applyControls({ instanceId: 'one', rev, completions,
      sessionSwitches: { instanceId: 'one', rev, values }, settings: { enabled, completionNotifications } }, rev);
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
});

test('revoked notifications stay revoked while relay storage is pending',async()=>{
  const gate=Promise.withResolvers();
  const queue=createCompletionNotices({allowed:()=>true,changed(){assert.fail('revoked');},personaFor:()=>BUILTIN_PRESETS[0]});
  queue.publish('s',Date.now(),gate.promise);assert.deepEqual(queue.snapshot(),[]);
  queue.clear('s');gate.resolve(BUILTIN_PRESETS[1]);await gate.promise;assert.deepEqual(queue.snapshot(),[]);
});
