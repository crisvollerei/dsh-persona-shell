export const MEMORY_LIMITS = Object.freeze({ entries: 200, sources: 48, queue: 32, sessions: 500,
  handoffs: 50, operations: 80, content: 240, sourceText: 1000, selected: 5, promptChars: 600,
  chatBackground: 10, chatBackgroundChars: 600 });

export function memoryReferenceLimit(channel) {
  return MEMORY_LIMITS.selected + (channel === 'chat' ? MEMORY_LIMITS.chatBackground : 0);
}
