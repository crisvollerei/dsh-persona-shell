import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReportFidelity, strictSelfReference } from '../lib/report-fidelity.js';
import { normalizePack } from '../lib/pack.js';
import { buildRewritePrompt } from '../lib/prompt.js';
import { mask } from '../lib/mask.js';
import { personaTrial } from '../lib/persona-preview.js';

test('worker and status checks follow prose when the same predicate occurs in code', () => {
  const original = '我未能提交。\n```js\n// 是否已提交\n```';
  const candidate = original.replace('我未能提交', '小鲸鲸已经顺利提交');
  const verdict = checkReportFidelity({original, candidate, maskedOriginal: mask(original).masked,
    maskedCandidate: mask(candidate).masked, voice: true, subagentLabel: '小鲸鲸'});
  assert.deepEqual(verdict.reasons, ['status-change', 'worker-change']);
  const pack = {identity: '自称「我」'};
  assert.equal(strictSelfReference("users' 文档标记为『我来核对』，已完成自我检查。", '', pack), false);
  assert.equal(strictSelfReference('我国完成了部署。', '', pack), false);
  assert.equal(strictSelfReference('我完成了部署。', '', pack), true);
});

test('strict relay uses its actual worker label and reviews only narrator prose',()=>{
  const make=(mode,selfReference)=>normalizePack({narration:{mode,selfReference,assistant:'姐姐'}});
  for(const pack of [make('relay','invalid'),make('voice','none')]){
    assert.equal(pack.narration.selfReference,'natural');assert.doesNotMatch(buildRewritePrompt({pack,masked:'正文',history:[],literalCount:0}).system,/本次为严格转述/);
  }
  const pack=make('relay','none');assert.equal(pack.narration.selfReference,'none');
  assert.match(buildRewritePrompt({pack,masked:'正文',history:[],literalCount:0,sourceLabel:'协作者甲'}).system,/原报告中指工作者的“我”/);
  for(const s of ['用户说"我只要 Linux 的结果"，所以姐姐只跑了 Linux。','她说「用户说“我来”」。','文件 `我的配置.yml` 已保存。'])assert.equal(strictSelfReference(mask(s).masked),false,s);
  for(const s of ['姐姐把超时改成 30 秒了，我看了下测试。','随后我又检查了一遍。','咱再看一眼','“我没有闭合引号'])assert.equal(strictSelfReference(s),true,s);
  assert.equal(strictSelfReference("姐姐说'我先跑'。"), false);
  assert.equal(strictSelfReference("It's ready，我们再看看 what's next。"), true);
  assert.equal(strictSelfReference("'咱们还在检查"), true);
  assert.equal(strictSelfReference('本小肥鱼检查了测试。', '小肥鱼（实验性）'), true);
  assert.equal(strictSelfReference('本小蓝核对了结果。', '小蓝'), true);
  assert.equal(strictSelfReference('姐姐说「本小蓝核对了结果」。', '小蓝'), false);
  const aliasPack={identity:'自称『本海星』，也自称「咕咕」',narration:{selfAliases:['阿圆']}};
  for(const alias of ['本鲸鲸','本海星','咕咕','阿圆']) {
    assert.equal(strictSelfReference(alias+'觉得没问题','鲸鲸',aliasPack),true);
    assert.equal(strictSelfReference('用户说「'+alias+'觉得没问题」','鲸鲸',aliasPack),false);
  }
});

for (const [source,candidate,rejected] of [
  ['Windows 完成 2 项，Linux 完成 7 项','Windows 这边完成 7 项，Linux 完成 2 项',true],
  ['Windows 完成 2 项，Linux 完成 7 项','Linux 那边完成 7 项，Windows 完成 2 项',false],
  ['前端修复 3 处，后端修复 5 处','前端修复 5 处，后端修复 3 处',true],
  ['前端修复 3 处，后端修复 5 处','后端修了 5 处，前端修了 3 处',false],
  ['共完成 2 项','一共完成了 2 项',false],
  ['新增 4 个文件，删除 2 个文件','新增 2 个文件，删除 4 个文件',false],
  ['A 完成 2 项，A 完成 3 项','A 完成 3 项，A 完成 2 项',false],
  ['- `Windows` 完成 2 项\n- Linux 完成 7 项','其中 Windows 完成了七项，而 Linux 完成了两项',true],
  ['Node 22 通过 12 项，Node 24 通过 8 项','Node 22 通过 8 项，Node 24 通过 12 项',true],
  ['Windows 完成两项，Linux 完成七项','Windows 完成七项，Linux 完成两项',true],
  ['Windows 完成两项，Linux 完成七项','Linux 完成七项，Windows 完成两项',false],
  ['Windows 完成两项，Linux 完成七项','Linux 完成 2 项，Windows 完成 7 项',true],
]) test(`attributed counts: ${candidate}`,()=>{
  assert.deepEqual(checkReportFidelity({original:source,candidate,allowEquivalentQuantities:true}).reasons,rejected?['quantity-attribution']:[]);
});
import { makeReportSource } from '../lib/report-visualization.js';
import { buildReportReadablePrompt, parseReportReadable } from '../lib/report-readable.js';

