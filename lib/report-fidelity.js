import { localWorkPolarityChanged } from './review.js';
import { detectProseLanguage } from './report-precision.js';
import { mask, unmask } from './mask.js';

// Only balanced quotations exempt their contents. Unclosed quotes leave the prose reviewable.
export function strictSelfReference(masked, personaName = '', pack = {}) {
  const pairs = { '“':'”', '「':'」', '『':'』', '‘':'’', '"':'"', "'":"'" }, stack = [];
  let outside = '', start = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if ((c === "'" || c === '’') && /[a-z0-9]/iu.test(masked[i-1] ?? '')
      && (/[a-z0-9]/iu.test(masked[i+1] ?? '') || (!stack.length && /s/iu.test(masked[i-1])))) continue;
    if (stack.length && c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) start = i + 1;
    } else if (pairs[c]) {
      if (!stack.length) { outside += masked.slice(start, i) + ' '; start = i; }
      stack.push(pairs[c]);
    }
  }
  outside = (outside + masked.slice(start)).replace(/\[\[\d+\]\]/gu, ' ');
  const name = personaName.replace(/（(?:实验性|默认)）$/u, '').trim();
  const aliases = [...(pack.narration?.selfAliases ?? [])];
  for (const m of (pack.identity??'').matchAll(/(?<!不|勿|别|禁止)自称\s*(?:『([^『』\n]{1,8})』|「([^「」\n]{1,8})」)/gu)) aliases.push(m[1]??m[2]);
  return /(?<!自|忘)我(?!国|方)|咱|(?<!别)人家/u.test(outside) || Boolean(name && outside.includes('本' + name))
    || aliases.some(alias=>alias && !['我','咱','人家'].includes(alias) && outside.includes(alias));
}

// Narrow, observable source checks. They do not establish semantic equivalence.
const quantities = text => (text.match(/\d+(?:[.,]\d+)*(?:[ \t]*[%％])?/gu) ?? [])
  .map(value => value.replace(/[ \t]/gu, '').replace('％', '%')).sort();

// The formal-report opt-in only recognizes small, explicit integer counts.
// Do not guess large numerals, decimals, percentages or bare Chinese words.
const chineseNumeral = '[零〇一二两三四五六七八九十百千万亿]+';
const chineseDigits = '零一二三四五六七八九';
function smallChineseInteger(raw) {
  const value = raw.replaceAll('〇', '零').replaceAll('两', '二');
  if (value.length === 1 && chineseDigits.includes(value)) return String(chineseDigits.indexOf(value));
  const match = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(value);
  return match ? String((match[1] ? chineseDigits.indexOf(match[1]) : 1) * 10
    + (match[2] ? chineseDigits.indexOf(match[2]) : 0)) : null;
}
const countUnits = '处|项|个|次|条|组|份|人|轮|步';
function nonCardinalNumeral(prose, offset, raw) {
  const previous = prose[offset - 1] ?? '';
  return /\d/u.test(previous) || raw === '一' && /[同每各逐任某另这那上下前后唯统]/u.test(previous);
}
function formalQuantityParts(text) {
  const ordinals = new Set();
  const prose = text.replace(new RegExp(`第[ \\t]*(\\d+|${chineseNumeral})[ \\t]*(阶段|步|项|条|轮|次)`, 'gu'),
    (full, raw, unit) => {
      const value = /^\d+$/u.test(raw) ? raw.replace(/^0+(?=\d)/u, '') : smallChineseInteger(raw);
      if (value === null) return full;
      ordinals.add(`${unit}:${value}`);
      return ' '.repeat(full.length);
    });
  return { prose, ordinals: [...ordinals].sort() };
}
function arabicCountUnits(text) {
  return new Set([...text.matchAll(new RegExp(`(?<![\\d.,])(\\d+)[ \\t]*(${countUnits})`, 'gu'))].map(match => match[2]));
}

const englishIntegers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// Only count a determiner attached to an identifiable report object. In
// particular, “both checked and deployed” does not introduce a quantity.
const reportObjects = {
  check: '检查|校验|核查', test: '测试|用例', target: '目标', error: '错误|报错', warning: '警告|告警',
  file: '文件', task: '任务', step: '步骤', item: '条目|项目', case: '用例|案例', issue: '问题',
  change: '改动|变更', record: '记录', request: '请求', result: '结果', package: '包', option: '选项',
};
const englishCountPhrase = new RegExp(`(?<![\\w./-])(${englishIntegers.join('|')}|both|10|[0-9])[ \\t]+(${Object.keys(reportObjects).join('|')})(s?)\\b`, 'iu');
const allEnglishCounts = new RegExp(englishCountPhrase, 'giu');
const countContinuation = new RegExp(`\\b(?:${englishIntegers.join('|')}|\\d+)[ \\t]+(?:and|or|of|to|through|out of)[ \\t]+$`, 'iu');

