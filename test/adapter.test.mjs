import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeSlots, AssistantNodeView, CHAT_SLOT, CHAT_MODULE } from './helpers/slots.mjs';
import { assessRewrite } from '../lib/review.js';

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

function hooks() {
  const cells = [];
  let cursor = 0;
  let effects;
  let dirty;
  let component;
  let props;
  const React = {
    Fragment: Symbol.for('react.fragment'),
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial;
      return [cells[index], (value) => {
        const next = typeof value === 'function' ? value(cells[index]) : value;
        if (!Object.is(next, cells[index])) { cells[index] = next; dirty = true; }
      }];
    },
    useRef(initial) {
      const index=cursor++;
      if(!(index in cells))cells[index]={current:initial};
      return cells[index];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const old = cells[index];
      if (!old || deps.some((value, i) => !Object.is(value, old.deps[i]))) {
        cells[index] = { deps, cleanup: old?.cleanup };
        effects.push(() => { cells[index].cleanup?.(); cells[index].cleanup = effect(); });
      }
    },
  };
  return { React,
    render(nextComponent = component, nextProps = props) {
      component = nextComponent; props = nextProps;
      let tree;
      do {
        cursor = 0; effects = []; dirty = false;
        tree = component(props);
        for (const effect of effects) effect();
      } while (dirty);
      return tree;
    },
    dispose() { for (const cell of cells) cell?.cleanup?.(); },
  };
}

async function mount(t, { host, enabled = true, prepare, remote, gateway } = {}) {
  const fixture = makeSlots();
  prepare?.(fixture);
  const timers = new Map();
  const intervals = new Map();
  let nextId = 0;
  let definition;
  const reports = [];
  const requests = [];
  const settings = { enabled };
  const state = host ?? { rev: 1, rows: [], settings: { enabled: true } };
  const renderer = hooks();
  const context = {
    window: { __ModuleLoader__: { load(value) { definition = value; } } },
    URLSearchParams, AbortController, console,
    setTimeout(fn, delay) { const id = ++nextId; timers.set(id, { fn, delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    setInterval(fn, delay) { const id = ++nextId; intervals.set(id, { fn, delay }); return id; },
    clearInterval: (id) => intervals.delete(id),
    fetch: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).endsWith('/diagnostics')) reports.push(JSON.parse(options.body));
      return { ok: true, json: async () => JSON.parse(JSON.stringify(String(url).includes('/state') ? state : { settings })) };
    },
  };
  vm.runInNewContext(source, context, { filename: 'client.js' });
  const module = definition.factory((id) => {
    if (id === 'react') return renderer.React;
    if (id === '@deepseek-ai/dsh-api-gateway' && gateway) return gateway;
    throw new Error(`unexpected require ${id}`);
  });
  const disposers = [];
  const ctx = { slots: fixture.slots, effect(fn) { const dispose = fn(); disposers.push(dispose); return dispose; } };
  if (remote) {
    ctx.get = (key) => key === 'remote' ? remote : undefined;
    ctx.inject = (_names, callback) => { callback(ctx); return () => {}; };
  }
  module.apply(ctx);
  const dispose = () => { renderer.dispose(); for (const fn of disposers.splice(0)) fn(); };
  t.after(dispose);
  await flush();
  const own = () => fixture.registrations.find((entry) => entry.options.key === 'assistant-step'
    && entry.component.name === 'PersonaDelegate');
  return { ...fixture, module, state, settings, reports, requests, renderer, timers, intervals, own, dispose,
    async refresh() { state.rev += 1; await module.__testing.refreshState('s1'); },
    async tick(delay) {
      const item = [...timers].find(([, timer]) => timer.delay === delay);
      assert.ok(item, `a ${delay}ms timer exists`);
      timers.delete(item[0]); item[1].fn(); await flush();
    },
    render(node, props = {}) {
      const element = own().component({ sessionId: 's1', node, renderFactorySlot: () => null, ...props });
      return renderer.render(element.type, element.props);
    },
  };
}

const nodeOf = (blocks = [{ kind: 'text', text: 'original report' }], status = 'settled', seq = 7) => ({
  key: 'assistant:1', location: { kind: 'step', turn: { status: 'closed' } },
  data: { status, blocks, ...(status === 'settled' ? { finalNode: { seq, blocks } } : {}), step: 1 },
});
const all = (tree) => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree)
  ? tree.flatMap(all) : [tree, ...tree.children.flatMap(all)];
/** The official report is no longer the first child; controls precede it now. */
const first = (tree) => all(tree).find((element) => element.type === AssistantNodeView);

test('a real running node without finalNode keeps its identity after settlement', async (t) => {
  const app = await mount(t, { host: { rev: 1, rows: [] } });
  await app.refresh();
  const running = nodeOf(undefined, 'running');
  assert.equal(running.data.finalNode, undefined);
  app.render(running);
  assert.equal(first(app.render(nodeOf())).props.node.data.blocks[0].text, 'original report');
});

test('a restarted Host can replace a larger old revision, but the retired instance cannot return', async (t) => {
  const app = await mount(t, { host: { instanceId: 'before', rev: 30,
    rows: [{ seq: 7, status: 'ready', text: 'before restart' }] } });
  await app.refresh(); app.render(nodeOf());
  app.state.instanceId = 'after'; app.state.rev = 1; app.state.rows[0].text = 'after restart';
  await app.module.__testing.refreshState('s1');
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'after restart');
  app.state.instanceId = 'before'; app.state.rev = 99; app.state.rows[0].text = 'stale reply';
  await app.module.__testing.refreshState('s1');
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'after restart');
});