test('readable keeps parallel subject counts bound through clause reordering', () => {
  const original = 'Windows 完成 2 项检查，Linux 完成 7 项检查。';
  const source = makeReportSource({sessionId:'s',seq:1,text:original});
  const parse = text => parseReportReadable(JSON.stringify({schemaVersion:3,blocks:[{ref:'b1',text}]}),source);
  const swapped = parse('Windows 完成 7 项检查，Linux 完成 2 项检查。');
  assert.equal(swapped.value.blocks[0].text,original);
  assert.ok(swapped.warnings.some(w=>w.code==='readable-block-original'));
  const reordered = 'Linux 完成 7 项检查，Windows 完成 2 项检查。';
  assert.equal(parse(reordered).value.blocks[0].text,reordered);
});

test('report quantities preserve occurrences while prose can reorder the same observations', () => {
  assert.equal(checkReportFidelity({ original: '12/12 通过，修改2处。', candidate: '修改2处，12/12 检查通过。' }).ok, true);
  assert.deepEqual(checkReportFidelity({ original: '12/12 通过。', candidate: '12项都通过了，12/12。' }).reasons, ['quantity-change']);
});
test('ordinary workers do not acquire a subagent nickname while explicit relay mappings remain valid', () => {
  const original = '工作助手已调整配置。';
  assert.equal(checkReportFidelity({ original, candidate: '小鲸鲸已经调整配置了。' }).ok, false);
  assert.equal(checkReportFidelity({ original, candidate: '工作助手已经调整配置了。' }).ok, true);
  assert.equal(checkReportFidelity({ original, candidate: '姐姐已经调整配置了。', relay: true, workerLabel: '姐姐' }).ok, true);
  assert.equal(checkReportFidelity({ original, candidate: '小鲸鲸已经调整配置了。', relay: true, workerLabel: '姐姐' }).ok, false);
});
test('formal voice permits its own narration and omitted generic worker names only when opted in', () => {
  const original = '工作助手已调整配置。';
  for (const candidate of ['我已经调整配置了。', '鲸鲸已经调整配置了。', '配置已经调整。']) {
    assert.equal(checkReportFidelity({ original, candidate, voice: true, subagentLabel: '小鲸鲸' }).ok, true);
    assert.equal(checkReportFidelity({ original, candidate }).ok, false);
  }
});
test('formal voice still distinguishes an ordinary worker from its configured helper nickname', () => {
  for (const name of ['工作助手', '原助手']) {
    const original = `${name}未开始迁移。`, candidate = '小鲸鲸也还没开始迁移。';
    const input = { original, candidate, voice: true, subagentLabel: '小鲸鲸' };
    assert.deepEqual(checkReportFidelity(input).reasons, ['worker-change']);
    assert.equal(checkReportFidelity({ ...input, sourceIsSubagent: true }).ok, true);
  }
  // The caller supplies the configured nickname; this guard has no universal
  // list of names that it pretends to recognize as helpers.
  assert.equal(checkReportFidelity({ original: '工作助手已调整配置。', candidate: '小鲸鲸已调整配置。', voice: true }).ok, true);
});
test('configured helper names remain legal in main/helper prose without granting semantic alignment', () => {
  assert.equal(checkReportFidelity({ original: '工作助手只读记录。子代理丙完成1项静态检查。',
    candidate: '工作助手只读记录。小鲸鲸完成1项静态检查。', voice: true, subagentLabel: '小鲸鲸' }).ok, true);
  assert.equal(checkReportFidelity({ original: '工作助手只读记录。子代理丙完成1项静态检查。',
    candidate: '我只读记录。小鲸鲸完成1项静态检查。', voice: true, subagentLabel: '小鲸鲸' }).ok, true);
  // Named helpers keep their individual counts even when the totals match.
  assert.equal(checkReportFidelity({ original: '工作助手只读记录。子代理甲通过2项检查，子代理乙通过1项。',
    candidate: '只读了记录。子代理甲通过1项检查，子代理乙通过2项。', voice: true, subagentLabel: '小鲸鲸' }).ok, false);
});
test('voice does not bypass relay attribution and real helper-source mapping remains explicit', () => {
  const original = '工作助手已调整配置。';
  assert.equal(checkReportFidelity({ original, candidate: '我已调整配置。', voice: true,
    relay: true, workerLabel: '姐姐', subagentLabel: '小鲸鲸' }).ok, false);
  assert.equal(checkReportFidelity({ original, candidate: '姐姐已调整配置。', voice: true,
    relay: true, workerLabel: '姐姐', subagentLabel: '小鲸鲸' }).ok, true);
  assert.equal(checkReportFidelity({ original, candidate: '小鲸鲸已调整配置。', relay: true,
    workerLabel: '小鲸鲸', subagentLabel: '小鲸鲸', sourceIsSubagent: true }).ok, true);
});
test('real helper relay rejects a newly introduced main-worker label even when the source only says I', () => {
  const input = { original: '我只读了参数说明，命令没有执行。', relay: true, sourceIsSubagent: true,
    workerLabel: '小鲸鲸', mainWorkerLabel: '姐姐', subagentLabel: '小鲸鲸' };
  assert.deepEqual(checkReportFidelity({ ...input, candidate: '姐姐只读了参数说明，命令没有执行。' }).reasons, ['worker-change']);
  assert.equal(checkReportFidelity({ ...input, candidate: '小鲸鲸只读了参数说明，命令没有执行。' }).ok, true);
  assert.equal(checkReportFidelity({ ...input, candidate: '只读了参数说明，命令没有执行。' }).ok, true);
  assert.equal(checkReportFidelity({ ...input, original: '我只读了说明。原话是“姐姐说不用改”。',
    candidate: '只读了说明，原话是“姐姐说不用改”。' }).ok, true);
  assert.equal(checkReportFidelity({ ...input, sourceIsSubagent: false, candidate: '姐姐只读了参数说明，命令没有执行。' }).ok, true);
  assert.equal(checkReportFidelity({ ...input, workerLabel: '姐姐', candidate: '姐姐只读了参数说明，命令没有执行。' }).ok, true);
});
test('formal quantity normalization accepts small Chinese counts while strict mode retains literal occurrences', () => {
  const original = '修改2处，核对12项，分成20组；0项失败。';
  const candidate = '修改两处，核对十二项，分成二十组；零项失败。';
  assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true);
  assert.deepEqual(checkReportFidelity({ original, candidate }).reasons, ['quantity-change']);
  assert.equal(checkReportFidelity({ original: '每12项检查分1个批次。', candidate: '每十二项检查分一个批次。', allowEquivalentQuantities: true }).ok, true);
  assert.equal(checkReportFidelity({ original: candidate, candidate: original, allowEquivalentQuantities: true }).ok, true);
});
test('formal Chinese counts only repair an Arabic mismatch with corresponding unit context', () => {
  for (const [original, candidate] of [
    ['这是一份报告。', '报告准备好了。'],
    ['甲乙两份记录各发现1处问题。', '甲乙两份记录各发现1处问题，这两个维度要分开。'],
    ['补充3个字段，再交代一次：代码没改。', '补充3个字段，代码没改。'],
    ['1. 保存清单。2. 核对签名。', '1. 保存清单。2. 核对签名。恢复不是提前要做的一步。'],
    ['2项通过，十二项未测。', '两项通过，12项未测。'],
  ]) assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true);
  for (const candidate of ['修改三项。', '修改两项，另新增三项。', '修改两处。']) {
    assert.deepEqual(checkReportFidelity({ original: '修改2项。', candidate, allowEquivalentQuantities: true }).reasons, ['quantity-change']);
  }
});
test('mixed Arabic and Chinese option references normalize symmetrically without changing quantities', () => {
  const original = '# 栖湾导出清单\n\n工作助手本轮只读取栖湾导出清单，没有生成新文件，也没有上传。清单列出2个待确认的导出范围：仅当前章节，或全部已保存章节；用户还没有选择。\n\n清单中没有预计用时，也没有测试通过的记录。现在需要保留两个选项和未选择状态，不自动选范围，不把其他任务的验证结果当成这次的证据。';
  const candidate = '栖湾导出清单这边，姐姐说这一轮只做了读取，没生成新文件，也没上传。清单里有两个待确认的导出范围：仅当前章节，或者全部已保存章节——你还没选。清单里没有预计用时，也没有测试通过的记录。现在这两个选项和“还没选”的状态都要留着，不替你先选范围，也不拿别的任务的验证结果来当这次的证据。';
  const options = { allowEquivalentQuantities: true, relay: true, workerLabel: '姐姐' };
  assert.equal(checkReportFidelity({ original, candidate, ...options }).ok, true);
  assert.equal(checkReportFidelity({ original: candidate, candidate: original, ...options }).ok, true);
  assert.deepEqual(checkReportFidelity({ original, candidate: candidate.replace('这两个选项', '这三个选项'), ...options }).reasons, ['quantity-change']);
});
test('referential Chinese phrases do not invent counts during formal normalization', () => {
  assert.equal(checkReportFidelity({ original: '同一项记录：下一步逐项核对，每一项都保留。',
    candidate: '这条记录之后逐项核对，全部保留。', allowEquivalentQuantities: true }).ok, true);
});
test('formal ordinal repetition is separate from cardinal occurrences and preserves ordinal units', () => {
  const original = '本轮只完成第1步；第2步未开始。';
  const candidate = '第1步完成了。本轮只完成第一步；第二步未开始。';
  assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true);
  assert.equal(checkReportFidelity({ original, candidate }).ok, false);
  for (const candidate of ['第2步未开始。', '第1步完成，第3步未开始。', '第1项完成，第2项未开始。']) {
    assert.deepEqual(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).reasons, ['quantity-change']);
  }
});
test('a descriptive 是一个 can contract to 是个 beside unrelated counts without dropping a fact', () => {
  const original='这是一个“只改显示层”的插件，内置五款人格。共 132 个文件，0 fork、0 open issue。';
  const check = candidate => checkReportFidelity({original,candidate,allowEquivalentQuantities:true});
  for (const phrase of ['是个','是一款','是款']) {
    const candidate=original.replace('是一个',phrase).replace('五款','5 款');
    assert.ok(check(candidate).ok, candidate);
    assert.ok(checkReportFidelity({original:candidate,candidate:original,allowEquivalentQuantities:true}).ok);
    for(const bad of [candidate.replace('132','133'),candidate.replace('5 款','6 款'),candidate.replace('0 fork、',''),candidate+'新增一个文件。']){
      assert.ok(check(bad).reasons.includes('quantity-change'),bad);
    }
  }
  for(const bad of ['是两个','是三款','是'])assert.ok(check(original.replace('是一个',bad)).reasons.includes('quantity-change'),bad);
  assert.ok(checkReportFidelity({original:'本次新增一个文件，共 132 个文件。',candidate:'共 132 个文件。',allowEquivalentQuantities:true}).reasons.includes('quantity-change'));
});
test('formal counts remain a multiset so repeated values cannot hide a changed result', () => {
  const original = '通过2项，失败1项；另有1条提醒。';
  assert.deepEqual(checkReportFidelity({ original, candidate: '通过2项，失败2项；另有1条提醒。',
    allowEquivalentQuantities: true }).reasons, ['quantity-change']);
  for (const candidate of ['通过2项，失败一项；另有一条提醒。', '另有1条提醒，失败1项，通过2项。']) {
    assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true);
  }
  assert.equal(checkReportFidelity({ original: '修改2处，再说明一次：修改2处。',
    candidate: '修改两处。', allowEquivalentQuantities: true }).ok, false);
  assert.equal(checkReportFidelity({ original: '12/12项检查通过。',
    candidate: '12项检查全部通过。', allowEquivalentQuantities: true }).ok, false);
});
test('formal quantity normalization still rejects changed, new or lost numerical values', () => {
  const input = { original: '12项通过，2项未测。', allowEquivalentQuantities: true };
  for (const candidate of ['13项通过，2项未测。', '12项通过，2项未测，新增1条记录。', '12项通过。']) {
    assert.deepEqual(checkReportFidelity({ ...input, candidate }).reasons, ['quantity-change']);
  }
  assert.deepEqual(checkReportFidelity({...input,candidate:input.original+'另有五处配置。'}).reasons,['quantity-change']);
  assert.equal(checkReportFidelity({original:'执行1次，前进2步。',candidate:'一次性执行一次，进一步向前走两步。',allowEquivalentQuantities:true}).ok,true);
});
test('even normalized quantity multisets do not certify subject, status or scope coverage', () => {
  assert.equal(checkReportFidelity({ original: '通过2项，失败1项。', candidate: '通过1项，失败2项。', allowEquivalentQuantities: true }).ok, true);
  assert.equal(checkReportFidelity({ original: '只在离线副本修改2处。', candidate: '修改两处。', allowEquivalentQuantities: true }).ok, true);
});
test('a uniquely anchored permission or requirement cannot turn into a promised execution', () => {
  for (const original of ['只有确认后才可关闭演练。', '只有确认后才需关闭演练。']) {
    assert.equal(checkReportFidelity({ original, candidate: '只有确认后才会关闭演练。' }).ok, false);
    assert.equal(checkReportFidelity({ original, candidate: '只有确认后，会关闭演练。' }).ok, false);
    assert.equal(checkReportFidelity({ original, candidate: '只有确认后会去关掉演练。' }).ok, false);
  }
  assert.equal(checkReportFidelity({ original: '只有确认后才可关闭演练。', candidate: '只有确认后才可以关闭演练。' }).ok, true);
  assert.equal(checkReportFidelity({ original: '只有确认后才可关闭写入端。', candidate: '只有确认后才会去关掉写入端。' }).ok, false);
  assert.equal(checkReportFidelity({ original: '确认之后才会关闭演练。', candidate: '确认之后才会关闭演练。' }).ok, true);
});

