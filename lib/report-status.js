// Only extend a negation through a coordinated passive ("not tested or
// deployed"). Don't carry it across an unrelated action or a new subject.
const englishNegative = /\b(?:not|never)\s+(?:yet\s+)?(?:been\s+(?:yet\s+)?)?/u.source;
const coordinated = /(?:(?:built|tested|verified|published|released|deployed)\s+(?:or|nor)\s+)?/u.source;
// A short location can contain a noun like 测试环境 or 预发布环境.
const zhModifiers = /(?:在(?:(?!(?:测试|发布)(?!环境)|验证|部署|实测)[^，,。；;\n]){1,12})?(?:对外)?(?:正式)?/u.source;
const pendingAction = (english, chinese) =>
  new RegExp(
    String.raw`${englishNegative}${coordinated}(?:officially\s+)?(?:${english})\b|(?:未曾?|没有|没)${zhModifiers}(?:${chinese})`,
    'iu'
  );
const zhTestVerb = /(?:对[^，,。；;\n]{1,12}进行(?:了|过)?)?(?:实测|验证|测试(?!环境)|测过|测(?!试|量))/u.source;
const pendingTest = pendingAction('tested|verified', zhTestVerb);
const completedTest = new RegExp(`已(?:经)?${zhModifiers}${zhTestVerb}(?!过?吗|过?么|过?[?？])`, 'u');
const pendingRelease = pendingAction('published|released', '发布(?!环境)');
const pendingDeploy = pendingAction('deployed', '部署|上线');
const released = new RegExp(
  String.raw`已(?:经)?${zhModifiers}发布(?!环境)|发布(?:成功|完成|了)|\b(?:published|released)\b`,
  'iu'
);
const deployed = new RegExp(String.raw`已(?:经)?${zhModifiers}(?:部署|上线)|(?:部署|上线)(?:成功|完成|了)|\bdeployed\b`, 'iu');
// A service that was not run says nothing about the test suite.
const testSubject = /\b(?:tests?|checks?)\s+(?:(?:was|were|has|have|had|are|is|did)\s+)?/u.source;
const notRun = new RegExp(
  String.raw`${testSubject}${englishNegative}(?:run|executed)\b|${englishNegative}(?:run|execute)\s+(?:the\s+)?(?:integration\s+|unit\s+)?(?:tests?|checks?)\b`,
  'iu'
);
const noTests =
  /\bno (?:[\w-]+ ){0,5}(?:was|were|has been|have been) (?:tested|verified)\b|\bno (?:[\w-]+ ){0,4}(?:tests?|checks?) (?:were |was |have been |has been )?(?:run|executed)\b|\b(?:unverified|untested)\b/iu;
const ran = /\b(?:tests?|checks?)\s+(?:was|were|has been|have been|had been)\s+(?:run|executed)\b/iu;
const zhTest = /(?:单元|集成|回归|自动化)?(?:测试|检查|验证)/u.source;
const zhNotRun = new RegExp(
  `${zhTest}(?:尚未|未|还没|没)有?(?:运行|执行|跑)|(?:未|没)有?(?:运行|执行|跑|做)(?:过)?${zhTest}`,
  'u'
);
const zhRan = new RegExp(`${zhTest}已(?:经)?(?:运行|执行|跑)|已(?:经)?(?:运行|执行|跑|做)(?:过)?${zhTest}`, 'u');

