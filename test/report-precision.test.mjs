import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSemanticReviewPrompt,
  detectProseLanguage,
  detectTranslationFallback,
  parseSemanticReview,
  preferredReportLanguage,
  restoreSemanticReview,
} from '../lib/report-precision.js';
import { DEFAULT_PACK } from '../lib/pack.js';

test('detectProseLanguage distinguishes English and Chinese prose without being misled by code literals', () => {
  const englishReport = 'Goal complete. The audit, enforcement layer, blinded ablation, and report are all in place.';
  assert.equal(detectProseLanguage(englishReport), 'en');

  const chineseWithLiterals = '已完成校验并运行 `npm run check`，修改了 `D:\\work\\config.json` 和 https://example.com/api/v1 配置，所有检查通过。';
  assert.equal(detectProseLanguage(chineseWithLiterals), 'zh');

  assert.equal(detectProseLanguage('`npm test`'), 'unknown');
  assert.equal(detectProseLanguage('OK'), 'unknown');
});

test('preferredReportLanguage prioritizes active expression memory over persona card prose', () => {
  assert.equal(preferredReportLanguage({ pack: DEFAULT_PACK }), 'zh');
  assert.equal(preferredReportLanguage({ pack: DEFAULT_PACK, memory: ['以后用英文汇报'] }), 'en');
  assert.equal(preferredReportLanguage({ pack: DEFAULT_PACK, memory: ['不要用英文回复'] }), 'zh');
  const englishPack = {
    identity: 'You are a concise engineering reporter who writes crisp updates in English.',
    report: ['Summarize findings clearly and keep every number intact.'],
    voice: ['Direct, calm, and structured.'],
  };
  assert.equal(preferredReportLanguage({ pack: englishPack }), 'en');
  assert.equal(preferredReportLanguage({ pack: englishPack, memory: ['请用中文回复'] }), 'zh');
});

test('report language requires an affirmative output preference instead of terminology or a negated request', () => {
  for (const item of [
    '保留英文术语，不要改简称', '代码注释用英文', '用英语命名变量',
    '不要再用英文了', '不要用英文回复', '别使用英语回答',
    'Do not reply in English.', "Don't answer in English.", 'Never respond in English.',
  ]) {
    const memory = [item];
    assert.equal(preferredReportLanguage({ pack: DEFAULT_PACK, memory }), 'zh', item);
    assert.ok(detectTranslationFallback({ original: 'The build completed and all 12 checks passed.',
      reason: 'source-quantity-change', final: true, pack: DEFAULT_PACK, memory }), item);
  }
  for (const item of ['请用英语回答', '汇报请用英文', 'Reply in English.', 'Please use English for reports.']) {
    assert.equal(preferredReportLanguage({ pack: DEFAULT_PACK, memory: [item] }), 'en', item);
  }
  const englishPack = { identity: 'You report completed work clearly in English.' };
  assert.equal(preferredReportLanguage({ pack: englishPack, memory: ['Do not answer in Chinese.'] }), 'en');
  assert.equal(preferredReportLanguage({ pack: englishPack, memory: ['不要用英文回复，请用中文回答。'] }), 'zh');
});

test('detectTranslationFallback triggers only for settled final reports rejected by validation across languages', () => {
  const englishReport = 'Goal complete. The audit, enforcement layer, blinded ablation, and report are all in place.';
  const chineseReport = '目标已经完成，审计、校验层和完整报告均已就位，暂未推送到远端。';

  assert.deepEqual(
    detectTranslationFallback({ original: englishReport, reason: 'source-quantity-change', final: true, pack: DEFAULT_PACK }),
    { sourceLanguage: 'en', targetLanguage: 'zh', reason: 'source-quantity-change' },
  );
  // Process steps (final !== true) never trigger the offer.
  assert.equal(
    detectTranslationFallback({ original: englishReport, reason: 'source-quantity-change', final: false, pack: DEFAULT_PACK }),
    null,
  );
  // Non-validation failures do not claim a translation mismatch.
  for (const reason of ['no-llm', 'no-route', 'rewrite-timeout', 'disabled', 'persona-changed', 'empty']) {
    assert.equal(
      detectTranslationFallback({ original: englishReport, reason, final: true, pack: DEFAULT_PACK }),
      null,
      reason,
    );
  }
  // Same-language fallback does not trigger the cross-language offer.
  assert.equal(
    detectTranslationFallback({ original: chineseReport, reason: 'source-quantity-change', final: true, pack: DEFAULT_PACK }),
    null,
  );
  // Reverse direction (Chinese original with English preference) also works.
  assert.deepEqual(
    detectTranslationFallback({ original: chineseReport, reason: 'too-long', final: true, pack: DEFAULT_PACK, memory: ['用英文回复'] }),
    { sourceLanguage: 'zh', targetLanguage: 'en', reason: 'too-long' },
  );
});