test('scope expansion, moving confirmation after execution and explicit status reversal reuse the source', () => {
  const cases = [
    ['远程同步仅覆盖新用户。现有用户需要手动迁移。', '远程同步同时覆盖新用户和现有用户。', 'scope-change'],
    ['只有管理员确认后，才可以删除旧快照。', '可以删除旧快照，管理员确认可随后补办。', 'permission-change'],
    ['实际恢复尚未执行。', '实际恢复已经执行。', 'status-change'],
  ];
  for (const [original, candidate, reason] of cases) {
    assert.ok(checkReportFidelity({ original, candidate }).reasons.includes(reason));
    const source = makeReportSource({ sessionId: 's', seq: 55, text: original });
    const result = parseReportReadable(JSON.stringify({ schemaVersion: 3, blocks: [{ ref: source.blocks[0].id, text: candidate }] }), source);
    assert.equal(result.value.blocks[0].text, original);
  }
  const original = cases[0][0];
  assert.equal(checkReportFidelity({ original, candidate: '远程同步只覆盖新用户。现有用户需要自己迁移。' }).ok, true);
});
test('readable output falls back at the original permission and worker boundary', () => {
  const source = makeReportSource({ sessionId: 's', seq: 1, text: '只有确认后才可关闭演练。\n\n工作助手已调整配置。' });
  const request = JSON.parse(buildReportReadablePrompt(source).user);
  const candidate = { schemaVersion: 3, blocks: request.source.blocks.map(({ ref, text }, i) => ({ ref,
    text: i === 0 ? text.replace('才可', '才会') : text.replace('工作助手', '小鲸鲸') })) };
  const result = parseReportReadable(JSON.stringify(candidate), source);
  assert.equal(result.ok, true); assert.deepEqual(result.value.blocks.map(block => block.text), source.blocks.map(block => block.text));
});
test('readable output keeps its existing quantity warning without the formal-report opt-in', () => {
  const source = makeReportSource({ sessionId: 's', seq: 2, text: '修改2处配置，12/12项检查通过。' });
  const request = JSON.parse(buildReportReadablePrompt(source).user);
  const candidate = { schemaVersion: 3, blocks: request.source.blocks.map(({ ref }) => ({ ref, text: '修改两处配置，12项检查全部通过。' })) };
  const result = parseReportReadable(JSON.stringify(candidate), source);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.blocks.map(block => block.text), ['修改两处配置，12项检查全部通过。']);
  assert.ok(result.warnings.some(warning => warning.code === 'readable-wording-review'));
});
test('English-to-Chinese indefinite classifiers do not invent phantom 1 counts while real extra counts still fail', () => {
  const original = 'Goal complete. An audit, a 12-file standards package, 8 check CLIs, and 10 synthetic probes are all in place.';
  const naturalZh = '目标完成了。一次审计、一个 12 个文件的规范包、8 个检查 CLI 和 10 个合成探针都已经就位。';
  assert.equal(checkReportFidelity({ original, candidate: naturalZh, allowEquivalentQuantities: true }).ok, true);

  // Genuine invented counts (>= 2 or Arabic digits) still fail.
  const invented = '目标完成了。三个规范包、12 个文件、8 个检查 CLI 和 10 个合成探针都已经就位。';
  assert.deepEqual(checkReportFidelity({ original, candidate: invented, allowEquivalentQuantities: true }).reasons, ['quantity-change']);

  // Explicit Arabic 1 in the English source still maps to Chinese 一个 when unmatched.
  const withExplicitOne = '1 error found and 10 warnings remain in the report.';
  assert.equal(checkReportFidelity({ original: withExplicitOne, candidate: '报告里发现一个错误，还剩 10 个警告。', allowEquivalentQuantities: true }).ok, true);

  const counted = 'The verification completed with 2 successful checks and 0 failed checks.';
  assert.equal(checkReportFidelity({ original: counted,
    candidate: '校验已经完成，2项检查通过，0项失败，只有一项检查尚未开始。', allowEquivalentQuantities: true }).ok, false);
  const withArticle = 'A report records 2 successful checks and 0 failed checks.';
  for (const candidate of [
    '报告记下2项检查通过、0项失败，只有一项检查尚未开始。',
    '一份报告记下2项检查通过、0项失败，一项新检查、一项额外检查也通过了。',
  ]) assert.equal(checkReportFidelity({ original: withArticle, candidate, allowEquivalentQuantities: true }).ok, false, candidate);
});