test('an old settings reply cannot undo a pushed switch or introduce a superseded instance', async (t) => {
  const app = await mount(t);
  const payload = (instanceId, controlRev, enabled) => ({ instanceId, controlRev, settings: { enabled },
    sessionSwitches: { instanceId, rev: 0, values: {} } });
  const apply = app.module.__testing.applyControls;
  assert.equal(apply(payload('first', 8, false), 8), true);
  assert.ok(app.own());
  assert.equal(apply(payload('first', 7, true), 7), false);
  assert.equal(first(app.render(nodeOf())).props.node.data.blocks[0].text,'original report','older settings cannot re-enable automatic replacement');
  assert.equal(apply(payload('second', 0, true), 10), true);
  assert.ok(app.own());
  assert.equal(apply(payload('never-accepted-old-response', 99, false), 9), false);
  assert.ok(app.own(), 'the request-generation floor also rejects unseen old instances');
});

test('a healthy control stream still retries a session compatibility failure without settings polling', async (t) => {
  const opened = [];
  class CarrierError extends Error {}
  const remote = {
    async $mount() { return () => {}; },
    $stream(options) { return options; },
    personaShell: { observe(key) { opened.push(key); return { key, send() {} }; } },
  };
  class SnapshotStream {
    constructor(logical, callbacks) { this.logical = logical; this.callbacks = callbacks; }
    start() {
      const handle = this.logical.open(new AbortController().signal);
      if (handle.key === '') this.callbacks.replace({ type: 'snapshot', instanceId: 'host', rev: 0,
        rows: [], settings: { enabled: true }, switchesReady: true,
        sessionSwitches: { instanceId: 'host', rev: 0, values: {} } });
      else this.callbacks.failed(Object.assign(new Error('temporarily unavailable'), { code: 'gateway/service-unavailable' }));
    }
    async dispose() {}
  }
  const app = await mount(t, { remote, gateway: { RemoteSnapshotStream: SnapshotStream, RemoteStreamCarrierError: CarrierError } });
  const release = app.module.__testing.watchState('s1', 7);
  t.after(release);
  const settingsReads = () => app.requests.filter((request) => request.url.endsWith('/settings')).length;
  const before = settingsReads();
  assert.equal(opened.filter((key) => key === 's1').length, 1);
  await app.tick(5000);
  assert.equal(opened.filter((key) => key === 's1').length, 2, 'the local controller retries only the failed session');
  assert.equal(opened.filter((key) => key === '').length, 1, 'the healthy control stream stays attached');
  assert.equal(settingsReads(), before, 'retrying a session does not reintroduce settings polling');
});

test('delegation reuses official component/locale/inject and never mutates the registration', async (t) => {
  const app = await mount(t);
  assert.ok(app.own());
  assert.equal(app.own().options.locale, app.official.locale);
  assert.equal(app.own().options.inject, app.official.inject);
  assert.equal(app.own().options.children, undefined);
  assert.equal(app.official.component, AssistantNodeView);
  assert.equal(app.module.__testing.getChatRendererState().status, 'delegated');
});

test('Cordis ancestor display names and unnamed registrants are not mistaken for package ids', async (t) => {
  for (const registrant of ['root', 'loader', undefined]) {
    const app = await mount(t, { prepare({ slots, factories }) {
      for (const name of [CHAT_SLOT, 'conversation.chat.reasoning.body', 'conversation.chat.message.images']) {
        for (const entry of slots.entries(name)) entry.registrant = registrant;
      }
      for (const factory of factories.values()) factory.registrant = registrant;
    } });
    assert.ok(app.own());
  }
});

test('a ready rewrite copies only the text block in mixed official content', async (t) => {
  const blocks = [
    { kind: 'reasoning', text: 'original reasoning' }, { kind: 'text', text: 'original report' },
    { kind: 'image', attachment: { id: 'one' } }, { kind: 'image', attachment: { id: 'two' } },
    { kind: 'tool-call', callId: 'call1' }, { kind: 'unknown', block: { evidence: 'keep' } },
  ];
  const node = nodeOf(blocks);
  const snapshot = JSON.stringify(node);
  for (const block of blocks) Object.freeze(block);
  Object.freeze(blocks); Object.freeze(node.data); Object.freeze(node);
  const app = await mount(t, { host: { rev: 1, rows: [{ seq: 7, status: 'ready', text: 'persona report' }] } });
  await app.refresh();
  const tree = app.render(node);
  const report = first(tree);
  assert.equal(tree.type, Symbol.for('react.fragment'));
  assert.equal(report.type, AssistantNodeView);
  assert.equal(report.props.node.data.blocks[1].text, 'persona report');
  for (const index of [0, 2, 3, 4, 5]) assert.equal(report.props.node.data.blocks[index], blocks[index]);
  assert.equal(report.props.node.data.finalNode, node.data.finalNode);
  assert.equal(report.props.node.location, node.location);
  assert.equal(JSON.stringify(node), snapshot);
});

