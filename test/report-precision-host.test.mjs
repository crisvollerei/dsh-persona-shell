// Real Host integration for cross-language final-report high-precision rewrite
// (thinking rewrite + independent thinking semantic review + usage ledger + persistence).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture as hostFixture, flush } from './helpers/persona-chat-host.mjs';

const fixture = (t, options = {}) => hostFixture(t, {
  modelInfo: async () => ({ reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] } }),
  ...options,
});

const output = (text, finish = 'stop') => (async function* () {
  const split = Math.floor(text.length / 2);
  yield { type: 'text-delta', text: text.slice(0, split) };
  yield { type: 'text-delta', text: text.slice(split) };
  yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 60, reasoningTokens: 20, totalTokens: 180 } };
  if (finish !== null) yield { type: 'finish', reason: { kind: finish } };
})();

const emitEvent = (f, sessionId, seq, type, data) => f.bus.emit('session/event', {
  id: sessionId,
  header: {},
  append() { assert.fail('expression layer cannot write working history'); },
}, { seq, type, data });

const emitReport = (f, sessionId, seq, text) => emitEvent(f, sessionId, seq, 'assistant/message', {
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

const stateOf = async (f, sessionId) => (await f.request('state?session=' + encodeURIComponent(sessionId))).value;

const englishFinal = [
  'Goal complete. The audit, enforcement layer, blinded ablation, and report are all in place.',
  'Outcome: 62 Markdown files / 342 KB before, 30 agent-facing files / 159 KB after.',
  'Classification: 83 claims — 27 restated guidelines, 49 mechanically enforceable, 7 irreducible judgment calls.',
  'Enforcement: 12-file package, 8 check CLIs, 10 synthetic probes. Run `npm run verify` only after approval.',
].join('\n\n');

const precisionZhMasked = [
  '目标已经完成，审计、强制执行层、盲测消融和完整报告都已就位。',
  '结果：整理前 62 个 Markdown 文件（342 KB），整理后 30 个面向代理的文件（159 KB）。',
  '分类统计：83 条声明中，27 条重述规范、49 条可机械强制执行、7 条不可约减判断。',
  '执行层包含 12 个文件包、8 个检查 CLI 和 10 个合成探针。仅在批准后才可运行 [[0]]。',
].join('\n\n');

test('precision offers and direct requests follow both switches without spending model calls while disabled', async (t) => {
  const f = fixture(t, { script: () => output('完成，运行 [[0]]。') });
  await f.ready();
  const sessionId = 'precision-switch';
  emitReport(f, sessionId, 10, englishFinal);
  emitEvent(f, sessionId, 11, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const originalRow = (await stateOf(f, sessionId)).rows[0];
  assert.ok(originalRow.precisionOffer);
  for (const [route, enabled, allowed] of [
    ['session-switch', false, false], ['settings', false, false], ['session-switch', true, false],
    ['settings', true, true], ['settings', false, false], ['settings', true, true],
  ]) {
    const change = await f.request(route, route === 'settings' ? { enabled } : { sessionId, enabled });
    assert.equal(change.status, 200);
    const row = (await stateOf(f, sessionId)).rows[0];
    const request = { action: 'run', sessionId, seq: 10, version: row.version, personaId: row.speaker.id };
    if (!allowed) {
      const denied = await f.request('precision-rewrite', request);
      assert.equal(denied.value.error, 'rewrite-disabled');
      assert.equal(denied.status, 409);
    }
    assert.equal(Boolean(row.precisionOffer), allowed);
    assert.equal(row.version, originalRow.version);
    assert.equal(row.canRetry, true); // Manual feedback can still show its result inline.
    assert.equal(f.calls.length, 1);
  }
});

test('cross-language final fallback offers precision rewrite, runs two thinking calls, records usage, and survives restart', async (t) => {
  const calls = [];
  const f = fixture(t, {
    script(options, n) {
      calls.push({ ...options, n });
      // Call 1: automatic fast rewrite fails local quantity check (drops a number).
      if (n === 1) return output('目标完成了，这里有 62 个文件和 8 个检查，确认后运行 [[0]]。');
      // Call 2: high-precision thinking rewrite translates faithfully.
      if (n === 2) return output(precisionZhMasked);
      // Call 3: independent thinking semantic review returns structured confidence JSON.
      if (n === 3) {
        return output(JSON.stringify({
          verdict: 'consistent',
          confidence: 94,
          summary: '核心结论、全部统计数值、权限边界和技术命令均与英文原文一致。',
          issues: [],
        }));
      }
      throw Error('unexpected call ' + n);
    },
  });
  await f.ready();

  // Process step before turn/end does NOT get precisionOffer.
  emitReport(f, 'en-session', 10, englishFinal);
  await flush();
  const beforeEnd = (await stateOf(f, 'en-session')).rows[0];
  assert.equal(beforeEnd.status, 'skipped');
  assert.equal(beforeEnd.reason, 'source-quantity-change');
  assert.equal(beforeEnd.final, false);
  assert.equal(beforeEnd.precisionOffer, undefined);

  const nonFinalAttempt = await f.request('precision-rewrite', {
    action: 'run', sessionId: 'en-session', seq: 10, version: beforeEnd.version, personaId: beforeEnd.speaker.id,
  });
  assert.equal(nonFinalAttempt.status, 400);
  assert.equal(nonFinalAttempt.value.error, 'precision-final-only');

  // Once turn/end marks it as a final report, precisionOffer appears automatically.
  emitEvent(f, 'en-session', 11, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const settled = (await stateOf(f, 'en-session')).rows[0];
  assert.equal(settled.final, true);
  assert.deepEqual(settled.precisionOffer, {
    sourceLanguage: 'en',
    targetLanguage: 'zh',
    reason: 'source-quantity-change',
  });

  // Trigger opt-in precision rewrite.
  const run = await f.request('precision-rewrite', {
    action: 'run', sessionId: 'en-session', seq: 10, version: settled.version, personaId: settled.speaker.id,
  });
  assert.equal(run.status, 200);
  assert.equal(run.value.ok, true);
  assert.equal(run.value.precision.confidence, 94);
  assert.equal(run.value.precision.verdict, 'consistent');

  // Verify both Step 1 and Step 2 ran with thinking enabled, and Step 2 had no persona card.
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(call => [call.provider, call.model]), [['p', 'm'], ['p', 'm'], ['p', 'm']]);
  assert.equal(calls[1].reasoningEffort, 'low');
  assert.match(calls[1].system, /跨语言高精度转述/);
  assert.equal(calls[2].reasoningEffort, 'low');
  assert.match(calls[2].system, /独立、客观的工程汇报语义审查员/);
  assert.doesNotMatch(calls[2].system, /鲸鱼娘|女仆|呆毛|魔丸|## 表达示例/);
  assert.match(calls[2].system, /"narratorRole":"main-worker"/);
  assert.match(calls[2].system, /"narratorAliases":\["大肥鱼（默认）","鲸鲸","大肥鱼"\]/);

  // Verify committed row state & usage accounting.
  const after = (await stateOf(f, 'en-session')).rows[0];
  assert.equal(after.status, 'ready');
  assert.equal(after.version, settled.version + 1);
  assert.equal(after.precisionOffer, undefined);
  assert.equal(after.text, precisionZhMasked.replace('[[0]]', '`npm run verify`'));
  assert.equal(after.precision.confidence, 94);
  assert.equal(after.precision.verdict, 'consistent');

  const usage = (await f.request('model-usage?days=1')).value;
  assert.equal(usage.purposes.find((p) => p.purpose === 'precision-rewrite')?.calls, 1);
  assert.equal(usage.purposes.find((p) => p.purpose === 'precision-review')?.calls, 1);

  // Verify persistence across Host restart.
  await f.dispose();
  const restarted = fixture(t, { storage: f.storage });
  await restarted.ready();
  const hydrated = (await stateOf(restarted, 'en-session')).rows[0];
  assert.equal(hydrated.status, 'ready');
  assert.equal(hydrated.text, after.text);
  assert.deepEqual(hydrated.precision, after.precision);
});

test('a saved precision route runs both stages on its thinking model after restart while ordinary rewriting stays on the fast model', async (t) => {
  const setup = fixture(t);
  await setup.ready();
  await setup.request('settings', { precisionProvider: ' review ', precisionModel: ' careful ' });
  await setup.dispose();

  const f = fixture(t, { storage: setup.storage,
    modelInfo: async (provider, model) => provider === 'review' && model === 'careful'
      ? { reasoning: { efforts: [{ id: 'off' }, { id: 'deep' }], defaultEffort: 'deep' } }
      : { reasoning: { efforts: [{ id: 'off' }] } },
    script(options, n) {
      if (n === 1) return output('完成，运行 [[0]]。');
      if (n === 2) return (async function* () {
        await f.request('settings', { precisionProvider: '', precisionModel: '' });
        yield* output(precisionZhMasked);
      })();
      return output(JSON.stringify({ verdict: 'consistent', confidence: 94, summary: '数量和执行条件一致。', issues: [] }));
    },
  });
  await f.ready();
  const saved = (await f.request('settings')).value.settings;
  assert.deepEqual([saved.precisionProvider, saved.precisionModel], ['review', 'careful']);
  const sessionId = 'precision-override';
  emitReport(f, sessionId, 10, englishFinal);
  emitEvent(f, sessionId, 11, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const row = (await stateOf(f, sessionId)).rows[0];
  const run = await f.request('precision-rewrite', { action: 'run', sessionId, seq: 10, version: row.version, personaId: row.speaker.id });
  assert.equal(run.status, 200);
  assert.deepEqual(f.calls.map(call => [call.provider, call.model, call.reasoningEffort]),
    [['p', 'm', 'off'], ['review', 'careful', 'deep'], ['review', 'careful', 'deep']]);
  assert.equal(run.value.precision.model, 'review/careful');
});

test('precision provider alone resolves its own default and cannot fall through to the ordinary route', async (t) => {
  const catalog = [];
  const f = fixture(t, {
    config: { precisionProvider: 'unavailable' },
    listModels: async provider => {
      catalog.push(provider);
      return provider === 'review' ? [{ id: 'preferred' }] : [];
    },
    script(_, n) {
      if (n === 1) return output('完成，运行 [[0]]。');
      if (n === 2) return output(precisionZhMasked);
      return output(JSON.stringify({ verdict: 'consistent', confidence: 93, summary: '未发现差异。', issues: [] }));
    },
  });
  await f.ready();
  const sessionId = 'precision-provider-default';
  emitReport(f, sessionId, 10, englishFinal);
  emitEvent(f, sessionId, 11, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const row = (await stateOf(f, sessionId)).rows[0];
  const request = { action: 'run', sessionId, seq: 10, version: row.version, personaId: row.speaker.id };
  const failed = await f.request('precision-rewrite', request);
  assert.equal(failed.status, 503);
  assert.equal(failed.value.error, 'precision-model-unavailable');
  assert.equal(f.calls.length, 1);
  assert.equal((await stateOf(f, sessionId)).rows[0].version, row.version);
  await f.request('settings', { precisionProvider: 'review', precisionModel: '' });
  assert.equal((await f.request('precision-rewrite', request)).status, 200);
  assert.deepEqual(catalog, ['unavailable', 'review']);
  assert.deepEqual(f.calls.slice(1).map(call => [call.provider, call.model]), [['review', 'preferred'], ['review', 'preferred']]);
});

test('precision rewrite delivers mismatch review transparently below translated text without silently falling back to English', async (t) => {
  const f = fixture(t, {
    script(_, n) {
      if (n === 1) return output('目标完成，运行 [[0]]。');
      if (n === 2) return output(precisionZhMasked);
      if (n === 3) {
        return output(JSON.stringify({
          verdict: 'mismatch',
          confidence: 58,
          summary: '候选稿中对某项限制条件的表述比原文更弱，建议核对原文。',
          issues: [{ text: '“仅在批准后才可运行”的语气略显模糊', original: 'only after approval' },
            { text: '需核对执行前提', original: null, candidate: '仅在批准后才可运行' }],
        }));
      }
      throw Error('unexpected call ' + n);
    },
  });
  await f.ready();
  emitReport(f, 'mismatch-session', 20, englishFinal);
  emitEvent(f, 'mismatch-session', 21, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const settled = (await stateOf(f, 'mismatch-session')).rows[0];
  const run = await f.request('precision-rewrite', {
    action: 'run', sessionId: 'mismatch-session', seq: 20, version: settled.version, personaId: settled.speaker.id,
  });
  assert.equal(run.status, 200);
  const after = (await stateOf(f, 'mismatch-session')).rows[0];
  assert.equal(after.status, 'ready');
  assert.equal(after.precision.verdict, 'mismatch');
  assert.equal(after.precision.confidence, 58);
  assert.deepEqual(after.precision.issues, ['“仅在批准后才可运行”的语气略显模糊', '需核对执行前提']);
  assert.equal(after.precision.locations, undefined);
  assert.equal(f.calls.length, 3, 'a missing excerpt does not cause another thinking call');

  // A subsequent manual feedback edit clears the stale precision review.
  const fb = await f.request('feedback', {
    sessionId: 'mismatch-session', seq: 20, version: after.version, personaId: after.speaker.id,
    scope: 'once', content: '再简短一点', thinking: false,
  });
  // (Script throws on call 4 -> original stays, let's verify clean failure leaves previous precision intact)
  assert.equal(fb.status, 422);
  assert.equal((await stateOf(f, 'mismatch-session')).rows[0].precision.confidence, 58);
});

test('precision rewrite refuses thinking-unsupported models and malformed review JSON without corrupting original', async (t) => {
  const noThinking = hostFixture(t, {
    modelInfo: async () => ({ reasoning: { efforts: [{ id: 'off' }] } }),
    script(_, n) {
      if (n === 1) return output('目标完成，运行 [[0]]。');
      throw Error('should not dispatch thinking call when unsupported');
    },
  });
  await noThinking.ready();
  emitReport(noThinking, 'no-think', 30, englishFinal);
  emitEvent(noThinking, 'no-think', 31, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const settled = (await stateOf(noThinking, 'no-think')).rows[0];
  const denied = await noThinking.request('precision-rewrite', {
    action: 'run', sessionId: 'no-think', seq: 30, version: settled.version, personaId: settled.speaker.id,
  });
  assert.equal(denied.status, 422);
  assert.equal(denied.value.error, 'precision-thinking-unavailable');
  assert.equal((await stateOf(noThinking, 'no-think')).rows[0].status, 'skipped');

  // Malformed JSON from Step 2 review fails cleanly without adopting unreviewed text.
  const badReview = fixture(t, {
    script(_, n) {
      if (n === 1) return output('目标完成，运行 [[0]]。');
      if (n === 2) return output(precisionZhMasked);
      if (n === 3) return output('看起来差不多吧');
      throw Error('unexpected call ' + n);
    },
  });
  await badReview.ready();
  emitReport(badReview, 'bad-review', 40, englishFinal);
  emitEvent(badReview, 'bad-review', 41, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const settledBad = (await stateOf(badReview, 'bad-review')).rows[0];
  const failed = await badReview.request('precision-rewrite', {
    action: 'run', sessionId: 'bad-review', seq: 40, version: settledBad.version, personaId: settledBad.speaker.id,
  });
  assert.equal(failed.status, 422);
  assert.equal(failed.value.error, 'precision-review-failed');
  assert.equal((await stateOf(badReview, 'bad-review')).rows[0].status, 'skipped');
});

test('cancelling an in-flight precision rewrite aborts cleanly and preserves the original report', async (t) => {
  let releaseHold;
  const started = new Promise((resolve) => { releaseHold = resolve; });
  const f = fixture(t, {
    script(options, n) {
      if (n === 1) return output('目标完成，运行 [[0]]。');
      if (n === 2) {
        return (async function* () {
          releaseHold();
          await new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => reject(options.signal.reason ?? Error('aborted')), { once: true });
          });
        })();
      }
      throw Error('unexpected call ' + n);
    },
  });
  await f.ready();
  emitReport(f, 'cancel-session', 50, englishFinal);
  emitEvent(f, 'cancel-session', 51, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const settled = (await stateOf(f, 'cancel-session')).rows[0];
  const pendingRun = f.request('precision-rewrite', {
    action: 'run', requestId: 'new-run', sessionId: 'cancel-session', seq: 50, version: settled.version, personaId: settled.speaker.id,
  });
  await started;
  const stop = requestId => f.request('precision-rewrite', { action: 'cancel', sessionId: 'cancel-session', seq: 50, requestId });
  assert.equal((await stop('previous-run')).value.cancelled, false);
  const cancel = await stop('new-run');
  assert.equal(cancel.status, 200);
  assert.equal(cancel.value.cancelled, true);
  const runResult = await pendingRun;
  assert.equal(runResult.status, 409);
  assert.equal(runResult.value.error, 'precision-cancelled');
  const after = (await stateOf(f, 'cancel-session')).rows[0];
  assert.equal(after.status, 'skipped');
  assert.equal(after.retrying, false);
  assert.ok(after.precisionOffer);
});

test('turning the session off and back on during rewriting never starts the old semantic review', async (t) => {
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const f = fixture(t, { script(options, n) {
    if (n === 1) return output('完成，运行 [[0]]。');
    if (n !== 2) throw Error('unexpected review call');
    return (async function* () {
      notifyStarted();
      await new Promise(resolve => options.signal.addEventListener('abort', resolve, { once: true }));
      yield* output(precisionZhMasked);
    })();
  } });
  await f.ready();
  const sessionId = 'toggle-during-rewrite';
  emitReport(f, sessionId, 10, englishFinal);
  emitEvent(f, sessionId, 11, 'turn/end', { reason: { kind: 'completed' } });
  await flush();
  const before = (await stateOf(f, sessionId)).rows[0];
  const pending = f.request('precision-rewrite', { action: 'run', sessionId, seq: before.seq,
    version: before.version, personaId: before.speaker.id });
  await started;
  for (const enabled of [false, true]) {
    assert.equal((await f.request('session-switch', { sessionId, enabled })).status, 200);
  }
  assert.equal((await pending).value.error, 'rewrite-disabled');
  assert.equal(f.calls.length, 2);
  const after = (await stateOf(f, sessionId)).rows[0];
  assert.equal(after.version, before.version);
  assert.equal(after.precision, undefined);
  assert.deepEqual(after.precisionOffer, before.precisionOffer);
});

test('review-stage interruption preserves the original and rejects concurrent rewrite requests', async (t) => {
  for (const interruption of ['cancel', 'memory-change', 'persona-change', 'global-off', 'session-off']) {
    await t.test(interruption, async (t) => {
      let started;
      const reviewing = new Promise((resolve) => { started = resolve; });
      const f = fixture(t, {
        script(options, n) {
          if (n === 1) return output('目标完成，运行 [[0]]。');
          if (n === 2) return output(precisionZhMasked);
          if (n === 3) return (async function* () {
            started();
            await new Promise((_, reject) => {
              options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
            });
          })();
          throw Error('unexpected call ' + n);
        },
      });
      await f.ready();
      const sessionId = 'review-' + interruption;
      emitReport(f, sessionId, 60, englishFinal);
      emitEvent(f, sessionId, 61, 'turn/end', { reason: { kind: 'completed' } });
      await flush();
      const before = (await stateOf(f, sessionId)).rows[0];
      const request = { action: 'run', sessionId, seq: 60, version: before.version, personaId: before.speaker.id };
      const pending = f.request('precision-rewrite', request);
      await reviewing;
      const inProgress = (await stateOf(f, sessionId)).rows[0];
      assert.equal(inProgress.precisionStage, 'reviewing');
      const duplicate = await f.request('precision-rewrite', request);
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.value.error, 'feedback-in-progress');
      if (interruption === 'cancel') {
        assert.equal((await f.request('precision-rewrite', { action: 'cancel', sessionId, seq: 60 })).value.cancelled, true);
      } else if (interruption === 'memory-change') {
        assert.equal((await f.request('memory', { action: 'add', entry: {
          kind: 'preference', scope: 'persona', personaId: before.speaker.id, content: '汇报先说结论再说验证结果。',
        } })).status, 200);
      } else if (interruption === 'global-off' || interruption === 'session-off') {
        const switched = interruption === 'global-off' ? await f.request('settings', { enabled: false })
          : await f.request('session-switch', { sessionId, enabled: false });
        assert.equal(switched.status, 200);
      } else {
        const current = (await f.request('conversation?session=' + encodeURIComponent(sessionId))).value;
        assert.equal((await f.request('conversation', {
          action: 'select', sessionId, revision: current.revision, personaId: '大肥龙', trigger: 'inherit',
        })).status, 200);
      }
      const result = await pending;
      assert.notEqual(result.status, 200);
      if (interruption.endsWith('-off')) assert.equal(result.value.error, 'rewrite-disabled');
      const after = (await stateOf(f, sessionId)).rows[0];
      assert.equal(after.status, before.status);
      assert.equal(after.text, before.text);
      assert.equal(after.version, before.version);
      assert.equal(after.retrying, false);
      assert.equal(after.precisionStage, undefined);
      assert.equal(after.precision, undefined);
      assert.equal(f.calls.length, 3);
      await f.dispose();
      const restarted = fixture(t, { storage: f.storage });
      await restarted.ready();
      const restored = (await stateOf(restarted, sessionId)).rows[0];
      assert.equal(restored.status, before.status);
      assert.equal(restored.text, before.text);
      assert.equal(restored.precision, undefined);
    });
  }
});