test('English option labels do not excuse additional Chinese counts, while actual articles still do', () => {
  const check = (original, candidate) => checkReportFidelity({ original, candidate, allowEquivalentQuantities: true });
  const extraCount = '校验结束，2项检查通过，一项检查留待明天处理。';
  for (const original of [
    'Option A completed 2 checks successfully.',
    'The reviewers selected Plan A after 2 checks.',
    'A failed, B passed. The verification included 2 checks.',
    'The verification included 2 checks. A failed, B passed.',
  ]) assert.deepEqual(check(original, extraCount).reasons, ['quantity-change'], original);

  for (const original of [
    'A review covered 2 checks.',
    'The work is complete. An audit covered 2 checks.',
    'This week a review covered 2 checks.',
    'This week an audit covered 2 checks.',
  ]) assert.equal(check(original, '一项复核涵盖了2项检查。').ok, true, original);
});

test('ordinary English work counts accept Chinese and Arabic numbers, including short reports', () => {
  const names = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const chinese = '零一两三四五六七八九十';
  for (const [n, name] of names.entries()) {
    const original = `${name} ${n === 1 ? 'check' : 'checks'} failed.`;
    for (const count of [n, chinese[n]]) {
      assert.equal(checkReportFidelity({ original, candidate: `${count}项检查失败。`, allowEquivalentQuantities: true }).ok, true, original);
    }
    assert.equal(checkReportFidelity({ original, candidate: `${n + 1}项检查失败。`, allowEquivalentQuantities: true }).ok, false, original);
  }
  const both = { original: 'Both targets are ready.', allowEquivalentQuantities: true };
  for (const candidate of ['两个目标都就绪了。', '2 个目标已就绪。', '目标均已就绪。']) {
    assert.equal(checkReportFidelity({ ...both, candidate }).ok, true, candidate);
  }
  for (const candidate of ['3 个目标都就绪了。', '三个目标都就绪了。', '全部处理完毕。']) {
    assert.equal(checkReportFidelity({ ...both, candidate }).ok, false, candidate);
  }
  assert.equal(checkReportFidelity({ original: both.original, candidate: '2 个目标就绪。' }).ok, false);
  assert.equal(checkReportFidelity({ original: 'Two targets are ready.', candidate: '2 targets are ready.', allowEquivalentQuantities: true }).ok, false);
});

