import { quoteKey, resolveChatQuote } from './chat-quote.js';
import { relativeDay } from './chat-time.js';

export const isMemoryRoom = id => typeof id === 'string' && (id.startsWith('room:') || /^chat:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(id));
export const DAILY_CHAT_KINDS = Object.freeze(['user-preference', 'user-fact']);
export const chatAudiencePersonaId = room => room?.memberIds?.length === 1 ? room.memberIds[0] : null;
export const memoryChannel = e => e.origin === 'chat' ? 'chat-message'
  : DAILY_CHAT_KINDS.includes(e.kind) || e.chatOnly === true || isMemoryRoom(e.sessionId) ? 'chat-settings' : 'general';
export function matchesChatEvidence(entry, evidence) {
  const quotes = evidence.filter(ref => ref?.source === 'message');
  const daily = DAILY_CHAT_KINDS.includes(entry.kind);
  return (entry.scope !== 'shared' || daily) && quotes.length > 0
    && (!daily || quotes.length === evidence.length && quotes.every(ref => ref.complete === true
      && typeof ref.eventId === 'string' && ref.eventId.trim() && ref.eventId.length <= 330
      && typeof ref.quote === 'string' && ref.quote.trim() && ref.quote.length <= 4000))
    && quotes.every(ref => isMemoryRoom(ref.sessionId)
    && (entry.scope !== 'session' || ref.sessionId === entry.sessionId));
}
export function chatAudienceAllows(entry, personaId, audiencePersonaId) {
  if (DAILY_CHAT_KINDS.includes(entry.kind)) {
    if (entry.scope === 'persona') return !!personaId && audiencePersonaId === personaId;
    return entry.scope !== 'shared' || !!personaId;
  }
  if (entry.scope === 'persona' && entry.origin === 'chat' && entry.privateSource !== false) {
    // Older records lack source audience metadata. A known group may not open them.
    return audiencePersonaId === personaId || (audiencePersonaId === undefined && entry.privateSource !== true);
  }
  return true;
}
export const personalChatMemory = entry => DAILY_CHAT_KINDS.includes(entry.kind) || ['context', 'episode'].includes(entry.kind)
  || (entry.kind === 'agreement' && memoryChannel(entry) !== 'general');

function verbatimChatQuotes(entry) {
  if (entry.origin !== 'chat' || entry.replaces || entry.wordingAt != null) return [];
  return entry.evidence.filter(ref =>
    ref.source === 'message' && ref.complete === true && isMemoryRoom(ref.sessionId)
    && ref.quote.trim() === entry.content.trim());
}

export function chatMemorySourceLabel(entry) {
  return verbatimChatQuotes(entry).length ? '用户聊天原话' : '整理记录';
}

export function chatMemoryContext(entry, timeContext) {
  const {kind, content} = entry;
  const quotes = verbatimChatQuotes(entry);
  const source = quotes.length ? '用户聊天原话' : '整理记录';
  if (quotes.length && entry.occurredAt == null) {
    const dates = new Set(quotes.map(ref => ref.at == null ? null : relativeDay(ref.at, timeContext)));
    const [when] = dates;
    return {kind, content, source, ...(when && dates.size === 1 ? {when, timeBasis:'发言时间'} : {})};
  }
  const basis = entry.occurredAt == null ? '记录时间' : '发生时间';
  if (source === '整理记录' && entry.wordingAt != null) {
    return {kind, content, source, when:relativeDay(entry.wordingAt, timeContext, {includeMonth:true}), timeBasis:'更正时间',
      ...(entry.occurredAt != null ? {previousEventWhen:relativeDay(entry.occurredAt, timeContext)}
        : {previousRecordWhen:relativeDay(entry.createdAt, timeContext)})};
  }
  return {kind, content, source, when:relativeDay(entry.occurredAt ?? entry.createdAt, timeContext),
    timeBasis:entry.replaces ? '原' + basis : basis};
}

