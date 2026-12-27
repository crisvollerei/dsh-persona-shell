import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const snapshot = (revision = 1) => ({ initialized: true, roomId: 'a', revision, sources: [], notices: [{ id: 'first' }] });
const flush = () => new Promise(resolve => setImmediate(resolve));

function mount(t) {
  const timers = new Set(), deadlines = new Set(), calls = [], views = [];
  let entry;
  vm.runInNewContext(clientSource, {
    window: { __ModuleLoader__: { load(m) { entry = m; } } },
    AbortController, URLSearchParams,
    fetch(url, options) {
      // A slow bridge can still hand us its response after abort.
      const body = options.body ? JSON.parse(options.body) : { action: 'poll' };
      const { promise, resolve } = Promise.withResolvers();
      const reply = (data = snapshot(), status = 200) => {
        resolve({ ok: status === 200, status, json: async () => data });
        return flush();
      };
      calls.push({ ...body, reply, url, signal: options.signal });
      if (body.action === 'presence') resolve({});
      return promise;
    },
    setTimeout(callback, delay) {
      assert.ok([12000,15000].includes(delay));
      (delay === 15000 ? timers : deadlines).add(callback);
      return callback;
    },
    clearTimeout(callback) { timers.delete(callback); deadlines.delete(callback); },
  });
  const mod = entry.factory(id => {
    if (id === 'react') return { createElement() {}, useEffect() {} };
    throw Error('optional dependency unavailable');
  });
  const reader = mod.__testing.createChatContextClient('work', 'a', view => views.push(view));
  const visible = () => reader.setVisible(true), hidden = () => reader.setVisible(false);
  const view = () => views.at(-1);
  const poll = () => {
    assert.equal(timers.size, 1);
    const [tick] = timers;
    timers.delete(tick);
    tick();
    return calls.at(-1);
  };
  const timeout = async () => {
    assert.equal(deadlines.size,1);
    const [expire] = deadlines;
    deadlines.delete(expire);
    expire();
    await flush();
  };
  t.after(async () => {
    reader.dispose();
    await flush();
    assert.equal(timers.size, 0);
    assert.equal(deadlines.size, 0);
  });
  visible();
  return { reader, calls, visible, hidden, timers, view, poll, timeout };
}

test('the displayed room owns one timer through rapid hide/show, late reads, minimize and dispose', async t => {
  const { reader, calls, visible, hidden, timers, view, poll } = mount(t);
  for (let i = 0; i < 12; i++) {
    hidden();
    assert.equal(calls.at(-1).visible, false);
    visible(); visible();
    assert.equal(calls.at(-1).action, 'open');
  }
  const old = calls.slice(0,-1).filter(c => c.action === 'open');
  assert.equal(old.length, 12);
  await calls.at(-1).reply(snapshot(4));
  for (const request of old.reverse()) {
    assert.equal(request.signal.aborted, true);
    await request.reply(snapshot(2));
  }
  assert.equal(view().value.revision, 4);
  const read = poll();
  assert.equal(read.action, 'poll');
  hidden();
  assert.equal(view().value, undefined);
  await read.reply();
  assert.equal(timers.size, 0);
  visible();
  const reopening = calls.at(-1);
  assert.equal(view().busy, true);
  assert.equal(await reader.action({ action: 'dismiss', noticeId: 'first' }), undefined);
  assert.equal(calls.at(-1), reopening);
  assert.equal(reopening.signal.aborted, false);
  await reopening.reply(snapshot(5));
  assert.equal(view().value.revision, 5);
  const last = poll();
  reader.dispose();
  const prior = view();
  await last.reply();
  visible();
  assert.equal(view(), prior);
  assert.equal(calls.at(-1).action, 'presence');
  assert.equal(timers.size, 0);
});