test('official owner props, hook faces and factory dispatch survive the wrapper', async (t) => {
  const app = await mount(t);
  const calls = [];
  const extras = { t: () => 'translation', useDisclosure() {}, useGroupAction() {}, usePresentation() {},
    useTurnData() {}, openFile() {}, fileMentions() {}, loadImage() {}, turnProcess: {},
    renderFactorySlot: (name, owner) => { calls.push({ name, owner }); return owner; } };
  const report = first(app.render(nodeOf(), extras));
  for (const key of Object.keys(extras)) assert.equal(report.props[key], extras[key]);
  const owner = { text: 'reasoning', running: false };
  const reasoning = report.props.renderSlot('conversation.chat.reasoning.body', owner);
  assert.equal(reasoning.children[0], owner);
  assert.equal(reasoning.props['data-slot'], 'conversation.chat.reasoning.body');
  assert.equal(reasoning.props.style.display, 'contents');
  const images = { images: [{ attachment: {} }], loadImage: extras.loadImage, align: 'start' };
  assert.equal(report.props.renderSlot('conversation.chat.message.images', images).children[0], images);
  assert.deepEqual(calls.map((call) => call.name), ['conversation.chat.reasoning.content', 'conversation.images.content']);
  assert.throws(() => report.props.renderSlot('unknown.child', {}), /unsupported official child/);
  const again = first(app.render(nodeOf(), extras));
  assert.equal(again.props.renderSlot, report.props.renderSlot, 'stable bridge avoids child hook churn');
});

test('reasoning, running, interrupted, empty and unsupported block layouts keep the exact official node', async (t) => {
  const app = await mount(t, { host: { rev: 1, rows: [{ seq: 7, status: 'ready', text: 'persona' }] } });
  await app.refresh();
  for (const [node, props] of [
    [nodeOf(), { groupPart: 'reasoning' }], [nodeOf(), { groupPart: 'future-part' }],
    [nodeOf(undefined, 'running'), {}], [nodeOf(undefined, 'interrupted'), {}],
    [nodeOf([]), {}], [nodeOf([{ kind: 'image', attachment: {} }]), {}],
    [nodeOf([{ kind: 'text', text: 'first' }, { kind: 'image' }, { kind: 'text', text: 'second' }]), {}],
  ]) {
    const tree = app.render(node, props);
    assert.equal(first(tree).type, AssistantNodeView);
    assert.equal(first(tree).props.node, node);
    assert.equal(all(tree).filter((element) => element.type === 'button').length, 0);
  }
});

test('placeholders and partial rewrites touch only text, and pending rows never expose the report', async (t) => {
  const app = await mount(t, { host: { rev: 1, rows: [{ seq: 7, status: 'pending', text: '' }] } });
  await app.refresh();
  const image = { kind: 'image', attachment: {} };
  const node = nodeOf([{ kind: 'text', text: 'original report' }, image]);
  assert.equal(first(app.render(node)).props.node.data.blocks[0].text, '…');
  assert.equal(first(app.renderer.render()).props.node.data.blocks[1], image);
  await app.tick(app.module.__testing.HOLD_PLACEHOLDER_MS);
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, '…', 'pending stays placeholder');
  app.state.rows[0].partial = 'rewriting [[0]]'; app.state.rows[0].partialLiterals = ['`safe`'];
  await app.refresh();
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'rewriting `safe`');
  app.state.rows = [{ seq: 8, status: 'pending', text: '' }]; await app.refresh();
  assert.equal(first(app.render(nodeOf(undefined, 'settled', 8))).props.node.data.blocks[0].text, '…');
});

test('cold state shows a loading placeholder instead of the official report', async (t) => {
  const app = await mount(t, { host: { rev: 1,
    rows: [{ seq: 7, status: 'ready', text: 'persona report', final: true }] } });
  const node = nodeOf();
  assert.equal(first(app.render(node)).props.node.data.blocks[0].text, '…',
    'the first frame must not expose the original before /state arrives');
  await app.refresh();
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'persona report');
});

test('a known history row without a rewrite falls back to the official report', async (t) => {
  const app = await mount(t, { host: { rev: 1, rows: [] } });
  await app.refresh();
  const tree = app.render(nodeOf());
  assert.equal(first(tree).props.node.data.blocks[0].text, 'original report',
    'a known history row with no row record is not a live pending step');
});

test('a live original stays readable across settlement, pending partials and the final rewrite', async (t) => {
  const app = await mount(t, { host: { rev: 1, rows: [] } });
  app.render(nodeOf(undefined, 'running', 7));
  await app.refresh();
  const tree = app.render(nodeOf(undefined, 'settled', 7));
  assert.equal(first(tree).props.node.data.blocks[0].text, 'original report',
    'settlement must not erase an original already shown while running');
  app.state.rows = [{ seq:7, status:'pending', text:'', partial:'half a rewrite' }];
  await app.refresh();
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'original report');
  app.state.rows = [{ seq:7, status:'ready', text:'complete rewrite', final:true }];
  await app.refresh();
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'complete rewrite');
});

test('storage-switch loading uses a placeholder until the switch map is ready', async (t) => {
  const app = await mount(t, { host: { rev: 1, switchesReady: false, sessionEnabled: false,
    rows: [{ seq: 7, status: 'ready', text: 'persona report', final: true }] } });
  await app.refresh();
  assert.equal(first(app.render(nodeOf())).props.node.data.blocks[0].text, '…');
  app.state.switchesReady = true; app.state.sessionEnabled = true; await app.refresh();
  assert.equal(first(app.renderer.render()).props.node.data.blocks[0].text, 'persona report');
});

