import { readRequestBody } from './http-body.js';

// The public sidebar result identifies a Session, never a particular reply.
// Only an explicit lookup in that Session may open a retained final report.
const clean = text => text.normalize('NFC').replaceAll('\0', ' ').replace(/\s+/gu, ' ').trim();
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 200 &&
  id.trim() === id && !/[\u0000-\u001f]|^(?:undefined|null)$/u.test(id);

export function matchedReports(views, sessionId, result, limit) {
  if (result?.sessionId !== sessionId || !Array.isArray(result.items)) throw Error('invalid-session-search');
  const records = new Map();
  for (const hit of result.items.slice(0, limit)) {
    if (hit?.field !== 'response' || !Number.isSafeInteger(hit.seq) || hit.seq < 0 || records.has(hit.seq)
      || typeof hit.snippet !== 'string' || hit.snippet.length > 4096) continue;
    const excerpt = clean(hit.snippet).replace(/^…|…$/gu, '').trim();
    if (!excerpt) continue;
    const { source } = views.read(sessionId, hit.seq);
    if (source?.sessionId !== sessionId || source.seq !== hit.seq || !clean(source.text).includes(excerpt)) continue;
    // The index collapses whitespace and may trim both ends. Do not choose
    // between duplicate paragraphs, or guess where a multi-block match starts.
    const blocks = source.blocks.filter(b => clean(b.text).includes(excerpt));
    const chars = Array.from(excerpt);
    records.set(hit.seq, { seq: hit.seq, hash: source.hash,
      ...(blocks.length === 1 ? { blockId: blocks[0].id } : {}),
      excerpt: chars.length > 160 ? chars.slice(0, 159).join('') + '…' : excerpt });
  }
  return { items: [...records.values()].sort((a,b) => b.seq - a.seq),
    incomplete: result.complete !== true || result.hasMore === true || result.items.length > limit };
}

export function createReportSearch({ service, archived, views, waitWithSignal, sendJson, closing }) {
  const active = new Set();
  return {
    stop() { for (const request of active) request.abort(); },
    async handle(req, res, peerSignal) {
      const reply = (status, value) => {
        if (!res.destroyed && !res.writableEnded && !peerSignal?.aborted) sendJson(res, status, value);
      };
      if (req.method !== 'POST') return reply(405, { error: 'method-not-allowed' });
      const unavailable = () => reply(503, { error: 'report-search-unavailable' });
      const invalid = () => reply(400, { error: 'invalid-report-search' });
      let body;
      try {
        const raw = await readRequestBody(req, 4096);
        if (raw === undefined) return reply(413, { error: 'too-large' });
        body = JSON.parse(raw);
      } catch { return invalid(); }
      const { sessionId, query } = body ?? {};
      if (!validId(sessionId) || typeof query !== 'string' || !query.trim() || query.length > 500
        || query.includes('\0') || Object.keys(body).length !== 2) return invalid();
      if (closing() || peerSignal?.aborted || res.destroyed || active.size >= 4) return unavailable();
      const controller = new AbortController(), { signal } = controller;
      const cancel = () => controller.abort();
      const timeout = setTimeout(cancel, 5000);
      active.add(controller);
      res.once?.('close', cancel);
      peerSignal?.addEventListener('abort', cancel, { once: true });
      try {
        const search = service(), capabilities = search?.capabilities?.();
        if (capabilities?.enabled !== true || typeof search.searchSession !== 'function' || archived(sessionId)) return unavailable();
        const limit = Math.min(64, capabilities.maxLimit);
        if (!Number.isSafeInteger(limit) || limit < 1) return unavailable();
        const result = await waitWithSignal(search.searchSession(
          { sessionId, query: query.trim(), fields: ['response'], limit }, { signal }), signal);
        // Cordis can return a fresh context-bound proxy on every get().
        if (signal.aborted || closing() || service()?.capabilities?.()?.enabled !== true || archived(sessionId)) return unavailable();
        return reply(200, matchedReports(views, sessionId, result, limit));
      } catch { return unavailable(); }
      finally {
        clearTimeout(timeout);
        active.delete(controller);
        res.off?.('close', cancel);
        peerSignal?.removeEventListener('abort', cancel);
      }
    },
  };
}