test('visibility changes neither abort nor replay explicit reference operations', async t => {
  const { reader, calls, visible, hidden, timers, view, poll } = mount(t);
  await calls[0].reply();
  for (const action of ['attach', 'detach', 'dismiss', 'refresh', 'sessions']) {
    const stale = poll();
    const promise = reader.action({ action, sessionId: 'other' });
    assert.equal(stale.signal.aborted, true);
    const op = calls.at(-1);
    hidden(); visible(); hidden(); visible();
    assert.equal(calls.at(-1), op);
    assert.equal(op.signal.aborted, false);
    assert.equal(view().value, undefined);
    assert.equal(view().busy, true);
    await stale.reply();
    await op.reply(snapshot(2));
    await promise;
    assert.equal(calls.at(-1).action, 'open');
    assert.equal(calls.filter(row => row.action === action).length, 1);
    await calls.at(-1).reply(snapshot(3));
    assert.equal(view().busy, false);
    assert.equal(view().value.revision, 3);
  }
  const promise = reader.action({ action: 'refresh' });
  hidden();
  assert.equal(calls.at(-1).action, 'refresh');
  await calls.at(-1).reply(); await promise;
  assert.equal(calls.at(-1).action, 'presence');
  assert.equal(calls.at(-1).visible, false);
  assert.equal(timers.size, 0);
});

test('lost Host context clears stale actions and immediately reopens once on either GET or POST', async t => {
  const { reader, calls, timers, view, poll } = mount(t);
  await calls[0].reply();
  for (const action of ['poll', 'attach']) {
    if (action === 'poll') poll();
    else void reader.action({ action, sessionId: 'other' });
    const count = calls.length;
    const stale = { error: 'context-not-open', state: snapshot(99) };
    await calls.at(-1).reply(stale, 409);
    assert.equal(calls.length, count + 1);
    assert.equal(calls.at(-1).action, 'open');
    assert.equal(calls.at(-1).viewer, calls[0].viewer);
    assert.equal(view().value, undefined);
    assert.equal(view().busy, true);
    assert.equal(timers.size, 0);
    await calls.at(-1).reply(stale, 409);
    assert.equal(calls.length, count + 1, 'a failed reopen cannot spin');
    assert.equal(view().busy, false);
    const retried = poll();
    assert.equal(retried.action, 'open');
    await retried.reply(snapshot(4));
    assert.equal(view().value.revision, 4);
    if (action === 'attach') assert.match(view().notice, /操作未生效/);
  }
  assert.equal(calls.filter(row => row.action === 'attach').length, 1);
  await poll().reply({ error: 'chat-room-not-found', state: snapshot(91) }, 404);
  assert.equal(view().value, undefined);
  assert.equal(timers.size, 0, 'a genuinely deleted room must not poll forever');
  assert.match(view().error, /找不到这个房间/);
});

test('a missing acknowledgement triggers one read-back, never a repeated mutation or stale revision', async t => {
  const { reader, calls, visible, hidden, timers, view, timeout, poll } = mount(t);
  await calls[0].reply();
  for (const action of ['attach', 'detach', 'dismiss']) {
    const saving = reader.action({action, sessionId:'other'});
    const held = calls.at(-1);
    if (action === 'attach') { hidden(); visible(); }
    const body = Promise.withResolvers();
    if (action === 'detach') await held.reply(body.promise);
    await timeout();
    assert.equal(await saving, undefined);
    assert.equal(held.signal.aborted, true);
    assert.equal(calls.at(-1).action, 'open');
    assert.equal(view().busy, true);
    assert.equal(view().value, undefined);
    assert.equal(timers.size,0);
    await calls.at(-1).reply(snapshot(5));
    assert.match(view().notice, /核对/);
    assert.equal(view().busy, false);
    assert.equal(calls.filter(row => row.action === action).length,1);
    body.resolve(snapshot(2));
    await held.reply(snapshot(2));
    assert.equal(view().value.revision,5);
    assert.equal(timers.size,1);
    await poll().reply(snapshot(6));
    assert.match(view().notice, /核对/);
    reader.clearNotice();
    assert.equal(view().notice,'');
  }
});

test('reads time out without spinning, and a hidden write releases presence before the next open', async t => {
  const { reader, calls, visible, hidden, timers, view, timeout, poll } = mount(t);
  await timeout();
  assert.equal(calls.length,1);
  assert.match(view().error,/超时/);
  assert.equal(view().busy,false);
  await poll().reply(snapshot(3));
  const old = poll();
  await timeout();
  await old.reply(snapshot(1));
  assert.equal(view().value.revision,3);
  const held = reader.action({ action:'attach', sessionId:'other' });
  hidden();
  await timeout();
  await held;
  assert.equal(calls.at(-1).action,'presence');
  assert.equal(timers.size,0);
  visible();
  await calls.at(-1).reply(snapshot(4));
  assert.equal(view().value.revision,4);
  assert.match(view().notice,/核对/);
  assert.equal(calls.filter(c => c.action==='attach').length,1);
});