test('original controls and review hints remain siblings of the continuously mounted official report', async (t) => {
  const original = 'original report';
  const candidate = 'persona report';
  const review = assessRewrite({ original, candidate, maskedOriginal: original, maskedCandidate: candidate });
  const app = await mount(t, { host: { rev: 1, settings: { reviewThreshold: 0 },
    rows: [{ seq: 7, status: 'ready', text: candidate, final: true, review }] } });
  await app.refresh();
  let tree = app.render(nodeOf(), { t: (key) => key });
  const report = first(tree);
  const controls = all(tree).find((element) => element.props?.['data-persona-shell'] === 'controls');
  assert.ok(controls, 'the controls wrapper is rendered');
  assert.ok(all(controls).some((element) => Array.isArray(element.children) && element.children.includes('历史人格')),
    'legacy rows have an honest unknown historical identity');
  assert.ok(all(tree).indexOf(controls) < all(tree).indexOf(report), 'controls sit above the official report');
  const button = all(tree).find((element) => element.type === 'button');
  assert.equal(button.children[0], 'origin', 'the original toggle uses the established label');
  assert.ok(all(tree).indexOf(button) < all(tree).indexOf(report), 'controls sit above the official report');
  button.props.onClick();
  tree = app.renderer.render();
  assert.equal(first(tree).type, report.type);
  assert.equal(first(tree).props.node.data.blocks[0].text, candidate);
  const comparison = all(tree).find((element) => element.type === app.module.__testing.ComparisonDialog);
  assert.ok(comparison);
  assert.equal(comparison.props.original, original);
  assert.equal(comparison.props.persona, candidate);
  assert.equal(all(tree).find((element) => element.type === app.module.__testing.ReviewHint), undefined,
    'an old hint must not compete with the modal for Escape');
  comparison.props.onClose(); tree = app.renderer.render();
  const hint = all(tree).find((element) => element.type === app.module.__testing.ReviewHint);
  assert.ok(hint);
  assert.ok(all(tree).indexOf(hint) > all(tree).indexOf(first(tree)), 'the ※ hint stays after the official report');
  const preview = hint.props.renderOriginal();
  assert.equal(preview.type, AssistantNodeView);
  assert.equal(preview.props.node.data.blocks[0].text, original);
});

test('comparison snapshots preserve exact text and never leak into a different or pending row', async (t) => {
  const original = '  original report\n\n';
  const app = await mount(t, { host: { rev: 1,
    rows: [{ seq: 7, status: 'ready', text: 'first persona', final: true }] } });
  await app.refresh();
  let tree = app.render(nodeOf([{ kind: 'text', text: original }]));
  all(tree).find((element) => element.type === 'button').props.onClick();
  tree = app.renderer.render();
  const comparisonOf = (root) => all(root).find((element) => element.type === app.module.__testing.ComparisonDialog);
  assert.equal(comparisonOf(tree).props.original, original);
  assert.equal(comparisonOf(tree).props.persona, 'first persona');
  app.state.rows[0].text = 'updated persona'; await app.refresh();
  tree = app.renderer.render();
  assert.equal(comparisonOf(tree).props.persona, 'first persona', 'an open comparison is a read-only snapshot');
  assert.equal(first(tree).props.node.data.blocks[0].text, 'updated persona');
  app.state.rows[0].status = 'pending'; await app.refresh();
  assert.equal(comparisonOf(app.renderer.render()), undefined);
  app.state.rows[0].status = 'ready'; await app.refresh();
  tree = app.renderer.render();
  assert.equal(comparisonOf(tree), undefined, 'a finished new rewrite does not reopen an old comparison');
  all(tree).find((element) => element.type === 'button').props.onClick();
  tree = app.renderer.render();
  assert.equal(comparisonOf(tree).props.persona, 'updated persona');
  assert.equal(comparisonOf(app.render(nodeOf(undefined, 'settled', 8))), undefined);
});

test('settled failed and skipped reports expose adjustment beside the unchanged official original', async (t) => {
  for(const status of ['failed','skipped']){
    const app=await mount(t,{host:{rev:1,rows:[{seq:7,version:1,status,final:true,canRetry:true,speaker:{id:'fish',name:'大肥鱼'}}]}});
    await app.refresh();let tree=app.render(nodeOf());
    assert.equal(first(tree).props.node.data.blocks[0].text,'original report');
    const controls=all(tree).find(element=>element.props?.['data-persona-shell']==='controls');
    assert.ok(controls);assert.ok(all(controls).some(element=>element.children.includes('原始汇报')));
    const buttons=all(controls).filter(element=>element.type==='button');
    assert.deepEqual(buttons.map(button=>button.children[0]),['调整表达','阅读报告']);
    buttons[0].props.onClick();tree=app.renderer.render();
    const feedback=all(tree).find(element=>element.type===app.module.__testing.ReportFeedback);
    assert.equal(feedback.props.row.status,status);assert.equal(feedback.props.row.canRetry,true);
  }
});

test('unfinished rows have no adjustment entry while disabled automatic rewriting retains explicit feedback', async (t) => {
  const app=await mount(t,{host:{rev:1,rows:[{seq:7,version:1,status:'pending',final:true,canRetry:false,speaker:{id:'fish',name:'大肥鱼'}}]}});
  await app.refresh();assert.equal(all(app.render(nodeOf())).some(element=>element.children?.includes('调整表达')),false);
  Object.assign(app.state.rows[0],{status:'ready',final:false,text:'process text'});await app.refresh();
  assert.equal(all(app.renderer.render()).some(element=>element.children?.includes('调整表达')),false);
  Object.assign(app.state.rows[0],{status:'ready',final:true,text:'persona report',canRetry:true});app.state.settings={enabled:false};await app.refresh();
  let tree=app.renderer.render();assert.equal(first(tree).props.node.data.blocks[0].text,'original report');
  all(tree).find(element=>element.type==='button'&&element.children.includes('调整表达')).props.onClick();tree=app.renderer.render();
  const feedback=all(tree).find(element=>element.type===app.module.__testing.ReportFeedback);
  assert.equal(feedback.props.row.canRetry,true);assert.equal(feedback.props.row.retryUnavailableReason,undefined);
});

