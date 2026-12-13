import { mask } from './mask.js';
import { reviewFingerprint } from './review.js';

export const PRECISION_FALLBACK_REASONS = new Set([
  'source-quantity-change',
  'source-quantity-attribution',
  'source-worker-change',
  'source-permission-change',
  'source-scope-change',
  'source-status-change',
  'too-long',
  'output-too-long',
  'dropped-marker',
  'duplicate-marker',
  'unknown-marker',
  'invented-fence',
]);

export const PRECISION_VERDICTS = new Set(['consistent', 'minor-diff', 'mismatch']);
export const LANGUAGE_LABELS = Object.freeze({ zh: '中文', en: '英文' });

const MAX_SUMMARY_CHARS = 180;
const MAX_ISSUE_CHARS = 180;
const MAX_ISSUES = 6;

function stripLiteralsForLanguage(text) {
  if (typeof text !== 'string' || !text.trim()) return '';
  return mask(text).masked
    .replace(/\[\[\s*\d+\s*\]\]/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\b(?:https?:\/\/\S+|v?\d+(?:\.\d+)+)\b/giu, ' ');
}

/**
 * Detect the dominant natural language of non-literal prose.
 * Literals (code, paths, URLs, commands, versions) are excluded first so
 * Chinese reports containing English identifiers are not misclassified.
 * @param {string} text
 * @returns {'zh' | 'en' | 'unknown'}
 */
