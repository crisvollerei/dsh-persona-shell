const id = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
const scopeOf = (turn) => turn.scopeKey ?? turn.contextKey ?? null;

export function quoteRef(value) {
  if (!value || !id(value.roomId)) return null;
  const generation = value.generation ?? 0;
  if (!Number.isSafeInteger(generation) || generation < 0) return null;
  if (value.kind === 'user' && id(value.messageId))
    return { roomId: value.roomId, generation, kind: 'user', messageId: value.messageId };
  if (
    value.kind === 'assistant' &&
    id(value.turnId) &&
    id(value.attemptId) &&
    Number.isSafeInteger(value.index) &&
    value.index >= 0 &&
    value.index < 6
  )
    return {
      roomId: value.roomId,
      generation,
      kind: 'assistant',
      turnId: value.turnId,
      attemptId: value.attemptId,
      index: value.index
    };
  return null;
}
export const quoteKey = (value) => {
  const ref = quoteRef(value);
  return ref ? JSON.stringify(ref) : null;
};

/** Resolve only public, committed room messages. Client-provided authors and text are never evidence. */
export function resolveChatQuote(room, input, scope) {
  const ref = quoteRef(input);
  if (!room || !ref || ref.roomId !== room.id || ref.generation !== (room.generation ?? 0)) return null;
  const turn =
    ref.kind === 'user'
      ? room.turns.find(
          (t) => t.messageId === ref.messageId || t.userParts?.some((p) => p.id === ref.messageId)
        )
      : room.turns.find((t) => t.id === ref.turnId && t.attemptId === ref.attemptId);
  if (!turn || scopeOf(turn) !== scope) return null;
  const text =
    ref.kind === 'user'
      ? turn.userParts?.find((p) => p.id === ref.messageId)?.text ?? turn.user
      : turn.status === 'ready'
        ? turn.assistant[ref.index]
        : undefined;
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) return null;
  return {
    ref,
    author:
      ref.kind === 'user'
        ? { role: 'user', name: '我' }
        : { role: 'assistant', id: turn.recipientId, name: turn.speakerName },
    text
  };
}

/** Public history for the director. Re-check each original bubble before composing the user text. */
export function directorHistory(room, messageId, scope, scene) {
  const groups = new Map();
  for (const turn of room.turns) {
    if (turn.messageId === messageId) continue;
    if (!groups.has(turn.messageId)) groups.set(turn.messageId, []);
    groups.get(turn.messageId).push(turn);
  }
  const excluded = new Set((room.excludedReferences ?? []).map(quoteKey));
  const base = { roomId: room.id, generation: room.generation ?? 0 };
  const active = scene?.transition && scene.relation !== 'fresh'
    ? new Set([scene.focus.messageId, scene.trigger.messageId, scene.transition.trigger.messageId,
      ...scene.activeUserGroups.map(parts => parts[0]?.messageId)])
    : null;
  if (active) {
    const related = new Set([...scene.relatedReplies, scene.transition.reply].filter(Boolean).map(ref => ref.turnId));
    for (const turn of room.turns) if (related.has(turn.id)) active.add(turn.messageId);
  }
  const history = [], visible = new Set();
  function include(ref) {
    const key = quoteKey(ref);
    if (!key || excluded.has(key)) return false;
    visible.add(key);
    return true;
  }
  for (const [groupId, turns] of groups) {
    if (active && !active.has(groupId)) continue;
    const head = turns.find(turn => turn.phase === 'anchor') ?? turns[0];
    const source = head.quote?.ref;
    const quote = source && visible.has(quoteKey(source)) ? resolveChatQuote(room, source, scope) : null;
    const parts = scopeOf(head) === scope ? head.userParts ?? [{ id: groupId, text: head.user }] : [];
    const allowed = parts.filter(part => include({ ...base, kind: 'user', messageId: part.id }));
    const user = allowed.map(part => part.text).join('\n');
    const rows = [];
    for (const turn of turns) {
      if (scopeOf(turn) !== scope) continue;
      const assistant = turn.status === 'ready' ? (turn.assistant ?? []).filter((_, index) =>
        include({ ...base, kind: 'assistant', turnId: turn.id, attemptId: turn.attemptId, index })) : [];
      rows.push({ messageId: groupId, phase: turn.phase, scene: turn.scene, status: turn.status, emittedOrder: turn.emittedOrder,
        recipients: parts.length ? head.recipients : [], recipientId: turn.recipientId, speakerName: turn.speakerName, user, assistant });
    }
    if (!rows.length || (!user && !rows.some(row => row.assistant.length))) continue;
    if (quote && allowed[0]?.id === groupId) rows[0].quote = quote;
    history.push(...rows);
  }
  return history;
}

export function restoredChatQuote(value, roomId) {
  const ref = quoteRef(value?.ref),
    author = value?.author;
  if (
    !ref ||
    ref.roomId !== roomId ||
    typeof value.text !== 'string' ||
    !value.text.trim() ||
    value.text.length > 4000 ||
    !author ||
    !['user', 'assistant'].includes(author.role) ||
    typeof author.name !== 'string' ||
    author.name.length > 80 ||
    (author.role === 'assistant' && !id(author.id)) ||
    author.role !== ref.kind
  )
    return null;
  return {
    ref,
    author:
      author.role === 'user'
        ? { role: 'user', name: '我' }
        : { role: 'assistant', id: author.id, name: author.name },
    text: value.text
  };
}