test('an open feedback form cannot retarget a same-version report into another session', async (t) => {
  const app=await mount(t);const row={seq:7,version:1,status:'ready',final:true,canRetry:true,speaker:{id:'fish',name:'大肥鱼'}};
  let tree=app.renderer.render(app.module.__testing.ReportFeedback,{sessionId:'s1',row,onClose(){}});
  all(tree).find(element=>element.type==='textarea').props.onChange({target:{value:'这次短一点'}});
  tree=app.renderer.render(app.module.__testing.ReportFeedback,{sessionId:'s2',row,onClose(){}});
  const submit=all(tree).find(element=>element.type==='button'&&element.children.includes('重新转述'));
  assert.equal(submit.props.disabled,true);assert.equal(all(tree).find(element=>element.type==='textarea').props.value,'这次短一点');
  assert.ok(all(tree).some(element=>element.children.includes('这份汇报的会话、版本或说话者已变化。输入已保留，请关闭后重新打开，核对目标再调整。')));
  await submit.props.onClick();assert.equal(app.requests.some(request=>request.url.endsWith('/feedback')),false);
});

test('a changed source hash cannot retarget a manual report form with the same seq and version', async t=>{
  const app=await mount(t),row={seq:7,version:1,status:'skipped',final:true,canRetry:true,sourceHash:'first',speaker:{id:'fish',name:'大肥鱼'}};
  let tree=app.renderer.render(app.module.__testing.ReportFeedback,{sessionId:'s1',row,onClose(){}});
  all(tree).find(element=>element.type==='textarea').props.onChange({target:{value:'只调整刚才那份'}});
  tree=app.renderer.render(app.module.__testing.ReportFeedback,{sessionId:'s1',row:{...row,sourceHash:'replacement'},onClose(){}});
  const submit=all(tree).find(element=>element.type==='button'&&element.children.includes('重新转述'));
  assert.equal(submit.props.disabled,true);await submit.props.onClick();
  assert.equal(app.requests.some(request=>request.url.endsWith('/feedback')),false);
});

test('a missing registry face or unsupported host keeps the official entry', async (t) => {
  for (const prepare of [
    ({ slots }) => { slots.entries = undefined; },
    ({ official }) => { official.locale = 'future-chat'; },
    ({ official }) => { official.children['future.child'] = { kind: 'single', scope: 'session' }; },
    ({ official }) => { official.store = {}; },
  ]) {
    const app = await mount(t, { prepare });
    assert.equal(app.own(), undefined);
    assert.equal(app.module.__testing.getChatRendererState().status, 'incompatible');
    assert.equal(app.official.component, AssistantNodeView);
  }
});

test('missing or foreign Content Factories prevent takeover instead of drawing incomplete rows', async (t) => {
  for (const prepare of [
    ({ factories }) => factories.delete('factory:conversation.images.content'),
    ({ factories }) => { factories.get('factory:conversation.chat.reasoning.content').registrant = 'another-plugin'; },
  ]) {
    const app = await mount(t, { prepare });
    assert.equal(app.own(), undefined);
    assert.equal(app.module.__testing.getChatRendererState().reason, 'official-factory-unavailable');
  }
});

const reasoningSlot = 'conversation.chat.reasoning.body';
const translationOutlet = 'persona-shell.reasoning.body';
function TranslationBody() {}
const translationOptions = {
  name: reasoningSlot, module: '@deepseek-ai/dsh-experimental-client-ui-cot-translation',
  locale: 'cotTranslation', inject: sessionId => ({ sessionId }),
};

test('official translation receives the untouched reasoning through its own session outlet', async t => {
  const app = await mount(t);
  const stop = app.slots.register(translationOptions, TranslationBody);
  await flush();
  assert.equal(app.module.__testing.getChatRendererState().translated, true);
  assert.equal(app.own().options.children[translationOutlet].scope, 'session');
  assert.equal(app.own().options.children[reasoningSlot], undefined);
  const [relay] = app.slots.entries(translationOutlet);
  assert.equal(relay.component, TranslationBody);
  assert.equal(relay.inject, translationOptions.inject);
  assert.equal(relay.locale, translationOptions.locale);
  const raw = { kind: 'reasoning', text: 'raw reasoning' };
  const node = nodeOf([raw, { kind: 'text', text: 'original report' }]);
  const renderSlot = (slot, owner) => ({ slot, owner });
  const view = first(app.render(node, { renderSlot, renderFactorySlot: slot => slot }));
  assert.equal(view.props.node.data.blocks[0], raw);
  const owner = { rawText: raw.text, text: 'reasoning', running: true };
  const anchor = view.props.renderSlot(reasoningSlot, owner);
  assert.equal(anchor.props['data-slot'], reasoningSlot);
  assert.equal(anchor.children[0].slot, translationOutlet);
  assert.equal(anchor.children[0].owner, owner);
  assert.equal(view.props.renderSlot('conversation.chat.message.images', {}).children[0], 'conversation.images.content');
  assert.equal(app.requests.some(request => /translate/i.test(request.url)), false);
  stop(); await flush();
  assert.equal(app.slots.entries(translationOutlet).length, 0);
  assert.ok(app.own());
  assert.equal(app.module.__testing.getChatRendererState().translated, false);
  app.slots.register(translationOptions, TranslationBody); await flush();
  assert.equal(app.slots.entries(translationOutlet).length, 1);
  app.dispose();
  assert.equal(app.slots.entries(translationOutlet).length, 0);
  assert.equal(app.slots.entriesOfSlot(reasoningSlot)[0].component, TranslationBody);
});

