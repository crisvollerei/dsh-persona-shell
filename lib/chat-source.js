import { userInput } from './user-text.js';
import { sourceOutputUsable } from './source-report.js';

const folderName = value => typeof value === 'string' && value.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || '未命名项目';
const plain = content => (Array.isArray(content) ? content : []).filter(b => b?.type === 'text' && typeof b.text === 'string').map(b=>b.text).join('\n');
const sequence = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
// DSH allows other plugins to add end reasons. Share the same closed list
// between the work projection and related notices, never the reason payload.
const endings = new Set(['completed', 'blocked', 'aborted', 'error', 'max-tokens', 'interrupted', 'forked']);
export const isChatTurnEnd = kind => endings.has(kind);
export const PROJECT_SESSION_LIMIT = 80;

/** Latest turn/goal and, when useful, the preceding turn's settled report. */
function workProjection(events, cachedName) {
  let current, previous = null, lastClosedTurn = null, cursor = -1, name = cachedName, start = 0;
  // Repeated reads of long-running sessions need only the last two turn spans.
  // Session titles may predate both when there is no cached title.
  let starts = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (cursor < 0 && sequence(event.seq) !== null) cursor = event.seq;
    if (!name && event.type === 'session/title' && typeof event.data?.title === 'string') name = event.data.title;
    if (starts < 2 && event.type === 'turn/start' && ++starts === 2) start = i;
    if (starts === 2 && name && cursor >= 0) break;
  }
  const begin = (turn, marker) => {
    if (current?.ended) lastClosedTurn = current.turn;
    previous = current?.status === 'completed' && current.report && current.lastWasReport
      ? { turn: current.turn, seq: sequence(current.report.seq), text: plain(current.report.data.message.content) } : null;
    current = { turn, startSeq: sequence(marker?.seq), status: marker ? 'running' : 'unknown', ended: false, goal:'', goalSeq:null, report:null, lastWasReport:false };
  };
  for (let i = start; i < events.length; i++) {
    const event = events[i], data = event.data, turn = sequence(data?.turn ?? data?.message?.turn);
    if (event.type === 'turn/start') {
      // Some adapters deliver a numbered user message just before its start.
      if (turn !== null && current?.turn === turn && current.status === 'unknown' && !current.report) {
        current.startSeq = sequence(event.seq); current.status = 'running';
      } else begin(turn, event);
      continue;
    }
    if (current?.status === 'unknown' && current.turn === null && lastClosedTurn !== null && turn !== null && turn <= lastClosedTurn) continue;
    if (event.type === 'user/message' || event.type === 'user-message') {
      const input = userInput(data);
      if (input === null) continue;
      // Committed steering normally has no turn field (the surrounding DSH
      // span owns it). If an adapter supplies one, never attach a late command
      // to a different active span, or reopen its explicitly finished turn.
      if (turn !== null && current?.turn != null) {
        if (current.ended && turn <= current.turn) continue;
        if (!current.ended && turn !== current.turn) {
          if (current.status !== 'unknown' || turn < current.turn) continue;
          begin(turn);
        }
      }
      if (!current || current.ended) begin(turn);
      else if (current.turn === null) current.turn = turn;
      // Steering can add a *new* goal within the same DSH turn. A report that
      // predates this input cannot answer it, even when the turn number matches.
      current.goal = input.text ?? ''; current.goalSeq = sequence(event.seq);
      current.goalHasAttachments = input.hasAttachments; current.report = null; current.lastWasReport = false;
      continue;
    }
    if (event.type !== 'assistant/message' && event.type !== 'turn/end') continue;
    if (!current) begin(turn);
    if (turn !== null && current.turn !== null && turn !== current.turn) continue;
    if (current.turn === null) current.turn = turn;
    if (event.type === 'turn/end') {
      const kind = data?.reason?.kind;
      current.status = isChatTurnEnd(kind) ? kind : 'ended'; current.ended = true;
      // A length stop can leave an apparently valid text block cut mid-condition.
      if (current.status === 'max-tokens') current.report = null;
      continue;
    }
    if (current.ended) continue;
    const content = data?.message?.content;
    current.lastWasReport = sourceOutputUsable(data) && Array.isArray(content)
      && !content.some(b => b?.type === 'tool-call') && content.some(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim());
    if (current.lastWasReport) current.report = event;
  }
  const report = current?.report;
  const reportStatus=!report?'none':current.status==='completed'&&current.lastWasReport?'final':'progress';
  return { name, cursor, turn: current?.turn ?? null, turnStartSeq: current?.startSeq ?? null,
    turnStatus: current?.status ?? 'unknown', goal: current?.goal ?? '', goalSeq: current?.goalSeq ?? null,
    goalHasAttachments: current?.goalHasAttachments === true,
    report: report ? plain(report.data.message.content) : '', reportSeq: sequence(report?.seq),
    reportStatus,
    previousReport: reportStatus==='final'?null:previous,
    summaryPreviousReport: reportStatus==='final'?previous:null };
}
function cachedTitle(ctx, header) {
  if (typeof header?.title === 'string') return header.title;
  const values = ctx.get('sessionProjectionCache')?.cachedSnapshot?.(header)?.values ?? {};
  for (const [key,value] of Object.entries(values)) if (/title/i.test(key)) {
    const title = typeof value === 'string' ? value : value?.title ?? value?.text ?? value?.value?.title;
    if (typeof title === 'string') return title;
  }
}

