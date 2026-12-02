import { randomUUID, createHash } from 'node:crypto';
import { emptyProfile, observeFeedback, stripTechnicalSpans } from './memory.js';
import { DAILY_CHAT_KINDS, chatAudienceAllows, chatBookmarks, chatMemorySourceLabel, isMemoryRoom, matchesChatEvidence, memoryChannel, personalChatMemory, sameDailyAudience } from './chat-memory.js';
import { recallIndex, recallQuery, memoryRelevance, memoryTerms, overlap } from './memory-recall.js';
import { MEMORY_LIMITS, memoryReferenceLimit } from './memory-limits.js';

export { MEMORY_LIMITS };
const GENERAL_KINDS = ['preference', 'agreement', 'context', 'episode'];
const KINDS = [...GENERAL_KINDS, ...DAILY_CHAT_KINDS];
const SCOPES = ['shared', 'persona', 'session'];
const STATUSES = ['active', 'candidate', 'superseded', 'rejected', 'retracted'];
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 20);
const plain = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const copy = (value) => structuredClone(value);
const validMemoryDate = value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999;
const fail = (message) => { throw new Error(message); };

export function emptyMemory() {
  return { version: 1, revision: 0, epoch: 0, entries: [], sources: [], queue: [], cursors: {},
    handoffs: [], operations: [], chatSourceReceipts: {}, migrated: false };
}

function scopeOf(input) {
  if (!SCOPES.includes(input.scope)) fail('invalid-memory-scope');
  const scope = { scope: input.scope, personaId: null, sessionId: null };
  if (input.scope === 'persona') {
    if (!plain(input.personaId, 160)) fail('persona-required');
    scope.personaId = input.personaId;
  }
  if (input.scope === 'session') {
    if (!plain(input.sessionId, 160)) fail('session-required');
    scope.sessionId = input.sessionId;
    if (input.personaId !== null && input.personaId !== undefined) {
      if (!plain(input.personaId, 160)) fail('invalid-persona');
      scope.personaId = input.personaId;
    }
  }
  return scope;
}

function sameScope(a, b) {
  return a.scope === b.scope && a.personaId === b.personaId && a.sessionId === b.sessionId;
}

function evidenceUnion(refs, chat, requireAll = false, content) {
  const rank = ref => {
    if (chat && ref.source === 'message' && isMemoryRoom(ref.sessionId)) {
      if (ref.complete && ref.quote.trim() === content) return 4;
      return ref.complete ? 3 : 2;
    }
    return Number(ref.complete);
  };
  const unique = refs.sort((a,b) => rank(b) - rank(a)).filter((ref,i,all) =>
    all.findIndex(r => r.eventId === ref.eventId && r.quote === ref.quote && r.sessionId === ref.sessionId
      && (r.generation === ref.generation || (r.generation == null || ref.generation == null) && r.at != null && r.at === ref.at)) === i);
  if (requireAll && unique.length > 4) fail('chat-memory-evidence-limit');
  return unique.slice(0,4);
}

export function preferenceKey(text) {
  if (/中文|英文|英语|汉语/.test(text)) return 'language';
  if (/称呼|叫我|别叫我/.test(text)) return 'address';
  if (/啰嗦|冗长|简短|简洁|精简|篇幅|详细|具体|展开|回答太长|回复太长|汇报太长/.test(text)) return 'verbosity';
  if (/催|休息|熬夜|提醒/.test(text)) return 'reminders';
  if (/语气|口吻|正式|随意|严肃|轻松|自然|克制/.test(text)) return 'tone';
  return 'custom:' + hash(text);
}

// Scope expands access. Recognize a complete affirmative instruction, never
// infer permission from the word "全局" somewhere in a quote or another clause.
const audience = '(?:所有|全部|每个|每位)(?:的)?(?:人格|角色)';
const manner = '(?:先说结论|简洁一点|简短一点|详细一点|语气(?:要)?(?:轻松|正式|自然)|(?:用|使用)(?:中文|英文|英语)(?:回复|回答)?|(?:叫我|称呼我(?:为)?)[\\p{Script=Han}A-Za-z0-9·_-]{1,16})';
const preamble = '(?:(?:以后|今后|默认|始终|我希望|希望|请|让)\\s*)*';
const directGrant = new RegExp('^' + preamble + audience + '(?:以后|今后|都|统一|默认|可以)*' + manner + '$', 'u');
const sharedSuffix = new RegExp('^' + preamble + manner + '[，,；;。]\\s*(?:请)?(?:设为全局(?:偏好)?|(?:把)?(?:这个称呼|这条偏好|此偏好)?(?:设为|用于)全局|(?:把)?(?:这个称呼|这条偏好|此偏好)?共享给' + audience + '|对' + audience + '生效)$', 'u');
function authorizesSharing(quote) {
  const sentence = quote.trim().replace(/[。！!]$/, '');
  if (/只限|仅限|只有|仅你|只准|不要|不许|不能|别让|才怪|保密|私下|除外|[吗么呢]$/.test(sentence)) return false;
  return directGrant.test(sentence) || sharedSuffix.test(sentence);
}