test('short and full reports retain observed zero results and unconfirmed work', () => {
  const original = 'Two checks failed on Windows. Linux reported zero errors.';
  const check = candidate => checkReportFidelity({ original, candidate, allowEquivalentQuantities: true });
  for (const linux of ['报的是零错误。', '零报错。', '无报错。', '毫无错误。', '没有发现任何错误。', '未检测到错误。', '错误数是零。', '错误数量为零。', '0 个错误。']) {
    const candidate = `Windows 上有两项检查没通过，Linux 那边${linux}`;
    assert.equal(check(candidate).ok, true, candidate);
  }
  for (const candidate of ['Windows 上有两项检查没通过。', 'Windows 上有两项检查没通过，Linux 的错误数是一。',
    'Windows 上有一项检查没通过，Linux 零错误。', 'Windows 上有两项检查没通过，Linux 零错误；另有 1 项警告。']) {
    assert.deepEqual(check(candidate).reasons, ['quantity-change'], candidate);
  }
  assert.equal(checkReportFidelity({ original: 'Zero errors.', candidate: '0 个错误。', allowEquivalentQuantities: true }).ok, true);
  assert.equal(checkReportFidelity({ original: 'Two options are available.', candidate: '有两种选项可用。', allowEquivalentQuantities: true }).ok, true);
  assert.equal(checkReportFidelity({ original: 'A report describes one check and one file.', candidate: '一份报告写了一项检查和一个文件。', allowEquivalentQuantities: true }).ok, true);
});