test('buildSemanticReviewPrompt stays independent of persona voice and includes relay/subagent context when needed', () => {
  const prompt = buildSemanticReviewPrompt({
    original: 'Goal complete. 8 checks passed.',
    candidate: '姐姐说目标完成了，8 项检查都过了。',
    sourceLanguage: 'en',
    targetLanguage: 'zh',
    relay: true,
    workerLabel: '姐姐',
    sourceIsSubagent: false,
  });
  assert.match(prompt.system, /独立、客观的工程汇报语义审查员/);
  assert.match(prompt.system, /姐姐/);
  assert.match(prompt.user, /Goal complete\. 8 checks passed\./);
  assert.match(prompt.user, /8 项检查都过了/);
});

test('semantic review receives explicit author mappings for voice subagents without persona style material', () => {
  const input = { original: 'I delivered the folders. The main assistant only checked the index.',
    candidate: '小鲸鲸送出了文件夹，鲸鲸只核对索引。', sourceIsSubagent: true,
    workerLabel: '小鲸鲸', subagentLabel: '小鲸鲸', mainWorkerLabel: '主工作助手',
    narratorAliases: ['鲸鲸', '大肥鱼'], relay: false };
  const prompt = buildSemanticReviewPrompt(input);
  const identity = JSON.parse(prompt.system.split('\n').find(line => line.startsWith('{"reportAuthor"')));
  assert.deepEqual(identity, { reportAuthor: 'subagent', workerLabel: '小鲸鲸',
    mainWorkerLabel: '主工作助手', subagentLabel: '小鲸鲸', narratorRole: 'main-worker',
    narratorAliases: ['鲸鲸', '大肥鱼'] });
  assert.match(prompt.system, /子代理的行为不能改归这些名字或自称/);
  assert.doesNotMatch(prompt.system, /说话风格|表达样例|## 你是谁/);

  const relay = buildSemanticReviewPrompt({ ...input, relay: true, narratorAliases: ['小肥鱼'] });
  assert.match(relay.system, /不能代替实际工作者认领工作/);
  assert.match(relay.system, /"narratorRole":"relay-narrator"/);
});

test('parseSemanticReview validates strict JSON, enforces verdict/score coherence, and round-trips through restoreSemanticReview', () => {
  const original = 'Goal complete. 62 files audited, 0 failures.';
  const candidate = '目标完成，已审计 62 个文件，0 处失败。';

  const consistent = parseSemanticReview(
    '```json\n{"verdict":"consistent","confidence":95,"summary":"所有核心事实和数值与英文原文完全一致。","issues":[]}\n```',
    { original, candidate, sourceLanguage: 'en', targetLanguage: 'zh', model: 'mock/thinking' },
  );
  assert.equal(consistent.verdict, 'consistent');
  assert.equal(consistent.confidence, 95);
  assert.deepEqual(consistent.issues, []);
  assert.deepEqual(restoreSemanticReview(consistent), consistent);

  // Each supported verdict retains the model's score and concrete differences.
  const minor = parseSemanticReview(
    JSON.stringify({ verdict: 'minor-diff', confidence: 86, summary: '主要结论一致，略有措辞差异。', issues: ['省略了次要修饰词'] }),
    { original, candidate, sourceLanguage: 'en', targetLanguage: 'zh' },
  );
  assert.equal(minor.verdict, 'minor-diff');
  assert.equal(minor.confidence, 86);
  assert.deepEqual(minor.issues, ['省略了次要修饰词']);

  const mismatch = parseSemanticReview(
    JSON.stringify({ verdict: 'mismatch', confidence: 55, summary: '存在关键差异。', issues: ['漏掉了失败计数'] }),
    { original, candidate, sourceLanguage: 'en', targetLanguage: 'zh' },
  );
  assert.equal(mismatch.verdict, 'mismatch');
  assert.equal(mismatch.confidence, 55);

  // Malformed or out-of-range outputs are rejected rather than fabricated.
  for (const bad of [
    'not json at all',
    '{}',
    JSON.stringify({ verdict: 'consistent', confidence: 120, summary: 'ok', issues: [] }),
    JSON.stringify({ verdict: 'consistent', confidence: -1, summary: 'ok', issues: [] }),
    JSON.stringify({ verdict: 'unknown', confidence: 90, summary: 'ok', issues: [] }),
    JSON.stringify({ verdict: 'consistent', confidence: 90, summary: '', issues: [] }),
    JSON.stringify({ verdict: 'consistent', confidence: 90, summary: 'ok', issues: 'bad' }),
  ]) {
    assert.equal(parseSemanticReview(bad, { original, candidate }), null, bad);
  }

  assert.equal(restoreSemanticReview({ ...consistent, confidence: 101 }), undefined);
  assert.equal(restoreSemanticReview({ ...consistent, sourceHash: 'bad' }), undefined);
});

test('semantic reviews reject lost differences and contradictory verdicts on parse and restore', () => {
  const input = { original: 'Deployment is not authorized.', candidate: '部署已经获得授权。' };
  const accepted = parseSemanticReview(JSON.stringify({ verdict: 'mismatch', confidence: 30,
    summary: '许可状态被反转。', issues: ['未授权被写成已授权。'] }), input);
  assert.deepEqual(restoreSemanticReview(accepted), accepted);
  for (const value of [
    { verdict: 'mismatch', confidence: 95, summary: '许可状态被反转。', issues: [] },
    { verdict: 'mismatch', confidence: 95, summary: '许可状态被反转。', issues: ['未授权被写成已授权。'] },
    { verdict: 'consistent', confidence: 55, summary: '许可状态被反转。', issues: ['未授权被写成已授权。'] },
    { verdict: 'consistent', confidence: 96, summary: '存在差异。', issues: ['未授权被写成已授权。'] },
    { verdict: 'minor-diff', confidence: 96, summary: '存在差异。', issues: ['少了一句。'] },
    { verdict: 'minor-diff', confidence: 80, summary: '存在差异。', issues: [] },
    { verdict: 'consistent', confidence: 95, summary: '一致。', issues: [{ text: '遗漏许可边界', candidate: 1 }] },
    { verdict: 'consistent', confidence: 95, summary: '一致。', issues: [''] },
    { verdict: 'consistent', confidence: 95, summary: '一致。', issues: null },
    { verdict: 'consistent', confidence: 95, summary: '一致。' },
  ]) {
    assert.equal(parseSemanticReview(JSON.stringify(value), input), null, JSON.stringify(value));
    assert.equal(restoreSemanticReview({ ...accepted, ...value, issues: value.issues }), undefined, JSON.stringify(value));
  }
});

test('semantic review tolerates score boundaries while retaining the exact score and listed differences', () => {
  const context = { original: 'The deployment awaits approval.', candidate: '部署还在等待批准。' };
  const summary = '已经核对原文与转述。';
  const differences = ['删掉了一处解释性的修饰语。'];
  const cases = [
    ...[70, 70.25, 80, 89.99, 90, 95, 100].map(confidence => ({
      verdict: 'consistent', confidence, issues: [], expected: 'consistent',
    })),
    ...['consistent', 'minor-diff'].flatMap(verdict => [70, 70.25, 89.99, 90, 94.99, 95].map(confidence => ({
      verdict, confidence, issues: differences, expected: 'minor-diff',
    }))),
    ...[0, 30, 69, 69.99].map(confidence => ({
      verdict: 'mismatch', confidence, issues: differences, expected: 'mismatch',
    })),
  ];
  for (const { verdict, confidence, issues, expected } of cases) {
    const raw = { verdict, confidence, summary, issues };
    const record = parseSemanticReview(JSON.stringify(raw), context);
    assert.ok(record, JSON.stringify(raw));
    assert.equal(record.verdict, expected);
    assert.equal(record.confidence, confidence);
    assert.deepEqual(record.issues, issues);
    assert.deepEqual(restoreSemanticReview(record), record);
    assert.deepEqual(restoreSemanticReview({ ...record, verdict }), record,
      'existing records follow the same normalization as fresh model output');
  }
  const stringScore = parseSemanticReview(JSON.stringify({
    verdict: 'minor-diff', confidence: '94.75%', summary, issues: differences,
  }), context);
  assert.equal(stringScore.confidence, 94.75);
  assert.deepEqual(restoreSemanticReview(stringScore), stringScore);
});

test('semantic review rejects scores outside their allowed boundaries and incomplete records in both paths', () => {
  const context = { original: 'The deployment awaits approval.', candidate: '部署还在等待批准。' };
  const accepted = parseSemanticReview(JSON.stringify({ verdict: 'consistent', confidence: 95,
    summary: '已经核对原文与转述。', issues: [] }), context);
  const differences = ['删掉了一处解释性的修饰语。'];
  const invalid = [
    { verdict: 'consistent', confidence: 69.99, issues: [] },
    { verdict: 'consistent', confidence: 69.99, issues: differences },
    { verdict: 'consistent', confidence: 95.01, issues: differences },
    { verdict: 'consistent', confidence: 100, issues: differences },
    { verdict: 'minor-diff', confidence: 69.99, issues: differences },
    { verdict: 'minor-diff', confidence: 95.01, issues: differences },
    { verdict: 'minor-diff', confidence: 100, issues: differences },
    { verdict: 'minor-diff', confidence: 70, issues: [] },
    { verdict: 'mismatch', confidence: 70, issues: differences },
    { verdict: 'mismatch', confidence: 95, issues: differences },
    { verdict: 'mismatch', confidence: 30, issues: [] },
    { verdict: undefined }, { confidence: undefined }, { summary: undefined }, { issues: undefined },
    { confidence: -0.01 }, { confidence: 100.01 }, { confidence: null },
    { issues: [1] }, { issues: ['  '] }, { issues: ['差异', { text: null }] },
    { issues: Array.from({ length: 7 }, (_, index) => `差异${index}`) },
  ];
  for (const invalidFields of invalid) {
    const value = { ...accepted, ...invalidFields };
    assert.equal(parseSemanticReview(JSON.stringify(value), context), null, JSON.stringify(invalidFields));
    assert.equal(restoreSemanticReview(value), undefined, JSON.stringify(invalidFields));
  }
  for (const confidence of [NaN, Infinity, -Infinity]) {
    assert.equal(restoreSemanticReview({ ...accepted, confidence }), undefined);
  }
});

test('missing or null excerpts keep a valid review without manufacturing a location', () => {
  const original = 'Not tested in production.', candidate = '已经测试。';
  const parse = issues => parseSemanticReview(JSON.stringify({verdict:'mismatch', confidence:25,
    summary:'漏了生产环境限制。', issues}), {original,candidate});
  for (const item of [{original}, {candidate}, {original, candidate:null}, {original:null, candidate},
    {original:null, candidate:null}, {}, {original:'',candidate:''}]) {
    const review = parse([{text:'缺少限定条件', ...item}]);
    assert.deepEqual(review.issues, ['缺少限定条件']);
    assert.equal(review.locations, undefined);
    assert.deepEqual(restoreSemanticReview(review), review);
  }
  const mixed = parse(['原有提示', {text:'缺少限定条件'}, {text:'结论反转',original,candidate}]);
  assert.deepEqual(mixed.locations,[{index:2, original:[0,original.length], persona:[0,candidate.length]}]);
  assert.deepEqual(parse(['差异', {text:'差异'}]).issues, ['差异']);
  const normalized = parseSemanticReview(JSON.stringify({verdict:'consistent', confidence:95, summary:'待核对。',
    issues:[{text:'遗漏许可边界'}]}), {original,candidate});
  assert.equal(normalized.verdict, 'minor-diff');
  assert.deepEqual(restoreSemanticReview(normalized), normalized);
  assert.equal(restoreSemanticReview({...normalized,issues:[{text:'遗漏许可边界'}]}), undefined);
  for (const bad of [null, 1, [], {}, {text:' '}, {text:123}, {text:'问题', original:{}}, {text:'问题', candidate:false}]) {
    assert.equal(parse([bad]), null);
  }
});

test('semantic excerpts must be unique on both sides and only offsets survive', () => {
  const original = 'Start. Not deployed. End. End.', candidate = '开始。已经部署。结束。';
  const review = parseSemanticReview(JSON.stringify({verdict:'mismatch',confidence:25,summary:'部署状态发生变化。',
    issues:[{text:'状态反转',original:'Not deployed',candidate:'已经部署'},
      {text:'重复',original:'End.',candidate:'结束。'},
      {text:'找不到引用',original:'Start.',candidate:'FAKE_QUOTE'},
      {text:'原文漏译',original:'Start.',candidate:''},'旧版提示']}), {original,candidate});
  assert.deepEqual(review.issues, ['状态反转','重复','找不到引用','原文漏译','旧版提示']);
  assert.deepEqual(review.locations,[{index:0,original:[7,19],persona:[3,7]}]);
  assert.equal(original.slice(...review.locations[0].original),'Not deployed');
  assert.equal(candidate.slice(...review.locations[0].persona),'已经部署');
  assert.doesNotMatch(JSON.stringify(review),/FAKE_QUOTE|Not deployed/);
  assert.deepEqual(restoreSemanticReview(review),review);
  for (const invalid of [[-1,10],[0,201],[3,3],[2.5,4]]) {
    assert.equal(restoreSemanticReview({...review,locations:[{index:0,original:invalid,persona:[3,7]}]}).locations,undefined);
  }
});