function explicitPreferences(text, personaId, sessionId, shared) {
  // Splitting lines would detach an example from the heading that identifies
  // its speaker. Questions and quoted instructions can go through review.
  if (/[?？][”」』"]?$/.test(text) || /(?:^|\n)\s*(?:剧本台词|示例|例如|比如|引用|原文)\s*[:：]/u.test(text)) return [];
  const legacy = observeFeedback(emptyProfile(), text, personaId).stated[personaId] ?? [];
  const extra = text.split(/[。！？!?\n]+/).map((s) => s.trim()).filter((s) => s.length <= 160 &&
    /(?:请|以后|始终|记住|默认|这次|本次|这轮|今天).*(?:用中文|用英文|用英语|叫我|称呼|别催|不要催|别.*提醒.*休息)/.test(s));
  // A direct shared instruction such as “所有人格都用中文” needs no “请/以后”.
  return [...new Set(shared ? [text.replace(/[。！!]$/, '')] : [...legacy, ...extra])]
    .filter((content) => !/例如|比如|示例|引用|他说|她说|假如|如果|原文|人设/.test(content)).map((content) => {
    const temporary = /这次|本次|这轮|今天|暂时/.test(content) && !/以后|始终|长期/.test(content);
    return { kind: 'preference', content, key: preferenceKey(content),
      scope: temporary ? 'session' : shared ? 'shared' : 'persona',
      personaId: temporary || !shared ? personaId : null, sessionId: temporary ? sessionId : null };
  });
}

/** One owner per plugin storage domain. Persona scope never grants another persona access. */
export function createStructuredMemory({ now = Date.now, changed = () => {}, verifyChatRevision } = {}) {
  let state = emptyMemory();
  const indexes = new WeakMap();
  const bump = (invalidate = false) => {
    state.revision += 1;
    if (invalidate) state.epoch += 1;
    changed();
  };
  const expired = entry => entry.expiresAt !== null && entry.expiresAt <= now();
  const live = entry => entry.status === 'active' && !expired(entry);
  const sourceReceipt = (generation, eventId) => hash(JSON.stringify([generation ?? null, eventId]));
  function rememberSourceReceipts(evidence) {
    for (const ref of evidence) {
      if (ref.source !== 'message' || !isMemoryRoom(ref.sessionId)) continue;
      const key = hash(ref.sessionId), receipt = sourceReceipt(ref.generation, ref.eventId);
      const receipts = state.chatSourceReceipts[key] ??= [];
      if (!receipts.includes(receipt)) receipts.push(receipt);
    }
  }
  function chatSourceUsed(roomId, generation, eventId) {
    const receipts = state.chatSourceReceipts[hash(roomId)];
    return !!receipts && (receipts.includes(sourceReceipt(generation, eventId)) || receipts.includes(sourceReceipt(null, eventId)));
  }
  function cleanupPriority(e) {
    if (e.pinned) return 0;
    if ((e.status === 'active' || e.status === 'candidate') && expired(e)) return 1;
    if (now() - e.updatedAt < 30 * 86400000) return 0;
    if (e.status === 'superseded') return 2;
    return ['retracted','rejected'].includes(e.status) ? 3 : 0;
  }
  function similarGroups() {
    const groups=[], terms=new Map();
    for (const e of state.entries.filter(live)) {
      // Compare the whole wording for near duplicates; topic recall filters common words.
      terms.set(e, memoryTerms(e.content, {includeStopWords:true}));
      const group=groups.find(g => sameScope(g[0],e) && g[0].kind===e.kind && memoryChannel(g[0]) === memoryChannel(e)
        && g.every(other=>overlap(terms.get(other),terms.get(e))>.6));
      if (group) group.push(e); else groups.push([e]);
    }
    return groups.filter(g=>g.length>1).map(g=>g.map(e=>({id:e.id,version:e.version})));
  }
  function capacity() {
    return {used:state.entries.length,limit:MEMORY_LIMITS.entries,cleanable:state.entries.filter(cleanupPriority).length,
      similar:similarGroups()};
  }
  const compact = () => {
    if (state.entries.length < MEMORY_LIMITS.entries) return;
    const candidate=state.entries.filter(cleanupPriority).sort((a,b)=>cleanupPriority(a)-cleanupPriority(b)||a.updatedAt-b.updatedAt)[0];
    if (!candidate) throw Object.assign(Error('memory-capacity'),{capacity:capacity()});
    const index=state.entries.indexOf(candidate);
    state.entries.splice(index, 1);
  };
  function put(input, { origin = 'manual', status = 'active', evidence = [], requireAllEvidence = false } = {}) {
    if (!KINDS.includes(input.kind) || !plain(input.content, MEMORY_LIMITS.content)) fail('invalid-memory-entry');
    const scope = scopeOf(input);
    const daily = DAILY_CHAT_KINDS.includes(input.kind);
    if (origin === 'chat' && !matchesChatEvidence({...scope,kind:input.kind}, evidence)) fail('chat-memory-source');
    if (daily && (scope.scope === 'session' && !isMemoryRoom(scope.sessionId) || origin !== 'chat' && origin !== 'manual')) fail('invalid-memory-entry');
    if (input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.length>6 || !input.tags.every(t=>plain(t,32)))) fail('invalid-memory-tags');
    if(input.expiresAt!=null && (!Number.isSafeInteger(input.expiresAt) || input.expiresAt<=now()))fail('invalid-memory-expiry');
    if(input.occurredAt!=null && !validMemoryDate(input.occurredAt))fail('invalid-memory-date');
    if (['agreement', 'episode'].includes(input.kind) && scope.scope === 'shared') fail('private-memory-needs-scope');
    const content = input.content.trim();
    const key = plain(input.key, 100) ? input.key : input.kind === 'preference' ? preferenceKey(content) : 'custom:' + hash(content);
    const duplicate = state.entries.find((e) => sameScope(e, scope) && e.kind === input.kind && e.content === content
      && e.status === status && !expired(e) && memoryChannel(e) === memoryChannel({...scope, kind:input.kind, origin}));
    if (duplicate) {
      indexes.delete(duplicate);
      const combined = evidenceUnion([...duplicate.evidence, ...copy(evidence)], origin === 'chat', requireAllEvidence, content);
      const restrict = input.privateSource === true && duplicate.privateSource !== true;
      if (restrict) duplicate.privateSource = true;
      if(restrict || JSON.stringify(combined)!==JSON.stringify(duplicate.evidence)) {duplicate.evidence=combined;duplicate.version++;duplicate.updatedAt=now();}
      return copy(duplicate);
    }
    const entry = { id: randomUUID(), ownerId: 'owner', ...scope, kind: input.kind, key, content,
      status, origin, evidence: copy(evidence).slice(0, 4), tags: Array.isArray(input.tags)
        ? input.tags.filter((t) => plain(t, 32)).slice(0, 6) : [],
      pinned: false, version: 1, createdAt: now(), updatedAt: now(),
      expiresAt: input.expiresAt === undefined ? (scope.scope === 'session' && !isMemoryRoom(scope.sessionId) ? now() + 86400000 : null) : input.expiresAt };
    if (input.occurredAt != null) entry.occurredAt = input.occurredAt;
    if (origin === 'chat' && typeof input.privateSource === 'boolean') entry.privateSource = input.privateSource;
    if (daily && scope.scope === 'shared' && status === 'active') entry.sharingConfirmed = true;
    compact();
    if (status === 'active') supersede(entry);
    state.entries.push(entry);
    return copy(entry);
  }
  function supersede(entry) {
    for (const previous of state.entries) if (previous.id !== entry.id && live(previous)
      && previous.kind === entry.kind && previous.key === entry.key && sameScope(previous, entry)
      && memoryChannel(previous) === memoryChannel(entry)) {
      previous.status = 'superseded'; previous.updatedAt = now(); previous.version += 1;
      previous.supersededBy = entry.id;
    }
  }
  function restore(raw, { clear = false } = {}) {
    state = emptyMemory();
    if (raw?.version !== 1) return;
    state.revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
    state.epoch = Number.isSafeInteger(raw.epoch) && raw.epoch >= 0 ? raw.epoch : 0;
    for (const [key, receipts] of Object.entries(raw.chatSourceReceipts ?? {})) {
      if (/^[a-f0-9]{20}$/.test(key) && Array.isArray(receipts)) {
        state.chatSourceReceipts[key] = [...new Set(receipts.filter(id => typeof id === 'string' && /^[a-f0-9]{20}$/.test(id)))];
      }
    }
    for (const [id, seq] of Object.entries(raw.cursors ?? {}).slice(0, MEMORY_LIMITS.sessions)) {
      if (plain(id, 160) && Number.isSafeInteger(seq) && seq >= 0) {
        Object.defineProperty(state.cursors, id, { value: seq, enumerable: true, writable: true, configurable: true });
      }
    }
    if (clear) {
      for (const entry of Array.isArray(raw.entries) ? raw.entries : []) rememberSourceReceipts(validEvidence(entry?.evidence));
      state.migrated = true; bump(true); return;
    }
    state.migrated = raw.migrated === true;
    const narrowed = new Set();
    const oldOperations = (Array.isArray(raw.operations) ? raw.operations : []).slice(-MEMORY_LIMITS.operations);
    for (const rawEntry of (Array.isArray(raw.entries) ? raw.entries : []).slice(-MEMORY_LIMITS.entries)) {
      try {
        if (!plain(rawEntry.id, 160) || !STATUSES.includes(rawEntry.status) || !KINDS.includes(rawEntry.kind)
          || !plain(rawEntry.content, MEMORY_LIMITS.content) || !plain(rawEntry.key, 100)
          || !Number.isSafeInteger(rawEntry.version) || rawEntry.version < 1
          || (rawEntry.expiresAt !== null && !Number.isSafeInteger(rawEntry.expiresAt))) continue;
        const scope = scopeOf(rawEntry);
        if (['agreement', 'episode'].includes(rawEntry.kind) && scope.scope === 'shared') continue;
        if (state.entries.some((e) => e.id === rawEntry.id)) continue;
        const entry = { ...copy(rawEntry), ...scope, ownerId: 'owner', pinned: rawEntry.pinned === true,
          tags: (Array.isArray(rawEntry.tags) ? rawEntry.tags : []).filter((t) => plain(t, 32)).slice(0, 6),
          createdAt: Number.isFinite(rawEntry.createdAt) ? rawEntry.createdAt : 0,
          updatedAt: Number.isFinite(rawEntry.updatedAt) ? rawEntry.updatedAt : 0,
          evidence: validEvidence(rawEntry.evidence) };
        if (!validMemoryDate(entry.occurredAt)) delete entry.occurredAt;
        if (!validMemoryDate(entry.wordingAt)) {
          delete entry.wordingAt;
          if (entry.replaces) {
            const op = oldOperations.find(o => o?.kind === 'revise' && o.status === 'applied'
              && o.targetId === entry.replaces && o.resultId === entry.id && o.content === entry.content);
            if (validMemoryDate(op?.createdAt)) entry.wordingAt = op.createdAt;
          }
        }
        if (entry.evidence.some(ref => ref.source === 'message' && isMemoryRoom(ref.sessionId))) entry.origin = 'chat';
        const daily = DAILY_CHAT_KINDS.includes(entry.kind);
        if (daily && (!Array.isArray(rawEntry.evidence) || rawEntry.evidence.length !== entry.evidence.length
          || entry.scope === 'session' && !isMemoryRoom(entry.sessionId)
          || entry.origin !== 'chat' && (!['manual','correction'].includes(entry.origin)
            || !entry.evidence.length || entry.evidence.some(ref => ref.source !== 'settings' || !ref.complete)))) continue;
        if (!daily && memoryChannel(entry) !== 'general' && entry.scope === 'shared') continue;
        if (daily && entry.scope === 'shared' && entry.status === 'active' && entry.sharingConfirmed !== true) {
          entry.status = 'candidate'; entry.version++; narrowed.add(entry.id);
        }
        // Older automatic entries used a substring as authorization. Keep the
        // words for owner review, but stop using that grant even on first load.
        // Owner-set entries and model candidates already confirmed in settings
        // retain the scope the owner chose.
        if (entry.scope === 'shared' && (entry.origin === 'explicit' || entry.origin === 'model')
          && ['active', 'candidate'].includes(entry.status)
          && !(entry.status==='candidate' && entry.importedForReview===true)
          && !(entry.status === 'active' && (entry.sharingConfirmed === true || entry.origin === 'model'))) {
          // Builds before sharingConfirmed recorded the owner's explicit
          // acceptance in the operation ledger. Match the actual record and
          // its scope; another entry's review cannot grant access to this one.
          const approved = entry.status === 'active' && plain(entry.operationId, 160) && oldOperations.some(o =>
            o?.id === entry.operationId && o.kind === 'accept' && o.status === 'applied' && o.version >= 2
            && o.targetId === entry.id && Number.isSafeInteger(o.targetVersion) && o.targetVersion > 0
            && o.targetVersion < entry.version && o.target?.scope === 'shared'
            && o.target.kind === entry.kind && o.target.content === entry.content);
          const authorized = entry.evidence.length && entry.evidence.every(e => e.source === 'message' && e.complete && authorizesSharing(e.quote));
          if (approved) entry.sharingConfirmed = true;
          else if (!authorized) {
            const owners = new Set(entry.evidence.map(e => e.personaId));
            if (owners.size === 1 && entry.evidence[0].personaId) {
              entry.scope = 'persona'; entry.personaId = entry.evidence[0].personaId; entry.status = 'candidate';
            } else entry.status = 'rejected';
          } else if (entry.status === 'active') entry.status = 'candidate';
          if (entry.status !== rawEntry.status || entry.scope !== rawEntry.scope) {
            entry.version++; narrowed.add(entry.id);
          }
        }
        state.entries.push(entry);
      } catch { /* Ignore malformed optional memory without blocking reports. */ }
    }
    // Corrections are appended after their predecessors. Older settings edits may have
    // replaced the evidence on a correction while retaining its original record link.
    const restoredById = new Map();
    for (const entry of state.entries) {
      const previous = restoredById.get(entry.replaces);
      if (previous?.origin === 'chat' && entry.origin !== 'chat') {
        entry.origin = 'chat';
        entry.evidence = copy(previous.evidence);
      }
      if (previous?.privateSource === true) entry.privateSource = true;
      if (previous && memoryChannel(previous) === 'chat-settings') entry.chatOnly = true;
      if (['active','candidate'].includes(entry.status) && memoryChannel(entry) !== 'general' && (entry.scope === 'shared' && !DAILY_CHAT_KINDS.includes(entry.kind)
        || entry.origin === 'chat' && !matchesChatEvidence(entry, entry.evidence)
        || previous && memoryChannel(previous) !== 'general' && !sameScope(previous, entry))) {
        // Preserve the owner's audit trail without reauthorizing a quote from a different room.
        entry.status = 'rejected'; entry.version++; narrowed.add(entry.id);
      }
      restoredById.set(entry.id, entry);
      rememberSourceReceipts(entry.evidence);
    }
    state.sources = (Array.isArray(raw.sources) ? raw.sources : []).filter((s) => s && plain(s.id, 330)
      && plain(s.text, MEMORY_LIMITS.sourceText) && plain(s.sessionId, 160) && plain(s.personaId, 160))
      .slice(-MEMORY_LIMITS.sources).map((s) => ({ id: s.id, sessionId: s.sessionId,
        personaId: s.personaId, text: s.text, complete: s.complete === true,
        at: Number.isFinite(s.at) ? s.at : 0 }));
    state.queue = (Array.isArray(raw.queue) ? raw.queue : []).filter((id) => state.sources.some((s) => s.id === id)).slice(-MEMORY_LIMITS.queue);
    state.handoffs = (Array.isArray(raw.handoffs) ? raw.handoffs : []).filter((h) => h && plain(h.id, 160)
      && plain(h.sessionId, 160) && plain(h.fromPersonaId, 160) && plain(h.toPersonaId, 160)
      && plain(h.summary, MEMORY_LIMITS.content) && ['pending', 'accepted', 'closed'].includes(h.status)
      && Number.isSafeInteger(h.version) && h.version >= 1 && Array.isArray(h.memoryIds)
      && h.memoryIds.length <= 10 && h.memoryIds.every((id) => plain(id, 160))).slice(-MEMORY_LIMITS.handoffs).map(copy);
    for (const o of oldOperations) {
      try {
        if (!o || !plain(o.id, 160) || state.operations.some((previous) => previous.id === o.id)
          || !['revise', 'retract', 'accept'].includes(o.kind) || !['pending', 'applied', 'rejected', 'expired'].includes(o.status)
          || !plain(o.targetId, 160) || !Number.isSafeInteger(o.targetVersion) || o.targetVersion < 1
          || !Number.isSafeInteger(o.version) || o.version < 1 || !plain(o.target?.content, MEMORY_LIMITS.content)
          || !KINDS.includes(o.target.kind) || (o.kind === 'revise' && !plain(o.content, MEMORY_LIMITS.content))
          || !Array.isArray(o.conflicts) || o.conflicts.length > MEMORY_LIMITS.entries
          || o.conflicts.some((ref) => !plain(ref?.id, 160) || !Number.isSafeInteger(ref.version) || ref.version < 1)) continue;
        if (narrowed.has(o.targetId) && o.status === 'pending') continue;
        const evidence = validEvidence(o.evidence);
        if (o.kind !== 'accept' && !evidence.some((e) => e.complete && ['settings', 'message'].includes(e.source))) continue;
        state.operations.push({ id: o.id, kind: o.kind, status: o.status, version: o.version,
          targetId: o.targetId, targetVersion: o.targetVersion,
          target: { content: o.target.content, kind: o.target.kind, ...scopeOf(o.target) },
          content: o.kind === 'revise' ? o.content : null, evidence,
          origin: ['settings', 'local', 'model'].includes(o.origin) ? o.origin : 'settings',
          conflicts: o.conflicts.map((ref) => ({ id: ref.id, version: ref.version })),
          createdAt: Number.isFinite(o.createdAt) ? o.createdAt : 0, updatedAt: Number.isFinite(o.updatedAt) ? o.updatedAt : 0,
          ...(plain(o.resultId, 160) ? { resultId: o.resultId } : {}) });
      } catch { /* A malformed optional review must not prevent settings or reports from opening. */ }
    }
    if (narrowed.size) bump(true);
  }
  function validEvidence(value) {
    return (Array.isArray(value) ? value : []).filter((e) => e && plain(e.eventId, 330)
      && plain(e.quote, e.source === 'message' && isMemoryRoom(e.sessionId) ? 4000 : MEMORY_LIMITS.sourceText)).slice(0, 4).map((e) => ({
      eventId: e.eventId, quote: e.quote, source: ['message', 'settings'].includes(e.source) ? e.source : 'legacy',
      complete: e.complete === true, ...(plain(e.sessionId, 160) ? { sessionId: e.sessionId } : {}),
      ...(plain(e.personaId, 160) ? { personaId: e.personaId } : {}),
      ...(e.source === 'message' && isMemoryRoom(e.sessionId) && validMemoryDate(e.at) ? {at:e.at} : {}),
      ...(e.source === 'message' && isMemoryRoom(e.sessionId) && Number.isSafeInteger(e.generation) && e.generation >= 0 ? {generation:e.generation} : {}),
    }));
  }
  function sourceEvidence(source) {
    return { eventId: source.id, quote: source.text, source: 'message', complete: source.complete === true,
      sessionId: source.sessionId, personaId: source.personaId };
  }
  function conflictsFor(entry) {
    return state.entries.filter((e) => e.id !== entry.id && live(e) && e.kind === entry.kind
      && e.key === entry.key && sameScope(e, entry) && memoryChannel(e) === memoryChannel(entry))
      .map((e) => ({ id: e.id, version: e.version }));
  }
  function propose(action, { evidence, origin = 'settings' } = {}) {
    const target = state.entries.find((e) => e.id === action.id);
    if (!target) fail('memory-not-found');
    if (target.version !== action.version) fail('memory-conflict');
    const kind = action.operation;
    if (!['revise', 'retract', 'accept'].includes(kind)) fail('invalid-memory-operation');
    if (kind === 'accept' ? target.status !== 'candidate' || expired(target) : !live(target)) fail('memory-target-inactive');
    if (kind === 'revise' && (!plain(action.content, MEMORY_LIMITS.content)
      || action.content.trim() === target.content)) fail('invalid-memory-replacement');
    if (!evidence) {
      if (kind === 'accept') evidence = copy(target.evidence);
      else {
        if (!plain(action.statement, MEMORY_LIMITS.sourceText)) fail('memory-statement-required');
        evidence = [{ eventId: 'settings:' + randomUUID(), quote: action.statement,
          source: 'settings', complete: true }];
      }
    }
    const duplicate = state.operations.find((o) => o.status === 'pending' && o.targetId === target.id
      && o.targetVersion === target.version && o.kind === kind && o.content === (kind === 'revise' ? action.content.trim() : null)
      && o.evidence.map((e) => e.quote).join('\n') === evidence.map((e) => e.quote).join('\n')
      && (!evidence.some(ref => isMemoryRoom(ref.sessionId)) || evidence.every((ref,i) => ref.sessionId === o.evidence[i]?.sessionId
        && ref.generation === o.evidence[i]?.generation && ref.eventId === o.evidence[i]?.eventId)));
    if (duplicate) return copy(duplicate);
    if (state.operations.length >= MEMORY_LIMITS.operations) {
      const index = state.operations.findIndex((o) => o.status !== 'pending');
      if (index < 0) fail('memory-operation-capacity');
      state.operations.splice(index, 1);
    }
    const op = { id: randomUUID(), kind, targetId: target.id, targetVersion: target.version,
      target: { content: target.content, kind: target.kind, ...scopeOf(target) },
      content: kind === 'revise' ? action.content.trim() : null, evidence: copy(evidence), origin,
      conflicts: kind === 'accept' ? conflictsFor(target) : [], status: 'pending', version: 1,
      createdAt: now(), updatedAt: now() };
    state.operations.push(op); bump(); return copy(op);
  }
  function resolveOperation(action) {
    const op = state.operations.find((o) => o.id === action.id);
    if (!op) fail('memory-operation-not-found');
    // Retrying an acknowledged confirmation is safe; it cannot apply a second correction.
    if (action.action === 'confirm' && op.status === 'applied') return copy(op);
    if (action.version !== op.version || op.status !== 'pending') fail('memory-conflict');
    if (action.action === 'dismiss') {
      op.status = 'rejected'; op.version += 1; op.updatedAt = now(); bump(); return copy(op);
    }
    const target = state.entries.find((e) => e.id === op.targetId);
    if (!target || target.version !== op.targetVersion || !sameScope(target, op.target)) fail('memory-conflict');
    const chatRevision = op.kind === 'revise' && op.origin === 'model' && DAILY_CHAT_KINDS.includes(target.kind);
    if (chatRevision) {
      if (!verifyChatRevision || target.kind !== op.target.kind || target.content !== op.target.content
        || !matchesChatEvidence(target,op.evidence)) fail('memory-conflict');
      verifyChatRevision(op);
    }
    if (op.kind === 'accept') {
      if (target.status !== 'candidate' || expired(target)
        || JSON.stringify(conflictsFor(target)) !== JSON.stringify(op.conflicts)) fail('memory-conflict');
      target.status = 'active'; target.version += 1; target.updatedAt = now();
      if (target.scope === 'shared') target.sharingConfirmed = true;
      supersede(target);
    } else {
      if (!live(target) || !validEvidence(op.evidence).some((e) => e.complete && ['settings', 'message'].includes(e.source))) {
        fail('memory-conflict');
      }
      if (op.kind === 'revise') {
        // A correction replaces exactly the selected record. It cannot silently replace another topic
        // or widen a private record, even when the new wording would get a different heuristic key.
        const replacement = { ...copy(target), id: randomUUID(), content: op.content, version: 1,
          ...(chatRevision ? {evidence:evidenceUnion([...copy(op.evidence),...copy(target.evidence.filter(r=>r.source==='message'))],true),origin:'chat'}
            : target.origin === 'chat' ? {} : { evidence: copy(op.evidence), origin: 'correction' }),
          status: 'active', wordingAt: op.createdAt, updatedAt: now(),
          replaces: target.id, operationId: op.id };
        delete replacement.supersededBy;
        compact(); state.entries.push(replacement);
        target.status = 'superseded'; target.supersededBy = replacement.id; op.resultId = replacement.id;
      } else target.status = 'retracted';
      target.version += 1; target.updatedAt = now();
      forgetQueuedEvidence({ ...target, evidence: [...target.evidence, ...op.evidence] });
    }
    target.operationId = op.id;
    op.status = 'applied'; op.version += 1; op.updatedAt = now(); bump(true); return copy(op);
  }
  function forgetQueuedEvidence(entry) {
    const chatRefs = entry.evidence.filter(e => e.source === 'message' && isMemoryRoom(e.sessionId));
    const ids = new Set(entry.evidence.filter(e => !chatRefs.includes(e)).map(e => e.eventId));
    // Do not remove another persona's matching words merely because the spelling is identical.
    for (const source of state.sources) if (!chatRefs.length && source.personaId === entry.personaId
      && (entry.scope !== 'session' || source.sessionId === entry.sessionId)
      && entry.evidence.some((e) => source.text === e.quote)) ids.add(source.id);
    state.queue = state.queue.filter((id) => !ids.has(id));
    state.sources = state.sources.filter((s) => !ids.has(s.id));
    for (const candidate of state.entries) if (candidate.status === 'candidate'
      && candidate.evidence.some(ref => sameScope(candidate, entry) && ids.has(ref.eventId)
        || ref.source === 'message' && chatRefs.some(old => old.sessionId === ref.sessionId && old.eventId === ref.eventId
          && (old.generation == null || ref.generation == null || old.generation === ref.generation)))) {
      candidate.status = 'rejected'; candidate.version += 1; candidate.updatedAt = now();
    }
  }
  function observe({ sessionId, personaId, seq, text, queue = true }) {
    if (!plain(sessionId, 160) || !plain(personaId, 160) || !Number.isSafeInteger(seq) || seq < 0
      || !plain(text, MEMORY_LIMITS.sourceText)) return false;
    const previous = Object.hasOwn(state.cursors, sessionId) ? state.cursors[sessionId] : -1;
    if (seq <= previous || (previous === -1 && Object.keys(state.cursors).length >= MEMORY_LIMITS.sessions)) return false;
    Object.defineProperty(state.cursors, sessionId, { value: seq, enumerable: true, writable: true, configurable: true });
    const clean = stripTechnicalSpans(text, {keepWords:true}).split('\n').filter((line) => !/^\s*>/.test(line)).join('\n').trim();
    if (!clean) { bump(); return true; }
    const complete = clean === text.trim();
    const preferences = explicitPreferences(clean, personaId, sessionId, complete && authorizesSharing(text));
    if (!queue && !preferences.length) { bump(); return true; }
    // Filtering must never turn a partial sentence into apparently complete evidence.
    const source = { id: sessionId + ':' + seq, sessionId, personaId, text: clean,
      complete, at: now() };
    state.sources.push(source);
    state.sources = state.sources.slice(-MEMORY_LIMITS.sources);
    state.queue = state.queue.filter((id) => state.sources.some((s) => s.id === id));
    if (queue) state.queue.push(source.id);
    state.queue = state.queue.slice(-MEMORY_LIMITS.queue);
    for (const item of preferences) {
      try {
        if (item.scope === 'shared' && state.entries.some(e => live(e) && sameScope(e,item) && e.content === item.content)) continue;
        const previous = state.entries.find((e) => live(e) && memoryChannel(e) === 'general' && e.kind === item.kind && e.key === item.key
          && sameScope(e, item) && e.content !== item.content);
        if (previous && source.complete) propose({ id: previous.id, version: previous.version,
          operation: 'revise', content: item.content }, { evidence: [sourceEvidence(source)], origin: 'local' });
        else put(item, { origin: 'explicit', status: source.complete && item.scope !== 'shared' ? 'active' : 'candidate', evidence: [sourceEvidence(source)] });
      } catch (error) { if (!['memory-capacity', 'memory-operation-capacity'].includes(error.message)) throw error; }
    }
    bump(); return true;
  }
  function mutate(action) {
    if (!action || typeof action !== 'object') fail('invalid-memory-action');
    if (action.action === 'cleanup') {
      if (action.revision !== state.revision) fail('memory-conflict');
      state.entries=state.entries.filter(e=>!cleanupPriority(e)); bump(true); return {removed:true};
    }
    if (action.action === 'merge') {
      if (!Array.isArray(action.refs) || action.refs.length<2 || action.refs.length>MEMORY_LIMITS.entries || !plain(action.content,240)) fail('invalid-memory-merge');
      const group=action.refs.map(ref=>state.entries.find(e=>e.id===ref?.id && e.version===ref.version && live(e)));
      const keep=group.find(e=>e?.id===action.keep);
      if (!keep || group.includes(undefined) || new Set(group).size!==group.length || !group.every(e=>e.kind===keep.kind && sameScope(e,keep))) fail('memory-conflict');
      if (group.some(e => memoryChannel(e) !== memoryChannel(keep))) fail('invalid-memory-merge');
      if (!similarGroups().some(g=>group.every(e=>g.some(ref=>ref.id===e.id)))) fail('invalid-memory-merge');
      const content = action.content.trim();
      keep.evidence=evidenceUnion(group.flatMap(e=>e.evidence), keep.origin==='chat', false, content);
      if (group.some(e => e.privateSource === true)) keep.privateSource = true;
      else if (group.some(e => e.privateSource === undefined)) delete keep.privateSource;
      if (content !== keep.content) {
        const verbatim = group.find(e => e.content === content);
        if (verbatim && !keep.replaces && chatMemorySourceLabel(verbatim) === '用户聊天原话') delete keep.wordingAt;
        else keep.wordingAt = verbatim ? verbatim.wordingAt ?? verbatim.createdAt : now();
        if (verbatim) {
          if (verbatim.occurredAt == null) delete keep.occurredAt;
          else keep.occurredAt = verbatim.occurredAt;
        }
        keep.content = content;
      }
      keep.pinned=group.some(e=>e.pinned);
      keep.updatedAt=now();keep.version++;indexes.delete(keep);
      for (const e of group) if (e!==keep) {e.status='superseded';e.supersededBy=keep.id;e.version++;e.updatedAt=now();}
      bump(true);return copy(keep);
    }
    if (action.action === 'propose-add') {
      const before = copy(state);
      try {
        const entry = put(action.entry, { status: 'candidate', evidence: [{ eventId: 'settings:' + randomUUID(),
          quote: action.entry?.content, source: 'settings', complete: true }] });
        return propose({ id: entry.id, version: entry.version, operation: 'accept' });
      } catch (error) { state = before; throw error; }
    }
    if (action.action === 'propose') return propose(action);
    if (action.action === 'confirm' || action.action === 'dismiss') return resolveOperation(action);
    if (action.action === 'add') {
      const entry = put(action.entry, { evidence: [{ eventId: 'settings:' + randomUUID(),
        quote: action.entry?.content, source: 'settings', complete: true }] });
      bump(true); return entry;
    }
    const entry = state.entries.find((e) => e.id === action.id);
    if (!entry) fail('memory-not-found');
    if (action.version !== entry.version) fail('memory-conflict');
    if (action.action === 'delete') {
      forgetQueuedEvidence(entry);
      const sourceIds = new Set(entry.evidence.filter(e => !isMemoryRoom(e.sessionId)).map((e) => e.eventId));
      const quotes = [...entry.evidence.map((e) => e.quote), entry.content];
      for (const source of state.sources) if (memoryChannel(entry) === 'general' && (entry.scope === 'shared' || source.personaId === entry.personaId)
        && (entry.scope !== 'session' || source.sessionId === entry.sessionId)
        && quotes.some((quote) => source.text.includes(quote))) sourceIds.add(source.id);
      state.sources = state.sources.filter((s) => !sourceIds.has(s.id));
      state.queue = state.queue.filter((id) => !sourceIds.has(id));
      state.entries = state.entries.filter((e) => e.id !== entry.id);
      state.operations = state.operations.filter((o) => o.targetId !== entry.id && o.resultId !== entry.id);
      for (const handoff of state.handoffs) handoff.memoryIds = handoff.memoryIds.filter((id) => id !== entry.id);
    } else if (action.action === 'accept' || action.action === 'reject') {
      if (entry.status !== 'candidate') fail('memory-not-candidate');
      if (action.action === 'accept' && expired(entry)) fail('memory-target-inactive');
      if (action.action === 'reject') {
        for (const op of state.operations) {
          if (op.status === 'pending' && op.kind === 'accept' && op.targetId === entry.id && op.targetVersion === entry.version)
            resolveOperation({action:'dismiss',id:op.id,version:op.version});
        }
      }
      entry.status = action.action === 'accept' ? 'active' : 'rejected';
      if (entry.status === 'active') {
        if (entry.scope === 'shared') entry.sharingConfirmed = true;
        supersede(entry);
      }
      entry.version += 1; entry.updatedAt = now();
    } else if (action.action === 'tags') {
      if (!Array.isArray(action.tags) || action.tags.length>6 || !action.tags.every(t=>plain(t,32))) fail('invalid-memory-tags');
      entry.tags=[...new Set(action.tags.map(t=>t.trim()))];entry.version++;entry.updatedAt=now();
    } else if (action.action === 'pin') {
      if (!live(entry) || typeof action.pinned !== 'boolean') fail('invalid-memory-entry');
      entry.pinned = action.pinned; entry.version += 1; entry.updatedAt = now();
    } else if (action.action === 'update') {
      if (!plain(action.content, MEMORY_LIMITS.content) || typeof action.pinned !== 'boolean') fail('invalid-memory-entry');
      if (!live(entry)) fail('memory-target-inactive');
      const scope = scopeOf({ ...entry, ...action });
      if (memoryChannel(entry) !== 'general' && !sameScope(entry,scope)) fail('invalid-memory-scope');
      if (['agreement', 'episode'].includes(entry.kind) && scope.scope === 'shared') fail('private-memory-needs-scope');
      const expiresAt = scope.scope !== 'session' ? null : entry.sessionId === scope.sessionId ? entry.expiresAt
        : isMemoryRoom(scope.sessionId) ? null : now() + 86400000;
      if (action.content.trim() !== entry.content) {
        entry.wordingAt = now();
        if (entry.origin === 'chat') forgetQueuedEvidence(entry);
      }
      Object.assign(entry, scope, { content: action.content.trim(), pinned: action.pinned,
        status: 'active', expiresAt, version: entry.version + 1, updatedAt: now() });
      if (entry.origin !== 'chat') {
        entry.origin = 'manual';
        entry.evidence = [{ eventId: 'settings:' + randomUUID(), quote: action.content,
          source: 'settings', complete: true }];
      }
      entry.key = entry.kind === 'preference' ? preferenceKey(entry.content) : entry.key;
      indexes.delete(entry);
      supersede(entry);
    } else fail('invalid-memory-action');
    bump(true); return copy(entry);
  }
  function batch({ minSources = 1, afterGroup, skipGroups = [] } = {}) {
    const groups = [], byGroup = new Map(), seen = new Set();
    for (const id of state.queue) {
      const source = state.sources.find((s) => s.id === id);
      if (!source || seen.has(id)) continue;
      seen.add(id);
      const key = JSON.stringify([source.personaId, source.sessionId]);
      let group = byGroup.get(key);
      if (!group) { group = { key, sources: [] }; byGroup.set(key, group); groups.push(group); }
      group.sources.push(source);
    }
    const minimum = Number.isSafeInteger(minSources) && minSources >= 1 && minSources <= MEMORY_LIMITS.queue ? minSources : 1;
    const skipped = new Set(Array.isArray(skipGroups) ? skipGroups : []);
    const previous = groups.findIndex((group) => group.key === afterGroup), start = previous < 0 ? 0 : (previous + 1) % groups.length;
    const ordered = [...groups.slice(start), ...groups.slice(0, start)];
    // Selection is a pure peek: readiness in one group never depends on a sparse
    // queue head, and callers may rotate without reordering or consuming evidence.
    const selected = ordered.find((group) => group.sources.length >= minimum && !skipped.has(group.key));
    const first = selected?.sources[0];
    return { epoch: state.epoch, sources: selected ? copy(selected.sources.slice(0, 12)) : [],
      targets: first ? state.entries.filter((e) => live(e) && memoryChannel(e) === 'general' && ['preference', 'agreement'].includes(e.kind)
        && ((e.scope === 'persona' && e.personaId === first.personaId)
          || (e.scope === 'session' && e.personaId === first.personaId && e.sessionId === first.sessionId)))
        .slice(-20).map((e) => ({ id: e.id, version: e.version, kind: e.kind, content: e.content,
          scope: e.scope, personaId: e.personaId, sessionId: e.sessionId })) : [] };
  }
  function commit(batchValue, proposals) {
    if (batchValue.epoch !== state.epoch || !Array.isArray(proposals) || proposals.length > 5) return false;
    const sources = batchValue.sources;
    if (!Array.isArray(sources) || !sources.length || sources.length > 12 || new Set(sources.map((s) => s?.id)).size !== sources.length
      || sources.some((s) => !s || s.personaId !== sources[0].personaId || s.sessionId !== sources[0].sessionId
      || !state.queue.includes(s.id)
      || !state.sources.some((liveSource) => JSON.stringify(liveSource) === JSON.stringify(s)))) return false;
    const validated = proposals.map((item) => {
      const operation = item?.operation ?? 'add';
      if (!item || !['add', 'revise', 'retract'].includes(operation)
        || (operation === 'add' && !GENERAL_KINDS.includes(item.kind))
        || (operation !== 'retract' && !plain(item.content, MEMORY_LIMITS.content))
        || !Array.isArray(item.evidence) || item.evidence.length < 1 || item.evidence.length > 4) fail('invalid-memory-proposal');
      const evidence = item.evidence.map((ref) => {
        const source = sources.find((s) => s.id === ref.eventId);
        if (!source || !plain(ref.quote, MEMORY_LIMITS.sourceText) || !source.text.includes(ref.quote)
          || (operation !== 'add' && (!source.complete
            || source.text.indexOf(ref.quote) !== source.text.lastIndexOf(ref.quote)))) fail('invalid-memory-evidence');
        // A locator is never displayed as the entire user statement. Retain all negation and context.
        return sourceEvidence(source);
      }).filter((ref, index, all) => all.findIndex((e) => e.eventId === ref.eventId) === index);
      if (operation !== 'add') {
        const target = state.entries.find((e) => e.id === item.target?.id && e.version === item.target?.version
          && live(e) && memoryChannel(e) === 'general' && ['preference', 'agreement'].includes(e.kind)
          && e.personaId === sources[0].personaId
          && (e.scope === 'persona' || (e.scope === 'session' && e.sessionId === sources[0].sessionId)));
        if (!target || !batchValue.targets?.some((e) => e.id === target.id && e.version === target.version)) fail('invalid-memory-target');
        return { operation, target, content: item.content, evidence };
      }
      if (!SCOPES.includes(item.scope)) fail('invalid-memory-scope');
      if (item.scope === 'shared' && (item.kind !== 'preference'
        || evidence.some(e => !e.complete || !authorizesSharing(e.quote)))) fail('unproven-shared-memory');
      return { kind: item.kind, scope: item.scope, content: item.content, tags: item.tags,
        personaId: item.scope === 'shared' ? null : sources[0].personaId,
        sessionId: item.scope === 'session' ? sources[0].sessionId : null, evidence };
    });
    const before = copy(state);
    try {
      for (const item of validated) {
        if (item.operation) propose({ id: item.target.id, version: item.target.version,
          operation: item.operation, content: item.content }, { evidence: item.evidence, origin: 'model' });
        else put(item, { origin: 'model', status: 'candidate', evidence: item.evidence });
      }
    } catch (error) { state = before; throw error; }
    state.queue = state.queue.filter((id) => !sources.some((s) => s.id === id));
    bump(); return true;
  }
  function expressionKind(e) { return e.kind === 'preference' || e.kind === 'agreement'; }
  function usableFor(e, purpose) {
    if (memoryChannel(e) !== 'general' && purpose !== 'chat') return false;
    if (e.origin === 'chat') return matchesChatEvidence(e,e.evidence) && e.evidence.some(ref => ref.complete && ref.source === 'message');
    if (DAILY_CHAT_KINDS.includes(e.kind)) return e.evidence.length > 0 && e.evidence.every(ref => ref.complete && ref.source === 'settings');
    if (expressionKind(e)) return true;
    if (purpose === 'chat') return e.scope !== 'shared' && e.evidence.some(ref => ref.complete && ref.quote);
    return purpose !== 'rewrite';
  }
  function inAudience(e, personaId, sessionId, purpose, audiencePersonaId) {
    return (purpose !== 'chat' || chatAudienceAllows(e, personaId, audiencePersonaId)) && (e.scope === 'shared'
      || (e.scope === 'persona' && e.personaId === personaId)
      || (e.scope === 'session' && e.sessionId === sessionId && (!e.personaId || e.personaId === personaId)));
  }
  function readable(e, { personaId, sessionId, purpose = 'rewrite', audiencePersonaId }) {
    return live(e) && inAudience(e, personaId, sessionId, purpose, audiencePersonaId) && usableFor(e, purpose);
  }
  function references(refs, context = {}) {
    if (!Array.isArray(refs)) return [];
    return refs.slice(0, memoryReferenceLimit(context.purpose)).map((ref) => state.entries.find((e) =>
      e.id === ref?.id && e.version === ref.version && readable(e, context))).filter(Boolean).map(copy);
  }
  function selection({ personaId, sessionId, text = '', purpose = 'rewrite', audiencePersonaId } = {}) {
    const omitted = [];
    const omit = (entry, reason) => {
      omitted.push({ id: entry.id, version: entry.version, reason });
      return false;
    };
    const eligible = [];
    for (const entry of state.entries) {
      if (!inAudience(entry, personaId, sessionId, purpose, audiencePersonaId)) continue;
      if (entry.status !== 'active') omit(entry, entry.status);
      else if (expired(entry)) omit(entry, 'expired');
      else if (!usableFor(entry, purpose)) omit(entry, 'not-expression');
      else eligible.push(entry);
    }
    const query = purpose === 'chat' ? recallQuery(text) : null;
    const requestedKey = query?.text ? preferenceKey(query.text) : null;
    const ranks = new Map();
    for (const e of eligible) {
      const personal = !!query && personalChatMemory(e);
      const scope = e.scope === 'session' ? 100 : e.scope === 'persona' ? 60 : 30;
      let relevance = {score:0, tag:false};
      if (requestedKey && e.kind === 'preference' && e.key === requestedKey) {
        relevance.score = 1;
      } else if (query && (e.kind === 'preference' || personalChatMemory(e))) {
        if (!indexes.has(e)) indexes.set(e, recallIndex(e));
        relevance = memoryRelevance(e, query, indexes.get(e));
      }
      ranks.set(e, {personal, relevance, priority:scope + (e.pinned ? 20 : 0),
        stable:e.kind === 'agreement' || DAILY_CHAT_KINDS.includes(e.kind)});
    }
    const byScope = (a,b) => {
      const x = ranks.get(a), y = ranks.get(b);
      return y.priority - x.priority || y.relevance.score - x.relevance.score || b.updatedAt - a.updatedAt;
    };
    eligible.sort(byScope);
    // A room agreement may override a persona agreement in the other prompt section.
    const keyOf = e => e.kind + ':' + e.key;
    const seenKeys = new Set();
    const ranked = query ? eligible.filter(e => {
      const key = keyOf(e);
      if (seenKeys.has(key)) return omit(e, 'overridden');
      seenKeys.add(key);
      return true;
    }).sort((a,b) => {
      const x = ranks.get(a), y = ranks.get(b);
      if (x.personal !== y.personal) return x.personal ? 1 : -1;
      if (!x.personal) return byScope(a,b);
      return Number(b.pinned) - Number(a.pinned) || y.relevance.score - x.relevance.score
        || Number(y.stable) - Number(x.stable) || b.updatedAt - a.updatedAt;
    }) : eligible;
    const entries = [], expression = {remaining:MEMORY_LIMITS.selected, chars:MEMORY_LIMITS.promptChars},
      background = {remaining:MEMORY_LIMITS.chatBackground, chars:MEMORY_LIMITS.chatBackgroundChars};
    for (const entry of ranked) {
      const {personal, relevance} = ranks.get(entry);
      const budget = personal ? background : expression;
      if (!query && entries.some(e => e.kind === entry.kind && e.key === entry.key)) { omit(entry, 'overridden'); continue; }
      if (!budget.remaining) { omit(entry, 'limit'); continue; }
      if (entry.content.length > budget.chars) { omit(entry, 'budget'); continue; }
      budget.remaining--;
      budget.chars -= entry.content.length;
      const selected = copy(entry);
      if (query) selected.basis = !personal ? 'expression' : entry.pinned ? 'pinned' : relevance.tag ? 'tag' : relevance.score ? 'relevant' : 'background';
      entries.push(selected);
    }
    return { entries, omitted };
  }
  const select = (context) => selection(context).entries;
  const shareableInHandoff = (entry, sessionId) => entry && live(entry) && entry.kind !== 'episode'
    && memoryChannel(entry) === 'general' && (entry.scope === 'shared' || (entry.scope === 'session' && !entry.personaId && entry.sessionId === sessionId));
  function handoff(action) {
    if (action.action === 'create') {
      if (!plain(action.summary, MEMORY_LIMITS.content) || !plain(action.sessionId, 160)
        || !plain(action.fromPersonaId, 160) || !plain(action.toPersonaId, 160)
        || action.fromPersonaId === action.toPersonaId || !Array.isArray(action.memoryIds)
        || action.memoryIds.length > 10) fail('invalid-handoff');
      const ids = [...new Set(action.memoryIds)];
      for (const id of ids) {
        const entry = state.entries.find((e) => e.id === id);
        if (!shareableInHandoff(entry, action.sessionId)) fail('private-handoff-memory');
      }
      if (state.handoffs.length >= MEMORY_LIMITS.handoffs) {
        const index = state.handoffs.findIndex((h) => h.status === 'closed');
        if (index < 0) fail('handoff-capacity');
        state.handoffs.splice(index, 1);
      }
      const record = { id: randomUUID(), ownerId: 'owner', sessionId: action.sessionId,
        fromPersonaId: action.fromPersonaId, toPersonaId: action.toPersonaId,
        summary: action.summary.trim(), memoryIds: ids, source: 'owner-authored',
        status: 'pending', version: 1, createdAt: now(), updatedAt: now() };
      state.handoffs.push(record); bump(true); return copy(record);
    }
    const record = state.handoffs.find((h) => h.id === action.id);
    if (!record || record.sessionId !== action.sessionId || record.toPersonaId !== action.personaId) fail('handoff-not-found');
    if (action.action === 'accept' && record.status === 'accepted') return copy(record);
    if (action.version !== record.version) fail('handoff-conflict');
    if (action.action === 'accept' && record.status === 'pending') record.status = 'accepted';
    else if ((action.action === 'close' && record.status === 'accepted') || (action.action === 'cancel' && record.status === 'pending')) record.status = 'closed';
    else fail('invalid-handoff-transition');
    record.version += 1; record.updatedAt = now(); bump(true); return copy(record);
  }
  function handoffContext(id, { personaId, sessionId }) {
    const record = state.handoffs.find((h) => h.id === id && h.toPersonaId === personaId
      && h.sessionId === sessionId);
    if (!record) fail('handoff-not-found');
    return { summary: record.summary, source: record.source, status: record.status,
      memories: record.memoryIds.map((key) => state.entries.find((e) => e.id === key)).filter((e) =>
        shareableInHandoff(e, sessionId))
        .map(copy) };
  }
  function chatSpace(room, personaId) {
    const solo = room.memberIds.length === 1 ? room.memberIds[0] : null;
    const entries = [], pending = [], visible = new Map();
    for (const e of state.entries) {
      if (!personalChatMemory(e) || expired(e) || !['active','candidate'].includes(e.status)
        || e.scope === 'persona' && solo !== personaId
        || !inAudience(e,personaId,room.id,'chat',solo) || !usableFor(e,'chat')) continue;
      const item = {id:e.id,version:e.version,kind:e.kind,scope:e.scope,content:e.content,personaId:e.personaId};
      if (e.status === 'active') { entries.push(item); visible.set(e.id,e); }
      // Shared candidates have not received permission to expose their contents to other rooms.
      else if (e.scope !== 'shared') pending.push({...item,operation:'accept'});
    }
    for (const op of state.operations) {
      const target = visible.get(op.targetId);
      if (op.status !== 'pending' || op.kind !== 'revise' || op.origin !== 'model'
        || !target || target.version !== op.targetVersion || target.scope === 'shared'
        || !op.evidence.length || !op.evidence.every(ref=>ref.source==='message' && ref.complete && isMemoryRoom(ref.sessionId))
        || target.scope === 'session' && op.evidence.some(ref=>ref.sessionId!==room.id)) continue;
      pending.push({id:op.id,version:op.version,operation:'revise',kind:target.kind,scope:target.scope,personaId:target.personaId,
        previous:target.content,content:op.content,quote:op.evidence[0].quote});
    }
    return {entries,pending};
  }

  function changeChatSpace(room, body) {
    const {entries,pending} = chatSpace(room,body.personaId);
    const review = body.operation === 'adopt' || body.operation === 'ignore';
    const item = (review ? pending : entries).find(e=>e.id===body.id && e.version===body.version);
    if (!item) fail('memory-conflict');
    if (review && item.operation === 'revise') return mutate({action:body.operation==='adopt'?'confirm':'dismiss',id:item.id,version:item.version});
    if (review && body.operation === 'ignore') return mutate({action:'reject',id:item.id,version:item.version});
    if (!review && !['revise','retract'].includes(body.operation)) fail('invalid-memory-operation');
    const op = propose({id:item.id,version:item.version,operation:review?'accept':body.operation,statement:body.statement,content:body.content});
    return resolveOperation({action:'confirm',id:op.id,version:op.version});
  }
  return {
    chatSpace, changeChatSpace,
    handoffChoices: sessionId => state.entries.filter(entry => shareableInHandoff(entry,sessionId)).map(({id,content})=>({id,content})),
    versionStatus: id => state.entries.find(e => e.id === id)?.status,
    revision: () => state.revision, capacity, chatSourceUsed,
    pruneChatSourceRooms(rooms) {
      const existing = new Set(rooms.map(room => hash(room.id)));
      for (const key of Object.keys(state.chatSourceReceipts)) if (!existing.has(key)) delete state.chatSourceReceipts[key];
    },
    chatBookmarks: (room, scopeKey, availableMembers, request) => chatBookmarks(room, scopeKey, state.entries, availableMembers, now(), request),
    expireChatRevisions(sourceValid, roomId) {
      let invalidated = false;
      for (const op of state.operations) {
        if (op.status !== 'pending' || op.kind !== 'revise' || op.origin !== 'model' || !DAILY_CHAT_KINDS.includes(op.target.kind)
          || (roomId !== undefined && op.evidence[0]?.sessionId !== roomId) || sourceValid(op)) continue;
        op.status = 'expired'; op.version++; op.updatedAt = now(); invalidated = true;
      }
      if (invalidated) bump();
      return invalidated;
    },
    chatRevisionTargets(room,sources) {
      if (room.memoryRead === false) return [];
      return state.entries.filter(e => DAILY_CHAT_KINDS.includes(e.kind) && live(e) && usableFor(e,'chat') && sources.some(s => sameDailyAudience(e,s,room)))
        .slice(-20).map(({id,version,kind,scope,personaId,sessionId,content})=>({id,version,kind,scope,personaId,sessionId,content}));
    },
    rememberChat({entry, evidence, contextRef, visibleEventIds,target}, status='active', {requireAllEvidence=false}={}) {
      if (status === 'candidate' && DAILY_CHAT_KINDS.includes(entry.kind)
        && chatSourceUsed(evidence.sessionId, evidence.generation, evidence.eventId)) fail('chat-memory-source');
      let result;
      if (target) {
        const previous = state.entries.find(e => e.id === target.id && e.version === target.version);
        if (status !== 'candidate' || !previous || !DAILY_CHAT_KINDS.includes(entry.kind) || previous.kind !== entry.kind
          || !sameScope(previous,scopeOf(entry)) || !matchesChatEvidence(previous,[evidence])) fail('memory-conflict');
        result = propose({...target,operation:'revise',content:entry.content},{origin:'model',evidence:[evidence]});
      } else result = put(entry, {origin: 'chat', status, evidence: [evidence], requireAllEvidence});
      const key = hash(evidence.sessionId);
      if (visibleEventIds && state.chatSourceReceipts[key]) {
        const visible = new Set(visibleEventIds.flatMap(id => [sourceReceipt(evidence.generation, id), sourceReceipt(null, id)]));
        state.chatSourceReceipts[key] = state.chatSourceReceipts[key].filter(id => visible.has(id));
      }
      rememberSourceReceipts([evidence]);
      if(contextRef){const stored=state.entries.find(e=>e.id===result.id);stored.contextRef=copy(contextRef);result.contextRef=copy(contextRef);}
      bump(true); return result;
    },
    roomCount(id) {
      const ids=new Set(state.entries.filter(e => e.scope === 'session' && e.sessionId === id && ['active','candidate'].includes(e.status)).map(e=>e.id));
      for(const op of state.operations) {
        if(op.status==='pending' && op.target.scope==='session' && op.target.sessionId===id) ids.add(op.targetId);
      }
      return ids.size;
    },
    retractRoom(id) {
      for (const op of state.operations) {
        if (op.status === 'pending' && op.target.scope === 'session' && op.target.sessionId === id) {
          resolveOperation({action:'dismiss', id:op.id, version:op.version});
        }
      }
      const targets = state.entries.filter(e => e.scope==='session' && e.sessionId===id && ['active','candidate'].includes(e.status));
      // Retire every candidate before forgetting shared evidence can reject its siblings.
      const candidates = targets.filter(e=>e.status==='candidate');
      for(const entry of candidates) { entry.status='retracted'; entry.version++; entry.updatedAt=now(); }
      for(const entry of candidates) { forgetQueuedEvidence(entry); bump(true); }
      for (const entry of targets) {
        if (entry.status !== 'active') continue;
        if (live(entry) && (state.operations.length < MEMORY_LIMITS.operations || state.operations.some(o => o.status !== 'pending'))) {
          const op = propose({operation:'retract', id:entry.id, version:entry.version, statement:'删除聊天室时撤销本房间记忆'});
          resolveOperation({action:'confirm', id:op.id, version:op.version});
        } else {
          // Room deletion must not evict another room's pending decisions.
          entry.status = 'retracted'; entry.version++; entry.updatedAt = now();
          forgetQueuedEvidence(entry); bump(true);
        }
      }
      return {scope:'session', sessionId:id};
    },
    restore, observe, mutate, batch, commit, select, selection, references, handoff, handoffContext,
    snapshot: () => copy(state),
    clear() {
      const {cursors, revision, epoch, chatSourceReceipts} = state;
      state = { ...emptyMemory(), cursors, revision, epoch, chatSourceReceipts, migrated: true }; bump(true);
    },
    discardQueue() { state.queue = []; state.sources = []; bump(true); },
    retireMissingPersonas(personaIds) {
      const available = new Set(personaIds);
      const retired = new Set(state.sources.filter(s => !available.has(s.personaId)).map(s => s.id));
      const openCards = state.handoffs.filter(h => h.status !== 'closed' && (!available.has(h.fromPersonaId) || !available.has(h.toPersonaId)));
      if (!retired.size && !openCards.length) return false;
      state.sources = state.sources.filter(s => !retired.has(s.id));
      state.queue = state.queue.filter(id => !retired.has(id));
      for (const card of openCards) { card.status = 'closed'; card.version++; card.updatedAt = now(); }
      bump(true); return true;
    },
    discardSession(sessionId) {
      state.queue = state.queue.filter((id) => !state.sources.some((s) => s.id === id && s.sessionId === sessionId));
      state.sources = state.sources.filter((s) => s.sessionId !== sessionId);
      bump(true);
    },
    migrate(profile) {
      if (state.migrated) return;
      for (const [personaId, lines] of Object.entries(profile?.stated ?? {})) {
        if (!Array.isArray(lines)) continue;
        for (const content of lines.slice(-6)) {
          try { put({ kind: 'preference', scope: 'persona', personaId, content },
            { origin: 'legacy', status: 'candidate' }); } catch { /* Keep valid legacy items only. */ }
        }
      }
      state.migrated = true; bump();
    },
  };
}