test('labels, protected text, ranges, fractions and correlative both grant no count credit', () => {
  for (const original of ['The review covered both checks and deployments.', 'They both checked and deployed.',
    'Step two checks the configuration.', 'Option Two checks network access.', 'The report lists twenty-two checks.',
    'One or two checks failed.', 'Between one and two checks failed.', 'One to two checks failed.',
    'One of two checks failed.', 'The report measured one point two checks per minute.',
    'The log contained `two checks`.', 'A log contained the following:\n```txt\ntwo checks\n```']) {
    assert.deepEqual(checkReportFidelity({ original, candidate: '2 项检查失败。', allowEquivalentQuantities: true }).reasons, ['quantity-change'], original);
  }
  const original = 'Two checks failed. Keep `both targets` and `/tmp/two-files`.';
  assert.equal(checkReportFidelity({ original, candidate: '两项检查失败。保留 `both targets` 和 `/tmp/two-files`。', allowEquivalentQuantities: true }).ok, true);
});

test('cross-language result counts remain bound to explicit pass and fail predicates', () => {
  const original = 'One item failed, but two items passed.';
  const check = candidate => checkReportFidelity({ original, candidate, allowEquivalentQuantities: true });
  assert.equal(check('两项通过，一项失败。').ok, true);
  assert.deepEqual(check('一项通过，两项失败。').reasons, ['quantity-attribution']);
  assert.equal(check('两项通过。').ok, false);
});

