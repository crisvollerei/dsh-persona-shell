import { randomUUID } from 'node:crypto';
import { hasBuiltinExpressionProfile } from './persona-expression.js';
import { completionIdentifier, hasPrivateLabel } from './completion-summary.js';

// Trusted local copy only. A custom card may name the sender but cannot
// inject instructions, examples or memory into a notification request.
const generic = {
  lines: ['有新回复了。', '这轮有结果了。'],
  style: '语气自然亲切，直接说事。',
};
const voices = new Map([
  ['大肥鱼（默认）', {
    lines: ['鲸鲸回来啦。', '这轮忙完啦，鲸鲸冒个泡。'],
    style: '大肥鱼，像和熟人聊刚替你省了点心的事。先从你用起来的感受讲具体变化，顺嘴捎上结果。没解决就直说卡在哪。语感「现在你能直接打开附件了，检查也过啦。」',
    words: ['鲸鲸'],
  }],
  ['大肥龙', {
    lines: ['这轮收工。', '轮到你看一眼了。'],
    style: '大肥龙，笃定利落。只要有核验结果，必须把它提前单独说完，句号后才讲改动。短句，动词收尾。语感「检查过了。附件打不开的问题，解决了。」',
    words: ['本龙'],
  }],
  ['Claude小姐', {
    lines: ['这轮已经结束了。', '有新回复，您有空时再看。'],
    style: 'Claude小姐，安静周到。有适用范围就用「在…时，」起句，温和地说清现在是什么状态，再接验证或限制。语感「在离线时，附件也可以正常打开了，检查已通过。」',
  }],
  ['鲸鲸（实验性）', {
    lines: ['姐姐那边有新回复啦！', '叩叩，小肥鱼来报个信。'],
    style: '你只替姐姐捎口信，做事的人是姐姐。先提起那件事，停一下再说姐姐做了什么，最后补个短尾巴。语感「附件打不开这事，姐姐给修好了。检查也过啦！」',
    words: ['姐姐'],
  }],
  ['Gemini', {
    lines: ['新的一页写好啦。', '这轮先到这里啦。'],
    style: 'Gemini，明快俏皮。让变化的东西当主角，轻轻拟人，用两个短分句一唱一和。语感「翻页不再卡壳，检查也顺利过关！」',
  }],
]);

// A custom card can influence the tone without putting user-written prompts,
// examples, the card name or the user's preferred address on the wire.
function customVoice(pack) {
  const traits = Array.isArray(pack?.voice) ? pack.voice.filter(s => typeof s === 'string').join(' ') : '';
  const tone = [...new Set(traits.match(/温柔|温和|沉稳|冷静|严谨|简洁|干脆|俏皮|活泼|轻快|甜美|幽默|直率|直白|克制|利落|优雅|细腻|从容|可爱|慵懒|冷淡/gu))].slice(0, 3);
  return tone.length ? { ...generic, style: '语气' + tone.join('、') + '，自然地说给熟人听。' } : generic;
}