export function candidateSources(room, scopeKey, entries, availableMembers = room.memberIds, {partIds, used, eventId} = {}) {
  const seen = new Set(entries.flatMap(e=>e.evidence.filter(r=>r.sessionId===room.id && (r.generation == null || r.generation === (room.generation ?? 0))).map(r=>r.eventId)));
  const paused=new Set((room.excludedReferences??[]).map(quoteKey));
  const result=[];
  const anchors = room.turns.filter(t=>t.phase==='anchor' && (t.scopeKey??t.contextKey??null)===scopeKey);
  for(const head of partIds || eventId ? anchors : anchors.slice(-12)) {
    if (head.quote || (head.scene && head.scene.relation!=='fresh')) continue;
    const recipients = head.recipients.map(p => p.id);
    if (recipients.some(id => !room.memberIds.includes(id) || !availableMembers.includes(id))) continue;
    if (recipients.length > 1 && room.memberIds.some(id => !recipients.includes(id))) continue;
    const roster = head.memberIdsAtSend ?? room.memberIds;
    if (recipients.length > 1 && roster.some(id => !recipients.includes(id))) continue;
    if (!recipients.length && (roster.length !== room.memberIds.length || roster.some(id => !room.memberIds.includes(id)))) continue;
    const personaId = recipients.length === 1 ? recipients[0] : !recipients.length && roster.length === 1 ? roster[0] : null;
    if (personaId && !availableMembers.includes(personaId)) continue;
    for(const [part,p] of (head.userParts??[{text:head.user}]).entries()) {
      const id=head.messageId+'#'+part;
      if (eventId && eventId !== id) continue;
      if (partIds && (!partIds.has(p.id ?? head.messageId) || head.memoryScannedParts?.includes(part))) continue;
      if (used?.(room.id,room.generation??0,id) || p.summarize || p.images?.length && p.text === `（发送了 ${p.images.length} 张图片）`) continue;
      if(paused.has(quoteKey({roomId:room.id,generation:room.generation??0,kind:'user',messageId:p.id??head.messageId})))continue;
      if (seen.has(id) || !p.text?.trim() || p.text.length>1000 || /[？?]|假如|假设|如果|(?:吗|么|呢)[。！!]?$/u.test(p.text)) continue;
      result.push({id,text:p.text,messageId:head.messageId,part,personaId});
    }
  }
  return result.slice(-12);
}

export function sameDailyAudience(target,source,room) {
  if (source.personaId) {
    const head=room.turns.find(turn=>turn.phase==='anchor' && turn.messageId===source.messageId);
    return target.scope === 'persona' && target.personaId === source.personaId && chatAudiencePersonaId(room) === source.personaId
      && head?.memberIdsAtSend?.length === 1 && head.memberIdsAtSend[0] === source.personaId;
  }
  return target.scope === 'session' && target.sessionId === room.id && !target.personaId;
}

export function verifyChatRevisionSource(op,room,scopeKey,members) {
  const [ref] = op.evidence;
  if (!room || op.evidence.length !== 1 || !ref?.complete || ref.source !== 'message'
    || ref.sessionId !== room.id || ref.generation !== (room.generation??0)) throw Error('memory-conflict');
  const [source] = candidateSources(room,scopeKey,[],members,{eventId:ref.eventId});
  if (!source || source.text !== ref.quote || !sameDailyAudience(op.target,source,room)) throw Error('memory-conflict');
  const {evidence} = chatMemorySource(room,scopeKey,{room:room.id,generation:ref.generation,messageId:source.messageId,part:source.part,
    kind:op.target.kind,scope:source.personaId?'persona':'room',personaId:source.personaId});
  if (evidence.at !== ref.at || evidence.quote !== ref.quote) throw Error('memory-conflict');
}

