// Real React and Edge interactions with controlled Host responses. No provider calls.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { makeReportSource } from '../../lib/report-visualization.js';
import { reviewFingerprint } from '../../lib/review.js';

const { values } = parseArgs({ options: {
  deps: { type: 'string' }, 'browser-deps': { type: 'string' },
  executable: { type: 'string' }, output: { type: 'string' },
} });
assert.ok(values.deps, 'Pass --deps <React/esbuild package.json>');
const deps = createRequire(path.resolve(values.deps));
const browserDeps = createRequire(path.resolve(values['browser-deps'] ?? values.deps));
const { buildSync } = deps('esbuild');
const { chromium } = browserDeps('playwright');
const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8');
const original = 'Audit complete. All 12 checks passed.\n\nThe backup remains unverified. Run `npm run deploy` only after approval.';
const candidate = '审计完成，12 项检查全部通过。\n\n备份仍未验证，获得批准后才能运行 `npm run deploy`。';
const reportSource = makeReportSource({ sessionId: 'work', seq: 10, text: original });
const seedRow = {
  seq: 10, version: 1, final: true, status: 'skipped', reason: 'source-quantity-change',
  speaker: { id: 'whale', name: '大肥鱼', mode: 'voice' }, sourceHash: reviewFingerprint(original),
  precisionOffer: { sourceLanguage: 'en', targetLanguage: 'zh', reason: 'source-quantity-change' },
};
const precision = {
  version: 1, method: 'llm-semantic-v1', verdict: 'consistent', confidence: 94,
  summary: '检查数量、未验证状态与批准条件都保留完整。', issues: [],
  sourceLanguage: 'en', targetLanguage: 'zh',
  sourceHash: reviewFingerprint(original), targetHash: reviewFingerprint(candidate),
};
const entry = `
  import * as React from ${JSON.stringify(deps.resolve('react'))};
  import * as ReactDOM from ${JSON.stringify(deps.resolve('react-dom'))};
  import { createRoot } from ${JSON.stringify(deps.resolve('react-dom/client'))};
  const h = React.createElement;
  let plugin;
  const MarkdownText = ({ text }) => h('div', { 'data-markdown': '' },
    ...text.split('\\n\\n').map((part, i) => h('p', { key: i }, part)));
  window.__ModuleLoader__ = { load(definition) { plugin = definition.factory(id => {
    if (id === 'react') return React;
    if (id === 'react-dom') return ReactDOM;
    if (id === 'react-dom/client') return { createRoot };
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return { MarkdownText };
    throw Error(id);
  }); } };
  ${source}
  const original = ${JSON.stringify(original)};
  const candidate = ${JSON.stringify(candidate)};
  const host = window.precisionHost = {
    row: ${JSON.stringify(seedRow)}, rev: 1, posts: [], reads: [], sessionId: 'work',
    globalEnabled: true, sessionEnabled: true, controlRev: 1,
  };
  const respond = (value, status = 200) => ({ ok: status < 300, status, json: async () => structuredClone(value) });
  const pending = new Map();
  const refresh = () => plugin.__testing.refreshState(host.sessionId);
  window.setPrecisionControls = (patch, revision = host.controlRev + 1) => {
    const settings = { globalEnabled: host.globalEnabled, sessionEnabled: host.sessionEnabled, ...patch };
    if (revision >= host.controlRev) Object.assign(host, settings, { controlRev: revision });
    plugin.__testing.applyControls({ instanceId: 'precision-test', controlRev: revision,
      settings: { enabled: settings.globalEnabled },
      sessionSwitches: { instanceId: 'precision-test', rev: revision, values: { [host.sessionId]: settings.sessionEnabled } },
    }, revision);
  };
  window.advancePrecision = async stage => {
    host.row.precisionStage = stage;
    host.rev++;
    await refresh();
  };
  window.finishPrecision = async (verdict = 'consistent') => {
    const record = ${JSON.stringify(precision)};
    if (verdict === 'mismatch') Object.assign(record, {
      verdict, confidence: 58, summary: '批准条件有语义偏差，建议对照原文。', issues: ['批准后执行被表述成可以立即执行。'],
      locations: [{ index:0, original:[${original.indexOf('only after approval')},${original.indexOf('only after approval')+19}], persona:[${candidate.indexOf('获得批准后')},${candidate.indexOf('获得批准后')+5}] }],
    });
    Object.assign(host.row, { status: 'ready', version: host.row.version + 1, text: candidate,
      retrying: false, precision: record,
      review: { editScore: 0.8, reasons: ['condition-change'], sourceHash: record.sourceHash, targetHash: record.targetHash },
    });
    delete host.row.precisionOffer;
    delete host.row.precisionStage;
    host.rev++;
    pending.get('work')?.(respond({ ok: true, precision: record }));
    pending.delete('work');
    await refresh();
  };
  window.failPrecision = async (error = 'precision-thinking-unavailable', sessionId = host.sessionId) => {
    if (sessionId === host.sessionId) {
      host.row.retrying = false;
      delete host.row.precisionStage;
      host.rev++;
    }
    pending.get(sessionId)?.(respond({ error }, 422));
    pending.delete(sessionId);
    await refresh();
  };
  window.fetch = async (url, options = {}) => {
    const parsed = new URL(url, 'https://fixture.invalid');
    if (parsed.pathname.endsWith('/state')) {
      if (parsed.searchParams.has('wait')) await new Promise(done => setTimeout(done, 100));
      return respond({ instanceId: 'precision-test', rev: host.rev, sessionEnabled: true, switchesReady: true,
        settings: { enabled: true, reviewNotice: true }, rows: [host.row], reports: [{ seq: 10, final: true, available: true, hash: ${JSON.stringify(reportSource.hash)} }],
      });
    }
    if (parsed.pathname.endsWith('/precision-rewrite')) {
      const body = JSON.parse(options.body);
      host.posts.push(body);
      if (body.action === 'run') {
        host.row.retrying = true;
        host.row.precisionStage = 'rewriting';
        host.rev++;
        void refresh();
        return await new Promise(resolve => pending.set(body.sessionId, resolve));
      }
      host.row.retrying = false;
      delete host.row.precisionStage;
      host.rev++;
      pending.get(body.sessionId)?.(respond({ error: 'precision-cancelled' }, 409));
      pending.delete(body.sessionId);
      return respond({ ok: true, cancelled: true });
    }
    if (parsed.pathname.endsWith('/report-visualization')) {
      host.reads.push({ method: options.method ?? 'GET', query: parsed.search });
      return respond({ available: true, source: ${JSON.stringify(reportSource)}, cached: false, running: false });
    }
    return respond({});
  };
  plugin.__testing.mountReportExtensions({slots:{inject(){}}, inject(keys,setup){
    if(keys[0]==='sessionPanelActivities')setup({effect:fn=>fn(),get:()=>({register(def){window.panel=def;return()=>{};}})});
  }});
  plugin.__testing.applyControls({ instanceId: 'precision-test', controlRev: 1,
    settings: { enabled: true }, sessionSwitches: { rev: 1, values: {} } }, 1);
  function OfficialReport({ node }) {
    return h('section', { 'data-official-report': '' },
      ...node.data.blocks.map((block, index) => h('p', { key: index }, block.text)));
  }
  function App() {
    const [, update] = React.useState(0);
    window.changeReport = async () => {
      host.sessionId = 'other';
      host.row = ${JSON.stringify(seedRow)};
      host.rev++;
      await refresh();
      update(n => n + 1);
    };
    const node = { key: 'assistant:10', data: { status: 'settled', blocks: [{ kind: 'text', text: original }], finalNode: { seq: 10 } } };
    return h(plugin.__testing.PersonaStep, { delegate: { entry: { component: OfficialReport } }, node,
      sessionId: host.sessionId, renderFactorySlot: () => null });
  }
  createRoot(document.getElementById('app')).render(h(App));
`;
const bundle = buildSync({ stdin: { contents: entry, resolveDir: path.dirname(deps.resolve('react')) },
  bundle: true, write: false, platform: 'browser', format: 'iife',
  define: { 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent',
}).outputFiles[0].text;
const browser = await chromium.launch({ headless: true, ...(values.executable ? { executablePath: values.executable } : {}) });
const errors = [];
const external = [];
const results = [];
const styles = `
  :root { --dsw-alias-label-primary:#243244;--dsw-alias-label-secondary:#697587;--dsw-alias-brand-primary:#416db5;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#f5f7fa;--dsw-alias-border-l1:#dce2e9 }
  :root[data-theme=dark] { --dsw-alias-label-primary:#e2e7ef;--dsw-alias-label-secondary:#a5b2c4;--dsw-alias-brand-primary:#8aaff1;--dsw-alias-bg-layer-1:#19212e;--dsw-alias-bg-layer-2:#222d3e;--dsw-alias-border-l1:#364459 }
  * {box-sizing:border-box} body {margin:0;padding:20px;font:14px/1.7 system-ui,sans-serif;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
  #app {max-width:740px;margin:40px auto} [data-official-report] {white-space:pre-wrap;overflow-wrap:anywhere} p {line-height:1.7}
`;
async function prepare(theme = 'light', width = 1100) {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) external.push(request.url()); });
  await page.setContent(`<html data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style></head><body><main id="app"></main></body></html>`);
  await page.addScriptTag({ content: bundle });
  try {
    await page.getByRole('button', { name: '启用高精度转述', exact: true }).waitFor();
  } catch (error) {
    console.error(JSON.stringify({ errors, body: await page.locator('body').innerText() }));
    throw error;
  }
  return page;
}
const offer = page => page.locator('[data-persona-shell="precision-offer"]');
const card = page => page.locator('[data-persona-shell="precision-review"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function screenshot(page, filename) {
  if (!values.output) return;
  mkdirSync(values.output, { recursive: true });
  await page.evaluate(async () => {
    const panels = [...document.querySelectorAll('[data-persona-shell="precision-offer"],[data-persona-shell="precision-review"]')];
    await Promise.all(panels.flatMap(panel => panel.getAnimations().map(animation => animation.finished.catch(() => {}))));
  });
  await page.screenshot({ path: path.join(values.output, filename), fullPage: true });
}
try {
  for (const theme of ['light', 'dark']) {
    for (const width of [1100, 390, 280]) {
      const page = await prepare(theme, width);
      assert.equal(await page.locator('[data-official-report]').innerText(), original);
      assert.equal(await page.evaluate(() => window.precisionHost.posts.length), 0, 'the offer never dispatches by itself');
      await screenshot(page, `offer-${theme}-${width}.png`);
      await button(page, '暂不需要').click();
      await offer(page).waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-persona-shell="fallback-reason"] summary').evaluate(node => node === document.activeElement), true,
        'dismissing the offer returns focus to this report fallback explanation');
      await page.getByText('为什么显示原文', { exact: true }).click();
      await button(page, '启用高精度转述').click();
      await offer(page).getByText(/第 1\/2 步/).waitFor();
      assert.equal(await button(page, '正在思考转写…').isDisabled(), true);
      await page.evaluate(() => window.advancePrecision('reviewing'));
      await offer(page).getByText(/第 2\/2 步/).waitFor();
      assert.deepEqual(await page.evaluate(()=>{
        const store=window.panel.observe('work');const [item]=store.getSnapshot();window.oldActivity=item;
        item.action.onClick();return [item.text, document.activeElement.dataset.personaShell,window.panel.observe('other').getSnapshot().length];
      }),['正在进行高精度转述','precision-offer',0]);
      if(width===390)await button(page, '停止').click();
      else assert.equal(await page.evaluate(()=>window.oldActivity.onStop()),true);
      await button(page, '启用高精度转述').waitFor();
      await offer(page).getByRole('alert').filter({ hasText: '已停止' }).waitFor();
      assert.equal(await page.locator('[data-official-report]').innerText(), original);
      await button(page, '启用高精度转述').click();
      await page.evaluate(() => window.advancePrecision('reviewing'));
      assert.equal(await page.evaluate(()=>window.oldActivity.onStop()),false);
      const verdict = width === 390 ? 'mismatch' : 'consistent';
      await page.evaluate(verdict => window.finishPrecision(verdict), verdict);
      await card(page).waitFor();
      assert.equal(await card(page).locator('.dsh-persona-precision-score').innerText(),
        `语义一致性评分 ${verdict === 'mismatch' ? 58 : 94}/100`);
      assert.equal(await page.locator('[data-official-report]').innerText(), candidate);
      assert.equal(await page.locator('[data-persona-shell="review-hint"]').count(), 0, 'semantic review replaces the local wording marker');
      assert.equal(await card(page).locator('details').evaluate(node => node.open), verdict === 'mismatch');
      const geometry = await card(page).evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const report = document.querySelector('[data-official-report]').getBoundingClientRect();
        return { below: bounds.top >= report.bottom, left: bounds.left, right: bounds.right,
          overflow: document.documentElement.scrollWidth > innerWidth,
          background: getComputedStyle(node).backgroundColor };
      });
      assert.equal(geometry.below, true, 'review appears below the unchanged official renderer');
      assert.equal(geometry.overflow, false);
      assert.ok(geometry.left >= 0 && geometry.right <= width);
      assert.equal(geometry.background, theme === 'dark' ? 'rgb(34, 45, 62)' : 'rgb(245, 247, 250)');
      await screenshot(page, `review-${theme}-${width}.png`);
      if (verdict === 'mismatch') {
        await button(page, '语义审查发现差异，点此核对').click();
        const quotes = page.locator('.persona-shell-comparison mark');
        await quotes.first().waitFor();
        assert.deepEqual(await quotes.allTextContents(), ['only after approval','获得批准后']);
        await page.keyboard.press('Escape');
        await quotes.first().waitFor({state:'detached'});
        await button(page,'定位差异').click();
        await quotes.first().waitFor();
        await page.keyboard.press('Escape');
        await quotes.first().waitFor({state:'detached'});
      }
      await button(page, '对照原文').click();
      const comparison = page.getByRole('dialog', { name: '原文对照', exact: true });
      await comparison.waitFor();
      assert.equal(await comparison.locator('[data-comparison-side="original"]').innerText(), original);
      const personaTab = comparison.getByRole('tab', { name: '人格版', exact: true });
      if (await personaTab.isVisible()) await personaTab.click();
      assert.equal(await comparison.locator('[data-comparison-side="persona"]').innerText(), candidate);
      await page.keyboard.press('Escape');
      await comparison.waitFor({ state: 'detached' });
      await button(page, '阅读报告').click();
      const reader = page.getByRole('dialog', { name: '报告阅读页', exact: true });
      await reader.getByLabel('原始报告全文', { exact: true }).waitFor();
      assert.equal(await reader.getByLabel('原始报告全文', { exact: true }).innerText(), original);
      assert.equal(await page.evaluate(() => window.precisionHost.reads.some(read => read.method === 'POST')), false);
      await page.keyboard.press('Escape');
      await reader.waitFor({ state: 'detached' });
      const posts = await page.evaluate(() => window.precisionHost.posts);
      assert.ok(posts[0].requestId && posts[0].requestId===posts[1].requestId && posts[2].requestId!==posts[1].requestId);
      assert.equal(await page.evaluate(()=>window.panel.observe('work').getSnapshot().length),0);
      assert.deepEqual(posts.map(post => post.action), ['run', 'cancel', 'run']);
      results.push({ theme, width, verdict, geometry, posts: posts.length });
      await page.close();
    }
  }
  const failed = await prepare();
  await button(failed, '启用高精度转述').click();
  await failed.evaluate(() => window.failPrecision());
  await offer(failed).getByRole('alert').filter({ hasText: '无法启用思考' }).waitFor();
  assert.equal(await failed.locator('[data-official-report]').innerText(), original);
  assert.equal(await button(failed, '启用高精度转述').isEnabled(), true);
  await failed.close();

  for (const scope of ['globalEnabled', 'sessionEnabled']) {
    const toggled = await prepare();
    await toggled.evaluate(scope => window.setPrecisionControls({ [scope]: false }), scope);
    await offer(toggled).waitFor({ state: 'detached' });
    assert.equal(await button(toggled, '启用高精度转述').count(), 0, 'disabled rewriting hides a stale offer');
    assert.equal(await button(toggled, '调整表达').isEnabled(), true);
    await button(toggled, '调整表达').click();
    const feedback = toggled.getByRole('dialog', { name: '调整这份汇报的表达', exact: true });
    await feedback.waitFor();
    await toggled.keyboard.press('Escape');
    await feedback.waitFor({ state: 'detached' });
    await toggled.evaluate(scope => window.setPrecisionControls({ [scope]: true }), scope);
    await offer(toggled).waitFor();
    await button(toggled, '暂不需要').click();
    await toggled.getByText('为什么显示原文', { exact: true }).click();
    await button(toggled, '启用高精度转述').waitFor();
    await toggled.evaluate(scope => {
      window.setPrecisionControls({ [scope]: false });
      window.setPrecisionControls({ [scope]: true });
      window.setPrecisionControls({ [scope]: false });
      window.setPrecisionControls({ [scope]: true }, window.precisionHost.controlRev - 1);
    }, scope);
    await button(toggled, '启用高精度转述').waitFor({ state: 'detached' });
    assert.equal(await offer(toggled).count(), 0, 'older toggle replies cannot restore the offer');
    assert.equal(await button(toggled, '调整表达').isEnabled(), true);
    assert.equal(await toggled.evaluate(() => window.precisionHost.posts.length), 0);
    await toggled.evaluate(scope => window.setPrecisionControls({ [scope]: true }), scope);
    await button(toggled, '启用高精度转述').waitFor();
    await toggled.close();
  }

  const switched = await prepare();
  await button(switched, '启用高精度转述').click();
  await switched.evaluate(() => window.changeReport());
  await button(switched, '启用高精度转述').waitFor();
  assert.equal(await button(switched, '启用高精度转述').isEnabled(), true, 'an old report request cannot keep the next report busy');
  await button(switched, '启用高精度转述').click();
  await switched.evaluate(() => window.failPrecision('precision-review-failed', 'work'));
  await button(switched, '正在思考转写…').waitFor();
  assert.equal(await button(switched, '正在思考转写…').isDisabled(), true,
    'finishing the old request cannot unlock a new report request');
  assert.equal(await offer(switched).getByRole('alert').count(), 0, 'late errors from another report are ignored');
  await button(switched, '停止').click();
  await button(switched, '启用高精度转述').waitFor();
  await switched.close();

  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const result = { results,
    checks: ['dismiss-focus-return', 'global-disable-stale-offer', 'session-disable-stale-offer',
      'rapid-toggle-late-response', 'manual-feedback-while-disabled', 'unsupported-thinking', 'report-switch-pending-request'],
    errors, external, modelCalls: 0 };
  if (values.output) writeFileSync(path.join(values.output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