function translatedCountProse(source, target) {
  // Work on masked prose so words in commands, paths and code cannot account
  // for quantities outside them. Keep the literal digit comparison intact.
  const left = mask(source), right = mask(target);
  if (!/\p{Script=Han}/u.test(right.masked) || detectProseLanguage(target) === 'en'
    || (/\p{Script=Han}/u.test(left.masked) && detectProseLanguage(source) !== 'en')) return null;
  const objects = new Map();
  const prose = left.masked.replace(allEnglishCounts, (full, word, noun, plural, offset) => {
    const before = left.masked.slice(Math.max(0, offset - 30), offset), after = left.masked.slice(offset + full.length);
    // The tail of a compound number, label, fraction or range is not an independent count.
    if (countContinuation.test(before) || /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|point|out of|step|phase|option|version|plan)(?: and)?[ \t]+$/iu.test(before)) return full;
    word = word.toLowerCase();
    if (word === 'both' && (!plural || /^[ \t]+and\b/iu.test(after))) return full;
    const name = noun.toLowerCase();
    if (!objects.has(name)) objects.set(name, new Set());
    const count = /^\d/u.test(word) ? Number(word) : word === 'both' ? 2 : englishIntegers.indexOf(word);
    objects.get(name).add(word === 'both' ? word : count);
    return `${count} ${noun}${plural}`;
  });
  if (!objects.size) return null;
  let targetProse = right.masked;
  for (const [noun, words] of objects) {
    const object = `(?:${reportObjects[noun]})`;
    const numeral = new RegExp(`(${chineseNumeral})(?=(?:种|台|本|张|行)?${object})|(${object}(?:总数|数量|数)[ \\t]*[为是:：]?[ \\t]*)(${chineseNumeral})`, 'gu');
    targetProse = targetProse.replace(numeral, (full, before, label, after, offset) => {
      if (before && nonCardinalNumeral(targetProse, offset, before)) return full;
      const value = smallChineseInteger(before ?? after);
      return value === null ? full : (label ?? '') + value;
    });
    // “没有报错” and “目标都就绪” can translate explicit source quantities.
    // Count only the matching noun, and never add a second count to “两个目标都”.
    if (words.has(0)) {
      const absent = new RegExp(`(?:没(?:有)?|未)(?:发现|出现|产生|遇到|检测到)?(?:任何)?${object}|无${object}`, 'gu');
      targetProse = targetProse.replace(absent, '0');
    }
    if (words.has('both')) {
      const universal = new RegExp(`(?<![\\d${chineseDigits}两十](?:[ \\t]*(?:${countUnits}))?[ \\t]*)${object}[ \\t]*(?:都|均)`, 'gu');
      targetProse = targetProse.replace(universal, '2');
    }
  }
  // For 一项/一个, look for the counted object (including a short modifier
  // or 检查中有一项). A different clause's 再跑一次 cannot supply a missing one.
  const named = [...objects.keys()].map(noun => reportObjects[noun]).join('|');
  const singular = [...objects].filter(([, values]) => values.has(1)).map(([noun]) => reportObjects[noun]).join('|');
  const modifier = '(?:[\\p{Script=Han}]{1,10}的|[\\p{Script=Han}]{1,2})';
  const qualifiedNoun = singular ? `|${modifier}(?:${singular})` : '';
  const following = new RegExp(`^\\s*(?:${named}|(?:已|未|没)?通过|失败${qualifiedNoun})`, 'u');
  const preceding = singular ? new RegExp(`(?:${singular})(?:中|里|之中)有\\s*$`, 'u') : null;
  // An article may account for a classifier attached to its own noun.
  const articles = [...left.masked.matchAll(/\ban?[ \t]+([a-z]+)\b/giu)]
    .map(m => m[1].toLowerCase()).filter(noun => objects.has(noun))
    .map(noun => new RegExp(`^\\s*(?:${reportObjects[noun]})`, 'u'));
  const oneContext = { following, preceding, articles };
  return { source: unmask(prose, left.literals), target: unmask(targetProse, right.literals), oneContext,
    wrongOutcome: translatedOutcomesChanged(prose, targetProse) };
}