export function verifiedCandidates(proposals,sources,room,scopeKey,{background = false, targets = []} = {}) {
  if (!Array.isArray(proposals) || proposals.length>3) throw Error('chat-memory-source');
  const used=new Set();
  const revised=new Set();
  const kinds = background ? DAILY_CHAT_KINDS : ['agreement','episode',...DAILY_CHAT_KINDS];
  const candidates=[];
  for (const p of proposals) {
    const source=sources.find(s=>s.id===p?.eventId);
    const operation = p?.operation ?? 'add';
    if(!source || used.has(source.id) || source.text!==p.quote || !kinds.includes(p.kind) || !['add','revise'].includes(operation)
      || (background || operation==='revise') && Object.keys(p).some(key=>!['eventId','quote','kind','scope','content','operation','target'].includes(key))
      || operation==='add' && p.target!==undefined
      || typeof p.content!=='string' || !p.content.trim() || p.content.length>240 || !['room','persona'].includes(p.scope)
      || p.scope !== (source.personaId ? 'persona' : 'room'))throw Error('chat-memory-source');
    const candidate = chatMemorySource(room,scopeKey,{room:room.id,generation:room.generation,scopeKey,messageId:source.messageId,part:source.part,
      personaId:source.personaId,kind:p.kind,scope:p.scope,content:p.content});
    if (operation === 'revise') {
      const target = targets.find(t=>t.id===p.target?.id && t.version===p.target?.version);
      if (!target || !DAILY_CHAT_KINDS.includes(p.kind) || target.kind!==p.kind || !sameDailyAudience(target,source,room)) throw Error('chat-memory-source');
      if (p.content.trim() === target.content) continue;
      if (revised.has(target.id)) throw Error('chat-memory-source');
      revised.add(target.id); candidate.target={id:target.id,version:target.version};
    }
    used.add(source.id);
    candidates.push(candidate);
  }
  return candidates;
}

/** Project only memories backed by the same visible, saved user bubble. */
export function chatBookmarks(room, scopeKey, entries, availableMembers, now, request) {
  if (!room || request && (room.id !== request.room || request.generation !== (room.generation ?? 0)
    || request.scopeKey !== scopeKey || !Number.isSafeInteger(request.part) || request.part < 0 || !request.messageId))
    throw Error('chat-memory-source');
  const byEvent = new Map();
  for (const entry of entries) {
    if (entry.origin !== 'chat' || entry.status !== 'active' || entry.expiresAt != null && entry.expiresAt <= now) continue;
    if (entry.scope !== 'persona' && !(entry.scope === 'session' && entry.sessionId === room.id)
      && !(entry.scope === 'shared' && DAILY_CHAT_KINDS.includes(entry.kind))) continue;
    if (entry.personaId && !(room.memberIds.includes(entry.personaId) && availableMembers.includes(entry.personaId))) continue;
    // Owners can manage a private note on its original group bubble. A private or unknown source
    // must still stay out of a room whose membership expanded after the original message.
    if (entry.scope === 'persona' && chatAudiencePersonaId(room) !== entry.personaId && entry.privateSource !== false) continue;
    for (const evidence of entry.evidence) {
      if (evidence.source !== 'message' || evidence.sessionId !== room.id) continue;
      if (!byEvent.has(evidence.eventId)) byEvent.set(evidence.eventId, []);
      byEvent.get(evidence.eventId).push({entry, evidence});
    }
  }
  const counts = Object.create(null);
  if (!request && !byEvent.size) return counts;
  const seen = new Set(), excluded = new Set((room.excludedReferences ?? []).map(quoteKey));
  for (const head of room.turns) {
    if (seen.has(head.messageId) || request && head.messageId !== request.messageId) continue;
    seen.add(head.messageId);
    if ((head.scopeKey ?? head.contextKey ?? null) !== scopeKey) continue;
    const parts = head.userParts ?? [{id:head.messageId,text:head.user}];
    for (const [index, part] of parts.entries()) {
      if (request && index !== request.part) continue;
      const refs = byEvent.get(`${head.messageId}#${index}`);
      if (!request && !refs) continue;
      const key = quoteKey({kind:'user',roomId:room.id,generation:room.generation ?? 0,messageId:part.id});
      if (!key || excluded.has(key) || !part.text?.trim() || part.text.length > 4000) continue;
      const matches = new Map();
      for (const {entry, evidence} of refs ?? []) {
        if (evidence.generation != null && evidence.generation !== (room.generation ?? 0)) continue;
        if (evidence.at != null && evidence.at !== (part.at ?? head.at)) continue;
        // Older receipts have no generation. In a cleared room match only dated evidence.
        if (evidence.generation == null && evidence.at == null && room.generation > 0) continue;
        if (evidence.complete ? part.text !== evidence.quote : !part.text.includes(evidence.quote)) continue;
        if (!matches.has(entry) || evidence.complete) matches.set(entry, evidence);
      }
      if (request) return Array.from(matches, ([{id,version,kind,scope,personaId,content}, {complete,quote}]) =>
        ({id,version,kind,scope,personaId,content,complete,quote}));
      if (matches.size) counts[part.id] = matches.size;
    }
  }
  if (request) throw Error('chat-memory-source');
  return counts;
}

