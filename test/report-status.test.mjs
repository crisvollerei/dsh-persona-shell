import test from 'node:test';
import assert from 'node:assert/strict';
import { reportStates, compareReportStatus } from '../lib/report-status.js';
import { checkReportFidelity } from '../lib/report-fidelity.js';
import { validateReportExplanation } from '../lib/report-explanation.js';
import { makeReportSource } from '../lib/report-visualization.js';
import { validateReportReadable } from '../lib/report-readable.js';
import { reportTrial } from '../lib/persona-preview.js';
import { BUILTIN_PRESETS } from '../lib/pack.js';

const source = text => makeReportSource({ sessionId: 's', seq: 42, text });
const summary = text => ({ schemaVersion: 4, summary: { text, refs: ['b1'] } });
const readable = (original, text) =>
  validateReportReadable({ schemaVersion: 3, blocks: [{ ref: 'b1', text }] }, source(original)).value.blocks[0].text;

for (const [original, good, bad, issue = 'conflict'] of [
  ['Integration tests were run.', '跑过集成测试。', '集成测试通过了。', 'missing-result'],
  ['Old saves have been tested.', '旧存档已经测试。', '旧存档测试失败。', 'missing-result'],
  ['Tests did not pass.', '测试没有通过。', '没有运行测试。'],
  ['No tests failed.', '没有测试失败。', '测试失败。'],
  ['No tests passed.', '没有测试通过。', '测试通过。'],
  ['Tests did not fail.', '测试没有失败。', '测试失败了。'],
  ['Tests have not failed.', '测试未失败。', '测试失败了。'],
  ['测试没有失败。', '测试未失败。', '测试失败。'],
  ['No deployment was performed.', '还没有部署。', '已部署。'],
  ['Integration tests were not run.', '没有运行集成测试。', '集成测试失败了。'],
  ['The backup has not been verified.', '还没有验证备份。', '备份已验证。'],
  ['The package will be published tomorrow.', '计划明天发布。', '已经发布。'],
  ['一旦测试通过并准备好就能发布。', '如果测试通过，就可以发布。', '测试通过了。'],
  ['只要检查通过并准备好，就可以部署。', '如果检查通过，就可以部署。', '检查已通过。'],
  ['若是测试通过并且可以上线，就能发布。', '假如测试通过，就可以上线。', '测试已通过。'],
  ['新版本已发布可以下载体验。', '新版本已发布，可以下载体验。', '新版本尚未发布。'],
  ['The app should be deployed only after approval.', '批准后才会部署。', '已经部署了。'],
  ['Tests failed at first. Tests passed on retry.', '第一次测试失败，重试通过。', '重试仍失败。'],
  ['Tests passed on Linux. Tests failed on Windows.', 'Windows 测试失败，Linux 测试通过。', 'Windows 测试通过。'],
  ['Tested on Windows. Tests passed on Linux.', 'Windows 已测试，Linux 测试通过。', 'Windows 测试通过。', 'missing-result'],
  [
    'The preview was released. The stable build will be released tomorrow.',
    '预览版已发布，稳定版计划明天发布。',
    '稳定版已发布。',
  ],
  ['Deployed to staging but not production.', '已部署到预发布环境，未部署到生产环境。', '生产环境已部署。'],
])
  test('consistent status across rewrite, trial, readable and both explanation scopes: ' + original, () => {
    assert.equal(compareReportStatus(original, good), undefined, good);
    assert.equal(compareReportStatus(original, bad), issue, bad);
    const trial = reportTrial({ original, ...BUILTIN_PRESETS[0] });
    assert.equal(checkReportFidelity({ original, candidate: good }).reasons.includes('status-change'), false);
    assert.ok(checkReportFidelity({ original, candidate: bad }).reasons.includes('status-change'));
    assert.equal(trial.check(bad).text, original);
    assert.equal(trial.check(good).text, good);
    assert.equal(readable(original, bad), original);
    assert.equal(readable(original, good), good);
    for (const focusRef of [undefined, 'b1']) {
      const validate = item => validateReportExplanation(item, source(original), { focusRef });
      assert.equal(validate(summary(good)).value?.summary.text, good);
      const answer = validate(summary(bad));
      assert.ok(!JSON.stringify(answer).includes(bad));
      if (issue === 'conflict') {
        assert.equal(answer.issue.code, 'explanation-status-change');
        assert.deepEqual(answer.issue.refs, ['b1']);
      } else {
        assert.match(answer.value.summary.text, /没有给出结果/);
        assert.deepEqual(answer.warnings, [{ code: 'explanation-uncertain', path: '$.summary' }]);
        assert.deepEqual(validate(answer.value).value, answer.value);
      }
    }
  });