// A pass/fail swap retains the same multiset. Compare only explicit paired
// observations; translations with an elided subject or predicate stay unclassified.
function translatedOutcomesChanged(left, right) {
  const sourcePattern = new RegExp(`\\b(\\d+)[ \\t]+(?:${Object.keys(reportObjects).join('|')})s?[ \\t]+(passed|failed)\\b`, 'giu');
  const targetPattern = new RegExp(`(\\d+|${chineseNumeral})[ \\t]*(?:${countUnits})(?:检查|校验|测试|用例|项目|条目)?(?:已|全部|均|都)?(未通过|没通过|通过|失败)`, 'gu');
  const source = [...left.matchAll(sourcePattern)], target = [...right.matchAll(targetPattern)];
  if (source.length < 2 || source.length !== target.length || new Set(source.map(m => m[2].toLowerCase())).size < 2) return false;
  const outcomes = source.map(([, number, result]) => `${number}:${result.toLowerCase()}`).sort();
  const actual = target.map(([, raw, result]) => `${smallChineseInteger(raw) ?? raw}:${result === '通过' ? 'passed' : 'failed'}`).sort();
  return outcomes.some((value, i) => value !== actual[i]);
}
function englishArticleCount(prose) {
  let count = (prose.match(/\ban?\b/g) ?? []).length;
  for (const sentence of prose.split(/(?<=[.!?])\s+|\n/u)) {
    const opening = /^\s*(?:[-*+]\s+)?["“‘(]?(An?)\s+(?=[\p{L}\d])/u.exec(sentence);
    if (!opening) continue;
    // In comparisons such as “A failed, B passed”, A names a case.
    if (opening[1] === 'A' && /(?:[,;]\s*|\b(?:and|but|while|whereas)\s+)[B-Z]\b/u.test(sentence)) continue;
    count++;
  }
  return count;
}
function normalizeChineseCounts(prose, anchoredUnits, { indefiniteOnes = 0, oneContext } = {}) {
  const articles = oneContext?.articles.slice();
  return prose.replace(new RegExp(`(${chineseNumeral})[ \\t]*(${countUnits})`, 'gu'),
    (full, raw, unit, offset) => {
      if (nonCardinalNumeral(prose, offset, raw) || raw === '一' && (unit === '步' && prose[offset - 1] === '进'
        || unit === '次' && prose[offset + full.length] === '性')) return full;
      // A source article can explain an unqualified classifier, never an
      // explicit limit or additional counted result. Spend each article once.
      const prefix = prose.slice(0, offset);
      const quantified = /(?:只有|仅有?|恰好|正好|至少|至多|新增|增加了?|多了?|少了?|剩下?|还有|另有)\s*$/u.test(prefix);
      if (oneContext && raw === '一') {
        const tail = prose.slice(offset + full.length);
        if (!quantified && !oneContext.following.test(tail) && !oneContext.preceding?.test(prefix)) return full;
        if (!quantified && indefiniteOnes > 0) {
          const index = articles.findIndex(noun => noun.test(tail));
          if (index !== -1) { articles.splice(index, 1); indefiniteOnes--; return full; }
        }
      } else if (!anchoredUnits.has(unit)) return full;
      if (!oneContext && raw === '一' && indefiniteOnes > 0 && !quantified) {
        indefiniteOnes -= 1;
        return full;
      }
      const value = smallChineseInteger(raw);
      return value === null ? full : value + full.slice(raw.length);
    });
}
function equivalentQuantities(original, candidate, translated) {
  const left = formalQuantityParts(translated?.source ?? original), right = formalQuantityParts(translated?.target ?? candidate);
  if (JSON.stringify(left.ordinals) !== JSON.stringify(right.ordinals)) return false;
  // Normalize both sides in the same Arabic-anchored units: a source may mix
  // 2个 and 两个 while the candidate uses 两个 twice for those same references.
  const anchoredUnits = new Set([...arabicCountUnits(left.prose), ...arabicCountUnits(right.prose)]);
  // Counts of three or more also anchor their unit on their own. Leave common
  // indefinite phrases such as 一份报告 alone when neither side quantifies them.
  for (const prose of [left.prose, right.prose]) {
    for (const match of prose.matchAll(new RegExp(`(${chineseNumeral})[ \\t]*(${countUnits})`, 'gu'))) {
      const value = smallChineseInteger(match[1]);
      if (value !== null && (translated && value !== '1' || Number(value) >= 3)) anchoredUnits.add(match[2]);
    }
  }
  // English indefinite articles ("a"/"an") naturally translate to Chinese "一个/一份/一项".
  // Once Arabic "1" counts are accounted for, each source article permits one
  // unqualified classifier. Other added counts retain the ordinary checks.
  const enToZh = translated || detectProseLanguage(original) === 'en' && detectProseLanguage(candidate) === 'zh';
  const normalizedLeft = normalizeChineseCounts(left.prose, anchoredUnits);
  const oneContext = translated?.oneContext;
  let normalizedRight = normalizeChineseCounts(right.prose, anchoredUnits, { oneContext });
  if (enToZh) {
    const ones = text => quantities(text).filter(q => q === '1').length;
    const extra = Math.min(ones(normalizedRight) - ones(normalizedLeft), englishArticleCount(left.prose));
    if (extra > 0) normalizedRight = normalizeChineseCounts(right.prose, anchoredUnits, { indefiniteOnes: extra, oneContext });
  }
  // Counts remain a multiset. A value-set would miss 2 passed / 1 failed /
  // 1 notice changing to 2 passed / 2 failed / 1 notice. Only explicit ordinal
  // repetition is ignored, so restating 第1步 need not add a new quantity.
  // Include every explicit Chinese count in an anchored unit, not just values
  // that happen to match: 2项 -> 两项加三项 must still fail.
  return JSON.stringify(quantities(normalizedLeft)) === JSON.stringify(quantities(normalizedRight));
}
function permissions(text) {
  const found = new Map();
  for (const match of text.matchAll(/(?:才(可以|可|能够|能|应当|应该|应|需要|需|会)|(?:[,，][ \t]*|(?:之后|以后|后)(?:[,，][ \t]*)?)(?:就|也)?(会))([^。！？\n；;，,]+)/gu)) {
    if (match[2] && /^[话议]/u.test(match[3])) continue;
    const key = /^[\p{L}]{2}/u.exec(match[3].trim())?.[0];
    if (!key) continue;
    const modal = match[1] ?? match[2];
    const kind = /^(?:可|能)/u.test(modal) ? 'permitted' : modal === '会' ? 'expected' : 'required';
    const values = found.get(key) ?? []; values.push(kind); found.set(key, values);
  }
  return found;
}

function widenedScope(original, candidate) {
  const verbs = '覆盖|支持|适用于?|包含';
  const restriction = new RegExp(`(?<!不)(?:仅(?:限)?|只)(?:能|会)?(${verbs})([^，,。！？；;\n]{2,32})`, 'gu');
  const expansion = new RegExp(`(?:同时|也|均|都)(?:能|会)?(${verbs})([^，,。！？；;\n]{2,64})`, 'gu');
  const expanded = [...candidate.matchAll(expansion)];
  if (!expanded.length) return false;
  const retained = [...candidate.matchAll(restriction)];
  return [...original.matchAll(restriction)].some(([, verb, raw]) => {
    const scope = raw.trim();
    return !retained.some(([, nextVerb, nextScope]) => nextVerb === verb && nextScope.trim() === scope)
      && expanded.some(([, nextVerb, nextScope]) => nextVerb === verb && nextScope.trim().startsWith(scope)
        && /^(?:和|与|以及|及|、)/u.test(nextScope.trim().slice(scope.length).trimStart()));
  });
}

// Compare repeated parallel measurements only when both passages explicitly
// name the same subjects, action and unit. Other paraphrases remain reviewable.
function attributedCounts(text) {
  const counts = new Map();
  const pattern = /^\s*(?:[-*+]\s+)?(?:其中\s*|而\s*)?`?([\p{L}][\p{L}\d._-]{0,31}?(?:[ \t]+[\d][\w.-]{0,12})?)`?\s*(?:这边|那边|平台|环境|侧|上|(?<!前|后)端)?\s*(?:已经|已|一共|总共|共)?\s*(完成|通过|失败|修复|跳过|处理|更新|新增|删除)\s*了?\s*(\d+|[零〇一二两三四五六七八九十]+)\s*(个文件|项|次|个|处|条|组|份|行)/u;
  for (const clause of text.split(/[、，,。；;\n]/u)) {
    const match = pattern.exec(clause);
    if (!match) continue;
    const [, rawSubject, action, rawNumber, unit] = match;
    const subject=rawSubject.replace(/[ \t]+/gu,' ');
    const number=/^\d+$/u.test(rawNumber)?rawNumber:smallChineseInteger(rawNumber);
    if(number===null)continue;
    const key = `${action}:${unit}`;
    if (!counts.has(key)) counts.set(key, new Map());
    const group = counts.get(key);
    group.set(subject, group.has(subject) ? null : number);
  }
  return counts;
}

function countAssignmentsChanged(original, candidate) {
  const target = attributedCounts(candidate);
  for (const [key, subjects] of attributedCounts(original)) {
    const other = target.get(key);
    if (!other || subjects.size < 2 || subjects.size !== other.size) continue;
    if ([...subjects].every(([id, value]) => value !== null && other.get(id) != null)
      && [...subjects].some(([id, value]) => value !== other.get(id))) return true;
  }
  return false;
}

export function checkReportFidelity({ original, candidate, maskedOriginal = original, maskedCandidate = candidate, relay = false, workerLabel,
  allowEquivalentQuantities = false, voice = false, subagentLabel, sourceIsSubagent = false, mainWorkerLabel } = {}) {
  const reasons = [];
  const translated = allowEquivalentQuantities && englishCountPhrase.test(original)
    ? translatedCountProse(original, candidate) : null;
  const quantityMatch = allowEquivalentQuantities ? equivalentQuantities(original, candidate, translated)
    : JSON.stringify(quantities(original)) === JSON.stringify(quantities(candidate));
  if (!quantityMatch) reasons.push('quantity-change');
  if (translated?.wrongOutcome || countAssignmentsChanged(original, candidate)) reasons.push('quantity-attribution');
  original = maskedOriginal.replace(/\[\[\d+\]\]/gu, ' ');
  candidate = maskedCandidate.replace(/\[\[\d+\]\]/gu, ' ');
  if (widenedScope(original, candidate)) reasons.push('scope-change');
  if (localWorkPolarityChanged(original, candidate)) reasons.push('status-change');
  const hasSubagentLabel = typeof subagentLabel === 'string' && subagentLabel.length > 0;
  // Mixed main/helper prose cannot be aligned by a nickname occurrence alone.
  // Reject the unambiguous no-helper case; otherwise leave that relationship
  // to source-aware reading rather than treating this check as authorization.
  const unexpectedSubagent = hasSubagentLabel && candidate.includes(subagentLabel) && !sourceIsSubagent
    && !original.includes(subagentLabel) && !original.includes('子代理');
  if (unexpectedSubagent) reasons.push('worker-change');
  for (const name of ['工作助手', '原助手']) {
    if (!original.includes(name) || candidate.includes(name)) continue;
    const relayMapping = relay && typeof workerLabel === 'string' && workerLabel && candidate.includes(workerLabel);
    const voiceMapping = voice && !relay && !unexpectedSubagent;
    if (!relayMapping && !voiceMapping && !reasons.includes('worker-change')) reasons.push('worker-change');
  }
  // A real helper report can use elision. Only reject the explicit, newly
  // introduced main-worker label replacing its configured relay worker; do
  // not require names everywhere or misclassify an existing source quotation.
  if (sourceIsSubagent && relay && typeof workerLabel === 'string' && workerLabel
    && typeof mainWorkerLabel === 'string' && mainWorkerLabel && mainWorkerLabel !== workerLabel
    && !original.includes(mainWorkerLabel) && candidate.includes(mainWorkerLabel) && !candidate.includes(workerLabel)
    && !reasons.includes('worker-change')) reasons.push('worker-change');
  const left = permissions(original), right = permissions(candidate);
  const sourceKinds = [...left.values()].flat(), targetKinds = [...right.values()].flat();
  // With exactly one such clause and no existing forecast, the comparison does
  // not depend on the model retaining a particular verb (e.g. 关闭 -> 去关掉).
  if (sourceKinds.length === 1 && sourceKinds[0] !== 'expected'
    && (targetKinds.length === 1 && targetKinds[0] === 'expected'
      || /(?:确认|批准|审批|授权)(?:可以|可|能)?(?:在)?(?:事后|随后|稍后)(?:再|补)/u.test(candidate)
        && !/(?:确认|批准|审批|授权)(?:可以|可|能)?(?:在)?(?:事后|随后|稍后)(?:再|补)/u.test(original))) reasons.push('permission-change');
  for (const [predicate, values] of left) {
    const other = right.get(predicate);
    if (values.length === 1 && other?.length === 1 && values[0] !== 'expected' && other[0] === 'expected') {
      if (!reasons.includes('permission-change')) reasons.push('permission-change'); break;
    }
  }
  return { ok: reasons.length === 0, reasons };
}