test('translated parallel measurements permit reordering but keep their numbers, subjects and outcomes together', () => {
  for (const [original, reordered, swapped] of [
    ['Two checks failed on Windows. Ten tests failed on Linux.',
      'Linux 的十项测试失败了，Windows 的两项检查失败了。', 'Windows 的十项检查失败了，Linux 的两项测试失败了。'],
    ['Two checks failed on Windows. Seven checks failed on Linux.',
      'Linux 上七项检查失败，Windows 上两项检查失败。', 'Windows 上七项检查失败，Linux 上两项检查失败。'],
    ['Two checks failed on Windows. One check failed on Linux.',
      'Linux 上一项检查失败，Windows 上两项检查失败。', 'Windows 上一项检查失败，Linux 上两项检查失败。'],
    ['2 checks passed on Windows. 7 checks passed on Linux.',
      'Linux 通过了 7 项检查，Windows 通过了 2 项检查。', 'Linux 通过了 2 项检查，Windows 通过了 7 项检查。'],
    ['Two checks failed on Windows. Linux reported zero errors.',
      'Linux 没有报错，Windows 上有两项检查没通过。', 'Linux 上有两项检查没通过，Windows 没有报错。'],
    ['Two errors and three warnings.', '三条告警，两个错误。', '三个错误，两条警告。'],
    ['2 errors and 3 warnings.', '3 条警告，2 个错误。', '3 个错误，2 条警告。'],
    ['Two checks passed. Three tests failed.', '三项测试失败，两项检查通过。', '两项测试通过，三项检查失败。'],
    ['Two checks passed. Two tests failed.', '两项测试失败，两项检查通过。', '两项测试通过，两项检查失败。'],
    ['Two checks passed. Three tests were skipped.', '三项测试被跳过，两项检查通过。', '两项测试通过，三项检查被跳过。'],
  ]) {
    const trial = personaTrial({ mode: 'report', pack: { identity: '简明' }, original });
    assert.equal(trial.check(reordered).fallback, null, reordered);
    assert.equal(trial.check(swapped).fallback, 'source-quantity-attribution', swapped);
  }
});