test('a stable translation outlet tracks a replacement official image factory', async t => {
  const app = await mount(t);
  app.slots.register(translationOptions, TranslationBody); await flush();
  const node = nodeOf(), renderSlot = () => 'translation';
  const render = renderFactorySlot => first(app.render(node, {renderSlot,renderFactorySlot})).props.renderSlot;
  const oldFactory = () => 'old', newFactory = () => 'new';
  const original = render(oldFactory);
  assert.equal(render(oldFactory), original);
  const next = render(newFactory);
  assert.equal(next('conversation.chat.message.images', {}).children[0], 'new');
  assert.equal(next(reasoningSlot, {}).children[0], 'translation');
  assert.equal(render(newFactory), next);
});

test('foreign, changed, or competing reasoning providers stay entirely native', async t => {
  const app = await mount(t);
  for (const change of [{ module: 'other' }, { priority: -2 }, { locale: 'unknown' }, { inject: undefined }, { children: {} }]) {
    const stop = app.slots.register({ ...translationOptions, ...change }, TranslationBody);
    await flush();
    assert.equal(app.own(), undefined);
    assert.equal(app.slots.entries(translationOutlet).length, 0);
    stop(); await flush();
  }
  app.slots.register(translationOptions, TranslationBody); await flush();
  const stop = app.slots.register({ name: reasoningSlot, priority: 120 }, () => null);
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.slots.entries(translationOutlet).length, 0);
  stop(); await flush();
  assert.ok(app.own());
  app.slots.reportEntryError(reasoningSlot, app.slots.entries(reasoningSlot)[0]);
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.slots.entries(translationOutlet).length, 0);
});

test('a translation outlet error releases the wrapper without retiring the official provider', async t => {
  const app = await mount(t);
  app.slots.register(translationOptions, TranslationBody); await flush();
  app.slots.reportEntryError(translationOutlet, app.slots.entries(translationOutlet)[0]);
  await flush(); await app.tick(5000);
  assert.equal(app.own(), undefined);
  assert.equal(app.module.__testing.getChatRendererState().status, 'error');
  assert.equal(app.slots.entries(translationOutlet).length, 0);
  assert.equal(app.slots.entriesOfSlot(reasoningSlot)[0].component, TranslationBody);
});

test('a new child-slot override releases takeover immediately, and its removal restores delegation', async (t) => {
  const app = await mount(t);
  const stop = app.slots.register({ name: 'conversation.chat.reasoning.body', priority: -5, registrant: 'another-plugin' }, () => null);
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.module.__testing.getChatRendererState().reason, 'child-slot-conflict');
  stop(); await flush();
  assert.ok(app.own());
  assert.equal(app.official.component, AssistantNodeView);
});

test('even an inactive child override with an identical component name opts out of delegation', async (t) => {
  const app = await mount(t);
  const component = app.slots.entries('conversation.chat.message.images')[0].component;
  const stop = app.slots.register({ name: 'conversation.chat.message.images', priority: 101 }, component);
  await flush();
  assert.equal(app.own(), undefined);
  stop(); await flush(); assert.ok(app.own());
});

test('assistant conflicts exit safely but other keyed cells do not affect the adapter', async (t) => {
  const app = await mount(t);
  app.slots.register({ name: CHAT_SLOT, key: 'some-other-node', registrant: 'another-plugin' }, () => null);
  await flush(); assert.ok(app.own());
  const stop = app.slots.register({ name: CHAT_SLOT, key: 'assistant-step', priority: -10, registrant: 'another-plugin' }, () => null);
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.module.__testing.getChatRendererState().reason, 'assistant-slot-conflict');
  stop(); await flush(); assert.ok(app.own());
});

test('quiet factory loss is caught by the settings heartbeat and is retried after restoration', async (t) => {
  const app = await mount(t);
  const factory = app.factories.get('factory:conversation.images.content');
  app.factories.delete('factory:conversation.images.content');
  await app.tick(5000);
  assert.equal(app.own(), undefined);
  app.factories.set('factory:conversation.images.content', factory);
  await app.tick(5000); assert.ok(app.own());
});

test('an entry crash exits once and does not reinstall a failing renderer on each poll', async (t) => {
  const app = await mount(t);
  app.slots.reportEntryError(CHAT_SLOT, app.own().entry);
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.module.__testing.getChatRendererState().status, 'error');
  await app.tick(5000); assert.equal(app.own(), undefined);
  app.settings.enabled = false; await app.tick(5000);
  app.settings.enabled = true; await app.tick(5000); assert.ok(app.own(), 'an explicit off/on allows recovery');
});

test('a Content Factory crash also relinquishes the assistant slot', async (t) => {
  const app = await mount(t);
  app.slots.reportEntryError('factory:conversation.images.content', { component() {} });
  await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.module.__testing.getChatRendererState().status, 'error');
});

test('official renderer removal and re-registration use the new entry without stale ownership', async (t) => {
  const app = await mount(t);
  app.disposeOfficial(); await flush();
  assert.equal(app.own(), undefined);
  const { component, options, ...metadata } = app.official;
  app.slots.register({ name: CHAT_SLOT, ...options, ...metadata, registrant: CHAT_MODULE }, component);
  await flush(); assert.ok(app.own());
  assert.equal(app.module.__testing.resolveChatDelegate(app.slots, app.own().component).entry,
    app.slots.entries(CHAT_SLOT).find((entry) => entry.registrant === CHAT_MODULE));
});

