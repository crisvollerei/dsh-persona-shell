import { readRequestBody } from './http-body.js';

// Only the existing, validated temporary answer may be spoken. The client never supplies speech text.
export function createReportSpeech({ service, jobs, sendJson, waitWithSignal, closing }) {
  let active;
  function selection() {
    const tts = service();
    if (typeof tts?.snapshot !== 'function' || typeof tts.resolve !== 'function' || typeof tts.synthesize !== 'function') return;
    const snapshot = tts.snapshot();
    if (!Array.isArray(snapshot?.providers)) return;
    const p = snapshot.providers.find(p => p?.id === snapshot.selected);
    if (p?.availability?.phase !== 'ready' || !['host-local', 'cloud'].includes(p.location)
      || p.audio?.encoding !== 'pcm-s16le' || !Number.isInteger(p.audio.sampleRate)
      || p.audio.sampleRate < 8000 || p.audio.sampleRate > 96000 || !Number.isSafeInteger(p.maxCharacters) || p.maxCharacters <= 0
      || ![p.name, p.id, p.voice].every(s => typeof s === 'string' && s.length && s.length <= 128)) return;
    const { id, name, location, voice, maxCharacters } = p;
    return { tts, provider: { id, name, location, voice, maxCharacters, sampleRate: p.audio.sampleRate } };
  }
  const stop = () => active?.abort();
  async function handle(req, res) {
    let own, timer, stream;
    const cancel = () => own?.abort();
    try {
      if (req.method === 'GET') return sendJson(res, 200, { provider: closing() ? null : selection()?.provider ?? null });
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'invalid-speech-request' });
      let input;
      try { input = JSON.parse(await readRequestBody(req, 4096)); }
      catch { return sendJson(res, 400, { error: 'invalid-speech-request' }); }
      const current = !closing() && selection();
      if (!current) return sendJson(res, 503, { error: 'speech-unavailable' });
      if (!input || typeof input.requestId !== 'string' || typeof input.sessionId !== 'string' || !Number.isSafeInteger(input.seq)
          || typeof input.sourceHash !== 'string' || input.text !== undefined) return sendJson(res, 400, { error: 'invalid-speech-request' });
      if (active) return sendJson(res, 409, { error: 'speech-busy' });
      const { provider, tts } = current;
      if (!Object.keys(provider).every(k => provider[k] === input.provider?.[k])) throw Error();
      const text = jobs.brief(input);
      if (!text || text.length > provider.maxCharacters || closing() || res.destroyed) throw Error();
      const spec = tts.resolve({ text, voice: provider.voice });
      const info = spec.provider?.info;
      if (info?.id !== provider.id || info.name !== provider.name || info.location !== provider.location || spec.voice !== provider.voice
          || info.audio?.sampleRate !== provider.sampleRate || info.audio.encoding !== 'pcm-s16le' || spec.text !== text) throw Error();
      own = active = new AbortController();
      res.once?.('close', cancel);
      timer = setTimeout(cancel, 45000);
      stream = tts.synthesize(spec, own.signal)[Symbol.asyncIterator]();
      const chunks = [];
      let size = 0;
      for (;;) {
        own.signal.throwIfAborted();
        const { done, value } = await waitWithSignal(stream.next(), own.signal);
        if (done) break;
        if (!(value instanceof Uint8Array) || (size += value.length) > 8 * 1024 * 1024 || chunks.length >= 32768) throw Error();
        if (value.length) chunks.push(Buffer.from(value));
      }
      if (!size || size % 2 || jobs.brief(input) !== text || closing() || own.signal.aborted) throw Error();
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size, 'cache-control': 'no-store' });
      res.end(Buffer.concat(chunks));
    } catch {
      if (!res.destroyed && !res.headersSent) sendJson(res, 503, { error: 'speech-unavailable' });
    } finally {
      clearTimeout(timer);
      res.off?.('close', cancel);
      if (own) {
        cancel();
        if (active === own) active = undefined;
        try { void Promise.resolve(stream?.return?.()).catch(() => {}); } catch { /* provider already stopped */ }
      }
    }
  }
  return { handle, stop };
}