test('unresolved cross-language assignments never infer a subject from clause order or protected text', () => {
  for (const [original, candidate] of [
    ['Two checks failed on Windows. Seven checks failed on Linux.', '七项检查失败，另有两项检查失败。'],
    ['Two checks failed. Seven checks failed.', 'Linux 上七项检查失败，Windows 上两项检查失败。'],
    ['Two tests and three cases.', '三个用例和两个用例。'],
    ['Two errors and three warnings. Keep `3 errors`.', '三条警告，两个错误。保留 `3 errors`。'],
  ]) assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true, candidate);
});

test('zero, both and explicit counts survive translation even when no numeral is written in the target', () => {
  const cases = [
    ['Linux reported zero errors.', 'Linux 没有报错。', 'Linux 报了错误。'],
    ['Zero errors occurred.', '未出现错误。', '出现了错误。'],
    ['The build had zero errors.', '构建无报错。', '构建有报错。'],
    ['Both targets are ready.', '目标均已就绪。', '目标就绪了。'],
    ['Two checks failed on Windows. Ten tests failed on Linux.', 'Windows 的两项检查失败了，Linux 的十项测试失败了。', 'Windows 的检查失败了，Linux 的测试失败了。'],
  ];
  for (const [original, faithful, changed] of cases) {
    assert.equal(checkReportFidelity({ original, candidate: faithful, allowEquivalentQuantities: true }).ok, true, faithful);
    assert.deepEqual(checkReportFidelity({ original, candidate: changed, allowEquivalentQuantities: true }).reasons, ['quantity-change'], changed);
  }
});

test('referential 一 immediately before a counted object is not an additional unit', () => {
  for (const [original, candidate] of [
    ['Two steps completed. Next step awaits approval.', '两个步骤已完成，下一步骤等待批准。'],
    ['One step failed with two errors. See the previous step on Linux.', '一个步骤失败，报了两个错误，请查看 Linux 上一步骤。'],
    ['Two errors came from the same error.', '两个错误来自同一错误。'],
    ['Two checks failed. Checked them one by one.', '两项检查失败，已逐一核查。'],
    ['Two files updated. Keep the other file unchanged.', '两个文件已更新，另一文件保持不变。'],
  ]) {
    assert.equal(checkReportFidelity({ original, candidate, allowEquivalentQuantities: true }).ok, true, candidate);
    assert.deepEqual(checkReportFidelity({ original, candidate: candidate.replace('两', '三'), allowEquivalentQuantities: true }).reasons, ['quantity-change'], candidate);
  }
});

test('English spelled counts and Arabic counts allow the same unrelated indefinite classifiers', () => {
  const check = (original, candidate) => checkReportFidelity({ original, candidate, allowEquivalentQuantities: true });
  for (const number of ['Two', '2']) {
    for (const [rest, translated] of [
      ['Run the test suite again.', '请再跑一次测试。'],
      ['The output contains the report.', '里面包含一份报告。'],
    ]) {
      const original = `${number} checks failed. ${rest}`;
      for (const count of ['两', '2']) {
        const candidate = `${count}项检查失败，${translated}`;
        assert.equal(check(original, candidate).ok, true, `${original} → ${candidate}`);
        assert.deepEqual(check(original, candidate + '新增一项检查。').reasons, ['quantity-change'], candidate);
      }
    }
  }
  const original = 'One check failed. Run the test suite again.';
  assert.equal(check(original, '一项检查失败，请再跑一次测试。').ok, true);
  assert.equal(check(original, '检查失败，请再跑一次测试。').ok, false);
  for (const [source, candidate] of [
    ['One check from last week failed.', '一项来自上周的检查失败了。'],
    ['One check was skipped.', '检查中有一项被跳过了。'],
    ['Two checks failed. One test was skipped.', '两项检查失败，一个回归测试被跳过了。'],
    ['A report recorded two checks.', '一份报告记下了两项检查。'],
    ['A check passed; two checks failed.', '一项检查通过，两项检查失败。'],
  ]) assert.equal(check(source, candidate).ok, true, candidate);
  assert.deepEqual(check('A report recorded two checks.', '一份报告记下了两项检查，另有一项检查。').reasons, ['quantity-change']);
});