test('disabled startup retains delegated report tools and unload releases all observers', async (t) => {
  const disabled = await mount(t, { enabled: false });
  assert.ok(disabled.own());
  assert.equal(first(disabled.render(nodeOf())).props.node.data.blocks[0].text,'original report');
  const app = await mount(t);
  app.render(nodeOf());
  assert.ok(app.subscriberCount() > 0);
  app.dispose(); await flush();
  assert.equal(app.own(), undefined);
  assert.equal(app.slots.entriesOfSlot(CHAT_SLOT)[0], app.official);
  assert.equal(app.subscriberCount(), 0);
  assert.equal(app.timers.size, 0);
  assert.equal(app.intervals.size, 0);
});

test('recall respects room scope and includes pending plain text in newest-first order', async t => {
  const app = await mount(t);
  const { chatInputHistory } = app.module.__testing;
  const group = (head, text) => ({head, parts:[{text}]});
  const queue = (scopeKey, status, text) => ({scopeKey,status,parts:[{text}]});
  const groups = [group({scopeKey:null,contextKey:null},'legacy'),group({},'unknown'),
    group({contextKey:'current'},'old'),group({scopeKey:'other',contextKey:'current'},'foreign'),
    group({scopeKey:'current'},'new')];
  const queued = [queue(null,'pending','unknown'),queue('current','sending','sending'),queue('current','failed','failed'),
    queue('other','pending','foreign'),queue('current','pending','pending'),
    {scopeKey:'current',status:'pending',parts:[{text:'image',images:[{}]},{text:' '}] }];
  assert.deepEqual(Array.from(chatInputHistory(groups,queued,'current'), part=>part.text),['pending','sending','new','old']);
});

test('unavailable reader services cannot prevent mounting the remaining integrations', async t => {
  const app = await mount(t);
  const { mountReportExtensions, ProgressNotice } = app.module.__testing;
  const failure = () => { throw Error('optional host service changed'); };
  const visited = [];
  mountReportExtensions({slots:{inject:failure},inject(keys,setup){
    visited.push(keys[0]);
    if(keys[0]==='uiSession.sessionStatus') return setup({effect:fn=>fn(),get:()=>({getSnapshot:failure,subscribe:()=>({})})});
    const broken={register:failure,openTabIn:failure};
    setup({effect:fn=>fn(),get:()=>broken,slots:{inject:failure}});
  }});
  assert.deepEqual(visited,['uiSession.sessionStatus','sessionPanelActivities','sidebarRightTabs']);
  assert.doesNotThrow(()=>mountReportExtensions({slots:{inject:failure},inject:failure}));
  assert.equal(app.renderer.render(ProgressNotice,{sessionId:'s1'}),null);
});

test('progress has a separate list dock and its default-off component starts no poll or view lease', async (t) => {
  const app = await mount(t);
  const dock = app.registrations.find((entry) => entry.options.name === 'conversation.input.dock');
  assert.equal(dock.component, app.module.__testing.ProgressNotice);
  const before = app.timers.size;
  const tree = app.renderer.render(dock.component, { sessionId: 's1' });
  assert.equal(tree, null);
  assert.equal(app.timers.size, before);
  assert.equal(app.requests.filter((request) => request.url.endsWith('/progress-view')).length, 0);
});

test('progress subscribes before any assistant exists, prefixes plain text locally and releases its view', async (t) => {
  const text = '<img src=x onerror=alert(1)> 还没有新的正文。';
  const app = await mount(t, { host: { rev: 1, rows: [], sessionEnabled: true,
    settings: { enabled: true, progressNotices: true }, progress: { text, source: 'observed facts' } } });
  const { ProgressNotice, PROGRESS_PREFIX } = app.module.__testing;
  app.module.__testing.setProgressEnabled(true);
  await app.refresh();
  const tree = app.renderer.render(ProgressNotice, { sessionId: 's1', t: (key) => key });
  assert.equal(tree.props.role, 'status');
  assert.equal(tree.props['data-persona-shell'], 'progress');
  assert.match(tree.props['aria-label'], /插件生成/);
  assert.ok(all(tree).some((node) => node.children.includes(PROGRESS_PREFIX)));
  assert.ok(all(tree).some((node) => node.children.includes(text)), 'model output stays escaped text, not HTML/Markdown');
  assert.ok(!all(tree).some((node) => node.type === 'img' || node.props.dangerouslySetInnerHTML));
  await app.tick(0);
  assert.ok(app.requests.some((request) => request.url.includes('/state?') && request.url.includes('viewing=1')));
  const views = () => app.requests.filter((request) => request.url.endsWith('/progress-view')).map((request) => JSON.parse(request.options.body));
  assert.equal(views().at(-1).visible, true);
  const table = new Map([['other',{pendingInteraction:{}}]]);
  let update, release;
  app.module.__testing.mountReportExtensions({slots:{inject(){}},inject(names, install) {
    if(names[0] !== 'uiSession.sessionStatus')return;
    install({get:()=>({getSnapshot:()=>table,subscribe:fn=>{update=fn;return()=>{update=null;};}}),effect:fn=>{release=fn();}});
  }});
  assert.ok(app.renderer.render());
  table.set('s1',{pendingInteraction:{}});update();
  assert.equal(app.renderer.render(), null, 'official pending interaction takes priority');
  assert.equal(views().at(-1).visible,true);
  table.clear();update();assert.ok(app.renderer.render());release();
  app.state.progress = undefined; await app.refresh();
  assert.equal(app.renderer.render(), null, 'main output can remove the notice without changing any assistant node');
  app.dispose(); await flush();
  assert.equal(views().at(-1).visible, false);
  assert.equal(app.timers.size, 0);
});