export function chatMemorySource(room, scopeKey, body) {
  if (!room || room.id !== body.room || !Number.isSafeInteger(body.part) || body.part < 0
    || (body.scopeKey !== undefined && body.scopeKey !== scopeKey)) throw Error('chat-memory-source');
  const head = room.turns.find(t => t.messageId === body.messageId);
  const part = head?.userParts?.[body.part] ?? (!head?.userParts && body.part === 0 && head ? { id: head.messageId } : null);
  const source = part && resolveChatQuote(room, { kind: 'user', roomId: room.id,
    messageId: part.id, generation: body.generation ?? room.generation }, scopeKey);
  if (!source || room.excludedReferences?.some(ref=>quoteKey(ref)===quoteKey(source.ref))) throw Error('chat-memory-source');
  const daily = DAILY_CHAT_KINDS.includes(body.kind);
  if (!daily && !['agreement', 'episode'].includes(body.kind)
    || !['persona', 'room'].includes(body.scope) && !(daily && body.scope === 'shared')) throw Error('invalid-memory-entry');
  if (body.scope === 'persona' && !room.memberIds.includes(body.personaId)) throw Error('chat-memory-member');
  const { start = 0, end = source.text.length } = body;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > source.text.length || end <= start)
    throw Error('chat-memory-source');
  if (daily && (start !== 0 || end !== source.text.length)) throw Error('chat-memory-source');
  const quote = source.text.slice(start, end);
  if (!quote.trim()) throw Error('chat-memory-source');
  let contextRef;
  if(body.includeReply===true){
    const adjacent=room.turns.find(t=>t.messageId===head.messageId && t.phase!=='anchor' && t.status==='ready' && t.assistant?.length);
    const ref=adjacent && {kind:'assistant',roomId:room.id,generation:room.generation??0,turnId:adjacent.id,attemptId:adjacent.attemptId,index:0};
    if(!ref || !resolveChatQuote(room,ref,scopeKey) || room.excludedReferences?.some(r=>quoteKey(r)===quoteKey(ref))) throw Error('chat-memory-source');
    contextRef=ref;
  }
  const at = part.at ?? head.at;
  const visibleEventIds = [...new Set(room.turns.flatMap(turn =>
    (turn.userParts ?? [turn]).map((_, index) => `${turn.messageId}#${index}`)))];
  return {contextRef, visibleEventIds, entry: { kind: body.kind, content: body.content ?? quote, tags:body.tags, occurredAt:body.occurredAt, expiresAt:body.expiresAt,
    ...(body.scope === 'room' ? {scope:'session', sessionId:room.id} : body.scope === 'shared' ? {scope:'shared'}
      : {scope:'persona', personaId:body.personaId, privateSource:(head.memberIdsAtSend?.length ?? 1) <= 1}) },
    evidence: { eventId: `${head.messageId}#${body.part}`, quote, source: 'message',
      complete: start === 0 && end === source.text.length, sessionId: room.id, generation:room.generation ?? 0,
      ...(Number.isSafeInteger(at) && at >= 0 && at <= 253402300799999 ? {at} : {}) } };
}