function copy(persona, random) {
  const raw = String(persona.name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  // A card can be named after a file or account. Keep ordinary nicknames,
  // but do not use an obvious contact, link, token or path as lock-screen copy.
  const name = completionIdentifier.test(raw) || hasPrivateLabel(raw) || /[\\/@]|https?:|\bsk-|key\s*[:=：]|\d{7,}/iu.test(raw)
    ? '' : Array.from(raw).slice(0, 32).join('');
  const builtin = hasBuiltinExpressionProfile(persona.pack, persona) && voices.get(persona.id);
  const title = (builtin ? name.replace(/（(?:默认|实验性)）$/u, '') : name) || '人格套壳';
  const voice = builtin || customVoice(persona.pack);
  return { title, body: voice.lines[Math.floor(random() * voice.lines.length)], voice };
}

/** The first authorized client with permission wins. No report text or generated copy is queued. */
export function createCompletionNotices({
  allowed, personaFor, changed, summaryEnabled = () => false, generate,
  now = Date.now, random = Math.random, timeoutMs = 5000,
}) {
  const pending = new Map(), active = new Set();
  const lifetime = 30000;
  const prune = () => {
    const cutoff = now() - lifetime;
    for (const [id, item] of pending) if (item.at < cutoff) pending.delete(id);
  };

  async function summarize(item, fallback, disconnected, onReceipt) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const job = { sessionId: item.sessionId, personaId: item.personaId, abort };
    active.add(job);
    disconnected?.addEventListener('abort', abort, { once: true });
    let timedOut = false, dispatched = false;
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
    try {
      // Bound even a provider that ignores AbortSignal. A rejected or stalled
      // summary must never cost the owner the existing local reminder.
      let result;
      try {
        const cancelled = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(), { once: true }));
        const onDispatch = () => { dispatched = true; };
        result = await Promise.race([cancelled, generate(item.sessionId, item.seq, item.voice, controller.signal, onDispatch)]);
      } catch { /* keep the preset */ }
      if (disconnected?.aborted || !active.has(job) || !allowed(item.sessionId)) return null;
      if (!summaryEnabled() || (controller.signal.aborted && !timedOut)) return fallback;
      const outcome = timedOut ? 'timeout' : result?.outcome ?? 'error';
      onReceipt?.({ outcome, dispatched });
      return outcome === 'generated' && result?.body ? { ...fallback, body: result.body } : fallback;
    } finally {
      clearTimeout(timer);
      disconnected?.removeEventListener('abort', abort);
      active.delete(job);
      abort();
    }
  }

  return {
    publish(sessionId, time, relaySpeaker, seq) {
      if (!allowed(sessionId) || (Number.isFinite(time) && time < now() - lifetime)) return;
      prune();
      if (pending.size >= 32) pending.delete(pending.keys().next().value);
      const id = randomUUID(), item = { sessionId, at: now(), seq, summary: summaryEnabled() && Number.isSafeInteger(seq) };
      pending.set(id, item);
      const complete = persona => {
        prune();
        if (!pending.has(id)) return;
        if (!allowed(sessionId) || item.revoked?.has(persona.id)) { pending.delete(id); return; }
        Object.assign(item, { personaId: persona.id }, copy(persona, random));
        changed();
      };
      if (relaySpeaker) void relaySpeaker.then(complete).catch(() => pending.delete(id));
      else complete(personaFor(sessionId));
    },
    snapshot() {
      prune();
      return [...pending.keys()].filter(id => pending.get(id).body);
    },
    claim(id, { summary = false, signal, onReceipt } = {}) {
      prune();
      const item = pending.get(id);
      if (!item?.body || signal?.aborted) return null;
      // Consume before any await. A second claim, retry or stale frame cannot
      // start another call, even while the first owner waits for the model.
      pending.delete(id);
      const { sessionId, title, body } = item;
      if (!allowed(sessionId)) return null;
      const fallback = { sessionId, title, body };
      if (!summary || !item.summary || !summaryEnabled()) return fallback;
      if (!generate || active.size >= 4) {
        onReceipt?.({ outcome: generate ? 'busy' : 'unavailable', dispatched: false });
        return fallback;
      }
      return summarize(item, fallback, signal, onReceipt);
    },
    usePresets() {
      for (const item of pending.values()) item.summary = false;
      for (const job of active) job.abort();
    },
    cancelPersona(personaId) {
      for (const [id, item] of pending) {
        // A handoff can still be waiting for storage when the card is deleted.
        if (!item.body) (item.revoked ??= new Set()).add(personaId);
        else if (item.personaId === personaId) pending.delete(id);
      }
      for (const job of active) if (job.personaId === personaId) {
        active.delete(job);
        job.abort();
      }
    },
    clear(sessionId) {
      for (const [id, item] of pending) if (sessionId === undefined || item.sessionId === sessionId) pending.delete(id);
      for (const job of active) if (sessionId === undefined || job.sessionId === sessionId) {
        active.delete(job);
        job.abort();
      }
    },
  };
}