test('cross-language final fallback renders precision offer banner, supports dismiss/re-entry, and renders semantic review card below report', async (t) => {
  const original = 'Goal complete. 62 files audited and 8 checks passed.';
  const translated = '目标完成，已审计 62 个文件，8 项检查全部通过。';
  const app = await mount(t, {
    host: {
      rev: 1,
      settings: { reviewThreshold: 0 },
      rows: [{
        seq: 7, version: 1, status: 'skipped', reason: 'source-quantity-change', final: true, canRetry: true,
        speaker: { id: 'fish', name: '大肥鱼' },
        precisionOffer: { sourceLanguage: 'en', targetLanguage: 'zh', reason: 'source-quantity-change' },
      }],
    },
  });
  await app.refresh();
  let tree = app.render(nodeOf([{ kind: 'text', text: original }]));
  const { PrecisionOfferBanner, PrecisionReviewCard, ReviewHint, ComparisonDialog } = app.module.__testing;

  // Offer banner sits above the official report before user action.
  const offer = all(tree).find((el) => el.type === PrecisionOfferBanner);
  assert.ok(offer, 'cross-language fallback shows the precision rewrite offer banner');
  assert.ok(all(tree).indexOf(offer) < all(tree).indexOf(first(tree)));

  // Dismissing hides the banner but leaves a quiet re-entry button inside fallback-reason.
  offer.props.onDismiss();
  tree = app.renderer.render();
  assert.equal(all(tree).find((el) => el.type === PrecisionOfferBanner), undefined);
  const fallbackDetails = all(tree).find((el) => el.props?.['data-persona-shell'] === 'fallback-reason');
  const reentry = all(fallbackDetails).find((el) => el.type === 'button' && el.children.includes('启用高精度转述'));
  assert.ok(reentry, 'dismissing still preserves a re-entry trigger inside fallback details');

  // Re-triggering sends POST /precision-rewrite with action=run.
  await reentry.props.onClick();
  const precisionCall = app.requests.find((req) => req.url.endsWith('/precision-rewrite'));
  assert.ok(precisionCall, 'clicking precision rewrite dispatches POST /precision-rewrite');
  const {requestId,...runBody}=JSON.parse(precisionCall.options.body);
  assert.ok(requestId);
  assert.deepEqual(runBody, {
    action: 'run', sessionId: 's1', seq: 7, version: 1, personaId: 'fish',
  });

  // Once settled with independent semantic review, PrecisionReviewCard sits below the report
  // and suppresses the redundant local lexical ReviewHint.
  const lexicalReview = assessRewrite({ original, candidate: translated, maskedOriginal: original, maskedCandidate: translated });
  const precision = {
    version: 1, method: 'llm-semantic-v1', verdict: 'mismatch', confidence: 64,
    summary: '存在细微语义差异，请对照原文确认。',
    issues: ['原句限制条件表达不够明确'],
    sourceLanguage: 'en', targetLanguage: 'zh',
    sourceHash: lexicalReview.sourceHash, targetHash: lexicalReview.targetHash,
  };
  app.state.rows = [{
    seq: 7, version: 2, status: 'ready', text: translated, final: true, canRetry: true,
    speaker: { id: 'fish', name: '大肥鱼' }, review: lexicalReview, precision,
  }];
  await app.refresh();
  tree = app.renderer.render();
  assert.equal(first(tree).props.node.data.blocks[0].text, translated);
  const card = all(tree).find((el) => el.type === PrecisionReviewCard);
  assert.ok(card, 'independent semantic review card renders below the rewritten report');
  assert.ok(all(tree).indexOf(card) > all(tree).indexOf(first(tree)));
  assert.equal(all(tree).find((el) => el.type === ReviewHint), undefined,
    'redundant local lexical bigram hint is suppressed when LLM semantic review is present');

  // Clicking onCompare inside PrecisionReviewCard opens the official ComparisonDialog.
  card.props.onCompare();
  tree = app.renderer.render();
  const comparison = all(tree).find((el) => el.type === ComparisonDialog);
  assert.ok(comparison);
  assert.equal(comparison.props.original, original);
  assert.equal(comparison.props.persona, translated);
});

test('semantic review cards accept decimal scores and reject corrupt issue entries', async (t) => {
  const app = await mount(t);
  const { validPrecisionReview, reviewFingerprint } = app.module.__testing;
  const original = 'The backup has not been verified.';
  const translated = '备份尚未核实。';
  const row = {
    status: 'ready', text: translated,
    precision: {
      version: 1, method: 'llm-semantic-v1', verdict: 'minor-diff', confidence: 89.5,
      summary: '保留了待核实状态。', issues: ['表述略简短。'],
      sourceHash: reviewFingerprint(original), targetHash: reviewFingerprint(translated),
    },
  };
  assert.equal(validPrecisionReview(row, original), true);
  for (const issue of [null, undefined, 1, false, {}, [], '', '  \n\t']) {
    assert.equal(validPrecisionReview({ ...row, precision: { ...row.precision, issues: [issue] } }, original), false);
  }
  assert.equal(validPrecisionReview({ ...row, precision: { ...row.precision, issues: [] } }, original), true);
  for (const confidence of [NaN, Infinity, -1, 101, '89.5']) {
    assert.equal(validPrecisionReview({ ...row, precision: { ...row.precision, confidence } }, original), false);
  }
});