test('one cited sentence cannot borrow results from other blocks or change a question or an analogy', () => {
  const text = 'Integration tests were run.\n\nUnit tests passed.';
  const entry = { refs: ['b1'], text: '集成测试通过。' };
  const candidate = {
    ...summary('集成测试已执行。'),
    limits: [entry],
    questions: [{ ...entry, question: '测试通过了吗？', example: '像拿两个箱子试装。' }],
  };
  const result = validateReportExplanation(candidate, source(text));
  assert.deepEqual(
    result.warnings.map(w => w.path),
    ['$.limits[0]', '$.questions[0]']
  );
  assert.ok(!JSON.stringify(result).includes(entry.text));
  assert.equal(result.value.questions[0].question, '测试通过了吗？');
  assert.equal(result.value.questions[0].example, '像拿两个箱子试装。');
});

test('follow-up results, conditions, retry, version and rollback retain their scope', () => {
  for (const [original, claim, issue] of [
    ['Tests have been executed.', '所有测试都过了。', 'missing-result'],
    ['Tests were executed.', '测试成功。', 'missing-result'],
    ['Testing is scheduled for tomorrow.', '测试已完成。', 'conflict'],
    ['Tests were not run.', '测试运行过。', 'conflict'],
    ['Tests passed on Windows and failed on Linux.', 'Windows 测试通过。'],
    ['Tests passed on Windows and failed on Linux.', 'Linux 测试通过。', 'conflict'],
    ['The service was deployed to staging, but not to production.', '生产环境还没有部署。'],
    ['The package was released in May.', '包已经发布。'],
    ['The deployment failed.', '部署成功。', 'conflict'],
    ['The release has failed.', '发布完成。', 'conflict'],
    ['Tests were run. They passed.', '测试已经通过。'],
    ['Tests passed.', '测试已经运行。'],
    ['Tests were run. They failed.', '测试通过了。', 'conflict'],
    ['Tests were run. If tests passed, we will deploy.', '测试通过了。', 'missing-result'],
    ['Tests were run. They wrote “tests passed”.', '测试通过了。', 'missing-result'],
    ['Tests were run. Did the tests pass?', '测试通过了。', 'missing-result'],
    ['Tests failed at first. Tests passed on retry.', '测试失败。', 'ambiguous'],
    ['Unit tests passed. Integration tests failed.', '集成测试没有运行。', 'conflict'],
    ['Tests failed in v1.0. Tests passed in v2.0.', '版本 1.0 测试通过。', 'conflict'],
    ['The old version is published. The new version is scheduled for release.', '新版已经发布。', 'conflict'],
    ['The app was deployed and then rolled back.', '应用已部署。', 'ambiguous'],
    ['The app was deployed and then rolled back.', '应用已部署，随后回滚。'],
    ['The app was deployed before noon.', '应用已部署。'],
    ['通过测试脚本运行了检查。', '检查通过。', 'missing-result'],
    ['测试已运行。', '可以确定测试已通过。', 'missing-result'],
  ])
    assert.equal(compareReportStatus(original, claim), issue, original + ' / ' + claim);
});

test('zero results exclude just that outcome and retain explicit counts, scopes and attempts', () => {
  for (const [original, good, bad] of [
    ['No tests failed, but some were skipped.', '没有测试失败，部分已跳过。', '测试全部通过。'],
    ['None of the tests failed.', '没有任何一个测试失败。', '测试失败。'],
    ['Nothing failed in tests.', '没有测试项失败。', '测试失败。'],
    ['No tests were failed.', '测试没有失败。', '测试失败。'],
    ['No tests passed.', '测试没有通过。', '测试通过了。'],
    ['Tests: 12 passed, 0 failed.', '测试通过 12 项，失败 0 项。', '测试失败。'],
    ['Tests: 0 passed, 2 failed.', '测试有 2 项失败，0 项通过。', '测试全部通过。'],
    ['20 tests passed and 0 failed.', '20 项测试通过，0 项失败。', '测试失败。'],
    ['20 tests failed and 0 passed.', '20 项测试失败，0 项通过。', '测试通过。'],
    ['No tests failed on Linux. Tests failed on Windows.', 'Windows 测试失败，Linux 测试没有失败。', 'Linux 测试失败。'],
    ['Tests failed at first. No tests failed on retry.', '首次测试失败，重试没有测试失败。', '重试测试失败。'],
    ['Tests passed and the service is ready to be deployed.', '测试通过，服务已准备好部署。', '服务已经部署。'],
    ['Tests passed and deployment failed.', '测试已通过，部署失败。', '测试失败。'],
  ]) {
    assert.equal(compareReportStatus(original, good), undefined, original);
    assert.equal(compareReportStatus(original, bad), 'conflict', original);
    assert.equal(validateReportExplanation(summary(good), source(original)).value?.summary.text, good, original);
    assert.equal(validateReportExplanation(summary(bad), source(original)).issue?.code, 'explanation-status-change', original);
  }
  assert.equal(compareReportStatus('If no tests failed, deploy.', '没有测试失败。'), 'conflict');
  for (const text of ['测试全部通过。', '都通过了。', '失败了。', 'All passed.']) {
    assert.equal(compareReportStatus('No tests failed.', text), 'conflict', text);
  }
  assert.equal(compareReportStatus('No tests failed.', '没有测试项失败。'), undefined);
  assert.equal(compareReportStatus('No tests failed.', '通过脚本读取报告。'), undefined);
  assert.equal(compareReportStatus('Unit tests passed. Integration tests did not fail.', '所有测试都通过了。'), 'ambiguous');
  assert.deepEqual(reportStates('20 tests failed.').map(f => f.state), ['failed']);
  assert.deepEqual(reportStates('20 项测试通过。').map(f => f.state), ['passed']);
  assert.deepEqual(reportStates('Tests: 0 passed, 2 failed.').map(f => f.state), ['no-passes', 'failed']);
});