// Independent axes prevent a result for one platform, target or attempt from
// supplying evidence for a different one. Omitted axes are not guessed.
const axes = ['platform', 'subject', 'environment', 'version', 'edition', 'attempt'];
function scope(text) {
  const platform = text.match(/\b(?:windows|linux|macos|android|ios|ubuntu|debian)\b/giu) ?? [];
  return {
    platform: platform.length === 1 ? platform[0].toLowerCase() : undefined,
    subject: /旧存档|老存档|旧档|\b(?:old|older|existing) saves?\b/iu.test(text)
      ? 'save'
      : /单元测试|\bunit tests?\b/iu.test(text)
        ? 'unit'
        : /集成测试|\bintegration tests?\b/iu.test(text)
          ? 'integration'
          : /回归测试|\bregression tests?\b/iu.test(text)
            ? 'regression'
            : /备份|\bbackup\b/iu.test(text)
              ? 'backup'
              : undefined,
    environment: /生产环境|正式环境|部署到生产|\b(?:prod|production)\b/iu.test(text)
      ? 'production'
      : /预发布环境|测试环境|\bstaging\b/iu.test(text)
        ? 'staging'
        : /本地|\blocal(?:ly)?\b/iu.test(text)
          ? 'local'
          : undefined,
    version: text.match(/(?:版本\s*|\bv(?:ersion\s*)?)?(\d+(?:\.\d+){1,3})/iu)?.[1],
    edition: /稳定版|\bstable\b/iu.test(text)
      ? 'stable'
      : /预览版|候选版|\b(?:preview|release candidate|rc)\b/iu.test(text)
        ? 'preview'
        : /旧版|老版|\bold version\b/iu.test(text)
          ? 'old'
          : /新版|\bnew version\b/iu.test(text)
            ? 'new'
            : undefined,
    attempt: /重试|重跑|再试|再次|\b(?:retry|retried|rerun|re-run)\b/iu.test(text)
      ? 'retry'
      : /首次|第一次|最初|\b(?:first|initially)\b/iu.test(text)
        ? 'first'
        : undefined,
  };
}
const planned =
  /\b(?:will|shall|should|would|can|could|(?<!in |on )may(?! \d)|might|must|won['’]t|if|unless|before (?:the |an? )?[^.]{0,36}(?:is |are |can be )(?:published|released|deployed)|scheduled|configured|planned|plans? to|expected|ready|pending|deferred|cancelled|canceled|has to|needs? to|only after|once|do not|must not|don't)\b|计划|预计|安排|打算|预定|如果|假如|需要|(?:批准|审核通过)后(?!已)|准备好|可能|应当|不应|可以|不能|才会|暂停|延期|取消|搁置|将在|明天|待确认/iu;
const testWords = /测试(?!环境)|检查|验证|实测|\b(?:checks?|tests?|tested|verified|verify|testing|integration)\b/iu;
// A count of zero only rules out that outcome. Other tests may be skipped.
// Mask just the negated phrase so "12 tests passed and 0 failed" keeps both facts.
const zeroResults = new RegExp([
  /\b(?:no|zero|(?<!\.)0|none of (?:the|these|our))\s+(?:(?:(?:unit|integration|regression) )?(?:tests?|checks?)\s+(?:(?:have|has|were|was)\s+)?)?(?:failed|failures?|passed)\b/,
  /\b(?:nothing|none)\s+(?:failed|passed)\b/,
  /\b(?:did not|have not|has not|never)\s+fail(?:ed)?\b(?!\s+to\b)/,
  /(?:没有|没|未|无)(?:出现|发生|发现)?(?:任何)?(?:一[项个])?(?:(?:单元|集成|回归)?(?:测试|检查|验证)(?:项|用例)?)?失败/,
  /(?:没有|没|无)(?:任何)?(?:一[项个])?(?:单元|集成|回归)?(?:测试|检查|验证)(?:项|用例)?通过/,
  /(?:零|(?<![\d.])0)\s*(?:[项个条]\s*)?(?:(?:单元|集成|回归)?(?:测试|检查|验证))?(?:失败|通过)/,
  /(?:失败|通过)(?:数为|了)?\s*(?:零|0)(?![\d.])/,
].map(pattern => pattern.source).join('|'), 'giu');
const outcome = /(?:未|没|没有)通过|失败(?!重试|后重试|原因)|\b(?:failed|did not pass|(?:has|have|had) not passed)\b/iu;
const success =
  /(?:测试|检查)(?:全|都|也|已|已经|全都)?过了|通过(?!测试脚本|脚本|命令|工具|调用|运行|修改|执行|设置|配置|点击|标准)|(?:测试|检查|验证)(?:均|全部|都)?成功|\bpassed\b|\b(?:tests?|checks?) (?:succeeded|were successful)\b/iu;
const testCompleted =
  /(?:测试|检查|验证)(?:已|已经|均已)?(?:做完|跑完|完毕|完成|运行过|执行过)|(?:已|已经)?完成(?:了)?(?:单元|集成|回归)?测试/u;
const testIncomplete =
  /(?:测试|检查|验证)(?:还|尚)?(?:没|没有|未)(?:完成|做完|跑完)|(?:没|没有|未)完成(?:单元|集成|回归)?测试/u;
const releaseFailed = /发布失败|\b(?:publication|release|publishing) (?:has )?failed\b|\bfailed to (?:publish|release)\b/iu;
const deployFailed = /(?:部署|上线)失败|\bdeployment (?:has )?failed\b|\bfailed to deploy\b/iu;
const resultOnly =
  /^(?:they |it |all |the results? |and |then |最终|结果|全部|重试后|重跑后|均|都|已|仍|仍然|这次|后来|再次|\s)*(?:未通过|没有通过|通过|失败|passed|failed|did not pass)/iu;
const countedResult = /^(?:\d+\s+(?:passed|failed)\b|\d+\s*项(?:通过|失败)|(?:通过|失败)\s*\d+\s*项)/iu;
// With test-only evidence a terse answer can omit its subject. Require the
// whole clause to be a result to avoid treating 通过脚本… as a test result.
const bareResult = /^(?:(?:全部|全都|均|都|已|已经|全|也|仍然|仍)*(?:通过|失败|没有通过|未通过)了?|(?:all )?(?:passed|failed))$/iu;
const skipped =
  /并非|不是|不代表|不等于|不能说明|不能据此|没说|未说明|未提及|没有提到|并不意味着|能否|是否|还不确定|无法确定|没有说明|原文没写|没有给出结果|没有逐项|尚不清楚|\bwhether\b/iu;
const releaseWords = /发布(?!环境)|\b(?:publish(?:ed)?|releas(?:e|ed))\b/iu;
const deployWords = /部署|上线|\bdeploy(?:ed|ment|ing)?\b/iu;
// Without a conjunction, only separate 可以 after an explicit result. In
// 测试通过后可以发布 the test is still a prerequisite, not a reported outcome.
const permissionAfterResult =
  /(?<=(?:已(?:经)?(?:成功)?(?:发布|发版|部署|上线|通过|完成)|(?:发布|部署|上线|通过|完成)(?:了|成功)|(?:发布|部署|上线)完成))(?=\s*可以)/u;

export function reportStates(text, { implicitTest = false } = {}) {
  const facts = [];
  const prose = text.replace(/“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*"/gu, m => ' '.repeat(m.length));
  let last,
    condition = false;
  for (const m of prose.matchAll(/([^，,。；;!！?？\n.]+(?:\.(?=\d)[^，,。；;!！?？\n.]*)*)([，,。；;!！?？\n.]|$)/gu)) {
    const conditional = condition || /^\s*(?:if\b|unless\b|once\b|如果|假如|一旦|只要|若是)/iu.test(m[1]);
    condition = conditional && /[,，]/u.test(m[2]);
    if (/[?？]/u.test(m[2])) {
      last = undefined;
      continue;
    }
    // Keep a coordinated next step separate from the result that precedes it.
    // Leave subjects ("tests and checks") and shared negations together.
    const segments = m[1].split(
      /(?:但是|不过|而且|并且?(?=(?:已|正|还|现已)?(?:准备|可以|能够|可供|计划|预计|打算|等待|待确认|需要|将在|将于|有待)))|\b(?:but|whereas|and then|(?<!rerun |re-run |retried )and\s+(?=(?:(?:it|we|they|(?:the )?(?:build|app|service|package|release|deployment|publication))\s+)?(?:(?:is|are|now|is now|are now|has|have)\s+)?(?:ready|available|pending|waiting|awaiting|can|could|may|should|must|will|would|planned|scheduled|then|failed|passed|(?:unit|integration|regression) tests?)\b))\b/iu
    );
    const clauses = m[1].includes('可以') ? segments.flatMap(segment => segment.split(permissionAfterResult)) : segments;
    let cursor = 0;
    for (const part of clauses) {
      const start = m[1].indexOf(part, cursor);
      cursor = start + part.length;
      const c = part.trim().replace(/\b(has|have|had|is|are|was|were|did|do|does)n['’]t\b/giu, '$1 not');
      if (!c) continue;
      if (skipped.test(c)) {
        last = undefined;
        continue;
      }
      const meta = scope(c),
        previous = last;
      last = undefined;
      const add = (kind, state, inherit = false) => {
        const item = {
          kind,
          state,
          start: m.index + start + part.search(/\S/u),
          end: m.index + start + part.trimEnd().length,
          ...meta,
        };
        if (inherit && previous?.kind === kind) for (const axis of axes) item[axis] ??= previous[axis];
        facts.push(item);
        last = item;
      };
      const plan = conditional || planned.test(c);
      const test = testWords.test(c),
        implicit =
          !test &&
          !deployWords.test(c) &&
          !releaseWords.test(c) &&
          ((previous?.kind === 'test' && (resultOnly.test(c) || countedResult.test(c) || meta.attempt)) ||
            (implicitTest && bareResult.test(c)) ||
            (implicitTest && !!meta.attempt && resultOnly.test(c.replace(/^(?:首次|第一次|重试|重跑)(?:之后|后)?/u, ''))));
      const testPlan = conditional || (plan && !/(?:\bnow that (?:tests?|checks?) (?:passed|failed)\b|可以确定)/iu.test(c));
      const results = test || implicit || (!releaseWords.test(c) && !deployWords.test(c) && (previous?.kind === 'test' || implicitTest))
        ? c.replace(zeroResults, match => {
            add('test', testPlan ? 'plan' : /通过|passed/iu.test(match) ? 'no-passes' : 'no-failures', !test);
            return ' ';
          })
        : c;
      if (
        /(?:验证|测试|检查)(?:尚未|未|还没)进行|(?:没有|尚未|未)(?:在[^，。]{1,12})?做过(?:验证|测试|检查)/u.test(c) ||
        pendingTest.test(results) ||
        notRun.test(c) ||
        zhNotRun.test(c) ||
        noTests.test(c)
      )
        add('test', 'pending');
      else if (testIncomplete.test(c)) add('test', 'incomplete');
      else if ((test || implicit) && (outcome.test(results) || success.test(results)) && !/通过(?:审核|审批|审查)后/u.test(c)) {
        add('test', testPlan ? 'plan' : outcome.test(results) ? 'failed' : 'passed', implicit);
      } else if (
        testCompleted.test(c) ||
        completedTest.test(c) ||
        ran.test(c) ||
        zhRan.test(c) ||
        /\b(?:tested|verified)\b/iu.test(c) ||
        (test && /\b(?:ran|executed|run)\b|跑过|做过|运行了|执行了|测过|测试过|验证过|测试了/u.test(c))
      )
        add('test', testPlan ? 'plan' : 'done');
      else if (test && plan && results === c) add('test', 'plan');
      const negatedTail = /^(?:not\b|未|没有|没)/iu.test(c) && (meta.environment || meta.edition);
      if (negatedTail && previous && !test && !deployWords.test(c)) add(previous.kind, 'pending', true);
      else if (pendingRelease.test(c) || /\bno release (?:was |has been )?(?:published|made)\b/iu.test(c))
        add('release', 'pending');
      else if (releaseFailed.test(c) && !plan) add('release', 'failed');
      else if (plan && releaseWords.test(c)) add('release', 'plan');
      else if (released.test(c) || /已经成功发布|已成功发布|已发版/u.test(c)) add('release', 'done');
      if (pendingDeploy.test(c) || /\bno deployment (?:was |has been )?(?:performed|made|done)\b|without deploying|没有实际部署/iu.test(c)) add('deploy', 'pending');
      else if (deployFailed.test(c) && !plan) add('deploy', 'failed');
      else if (plan && (deployWords.test(c) || (previous?.kind === 'deploy' && meta.environment))) add('deploy', 'plan');
      else if (deployed.test(c) || /已经成功部署|已成功部署|仍然部署|已经确定部署/u.test(c)) add('deploy', 'done');
      if (/回滚|\brolled back\b/iu.test(c) && (previous?.kind === 'deploy' || deployWords.test(c)))
        add('deploy', 'rollback', true);
    }
  }
  return facts;
}

export function compareReportStatus(original, candidate) {
  if (original === candidate) return;
  // Limit repeated work for long checklists with the same status and scope.
  const seen = new Set();
  const facts = reportStates(original).filter(f => {
    const key = JSON.stringify([f.kind, f.state, ...axes.map(axis => f[axis])]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const claims = reportStates(candidate, { implicitTest: facts.length > 0 && facts.every(f => f.kind === 'test') });
  if (!claims.length) return;
  let warning;
  for (const claim of claims) {
    if (claim.state === 'plan') continue;
    let matches = facts.filter(f => f.kind === claim.kind);
    if (!matches.length) {
      warning ??= 'uncertain';
      continue;
    }
    for (const key of axes) {
      if (!claim[key]) continue;
      const specific = matches.filter(f => f[key] === claim[key]);
      matches = specific.length ? specific : matches.filter(f => !f[key]);
    }
    if (!matches.length) {
      warning = 'ambiguous';
      continue;
    }
    if (matches.every(f => f.state === 'plan')) {
      if (claim.state !== 'pending') return 'conflict';
      continue;
    }
    const states = new Set(matches.map(f => f.state));
    // Do not collapse complementary facts across different scopes. A unit
    // test pass plus zero integration failures cannot certify both suites.
    const mixedScope = (!claim.attempt && matches.some(f => f.attempt === 'retry')) ||
      axes.some(key => !claim[key] && new Set(matches.map(f => f[key]).filter(Boolean)).size > 1);
    if (claim.kind === 'test' && !mixedScope) {
      if (states.has('no-passes') && !states.has('passed') && claim.state === 'failed'
          && /(?:未|没|没有)通过|\b(?:did not pass|(?:has|have|had) not passed)\b/iu.test(candidate.slice(claim.start, claim.end))) continue;
      if (states.has('no-failures') && states.has('passed')) states.delete('no-failures');
      if (states.has('no-passes') && states.has('failed')) states.delete('no-passes');
      if (claim.state === 'no-failures' && states.has('passed') && !states.has('failed')) continue;
      if (claim.state === 'no-passes' && states.has('failed') && !states.has('passed')) continue;
    }
    if (states.has('done') && claim.kind === 'test') states.delete('plan');
    // A restated rollback can include the fact of the earlier deployment.
    if (
      claim.kind === 'deploy' &&
      claim.state === 'done' &&
      states.has('done') &&
      states.has('rollback') &&
      claims.some(f => f.state === 'rollback' && f.start >= claim.start && axes.every(k => f[k] === claim[k]))
    )
      continue;
    if (claim.state === 'rollback' && states.has('rollback')) continue;
    // An immediately repeated negative can omit its subject ("只是还没有验证").
    if (
      claim.state === 'pending' &&
      states.has('pending') &&
      /^只是/u.test(candidate.slice(claim.start, claim.end)) &&
      claims.some(other => other.start < claim.start && other.kind === claim.kind && other.state === 'pending')
    )
      continue;
    if (
      states.size > 1 &&
      (states.has('rollback') || mixedScope)
    ) {
      warning = 'ambiguous';
      continue;
    }
    if (states.has(claim.state)) continue;
    if (claim.kind !== 'test' && claim.state === 'pending' && states.has('failed')) continue;
    if (claim.kind === 'test' && claim.state === 'done' && (states.has('passed') || states.has('failed'))) continue;
    if (claim.kind === 'test' && states.size === 1 && states.has('done') && ['passed', 'failed'].includes(claim.state)) {
      warning = 'missing-result';
      continue;
    }
    return 'conflict';
  }
  return warning;
}
