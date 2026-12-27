import { randomUUID } from 'node:crypto';
import { selectWorkExcerpt, restoreWorkExcerpt } from './chat-excerpt.js';
import { isChatTurnEnd, PROJECT_SESSION_LIMIT } from './chat-source.js';

export const CONTEXT_LIMITS = Object.freeze({
  sources: 6,
  projects: 300,
  sessions: PROJECT_SESSION_LIMIT,
  notices: 30,
  chars: 8000,
  focusMs: 15000,
  normalMs: 60000,
  leaseMs: 90000
});
const validId = (value) =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200;
const copy = (value) => structuredClone(value);
const fail = (code) => {
  throw Error(code);
};
const seq = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const isTurnState = kind => kind === 'running' || kind === 'ended' || isChatTurnEnd(kind);
const relatedLabels = new Map([['subagent', '子代理会话'], ['side', '旁支会话'], ['rewind', '回溯会话']]);
const projectionEvents = new Set([
  'turn/start',
  'user/message',
  'user-message',
  'assistant/message',
  'turn/end'
]);
const WORK_GOAL_CHARS = 2000;
const MAX_VISIBLE_VIEWERS = 16;
const MAX_RECENT_VIEWERS = 1024;

/** One lazy, read-only workspace for the chat feature. No timers or model calls. */
export function createChatContext({ adapter, now = Date.now, id = randomUUID } = {}) {
  let initialized = false,
    opening,
    disposed = false,
    rootId,
    primarySessionId = null,
    revision = 0;
  let catalog = [],
    catalogAt = -Infinity,
    catalogRead;
  const sources = new Map(),
    reads = new Map(),
    leases = new Map(),
    scores = new Map(),
    touches = new Map();
  const closedViewers = new Map();
  // Attached sources only. An observed event sets a cursor floor; it never starts a read.
  const requiredCursor = new WeakMap();
  const readState = new WeakMap();
  // Raw approved source text is process-local. Snapshots contain bounded excerpts only.
  const reportBodies = new WeakMap();
  const notices = [],
    seen = new Map(),
    controllers = new Set(),
    sourceControllers = new Map();
  const active = () => !disposed && [...leases.values()].some((v) => v.expires > now());
  const score = (key) => {
    const v = scores.get(key);
    return v ? v.score * 2 ** (-(now() - v.at) / 600000) : 0;
  };
  const focus = () => [...scores.keys()].sort((a, b) => score(b) - score(a))[0] ?? null;
  const touch = (sessionId, kind = 'view', viewer = '') => {
    if (!active() || !validId(sessionId)) return;
    const key = sources.get(sessionId)?.projectId ?? adapter.projectForSession?.(sessionId);
    if (!key) return;
    const stamp = viewer + ':' + sessionId + ':' + kind;
    if (now() - (touches.get(stamp) ?? -Infinity) < (kind === 'view' ? 5000 : 1000)) return;
    touches.set(stamp, now());
    if (touches.size > 500) touches.delete(touches.keys().next().value);
    scores.set(key, {
      score: Math.min(30, score(key) + (kind === 'attach' ? 4 : kind === 'message' ? 3 : 1)),
      at: now()
    });
    if (scores.size > 300) scores.delete(scores.keys().next().value);
  };
  const cancelReads = () => {
    for (const ctrl of controllers) ctrl.abort();
    controllers.clear();
  };
  const read = async (task, sourceId) => {
    const ctrl = new AbortController();
    controllers.add(ctrl);
    if (sourceId) sourceControllers.set(sourceId, ctrl);
    const timer = setTimeout(() => ctrl.abort(Error('context-timeout')), 5000);
    timer.unref?.();
    let abort;
    try {
      return await Promise.race([
        Promise.resolve().then(() => {
          ctrl.signal.throwIfAborted();
          return task(ctrl.signal);
        }),
        new Promise((_, reject) => {
          abort = () => reject(Error('context-cancelled'));
          ctrl.signal.addEventListener('abort', abort, { once: true });
          if (ctrl.signal.aborted) abort();
        })
      ]);
    } finally {
      clearTimeout(timer);
      ctrl.signal.removeEventListener('abort', abort);
      controllers.delete(ctrl);
      if (sourceControllers.get(sourceId) === ctrl) sourceControllers.delete(sourceId);
    }
  };
  const listProjects = async (force = false) => {
    if (!active() || (!force && now() - catalogAt < 120000)) return;
    if (catalogRead) {
      if (!force || catalogRead.forced) return catalogRead.pending;
      // A poll already underway can predate the user's workspace change.
      await catalogRead.pending.catch(() => {});
      return listProjects(true);
    }
    const pending = (async () => {
      const result = await read((signal) => adapter.projects(signal));
      if (!active()) return;
      catalog = (Array.isArray(result) ? result : [])
        .filter((p) => validId(p?.id) && typeof p.name === 'string')
        .slice(0, CONTEXT_LIMITS.projects)
        .map((p) => ({ id: p.id, name: p.name.slice(0, 120) }));
      catalogAt = now();
    })().finally(() => {
      catalogRead = undefined;
    });
    catalogRead = { forced: force, pending };
    return pending;
  };
  const refreshSource = (sessionId, force = false) => {
    const current = sources.get(sessionId);
    if (!current || !active()) return Promise.resolve();
    if (reads.has(sessionId)) return reads.get(sessionId);
    const frequency =
      current.projectId && current.projectId === focus() ? CONTEXT_LIMITS.focusMs : CONTEXT_LIMITS.normalMs;
    if (!force && now() - (current.checkedAt ?? -Infinity) < frequency) return Promise.resolve();
    const task = (async () => {
      try {
        const value = await read((signal) => adapter.source(sessionId, signal), sessionId);
        if (!active() || sources.get(sessionId) !== current) return;
        const cursor = seq(value?.cursor) ?? -1;
        if (value && cursor < Math.max(requiredCursor.get(current) ?? -1, current.cursor ?? -1)) {
          readState.set(current, 'update-pending');
          current.error = '工作参考待更新';
          current.checkedAt = now();
          return;
        }
        requiredCursor.delete(current);
        readState.set(current, value ? 'ready' : 'unavailable');
        // Copy only the approved projection; adapters cannot smuggle tool bodies.
        const previous = value?.previousReport ?? value?.summaryPreviousReport;
        const goal = typeof value?.goal === 'string' ? value.goal : '';
        const report = typeof value?.report === 'string' ? value.report : '';
        const previousBody =
          typeof previous?.text === 'string' && previous.text.length
            ? { turn: seq(previous.turn), seq: seq(previous.seq), text: previous.text }
            : null;
        const goalExcerpt = selectWorkExcerpt(goal, WORK_GOAL_CHARS);
        const currentExcerpt = selectWorkExcerpt(report),
          previousExcerpt = previousBody ? selectWorkExcerpt(previousBody.text) : null;
        reportBodies.set(current, {
          goal,
          report,
          previous: previousBody,
          summaryOnlyPrevious: !value?.previousReport
        });
        Object.assign(current, {
          available: !!value,
          name: String(value?.name || '会话 ' + sessionId.slice(0, 8)).slice(0, 120),
          projectId: value?.projectId ?? null,
          cursor,
          turn: seq(value?.turn),
          turnStartSeq: seq(value?.turnStartSeq),
          goalSeq: seq(value?.goalSeq),
          reportSeq: seq(value?.reportSeq),
          turnStatus: isTurnState(value?.turnStatus) ? value.turnStatus : 'unknown',
          reportStatus: report
            ? value.reportStatus === 'final' && value.turnStatus === 'completed'
              ? 'final'
              : 'progress'
            : 'none',
          goal: goalExcerpt.text,
          goalOmitted: goalExcerpt.omitted,
          goalHasAttachments: value?.goalHasAttachments === true,
          report: currentExcerpt.text,
          reportOmitted: currentExcerpt.omitted,
          reportExcerpt: currentExcerpt.excerpt,
          previousReport:
            previousBody && value?.previousReport
              ? {
                  turn: previousBody.turn,
                  seq: previousBody.seq,
                  text: previousExcerpt.text,
                  ...(previousExcerpt.excerpt ? { excerpt: previousExcerpt.excerpt } : {})
                }
              : null,
          previousReportOmitted: !!value?.previousReport && previousExcerpt?.omitted === true,
          running: value?.running === true,
          checkedAt: now(),
          error: ''
        });
      } catch {
        if (active() && sources.get(sessionId) === current) {
          readState.set(current, 'read-failed');
          Object.assign(current, { error: '读取暂未完成', checkedAt: now() });
        }
      }
    })().finally(() => {
      if (reads.get(sessionId) === task) reads.delete(sessionId);
    });
    reads.set(sessionId, task);
    return task;
  };
  const snapshot = () => ({
    initialized,
    id: rootId ?? null,
    revision,
    primarySessionId,
    active: active(),
    projects: copy(catalog),
    sources: [...sources.values()].map((s) => ({
      ...(requiredCursor.has(s)
        ? {
            sessionId: s.sessionId,
            projectId: s.projectId,
            name: s.name,
            available: false,
            error: s.error || '工作参考待更新'
          }
        : copy(s)),
      focused: s.projectId === focus()
    })),
    focusProjectId: focus(),
    notices: notices.map((n) =>
      sources.has(n.sessionId)
        ? { ...n, relatedTo: n.sessionId, attached: true, name: sources.get(n.sessionId).name }
        : { ...n }
    ),
    nextPollMs: CONTEXT_LIMITS.focusMs
  });
  const requireOpen = () => {
    if (!initialized || !active()) fail('context-not-open');
  };
  const requireKey = (key) => {
    requireOpen();
    if (key !== rootId + ':' + revision) fail('chat-context-changed');
  };
  const select = async (sessionId, primary = false) => {
    if (!validId(sessionId)) fail('invalid-context-source');
    if (!sources.has(sessionId)) {
      if (sources.size >= CONTEXT_LIMITS.sources) fail('context-capacity');
      let projectId = null;
      try {
        projectId = adapter.projectForSession?.(sessionId) ?? null;
      } catch {
        /* Registry may still be opening. */
      }
      const source = { sessionId, projectId, name: '正在读取…', available: false };
      sources.set(sessionId, source);
      revision++;
    }
    if (primary || !primarySessionId) {
      if (primarySessionId !== sessionId) revision++;
      primarySessionId = sessionId;
    }
    touch(sessionId, 'attach');
    await refreshSource(sessionId, true);
  };
  return {
    snapshot,
    active,
    touch,
    key: () => (initialized ? rootId + ':' + revision : null),
    // Explicit operations postpone the next poll. Only the same, still
    // visible viewer may extend its lease, never a hidden or expired one.
    renew(viewer, sequence) {
      const lease = leases.get(viewer);
      return !!lease && !disposed && lease.expires > now() && sequence > lease.sequence &&
        this.presence(viewer, true, sequence);
    },
    presence(viewer, visible, sequence = 0) {
      if (!validId(viewer) || !Number.isSafeInteger(sequence) || sequence < 0) fail('invalid-context-viewer');
      const stamp = now();
      for (const map of [leases, closedViewers])
        for (const [key, value] of map) if (value.expires <= stamp) map.delete(key);
      const previous = leases.get(viewer) ?? closedViewers.get(viewer);
      if (
        previous &&
        (sequence < previous.sequence || (sequence === previous.sequence && leases.has(viewer) !== visible))
      )
        return false;
      const wasActive = leases.size > 0;
      // Keep closed sequence numbers through the lease window so an earlier
      // open or poll cannot resurrect that viewer. Only visible viewers occupy
      // the concurrent slots; bound the separate replay history under heavy churn.
      if (
        (!previous && leases.size + closedViewers.size >= MAX_RECENT_VIEWERS) ||
        (visible && !leases.has(viewer) && leases.size >= MAX_VISIBLE_VIEWERS)
      )
        fail('context-viewer-capacity');
      const lease = { sequence, expires: stamp + CONTEXT_LIMITS.leaseMs };
      if (visible) {
        closedViewers.delete(viewer);
        leases.set(viewer, lease);
      } else {
        leases.delete(viewer);
        closedViewers.set(viewer, lease);
      }
      // Events while hidden are deliberately ignored. On resume, don't reuse a still-young
      // snapshot until a visible read has checked what happened in the meantime.
      if (initialized && !wasActive && active())
        for (const s of sources.values()) {
          requiredCursor.set(s, Math.max(s.cursor ?? -1, requiredCursor.get(s) ?? -1));
          s.checkedAt = undefined;
        }
      if (!active()) cancelReads();
      return true;
    },
    async open({ sessionId, selection }) {
      if (disposed) fail('context-closed');
      if (sessionId !== undefined && sessionId !== null && !validId(sessionId))
        fail('invalid-context-source');
      if (
        selection &&
        (!Array.isArray(selection.sessionIds) ||
          selection.sessionIds.length > CONTEXT_LIMITS.sources ||
          !selection.sessionIds.every(validId) ||
          (selection.primarySessionId !== null && !selection.sessionIds.includes(selection.primarySessionId)))
      )
        fail('invalid-context-source');
      if (opening) {
        await opening;
        return snapshot();
      }
      if (!initialized) {
        rootId = 'context:' + id();
        initialized = true;
        opening = (async () => {
          await Promise.allSettled([
            listProjects(),
            ...(selection ? selection.sessionIds : validId(sessionId) ? [sessionId] : []).map((id) =>
              select(id, selection ? selection.primarySessionId === id : true)
            )
          ]);
        })().finally(() => {
          opening = undefined;
        });
        await opening;
      } else await this.refresh();
      return snapshot();
    },
    async refresh(force = false) {
      requireOpen();
      await Promise.allSettled([
        listProjects(force),
        ...[...sources.keys()].map((key) => refreshSource(key, force))
      ]);
      return snapshot();
    },
    selection(key) {
      requireKey(key);
      return {
        key,
        primarySessionId,
        sources: [...sources.values()].map((s) => ({
          id: s.sessionId,
          name: s.name,
          primary: s.sessionId === primarySessionId,
          available: s.available === true && !s.error && !requiredCursor.has(s),
          state:
            readState.get(s) === 'read-failed'
              ? 'read-failed'
              : requiredCursor.has(s) || readState.get(s) === 'update-pending'
                ? 'update-pending'
                : s.error
                  ? 'read-failed'
                  : s.available
                    ? 'ready'
                    : 'unavailable'
        }))
      };
    },
    async prepareCapture(key, { sourceIds } = {}) {
      requireKey(key);
      if (sourceIds !== undefined && (!Array.isArray(sourceIds) || sourceIds.some((id) => !sources.has(id))))
        fail('invalid-context-source');
      await Promise.all(
        [...sources]
          .filter(([id]) => sourceIds === undefined || sourceIds.includes(id))
          .map(async ([sessionId, source]) => {
            const initialFloor = requiredCursor.get(source),
              alreadyReading = reads.has(sessionId);
            await refreshSource(sessionId, initialFloor !== undefined || !source.available || !!source.error);
            requireKey(key);
            // A poll already in flight, or an event during our read, may have left the source
            // behind. Allow one follow-up; an adapter that still lags is omitted by capture.
            if (requiredCursor.has(source) && (alreadyReading || requiredCursor.get(source) !== initialFloor))
              await refreshSource(sessionId, true);
          })
      );
      requireKey(key);
    },
    async sessions(projectId) {
      requireOpen();
      if (!catalog.some((p) => p.id === projectId)) fail('invalid-context-project');
      const values = await read((signal) => adapter.sessions(projectId, signal));
      if (!active()) fail('context-not-open');
      return (values ?? [])
        .filter((v) => validId(v?.sessionId))
        .slice(0, CONTEXT_LIMITS.sessions)
        .map((v) => ({
          sessionId: v.sessionId,
          name: String(v.name || '会话 ' + v.sessionId.slice(0, 8)).slice(0, 120)
        }));
    },
    async attach(sessionId, primary = false, projectId) {
      requireOpen();
      if (projectId !== undefined && (!catalog.some(p => p.id === projectId) ||
        !adapter.hasProjectSession?.(projectId, sessionId))) fail('context-project-changed');
      await select(sessionId, primary);
      return snapshot();
    },
    detach(sessionId) {
      requireOpen();
      if (sources.delete(sessionId)) {
        revision++;
        if (primarySessionId === sessionId) primarySessionId = sources.keys().next().value ?? null;
      }
      sourceControllers.get(sessionId)?.abort();
      reads.delete(sessionId);
      for (let i = notices.length - 1; i >= 0; i--) {
        const n = notices[i];
        if (n.sessionId === sessionId || (n.relatedTo === sessionId && !sources.has(n.sessionId)))
          notices.splice(i, 1);
      }
      return snapshot();
    },
    dismiss(noticeId) {
      requireOpen();
      const entry = notices.find((n) => n.id === noticeId);
      if (entry) entry.read = true;
      return snapshot();
    },
    event(session, event) {
      if (!initialized || !active() || seq(event?.seq) === null || !validId(session?.id)) return;
      const direct = sources.has(session?.id),
        parent = session?.header?.parentSession;
      if (!direct && !sources.has(parent)) return;
      const attached = sources.get(session.id);
      if (attached && projectionEvents.has(event.type) && event.seq > (attached.cursor ?? -1))
        requiredCursor.set(attached, Math.max(event.seq, requiredCursor.get(attached) ?? -1));
      // DSH also dispatches agent/error outside the session log. Use only the
      // committed turn ending for a notice, even if both events are forwarded.
      // Never read an error's message or stack.
      if (event.type !== 'turn/end') return;
      const key = session.id;
      if (event.seq <= (seen.get(key) ?? -1)) return;
      seen.delete(key); // Evict the least recently updated session, not the first one observed.
      seen.set(key, event.seq);
      if (seen.size > 500) seen.delete(seen.keys().next().value);
      const ending = event.data?.reason?.kind;
      notices.push({
        id: key + ':' + event.seq,
        sessionId: key,
        relatedTo: direct ? key : parent,
        // Preserve the existing wire kind for a normally completed turn only.
        kind: ending === 'completed' ? 'report' : isChatTurnEnd(ending) ? ending : 'ended',
        at: now(),
        read: false,
        // A parent link alone does not make this a subagent. Use only DSH's
        // coarse classification, never the unselected session's title.
        name: sources.get(key)?.name || relatedLabels.get(session.header?.origin) || '关联会话',
        attached: direct
      });
      if (notices.length > CONTEXT_LIMITS.notices) notices.shift();
    },
    capture(key, { sourceIds, question, forSummary = false } = {}) {
      requireKey(key);
      if (sourceIds !== undefined && (!Array.isArray(sourceIds) || sourceIds.some((id) => !sources.has(id))))
        fail('invalid-context-source');
      let remaining = forSummary ? 12000 : CONTEXT_LIMITS.chars;
      const values = [...sources.values()]
        .filter((source) => sourceIds === undefined || sourceIds.includes(source.sessionId))
        .sort((a, b) => Number(b.sessionId === primarySessionId) - Number(a.sessionId === primarySessionId));
      const selected = [],
        omitted = [],
        historical = [];
      let availableLeft = values.filter(
        (source) =>
          source.available &&
          !source.error &&
          !requiredCursor.has(source) &&
          !['read-failed', 'update-pending'].includes(readState.get(source))
      ).length;
      for (const source of values) {
        if (readState.get(source) === 'read-failed') {
          omitted.push({ name: source.name, reason: 'read-failed' });
          continue;
        }
        if (requiredCursor.has(source) || readState.get(source) === 'update-pending') {
          omitted.push({ name: source.name, reason: 'update-pending' });
          continue;
        }
        if (!source.available || source.error) {
          omitted.push({ name: source.name, reason: source.error ? 'read-failed' : 'unavailable' });
          continue;
        }
        const bodies = reportBodies.get(source);
        const rawGoal = bodies?.goal ?? source.goal;
        const rawReport = bodies?.report ?? source.report;
        const sourceBudget = remaining - 1000 * --availableLeft;
        const reportReserve = Math.min(rawReport.length, Math.floor(sourceBudget / 2), 1000);
        const goal = selectWorkExcerpt(
          rawGoal,
          Math.min(sourceBudget - reportReserve, WORK_GOAL_CHARS),
          question
        );
        remaining -= goal.text.length;
        const report = selectWorkExcerpt(rawReport, sourceBudget - goal.text.length, question);
        remaining -= report.text.length;
        const entry = {
          sessionId: source.sessionId,
          name: source.name,
          cursor: source.cursor,
          turn: source.turn,
          turnStartSeq: source.turnStartSeq,
          turnStatus: source.turnStatus,
          goal: goal.text,
          goalSeq: source.goalSeq,
          goalHasAttachments: source.goalHasAttachments,
          ...(goal.excerpt ? { goalExcerpt: goal.excerpt } : {}),
          report: report.text,
          reportSeq: source.reportSeq,
          reportStatus: source.reportStatus,
          ...(report.excerpt ? { reportExcerpt: report.excerpt } : {}),
          goalOmitted: goal.omitted,
          reportOmitted: report.omitted,
          previousReportOmitted: false,
          running: source.running,
          readAt: source.checkedAt
        };
        selected.push(entry);
        if (bodies?.previous && (forSummary || !bodies.summaryOnlyPrevious))
          historical.push([entry, bodies.previous]);
      }
      // Historical reference must not crowd a current goal/report off the wire.
      for (const [entry, history] of historical) {
        const report = selectWorkExcerpt(history.text, remaining, question);
        entry.previousReport = {
          turn: history.turn,
          seq: history.seq,
          text: report.text,
          ...(report.excerpt ? { excerpt: report.excerpt } : {})
        };
        entry.previousReportOmitted = report.omitted;
        remaining -= report.text.length;
      }
      return { key, primarySessionId, sources: selected, omitted };
    },
    /** Resolve only the exact recorded fragments from an already-read current source. */
    resolveReference(ref) {
      const source = validId(ref?.sessionId) ? sources.get(ref.sessionId) : null,
        bodies = source && reportBodies.get(source);
      if (
        disposed ||
        !source ||
        !bodies ||
        !source.available ||
        source.error ||
        requiredCursor.has(source) ||
        readState.get(source) !== 'ready' ||
        ['cursor', 'turn', 'goalSeq', 'reportSeq'].some(
          (key) => ref[key] !== null && seq(ref[key]) === null
        ) ||
        seq(source.cursor) !== seq(ref.cursor) ||
        seq(source.turn) !== seq(ref.turn) ||
        seq(source.goalSeq) !== seq(ref.goalSeq) ||
        seq(source.reportSeq) !== seq(ref.reportSeq) ||
        source.reportStatus !== ref.reportStatus
      )
        return null;
      const resolve = (text, excerpt, omitted) => {
        if (excerpt !== undefined) {
          if (omitted !== true) return null;
          return restoreWorkExcerpt(text, excerpt);
        }
        return omitted === true || text.length > 5000 ? null : { text };
      };
      // Older receipts omitted a long goal in full and have no span metadata.
      let goal;
      if (ref.goalExcerpt !== undefined) {
        goal = resolve(bodies.goal, ref.goalExcerpt, ref.goalOmitted)?.text;
        if (goal === undefined || goal.length > WORK_GOAL_CHARS) return null;
      } else {
        if (source.goalOmitted !== (ref.goalOmitted === true)) return null;
        goal = source.goalOmitted ? '' : bodies.goal;
      }
      const report = resolve(bodies.report, ref.reportExcerpt, ref.reportOmitted);
      if (!report) return null;
      let previousReport;
      if (ref.previousReport) {
        const previous = bodies.previous;
        if (
          !previous ||
          typeof ref.previousReport !== 'object' ||
          Array.isArray(ref.previousReport) ||
          ['turn', 'seq'].some(
            (key) => ref.previousReport[key] !== null && seq(ref.previousReport[key]) === null
          ) ||
          seq(ref.previousReport.turn) !== previous.turn ||
          seq(ref.previousReport.seq) !== previous.seq
        )
          return null;
        const selection = resolve(previous.text, ref.previousReport.excerpt, ref.previousReportOmitted);
        if (!selection) return null;
        previousReport = {
          turn: previous.turn,
          seq: previous.seq,
          text: selection.text,
          ...(selection.excerpt ? { excerpt: selection.excerpt } : {})
        };
      }
      return {
        goal,
        report: report.text,
        ...(report.excerpt ? { reportExcerpt: report.excerpt } : {}),
        ...(previousReport ? { previousReport } : {})
      };
    },
    dispose() {
      disposed = true;
      cancelReads();
      leases.clear();
      closedViewers.clear();
      sources.clear();
      notices.length = 0;
    }
  };
}