test('an unnumbered change of wording does not invent or require a numeric ordinal', () => {
  const verify = candidate =>
    checkReportFidelity({
      original: 'Tests failed at first. Tests passed on retry.',
      candidate,
      allowEquivalentQuantities: true,
    });
  assert.equal(verify('测试最初失败，重试通过。').ok, true);
  assert.ok(verify('第二次测试失败，重试通过。').reasons.includes('quantity-change'));
});

test('source offsets point at the right occurrence of repeated claims, even beside quotes', () => {
  assert.deepEqual(
    reportStates('已在预发布环境部署。').map(x => x.kind),
    ['deploy']
  );
  const original = '“未测试。” Tests passed but Tests passed';
  const facts = reportStates(original);
  assert.deepEqual(
    facts.map(f => original.slice(f.start, f.end).trim()).map(s => s.replace(/^“未测试。” /u, '')),
    ['Tests passed', 'Tests passed']
  );
  assert.ok(facts[1].start >= facts[0].end);
});

test('readiness, permission and approval after a result do not undo it',()=>{
  for (const [original,good,kind] of [
    ['Tests passed and ready for release.','测试通过了，准备发布。','passed'],
    ['All tests passed and the build is ready.','测试全部通过，构建产物已就绪。','passed'],
    ['The app is deployed and ready for use.','应用已经部署，可以正常访问。','done'],
    ['The service has been deployed and can now be used.','服务已部署，可以使用。','done'],
    ['服务已部署到预发布环境并可以正常访问。','服务已部署到预发布环境，可以正常访问。','done'],
    ['已通过全部检查并等待确认。','全部检查都通过了，等待确认。','passed'],
    ['已经测试通过并准备好发布。','测试已通过，准备发布。','passed'],
    ['The package was released and is ready to download.','软件包已发布，可以下载。','done'],
    ['测试已完成并且可以开始部署。','测试已经完成，可以部署。','done'],
  ]) {
    assert.equal(reportStates(original)[0].state,kind,original);
    assert.equal(compareReportStatus(original,good),undefined,original);
    assert.ok(!checkReportFidelity({original,candidate:good}).reasons.includes('status-change'));
    assert.equal(readable(original,good),good);
    assert.equal(reportTrial({original,...BUILTIN_PRESETS[0]}).check(good).text,good);
    assert.equal(validateReportExplanation(summary(good),source(original)).value.summary.text,good);
  }
  assert.equal(compareReportStatus('Tests passed and ready for release.','已经发布。'),'conflict');
  assert.equal(compareReportStatus('If tests passed and ready for release, deploy tomorrow.','测试通过了。'),'conflict');
});

test('compact Chinese permission applies only to the following action after an explicit result', () => {
  const original = '测试已通过可以发布。';
  assert.deepEqual(reportStates(original).map(f => [f.kind, f.state, original.slice(f.start, f.end)]), [
    ['test', 'passed', '测试已通过'],
    ['release', 'plan', '可以发布'],
  ]);
  assert.equal(compareReportStatus(original, '已发布。'), 'conflict');
  assert.equal(compareReportStatus('测试通过后可以发布。', '测试通过了。'), 'conflict');
  assert.equal(compareReportStatus('新版本可以发布。', '新版本已发布可以下载体验。'), 'conflict');
  assert.equal(compareReportStatus('服务已部署可以访问。', '服务已经部署，可以访问。'), undefined);
  assert.equal(compareReportStatus('一旦测试已通过可以发布。', '测试已通过。'), 'conflict');
  assert.equal(compareReportStatus('若是测试通过，服务已部署就能访问。', '服务已部署。'), 'conflict');
  assert.equal(compareReportStatus('只要测试通过就可以发布。服务已部署。', '服务已部署。'), undefined);
});

test('uncertain actions and definitions are omitted instead of replacing their meaning with a warning',()=>{
  for(const original of ['Tests failed at first. Tests passed on retry. Approval needed before merging.',
    'Tests were run. Approval needed before merging.']){
    const bad={refs:['b1'],text:'测试失败，请确认是否合并。'};
    const result=validateReportExplanation({...summary('请核对原文。'),actions:[{kind:'confirm',...bad}],terms:[{term:'Tests',...bad}],limits:[bad]},source(original));
    assert.deepEqual(result.value.actions,[]);assert.deepEqual(result.value.terms,[]);
    assert.equal(result.value.limits.length,1);assert.doesNotMatch(JSON.stringify(result),/测试失败/);
    assert.equal(result.warnings.filter(r=>r.code==='ungrounded-item-omitted').length,2);
  }
});
