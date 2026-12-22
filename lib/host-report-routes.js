import { readRequestBody } from './http-body.js';
import { reportViewIssue } from './report-views.js';
import { detectProseLanguage, preferredReportLanguage } from './report-precision.js';

export function createHostReportRoutes({
  conversationErrors, conversations, conversationState, hydrate, latestSourceSeq, manualReportRow,
  memoryConsolidator, memories, personaFor, getPresets, reportRetryUnavailable, reportViewJobs, reportViews,
  revisionFor, rewrite, rewriteAllowedFor, precisionRewrite, cancelPrecisionRewrite, precisionLanguageMemory, ROUTE, rows, samples,
  saveMemoryMutation, sendJson, sessionRows, setReportRow, settings, getSettingsRestored, getStore,
  getStoreClosing, getStoreState, touch, trackModelTask,
}) {
  return async function handleReportRoutes(req, res, url, path) {
    if (path === ROUTE + '/report-visualization' && (req.method === 'GET' || req.method === 'POST')) {
      let body;
      try {
        if (req.method === 'GET') body = { sessionId: url.searchParams.get('session'), seq: Number(url.searchParams.get('seq') ?? NaN),
          presentation: url.searchParams.get('presentation') ?? undefined };
        else {
          const raw = await readRequestBody(req, 8192);
          if (raw === undefined) throw Error('invalid-report-request');
          body = JSON.parse(raw);
        }
        const id = body?.sessionId, seq = body?.seq;
        if (typeof id !== 'string' || !id.trim() || id.length > 200 || !Number.isSafeInteger(seq) || seq < 0) throw Error('invalid-report-request');
        if (body.presentation !== undefined && !['summary', 'emphasis', 'readable', 'explanation'].includes(body.presentation)) throw Error('invalid-report-request');
        const focusFields = ['question', 'focusRef', 'previousQuestion', 'detail'];
        if (focusFields.some(key => url.searchParams.has(key))) throw Error('invalid-report-request');
        if (req.method === 'GET') { sendJson(res, 200, reportViewJobs.state(id, seq, body.presentation)); return; }
        if (!['generate', 'cancel'].includes(body.action) || typeof body.requestId !== 'string'
          || !body.requestId.trim() || body.requestId.length > 200) throw Error('invalid-report-request');
        if (focusFields.some(key => body[key] !== undefined)
          && (body.action !== 'generate' || body.presentation !== 'explanation')) throw Error('invalid-report-request');
        if (body.thinking !== undefined && (body.action !== 'generate' || !['readable', 'explanation'].includes(body.presentation)
          || body.thinking !== false)) throw Error('invalid-report-request');
        if (body.action === 'cancel') {
          if (body.sourceHash !== undefined && (typeof body.sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(body.sourceHash))) throw Error('invalid-report-request');
          const outcome = reportViewJobs.cancel(body);
          sendJson(res, 200, { ok: true, outcome }); return;
        }
        if (getStoreClosing()) throw Error('report-cancelled');
        if (getStoreState() === 'opening') { sendJson(res, 503, { error: 'storage-not-ready' }); return; }
        if (typeof body.sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(body.sourceHash)
          || (body.regenerate !== undefined && typeof body.regenerate !== 'boolean')) throw Error('invalid-report-request');
        sendJson(res, 200, await reportViewJobs.generate(body));
      } catch (error) {
        const known = /^(report-|invalid-report-)/.test(error?.message ?? ''), code = known ? error.message : 'report-unavailable';
        const status = code === 'invalid-report-request' ? 400
          : ['report-source-changed', 'report-request-conflict', 'report-busy', 'report-cancelled'].includes(code) ? 409
            : ['report-too-long', 'report-invalid-output', 'report-incomplete'].includes(code) ? 422 : 503;
        sendJson(res, status, { error: code, ...(code === 'report-invalid-output' && reportViewIssue(error?.issue)
          ? { issue: reportViewIssue(error.issue) } : {}) });
      }
      return;
    }

    if (path === ROUTE + '/conversation' && req.method === 'GET') {
      const id = url.searchParams.get('session');
      if (!id || id.length > 200) { sendJson(res, 400, { error: 'invalid-session' }); return; }
      sendJson(res, 200, conversationState(id)); return;
    }

    if ([ROUTE + '/conversation', ROUTE + '/feedback'].includes(path) && req.method === 'POST') {
      if (!getSettingsRestored() || !getStore() || getStoreClosing()) { sendJson(res, 503, { error: 'storage-not-ready' }); return; }
      const raw = await readRequestBody(req, 8192);
      if (raw === undefined) { sendJson(res, 413, { error: 'too large' }); return; }
      let body;
      try { body = JSON.parse(raw); } catch { sendJson(res, 400, { error: 'invalid json' }); return; }
      const sessionId = body?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 200) {
        sendJson(res, 400, { error: 'invalid-session' }); return;
      }
      if (path === ROUTE + '/conversation') {
        hydrate(sessionId);
        const latest = Math.max(latestSourceSeq.get(sessionId) ?? -1,
          ...[...sessionRows(sessionId)].map((r) => r.seq));
        try {
          const update = handoffId => conversations.update(sessionId, {...body,handoffId}, { knownPersona: (id) => getPresets().some((p) => p.id === id),
            currentPersonaId: () => personaFor(sessionId).id, latestSeq: latest,
            validHandoff:(id,from,to)=>settings.memory && memories.snapshot().handoffs.some(h=>h.id===id && h.status==='pending' && h.fromPersonaId===from && h.toPersonaId===to && h.sessionId===sessionId)
              && Object.values(conversations.snapshot().sessions).every(s=>s.relay?.handoffId!==id) });
          if (body.action === 'relay' && body.handoff) {
            let card;
            await saveMemoryMutation({action:'create'},{handoff:true, requireEnabled:true,
              applyChange:staged=>card=staged.handoff({action:'create',summary:body.handoff.summary,memoryIds:body.handoff.memoryIds,
                sessionId,fromPersonaId:personaFor(sessionId).id,toPersonaId:body.toPersonaId}), finish:()=>update(card.id)});
          } else await update(body.handoffId);
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'conversation-save-failed';
          sendJson(res, reason.includes('conflict') || reason === 'relay-already-pending' ? 409
            : ['invalid-session', 'invalid-trigger', 'persona-not-found', 'relay-same-persona', 'invalid-conversation-action','invalid-handoff','private-handoff-memory','memory-disabled'].includes(reason) ? 400 : 503,
          { error: reason, conversation: conversationState(sessionId) }); return;
        }
        conversationErrors.delete(sessionId);
        touch(sessionId);
        sendJson(res, 200, conversationState(sessionId)); return;
      }
      hydrate(sessionId);
      const existing=rows.get(`${sessionId}:${body.seq}`);
      let row=existing??manualReportRow(sessionId,body.seq);
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (!row || (!existing&&body.sourceHash!==row.sourceHash) || row.version !== body.version || row.speaker?.id !== body.personaId
        || (body.scope!=='once'&&row.status!=='ready')) {
        sendJson(res, 409, { error: 'report-conflict' }); return;
      }
      if (!content || content.length > 240 || !['once', 'persona', 'session', 'shared'].includes(body.scope)||body.thinking!==undefined&&typeof body.thinking!=='boolean') {
        sendJson(res, 400, { error: 'invalid-feedback' }); return;
      }
      const speaker = getPresets().find((p) => p.id === row.speaker.id);
      if (!speaker) { sendJson(res, 400, { error: 'persona-not-found' }); return; }
      if (body.scope !== 'once') {
        if (!settings.memory) { sendJson(res, 400, { error: 'memory-disabled' }); return; }
        let entry;
        try {
          memoryConsolidator.cancel();
          entry = await saveMemoryMutation({ action: 'add', entry: { kind: 'preference', content, scope: body.scope,
            personaId: body.scope === 'persona' ? speaker.id : null, sessionId: body.scope === 'session' ? sessionId : null } },
          { requireEnabled: true });
        } catch (error) {
          memoryConsolidator.notify();
          sendJson(res, error?.message === 'memory-conflict' ? 409 : 503,
            { error: ['memory-capacity', 'memory-conflict'].includes(error?.message) ? error.message : 'memory-save-failed' }); return;
        }
        memoryConsolidator.notify(); touch(sessionId);
        sendJson(res, 200, { ok: true, entry }); return;
      }
      const unavailable=reportRetryUnavailable(row,sessionId);
      if(unavailable){sendJson(res,['feedback-in-progress','report-incomplete'].includes(unavailable)?409:400,{error:unavailable});return;}
      if(!existing)row=setReportRow(`${sessionId}:${body.seq}`,row);
      row.retrying = true; row.feedbackError = undefined; touch(sessionId);
      const draft = { ...row, status: 'pending', partial: '', processNote: undefined, processUsage: undefined, precision: undefined };
      const retryRevision = revisionFor(sessionId);
      await trackModelTask(rewrite({ sessionId, seq: body.seq, text: row.original, rowOverride: draft, packOverride: speaker, feedback: content, manual:true,thinking:body.thinking!==false }));
      row.retrying = false;
      if (getStoreClosing()) { sendJson(res, 503, { error: 'disposed' }); return; }
      if (rows.get(`${sessionId}:${body.seq}`) !== row || row.version !== body.version
        || (!existing&&reportViews.read(sessionId,body.seq)?.source?.hash!==body.sourceHash)) {
        sendJson(res, 409, { error: 'report-conflict' }); return;
      }
      if (draft.status !== 'ready' || retryRevision !== revisionFor(sessionId)
        || getPresets().find((p) => p.id === speaker.id)?.pack !== speaker.pack) {
        if(draft.reason==='expression-thinking-unavailable'){row.feedbackError='当前模型无法启用思考，原汇报与输入已保留；可更换模型，或关闭本次思考后重试。';touch(sessionId);sendJson(res,422,{error:'feedback-thinking-unavailable'});return;}
        row.feedbackError = '这次调整没有完成，已保留原来的汇报。'; touch(sessionId);
        sendJson(res, 422, { error: 'feedback-rewrite-failed' }); return;
      }
      Object.assign(row, draft, { final: row.final, version: row.version + 1, retrying: false, feedbackError: undefined });
      samples.delete(sessionId); touch(sessionId);
      sendJson(res, 200, { ok: true,version:row.version,personaId:row.speaker.id }); return;
    }

    if (path === ROUTE + '/precision-rewrite' && req.method === 'POST') {
      if (!getSettingsRestored() || !getStore() || getStoreClosing()) { sendJson(res, 503, { error: 'storage-not-ready' }); return; }
      const raw = await readRequestBody(req, 4096);
      if (raw === undefined) { sendJson(res, 413, { error: 'too large' }); return; }
      let body;
      try { body = JSON.parse(raw); } catch { sendJson(res, 400, { error: 'invalid json' }); return; }
      const sessionId = body?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 200 || !Number.isSafeInteger(body?.seq) || body.seq < 0) {
        sendJson(res, 400, { error: 'invalid-precision-request' }); return;
      }
      if (body.requestId !== undefined && (typeof body.requestId !== 'string' || !body.requestId.trim() || body.requestId.length > 200)) {
        sendJson(res, 400, { error: 'invalid-precision-request' }); return;
      }
      if (body.action === 'cancel') {
        const cancelled = cancelPrecisionRewrite(sessionId, body.seq, body.requestId);
        sendJson(res, 200, { ok: true, cancelled }); return;
      }
      if (body.action !== undefined && body.action !== 'run') {
        sendJson(res, 400, { error: 'invalid-precision-request' }); return;
      }
      if (!rewriteAllowedFor(sessionId)) { sendJson(res, 409, { error: 'rewrite-disabled' }); return; }
      hydrate(sessionId);
      const existing = rows.get(`${sessionId}:${body.seq}`);
      let row = existing ?? manualReportRow(sessionId, body.seq);
      if (!row || (!existing && body.sourceHash !== row.sourceHash) || row.version !== body.version || row.speaker?.id !== body.personaId) {
        sendJson(res, 409, { error: 'report-conflict' }); return;
      }
      if (row.final !== true) {
        sendJson(res, 400, { error: 'precision-final-only' }); return;
      }
      const speaker = getPresets().find((p) => p.id === row.speaker.id);
      if (!speaker) { sendJson(res, 400, { error: 'persona-not-found' }); return; }
      const unavailable = reportRetryUnavailable(row, sessionId);
      if (unavailable) {
        sendJson(res, ['feedback-in-progress', 'report-incomplete'].includes(unavailable) ? 409 : 400, { error: unavailable }); return;
      }
      const sourceLanguage = detectProseLanguage(row.original);
      const targetLanguage = preferredReportLanguage({
        pack: speaker.pack,
        memory: precisionLanguageMemory ? precisionLanguageMemory(speaker.id, sessionId) : [],
      });
      if (sourceLanguage === 'unknown' || targetLanguage === 'unknown' || sourceLanguage === targetLanguage) {
        sendJson(res, 400, { error: 'precision-same-language' }); return;
      }
      if (!existing) row = setReportRow(`${sessionId}:${body.seq}`, row);
      row.retrying = true; row.precisionStage = 'rewriting'; row.feedbackError = undefined; touch(sessionId);
      const draft = { ...row, status: 'pending', partial: '', processNote: undefined, processUsage: undefined, precision: undefined };
      const retryRevision = revisionFor(sessionId);
      await trackModelTask(precisionRewrite({
        sessionId,
        seq: body.seq,
        requestId: body.requestId,
        text: row.original,
        rowOverride: draft,
        packOverride: speaker,
        sourceLanguage,
        targetLanguage,
        onStage(stage) {
          if (rows.get(`${sessionId}:${body.seq}`) === row && row.retrying) {
            row.precisionStage = stage;
            touch(sessionId);
          }
        },
      }));
      row.retrying = false;
      row.precisionStage = undefined;
      if (getStoreClosing()) { sendJson(res, 503, { error: 'disposed' }); return; }
      if (!rewriteAllowedFor(sessionId) || draft.reason === 'disabled' || draft.reason === 'session-off') {
        touch(sessionId); sendJson(res, 409, { error: 'rewrite-disabled' }); return;
      }
      if (rows.get(`${sessionId}:${body.seq}`) !== row || row.version !== body.version
        || (!existing && reportViews.read(sessionId, body.seq)?.source?.hash !== body.sourceHash)) {
        sendJson(res, 409, { error: 'report-conflict' }); return;
      }
      if (draft.status !== 'ready' || !draft.precision || retryRevision !== revisionFor(sessionId)
        || getPresets().find((p) => p.id === speaker.id)?.pack !== speaker.pack) {
        const failure = draft.reason;
        if (failure === 'expression-thinking-unavailable') {
          row.feedbackError = '本次高精度转述使用的模型无法启用思考。请在「设置 → 高级 → 高精度转述」中选择支持思考的模型。';
          touch(sessionId); sendJson(res, 422, { error: 'precision-thinking-unavailable' }); return;
        }
        if (failure === 'no-route') {
          row.feedbackError = '未能找到本次高精度转述使用的模型。请检查「设置 → 高级 → 高精度转述」中的选择。';
          touch(sessionId); sendJson(res, 503, { error: 'precision-model-unavailable' }); return;
        }
        if (failure === 'precision-cancelled') {
          row.feedbackError = '已停止高精度转述，原汇报保持不变。';
          touch(sessionId); sendJson(res, 409, { error: 'precision-cancelled' }); return;
        }
        if (failure === 'precision-review-invalid' || failure === 'precision-review-timeout') {
          row.feedbackError = '独立语义审查未完成或格式异常，未采用改写，原汇报已保留。';
          touch(sessionId); sendJson(res, 422, { error: 'precision-review-failed' }); return;
        }
        if (['dropped-marker', 'duplicate-marker', 'unknown-marker', 'invented-fence'].includes(failure)) {
          row.feedbackError = '高精度转述未能完整保留技术字面量，未采用改写，原汇报已保留。';
          touch(sessionId); sendJson(res, 422, { error: 'precision-markers-failed' }); return;
        }
        if (failure === 'precision-timeout' || failure === 'rewrite-timeout') {
          row.feedbackError = '高精度转述等待超时，原汇报已保留，可以稍后重试。';
          touch(sessionId); sendJson(res, 503, { error: 'precision-timeout' }); return;
        }
        row.feedbackError = '这次高精度转述未完成，原汇报已保留。';
        touch(sessionId); sendJson(res, 422, { error: 'precision-rewrite-failed' }); return;
      }
      Object.assign(row, draft, { final: row.final, version: row.version + 1, retrying: false, precisionStage: undefined, feedbackError: undefined });
      samples.delete(sessionId); touch(sessionId);
      sendJson(res, 200, { ok: true, version: row.version, personaId: row.speaker.id, precision: row.precision }); return;
    }
    sendJson(res, 404, { error: 'not found' });
  };
}