/** Adapter over registered Workspaces and passive SessionQuery reads, never Agent acquisition or file scanning. */
export function createChatSourceAdapter(ctx) {
  const projects = () => ctx.get('workspaceRegistry')?.list?.() ?? [];
  // 0.4 allows multiple directories per workspace and the same directory in
  // several workspaces. Only the registry knows which one owns the Session.
  const projectFor = (sessionId, cwd) => {
    try {
      const registry = ctx.get('workspaceRegistry');
      if (typeof registry?.resolveBySession === 'function') return registry.resolveBySession(sessionId)?.id ?? null;
      const path = cwd ?? ctx.get('sessions')?.get(sessionId)?.header?.cwd;
      return path ? projects().find(p => p.path === path)?.id ?? null : null;
    } catch { return null; }
  };
  const projectName = project => {
    try {
      if (project.defaultEnvironmentId) {
        const main = ctx.get('workspaceRegistry')?.environments?.mainDirectory?.(project.defaultEnvironmentId);
        if (typeof main === 'string' && main) return folderName(main);
      }
    } catch { /* An environment can still be restoring its directories. */ }
    try { return folderName(project.path); } catch { return '未命名项目'; }
  };
  const metadata = async (sessionId, signal) => {
    signal?.throwIfAborted();
    const live = ctx.get('sessions')?.get(sessionId);
    const stored = live ? undefined : await ctx.get('sessionPersistence')?.stat?.(sessionId, { signal });
    signal?.throwIfAborted(); const header = live?.header ?? stored?.header;
    const liveTitle=live?ctx.get('sessionTitle')?.get?.(live)?.title:undefined;
    return { live, header, name: liveTitle ?? (header ? cachedTitle(ctx,header) : undefined) };
  };
  return {
    async projects(signal) {
      signal?.throwIfAborted();
      // Deliberately do not touch title, sessionIds or persistence for unused projects.
      const catalog = projects().map(p => ({ id:p.id, name:projectName(p) }));
      const counts = new Map(), ordinals = new Map();
      for (const {name} of catalog) counts.set(name, (counts.get(name) ?? 0) + 1);
      for (const item of catalog) if (counts.get(item.name) > 1) {
        const n = (ordinals.get(item.name) ?? 0) + 1;
        ordinals.set(item.name, n);
        item.name = item.name.slice(0, 108) + '（' + n + '）';
      }
      return catalog;
    },
    projectForSession(sessionId) { return projectFor(sessionId); },
    hasProjectSession(projectId, sessionId) {
      // Recheck just the selected registry entry. In older clients an
      // inactive session need not have a loaded header or resolvable cwd.
      const registry = ctx.get('workspaceRegistry');
      if (typeof registry?.resolveBySession === 'function') return projectFor(sessionId) === projectId;
      const ids = projects().find(p => p.id === projectId)?.sessionIds;
      return Array.isArray(ids) && ids.includes(sessionId);
    },
    async sessions(projectId, signal) {
      const project = projects().find(p=>p.id===projectId); if (!project) throw Error('context-project-missing');
      const result=[];
      const ids = project.sessionIds;
      if (!Array.isArray(ids)) return result;
      for (const sessionId of ids) {
        if (typeof sessionId !== 'string' || !sessionId.trim()) continue;
        const { header, name } = await metadata(sessionId,signal);
        if (header?.origin === 'subagent' || header?.parentSession) continue;
        result.push({ sessionId, name: name || '会话 ' + sessionId.slice(0,8) });
        if (result.length === PROJECT_SESSION_LIMIT) break;
      }
      return result;
    },
    async source(sessionId, signal) {
      const { live, header, name } = await metadata(sessionId,signal);
      const query = ctx.get('sessionQuery'); let observation;
      try {
        if (typeof query?.observeSession === 'function') observation = await query.observeSession(sessionId, { signal, projectionMode:'none' });
        signal?.throwIfAborted();
        const events = observation?.events ?? live?.snapshotEvents?.();
        if (!Array.isArray(events)) return null;
        const projection = workProjection(events, name);
        return { ...projection, name:projection.name || '会话 '+sessionId.slice(0,8), projectId:projectFor(sessionId,header?.cwd ?? observation?.header?.cwd),
          running:ctx.get('agents')?.get(sessionId)?.status==='running' };
      } finally { observation?.[Symbol.dispose]?.(); }
    },
  };
}
