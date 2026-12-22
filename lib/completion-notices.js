import { randomUUID } from 'node:crypto';
import { hasBuiltinExpressionProfile } from './persona-expression.js';

// Keep the lock-screen copy independent of report text, card prompts and model output.
const voices = new Map([
  ['大肥鱼（默认）', ['叮咚，汇报浮上来啦。快来捞一下？', '这回没摸鱼，汇报给你放好啦。']],
  ['大肥龙', ['这轮收工。汇报放这儿了，你慢慢看。', '本龙来报个信，汇报已经到了。']],
  ['Claude小姐', ['这一轮结束了。汇报已就绪，等你核对。', '汇报到了。结论和细节，留给你慢慢看。']],
  ['鲸鲸（实验性）', ['小肥鱼来报信啦，姐姐的汇报到了！', '叩叩，姐姐的汇报给你送来啦。']],
  ['Gemini', ['好啦，最新一页已经写好，来翻翻看？', '叮！这轮汇报到了，一起来看看吧。']],
]);

function copy(persona, index) {
  const name = Array.from(String(persona.name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()).slice(0, 32).join('');
  const lines = hasBuiltinExpressionProfile(persona.pack, persona) && voices.get(persona.id);
  const title = lines ? name.replace(/（(?:默认|实验性)）$/u, '') : name || '人格套壳';
  const body = lines ? lines[index % lines.length] : '这轮汇报到了，回会话看看吧。';
  return { title, body };
}

/** All clients observe opaque IDs. Only the first client to claim one can display it. */
export function createCompletionNotices({ allowed, personaFor, changed, now = Date.now }) {
  const pending = new Map();
  const lifetime = 30000;
  let index = 0;
  const prune = () => {
    const cutoff = now() - lifetime;
    for (const [id, item] of pending) if (item.at < cutoff) pending.delete(id);
  };
  return {
    publish(sessionId, time, relaySpeaker) {
      if (!allowed(sessionId) || (Number.isFinite(time) && time < now() - lifetime)) return;
      prune();
      if (pending.size >= 32) pending.delete(pending.keys().next().value);
      const id = randomUUID(), item = { sessionId, at: now() };
      pending.set(id, item);
      const complete = persona => {
        prune();
        if (!pending.has(id)) return;
        if (!allowed(sessionId)) { pending.delete(id); return; }
        Object.assign(item, copy(persona, index++));
        changed();
      };
      if (relaySpeaker) void relaySpeaker.then(complete).catch(() => pending.delete(id));
      else complete(personaFor(sessionId));
    },
    snapshot() {
      prune();
      return [...pending.keys()].filter(id => pending.get(id).body);
    },
    claim(id) {
      prune();
      const item = pending.get(id);
      if (!item?.body) return null;
      pending.delete(id);
      const { sessionId, title, body } = item;
      return allowed(sessionId) ? { sessionId, title, body } : null;
    },
    clear(sessionId) {
      for (const [id, item] of pending) if (sessionId === undefined || item.sessionId === sessionId) pending.delete(id);
    },
  };
}