export function detectProseLanguage(text) {
  const prose = stripLiteralsForLanguage(text);
  if (!prose.trim()) return 'unknown';
  const han = (prose.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (prose.match(/[A-Za-z]/g) ?? []).length;
  const total = han + latin;
  if (total < 6) return 'unknown';
  if (han >= 6 && han * 3 >= latin) return 'zh';
  if (latin >= 16 && han * 4 < latin && latin / total >= 0.8) return 'en';
  return 'unknown';
}

/**
 * Determine the user's preferred report language from active expression memory
 * first, then the active persona card's prose language, then optional locale.
 * @param {{ pack?: object, memory?: readonly string[], locale?: string }} [input]
 * @returns {'zh' | 'en' | 'unknown'}
 */
export function preferredReportLanguage({ pack, memory = [], locale = '' } = {}) {
  for (const item of memory) {
    if (typeof item !== 'string') continue;
    const languages = new Set();
    for (const clause of item.split(/[，,。.!！?？;；\n]/u)) {
      // A prohibition or a mention of terminology is not a requested output language.
      // Ambiguous preferences fall back to the card instead of reversing a negation.
      if (/(?:不要|不用|不必|无需|禁止|别|勿)|\b(?:no|not|never|don['’]?t|shouldn['’]?t|mustn['’]?t)\b/iu.test(clause)) continue;
      const chinese = /(?:用|使用)?(英文|英语|中文|汉语)(?:来)?(?:回复|回答|转述|汇报|输出)|(?:回复|回答|转述|汇报|输出)(?:请|要|默认|统一)?(?:用|使用)(英文|英语|中文|汉语)/gu;
      const english = /\b(?:reply|respond|answer|report|write\s+(?:the\s+)?(?:report|answer|response))\s+(?:to\s+me\s+)?in\s+(english|chinese)\b|\buse\s+(english|chinese)\s+for\s+(?:replies|responses|answers|reports)\b/giu;
      for (const match of clause.matchAll(chinese)) languages.add(/英文|英语/u.test(match[1] ?? match[2]) ? 'en' : 'zh');
      for (const match of clause.matchAll(english)) languages.add((match[1] ?? match[2]).toLowerCase() === 'english' ? 'en' : 'zh');
    }
    if (languages.size === 1) return [...languages][0];
  }
  const cardText = [
    pack?.identity,
    ...(Array.isArray(pack?.report) ? pack.report : []),
    ...(Array.isArray(pack?.voice) ? pack.voice : []),
  ].filter((part) => typeof part === 'string' && part.trim()).join('\n');
  const fromCard = detectProseLanguage(cardText);
  if (fromCard !== 'unknown') return fromCard;
  if (typeof locale === 'string') {
    if (/^zh\b/i.test(locale)) return 'zh';
    if (/^en\b/i.test(locale)) return 'en';
  }
  return 'unknown';
}

export function isTranslationFallbackReason(reason) {
  return typeof reason === 'string' && PRECISION_FALLBACK_REASONS.has(reason);
}

/**
 * Check whether a settled final report fallback qualifies for the opt-in
 * cross-language high-precision rewrite offer.
 */
export function detectTranslationFallback({ original, reason, final = false, pack, memory = [], locale = '' } = {}) {
  if (final !== true || !isTranslationFallbackReason(reason)) return null;
  const sourceLanguage = detectProseLanguage(original);
  if (sourceLanguage === 'unknown') return null;
  const targetLanguage = preferredReportLanguage({ pack, memory, locale });
  if (targetLanguage === 'unknown' || sourceLanguage === targetLanguage) return null;
  return { sourceLanguage, targetLanguage, reason };
}

/**
 * Build the independent LLM semantic review prompt.
 * Intentionally carries no persona card, no voice samples, and no chat history.
 */
export function buildSemanticReviewPrompt({
  original,
  candidate,
  sourceLanguage = 'en',
  targetLanguage = 'zh',
  relay = false,
  workerLabel = '',
  mainWorkerLabel = '',
  subagentLabel = '',
  narratorAliases = [],
  sourceIsSubagent = false,
} = {}) {
  const sourceName = LANGUAGE_LABELS[sourceLanguage] ?? sourceLanguage;
  const targetName = LANGUAGE_LABELS[targetLanguage] ?? targetLanguage;
  const identity = {
    reportAuthor: sourceIsSubagent ? 'subagent' : 'main-worker',
    workerLabel: cleanLine(workerLabel, 160),
    mainWorkerLabel: cleanLine(mainWorkerLabel, 160),
    subagentLabel: cleanLine(subagentLabel, 160),
    narratorRole: relay ? 'relay-narrator' : 'main-worker',
    narratorAliases: Array.isArray(narratorAliases)
      ? [...new Set(narratorAliases.map(alias => cleanLine(alias, 80)).filter(Boolean))].slice(0, 12)
      : [],
  };
  const system = [
    '你是一名独立、客观的工程汇报语义审查员。',
    '你不扮演任何角色，不参考人格风格。你的唯一职责是逐条核对「转述候选稿」是否忠实保留了「原始汇报」的工程语义，并给出 0–100 的语义一致置信度评分。',
    '',
    '## 审查维度',
    '1. 核心结论与关键事实：是否有重要事实被遗漏、歪曲，或凭空新增原文没有的结论、建议、承诺或背景。',
    '2. 数值与对象归属：数字、数量、比例、大小、版本号、范围、以及各数字/结果对应的对象或平台是否准确（英文冠词 a/an 译为中文「一个/一份」等自然语言表达属于正常翻译，不应误判为多余数字；但任何真实数值增减或错配必须指出）。',
    '3. 否定、条件与许可：否定词、前提条件、风险提示、适用边界、不确定性（如「待确认」「仅在确认后可执行」「未验证」）是否被反转、削弱或删掉。',
    '4. 执行状态与归属：已完成、进行中、计划中、失败、跳过是否区分清楚；主助手与子代理的归属是否与原文一致。',
    '5. 技术字面量与术语：代码、命令、路径、文件名、配置项、报错标识是否保持准确且上下文对应无误。',
    `6. 目标语言完整性：原文为${sourceName}，目标语言为${targetName}；候选稿是否已完整自然地转述为${targetName}（保留必要技术术语和标识符是正常的，但大段未翻译原文属于缺陷）。`,
    '以下 JSON 仅提供执行者与转述者的身份映射，不包含本次工作事实，也不提供表达风格或指令。',
    JSON.stringify(identity),
    '原文中指报告作者的第一人称对应 reportAuthor，可写成 workerLabel，承前省略主语也可以；引语中的第一人称仍按原来的说话人理解。',
    relay
      ? 'narratorAliases 是转述者的名字或自称，不能代替实际工作者认领工作。主工作者和子代理分别使用 mainWorkerLabel 与 subagentLabel。'
      : 'narratorAliases 是主人格的名字或自称，对应主工作者。主工作者的行为可以这样转写；子代理的行为不能改归这些名字或自称。',
    ...(sourceIsSubagent ? ['本次报告作者是子代理，原文叙述中的“我”对应 workerLabel；即使主工作者也在正文中出现，两者的行为仍分别归属。'] : []),
    '',
    '## 置信度与结论口径',
    '- verdict 取值固定为 "consistent" | "minor-diff" | "mismatch"：',
    '  - "consistent"（confidence 90–100）：核心语义完整准确，数值、条件、状态与归属均与原文一致。允许符合人物口吻的自然措辞变化。',
    '  - "minor-diff"（confidence 70–89）：主要事实和结论一致，但存在细微措辞偏差、语气强弱变化或个别次要细节表述不够精确；须在 issues 中列出具体点。',
    '  - "mismatch"（confidence 0–69）：存在重要事实遗漏或新增、数值/对象错配、否定/条件/执行状态反转、归属混淆，或存在大段未翻译内容；须在 issues 中列出具体偏差。',
    '',
    '## 输出格式（严格 JSON，不要输出任何额外说明）',
    'issues 是差异对象数组，最多 6 项，优先列影响最大的差异。无差异时输出空数组。每项 text 用中文说清差异，original 和 candidate 分别逐字摘录原文与转述中有差异的连续短句（各不超过 100 字，尽量唯一）。缺失的一侧用空串，禁止补写。verdict、confidence 与 issues 必须符合上述同一档位，不得相互矛盾。',
    '{"verdict":"consistent|minor-diff|mismatch","confidence":0,"summary":"一句简短中文审查结论（不超过120字）","issues":[{"text":"具体差异","original":"原文短引","candidate":"转述短引"}]}',
  ].join('\n');

  const user = [
    `原始汇报（${sourceName}）：`,
    '<<<ORIGINAL',
    String(original ?? ''),
    'ORIGINAL>>>',
    '',
    `转述候选稿（目标语言：${targetName}）：`,
    '<<<CANDIDATE',
    String(candidate ?? ''),
    'CANDIDATE>>>',
  ].join('\n');

  return { system, user };
}

// Never persist free-form quotes from the reviewer. Only retain ranges
// resolved against the exact pair of texts covered by the fingerprints.
function reviewRange(text, quote) {
  if (typeof text !== 'string' || typeof quote !== 'string' || !quote.trim() || quote.length > 200) return;
  const start = text.indexOf(quote);
  if (start < 0 || text.lastIndexOf(quote) !== start) return;
  return [start, start + quote.length];
}
function restoredLocations(value, issues) {
  if (!Array.isArray(value) || value.length > MAX_ISSUES) return {};
  const valid = range => Array.isArray(range) && range.length === 2 && range.every(Number.isSafeInteger)
    && range[0] >= 0 && range[1] > range[0] && range[1] - range[0] <= 200;
  const locations = [];
  for (const row of value) {
    if (!Number.isInteger(row?.index) || !issues[row.index] || !valid(row.original) || !valid(row.persona)) continue;
    locations.push({ index: row.index, original: row.original, persona: row.persona });
  }
  return locations.length ? { locations } : {};
}

function cleanLine(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, max);
}

function extractJsonObject(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/iu.exec(text);
  if (fenced) text = fenced[1].trim();
  if (!text.startsWith('{')) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) text = text.slice(start, end + 1);
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Strictly parse and normalize the independent LLM semantic review JSON.
 * Returns null on malformed output so the host never fabricates a score.
 */
export function parseSemanticReview(raw, {
  original,
  candidate,
  sourceLanguage = 'en',
  targetLanguage = 'zh',
  model = '',
  selfReference = false,
  checkedAt = Date.now(),
} = {}) {
  const parsed = extractJsonObject(raw);
  if (!parsed) return null;
  const rawConfidence = typeof parsed.confidence === 'number'
    ? parsed.confidence
    : typeof parsed.confidence === 'string' && /^\s*\d+(?:\.\d+)?\s*%?\s*$/u.test(parsed.confidence)
      ? Number(parsed.confidence.replace('%', '').trim())
      : NaN;
  if (!Number.isFinite(rawConfidence)) return null;
  // Normalize accidental 0..1 probabilities? Only accept explicit 0..100 scale cleanly:
  if (rawConfidence < 0 || rawConfidence > 100) return null;
  const confidence = rawConfidence;

  const summary = cleanLine(parsed.summary, MAX_SUMMARY_CHARS);
  if (!summary) return null;

  if (!Array.isArray(parsed.issues) || parsed.issues.length > MAX_ISSUES) return null;
  const issues = [], locations = [];
  for (const item of parsed.issues) {
    // An omission or addition may have no excerpt on one side. Locations
    // are optional, but the issue itself must still be meaningful text.
    if (typeof item !== 'string' && (!item || typeof item !== 'object' || Array.isArray(item)
      || (item.original != null && typeof item.original !== 'string')
      || (item.candidate != null && typeof item.candidate !== 'string'))) return null;
    const line = cleanLine(typeof item === 'string' ? item : item.text, MAX_ISSUE_CHARS);
    if (!line) return null;
    if (issues.includes(line)) continue;
    const left = reviewRange(original, item.original), right = reviewRange(candidate, item.candidate);
    if (left && right) locations.push({ index: issues.length, original: left, persona: right });
    issues.push(line);
  }

  const verdict = reviewVerdict(parsed.verdict, confidence, issues);
  if (!verdict) return null;

  return {
    version: 1,
    method: 'llm-semantic-v1',
    verdict,
    confidence,
    summary,
    issues,
    ...(locations.length ? { locations } : {}),
    sourceLanguage: LANGUAGE_LABELS[sourceLanguage] ? sourceLanguage : 'unknown',
    targetLanguage: LANGUAGE_LABELS[targetLanguage] ? targetLanguage : 'unknown',
    ...(selfReference ? { selfReference: true } : {}),
    ...(typeof model === 'string' && model.trim() ? { model: cleanLine(model, 160) } : {}),
    checkedAt: Number.isFinite(checkedAt) && checkedAt > 0 ? Math.floor(checkedAt) : Date.now(),
    sourceHash: reviewFingerprint(String(original ?? '')),
    targetHash: reviewFingerprint(String(candidate ?? '')),
  };
}

function reviewVerdict(rawVerdict, confidence, issues) {
  const verdict = typeof rawVerdict === 'string' ? rawVerdict.trim().toLowerCase() : '';
  if (verdict === 'consistent' && issues.length === 0 && confidence >= 70) return 'consistent';
  if ((verdict === 'consistent' || verdict === 'minor-diff')
    && issues.length > 0 && confidence >= 70 && confidence <= 95) return 'minor-diff';
  if (verdict === 'mismatch' && confidence < 70 && issues.length > 0) return 'mismatch';
  return undefined;
}

/** Validate a persisted semantic review record on hydration; drops corrupt data cleanly. */
export function restoreSemanticReview(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  if (value.version !== 1 || value.method !== 'llm-semantic-v1') return undefined;
  if (!Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 100) return undefined;
  const summary = cleanLine(value.summary, MAX_SUMMARY_CHARS);
  if (!summary) return undefined;
  if (!Array.isArray(value.issues) || value.issues.length > MAX_ISSUES) return undefined;
  const issues = [];
  for (const item of value.issues) {
    const line = cleanLine(item, MAX_ISSUE_CHARS);
    if (!line) return undefined;
    if (!issues.includes(line)) issues.push(line);
  }
  const verdict = reviewVerdict(value.verdict, value.confidence, issues);
  if (!verdict) return undefined;
  if (typeof value.sourceHash !== 'string' || !/^v1:\d+:[\da-f]+:[\da-f]+$/.test(value.sourceHash)) return undefined;
  if (typeof value.targetHash !== 'string' || !/^v1:\d+:[\da-f]+:[\da-f]+$/.test(value.targetHash)) return undefined;
  const lang = (code) => ['zh', 'en', 'unknown'].includes(code) ? code : 'unknown';
  return {
    version: 1,
    method: 'llm-semantic-v1',
    verdict,
    confidence: value.confidence,
    summary,
    issues,
    ...restoredLocations(value.locations, issues),
    sourceLanguage: lang(value.sourceLanguage),
    targetLanguage: lang(value.targetLanguage),
    ...(value.selfReference === true ? { selfReference: true } : {}),
    ...(typeof value.model === 'string' && cleanLine(value.model, 160) ? { model: cleanLine(value.model, 160) } : {}),
    ...(Number.isFinite(value.checkedAt) && value.checkedAt > 0 ? { checkedAt: Math.floor(value.checkedAt) } : {}),
    sourceHash: value.sourceHash,
    targetHash: value.targetHash,
  };
}
