window.__ModuleLoader__.load({
  id: 'dsh-persona-shell',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    let flushChatSync;
    try { flushChatSync=require('react-dom').flushSync; } catch { /* Older clients settle surface changes without snapshots. */ }
    let createChatRoot;
    try { createChatRoot = require('react-dom/client').createRoot; } catch {
      try { createChatRoot = require('react-dom').createRoot; } catch { /* The chat entry explains unsupported hosts. */ }
    }
    /** Run before paint when the shell's React provides it (the test mock does not). */
    const useLayoutEffect = typeof React.useLayoutEffect === 'function' ? React.useLayoutEffect : React.useEffect;

    const ROUTE = '/persona-shell';

    // BEGIN GENERATED STATE TRANSPORT
    function createRemoteContract() {
  const boundedString = (value, max) => {
    if (typeof value !== 'string' || value.length > max) throw new TypeError('Invalid state subscription');
    return value;
  };
  const codec = (name, parse) => ({ mode: 'strict', typeSymbol: `persona-shell#${name}`, create: () => ({ parse }) });
  const session = codec('SessionKey', (value) => boundedString(value, 200));
  const view = codec('ViewLease', (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some((key) => !['viewer', 'revision', 'visible'].includes(key))
      || typeof value.visible !== 'boolean' || !Number.isSafeInteger(value.revision) || value.revision < 0
      || boundedString(value.viewer, 100) === '') throw new TypeError('Invalid view lease');
    return value;
  });
  const frame = codec('StateFrame', (value) => {
    if (!value || !['snapshot', 'delta'].includes(value.type)
      || typeof value.instanceId !== 'string' || !value.instanceId
      || !Number.isSafeInteger(value.rev) || value.rev < 0) throw new TypeError('Invalid state frame');
    return value;
  });
  return {
    package: 'dsh-persona-shell',
    descriptors: [{
      id: 'dsh-persona-shell#personaShell/observe', service: 'personaShell', namespace: 'personaShell',
      method: 'observe', mode: 'stream', invocation: { kind: 'direct' },
      parameters: [{ name: 'key', wire: 'key', source: 'json', codec: session }],
      cancellation: { parameter: 'signal' }, uplink: { codec: view }, result: frame,
    }],
  };
}

    function createClientTransport({ remote, SnapshotStream, CarrierError, contribution, onState, onStatus,
  nextRequest, viewer, bindRemote, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const entries = new Map();
  const pendingCloses = new Set();
  const compatibility = new Set(['gateway/definition-unavailable', 'gateway/invocation-unavailable',
    'gateway/method-unavailable', 'gateway/service-unavailable', 'gateway/interactions-forbidden']);
  let stopped = false;
  let mounted = false;
  let mounting;
  let unmount;
  let unbind;
  let boundRemote = remote;
  let leaseTimer;
  let view;

  const status = (entry, value, error) => {
    if (entry.status === value && error === undefined) return;
    entry.status = value;
    onStatus(entry.key, value, error);
  };
  const trackClose = (promise) => {
    const task = Promise.resolve(promise).catch(() => {});
    pendingCloses.add(task);
    void task.finally(() => pendingCloses.delete(task));
    return task;
  };
  const close = (entry) => {
    clearTimer(entry.deadline);
    entry.token = undefined;
    const stream = entry.stream;
    entry.stream = undefined;
    entry.handle = undefined;
    return stream ? trackClose(stream.dispose()) : Promise.resolve();
  };
  const sendView = (entry) => {
    if (!entry.handle || entry.key === '') return;
    const visible = view?.visible === true && view.sessionId === entry.key;
    try { entry.handle.send({ viewer, revision: view?.revision ?? 0, visible }); } catch { /* generation is closing */ }
  };
  const scheduleLease = () => {
    clearTimer(leaseTimer);
    leaseTimer = undefined;
    if (stopped || view?.visible !== true) return;
    const entry = entries.get(view.sessionId);
    if (!entry?.handle) return;
    leaseTimer = setTimer(() => { sendView(entry); scheduleLease(); }, 15000);
  };

  function open(entry) {
    if (stopped || !mounted || !entry.count || entry.stream) return;
    const token = {};
    entry.token = token;
    const current = () => !stopped && entry.token === token && entries.get(entry.key) === entry;
    status(entry, 'starting');
    let baseline;
    let request;
    const failed = (error) => {
      if (!current()) return;
      const carrier = error instanceof CarrierError || error?.cause instanceof CarrierError;
      const fallback = compatibility.has(error?.code) || carrier || error?.code === 'persona-shell/stream-timeout';
      // Auth/business/protocol failures remain visible diagnostics, not compatibility probes.
      status(entry, fallback ? 'fallback' : 'blocked', error);
      void close(entry);
      scheduleLease();
    };
    const publish = (frame, snapshot) => {
      if (!current()) return;
      contribution.descriptors[0].result.create().parse(frame);
      if (!frame.settings || typeof frame.settings !== 'object') throw new Error('Missing state settings');
      if (snapshot) {
        if (!Array.isArray(frame.rows)) throw new Error('Missing state baseline');
        baseline = { ...frame };
      } else {
        if (!baseline || baseline.instanceId !== frame.instanceId || baseline.rev !== frame.baseRev
          || frame.rev < baseline.rev || !Array.isArray(frame.upsert) || !Array.isArray(frame.removed)) {
          throw new Error('State delta does not follow its baseline');
        }
        const rows = new Map(baseline.rows.map((row) => [row.seq, row]));
        for (const seq of frame.removed) rows.delete(seq);
        for (const row of frame.upsert) rows.set(row.seq, row);
        baseline = { ...frame, rows: [...rows.values()].sort((a, b) => a.seq - b.seq) };
      }
      if (onState(entry.key, baseline, request) === false) return;
      clearTimer(entry.deadline);
      status(entry, 'ready');
    };
    const logical = remote.$stream({ name: `persona-shell:${entry.key || 'control'}`,
      open(signal) {
        request = nextRequest();
        baseline = undefined;
        const handle = boundRemote.personaShell.observe(entry.key, signal);
        entry.handle = handle;
        signal.addEventListener('abort', () => {
          if (entry.handle === handle) { entry.handle = undefined; scheduleLease(); }
        }, { once: true });
        sendView(entry); scheduleLease();
        return handle;
      },
      ended: () => new CarrierError('Persona Shell state stream ended'),
    });
    entry.stream = new SnapshotStream(logical, {
      name: 'persona-shell', isSnapshot: (frame) => frame?.type === 'snapshot',
      replace: (frame) => publish(frame, true), update: (frame) => publish(frame, false), failed,
    });
    entry.deadline = setTimer(() => {
      const error = Object.assign(new Error('State stream did not open'), { code: 'persona-shell/stream-timeout' });
      failed(error);
    }, 10000);
    entry.stream.start();
  }

  return {
    start() {
      return mounting ??= (async () => {
        try {
          unmount = await remote.$mount(contribution);
          if (stopped) return;
          const bind = (value) => {
            if (stopped) return;
            boundRemote = value;
            mounted = value !== undefined;
            for (const entry of entries.values()) {
              if (mounted) open(entry);
              else { void close(entry); status(entry, 'fallback'); }
            }
          };
          if (bindRemote) unbind = bindRemote(bind);
          else bind(remote);
        } catch (error) {
          if (!stopped) for (const entry of entries.values()) status(entry, 'fallback', error);
        }
      })();
    },
    subscribe(key) {
      let entry = entries.get(key);
      if (!entry) { entry = { key, count: 0, status: 'fallback' }; entries.set(key, entry); }
      entry.count += 1;
      open(entry);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--entry.count > 0) return;
        entries.delete(key);
        void close(entry);
        scheduleLease();
      };
    },
    status: (key) => entries.get(key)?.status ?? 'fallback',
    setView(value) {
      view = value;
      for (const entry of entries.values()) sendView(entry);
      scheduleLease();
    },
    restart() {
      for (const entry of entries.values()) {
        if (!entry.stream && entry.status !== 'blocked') open(entry);
      }
    },
    async dispose() {
      stopped = true;
      clearTimer(leaseTimer);
      await Promise.all([...entries.values()].map(close));
      entries.clear();
      await Promise.all([...pendingCloses]);
      await mounting;
      const withdraw = unbind;
      unbind = undefined;
      await withdraw?.();
      const release = unmount;
      unmount = undefined;
      await release?.();
    },
  };
}
    // END GENERATED STATE TRANSPORT

    // BEGIN GENERATED REPORT READING
    function createReportReadingPlan(source, result) {
  const empty = { sourceHash: typeof source?.hash === 'string' ? source.hash : null, entries: [], navigation: [] };
  if (!source || typeof source.text !== 'string' || source.text.length > 24000 || !/^[a-f0-9]{64}$/.test(source.hash ?? '')
    || !Array.isArray(source.blocks) || source.blocks.length > 256 || !Array.isArray(source.caveatRefs)) return empty;
  const ids = new Set(), blocks = [];
  let offset = 0;
  for (const block of source.blocks) {
    if (!block || typeof block.id !== 'string' || !block.id || ids.has(block.id) || typeof block.text !== 'string'
      || !['text', 'code'].includes(block.kind)) return empty;
    ids.add(block.id); blocks.push({ ...block, start: offset, end: offset + block.text.length }); offset += block.text.length;
  }
  if (blocks.map(block => block.text).join('') !== source.text) return empty;
  const roles = new Set(['result', 'risk', 'decision', 'evidence', 'next', 'detail']);
  const plain = value => value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const validReading = value => plain(value) && Object.keys(value).every(key => ['blockId', 'role', 'importance', 'relatedRefs'].includes(key))
    && ids.has(value.blockId) && roles.has(value.role) && [1, 2, 3].includes(value.importance) && Array.isArray(value.relatedRefs)
    && value.relatedRefs.length <= 16 && value.relatedRefs.every(ref => typeof ref === 'string' && ids.has(ref));
  const reading = new Map(), repeated = new Set();
  if (result?.schemaVersion === 2 && Array.isArray(result.reading) && result.reading.length <= 256) {
    for (const value of result.reading) {
      if (plain(value) && ids.has(value.blockId)) {
        if (reading.has(value.blockId) || repeated.has(value.blockId)) { reading.delete(value.blockId); repeated.add(value.blockId); continue; }
        if (validReading(value)) reading.set(value.blockId, value);
        else repeated.add(value.blockId);
      }
    }
  }
  const byId = new Map(blocks.map(block => [block.id, block])), marked = new Map();
  const annotationRoles = { conclusion: 'result', risk: 'risk', evidence: 'evidence', next: 'next' };
  const roleOrder = { risk: 0, decision: 1, result: 2, next: 3, evidence: 4 };
  for (const value of result?.schemaVersion === 2 && Array.isArray(result.annotations) ? result.annotations.slice(0, 72) : []) {
    const block = byId.get(value?.blockId), role = annotationRoles[value?.kind], quote = value?.quote;
    if (!block || block.kind === 'code' || !role || typeof quote !== 'string' || quote.length < 4 || ![1, 2, 3].includes(value.importance)) continue;
    const at = source.text.indexOf(quote);
    if (at < block.start || at + quote.length > block.end || source.text.indexOf(quote, at + 1) !== -1
      || (value.start !== undefined && value.start !== at) || (value.end !== undefined && value.end !== at + quote.length)) continue;
    const previous = marked.get(block.id);
    if (!previous || roleOrder[role] < roleOrder[previous.role]) marked.set(block.id, { role, importance: value.importance });
  }
  const caveats = new Set(source.caveatRefs.filter(id => ids.has(id)));
  // These are keep guards, not assertions that a failure occurred or a decision is still pending.
  // Match actual conditions and polarity phrases, not individual Chinese
  // characters in neutral words such as 不同、未来、需求、无缝 or 刚才.
  const condition = /风险|限制|注意|尚未|必须|需要|仅(?:在|限|有|供|当|对|用于|支持|适用|涉及|提供|处理|完成|修改|包含|保留|允许|执行|验证|测试|覆盖|表示|代表|说明|进行|使用|本|这|仅)|只有|除非|否则|前提|条件|依赖|仍(?:需|未|不)|可能|失败|警告|建议|后续|下一步|手动|人工|审批|批准|确保|以免|避免|直到|才(?:能|可|会|算|允许|执行|生效)|取决于|是否|要不要|选哪|哪个方案|以上|以下|至少|至多|大于|小于|[<>]=|[≥≤]|(?:^|[，。；：\s])若|如果|假如|假设|在[^。\n]{0,60}(?:环境|范围|平台|版本)|(?:当|等到|一旦)[^。\n]{0,80}(?:时|后|才|再)|(?:完成|成功|确认|通过|满足|就绪|重启|恢复|加载|连接|保存|读取|安装|生成|结束|打开|更新|迁移|启动|登录)[^。\n]{0,12}(?:后|前|时)(?:才|再|可|能|需|会|不|请|应|执行|重试|继续)|待(?:确认|验证|测试|处理|完善|实现|检查|审批|批准|发布|接入|用户|修复|解决|完成|补充|部署)|需(?:确认|提供|保证|满足|先|等|由|用|在|获|重|手动|另行|核对|通过|准备|安装)|\b(?:if|unless|only|except|without|not|never|must|should|required?|requires?|assuming|depends?|dependent|cannot|pending|unverified|untested|unknown|may|might|risk|limitation|caveat|prerequisite|warning|failed|failure|remaining|missing)\b/iu;
  const polarity = /不(?:能|可|得|允许|支持|建议|保证|触发|影响|适用|包含|涉及|兼容|自动|覆盖|通过|会|生效|提交|推送|部署|执行|再|用|必)|未(?:经|能|通过|完成|执行|启用|发布|部署|提交|安装|验证|测试|检查|接入|覆盖|处理|解决|生效|应用|迁移)|无(?:法|效|权限|证据|数据|记录|结果|输出|需)|没(?:有|能|通过|完成|执行|生效)|仍(?:要|会|需|未|不|待)|需签名|仅接受/u;
  const englishCondition = /\b(?:no|none|provided|until|when|whenever|once|before|after)\b|\b(?:subject\s+to|as\s+long\s+as|depending\s+on|in\s+case|on\s+condition|in\s+the\s+event|at\s+least|at\s+most|no\s+(?:more|less)\s+than|or\s+(?:higher|lower|above|below|newer|older))\b|\b(?:can|won|shouldn|isn|wasn)['’]t\b/iu;
  const riskSignal = /风险|限制|尚未|未验证|未测试|未覆盖|未上线|待验证|不支持|无法|不保证|前提|仅在|只有|除非|否则|必须|取决于|失败|警告|至少|至多|以上|以下|[<>]=|[≥≤]|如果|假如|假设|在[^。\n]{0,100}(?:环境|范围|平台|版本)[^。\n]{0,40}才|\b(?:risk|limitations?|caveats?|prerequisites?|warnings?|failed|failure|unverified|untested|unsupported|unavailable|cannot|unless|only|assuming|depends?|requires?)\b|\bnot\s+(?:yet\s+)?(?:supported|tested|verified|covered|guaranteed)\b/iu;
  const completedDecision = /无需|不需|不用|不必|已(?:经)?确认|确认(?:完成|通过)|\balready\s+(?:confirmed|approved|decided)|\bno\s+(?:confirmation|approval|decision)\s+(?:is\s+)?(?:needed|required)|\bdoes\s+not\s+require\b/iu;
  const decision = /(?:请|需要|需|等待|待)[^。\n]{0,24}(?:你|用户)[^。\n]{0,24}(?:确认|决定|选择|批准)|(?:请|需要|需|待)(?:确认|决定|选择|批准)|\b(?:please\s+confirm|your\s+(?:decision|approval)|awaiting\s+(?:your\s+)?(?:confirmation|approval)|choose\s+(?:between|one)|decide\s+whether|approval\s+required)\b/iu;
  const riskHeading = /风险|限制|前提|条件|注意|边界|兼容|提醒|未完成|未验证|待验证|待确认|待办|运行环境|系统要求|适用范围|支持范围|使用条件|\b(?:risk|limitations?|caveats?|warnings?|prerequisites?|known\s+issues|remaining|pending|todo|open\s+questions|system\s+requirements|supported\s+platforms|environment)\b/iu;
  const continuation = /^(?:但|不过|然而|否则|其中|同时|另外|此外|上述|前述|该项|这项|此项|相应|适用|部署|上线|使用|满足|前提|only\b|however\b|otherwise\b|provided\b|subject\b)/iu;
  const headingStack = [];
  const protectedRefs = new Set();
  for (const value of reading.values()) for (const ref of value.relatedRefs) protectedRefs.add(ref);
  // Only a whole, simple paragraph can map to one native <p>. Complex Markdown stays visible.
  const paragraphText = block => {
    if (block.kind !== 'text') return null;
    const original = block.text.replace(/\r\n?/g, '\n');
    if (/^(?: {4}|\t)\S/mu.test(original)) return null;
    let text = original.trim();
    if (!/[!\\`]/u.test(text) && !/^\[[^\]]+\]\([^)]*\)$/u.test(text)) {
      // The native paragraph's textContent contains the label, not the URL.
      // Any unmatched Markdown delimiters still leave the entire block visible.
      text = text.replace(/\[([^\[\]\n]+)\]\(https?:\/\/[^\s()<>\[\]]+\)/gu, '$1');
    }
    if (!text || /\n\s*\n/u.test(text) || /^ {0,3}(?:#{1,6}[ \t]|>|[-+*][ \t]|\d+[.)][ \t]|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$)/mu.test(text)
      || /^(?: {4}|\t)/mu.test(text) || /[|<>\[\]\\$\uE000\uE001]/u.test(text)
      || /&(?:#[xX][\da-f]+|#\d+|[a-z][a-z\d]+);/iu.test(text) || /\n {0,3}(?:=+|-+)[ \t]*$/u.test(text)) return null;
    const code = [];
    text = text.replace(/`([^`\n]+)`/gu, (_, value) => {
      const literal = value.startsWith(' ') && value.endsWith(' ') && value.trim() ? value.slice(1, -1) : value;
      code.push(literal); return '\uE000' + (code.length - 1) + '\uE001';
    });
    text = text.replace(/\*\*([^*\n]+)\*\*/gu, '$1').replace(/__([^_\n]+)__/gu, '$1')
      .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/gu, '$1').replace(/(?<!_)_([^_\n]+)_(?!_)/gu, '$1');
    if (/[*_`~]/u.test(text)) return null;
    return text.replace(/\uE000(\d+)\uE001/gu, (_, index) => code[Number(index)]).replace(/\s+/gu, ' ').trim();
  };
  const entries = blocks.map(block => {
    const raw = block.text.trim(), lines = raw.split(/\r?\n/u);
    let heading = false;
    if (block.kind === 'text') for (let index = 0; index < lines.length; index++) {
      const atx = /^ {0,3}(#{1,6})[ \t]+(.*)$/u.exec(lines[index]);
      const setext = index + 1 < lines.length && /^ {0,3}(=+|-+)[ \t]*$/u.exec(lines[index + 1]);
      if (!atx && !setext) continue;
      heading = true;
      const level = atx ? atx[1].length : setext[1][0] === '=' ? 1 : 2;
      const text = atx ? atx[2] : lines[index];
      while (headingStack.length && headingStack.at(-1).level >= level) headingStack.pop();
      headingStack.push({ level, guarded: riskHeading.test(text) });
      if (setext) index++;
    }
    const chosen = reading.get(block.id), annotation = marked.get(block.id);
    const localDecision = block.kind === 'text' && !completedDecision.test(raw) && decision.test(raw);
    const localCondition = block.kind === 'text' && (caveats.has(block.id) || condition.test(raw) || polarity.test(raw) || englishCondition.test(raw) || completedDecision.test(raw));
    const localRisk = block.kind === 'text' && riskSignal.test(raw);
    const guardedSection = headingStack.some(value => value.guarded);
    let role = block.kind === 'code' ? 'unknown' : localDecision ? 'decision' : localRisk || guardedSection ? 'risk'
      : annotation?.role ?? chosen?.role ?? 'unknown';
    if (role === 'decision' && completedDecision.test(raw)) role = 'unknown';
    const importance = Math.min(chosen?.importance ?? 3, annotation?.importance ?? 3,
      localCondition || localDecision || guardedSection ? 1 : 3);
    const matchText = paragraphText(block);
    const reason = localDecision ? 'decision' : localRisk || guardedSection ? 'risk' : localCondition ? 'condition'
      : protectedRefs.has(block.id) ? 'related-context' : annotation ? 'marked' : heading || matchText === null ? 'structure'
        : !chosen ? 'unknown' : chosen.role !== 'detail' || chosen.importance !== 3 ? 'important' : 'detail';
    const foldable = reason === 'detail' && role === 'detail' && importance === 3;
    return { blockId: block.id, start: block.start, end: block.end, role, importance, keep: !foldable, foldable, matchText, reason };
  });
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!entry.foldable || !continuation.test(blocks[index].text.trim())) continue;
    if ([entries[index - 1], entries[index + 1]].some(other => other && ['result', 'risk', 'decision', 'evidence', 'next'].includes(other.role))) {
      Object.assign(entry, { keep: true, foldable: false, reason: 'adjacent-context' });
    }
  }
  const matches = new Map();
  for (const entry of entries) if (entry.matchText) matches.set(entry.matchText, (matches.get(entry.matchText) ?? 0) + 1);
  for (const entry of entries) if (entry.foldable && matches.get(entry.matchText) > 1)
    Object.assign(entry, { keep: true, foldable: false, reason: 'ambiguous-paragraph' });
  const opening = entries.find(entry => entry.matchText !== null);
  if (opening?.foldable) Object.assign(opening, { keep: true, foldable: false, reason: 'opening-context' });
  const navigation = entries.filter(entry => ['result', 'risk', 'decision', 'evidence', 'next'].includes(entry.role)).map(entry => ({
    kind: entry.role, blockId: entry.blockId,
    label: (entry.matchText ?? byId.get(entry.blockId).text.trim().replace(/^ {0,3}#{1,6}[ \t]+/u, '')).slice(0, 96),
  }));
  return { sourceHash: source.hash, entries, navigation };
}
    // END GENERATED REPORT READING

    // BEGIN GENERATED REPORT THEME
    function createReportTheme(theme = 'system', appearance = 'light') {
  const id = ['system', 'catppuccin', 'nord', 'rosepine'].includes(theme) ? theme : 'system';
  const mode = appearance === 'dark' ? 'dark' : 'light';
  if (id === 'system') return {
    id, appearance: mode, name: '跟随 DSH', flavour: mode === 'dark' ? '深色' : '浅色', adapted: false,
    vars: {
      '--rr-bg': 'var(--dsw-alias-bg-layer-1,#fff)',
      '--rr-soft': 'var(--dsw-alias-bg-layer-2,#f5f7fa)',
      '--rr-ink': 'var(--dsw-alias-label-primary,#243244)',
      '--rr-muted': 'var(--dsw-alias-label-secondary,#687788)',
      '--rr-border': 'var(--dsw-alias-border-l1,#dce3eb)',
      '--rr-accent': 'var(--dsw-alias-brand-primary,#436cba)',
      '--rr-on-accent': 'var(--dsw-alias-label-primary-foreground,var(--dsw-alias-label-on-color,#fff))',
      '--rr-heading-1': 'var(--dsw-alias-brand-primary,#436cba)',
      '--rr-heading-2': 'color-mix(in srgb,var(--dsw-alias-brand-primary,#436cba) 75%,var(--dsw-alias-label-primary,#243244))',
      '--rr-link': 'var(--dsw-alias-brand-primary,#436cba)',
      '--rr-conclusion': 'var(--dsw-alias-brand-primary,#436cba)',
      '--rr-risk': 'color-mix(in srgb,#b47a24 78%,var(--dsw-alias-label-primary,#243244))',
      '--rr-support': 'color-mix(in srgb,#398b91 73%,var(--dsw-alias-label-primary,#243244))',
    },
  };
  // Based on the official Catppuccin, Nord and Rosé Pine palettes. Accent values
  // are adapted for small reading controls as well as headings, not syntax tokens.
  const families = {
    catppuccin: {
      name: 'Catppuccin',
      light: { flavour: 'Latte', bg: '#eff1f5', soft: '#e6e9ef', ink: '#4c4f69', muted: '#6c6f85', border: '#ccd0da', h1: '#8839ef', h2: '#1e66f5', risk: '#df8e1d', support: '#179299' },
      dark: { flavour: 'Mocha', bg: '#1e1e2e', soft: '#181825', ink: '#cdd6f4', muted: '#a6adc8', border: '#45475a', h1: '#cba6f7', h2: '#89b4fa', risk: '#f9e2af', support: '#94e2d5' },
    },
    nord: {
      name: 'Nord',
      light: { flavour: 'Snow Storm', bg: '#eceff4', soft: '#e5e9f0', ink: '#2e3440', muted: '#4c566a', border: '#d8dee9', h1: '#5e81ac', h2: '#5e81ac', risk: '#d08770', support: '#8fbcbb' },
      dark: { flavour: 'Polar Night', bg: '#2e3440', soft: '#3b4252', ink: '#eceff4', muted: '#d8dee9', border: '#4c566a', h1: '#88c0d0', h2: '#81a1c1', risk: '#ebcb8b', support: '#8fbcbb' },
    },
    rosepine: {
      name: 'Rosé Pine',
      light: { flavour: 'Dawn', bg: '#faf4ed', soft: '#fffaf3', ink: '#464261', muted: '#797593', border: '#dfdad9', h1: '#907aa9', h2: '#286983', risk: '#ea9d34', support: '#56949f' },
      dark: { flavour: 'Main', bg: '#191724', soft: '#1f1d2e', ink: '#e0def4', muted: '#908caa', border: '#403d52', h1: '#c4a7e7', h2: '#9ccfd8', risk: '#f6c177', support: '#9ccfd8' },
    },
  };
  const family = families[id], palette = family[mode];
  const rgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const luminance = hex => rgb(hex).map(value => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const contrast = (a, b) => {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  };
  const mix = (a, b, fraction) => {
    const from = rgb(a), to = rgb(b);
    return '#' + from.map((value, index) => Math.round(value * (1 - fraction) + to[index] * fraction).toString(16).padStart(2, '0')).join('');
  };
  const readable = color => {
    // The same roles appear on the document and the secondary controls. Check
    // both surfaces so a readable title does not become a faint small label.
    for (let step = 0; step <= 64; step++) {
      const value = mix(color, palette.ink, step / 64);
      if ([palette.bg, palette.soft].every(surface => contrast(value, surface) >= 4.5)) return value;
    }
    return palette.ink;
  };
  const accent = readable(palette.h2);
  return {
    id, appearance: mode, name: family.name, flavour: palette.flavour, adapted: true,
    vars: {
      '--rr-bg': palette.bg,
      '--rr-soft': palette.soft,
      '--rr-ink': palette.ink,
      '--rr-muted': readable(palette.muted),
      '--rr-border': palette.border,
      '--rr-accent': accent,
      '--rr-on-accent': palette.bg,
      '--rr-heading-1': readable(palette.h1),
      '--rr-heading-2': accent,
      '--rr-link': accent,
      '--rr-conclusion': accent,
      '--rr-risk': readable(palette.risk),
      '--rr-support': readable(palette.support),
    },
  };
}
    // END GENERATED REPORT THEME

    /**
     * Bumped whenever the client changes shape.
     *
     * Sent on load and on the first render, so "is the page running the code I
     * just installed?" is answerable instead of assumed. A stale bundle and a
     * broken one look identical otherwise.
     */
    // BEGIN GENERATED CHAT PALETTE
    function createChatPalette() {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const wrap = (value) => ((value % 360) + 360) % 360;
  const distance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  const hash = (value) => {
    let result = 2166136261;
    for (let i = 0; i < value.length; i++) result = Math.imul(result ^ value.charCodeAt(i), 16777619);
    return result >>> 0;
  };
  const builtins = {
    '大肥鱼（默认）': { h: 222, s: 58, offset: -4 },
    '鲸鲸（实验性）': { h: 205, s: 52, offset: -18 },
    '大肥龙': { h: 255, s: 44, offset: -14 },
    'Claude小姐': { h: 25, s: 62, offset: 0 },
    Gemini: { h: 280, s: 56, offset: 24 }
  };
  function dominant(pixels) {
    if (!pixels || pixels.length < 4 || pixels.length % 4 || pixels.length > 128 * 128 * 4) return null;
    const bins = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0, s: 0 }));
    for (let at = 0; at < pixels.length; at += 4) {
      const r = pixels[at] / 255,
        g = pixels[at + 1] / 255,
        b = pixels[at + 2] / 255,
        a = pixels[at + 3] / 255;
      if (![r, g, b, a].every(Number.isFinite) || a < 0.5) continue;
      const max = Math.max(r, g, b),
        min = Math.min(r, g, b),
        delta = max - min,
        l = (max + min) / 2;
      if (delta < 0.055 || l < 0.1 || l > 0.93) continue;
      const s = delta / (1 - Math.abs(2 * l - 1));
      if (s < 0.12) continue;
      let h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
      h = wrap(h * 60);
      const skin = h < 52 && l > 0.62 && r > g && g > b && g - b < 0.2,
        weight = a * (0.2 + s * s) * (skin ? 0.25 : 1);
      const bin = bins[Math.round(h / 15) % 24];
      bin.weight += weight;
      bin.x += Math.cos((h * Math.PI) / 180) * weight;
      bin.y += Math.sin((h * Math.PI) / 180) * weight;
      bin.s += s * weight;
    }
    const best = bins.reduce((a, b) => (a.weight >= b.weight ? a : b));
    if (best.weight < 1) return null;
    return {
      h: Math.round(wrap((Math.atan2(best.y, best.x) * 180) / Math.PI)),
      s: Math.round(clamp((best.s / best.weight) * 100, 30, 68))
    };
  }
  function allocate(people) {
    const tones = new Map(),
      used = [];
    const members = (Array.isArray(people) ? people : [])
      .filter(
        (person, index, all) =>
          typeof person?.id === 'string' &&
          person.id.length <= 200 &&
          all.findIndex((other) => other?.id === person.id) === index
      )
      .slice(0, 64)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const person of members) {
      const seed = hash(person.id),
        builtin = Object.hasOwn(builtins, person.id) ? builtins[person.id] : null;
      const sampled =
        person.color && Number.isFinite(person.color.h) && Number.isFinite(person.color.s)
          ? person.color
          : null;
      const base = sampled ?? builtin ?? { h: 210 + (seed % 65), s: 38 },
        offset = sampled ? builtin?.offset ?? (seed % 17) - 8 : 0;
      const desired = wrap(base.h + offset),
        s = Math.round(clamp(base.s, 44, 66)),
        gap = members.length <= 6 ? 14 : 10;
      let h = desired;
      for (const step of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5]) {
        const candidate = wrap(desired + step * gap);
        if (used.every((other) => distance(candidate, other) >= gap)) {
          h = candidate;
          break;
        }
      }
      used.push(h);
      tones.set(person.id, { h: Math.round(h), s });
    }
    return tones;
  }
  const style = (tone) =>
    tone ? { '--chat-persona-color': `hsl(${wrap(tone.h)} ${clamp(tone.s, 44, 66)}% 48%)` } : undefined;
  return { dominant, allocate, style };
}
    // END GENERATED CHAT PALETTE

const CLIENT_BUILD = 2026122703;

    // --- host data -----------------------------------------------------------

    /** sessionId → newest state payload from the host half. */
    const states = new Map();
    let hostInstance;
    let requestSequence = 0;
    let instanceRequestFloor = 0;
    let controlRevision = -1;
    let clientStopped = false;
    const retiredInstances = new Set();

    /** Instance changes replace the baseline; late replies cannot resurrect it. */
    function acceptInstance(value, request) {
      const instance = value?.instanceId;
      if (typeof instance !== 'string' || instance === '') return hostInstance === undefined;
      if (instance === hostInstance) return true;
      if (retiredInstances.has(instance) || request < instanceRequestFloor) return false;
      if (hostInstance !== undefined) retiredInstances.add(hostInstance);
      hostInstance = instance;
      resetCompletionNotices();
      instanceRequestFloor = request;
      states.clear();
      freshDecided.clear();
      branchHistory.clear();
      sessionSwitchRev = -1;
      controlRevision = -1;
      controlsReady = false;
      switchReady = false;
      sessionOff.clear();
      return true;
    }
    /**
     * Cache key for one row.
     *
     * `seq` is only unique inside a session, so keying these maps by `seq` alone
     * let session A's verdict about `seq: 1` be reused for session B's unrelated
     * `seq: 1` — a step could be treated as history in a session that had just
     * created it.
     */
    const rowKey = (sessionId, seq) => `${sessionId}:${seq}`;
    /** `${sessionId}:${seq}` → last rendered branch, for spotting a visible flash. */
    const branchHistory = new Map();
    /** `${sessionId}:${seq}` → whether the step was new when first seen. */
    const freshDecided = new Map();
    /** `${sessionId}:${seq}` → this step was rendered while it was running. */
    const liveSeen = new Set();
    /** `${sessionId}:${seq}` → the branch sequence, capped. */
    const diagnosticsTrail = new Map();
    const listeners = new Set();
    /** `${sessionId}` → poll handle, so several steps share one timer. */
    const pollers = new Map();
    const stateSubscriptions = new Set();
    let stateTransport;

    function syncSubscription(entry) {
      const status = stateTransport?.status(entry.sessionId);
      if (status === 'ready' || status === 'blocked') {
        entry.poll?.(); entry.poll = undefined;
      } else if (!entry.poll) entry.poll = watchPolling(entry.sessionId, entry.seq);
    }

    function watch(sessionId, seq) {
      const entry = { sessionId, seq };
      stateSubscriptions.add(entry);
      entry.remote = stateTransport?.subscribe(sessionId);
      syncSubscription(entry);
      return () => {
        stateSubscriptions.delete(entry);
        entry.poll?.(); entry.remote?.();
      };
    }

    /**
     * Per-session switch overrides. Only an explicit `false` is kept; a missing
     * entry means "follow the global switch", which keeps old sessions on.
     */
    const sessionOff = new Map();
    /** Monotonic map revision, matching the Host's answer. */
    let sessionSwitchRev = -1;
    /** Whether the first switch map has arrived; before that the UI is pending. */
    let switchReady = false;
    /** Listeners for components showing one session's switch. */
    const switchListeners = new Set();
    /** Last confirmed value of the global switch; false until the Host answers. */
    let globalEnabled = false;
    let controlsReady = false;
    let progressEnabled = false;
    const PROGRESS_WATCH = -1;
    const PROGRESS_PREFIX = '◈';
    const progressViewerId = `persona-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    let progressViewRevision = 0;
    let progressViewerSession;
    /** Listeners for the global-switch state (the session switch respects it). */
    const globalListeners = new Set();

    function emit() {
      for (const listener of listeners) listener();
    }

    /** How long the Host may hold a state request before answering "no change". */
    const STATE_WAIT_MS = 15000;
    /** Backoff cap after a failed state request. */
    const STATE_ERROR_MAX_MS = 8000;

    /** An AbortError is the expected result of waking a held request. */
    function isAbortError(error) {
      return error !== null && typeof error === 'object' && error.name === 'AbortError';
    }

    /**
     * Read one session's state, optionally as a long-poll.
     *
     * `rev` is the revision the page already has. With `wait`, the Host holds
     * the request until a `touch()` moves that revision or the budget expires,
     * so a rewrite lands as soon as it moves instead of on a fixed cadence.
     * @param {string} sessionId
     * @param {{ rev?: number, wait?: number, signal?: AbortSignal }} [options]
     * @returns {Promise<{ ok: boolean, aborted?: boolean }>}
     */
    async function refresh(sessionId, options = {}) {
      const request = ++requestSequence;
      const { rev, wait, signal } = options;
      const query = new URLSearchParams({ session: sessionId });
      if (progressViewerSession === sessionId && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
        query.set('viewing', '1'); query.set('viewer', progressViewerId); query.set('viewRev', String(progressViewRevision));
      }
      if (rev !== undefined) query.set('rev', String(rev));
      if (wait !== undefined) query.set('wait', String(wait));
      try {
        const response = await fetch(
          `${ROUTE}/state?${query.toString()}`,
          signal === undefined ? undefined : { signal },
        );
        if (!response.ok) {
          // Only failures are reported. A rejected fetch is the difference
          // between "no data yet" and "the route refuses this request", and it
          // is the one case with no other symptom — the transcript just stays
          // plain. Successes would be a write per poll for no extra insight.
          reportDiagnostics({ lastFetchError: { status: response.status, at: Date.now() } });
          return { ok: false };
        }
        const value = await response.json();
        if (clientStopped || signal?.aborted || !acceptInstance(value, request)) return { ok: true };
        applyState(sessionId, value);
        return { ok: true };
      } catch (error) {
        if (isAbortError(error)) return { ok: false, aborted: true };
        reportDiagnostics({
          lastFetchError: { error: error instanceof Error ? error.message : String(error), at: Date.now() },
        });
        return { ok: false };
      }
    }

    function applyState(sessionId, value) {
        const previous = states.get(sessionId);
        // A stale response must not overwrite a newer snapshot; the same rev can
        // still carry a meaningful switch-readiness transition after storage opens.
        if (previous !== undefined && Number.isFinite(previous.rev)
          && Number.isFinite(value?.rev) && value.rev < previous.rev) return;
        const changed = previous === undefined
          || previous.rev !== value?.rev
          || previous.sessionEnabled !== value?.sessionEnabled
          || previous.switchesReady !== value?.switchesReady
          || previous.settings?.enabled !== value?.settings?.enabled;
        states.set(sessionId, value);
        if (changed) emit();
    }

    /**
     * Keep one session's rewrites fresh with a long-poll loop.
     *
     * One poller per session, tracking every seq that asked for it. The previous
     * design asked on a fixed 100/300/6000ms cadence: a rewrite could finish just
     * after a poll and land in the visible jump the plugin exists to avoid. The
     * Host now holds the request open until something changes, and the client
     * immediately reissues it, so the loop only spends requests when there is
     * news (and still works through the Desktop IPC fetch carrier, unlike an
     * EventSource).
     */
    function watchPolling(sessionId, seq) {
      const key = sessionId;
      let poller = pollers.get(key);
      if (poller === undefined) {
        /** seq → subscriber count. Refcounted because several rows share a session. */
        const watched = new Map();
        let stopped = false;
        /** The single pending timer, or undefined when a request is in flight. */
        let timer;
        /** Whether a request is running. At most one, always. */
        let inFlight = false;
        /** Set when a sooner wake arrived while a request was running. */
        let wakePending = false;
        /** The AbortController of the request in flight, when the page has one. */
        let controller;
        let failures = 0;
        const canAbort = typeof AbortController === 'function';

        /** Schedule the next request, never creating a second timer. */
        const schedule = (delay) => {
          if (stopped) return;
          if (inFlight) {
            // A sooner wake arrived: abort the held request so a new row does
            // not wait out the Host's hold window.
            wakePending = true;
            if (delay === 0 && controller !== undefined) controller.abort();
            return;
          }
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(tick, delay);
        };

        /** Stop this poller and release its held request. */
        const stop = () => {
          stopped = true;
          if (timer !== undefined) clearTimeout(timer);
          if (controller !== undefined) controller.abort();
          pollers.delete(key);
        };

        const tick = async () => {
          timer = undefined;
          if (stopped) return;
          if (watched.size === 0) {
            // Nothing needs this session any more; release the poller.
            stop();
            return;
          }
          inFlight = true;
          controller = canAbort ? new AbortController() : undefined;
          // A held request that never settles would freeze this session's view
          // forever. The Host's own wait is 15s; abort a little later.
          const watchdog = canAbort
            ? setTimeout(() => { if (controller !== undefined) controller.abort(); }, STATE_WAIT_MS + 5000)
            : undefined;
          const currentRev = states.get(sessionId)?.rev;
          const knownRev = typeof currentRev === 'number';
          const started = Date.now();
          const result = await refresh(sessionId, {
            rev: knownRev ? currentRev : undefined,
            // No known revision means there is nothing to compare yet; fetch the
            // first state directly instead of asking the Host to hold. Without
            // AbortController a held request cannot be woken early, so use a
            // shorter hold instead of leaving a new row waiting 15s.
            wait: knownRev ? (canAbort ? STATE_WAIT_MS : 3000) : 0,
            signal: controller === undefined ? undefined : controller.signal,
          });
          if (watchdog !== undefined) clearTimeout(watchdog);
          inFlight = false;
          controller = undefined;
          if (stopped) return;
          if (result.aborted) {
            if (wakePending) {
              wakePending = false;
              schedule(0);
            } else {
              // Timeout/connection abort: retry, but do not spin.
              schedule(1000);
            }
            return;
          }
          if (result.ok) {
            failures = 0;
            wakePending = false;
            const afterRev = states.get(sessionId)?.rev;
            // A Host that does not implement `wait` answers immediately with the
            // same revision; do not turn that into a busy loop.
            const held = Date.now() - started > 200;
            schedule(afterRev !== currentRev || held ? 0 : 500);
            return;
          }
          failures += 1;
          schedule(Math.min(STATE_ERROR_MAX_MS, 500 * 2 ** Math.min(failures, 4)));
        };

        poller = {
          add(candidate) {
            if (typeof candidate !== 'number') return () => {};
            // Refcount, not a Set of ids.
            //
            // Two subscribers can watch the same seq — the shipped chat renders
            // one assistant node for both its reasoning and response partitions,
            // and this entry is asked about both. With a Set, the first unmount
            // removed the id and stopped polling while the other subscriber was
            // still displaying it.
            const next = (watched.get(candidate) ?? 0) + 1;
            watched.set(candidate, next);
            // A newly watched row must not wait behind the current hold.
            schedule(0);
            let released = false;
            return () => {
              if (released) return;
              released = true;
              const remaining = (watched.get(candidate) ?? 1) - 1;
              if (remaining <= 0) watched.delete(candidate);
              else watched.set(candidate, remaining);
              if (watched.size === 0) stop();
            };
          },
          /** Host-side teardown path: stop the held request and its timer. */
          stop,
        };
        pollers.set(key, poller);
      }
      return poller.add(seq);
    }

    // --- session-level switch -------------------------------------------------

    /** Installed by apply(); recomputes the chat takeover from both switches. */
    let refreshChatTakeover = () => {};

    function refreshTakeover(recover = false) {
      refreshChatTakeover(recover);
    }

    /** Keep report tools once the Host has answered; PersonaStep gates body replacement separately. */
    function reportToolsEnabled(ready) { return ready === true; }

    /** The Session whose header switch is currently mounted. */
    let activeSessionId;

    function setActiveSession(sessionId) {
      if (activeSessionId === sessionId) return;
      activeSessionId = sessionId;
      // A cached sidebar pane can stay mounted when its Session loses focus.
      // Keep the open document visible, and update its pin action immediately.
      if (readerPinned && reportReadingRuntime.target?.sessionId !== sessionId) placeReader(false);
      else notifyReaders();
      if (chatRuntime.opened && usableSessionId(sessionId)) chatRuntime.foreground(sessionId);
      // Warm the state cache before the chat rows mount. The header switch often
      // mounts first; this removes the cold-state gap for restored conversations.
      if (usableSessionId(sessionId)) void refresh(sessionId);
      refreshTakeover();
    }

    /** Update the client copy of the per-session switch map. */
    function applySessionSwitches(payload, request = ++requestSequence) {
      if (payload === null || typeof payload !== 'object') return;
      if (!acceptInstance(payload, request)) return;
      const rev = Number.isInteger(payload.rev) ? payload.rev : 0;
      // A settings poll that started before a newer toggle reply must not undo
      // the answer: the switch revision is monotonic on the Host.
      if (rev < sessionSwitchRev) return;
      sessionSwitchRev = rev;
      switchReady = true;
      sessionOff.clear();
      const values = payload.values !== null && typeof payload.values === 'object' ? payload.values : {};
      for (const [sessionId, value] of Object.entries(values)) {
        if (value === false) sessionOff.set(sessionId, false);
      }
      syncCompletionSwitches();
      for (const listener of switchListeners) listener();
      refreshTakeover();
    }

    function applyControls(value, request) {
      if (!acceptInstance(value?.sessionSwitches ?? value, request)) return false;
      const rev = value.controlRev ?? value.rev;
      if (Number.isFinite(rev)) {
        if (rev < controlRevision) return false;
        controlRevision = rev;
      }
      if (typeof value.settings?.enabled === 'boolean') setGlobalEnabled(value.settings.enabled);
      setProgressEnabled(value.settings?.progressNotices === true);
      if (value.switchesReady !== false) applySessionSwitches(value.sessionSwitches, request);
      acceptCompletionNotices(value);
      return true;
    }

    function useSessionSwitch(sessionId) {
      const [version, setVersion] = React.useState(0);
      React.useEffect(() => {
        const listener = () => setVersion((value) => value + 1);
        switchListeners.add(listener);
        return () => switchListeners.delete(listener);
      }, []);
      return sessionOff.get(sessionId) !== false;
    }

    function useSwitchReady() {
      const [version, setVersion] = React.useState(0);
      React.useEffect(() => {
        const listener = () => setVersion((value) => value + 1);
        switchListeners.add(listener);
        return () => switchListeners.delete(listener);
      }, []);
      return switchReady;
    }

    function useGlobalEnabled() {
      const [version, setVersion] = React.useState(0);
      React.useEffect(() => {
        const listener = () => setVersion((value) => value + 1);
        globalListeners.add(listener);
        return () => globalListeners.delete(listener);
      }, []);
      return globalEnabled;
    }

    function setGlobalEnabled(value) {
      const changed=!controlsReady||globalEnabled!==value;
      controlsReady=true;globalEnabled=value;
      if(!changed)return;
      for (const listener of globalListeners) listener();
      refreshTakeover(true);
    }

    function setProgressEnabled(value) {
      if (progressEnabled === value) return;
      progressEnabled = value;
      for (const listener of globalListeners) listener();
    }

    /** Explicit view changes release leases; existing long-polls renew them. */
    function announceProgressView(sessionId) {
      progressViewerSession = sessionId;
      progressViewRevision += 1;
      const visible = usableSessionId(sessionId) && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      stateTransport?.setView({ sessionId, revision: progressViewRevision, visible });
      // The legacy route also releases any lease left by a fallback generation.
      void fetch(`${ROUTE}/progress-view`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ viewer: progressViewerId, revision: progressViewRevision, visible,
          sessionId: visible ? sessionId : undefined }),
      }).catch(() => {});
    }

    /** A separate composer-dock status, never a synthetic assistant message. */
    // The same short-lived IDs arrive through the control stream and legacy settings poll.
    const completionSeen = new Set();
    const completionShown = new Map();
    const completionClaims = new Map();
    let completionMode = 'preset';
    // Only the most recent receipt in this window. Never retain the model
    // output, topic, session id or an error string for this indicator.
    const receiptListeners = new Set();
    let lastCompletionReceipt = '';
    function updateCompletionReceipt(receipt) {
      let next = '';
      if (receipt) {
        const labels = {
          generated: '已生成概述', 'no-facts': '没有适合概述的内容', unavailable: '报告或模型不可用',
          busy: '同时生成的提醒过多', timeout: '等待超时', invalid: '文案未通过检查', error: '生成出错',
        };
        if (!Object.hasOwn(labels, receipt.outcome) || typeof receipt.dispatched !== 'boolean') return;
        const now = new Date();
        const time = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
        next = '本窗口最近一次 · ' + time + ' · ' + labels[receipt.outcome]
          + (receipt.outcome === 'generated' ? '' : '，已用预设')
          + (receipt.dispatched ? ' · 已请求 1 次' : ' · 未调用模型');
      }
      if (next === lastCompletionReceipt) return;
      lastCompletionReceipt = next;
      for (const listener of receiptListeners) listener(next);
    }

    function notificationPermission() {
      try { return typeof window.Notification === 'function' ? window.Notification.permission : 'unsupported'; }
      catch { return 'unsupported'; }
    }

    function dismissCompletion(id) {
      const notice = completionShown.get(id)?.notification;
      if (!notice) return;
      completionShown.delete(id);
      notice.onclick = notice.onerror = notice.onclose = null;
      try { notice.close(); } catch { /* Native surface already closed. */ }
    }

    function resetCompletionNotices() {
      completionMode = 'preset';
      updateCompletionReceipt();
      for (const controller of completionClaims.keys()) controller.abort();
      completionClaims.clear();
      completionSeen.clear();
      for (const id of completionShown.keys()) dismissCompletion(id);
    }

    function syncCompletionSwitches() {
      for (const [id, notice] of completionShown) if (sessionOff.has(notice.sessionId)) dismissCompletion(id);
      // Claims carry opaque IDs. Remember opt-outs until we learn the session in the response.
      for (const revoked of completionClaims.values()) for (const id of sessionOff.keys()) revoked.add(id);
    }

    async function claimCompletion(id) {
      let controller, timeout;
      try {
        controller = new AbortController();
        const revoked = new Set(sessionOff.keys());
        completionClaims.set(controller, revoked);
        timeout = setTimeout(() => controller.abort(), 10000);
        const response = await fetch(ROUTE + '/completion-notification', {
          signal: controller.signal,
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(completionMode === 'brief' ? { id, mode: 'brief' } : { id }),
        });
        if (!response.ok) return;
        const { notice, receipt } = await response.json();
        if (controller.signal.aborted || clientStopped || !globalEnabled || !notice
          || !usableSessionId(notice.sessionId) || revoked.has(notice.sessionId)
          || notificationPermission() !== 'granted') return;
        if (completionMode === 'brief' && receipt) updateCompletionReceipt(receipt);
        // A long Web Notification tag silently prevents delivery in Windows Electron.
        // Deduplication is already atomic on the Host, so no platform tag is needed.
        const notification = new window.Notification(notice.title, { body: notice.body });
        if (completionShown.size >= 16) dismissCompletion(completionShown.keys().next().value);
        completionShown.set(id, { notification, sessionId: notice.sessionId });
        notification.onclose = notification.onerror = () => completionShown.delete(id);
        notification.onclick = () => {
          dismissCompletion(id);
          if (clientStopped || !globalEnabled || sessionOff.has(notice.sessionId)) return;
          try { window.focus(); } catch { /* Platform may handle focus itself. */ }
          void openWorkSession(notice.sessionId, () => globalEnabled && !sessionOff.has(notice.sessionId));
        };
      } catch { /* Notifications must never interrupt report rendering or state sync. */ }
      finally {
        clearTimeout(timeout);
        completionClaims.delete(controller);
      }
    }

    function acceptCompletionNotices(value) {
      if (!globalEnabled || value.settings?.completionNotifications !== true) {
        resetCompletionNotices();
        return;
      }
      const mode = value.settings.completionNotificationMode === 'brief' ? 'brief' : 'preset';
      if (mode !== completionMode && mode === 'preset') resetCompletionNotices();
      completionMode = mode;
      if (!switchReady || value.switchesReady === false || notificationPermission() !== 'granted'
        || !Array.isArray(value.completions)) return;
      for (const id of value.completions) {
        if (typeof id !== 'string' || !id || completionSeen.has(id)) continue;
        if (completionSeen.size >= 64) completionSeen.delete(completionSeen.values().next().value);
        completionSeen.add(id);
        void claimCompletion(id);
      }
    }

    // Both entry points use the native work-area navigation. Selecting a
    // session must never attach a source, mark a notice read or invoke a model.
    let workWorkspace, workJumpHint, workJumpTimer, workJumpSequence = 0;
    function clearWorkJumpHint() {
      clearTimeout(workJumpTimer);
      workJumpHint?.remove();
      workJumpHint = undefined;
    }
    function mountWorkNavigation(ctx) {
      optionalReaderCallback(() => ctx.inject(['uiWorkspace'], optionalReaderCallback(owner => {
        const workspace = owner.get('uiWorkspace');
        if (typeof workspace?.openSession !== 'function') return;
        owner.effect(() => {
          workWorkspace = workspace;
          return () => { if (workWorkspace === workspace) workWorkspace = undefined; };
        });
      })))();
    }
    function showWorkJumpFailure() {
      if (typeof document === 'undefined' || !document.body) return;
      clearWorkJumpHint();
      const node = document.createElement('div');
      node.setAttribute('role', 'status');
      node.dataset.personaShell = 'session-jump';
      Object.assign(node.style, {
        position: 'fixed', zIndex: '2147483647', top: 'max(52px, env(safe-area-inset-top))',
        left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'calc(100vw - 32px)',
        boxSizing: 'border-box', padding: '9px 14px', borderRadius: '10px', pointerEvents: 'none',
        background: 'var(--dsw-alias-label-primary,#203044)', color: 'var(--dsw-alias-bg-layer-1,#fff)',
        fontSize: '13px', lineHeight: '1.5', boxShadow: '0 4px 18px #0002',
      });
      workJumpHint = node;
      document.body.appendChild(node);
      node.textContent = '未能直接打开工作会话，请在 DSH 的会话列表中查看。';
      workJumpTimer = setTimeout(clearWorkJumpHint, 5000);
    }
    async function openWorkSession(sessionId, current = () => true) {
      if (clientStopped || !usableSessionId(sessionId)) return false;
      const ticket = ++workJumpSequence, workspace = workWorkspace;
      clearWorkJumpHint();
      let timer, accepted = false;
      try {
        // DSH 0.3 opens synchronously and returns void. Also tolerate async
        // adapters, including a hung or rejecting one, without hiding the room.
        if (typeof workspace?.openSession === 'function') {
          let result = workspace.openSession(sessionId);
          if (typeof result?.then === 'function') result = await Promise.race([
            result, new Promise(resolve => { timer = setTimeout(() => resolve(false), 5000); }),
          ]);
          accepted = result !== false && workspace === workWorkspace;
        }
      } catch { /* Keep native errors and session identifiers out of the UI. */ }
      finally { clearTimeout(timer); }
      if (ticket !== workJumpSequence || clientStopped || !current()) return false;
      if (!accepted) showWorkJumpFailure();
      return accepted;
    }

    function ProgressNotice({ sessionId, t }) {
      const master = useGlobalEnabled();
      const sessionOn = useSessionSwitch(sessionId);
      const pendingInteraction = usePendingInteraction(sessionId);
      const enabled = master && progressEnabled && sessionOn;
      const [visible, setVisible] = React.useState(typeof document === 'undefined' || document.visibilityState !== 'hidden');
      React.useEffect(() => {
        if (!enabled || !usableSessionId(sessionId)) return undefined;
        const update = () => {
          const shown = typeof document === 'undefined' || document.visibilityState !== 'hidden';
          setVisible(shown);
          announceProgressView(shown ? sessionId : undefined);
        };
        update();
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', update);
        return () => {
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', update);
          // Do not let an old Session's cleanup release a newer Session's lease.
          if (progressViewerSession === sessionId) announceProgressView(undefined);
        };
      }, [sessionId, enabled]);
      // This subscriber exists even before the first assistant node is committed.
      const { state } = useHostState(sessionId, enabled && visible ? PROGRESS_WATCH : undefined);
      const notice = enabled && visible && !pendingInteraction && state?.settings?.progressNotices === true
        && state?.settings?.enabled !== false && state?.sessionEnabled !== false ? state?.progress : undefined;
      if (typeof notice?.text !== 'string' || notice.text === '') return null;
      const label = shellTranslate(t)('shell.progressNotice') ?? '静默状态播报（插件生成，不是主模型消息）';
      return h('div', {
        'data-persona-shell': 'progress', role: 'status', 'aria-live': 'polite', 'aria-atomic': true, 'aria-label': label,
        style: { display: 'flex', gap: '8px', padding: '8px 12px', minWidth: 0, maxWidth: '100%',
          color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-2)',
          borderRadius: '8px', fontSize: '13px', lineHeight: '1.6', overflowWrap: 'anywhere' },
      }, h('span', { 'aria-hidden': true, title: `${label}\n${notice.source ?? ''}`,
        style: { color: 'var(--dsw-alias-brand-primary)', flex: 'none', cursor: 'help' } }, PROGRESS_PREFIX),
      h('span', { style: { minWidth: 0, whiteSpace: 'pre-wrap' } }, notice.text));
    }

    const HEADER_CONTROL_CSS = `
      :is(.dsh-persona-header-action,[data-persona-shell="controls"]>button):focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor)}
      [data-persona-shell="controls"]>button:focus-visible{outline-offset:2px}.dsh-persona-header-action:focus-visible{outline-offset:-2px}
      @media (hover:hover){.dsh-persona-header-action:enabled:hover{box-shadow:inset 0 0 0 1px currentColor}}
      @media (prefers-reduced-motion:no-preference){
        :is(.dsh-persona-header-action,[data-persona-shell="controls"]>button){transition:transform 110ms ease-out,box-shadow 120ms ease-out,color 120ms ease-out,border-color 120ms ease-out,background-color 120ms ease-out}
        :is(.dsh-persona-header-action,[data-persona-shell="controls"]>button):enabled:active{transform:scale(.96)}
      }`;

    /**
     * The per-session switch in the conversation header.
     *
     * It also tells the controller which Session is on screen: the chat
     * takeover is page-wide, so "this session is off" is implemented by
     * releasing it while that Session is viewed, which gives the official
     * renderer back in full (reasoning, images, interrupted/running states).
     */
    function SessionPersonaSwitch({ sessionId, t, useInput, inputActions, useSessions }) {
      const enabled = useSessionSwitch(sessionId);
      const ready = useSwitchReady();
      const global = useGlobalEnabled();
      const [pending, setPending] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      const [panel, setPanel] = React.useState(false);
      const { state } = useHostState(sessionId, -2);
      const conversation = state?.conversation;

      useLayoutEffect(() => {
        if (typeof sessionId !== 'string') return undefined;
        setActiveSession(sessionId);
        return () => { if (activeSessionId === sessionId) setActiveSession(undefined); };
      }, [sessionId]);
      const toggle = async () => {
        if (pending || global !== true || typeof sessionId !== 'string') return;
        setPending(true);
        setFailed(false);
        const request = ++requestSequence;
        try {
          const response = await fetch(`${ROUTE}/session-switch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, enabled: !enabled }),
          });
          if (!response.ok) throw new Error(String(response.status));
          const value = await response.json();
          applySessionSwitches(value?.sessionSwitches, request);
        } catch {
          setFailed(true);
        } finally {
          setPending(false);
        }
      };

      const label = t?.('shell.personaSwitch') ?? '人格';
      const stateText = !ready
        ? '…'
        : pending
          ? '…'
          : enabled
            ? (t?.('shell.personaSwitchOn') ?? '开')
            : (t?.('shell.personaSwitchOff') ?? '关');
      const title = !ready
        ? (t?.('shell.personaSwitchLoading') ?? '正在读取会话开关')
        : global !== true
          ? (t?.('shell.personaSwitchGlobalOff') ?? '总开关已关闭')
          : failed
            ? (t?.('shell.personaSwitchFailed') ?? '保存失败')
            : (t?.('shell.personaSwitchHint') ?? '仅对当前会话生效');

      return h(React.Fragment, null, h(WorkInputBridge,{sessionId,useInput,inputActions,useSessions}), h('style',null,HEADER_CONTROL_CSS),h('button', {
        type: 'button', className: 'dsh-persona-header-action',
        role: 'switch',
        'aria-checked': enabled,
        title,
        disabled: !ready || pending || global !== true,
        onClick: toggle,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          height: '24px',
          padding: '0 8px',
          borderRadius: '999px',
          border: `0.5px solid ${enabled ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'}`,
          background: enabled ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: failed
            ? 'var(--dsw-alias-state-error-primary)'
            : enabled
              ? 'var(--dsw-alias-brand-primary)'
              : 'var(--dsw-alias-label-tertiary)',
          fontSize: '12px',
          lineHeight: '1',
          cursor: pending || global !== true ? 'default' : 'pointer',
          opacity: pending ? 0.6 : 1,
        },
      }, h('span', null, label), h('span', null, stateText)),
      h('button', { type: 'button', className: 'dsh-persona-header-action', onClick: () => setPanel(true), style: headerButtonStyle,
        'aria-haspopup': 'dialog', 'aria-expanded': panel, title: '设置当前会话的人格、转述范围与接力' },
        '会话设置'),
      panel ? h(ConversationPanel, { key: sessionId, sessionId, conversation, onClose: () => setPanel(false) }) : null,
      h(PersonaChatLauncher, { sessionId, conversation }));
    }

    const chatDrafts = new Map();
    const chatWorkDrafts = new Map();
    const emptyWorkInput = value => value?.phase === 'plain' && value.draft === ''
      && Array.isArray(value.attachmentIds) && !value.attachmentIds.length
      && Array.isArray(value.occurrences) && !value.occurrences.length;
    const workInputBindings = new Map(), workInputListeners = new Set();
    const notifyWorkInput = () => { for(const update of workInputListeners)update(); };
    function WorkInputBridge(props){
      return typeof props.useInput==='function'&&typeof props.inputActions?.captureInsertion==='function'&&typeof props.inputActions?.insertText==='function'
        ?typeof props.useSessions==='function'?h(NamedWorkInput,props):h(BoundWorkInput,props):null;
    }
    function NamedWorkInput(props){const title=props.useSessions(list=>list.byId[props.sessionId]?.displayTitle??'');return h(BoundWorkInput,{...props,title});}
    function BoundWorkInput({sessionId,useInput,inputActions,title}){
      const state=useInput(value=>value),own=React.useMemo(()=>({actions:inputActions,state:null}),[sessionId,inputActions]);
      own.state=state;own.title=title;
      useLayoutEffect(()=>{if(typeof sessionId!=='string')return;workInputBindings.set(sessionId,own);notifyWorkInput();
        return()=>{if(workInputBindings.get(sessionId)===own){workInputBindings.delete(sessionId);notifyWorkInput();}};},[sessionId,own]);
      useLayoutEffect(notifyWorkInput,[state,title]);
      return null;
    }
    // BEGIN GENERATED FLOATING LAYOUT
    function createFloatingLayout() {
  const number = (value, fallback) => (Number.isFinite(value) ? value : fallback);
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const area = (value) => ({
    left: number(value?.left, 8),
    top: number(value?.top, 52),
    width: Math.max(1, number(value?.width, 800)),
    height: Math.max(1, number(value?.height, 600))
  });
  const limits = (bounds, options) => ({
    width: Math.min(bounds.width, Math.max(1, number(options?.minWidth, 280))),
    height: Math.min(bounds.height, Math.max(1, number(options?.minHeight, 240)))
  });
  function fit(rect, view, options) {
    const b = area(view),
      min = limits(b, options);
    const width = clamp(number(rect?.width, min.width), min.width, b.width),
      height = clamp(number(rect?.height, min.height), min.height, b.height);
    return {
      left: clamp(number(rect?.left, b.left), b.left, b.left + b.width - width),
      top: clamp(number(rect?.top, b.top), b.top, b.top + b.height - height),
      width,
      height
    };
  }
  function move(rect, dx, dy, view, options) {
    const start = fit(rect, view, options);
    return fit({ ...start, left: start.left + number(dx, 0), top: start.top + number(dy, 0) }, view, options);
  }
  function resize(rect, direction, dx, dy, view, options) {
    const b = area(view),
      min = limits(b, options),
      start = fit(rect, b, options),
      next = { ...start };
    if (!['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].includes(direction)) return next;
    dx = number(dx, 0);
    dy = number(dy, 0);
    if (direction.includes('e'))
      next.width = clamp(start.width + dx, min.width, b.left + b.width - start.left);
    if (direction.includes('s'))
      next.height = clamp(start.height + dy, min.height, b.top + b.height - start.top);
    if (direction.includes('w')) {
      next.width = clamp(start.width - dx, min.width, start.left + start.width - b.left);
      next.left = start.left + start.width - next.width;
    }
    if (direction.includes('n')) {
      next.height = clamp(start.height - dy, min.height, start.top + start.height - b.top);
      next.top = start.top + start.height - next.height;
    }
    return fit(next, b, options);
  }
  return { fit, move, resize };
}
    // END GENERATED FLOATING LAYOUT
    const floatingLayout=createFloatingLayout(),floatingRects=new Map();
    const keepFloatingRect=(id,value)=>{floatingRects.set(id,{...value});while(floatingRects.size>32)floatingRects.delete(floatingRects.keys().next().value);};
    let floatingInteraction;
    const floatingGeometryKeys=['position','inset','left','top','right','bottom','width','height','max-width','max-height','min-width','min-height','margin','transform'];
    const floatingSnapshot=node=>floatingGeometryKeys.map(key=>[key,node.style.getPropertyValue(key),node.style.getPropertyPriority(key)]);
    const restoreFloatingStyle=(node,saved)=>{for(const [key,value,priority] of saved)value?node.style.setProperty(key,value,priority):node.style.removeProperty(key);};
    const applyFloatingRect=(node,rect)=>{Object.assign(node.style,{position:'fixed',inset:'auto',left:rect.left+'px',top:rect.top+'px',right:'auto',bottom:'auto',width:rect.width+'px',height:rect.height+'px',maxWidth:'none',maxHeight:'none',minWidth:0,minHeight:0,margin:0,transform:'none'});node.dataset.floatingCustom='true';};
    const floatingView=topGap=>{const v=window.visualViewport,width=v?.width??window.innerWidth,height=v?.height??window.innerHeight;
      const top=Math.min(topGap,Math.max(8,height-100));return{left:(v?.offsetLeft??0)+8,top:(v?.offsetTop??0)+top,width:Math.max(1,width-16),height:Math.max(1,height-top-8)};};
    function useFloatingWindow({id,ref,getNode,active=true,wide=false,onWideChange,minWidth=280,minHeight=300,topGap=52}){
      const [rect,setRect]=React.useState(()=>floatingRects.get(id)??null),[,refresh]=React.useState(0);
      const owner=React.useRef({}),base=React.useRef(null),options=React.useRef(null);
      options.current={id,ref,getNode,active,wide,onWideChange,minWidth,minHeight,topGap,rect};
      const nodeOf=()=>options.current.getNode?.()??options.current.ref?.current;
      const commit=value=>{keepFloatingRect(id,value);setRect(value);};
      const reset=()=>{floatingInteraction?.owner===owner.current&&floatingInteraction.finish(true);floatingRects.delete(id);setRect(null);onWideChange?.(false);
        const node=nodeOf();if(node&&base.current?.node===node){restoreFloatingStyle(node,base.current.style);delete node.dataset.floatingCustom;}};
      useLayoutEffect(()=>setRect(floatingRects.get(id)??null),[id]);
      useLayoutEffect(()=>{
        const node=nodeOf();if(!active||!node)return;
        base.current={node,style:floatingSnapshot(node)};node.dataset.floatingWindow=id;
        const resize=()=>refresh(value=>value+1);
        window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize);window.visualViewport?.addEventListener('scroll',resize);
        return()=>{if(floatingInteraction?.owner===owner.current)floatingInteraction.finish(false,true);
          window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('scroll',resize);
          restoreFloatingStyle(node,base.current.style);delete node.dataset.floatingWindow;delete node.dataset.floatingCustom;};
      },[id,active]);
      useLayoutEffect(()=>{
        const node=nodeOf();if(!active||!node||base.current?.node!==node)return;
        if(floatingInteraction?.owner===owner.current){applyFloatingRect(node,floatingLayout.fit(floatingInteraction.rect,floatingView(topGap),{minWidth,minHeight}));return;}
        if(rect)applyFloatingRect(node,wide?floatingView(topGap):floatingLayout.fit(rect,floatingView(topGap),{minWidth,minHeight}));
        else{restoreFloatingStyle(node,base.current.style);delete node.dataset.floatingCustom;}
      });
      const begin=(event,direction='move')=>{
        if(!active||event.button!==0||event.isPrimary===false)return;
        if(direction==='move'&&event.target.closest?.('button,input,textarea,select,a,summary,[role=button],[role=checkbox]'))return;
        const node=nodeOf();if(!node)return;
        event.preventDefault();event.stopPropagation();cancelChatMotion();floatingInteraction?.finish(true);
        if(!node.isConnected||node!==nodeOf())return;
        for(const animation of node.getAnimations?.()??[])if(animation.effect?.target===node)animation.cancel();
        const origin=node.getBoundingClientRect(),before=floatingSnapshot(node),custom=node.dataset.floatingCustom;
        let start={left:origin.left,top:origin.top,width:origin.width,height:origin.height};
        if(wide&&rect&&direction==='move')start=floatingLayout.fit({...rect,left:event.clientX-(event.clientX-origin.left)/origin.width*rect.width,
          top:event.clientY-Math.min(60,event.clientY-origin.top)},floatingView(topGap),{minWidth,minHeight});
        const previous=rect,wasWide=wide,pointer=event.pointerId,target=event.currentTarget,doc=node.ownerDocument,view=doc.defaultView??window;
        const x=event.clientX,y=event.clientY,body=doc.body.style,bodyStyle=['user-select','-webkit-user-select','cursor'].map(key=>[key,body.getPropertyValue(key),body.getPropertyPriority(key)]);
        let moved=false;
        const current={owner:owner.current,rect:start,finish};floatingInteraction=current;
        node.dataset.floatingInteracting='true';
        function finish(cancel,quiet=false){
          if(floatingInteraction!==current)return;floatingInteraction=null;
          delete node.dataset.floatingInteracting;
          view.removeEventListener('pointermove',move,true);view.removeEventListener('pointerup',up,true);view.removeEventListener('pointercancel',cancelPointer,true);
          view.removeEventListener('blur',cancelBlur);view.removeEventListener('keydown',key,true);target.removeEventListener('lostpointercapture',cancelBlur);
          try{if(target.hasPointerCapture?.(pointer))target.releasePointerCapture(pointer);}catch{/* The surface may have been retired. */}
          for(const [name,value,priority] of bodyStyle)value?body.setProperty(name,value,priority):body.removeProperty(name);
          if(cancel){restoreFloatingStyle(node,before);if(custom)node.dataset.floatingCustom=custom;else delete node.dataset.floatingCustom;
            if(moved&&!quiet){setRect(previous);options.current.onWideChange?.(wasWide);}}
          else if(moved){if(quiet)keepFloatingRect(id,current.rect);else commit(current.rect);}
        }
        function move(e){if(e.pointerId!==pointer)return;const dx=e.clientX-x,dy=e.clientY-y;if(!moved&&direction==='move'&&Math.abs(dx)+Math.abs(dy)<2)return;
          const o=options.current,bounds=floatingView(o.topGap),limits={minWidth:o.minWidth,minHeight:o.minHeight};
          current.rect=direction==='move'?floatingLayout.move(start,dx,dy,bounds,limits):floatingLayout.resize(start,direction,dx,dy,bounds,limits);
          if(!moved){moved=true;setRect(current.rect);o.onWideChange?.(false);}applyFloatingRect(node,current.rect);e.preventDefault();}
        function up(e){if(e.pointerId===pointer)finish(false);}
        function cancelPointer(e){if(e.pointerId===pointer)finish(true);}
        function cancelBlur(){finish(true);}
        function key(e){if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();finish(true);}}
        body.setProperty('user-select','none');body.setProperty('-webkit-user-select','none');body.setProperty('cursor',direction==='move'?'grabbing':direction+'-resize');
        view.addEventListener('pointermove',move,true);view.addEventListener('pointerup',up,true);view.addEventListener('pointercancel',cancelPointer,true);
        view.addEventListener('blur',cancelBlur);view.addEventListener('keydown',key,true);target.addEventListener('lostpointercapture',cancelBlur);
        try{target.setPointerCapture?.(pointer);}catch{/* Window listeners also cover older pointer implementations. */}
      };
      const keyboard=event=>{
        if(event.isComposing)return;
        if(event.key==='Home'){event.preventDefault();event.stopPropagation();reset();return;}
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)||floatingInteraction)return;
        event.preventDefault();event.stopPropagation();cancelChatMotion();const node=nodeOf();if(!node)return;
        for(const animation of node.getAnimations?.()??[])if(animation.effect?.target===node)animation.cancel();
        const r=node.getBoundingClientRect(),start={left:r.left,top:r.top,width:r.width,height:r.height},step=event.shiftKey?1:10;
        const dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0,dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0;
        const next=(event.ctrlKey?floatingLayout.move:floatingLayout.resize)(start,...(event.ctrlKey?[dx,dy]:['se',dx,dy]),floatingView(topGap),{minWidth,minHeight});
        onWideChange?.(false);commit(next);applyFloatingRect(node,next);
      };
      return {begin,keyboard,reset,dragProps:{'data-floating-drag':'',title:'拖动标题栏移动窗口；拖动边缘调整大小；双击空白标题栏恢复默认',
        onPointerDown:event=>begin(event),onDoubleClick:event=>{if(!event.target.closest?.('button,input,textarea,select,a,summary'))reset();}}};
    }
    function FloatingWindowHandles({controls,label}){
      return h(React.Fragment,null,...['n','ne','e','se','s','sw','w','nw'].map(edge=>h(edge==='se'?'button':'span',{key:edge,
        type:edge==='se'?'button':undefined,className:'dsh-floating-resize','data-edge':edge,'aria-hidden':edge!=='se'||undefined,
        'aria-label':edge==='se'?'调整'+label+'窗口大小':undefined,title:edge==='se'?'拖动调整大小；方向键调整，Ctrl+方向键移动，Home恢复默认':undefined,
        onPointerDown:event=>controls.begin(event,edge),onKeyDown:edge==='se'?controls.keyboard:undefined})));
    }
    const FLOATING_WINDOW_CSS=`
      [data-floating-custom],[data-floating-interacting]{transition:none!important}
      .dsh-persona-chat[data-floating-custom]{container-type:inline-size;container-name:dsh-floating-chat}.dsh-report-reading[data-floating-custom]{container-type:inline-size;container-name:dsh-floating-report}
      @container dsh-floating-chat (max-width:364px){
        .dsh-persona-chat .dsh-persona-chat-top[data-room=true]{grid-template-columns:40px minmax(0,1fr) repeat(3,30px);gap:2px 4px;padding:8px 10px 7px}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-room-avatar-display{grid-column:1;grid-row:1/span 2}.dsh-persona-chat-top[data-room=true] :is(.dsh-persona-chat-room-heading,.dsh-persona-chat-actions){display:contents}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-title{grid-column:2;grid-row:1}.dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-tools{grid-column:2/4;grid-row:2}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-actions button{padding:1px;min-height:24px;font-size:11px;grid-row:1}.dsh-persona-chat-top[data-room=true] .dsh-persona-chat-actions button:nth-child(-n+2){grid-row:2;min-height:20px;border:none;color:var(--chat-muted)}
        .dsh-persona-chat-actions button:nth-child(3){grid-column:3}.dsh-persona-chat-actions button:is(:nth-child(1),:nth-child(4)){grid-column:4}.dsh-persona-chat-actions button:is(:nth-child(2),:nth-child(5)){grid-column:5}
      }
      @container dsh-floating-report (max-width:586px){.rr-head{padding:10px!important;gap:5px!important}.rr-head-title h2{font-size:13px!important}.rr-head-title small{font-size:9px!important}.rr-head-actions{gap:3px!important}.rr-head-actions button{font-size:10px!important;padding:4px 6px!important}.rr-toolbar{padding:9px 10px!important;gap:4px!important}.rr-content{padding:23px 17px 30px!important}.rr-footer{padding:8px 10px!important}}
      @container dsh-floating-report (max-width:586px){.rr-readable-document{padding-inline-start:13px;box-sizing:border-box}}
      [data-floating-drag]{cursor:grab;touch-action:none}[data-floating-drag] :is(button,input,select,a,summary){touch-action:auto}
      .dsh-floating-resize{position:absolute;display:block;margin:0!important;padding:0!important;min-width:0!important;min-height:0!important;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;z-index:5;touch-action:none}
      .dsh-floating-resize[data-edge=n],.dsh-floating-resize[data-edge=s]{left:14px;right:14px;height:5px;cursor:ns-resize}.dsh-floating-resize[data-edge=n]{top:0}.dsh-floating-resize[data-edge=s]{bottom:0}
      .dsh-floating-resize[data-edge=e],.dsh-floating-resize[data-edge=w]{top:14px;bottom:14px;width:5px;cursor:ew-resize}.dsh-floating-resize[data-edge=e]{right:0}.dsh-floating-resize[data-edge=w]{left:0}
      .dsh-floating-resize:is([data-edge=ne],[data-edge=se],[data-edge=sw],[data-edge=nw]){width:14px;height:14px}.dsh-floating-resize[data-edge=ne]{top:0;right:0;cursor:nesw-resize}.dsh-floating-resize[data-edge=nw]{top:0;left:0;cursor:nwse-resize}.dsh-floating-resize[data-edge=sw]{bottom:0;left:0;cursor:nesw-resize}.dsh-floating-resize[data-edge=se]{right:0;bottom:0;cursor:nwse-resize}
      .dsh-floating-resize[data-edge=se]:after{content:'';position:absolute;right:3px;bottom:3px;width:6px;height:6px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;opacity:.3}.dsh-floating-resize[data-edge=se]:focus-visible{outline:2px solid var(--chat-brand,var(--rr-accent,var(--dsw-alias-brand-primary,#4f6cdb)))!important;outline-offset:-2px}
      .dsh-persona-chat[data-floating-custom] .dsh-persona-chat-thread-wrap{min-height:0}
      .dsh-persona-action[data-floating-custom]>.dsh-persona-action-surface{height:100%;max-height:100%;min-height:0}
      [data-floating-custom]>.persona-shell-comparison-surface{width:100%;height:100%;max-height:100%;min-height:0}
    `;
    const chatRoomLayout = { wide:false, composeExpanded:false };
    const chatRetryIds = new Map();
    const chatAnimatedAttempts = new Set();
    const markChatAnimation=id=>{chatAnimatedAttempts.add(id);while(chatAnimatedAttempts.size>200)chatAnimatedAttempts.delete(chatAnimatedAttempts.values().next().value);};
    const chatLaunchListeners = new Set();
    const floatingDocks=new Set();
    function layoutFloatingDocks(){
      const gap=7;
      const nodes=[...floatingDocks].filter(node=>node.isConnected).sort((a,b)=>(Number(a.dataset.dockOrder)||0)-(Number(b.dataset.dockOrder)||0));
      let bottom=0;
      for(const node of nodes){
        const height=node.offsetHeight;
        node.style.right='max(16px, env(safe-area-inset-right))';
        node.style.bottom='calc(max(16px, env(safe-area-inset-bottom)) + '+bottom+'px)';
        bottom+=height+gap;
      }
    }
    function useFloatingDock(ref,active){
      useLayoutEffect(()=>{
        const node=ref.current;if(!active||!node)return;
        floatingDocks.add(node);layoutFloatingDocks();
        const observer=typeof ResizeObserver==='function'?new ResizeObserver(layoutFloatingDocks):null;observer?.observe(node);
        if(floatingDocks.size===1)window.addEventListener('resize',layoutFloatingDocks);
        return()=>{observer?.disconnect();floatingDocks.delete(node);if(!floatingDocks.size)window.removeEventListener('resize',layoutFloatingDocks);layoutFloatingDocks();};
      },[active]);
    }
    const chatUpdates = new Set();
    const chatMemoryUpdates = new Set();
    const notifyChatMemoryChanged = () => { for (const update of chatMemoryUpdates) update(); };
    const chatProfileUpdates = new Set();
    const chatUserAddressState={draft:null,saving:false,notice:''},chatUserAddressListeners=new Set();
    let chatUserAddressDraftVersion=0;
    const userAddressProblem=value=>/[\p{Cc}\p{Cs}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]/u.test(value)
      ?'称呼不能包含换行、控制字符或不可见字符。':Array.from(value.trim()).length>40?'最多 40 个字符，复杂表情可能占多个字符。':'';
    const notifyUserAddress=()=>{for(const update of chatUserAddressListeners)update();};
    const chatPersonaChoices = new Map();
    let chatContextCache;
    let chatForegroundSession;
    const chatForegroundListeners = new Set();
    let chatSurfaceMotion;
    const chatMotionReduced=()=>typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cancelChatMotion=()=>chatSurfaceMotion?.cancel();
    // Only browser snapshots move. The actual view, source lease and focus settle in the update callback.
    function changeChatSurface(update,kind){
      cancelChatMotion();
      let applied=false;
      const commit=()=>{if(applied)return;applied=true;if(typeof flushChatSync==='function')flushChatSync(update);else update();};
      if(typeof document.startViewTransition!=='function'||typeof flushChatSync!=='function'||chatMotionReduced()
        ||document.visibilityState==='hidden'||document.activeViewTransition){commit();return;}
      const root=document.documentElement,previous=root.getAttribute('data-dsh-chat-motion');
      const preference=typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
      const motion={transition:null,cancel:null};let timer;
      const cleanup=()=>{
        clearTimeout(timer);preference?.removeEventListener?.('change',skip);document.removeEventListener('visibilitychange',visibility);
        if(chatSurfaceMotion!==motion)return;chatSurfaceMotion=undefined;
        if(previous===null)root.removeAttribute('data-dsh-chat-motion');else root.setAttribute('data-dsh-chat-motion',previous);
      };
      const skip=()=>{try{motion.transition?.skipTransition();}catch{/* The real view must still settle. */}commit();cleanup();};
      const visibility=()=>{if(document.visibilityState==='hidden')skip();};
      motion.cancel=skip;chatSurfaceMotion=motion;root.setAttribute('data-dsh-chat-motion',kind);
      try{
        motion.transition=document.startViewTransition(commit);
        Promise.resolve(motion.transition.ready).catch(()=>{});
        Promise.resolve(motion.transition.updateCallbackDone).catch(()=>{commit();});
        Promise.resolve(motion.transition.finished).catch(()=>{}).finally(()=>{commit();cleanup();});
        preference?.addEventListener?.('change',skip,{once:true});document.addEventListener('visibilitychange',visibility);
        timer=setTimeout(skip,1000);
      }catch{commit();cleanup();}
    }
    function enterChatSurface(node){
      if(!node||chatSurfaceMotion||document.activeViewTransition||chatMotionReduced()||document.visibilityState==='hidden'||typeof node.animate!=='function')return;
      const dock=node.classList.contains('dsh-persona-chat-dock');
      try{const animation=node.animate([{opacity:0,transform:dock?'translateY(5px) scale(.94)':'translateY(9px) scale(.985)'},
          {opacity:1,transform:'none'}],{duration:dock?160:190,easing:'cubic-bezier(.2,.8,.2,1)'});
        const preference=typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
        const detach=()=>preference?.removeEventListener?.('change',cancel);
        const cancel=()=>{animation.cancel();detach();};
        preference?.addEventListener?.('change',cancel,{once:true});
        Promise.resolve(animation.finished).catch(()=>{}).finally(detach);
        return cancel;
      }catch{/* Animation support must not affect the window's controls. */}
    }
    const roomReceipts = new Map();
    function observeRoomReplies(snapshot) {
      if (!snapshot?.ready || !Array.isArray(snapshot.rooms)) return;
      const ids = new Set(snapshot.rooms.map(item => item.id));
      for (const id of roomReceipts.keys()) if (!ids.has(id)) roomReceipts.delete(id);
      for (const {id, generation, replyRevision} of snapshot.rooms) {
        if (!Number.isSafeInteger(replyRevision)) continue;
        const previous = roomReceipts.get(id);
        if (!previous || previous.generation !== generation || previous.instance !== snapshot.instanceId) {
          roomReceipts.set(id, {instance:snapshot.instanceId, generation, revision:replyRevision});
        } else if (snapshot.room?.id === id && !chatRuntime.minimized && document.visibilityState !== 'hidden') {
          previous.revision = Math.max(previous.revision, replyRevision);
        }
      }
    }
    const chatRuntime = {
      opened: false, minimized: false, root: undefined, container: undefined, motionStyle:undefined, revision:0,sessionId: undefined, conversation: undefined, focusAt: 0,
      setMinimized(value) {
        if (!this.opened || this.minimized===value) return;
        this.minimized=value;const revision=++this.revision;
        changeChatSurface(()=>{if(!this.opened||this.revision!==revision)return;for(const update of chatLaunchListeners)update();},value?'minimize':'restore');
      },
      foreground(sessionId) {
        if (!sessionId) return;
        const changed = chatForegroundSession!==sessionId; chatForegroundSession=sessionId;
        if (changed) for (const update of chatForegroundListeners) update();
        if (!this.opened || this.minimized || document.visibilityState==='hidden' || !chatContextCache?.initialized || (!changed && Date.now()-this.focusAt<5000)) return;
        this.focusAt=Date.now();
        void fetch(ROUTE+'/chat-context',{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({action:'focus',roomId:chatContextCache.roomId,sessionId,viewer:'foreground'})}).catch(()=>{});
      },
      open(sessionId,conversation) {
        reportReadingRuntime.minimize();
        this.foreground(sessionId);
        if (!this.root) {
          if (typeof createChatRoot!=='function') throw Error('当前客户端暂不支持独立聊天室，请升级 DSH。');
          this.container=document.createElement('div');this.container.dataset.personaShell='chat-runtime';document.body.appendChild(this.container);
          this.root=createChatRoot(this.container);
          this.motionStyle=document.createElement('style');this.motionStyle.dataset.personaShell='chat-motion';
          this.motionStyle.textContent=CHAT_MOTION_CSS;document.head.appendChild(this.motionStyle);
        }
        if (this.opened) { if(this.minimized)this.setMinimized(false);else document.getElementById('dsh-persona-chat-input')?.focus();return; }
        const revision=++this.revision;cancelChatMotion();this.opened=true;this.minimized=false;
        if (!this.sessionId) {this.sessionId=sessionId;this.conversation=conversation;}
        this.root.render(h(RoomChatWorkspace,{sessionId:chatForegroundSession??this.sessionId,conversation:this.conversation,onClose:()=>this.close()}));
        for(const update of chatLaunchListeners)update();
        requestAnimationFrame(()=>{if(this.opened&&!this.minimized&&this.revision===revision)document.getElementById('dsh-persona-chat-input')?.focus({preventScroll:true});});
      },
      close() {for(const flush of chatUiFlushers.values())flush();this.opened=false;this.minimized=false;const revision=++this.revision;
        changeChatSurface(()=>{if(this.revision!==revision||this.opened)return;this.root?.render(null);chatAnimatedAttempts.clear();for(const update of chatLaunchListeners)update();},'close');},
      dispose() {roomReceipts.clear();this.revision++;this.opened=false;this.minimized=false;cancelChatMotion();this.root?.unmount();this.container?.remove();this.motionStyle?.remove();this.motionStyle=undefined;this.root=undefined;this.container=undefined;this.sessionId=undefined;this.conversation=undefined;chatContextCache=undefined;window.removeEventListener?.('storage',chatUiStorageEvent);},
    };
    const chatNonce = () => window.crypto?.randomUUID?.() ?? `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const emptyChatDraft = () => ({ text: '', requestId: chatNonce() });
    // Unsent bytes stay in this client session; committed messages hold Host attachment references.
    const chatImageDrafts=new Map(),chatImageSends=new Map();
    const rememberChatImages=(key,items)=>{if(items.length)chatImageDrafts.set(key,items);else chatImageDrafts.delete(key);
      while(chatImageDrafts.size>8)chatImageDrafts.delete(chatImageDrafts.keys().next().value);};
    const chatImageType=file=>file?.type&&file.type!=='application/octet-stream'?file.type:
      ({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'}[file?.name?.split('.').at(-1)?.toLowerCase()]??'');
    const chatTransferImages=transfer=>{
      const files=Array.from(transfer?.files??[]);
      return (files.length?files:Array.from(transfer?.items??[]).filter(item=>item.kind==='file').map(item=>item.getAsFile?.()).filter(Boolean))
        .filter(file=>chatImageType(file).startsWith('image/'));
    };
    const chatTransferHasFiles=transfer=>Array.from(transfer?.types??[]).includes('Files')||Array.from(transfer?.items??[]).some(item=>item.kind==='file')||!!transfer?.files?.length;
    const chatUi = new Map(),chatUiListeners=new Set(),chatUiDurableDrafts=new Map(),chatUiDirtyDrafts=new Map(),chatUiIssues=new Map(),chatUiFlushers=new Map();
    let chatUiNamespace,chatUiInstance,chatUiScope,chatUiReadFailed=false;
    const chatUiIssue=(id,text)=>{if((chatUiIssues.get(id)??'')===text)return;if(text)chatUiIssues.set(id,text);else chatUiIssues.delete(id);
      Promise.resolve().then(()=>{for(const notify of chatUiListeners)notify();});};
    const chatUiId=value=>typeof value==='string'&&value.length>0&&value.length<=200;
    const chatUiNumber=value=>Number.isSafeInteger(value)&&value>=0?value:0;
    const chatUiKey=()=>chatUiNamespace?'dsh-persona-shell:room-ui:v1:'+chatUiNamespace:null;
    const chatUiQuote=value=>value&&chatUiId(value.roomId)&&['user','assistant'].includes(value.kind)
      ?{roomId:value.roomId,generation:chatUiNumber(value.generation),kind:value.kind,
        ...(value.kind==='user'&&chatUiId(value.messageId)?{messageId:value.messageId}:{}),
        ...(value.kind==='assistant'&&chatUiId(value.turnId)&&chatUiId(value.attemptId)&&Number.isInteger(value.index)&&value.index>=0&&value.index<6
          ?{turnId:value.turnId,attemptId:value.attemptId,index:value.index}:{})}:null;
    function normalizeChatUi(value){
      if(!value||typeof value!=='object')return null;
      const text=typeof value.draft?.text==='string'&&value.draft.text.length<=4000?value.draft.text:'';
      const position=value.reading,anchor=position?.anchor;
      return{generation:chatUiNumber(value.generation),scopeKey:typeof value.scopeKey==='string'?value.scopeKey.slice(0,200):null,
        draft:{text,requestId:chatUiId(value.draft?.requestId)?value.draft.requestId:chatNonce(),quoteRef:chatUiQuote(value.draft?.quoteRef)},
        selection:{start:Math.min(text.length,chatUiNumber(value.selection?.start)),end:Math.min(text.length,chatUiNumber(value.selection?.end))},
        reading:position&&typeof position==='object'?{atBottom:position.atBottom!==false,scrollTop:Math.max(0,Math.min(1000000,Number(position.scrollTop)||0)),
          anchor:anchor&&chatUiId(anchor.turnId)&&['user','assistant'].includes(anchor.kind)?{turnId:anchor.turnId,kind:anchor.kind,index:Math.min(5,chatUiNumber(anchor.index)),
            ...(anchor.kind==='user'&&chatUiId(anchor.messageId)?{messageId:anchor.messageId}:{})}:null,
          offset:Number.isFinite(position.offset)?Math.max(-100000,Math.min(100000,position.offset)):0,
          known:(Array.isArray(position.known)?position.known:[]).filter(chatUiId).slice(-256)}:null,
        visitedAt:chatUiNumber(value.visitedAt),updatedAt:chatUiNumber(value.updatedAt)};
    }
    function readChatUiStorage(){
      chatUiReadFailed=false;
      try{const raw=localStorage.getItem(chatUiKey());if(!raw)return{};if(raw.length>800000){chatUiReadFailed=true;return{};}const value=JSON.parse(raw);
        if(value?.version!==1||!value.rooms||typeof value.rooms!=='object'){chatUiReadFailed=true;return{};}
        return Object.fromEntries(Object.entries(value.rooms).filter(([id])=>chatUiId(id)).slice(-32).map(([id,record])=>[id,normalizeChatUi(record)]).filter(([,record])=>record));
      }catch{chatUiReadFailed=true;return{};}
    }
    function persistChatUi(id,patch,expectedDraft,explicitDraft=false){
      if(!chatUiKey())return;
      try{const rooms=readChatUiStorage(),old=rooms[id];
        if(chatUiReadFailed){chatUiIssue(id,'暂时无法读取本地草稿存储，当前输入仍保留在此页。');return;}
        const cached=chatUi.get(id),dirty=chatUiDirtyDrafts.get(id);
        if(dirty&&old&&old.generation>cached.generation){chatUiDirtyDrafts.delete(id);chatUi.set(id,old);chatDrafts.delete(id);return old;}
        if(dirty&&!explicitDraft&&old&&old.draft.requestId!==chatUiDurableDrafts.get(id)&&old.draft.requestId!==dirty){
          chatUiIssue(id,'另一页面也修改了草稿。本页未保存的输入已保留，请先核对再继续。');return;}
        if(!old&&!Object.hasOwn(patch,'draft')&&chatUiDurableDrafts.has(id)&&!dirty){
          chatUi.delete(id);chatDrafts.delete(id);chatWorkDrafts.delete(id);chatUiDurableDrafts.delete(id);return null;
        }
        const next={...(old??cached),...patch,updatedAt:Date.now()};
        if(dirty&&!explicitDraft&&cached?.draft.requestId===dirty)next.draft=cached.draft;
        if(expectedDraft&&old?.draft?.requestId!==expectedDraft){delete next.draft;next.draft=old?.draft??chatUi.get(id)?.draft;}
        rooms[id]=normalizeChatUi(next);
        const entries=Object.entries(rooms).filter(([,record])=>record).sort((a,b)=>b[1].updatedAt-a[1].updatedAt).slice(0,32);
        localStorage.setItem(chatUiKey(),JSON.stringify({version:1,rooms:Object.fromEntries(entries)}));
        chatUiDurableDrafts.set(id,rooms[id].draft.requestId);if(chatUiDirtyDrafts.get(id)===rooms[id].draft.requestId)chatUiDirtyDrafts.delete(id);chatUiIssue(id,'');return rooms[id];
      }catch{chatUiIssue(id,'本地草稿暂未保存，当前输入仍保留在此页。');}
    }
    function updateChatUi(id,patch,expectedDraft,explicitDraft=false){
      if(!chatUiId(id))return;
      const old=chatUi.get(id)??normalizeChatUi({draft:chatDrafts.get(id)}),next=normalizeChatUi({...old,...patch,updatedAt:Date.now()});
      chatUi.set(id,next);while(chatUi.size>32)chatUi.delete([...chatUi].sort((a,b)=>a[1].updatedAt-b[1].updatedAt)[0][0]);
      const persisted=persistChatUi(id,patch,expectedDraft,explicitDraft);if(persisted)chatUi.set(id,persisted);
    }
    function saveChatDraft(id,draft,expectedDraft,room,scopeKey){
      if(expectedDraft&&chatUiDirtyDrafts.has(id)&&chatUiDirtyDrafts.get(id)!==expectedDraft)return room?restoreChatUi(room,scopeKey):chatDrafts.get(id);
      if(expectedDraft&&chatUiKey()){
        const stored=readChatUiStorage()[id];
        if(stored?.draft?.requestId&&stored.draft.requestId!==expectedDraft){chatUi.set(id,stored);
          const other={text:stored.draft.text,requestId:stored.draft.requestId};chatDrafts.set(id,other);return room?restoreChatUi(room,scopeKey):other;}
      }
      if(!expectedDraft)chatUiDirtyDrafts.set(id,draft.requestId);
      keepDraft(chatDrafts,id,draft);updateChatUi(id,{draft:{text:draft.text,requestId:draft.requestId,quoteRef:draft.quote?.ref??null}},expectedDraft,!expectedDraft);return draft;
    }
    function clearChatUi(id){
      chatDrafts.delete(id);chatWorkDrafts.delete(id);chatUi.delete(id);chatUiDurableDrafts.delete(id);chatUiDirtyDrafts.delete(id);chatUiIssues.delete(id);
      if(chatUiKey())try{const rooms=readChatUiStorage();if(chatUiReadFailed)return;delete rooms[id];localStorage.setItem(chatUiKey(),JSON.stringify({version:1,rooms}));}catch{}
    }
    const chatUiStorageEvent=event=>{
      if(event.key!==chatUiKey()||!chatUiKey())return;
      const rooms=readChatUiStorage();if(chatUiReadFailed)return;let oldRooms={};try{oldRooms=JSON.parse(event.oldValue??'null')?.rooms??{};}catch{}
      for(const[id,record]of Object.entries(oldRooms))if(!rooms[id]){
        const local=chatUi.get(id);
        if(local&&!chatUiDirtyDrafts.has(id)&&local.updatedAt<=(record?.updatedAt??0)&&local.draft.requestId===record?.draft?.requestId){chatUi.delete(id);chatDrafts.delete(id);chatWorkDrafts.delete(id);chatUiDurableDrafts.delete(id);}
      }
      for(const[id,record]of Object.entries(rooms)){
        const local=chatUi.get(id),dirty=chatUiDirtyDrafts.get(id);
        if(local&&record.generation>local.generation){chatUiDirtyDrafts.delete(id);chatDrafts.delete(id);chatUi.set(id,record);continue;}
        if(dirty&&record.draft.requestId!==dirty){chatUiIssue(id,'另一页面也修改了草稿。本页未保存的输入已保留，请先核对再继续。');continue;}
        if(!local||record.updatedAt>=local.updatedAt)chatUi.set(id,record);
      }
      for(const notify of chatUiListeners)notify();
    };
    function useChatUiNamespace(value,instance){
      const changedInstance=chatUiInstance!==undefined&&chatUiInstance!==instance;
      chatUiInstance=instance;
      if(!chatUiId(value)){
        if(changedInstance){chatUi.clear();chatDrafts.clear();chatWorkDrafts.clear();chatUiDurableDrafts.clear();chatUiDirtyDrafts.clear();chatUiIssues.clear();chatUiScope=undefined;}
        chatUiNamespace=undefined;window.removeEventListener?.('storage',chatUiStorageEvent);return;
      }
      if(value===chatUiNamespace)return;
      if(chatUiScope&&chatUiScope!==value||changedInstance&&chatUiScope!==value){chatUi.clear();chatDrafts.clear();chatWorkDrafts.clear();chatUiDurableDrafts.clear();chatUiDirtyDrafts.clear();chatUiIssues.clear();}
      chatUiNamespace=value;chatUiScope=value;
      for(const[id,record]of Object.entries(readChatUiStorage())){chatUiDurableDrafts.set(id,record.draft.requestId);if((chatUi.get(id)?.updatedAt??0)<=record.updatedAt)chatUi.set(id,record);}
      window.removeEventListener?.('storage',chatUiStorageEvent);window.addEventListener?.('storage',chatUiStorageEvent);
    }
    function restoreChatUi(room,scopeKey){
      if(!room)return;
      let record=chatUi.get(room.id);
      if(record&&record.generation>(room.generation??0)){const empty=emptyChatDraft();chatDrafts.set(room.id,empty);return empty;}
      if(record&&record.generation!==(room.generation??0)){clearChatUi(room.id);record=null;}
      if(!record){updateChatUi(room.id,{generation:room.generation??0,scopeKey:scopeKey??null});record=chatUi.get(room.id)??normalizeChatUi({generation:room.generation??0,scopeKey});chatUi.set(room.id,record);}
      let quote;
      if(record.scopeKey===(scopeKey??null)&&record.draft.quoteRef){const source=chatQuotedSource(room,record.draft.quoteRef,scopeKey??null);
        if(source)quote={ref:record.draft.quoteRef,text:source.text,author:record.draft.quoteRef.kind==='user'?{role:'user',name:'我'}
          :{role:'assistant',id:source.turn.recipientId,name:source.turn.speakerName}};}
      const current=chatDrafts.get(room.id),draft={text:record.draft.text,requestId:record.draft.requestId,...(quote?{quote}:{})};
      if(!current||current.requestId!==draft.requestId||!!current.quote!==!!draft.quote)chatDrafts.set(room.id,draft);
      if(record.scopeKey!==(scopeKey??null)||!!record.draft.quoteRef!==!!quote)updateChatUi(room.id,{scopeKey:scopeKey??null,draft:{...record.draft,quoteRef:quote?.ref??null}});
      return chatDrafts.get(room.id);
    }
    const chatErrorText = (code) => ({
      'invalid-chat-images':'图片格式或大小不符合要求。每条最多 3 张，单张 4 MiB、合计 8 MiB，支持 PNG、JPEG、WebP 和 GIF。',
      'chat-image-upload-failed':'图片未保存成功，图片和输入已保留，请更换图片或重试。',
      'chat-images-unavailable':'当前宿主未提供可用的图片附件服务，请升级宿主，或仅发送文字。图片仍保留。',
      'chat-vision-unavailable':'当前模型明确不支持图片。请换用视觉模型，或仅发送文字；图片仍保留。',
      'storage-not-ready': '聊天记录暂时无法保存，请稍后重试。输入仍保留。',
      'chat-save-failed': '保存没有完成，请重试。输入仍保留。',
      'chat-conflict': '聊天记录刚有更新，已重新读取，请核对后再操作。',
      'chat-id-conflict': '这条消息已提交过不同内容，请重新编辑后发送。',
      'chat-busy': '这位角色还在回复，可以先写下一条，或停止这次回复。',
      'chat-context-changed': '参考来源已变化，请核对来源后重新发送。输入仍保留。',
      'chat-context-unsaved': '参考来源还未保存，请打开来源面板刷新后重试。消息仍保留。',
      'context-not-open': '参考服务尚未连接，请打开参考来源后重试。输入仍保留。',
      'chat-capacity': '已达到 32 个聊天室上限，请在房间资料中删除不再需要的聊天室。',
      'chat-primary-limit': '每条消息最多 @ 两位主讲。先取消一位，即可换人。',
      'chat-legacy-mentions': '这条消息点名的人数超过房间上限，请重新选择回复对象。',
      'chat-quote-unavailable':'引用的消息已更改或不在当前参考范围，请取消引用或重新选择。输入仍保留。',
      'persona-not-found': '这位角色已经移除，保留的记录仍可查看。',
      'chat-room-not-found': '这个聊天室已移除，请重新选择或新建。',
      'chat-recipient-not-member': '这位角色已不在房间中，请重新选择回复对象。',
      'invalid-chat-members': '每个聊天室需要 1–8 位不同的人格。',
      'support-reference-unavailable': '请先在当前房间接入工作会话，再整理工作参考。',
    }[code] ?? '暂时没有连接成功，输入仍保留，可以稍后重试。');
    const DIRECTOR_ISSUE_REASONS=Object.freeze({
      'wire-type':'调度返回类型不符合要求','wire-size':'调度结果超过长度上限',control:'调度返回的选项格式未能识别',scene:'话题关联选项未通过校验',contribution:'本次接话方向未能确认',support:'辅助任务或工作参考选项未通过校验',json:'调度结果不是完整的 JSON',
      'duplicate-key':'调度结果包含重复字段',shape:'调度结果结构不符合要求',choice:'所选接话项不在本次候选中',
      goal:'接话目标未能识别',actor:'接话角色不在本次候选中',event:'所选发言不在本次对话范围',
      evidence:'接话依据未能对应原话','stale-event':'所选原话已经处理或不再适用',author:'接话对象与原话作者未能对应',
      'normal-ineligible':'该角色当前没有普通接话机会','peer-ineligible':'该角色当前没有同伴接话机会',
      'peer-call':'尚不能确认这次是对她的直接邀请','non-stop':'调度回复未完整结束','too-long':'调度结果超过长度上限',
      'tool-call':'调度返回了不支持的工具请求',
    });
    const chatDirectorIssueReason=issue=>{
      if(typeof issue?.reason==='string'&&Object.hasOwn(DIRECTOR_ISSUE_REASONS,issue.reason))return DIRECTOR_ISSUE_REASONS[issue.reason];
      const defaults={invalid:'接话安排未通过校验',timeout:'调度判断超时',unavailable:'调度调用暂不可用',
        'summary-reference-unavailable':'本条工作参考暂不可用','summary-actor-unavailable':'本条还没有可直接回应并整理工作参考的人格'};
      return typeof issue?.code==='string'&&Object.hasOwn(defaults,issue.code)?defaults[issue.code]:'调度未完成';
    };
    const chatReplyStateText = (turn, running) => turn.status === 'pending' && running ? '输入中…' : ({
      vision:'这次模型没有成功接收图片。请换用支持视觉的模型后重试；图片仍在本条消息中。',
      'image-unavailable':'本条图片暂时无法读取，原消息已保留。请恢复附件服务后重试。',
      format: '回复格式暂未识别，消息已保留，可以重试。',
      'too-long': '回复过长，未保存不完整内容，可以重试。',
      length: '模型回复达到长度限制，消息已保留，可以重试。',
      timeout: '回复超时，消息已保留，可以重试。',
      unavailable: '聊天模型暂不可用，请检查聊天室模型设置。',
      auth: '模型认证或访问权限未通过，请检查提供方设置。',
      'rate-limit': '模型调用较频繁，请稍后重试。',
      network: '连接模型时中断，消息已保留，可以重试。',
      model: '模型调用未成功，消息已保留，可以重试。',
      incomplete: '模型回复未正常结束，消息已保留，可以重试。',
      'source-changed': '参考来源已更新，旧回复已停止。',
      'persona-changed': '人格设定已更新，旧回复已停止。',
      'memory-changed': '记忆偏好已更新，旧回复已停止。',
      'member-removed':'原回复对象已移出聊天室，回复已停止。',
      save: '回复保存未完成，消息已保留，可以重试。',
    }[turn.failure] ?? (turn.status === 'cancelled' ? '回复已停止' : '上次回复未完成，消息已保留'));
    const CHAT_MOTION_CSS = `
      .dsh-persona-chat,.dsh-persona-chat-dock{transform-origin:bottom right}
      html[data-dsh-chat-motion] :is(.dsh-persona-chat,.dsh-persona-chat-dock){view-transition-name:dsh-persona-chat-surface}
      html[data-dsh-chat-motion]{view-transition-name:none}
      html[data-dsh-chat-motion]::view-transition{pointer-events:none}
      html[data-dsh-chat-motion]::view-transition-group(*){animation-duration:0s}
      html[data-dsh-chat-motion]::view-transition-old(*),html[data-dsh-chat-motion]::view-transition-new(*){animation:none;mix-blend-mode:normal}
      html[data-dsh-chat-motion]::view-transition-group(dsh-persona-chat-surface){animation-duration:240ms;animation-timing-function:cubic-bezier(.22,.8,.2,1);overflow:hidden;border-radius:16px}
      html[data-dsh-chat-motion]::view-transition-image-pair(dsh-persona-chat-surface){isolation:isolate}
      html[data-dsh-chat-motion]::view-transition-old(dsh-persona-chat-surface){animation:dsh-chat-surface-out 140ms ease-out both}
      html[data-dsh-chat-motion]::view-transition-new(dsh-persona-chat-surface){animation:dsh-chat-surface-in 200ms 35ms ease-out both}
      @keyframes dsh-chat-surface-out{to{opacity:0}}
      @keyframes dsh-chat-surface-in{from{opacity:0}}
      @keyframes dsh-chat-panel-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
      @keyframes dsh-chat-message-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      .dsh-persona-chat{transition:width 210ms cubic-bezier(.2,.8,.2,1),height 210ms cubic-bezier(.2,.8,.2,1)}
      .dsh-persona-chat .dsh-persona-chat-compose textarea{transition:height 190ms ease,border-color 120ms ease,box-shadow 120ms ease}
      .dsh-persona-chat :is(button,select):not(:where(.dsh-persona-chat-body *)),.dsh-persona-chat-dock button{transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease,box-shadow 120ms ease,opacity 120ms ease}
      .dsh-persona-chat :is(.dsh-persona-work-draft,.dsh-persona-chat-room-panel,.dsh-persona-chat-appearance,.dsh-persona-chat-sources),.dsh-persona-chat-info[role=group]{animation:dsh-chat-panel-in 160ms ease-out}
      @media(prefers-reduced-motion:no-preference){
        .dsh-persona-chat :is(.dsh-persona-chat-info[role=dialog],.dsh-persona-chat-info[role=region],.dsh-persona-chat-support-menu,.dsh-persona-chat-suggest),
        .dsh-persona-chat-compose .dsh-persona-chat-quote[data-draft=true],.dsh-persona-chat-image-drafts>div{animation:dsh-chat-panel-in 160ms ease-out}
        .dsh-persona-chat-bookmarks form,.dsh-persona-chat-bookmarks details[open]>blockquote,.dsh-persona-chat-info[role=dialog] details[open]>label{animation:dsh-chat-surface-in 140ms ease-out}
      }
      .dsh-persona-chat-message[data-arriving=true],.dsh-persona-chat-typing{animation:dsh-chat-message-in 170ms ease-out}
      @media(prefers-reduced-motion:reduce){
        .dsh-persona-chat,.dsh-persona-chat-dock,.dsh-persona-chat :is(button,select,textarea):not(:where(.dsh-persona-chat-body *)),.dsh-persona-chat-dock button{transition:none!important}
        .dsh-persona-chat :is(.dsh-persona-work-draft,.dsh-persona-chat-room-panel,.dsh-persona-chat-appearance,.dsh-persona-chat-sources,.dsh-persona-chat-info,.dsh-persona-chat-message){animation:none!important}
        html[data-dsh-chat-motion]::view-transition-group(*),html[data-dsh-chat-motion]::view-transition-old(*),html[data-dsh-chat-motion]::view-transition-new(*){animation:none!important}
      }
    `;
    const CHAT_THEMES = [
      { id:'blue', name:'海蓝', color:'#3566c9' },
      { id:'jade', name:'青竹', color:'#237463' },
      { id:'violet', name:'藤紫', color:'#79559d' },
      { id:'rose', name:'玫瑰', color:'#a54765' },
    ];
    const CHAT_THEME_KEY = 'dsh-persona-shell:chat-theme:v1';
    const chatThemeFor = id => CHAT_THEMES.find(theme => theme.id === id) ?? CHAT_THEMES[0];
    function readChatTheme() {
      try { return chatThemeFor(localStorage.getItem(CHAT_THEME_KEY)); }
      catch { return CHAT_THEMES[0]; }
    }
    function useChatTheme() {
      const [theme,setTheme] = React.useState(readChatTheme);
      const [notice,setNotice] = React.useState('');
      React.useEffect(() => {
        const sync = event => {
          if (event.key !== CHAT_THEME_KEY && event.key !== null) return;
          setTheme(readChatTheme()); setNotice('');
        };
        window.addEventListener('storage',sync);
        return () => window.removeEventListener('storage',sync);
      },[]);
      const choose = value => {
        setTheme(value);
        try { localStorage.setItem(CHAT_THEME_KEY,value.id); setNotice(''); }
        catch { setNotice('主题已切换，本机暂时无法保存。'); }
      };
      return { theme, choose, notice };
    }
    const CHAT_CSS = `
      .dsh-persona-chat-message[data-chat-persona]>.dsh-persona-chat-bubble{background:color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 12%,var(--chat-bg));border-color:color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 25%,var(--chat-border))}
      .dsh-persona-chat-message[data-chat-persona] .dsh-persona-chat-speaker{color:color-mix(in srgb,var(--chat-text) 65%,var(--chat-persona-color,var(--chat-brand)))}
      .dsh-persona-chat{--chat-bg:var(--dsw-alias-bg-layer-1,#fff);--chat-soft:var(--dsw-alias-bg-layer-2,#f3f5f8);--chat-border:var(--dsw-alias-border-l1,#d6dfe9);--chat-text:var(--dsw-alias-label-primary,#203044);--chat-muted:var(--dsw-alias-label-secondary,#65758a);--chat-brand:${CHAT_THEMES[0].color};position:fixed;right:20px;bottom:20px;width:min(430px,calc(100vw - 32px));height:min(650px,calc(100dvh - 40px));z-index:1100;display:flex;flex-direction:column;min-width:0;border:1px solid var(--chat-border);border-radius:16px;background:var(--chat-bg);color:var(--chat-text);box-shadow:0 18px 70px #0003;font:14px/1.65 system-ui,sans-serif;overflow:hidden}
      .dsh-persona-chat[data-wide=true]{width:min(740px,calc(100vw - 32px));height:min(780px,calc(100dvh - 40px))}
      .dsh-persona-chat-sources{max-height:36%;overflow:auto;flex:none}.dsh-persona-chat-sources p{font-size:11px;margin:8px 0}.dsh-persona-chat-sources button{font-size:11px;min-height:26px;padding:2px 7px}.dsh-persona-source-item{display:flex;align-items:center;gap:8px;margin:7px 0}.dsh-persona-source-item>span{flex:1;min-width:0;overflow-wrap:anywhere}.dsh-persona-chat-source-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.dsh-persona-chat-source-actions select{min-width:0;max-width:100%;font-size:12px;border:1px solid var(--chat-border);border-radius:6px;background:var(--chat-bg);padding:5px}
      .dsh-persona-chat .dsh-persona-chat-sources .dsh-persona-source-item button{flex:none;font-size:12px;padding:3px 8px;min-height:28px}
      .dsh-persona-chat .dsh-persona-chat-sources:has(.dsh-work-search){max-height:54%;overscroll-behavior:contain;scroll-padding:42px 0 6px}
      .dsh-work-search{margin-top:8px;border-block:1px solid var(--chat-hair);padding:4px 0 8px;font-size:12px;line-height:1.55}
      .dsh-persona-chat .dsh-chat-query{display:flex;align-items:center;gap:6px;color:var(--chat-text);font-size:12px}
      .dsh-persona-chat .dsh-chat-query input[type=search]{box-sizing:border-box;min-width:0;width:0;flex:1;padding:6px 9px;border:1px solid var(--chat-border);border-radius:9px;color:inherit;background:var(--chat-bg);font:inherit}
      .dsh-persona-chat .dsh-chat-query input[type=search]:focus-visible{outline:2px solid var(--chat-brand-ink);outline-offset:1px}
      .dsh-work-search .dsh-chat-query{position:sticky;top:-6px;z-index:1;padding:6px 1px;background:var(--chat-bg)}
      .dsh-persona-chat .dsh-work-search .dsh-chat-query button{color:var(--chat-brand-ink);min-height:30px;padding:2px 12px}
      .dsh-persona-chat .dsh-work-search p{margin:1px 0 4px}
      .dsh-work-hit{padding:9px 10px;margin:7px 0;border:1px solid var(--chat-hair);border-radius:10px;color:var(--chat-text);background:var(--chat-bg);overflow-wrap:anywhere}
      .dsh-work-title{display:flex;align-items:baseline;justify-content:space-between;gap:6px}
      .dsh-work-title strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-work-title span{flex:none;font-size:11px;color:var(--chat-muted)}
      .dsh-work-excerpt{margin:6px 0;white-space:pre-wrap}
      .dsh-work-title .dsh-work-excerpt{min-width:0;flex:1;margin:0}
      .dsh-persona-chat ::highlight(dsh-persona-room-hit){color:#392808;background:#ffdb88}
      .dsh-work-excerpt mark{color:#392808;background:#ffdb88;border-radius:3px}
      .dsh-work-actions{display:flex;gap:5px;justify-content:flex-end;align-items:center;flex-wrap:wrap}
      .dsh-work-reports{flex:1 0 100%;font-size:11px;color:var(--chat-muted)}
      .dsh-persona-chat .dsh-work-reports button{display:block;text-align:left;white-space:normal;width:100%;margin-top:5px;overflow-wrap:anywhere}
      .dsh-room-find{padding:6px 10px;flex:none;border-bottom:1px solid var(--chat-hair)}
      .dsh-room-find span{flex:none;white-space:nowrap;font-size:11px;font-variant-numeric:tabular-nums;color:var(--chat-muted)}
      .dsh-persona-chat .dsh-room-find button{flex:none;min-height:26px;width:25px;padding:0}
      .dsh-persona-chat .dsh-persona-chat-room-tools .dsh-room-find-toggle{display:grid;place-items:center;flex:none;width:19px}
      .dsh-persona-chat-message[data-find-current=true]>.dsh-persona-chat-bubble{outline:2px solid var(--chat-brand-ink);outline-offset:2px}
      @media(forced-colors:active){
        .dsh-persona-chat ::highlight(dsh-persona-room-hit){color:HighlightText;background-color:Highlight}
        .dsh-persona-chat-message[data-find-current=true]>.dsh-persona-chat-bubble{outline-color:Highlight}
      }
      .dsh-persona-work-draft [data-work-draft-target]>span{display:block;color:var(--chat-text);font-weight:600}
      .dsh-persona-work-draft [data-other-target]{display:block;font-weight:500;color:var(--chat-text);border-inline-start:3px solid var(--chat-brand);padding-inline-start:6px;margin:3px 0}
      .dsh-chat-work-receipt{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--chat-border);border-radius:9px;background:var(--chat-soft);font-size:12px}
      .dsh-chat-work-receipt>div{flex:1;min-width:0}
      .dsh-chat-work-receipt bdi{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .dsh-chat-work-receipt span{font-size:11px;color:var(--chat-muted)}
      .dsh-persona-chat .dsh-chat-work-receipt button{flex:none;font-size:12px;padding:3px 7px}
      .dsh-persona-context-notices{container:chat-updates/inline-size;flex:none;max-height:29%;overflow:auto;overscroll-behavior:contain;scroll-padding-top:36px;border-bottom:1px solid var(--chat-border);font-size:12px}
      .dsh-persona-context-notices summary{position:sticky;top:0;z-index:1;cursor:pointer;padding:7px 14px;background:var(--chat-bg);line-height:20px}
      .dsh-persona-context-notices[open] summary{box-shadow:0 1px var(--chat-border)}
      .dsh-persona-context-notices summary:focus-visible{outline-offset:-3px!important}
      .dsh-persona-context-notices summary span{margin-left:10px;color:var(--chat-muted)}
      .dsh-persona-context-notices summary strong{margin-left:10px;padding:2px 7px;border-radius:6px;background:color-mix(in srgb,var(--chat-brand) 13%,var(--chat-bg));font-weight:600}
      .dsh-persona-context-notices ul{margin:0;padding:0 14px;list-style:none}
      .dsh-persona-context-notices li{padding:8px 0}
      .dsh-persona-context-notices li+li{border-top:1px solid var(--chat-border)}
      .dsh-chat-update-source,.dsh-chat-update-actions{display:flex;align-items:center;gap:6px}
      .dsh-chat-update-source span{min-width:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:600}
      .dsh-chat-update-source time{flex:none;white-space:nowrap;color:var(--chat-muted);font-variant-numeric:tabular-nums}
      .dsh-chat-update-actions{margin-top:4px;flex-wrap:wrap}
      .dsh-chat-update-actions strong{margin-right:auto;color:var(--chat-muted);font-weight:400}
      .dsh-persona-context-notices li:is([data-kind="pending"],[data-kind="error"],[data-kind="blocked"],[data-kind="interrupted"]) strong{color:var(--chat-text);font-weight:600}
      .dsh-persona-context-notices li[data-kind="pending"] strong:before{content:"";display:inline-block;width:6px;height:6px;background:var(--chat-brand);border-radius:50%;margin:0 6px 2px 0}
      .dsh-persona-chat .dsh-chat-update-actions button{font-size:12px;padding:3px 8px;min-height:28px}
      .dsh-persona-chat .dsh-chat-update-actions button:first-of-type{background:color-mix(in srgb,var(--chat-brand) 9%,var(--chat-bg));border-color:color-mix(in srgb,var(--chat-brand) 28%,var(--chat-border))}
      @container chat-updates (max-width:335px){
        .dsh-persona-context-notices summary,.dsh-persona-context-notices ul{padding-inline:10px}
        .dsh-chat-update-actions{gap:4px}
        .dsh-persona-chat .dsh-chat-update-actions button{padding-inline:5px}
      }
      /* The room owns its controls; MarkdownText owns the controls inside a reply. */
      .dsh-persona-chat :not(:where(.dsh-persona-chat-body *)){box-sizing:border-box}
      .dsh-persona-chat :is(button,select,textarea):not(:where(.dsh-persona-chat-body *)){font:inherit;color:inherit}
      .dsh-persona-chat button:not(:where(.dsh-persona-chat-body *)){cursor:pointer;border:1px solid var(--chat-border);border-radius:7px;background:var(--chat-bg);padding:5px 10px;min-height:32px}
      .dsh-persona-chat button:not(:where(.dsh-persona-chat-body *)):disabled{opacity:.5;cursor:default}
      .dsh-persona-chat :is(button,select,textarea,input,summary,a):not(:where(.dsh-persona-chat-body *)):focus-visible{outline:2px solid var(--chat-brand);outline-offset:2px}
      .dsh-persona-chat-top{flex:none;min-height:64px;height:auto;margin:0;transform:none;overflow:visible;display:flex;align-items:center;gap:10px;padding:13px 15px;border-bottom:1px solid var(--chat-border);background:var(--chat-bg)}.dsh-persona-chat-title{min-width:0;flex:1}.dsh-persona-chat-title strong{display:block;font-size:14px}.dsh-persona-chat-title small{display:block;color:var(--chat-muted);font-size:11px}.dsh-persona-chat-top button{padding:3px 8px;font-size:12px}
      .dsh-persona-chat select:not(:where(.dsh-persona-chat-body *)){max-width:100%;min-width:0;border:0;border-radius:5px;background:var(--chat-soft);padding:3px 5px;font-size:13px}
      .dsh-persona-chat{--chat-brand-ink:color-mix(in srgb,var(--chat-brand) 55%,var(--chat-text))}
      .dsh-persona-chat-avatar{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:10px;background:var(--chat-soft);border:1px solid var(--chat-border);font-size:13px;font-weight:600}.dsh-persona-chat-top>.dsh-persona-chat-avatar{color:var(--chat-brand-ink);width:36px;height:36px}
      .dsh-persona-chat-avatar-spacer{display:block;flex:none;width:32px;height:32px}.dsh-persona-chat-message[data-chat-continuation=true]{margin-top:-6px}
      .dsh-persona-chat-input-state{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:7px;margin:-5px 0 13px;font-size:10px;line-height:1.6;color:var(--chat-muted)}.dsh-persona-chat-input-state button{font-size:10px!important;min-height:24px!important;padding:1px 7px!important}
      .dsh-persona-chat-thread{position:relative;min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:16px 14px;background:var(--chat-soft);scroll-padding:14px}.dsh-persona-chat-time{text-align:center;font-size:10px;color:var(--chat-muted);margin:0 0 14px}.dsh-persona-chat-message{display:flex;align-items:flex-start;gap:8px;margin:0 0 12px}.dsh-persona-chat-message[data-user=true]{flex-direction:row-reverse}.dsh-persona-chat-bubble{max-width:calc(100% - 48px);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:3px 12px 12px;padding:9px 12px}.dsh-persona-chat-message[data-user=true]>.dsh-persona-chat-bubble{background:var(--chat-brand);color:#fff;border-color:transparent;border-radius:12px 3px 12px 12px}.dsh-persona-chat-turn-state{font-size:11px;color:var(--chat-muted);text-align:right;margin:-5px 0 14px}.dsh-persona-chat-turn-state button{font-size:11px;padding:2px 8px;min-height:26px;margin-left:8px}
      .dsh-persona-chat-empty{height:100%;min-height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:var(--chat-muted);gap:8px;padding:18px}.dsh-persona-chat-empty strong{font-size:15px;color:var(--chat-text)}.dsh-persona-chat-empty p{margin:0;font-size:12px;max-width:270px}.dsh-persona-chat-compose{flex:none;padding:12px 14px;background:var(--chat-bg);border:0}.dsh-persona-chat-compose textarea{display:block;width:100%;min-height:70px;max-height:140px;resize:vertical;border:0;outline:0;background:transparent;line-height:1.65;padding:2px;color:var(--chat-text)}.dsh-persona-chat-compose-row{margin-top:6px;display:flex;align-items:center;justify-content:space-between;gap:10px}.dsh-persona-chat-compose-row small{font-size:10px;color:var(--chat-muted)}.dsh-persona-chat-compose button[data-primary]{background:var(--chat-brand);color:#fff;border-color:transparent;min-width:68px}.dsh-persona-chat-info{flex:none;font-size:11px;color:var(--chat-muted);padding:7px 14px;border-bottom:1px solid var(--chat-border);overflow-wrap:anywhere}.dsh-persona-chat-info button{font-size:11px;min-height:25px;margin-left:6px}
      .dsh-persona-chat-suggest{padding-bottom:8px;margin-bottom:7px;border-bottom:1px solid var(--chat-border)}.dsh-persona-chat-suggest-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px}.dsh-persona-chat-suggest-head label{display:flex;align-items:center;gap:5px}.dsh-persona-chat-suggest-head button{font-size:11px;min-height:28px;padding:3px 8px}.dsh-persona-chat-suggest small{display:block;font-size:10px;color:var(--chat-muted);margin:5px 0}.dsh-persona-chat-suggestions{max-height:155px;overflow:auto;display:grid;gap:5px}.dsh-persona-chat-suggestions button{font-size:12px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--chat-soft)}
      @media(max-width:520px){.dsh-persona-chat,.dsh-persona-chat[data-wide=true]{right:8px;bottom:max(8px,env(safe-area-inset-bottom));width:calc(100vw - 16px);height:calc(100dvh - 24px);border-radius:12px}.dsh-persona-chat-top{padding:10px}.dsh-persona-chat-compose-row small{max-width:200px}.dsh-persona-chat-top button{font-size:11px;padding:3px 6px}}
      .dsh-persona-chat-top{display:grid;grid-template-columns:36px minmax(0,1fr) repeat(4,auto);gap:9px}.dsh-persona-chat-title{display:contents}.dsh-persona-chat-title strong{grid-column:2;grid-row:1}.dsh-persona-chat-title select{grid-column:1/-1;grid-row:2;width:100%;padding:7px 9px;background:var(--chat-soft);border:1px solid var(--chat-border);border-radius:7px}.dsh-persona-chat-top>.dsh-persona-chat-avatar{grid-column:1;grid-row:1}.dsh-persona-chat-top>button{grid-row:1}
      .dsh-persona-chat-compose textarea{padding:9px 10px;border:1px solid var(--chat-border);border-radius:9px;background:var(--chat-soft);font-size:13px;box-shadow:none}.dsh-persona-chat-compose textarea:focus-visible{outline:none!important;border-color:#7890e8;box-shadow:0 0 0 2px #7185e520}
      .dsh-persona-chat-thread-wrap{position:relative;min-height:0;flex:1;display:flex;overflow:hidden}
      /* Sticky code banners belong to the scrolling messages, below room panels and the jump button. */
      .dsh-persona-chat-thread{isolation:isolate;min-width:0;width:100%}
      .dsh-persona-chat-thread[data-following=true]{overflow-anchor:none}
      .dsh-persona-chat-thread-content{display:flow-root}
      .dsh-persona-chat .dsh-persona-chat-quote-action{align-self:center;flex:none;display:grid;place-items:center;width:26px;height:28px;min-height:28px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--chat-muted);opacity:0;pointer-events:none}
      .dsh-persona-chat .dsh-persona-chat-quote-action:is(:hover,:focus-visible){background:var(--chat-soft);color:var(--chat-text)}
      .dsh-persona-chat-message:has(>.dsh-persona-chat-quote-action)>.dsh-persona-chat-bubble{max-width:calc(100% - 70px)}
      .dsh-persona-chat-message:has(>.dsh-persona-chat-quote-action~.dsh-persona-chat-quote-action)>.dsh-persona-chat-bubble{max-width:calc(100% - 108px)}
      .dsh-persona-chat-message:has(>.dsh-persona-chat-quote-action~.dsh-persona-chat-quote-action~.dsh-persona-chat-quote-action)>.dsh-persona-chat-bubble{max-width:calc(100% - 144px)}
      .dsh-chat-discussion{flex:none;min-width:0;max-height:48%;overflow:auto;scroll-padding-top:50px;overscroll-behavior:contain;background:var(--chat-bg);border-block:1px solid var(--chat-border);padding:0 10px 8px;font-size:12px;line-height:1.6;overflow-wrap:anywhere;--dsh-persona-border:var(--chat-border);--dsh-persona-soft:var(--chat-soft);--dsh-persona-muted:var(--chat-muted);--dsh-persona-accent:var(--chat-brand-ink)}
      .dsh-chat-discussion-head{position:sticky;z-index:1;top:0;background:var(--chat-bg);display:flex;align-items:center;gap:6px;padding-block:6px}
      .dsh-chat-discussion-head strong{margin-right:auto}
      .dsh-chat-discussion .dsh-persona-room-discussion{margin:0}
      .dsh-chat-discussion :is(input,select,blockquote){min-width:0;max-width:100%;box-sizing:border-box;margin-inline:0}
      .dsh-chat-discussion summary{cursor:pointer}
      .dsh-persona-chat-message:hover>.dsh-persona-chat-quote-action,.dsh-persona-chat-message:focus-within>.dsh-persona-chat-quote-action{opacity:1;pointer-events:auto}
      .dsh-persona-chat .dsh-persona-chat-quote-action[data-bookmarked=true]{opacity:1;pointer-events:auto;color:var(--chat-brand)}
      .dsh-persona-chat-bookmarks,.dsh-persona-chat-bookmarks form,.dsh-persona-chat-bookmarks label{display:grid;gap:6px;min-width:0;overflow-wrap:anywhere}
      .dsh-persona-chat-info[role=dialog]{min-height:0;max-height:min(52dvh,55%);flex-shrink:1;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain}
      .dsh-persona-chat-bookmarks>section{min-width:0;padding-block:5px;border-top:1px solid var(--chat-border)}
      .dsh-persona-chat-bookmarks small{color:var(--chat-muted)}.dsh-persona-chat-bookmarks p{margin:3px 0 6px;white-space:pre-wrap}
      .dsh-persona-chat :is(.dsh-persona-chat-info,.dsh-persona-chat-bookmarks) :is(textarea,input:not([type=checkbox],[type=radio]),select){min-width:0;max-width:100%;border:1px solid var(--chat-border);border-radius:7px;padding:5px 8px;background:var(--chat-bg);color:var(--chat-text);font:inherit;font-size:13px}
      .dsh-persona-chat :is(.dsh-persona-chat-bookmarks,.dsh-persona-chat-info[role=dialog]) blockquote{white-space:pre-wrap;margin:4px 0;padding-inline-start:8px;border-inline-start:2px solid var(--chat-border)}
      .dsh-persona-chat .dsh-persona-chat-bookmarks p{font-size:13px;color:var(--chat-text)}
      .dsh-persona-chat-bookmarks :is(textarea,input){width:100%;box-sizing:border-box}.dsh-persona-chat-bookmarks>button{justify-self:start}
      .dsh-persona-chat-bookmark-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px}.dsh-persona-chat-bookmark-actions strong{flex:1}.dsh-persona-chat .dsh-persona-chat-bookmark-actions button{margin:0}
      .dsh-persona-chat-remember-request{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 8px}.dsh-persona-chat-remember-request button{margin:0}
      .dsh-persona-chat-remember-request>.dsh-persona-chat-bookmark-actions{flex-wrap:wrap;justify-content:flex-end}
      .dsh-persona-member-memory{margin-top:8px}.dsh-persona-member-memory>section{padding:8px 0}
      .dsh-persona-chat-room-panel fieldset{display:grid;gap:5px;min-width:0;margin:10px 0;padding:7px 9px;border:1px solid var(--chat-border);border-radius:7px}.dsh-persona-chat-room-panel fieldset label{display:flex;align-items:center;gap:5px}
      .dsh-persona-chat-quote{display:flex;align-items:flex-start;gap:8px;border-inline-start:2px solid currentColor;padding:4px 8px;margin:2px 0 7px;min-width:0;opacity:.9;font-size:11px;line-height:1.5;white-space:normal}
      .dsh-persona-chat-quote>div{flex:1;min-width:0}.dsh-persona-chat-quote strong{display:block;font-size:10px}.dsh-persona-chat-quote-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap}.dsh-persona-chat-quote[data-expanded=true] .dsh-persona-chat-quote-text{display:block;max-height:min(160px,22dvh);overflow:auto}.dsh-persona-chat-quote small{display:block;margin-top:3px}.dsh-persona-chat-quote-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.dsh-persona-chat-quote>.dsh-persona-chat-quote-actions{display:flex;align-items:center;gap:3px;flex:none}
      .dsh-persona-chat .dsh-persona-chat-quote button{flex:none;min-height:22px;min-width:22px;padding:0 4px;border:0;background:transparent;color:inherit}
      .dsh-persona-chat-quote[data-draft=true]{flex:none;margin:0;padding:6px 9px;border-color:var(--chat-brand);border-radius:3px;background:var(--chat-soft);color:var(--chat-muted)}
      .dsh-persona-chat-quoted-highlight{outline:2px solid var(--chat-brand);outline-offset:3px;border-radius:10px}
      @media(hover:none){.dsh-persona-chat .dsh-persona-chat-quote-action{opacity:.65;pointer-events:auto}}
      .dsh-persona-chat-bubble{min-width:0;font-family:inherit;line-height:1.7}.dsh-persona-chat-body{white-space:normal;font:var(--dsw-font-markdown-base,inherit);line-height:1.7;min-width:0;max-width:100%;overflow-wrap:anywhere}.dsh-persona-chat-body>div{margin-block:0}.dsh-persona-chat-body :is(p,ul,ol,blockquote,pre):first-child{margin-top:0}.dsh-persona-chat-body :is(p,ul,ol,blockquote,pre):last-child{margin-bottom:0}.dsh-persona-chat-body pre{max-width:100%;overflow-x:auto}.dsh-persona-chat-body table{max-width:100%}.dsh-persona-chat-body img{max-width:100%;height:auto}
      .dsh-persona-chat-typing .dsh-persona-chat-bubble{display:flex;align-items:center;gap:1px;min-height:40px;padding:8px 12px;color:var(--chat-muted);background:var(--chat-bg);border-style:dashed;border-radius:3px 12px 12px;font-size:12px}.dsh-persona-chat-typing-dots{display:inline-flex;width:1.8em;font-family:ui-monospace,monospace;overflow:hidden;vertical-align:bottom}.dsh-persona-chat-typing-dots>span{display:inline-block;width:0;overflow:hidden;white-space:nowrap;animation:dsh-persona-chat-ellipsis 1.4s steps(3,end) infinite}
      @keyframes dsh-persona-chat-ellipsis{0%,10%{width:0}80%,100%{width:1.8em}}
      .dsh-persona-chat button.dsh-persona-chat-jump{position:absolute;right:14px;bottom:12px;z-index:1;border-radius:18px;padding:4px 12px;min-height:30px;font-size:11px;box-shadow:0 3px 12px #0002;color:var(--chat-muted);background:var(--chat-bg)}
      .dsh-persona-chat-wait{flex:none;margin:0;padding:3px 12px 6px;color:var(--chat-muted);font-size:11px;line-height:1.6;overflow-wrap:anywhere}.dsh-persona-chat-wait summary{cursor:pointer}.dsh-persona-chat-wait>span{display:block;padding-top:3px}
      @media(prefers-reduced-motion:reduce){.dsh-persona-chat-typing-dots>span{animation:none;width:1.8em}}
      @media(max-width:520px){.dsh-persona-chat-top{gap:7px;grid-template-columns:32px minmax(0,1fr) repeat(4,auto)}.dsh-persona-chat-top>.dsh-persona-chat-avatar{width:32px;height:32px}}
      .dsh-persona-chat{--chat-top-safe:max(52px,env(safe-area-inset-top,0px));box-sizing:border-box;right:16px;bottom:max(12px,env(safe-area-inset-bottom,0px));height:min(650px,calc(100dvh - var(--chat-top-safe) - max(12px,env(safe-area-inset-bottom,0px))));max-height:calc(100dvh - var(--chat-top-safe) - max(12px,env(safe-area-inset-bottom,0px)));-webkit-app-region:no-drag}
      .dsh-persona-chat[data-wide=true]{width:min(780px,calc(100vw - 32px));height:min(780px,calc(100dvh - var(--chat-top-safe) - max(12px,env(safe-area-inset-bottom,0px))))}
      .dsh-persona-chat-top{grid-template-columns:28px minmax(0,1fr) auto;gap:6px 8px;min-height:0;padding:9px 12px 8px}.dsh-persona-chat-top>.dsh-persona-chat-avatar{width:28px;height:28px}.dsh-persona-chat-title{display:block;grid-column:2;grid-row:1;font-size:14px;line-height:28px;min-width:0}.dsh-persona-chat-actions{grid-column:3;grid-row:1;display:flex;align-items:center;gap:4px}.dsh-persona-chat-actions button{min-height:27px;padding:2px 7px;font-size:11px}
      .dsh-persona-chat-context-row{grid-column:1/-1;grid-row:2;display:flex;align-items:center;gap:7px;min-width:0}.dsh-persona-chat-context-row select{flex:1;min-width:0;width:0;max-width:100%;padding:4px 7px;border:1px solid var(--chat-border);background:var(--chat-soft);font-size:12px;line-height:20px;height:29px;border-radius:6px}.dsh-persona-chat-context-row button{flex:none;font-size:11px;min-height:29px;padding:3px 8px;white-space:nowrap}.dsh-persona-chat-sources{max-height:28%;flex:0 1 auto;min-height:0;padding:6px 12px}.dsh-persona-chat-sources>p:first-child{margin-top:0}
      .dsh-persona-chat-thread-wrap{min-height:min(84px,18dvh)}.dsh-persona-chat-thread{padding:12px}.dsh-persona-chat-empty{min-height:0;gap:7px;padding:12px}.dsh-persona-chat-empty strong{font-size:14px}.dsh-persona-chat-empty p{font-size:11px;max-width:240px;line-height:1.65}
      .dsh-persona-chat-compose{padding:8px 12px;min-height:0;max-height:56%;display:flex;flex-direction:column;gap:6px;overflow:auto;container:chat-compose / inline-size}.dsh-persona-chat-compose textarea{flex:0 1 auto;height:56px;min-height:48px;max-height:none;resize:none;padding:7px 9px;border-radius:8px;font-size:13px}.dsh-persona-chat[data-compose-expanded=true] .dsh-persona-chat-compose textarea{height:clamp(88px,26dvh,220px);min-height:64px}
      .dsh-persona-chat-compose-row{flex:none;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px;margin-top:0;min-height:29px;position:sticky;bottom:0;z-index:1;background:var(--chat-bg)}
      .dsh-persona-chat-compose-tools,.dsh-persona-chat-compose-actions{display:flex;align-items:center;gap:7px;min-width:0}.dsh-persona-chat-compose-tools{flex-wrap:wrap;row-gap:3px}.dsh-persona-chat-compose-actions{justify-content:flex-end}
      .dsh-persona-chat-compose-tools label{display:flex;align-items:center;gap:5px;font-size:11px;white-space:nowrap;min-height:26px}.dsh-persona-chat-compose-tools input[type=checkbox]{margin:0;accent-color:var(--chat-brand)}.dsh-persona-chat-compose-short{display:none}
      .dsh-persona-chat-compose-actions small{font-size:10px;color:var(--chat-muted);white-space:nowrap}.dsh-persona-chat-compose-row button{min-height:29px;padding:3px 9px;font-size:12px;white-space:nowrap}.dsh-persona-chat-compose-row button[data-primary]{min-width:56px}.dsh-persona-chat-compose-row .dsh-persona-chat-compose-expand{display:grid;place-items:center;width:28px;min-width:28px;padding:4px;background:transparent;border-color:transparent;color:var(--chat-muted)}.dsh-persona-chat-compose-expand:hover{background:var(--chat-soft);border-color:var(--chat-border)}.dsh-persona-chat-compose-expand svg{display:block}
      @container chat-compose (max-width:520px){.dsh-persona-chat-compose-actions small{display:none}}
      @container chat-compose (max-width:430px){.dsh-persona-chat-compose-full{display:none}.dsh-persona-chat-compose-short{display:inline}}
      @container chat-compose (max-width:350px){.dsh-persona-chat-compose-row,.dsh-persona-chat-compose-tools,.dsh-persona-chat-compose-actions{column-gap:5px}.dsh-persona-chat-compose-row button{padding-inline:6px}.dsh-persona-chat-compose-tools label{font-size:10px;gap:3px}.dsh-persona-chat-compose-row .dsh-persona-chat-compose-expand{width:24px;min-width:24px}}
      .dsh-persona-chat-suggest{flex:0 1 auto;min-height:0;max-height:150px;overflow:auto;padding-bottom:6px;margin:0;border-bottom:1px solid var(--chat-border)}.dsh-persona-chat-suggest-head{font-size:11px;color:var(--chat-muted)}.dsh-persona-chat-suggest-head>small{margin:0;flex:1}.dsh-persona-chat-suggest-head>button{flex:none}.dsh-persona-chat-suggestions{max-height:110px}
      @media(max-width:520px){.dsh-persona-chat,.dsh-persona-chat[data-wide=true]{right:8px;bottom:max(8px,env(safe-area-inset-bottom,0px));width:calc(100vw - 16px);height:calc(100dvh - var(--chat-top-safe) - max(8px,env(safe-area-inset-bottom,0px)));max-height:calc(100dvh - var(--chat-top-safe) - max(8px,env(safe-area-inset-bottom,0px)))}.dsh-persona-chat-top{grid-template-columns:28px minmax(0,1fr) auto;padding:8px 10px 7px;gap:5px 7px}.dsh-persona-chat-top>.dsh-persona-chat-avatar{width:28px;height:28px}.dsh-persona-chat-actions{gap:3px}.dsh-persona-chat-actions button{padding:2px 6px}.dsh-persona-chat-compose{padding:7px 10px}}
    `;
    const CHAT_APPEARANCE_CSS = `
      .dsh-persona-chat-themes{min-width:0;margin:4px 0 14px;padding:0 0 12px;border:0;border-bottom:1px solid var(--chat-border)}
      .dsh-persona-chat-themes legend{padding:0;margin-bottom:8px;font-weight:600;font-size:13px}
      .dsh-persona-chat-swatches{display:flex;flex-wrap:wrap;gap:6px}
      .dsh-persona-chat-swatches label{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid transparent;border-radius:7px;font-size:12px;cursor:pointer}
      .dsh-persona-chat-swatches label:has(:checked){border-color:color-mix(in srgb,var(--swatch) 50%,var(--chat-border));background:color-mix(in srgb,var(--swatch) 9%,var(--chat-bg))}
      .dsh-persona-chat-swatches input{appearance:none;display:grid;place-content:center;width:16px;height:16px;flex:none;margin:0;border:1px solid var(--swatch);border-radius:50%;background:var(--swatch);cursor:pointer}
      .dsh-persona-chat-swatches input:checked::after{content:'';width:7px;height:4px;border:solid white;border-width:0 0 2px 2px;transform:translateY(-1px) rotate(-45deg)}
      .dsh-persona-chat-swatches input:focus-visible{outline:2px solid var(--chat-text);outline-offset:2px}
      @media(forced-colors:active){.dsh-persona-chat-swatches input{appearance:auto}.dsh-persona-chat-swatches input:checked::after{display:none}}
      .dsh-persona-chat-appearance{position:absolute;z-index:2;top:8px;right:8px;width:calc(100% - 16px);height:calc(100% - 16px);max-height:calc(100% - 16px);box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;padding:0;border:1px solid var(--chat-border);border-radius:12px;background:var(--chat-bg);box-shadow:0 12px 32px #0003}
      .dsh-persona-chat-settings-heading{position:relative;flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0;padding:12px 14px 10px;background:var(--chat-bg,var(--dsw-alias-bg-layer-1,#fff))}
      .dsh-persona-chat-settings-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;box-sizing:border-box;padding:4px 14px 14px;background:var(--chat-bg,var(--dsw-alias-bg-layer-1,#fff))}
    `;
    const ROOM_CHAT_CSS = `
      .dsh-persona-chat-compose{position:relative}
      .dsh-persona-chat-compose[data-image-dragging=true]{outline:2px dashed var(--chat-brand);outline-offset:-4px;background:color-mix(in srgb,var(--chat-brand) 7%,var(--chat-bg))}.dsh-persona-chat-drop-hint{position:absolute;inset:0;z-index:1;display:grid;place-items:center;pointer-events:none;background:color-mix(in srgb,var(--chat-bg) 90%,transparent);border-radius:8px;font-size:13px;color:var(--chat-brand-ink)}
      .dsh-persona-room-avatar-display{position:relative}.dsh-persona-chat-member-activity{position:absolute;right:-2px;top:-2px;display:flex;align-items:center;gap:2px;padding:2px;border-radius:8px;background:var(--chat-bg);pointer-events:none}.dsh-persona-chat-member-activity i{display:block;width:6px;height:6px;border-radius:50%;background:#299b66}.dsh-persona-chat-member-activity[data-state=listening] i{animation:dsh-chat-listening 1.8s ease-in-out infinite}.dsh-persona-chat-member-activity[data-state=typing]{right:-6px}.dsh-persona-chat-member-activity[data-state=typing] i{width:3px;height:3px;opacity:.25;animation:dsh-chat-member-typing 1.2s ease-in-out infinite}.dsh-persona-chat-member-activity[data-state=typing] i:nth-child(2){animation-delay:.18s}.dsh-persona-chat-member-activity[data-state=typing] i:nth-child(3){animation-delay:.36s}
      @keyframes dsh-chat-listening{0%,100%{opacity:.4}50%{opacity:1}}@keyframes dsh-chat-member-typing{0%,65%,100%{opacity:.25}20%,45%{opacity:1}}
      @media(prefers-reduced-motion:reduce){.dsh-persona-chat-member-activity i{animation:none!important;opacity:1!important}}
      .dsh-persona-chat-images{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px;max-width:100%}.dsh-persona-chat-images a{display:block;max-width:min(210px,100%);line-height:0}.dsh-persona-chat-images img{display:block;max-width:100%;max-height:150px;object-fit:contain;border-radius:7px}.dsh-persona-chat-images>span{font-size:11px;color:var(--chat-muted)}
      .dsh-persona-chat-image-drafts{display:flex;gap:7px;flex:none;overflow-x:auto;padding:3px 3px 5px}.dsh-persona-chat-image-drafts>div{position:relative;flex:none;width:68px;height:60px}.dsh-persona-chat-image-drafts img{width:68px;height:60px;object-fit:cover;border-radius:7px;border:1px solid var(--chat-border)}.dsh-persona-chat-image-drafts button{position:absolute;top:-3px;right:-3px;min-height:22px!important;width:22px;padding:0!important;border-radius:50%!important;font-size:15px!important}
      .dsh-persona-chat-image-note{flex:none;font-size:11px;color:var(--chat-muted);line-height:1.7;overflow-wrap:anywhere}.dsh-persona-chat-image-note button{margin-left:6px;min-height:25px;font-size:11px}
      .dsh-persona-chat-dock{--chat-bg:var(--dsw-alias-bg-layer-1,#fff);--chat-border:var(--dsw-alias-border-l1,#d6dfe9);--chat-soft:var(--dsw-alias-bg-layer-2,#f3f5f8);--chat-muted:var(--dsw-alias-label-secondary,#65758a);--chat-text:var(--dsw-alias-label-primary,#203044);--chat-brand:${CHAT_THEMES[0].color};position:fixed;z-index:1100;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));display:flex;align-items:center;gap:2px;max-width:calc(100vw - 32px);padding:3px 4px 3px 3px;border:1px solid var(--chat-border);border-radius:18px;background:var(--chat-bg);box-shadow:0 3px 16px #0002;color:var(--chat-text);font:12px/1.35 system-ui,sans-serif}
      .dsh-persona-chat-dock button{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:2px 6px;border:0;border-radius:12px;background:transparent;color:inherit;cursor:pointer;font:inherit}.dsh-persona-chat-dock button:hover{background:var(--chat-soft)}.dsh-persona-chat-dock button:focus-visible{outline:2px solid var(--chat-brand);outline-offset:1px}.dsh-persona-chat-dock button:first-of-type{padding-left:2px;min-height:36px}.dsh-persona-chat-dock button:last-of-type{color:var(--chat-muted);width:24px;height:28px;font-size:16px}.dsh-persona-chat-dock .dsh-persona-room-avatar{width:30px;height:30px}
      .dsh-persona-chat-dock-count{min-width:16px;box-sizing:border-box;padding:2px 4px;border-radius:10px;text-align:center;background:var(--chat-brand);color:#fff;font:600 10px/1.2 system-ui,sans-serif;font-variant-numeric:tabular-nums}.dsh-persona-chat-dock-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
      @keyframes dsh-persona-chat-arrived{0%,100%{transform:scale(1)}45%{transform:scale(1.22)}}@media(prefers-reduced-motion:no-preference){.dsh-persona-chat-dock-count{animation:dsh-persona-chat-arrived .52s ease-out 2}}
      @media(max-width:380px){
        .dsh-persona-chat .dsh-persona-chat-top[data-room=true]{grid-template-columns:40px minmax(0,1fr) repeat(3,30px);gap:2px 4px}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-room-avatar-display{grid-column:1;grid-row:1/span 2}
        .dsh-persona-chat-top[data-room=true] :is(.dsh-persona-chat-room-heading,.dsh-persona-chat-actions){display:contents}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-title{grid-column:2;grid-row:1}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-tools{grid-column:2/4;grid-row:2}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-actions button{padding:1px;min-height:24px;font-size:11px;grid-row:1}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-actions button:nth-child(-n+2){grid-row:2;min-height:20px;border:none;color:var(--chat-muted)}
        .dsh-persona-chat-actions button:nth-child(3){grid-column:3}.dsh-persona-chat-actions button:is(:nth-child(1),:nth-child(4)){grid-column:4}.dsh-persona-chat-actions button:is(:nth-child(2),:nth-child(5)){grid-column:5}
      }
      .dsh-persona-chat-top[data-room=true]{grid-template-columns:44px minmax(0,1fr) auto}.dsh-persona-chat-room-heading{grid-column:2;grid-row:1;min-width:0;display:flex;flex-direction:column;gap:2px}.dsh-persona-chat-room-title{display:flex;align-items:center;gap:5px;min-width:0;min-height:20px!important;border:0!important;background:transparent!important;padding:0!important;text-align:left;font-weight:600;font-size:13px!important;line-height:20px}.dsh-persona-chat-room-title>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dsh-persona-chat-room-title>span:last-child{font-size:10px;color:var(--chat-muted)}.dsh-persona-room-avatar-display{grid-column:1;grid-row:1;align-self:center}.dsh-persona-chat-room-tools{display:flex;align-items:center;gap:10px;min-width:0}.dsh-persona-chat-room-tools button{border:0;min-height:20px;padding:0;font-size:10px;background:transparent;white-space:nowrap;color:var(--chat-muted)}.dsh-persona-chat-room-tools button:is(:hover,[aria-expanded=true]){color:var(--chat-brand-ink)}.dsh-persona-chat-room-heading+.dsh-persona-chat-actions{align-self:start}
      .dsh-persona-room-avatar{--room-avatar-letter:9px;position:relative;display:block;width:44px;height:44px;flex:none;isolation:isolate}.dsh-persona-room-avatar-tile{position:absolute;display:block;border:1px solid var(--chat-bg);border-radius:24%;background:var(--chat-bg);transform:translate(-50%,-50%) rotate(var(--tile-angle,0deg));transform-origin:center;box-shadow:0 1px 0 var(--chat-border),0 2px 4px #0002}.dsh-persona-room-avatar-tile::after{content:'';position:absolute;inset:0;border-radius:inherit;background:linear-gradient(135deg,#ffffff0c,transparent 55%);pointer-events:none}.dsh-persona-room-avatar[data-count='1']{--room-avatar-letter:12px}.dsh-persona-room-avatar[data-count='2']{--room-avatar-letter:10px}.dsh-persona-room-avatar-more{display:grid;place-items:center;color:var(--chat-muted);background:var(--chat-soft);font-size:var(--room-avatar-letter);line-height:1;font-weight:600}.dsh-persona-chat-empty>.dsh-persona-room-avatar{--room-avatar-letter:12px;width:64px;height:64px;margin-bottom:5px}.dsh-persona-chat-mentions{display:block;font-size:9px;line-height:1.4;opacity:.72;margin-bottom:3px;font-weight:400}
      .dsh-persona-chat-participants{min-width:0;flex:none;container:chat-participants / inline-size}
      .dsh-persona-chat-room-tools{container:chat-room-tools / inline-size;column-gap:clamp(3px,1.3cqi,8px);flex-wrap:nowrap}
      @media(min-width:381px){
        .dsh-persona-chat-top[data-room=true]{row-gap:1px;padding-block:7px}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-heading{display:contents}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-room-avatar-display{grid-row:1/span 2}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-title{grid-column:2;grid-row:1}
        .dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-tools{grid-column:2/-1;grid-row:2}
      }
      .dsh-persona-chat-source-short{display:none}
      @container chat-room-tools (max-width:210px){.dsh-persona-chat-source-full{display:none}.dsh-persona-chat-source-short{display:inline}}
      @container chat-room-tools (max-width:180px){
        .dsh-persona-chat-room-tools button[aria-label='整理工作指令']{font-size:0}
        .dsh-persona-chat-room-tools button[aria-label='整理工作指令']::after{content:'指令';font-size:10px}
      }
      .dsh-persona-chat-recipient{display:flex;align-items:center;gap:2px 5px;min-width:0;padding:2px}
      .dsh-persona-chat-recipient-broadcast{flex:none;font-size:11px;color:var(--chat-muted);white-space:nowrap}
      .dsh-persona-chat-recipient-broadcast-short{display:none}
      .dsh-persona-chat button.dsh-persona-chat-recipient-option{display:inline-flex;align-items:center;gap:5px;min-width:36px;max-width:142px;min-height:30px;padding:3px 7px 3px 4px;border:0;border-radius:9px;background:transparent;font:inherit;font-size:11px;line-height:18px;color:var(--chat-muted);text-align:start}
      .dsh-persona-chat-recipient-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dsh-persona-chat-recipient-portrait{position:relative;display:inline-flex;flex:none}
      .dsh-persona-chat-recipient-option .dsh-persona-chat-avatar{width:22px;height:22px;border-radius:7px;font-size:9px}
      .dsh-persona-chat button.dsh-persona-chat-recipient-option[aria-checked=true]{background:color-mix(in srgb,var(--chat-brand) 12%,var(--chat-bg));color:var(--chat-text);font-weight:600}
      .dsh-persona-chat-recipient-portrait::after{content:'✓';position:absolute;right:-2px;bottom:-1px;display:grid;place-items:center;width:11px;height:11px;border:1px solid var(--chat-bg);border-radius:50%;background:var(--chat-brand);color:white;font:bold 8px/1 system-ui;pointer-events:none;opacity:0}
      .dsh-persona-chat-recipient-option[aria-checked=true] .dsh-persona-chat-recipient-portrait::after{opacity:1}
      .dsh-persona-chat-recipient-option[aria-checked=true] .dsh-persona-chat-recipient-portrait[data-order]::after{content:attr(data-order)}
      .dsh-persona-chat-recipient-option:not(:disabled):hover{background:var(--chat-soft)}
      @container chat-participants (max-width:460px){.dsh-persona-chat-recipient[data-density=large]{--recipient-name-display:none;--recipient-padding:3px;--recipient-min:28px;--recipient-justify:center;gap:2px}}
      @container chat-participants (max-width:350px){.dsh-persona-chat-recipient[data-density=medium]{--recipient-name-display:none;--recipient-padding:3px;--recipient-min:28px;--recipient-justify:center;gap:2px}}
      @container chat-participants (max-width:310px){.dsh-persona-chat-recipient[data-density=large] .dsh-persona-chat-recipient-broadcast-full{display:none}.dsh-persona-chat-recipient[data-density=large] .dsh-persona-chat-recipient-broadcast-short{display:inline}}
      @container chat-participants (max-width:270px){.dsh-persona-chat-recipient:is([data-density=medium],[data-density=large]){flex-wrap:wrap}.dsh-persona-chat-recipient[data-density=large] .dsh-persona-chat-recipient-broadcast{display:none}}
      @container chat-participants (max-width:220px){.dsh-persona-chat-recipient{--recipient-name-display:none;--recipient-padding:3px;--recipient-min:28px;--recipient-justify:center;flex-wrap:wrap}.dsh-persona-chat-recipient-broadcast{display:none}}
      .dsh-persona-chat .dsh-persona-chat-recipient button.dsh-persona-chat-recipient-option{min-width:var(--recipient-min,36px);padding-inline:var(--recipient-padding,4px) var(--recipient-padding,7px);justify-content:var(--recipient-justify,flex-start)}
      .dsh-persona-chat-recipient-name{display:var(--recipient-name-display,block)}
      .dsh-persona-chat-room-panel{position:absolute;z-index:5;inset:84px 10px auto;max-height:calc(100% - 98px);overflow:auto;padding:12px;border:1px solid var(--chat-border);border-radius:11px;background:var(--chat-bg);box-shadow:0 12px 35px #0003;font-size:12px}.dsh-persona-chat-room-panel header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}.dsh-persona-chat-room-panel header button{min-height:25px;padding:2px 7px;font-size:11px}.dsh-persona-chat-room-panel p{font-size:11px;color:var(--chat-muted);line-height:1.7}.dsh-persona-chat-room-panel input[type=text]{box-sizing:border-box;width:100%;padding:7px 9px;margin:6px 0 10px;border:1px solid var(--chat-border);border-radius:7px;background:var(--chat-soft);font:inherit;color:inherit}.dsh-persona-chat-room-list{display:grid;gap:5px}.dsh-persona-chat-room-list>button{display:flex;align-items:center;gap:9px;width:100%;text-align:left}.dsh-persona-chat-room-list>button[aria-pressed=true]{border-color:var(--chat-brand);background:var(--chat-soft)}.dsh-persona-chat-room-list>button>span:last-child{min-width:0;display:grid;gap:2px}.dsh-persona-chat-room-list strong{font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.dsh-persona-chat-room-list small{font-size:10px;color:var(--chat-muted)}.dsh-persona-chat-room-buttons{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.dsh-persona-chat-room-buttons button{font-size:12px;min-height:29px}
      .dsh-persona-chat-room-members{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:8px 0}.dsh-persona-chat-room-members label{display:flex;align-items:center;gap:6px;min-width:0;padding:6px;border:1px solid var(--chat-border);border-radius:7px}.dsh-persona-chat-room-members label>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dsh-persona-chat-room-members .dsh-persona-chat-avatar{width:26px;height:26px;font-size:10px}.dsh-persona-chat-speaker{display:block;font-size:10px;line-height:1.5;color:var(--chat-muted);margin-bottom:3px}.dsh-persona-chat-message[data-user=true] .dsh-persona-chat-speaker{color:inherit;opacity:.8}.dsh-persona-chat-room-loading{padding:24px;display:grid;gap:10px;font-size:12px}
      .dsh-persona-chat{--chat-hair:color-mix(in srgb,var(--chat-border) 70%,transparent);box-shadow:0 1px 2px #0000000f,0 12px 40px -8px #00000038}
      .dsh-persona-chat-top{border-bottom-color:var(--chat-hair)}
      .dsh-persona-chat-room-title,.dsh-persona-chat-title strong{font-weight:600;letter-spacing:.01em}
      .dsh-persona-chat-actions button,.dsh-persona-chat-top[data-room=true] .dsh-persona-chat-room-tools button{border-color:transparent;background:transparent;color:var(--chat-muted)}
      .dsh-persona-chat-actions button:not(:disabled):hover,.dsh-persona-chat-room-tools button:not(:disabled):hover,.dsh-persona-chat-actions button[aria-expanded=true],.dsh-persona-chat-room-tools button[aria-expanded=true]{background:var(--chat-soft);color:var(--chat-text)}
      .dsh-persona-chat-thread{background:color-mix(in srgb,var(--chat-brand) 3%,var(--chat-bg))}
      .dsh-persona-chat-time{font-variant-numeric:tabular-nums;letter-spacing:.04em}
      .dsh-persona-chat-message[data-chat-persona]>.dsh-persona-chat-bubble{background:color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 7%,var(--chat-bg));border-color:color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 14%,var(--chat-bg));border-radius:5px 14px 14px;transition:box-shadow 420ms ease}
      .dsh-persona-chat-message[data-chat-continuation=true]>.dsh-persona-chat-bubble{border-top-left-radius:12px}
      .dsh-persona-chat-message[data-user=true]>.dsh-persona-chat-bubble{background:var(--chat-brand);border-radius:14px 5px 14px 14px;color:white}
      .dsh-persona-chat-message[data-chat-persona] .dsh-persona-chat-speaker{font-weight:600;font-size:11px}
      .dsh-persona-chat-message[data-user=true] .dsh-persona-chat-mentions{display:block;color:inherit;opacity:.96;margin-bottom:2px}
      .dsh-persona-chat-avatar{border-color:var(--chat-hair)}
      .dsh-persona-chat-compose{border-top:0;box-shadow:0 -1px 0 var(--chat-hair)}
      .dsh-persona-chat-compose textarea{background:var(--chat-bg);border-color:var(--chat-border)}
      .dsh-persona-chat-compose textarea:focus-visible{border-color:var(--chat-brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--chat-brand) 16%,transparent)}
      .dsh-persona-chat-compose-tools>button{border-color:transparent;background:var(--chat-soft)}
      .dsh-persona-chat-compose-tools>button:not(:disabled):hover,.dsh-persona-chat-compose-tools>button[aria-expanded=true]{background:color-mix(in srgb,var(--chat-brand) 10%,var(--chat-soft))}
      .dsh-persona-chat-compose-tools label{color:var(--chat-muted)}
      .dsh-persona-chat-compose-tools label:has(input:checked){color:var(--chat-text)}
      .dsh-persona-chat-compose button[data-primary],.dsh-persona-chat-room-buttons button[data-primary]{background:var(--chat-brand);border-color:transparent;color:white;font-weight:600}
      @media(hover:hover){.dsh-persona-chat-compose button[data-primary]:not(:disabled):hover{background:color-mix(in srgb,var(--chat-brand) 92%,black);box-shadow:0 2px 5px color-mix(in srgb,var(--chat-brand) 20%,transparent)}}
      .dsh-persona-chat .dsh-persona-chat-compose button[data-primary]:not(:disabled):active{background:color-mix(in srgb,var(--chat-brand) 85%,black);box-shadow:inset 0 1px 2px #0002;transform:translateY(1px)}
      .dsh-persona-chat-compose button[data-primary]:disabled{opacity:1;background:color-mix(in srgb,var(--chat-brand) 22%,var(--chat-soft));color:color-mix(in srgb,var(--chat-text) 45%,transparent)}
      .dsh-persona-chat button.dsh-persona-chat-recipient-option[aria-checked=true]{background:color-mix(in srgb,var(--chat-brand) 10%,var(--chat-bg));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--chat-brand) 28%,transparent)}
      .dsh-persona-chat-quote[data-draft=true]{border-radius:0 8px 8px 0;background:color-mix(in srgb,var(--chat-brand) 6%,var(--chat-soft))}
      /* Motion answers events only: a message arriving, a reply being written, a press, a jump. */
      .dsh-persona-chat{--chat-spring:linear(0,.009,.035 2.1%,.141,.281 6.7%,.723 12.9%,.938 16.7%,1.017,1.077,1.121,1.149 24.3%,1.159,1.163,1.161,1.154 29.9%,1.129 32.8%,1.051 39.6%,1.017 43.1%,.991,.977 51%,.974 53.8%,.975 57.1%,.997 69.8%,1.003 76.9%,1.004 83.8%,1);--chat-settle:linear(0,.25 6%,.6 15%,.86 26%,.97 38%,1.01 50%,1.005 70%,1)}
      @keyframes dsh-chat-bubble-out{from{opacity:0;transform:translate(10px,14px) scale(.86)}to{opacity:1;transform:none}}
      @keyframes dsh-chat-bubble-in{from{opacity:0;transform:translate(-6px,8px) scale(.9)}to{opacity:1;transform:none}}
      @keyframes dsh-chat-avatar-in{from{opacity:0;transform:scale(.55)}to{opacity:1;transform:none}}
      @keyframes dsh-chat-writing{from{box-shadow:inset 2px 0 0 color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 55%,transparent),0 0 0 0 color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 0%,transparent)}to{box-shadow:inset 2px 0 0 var(--chat-persona-color,var(--chat-brand)),0 0 0 4px color-mix(in srgb,var(--chat-persona-color,var(--chat-brand)) 16%,transparent)}}
      @keyframes dsh-chat-found{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--chat-brand) 45%,transparent)}100%{box-shadow:0 0 0 14px color-mix(in srgb,var(--chat-brand) 0%,transparent)}}
      @keyframes dsh-chat-rise{from{opacity:0;transform:translateY(10px) scale(.94)}to{opacity:1;transform:none}}
      .dsh-persona-chat-message[data-arriving=true]{animation:none}
      .dsh-persona-chat-message[data-arriving=true]>.dsh-persona-chat-bubble{animation:dsh-chat-bubble-in 460ms cubic-bezier(.2,1.3,.4,1) both;animation-timing-function:var(--chat-spring);transform-origin:0 0}
      .dsh-persona-chat-message[data-arriving=true][data-user=true]>.dsh-persona-chat-bubble{animation-name:dsh-chat-bubble-out;transform-origin:100% 0}
      .dsh-persona-chat-message[data-arriving=true][data-chat-continuation=true]>.dsh-persona-chat-bubble{animation-delay:90ms}
      .dsh-persona-chat-message[data-arriving=true]>.dsh-persona-chat-avatar{animation:dsh-chat-avatar-in 380ms cubic-bezier(.2,1.3,.4,1) both;animation-timing-function:var(--chat-spring)}
      .dsh-persona-chat-message[data-chat-persona]>.dsh-persona-chat-bubble[data-live=true]{animation:dsh-chat-writing 1.1s ease-in-out infinite alternate}
      .dsh-persona-chat-message[data-arriving=true][data-chat-persona]>.dsh-persona-chat-bubble[data-live=true]{animation:dsh-chat-bubble-in 460ms both,dsh-chat-writing 1.1s 460ms ease-in-out infinite alternate;animation-timing-function:var(--chat-spring),ease-in-out}
      @media(prefers-reduced-motion:no-preference){
        .dsh-persona-chat-recipient-portrait::after{transform:scale(.8);transition:opacity 120ms ease-out,transform 140ms ease-out}
        .dsh-persona-chat-recipient-option[aria-checked=true] .dsh-persona-chat-recipient-portrait::after{transform:none}
      }
      .dsh-persona-chat-thread .dsh-persona-chat-quoted-highlight{animation:dsh-chat-found 900ms ease-out 2}
      .dsh-persona-chat button.dsh-persona-chat-jump{animation:dsh-chat-rise 360ms both;animation-timing-function:var(--chat-settle)}
      .dsh-persona-chat :is(button,select):not(:where(.dsh-persona-chat-body *)),.dsh-persona-chat-dock button{transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease,box-shadow 120ms ease,opacity 120ms ease,transform 160ms cubic-bezier(.2,1.4,.4,1)}
      .dsh-persona-chat button:not(:disabled):not(:where(.dsh-persona-chat-body *)):active,.dsh-persona-chat-dock button:active{transform:scale(.95);transition-duration:60ms}
      @media(prefers-reduced-motion:reduce){
        .dsh-persona-chat-message>:is(.dsh-persona-chat-bubble,.dsh-persona-chat-avatar),.dsh-persona-chat .dsh-persona-chat-quoted-highlight,.dsh-persona-chat button.dsh-persona-chat-jump{animation:none!important}
        .dsh-persona-chat-message>.dsh-persona-chat-bubble{transition:none!important}
        .dsh-persona-chat button:active,.dsh-persona-chat-dock button:active{transform:none!important}
      }
    `;
    const chatPalette=createChatPalette(),avatarColors=new Map(),avatarColorListeners=new Set();
    function sampleAvatarColor(src,image,catPortrait){
      if(avatarColors.has(src)||!src?.startsWith(ROUTE+'/avatar/'))return;
      let color=null;
      try{
        const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
        const context=canvas.getContext('2d',{willReadFrequently:true}),w=image.naturalWidth,h=image.naturalHeight;
        if(context&&w>0&&h>0){const square=Math.min(w,h),size=square/(catPortrait?2.15:1);
          context.drawImage(image,(w-size)/2,(h-square)*(catPortrait?0.07:0.5),size,size,0,0,32,32);
          color=chatPalette.dominant(context.getImageData(0,0,32,32).data);}
      }catch{/* A blocked/unreadable image keeps its stable local fallback. */}
      avatarColors.set(src,color);while(avatarColors.size>128)avatarColors.delete(avatarColors.keys().next().value);
      for(const update of avatarColorListeners)update();
    }
    function useChatBubbleColors(contacts,room){
      const [,redraw]=React.useState(0);
      React.useEffect(()=>{const update=()=>redraw(value=>value+1);avatarColorListeners.add(update);update();return()=>avatarColorListeners.delete(update);},[]);
      const ids=new Set([...(room?.memberIds??[]),...(room?.turns??[]).map(turn=>turn.recipientId)]);
      return chatPalette.allocate((contacts??[]).filter(person=>ids.has(person.id)).map(person=>({id:person.id,color:avatarColors.get(person.avatar)})));
    }
    function PersonaAvatar({ src, name = '角色', id, fallback = true, className = '', style }) {
      const [failed, setFailed] = React.useState(false);
      React.useEffect(() => setFailed(false), [src]);
      const safe = typeof src === 'string' && (src.startsWith(ROUTE + '/avatar/') || src.startsWith(ROUTE + '/chat-profile/avatar?'));
      if ((!safe || failed) && !fallback) return null;
      const defaults = { '大肥鱼（默认）': '鲸', '大肥龙': '龙', 'Claude小姐': 'C', '鲸鲸（实验性）': '鱼', Gemini: '猫' };
      const catPortrait = safe && src.endsWith('&frame=cat-portrait');
      const initials = Object.hasOwn(defaults, id) ? defaults[id]
        : (/^[a-z]/i.test(name) ? name.slice(0, 2).toUpperCase() : Array.from(name).slice(0, 2).join(''));
      return h('span', { className, role: 'img', 'aria-label': name + '头像', style: { overflow: 'hidden', ...style } },
        safe && !failed ? h('img', { src, alt: '', draggable: false, referrerPolicy: 'no-referrer',
          style: { display: 'block', width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit',
            ...(catPortrait ? { objectPosition: 'center 7%', transform: 'scale(2.15)', transformOrigin: 'center top' } : {}) },
          onLoad:event=>sampleAvatarColor(src,event.currentTarget,catPortrait),onError: () => setFailed(true) }) : initials);
    }
    // Only the official display-safe account projection is read. No account
    // identity, address or credential is kept in plugin storage or model input.
    function createAccountAvatarSource() {
      const subscribers = new Set(), timers = new Map();
      let remote, metadata, url = null, generation = 0, stream;
      const publish = (next) => { url = next; for (const fn of subscribers) fn(); };
      const deadline = (promise) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { timers.delete(timer); reject(Error('account-timeout')); }, 5000);
        timers.set(timer, () => { clearTimeout(timer); reject(Error('account-stopped')); });
        Promise.resolve(promise).then(resolve, reject).finally(() => { clearTimeout(timer); timers.delete(timer); });
      });
      const stop = () => {
        generation++; const current = stream; stream = undefined;
        try { Promise.resolve(current?.dispose()).catch(() => {}); } catch { /* Optional account service. */ }
        for (const cancel of timers.values()) cancel(); timers.clear(); publish(null);
      };
      const profile = async (token) => {
        try {
          const result = await deadline(remote.account.getProfile(metadata()));
          if (token !== generation || !subscribers.size) return;
          const raw = result?.ok && result.value?.status === 'ready' ? result.value.value?.avatarUrl : null;
          let safe = null;
          if (typeof raw === 'string' && raw.length <= 4096) {
            try { const parsed = new URL(raw); if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) safe = parsed.href; } catch { /* Hide invalid addresses. */ }
          }
          publish(safe);
        } catch { if (token === generation) publish(null); }
      };
      const refresh = async () => {
        if (!remote?.account || !subscribers.size) return;
        const token = ++generation; publish(null);
        try {
          const state = await deadline(remote.account.getState());
          if (token !== generation || !subscribers.size) return;
          if (state?.ok && state.value?.status === 'credential-stored') await profile(token);
        } catch { if (token === generation) publish(null); }
      };
      const start = () => {
        if (!remote?.account || !subscribers.size) return;
        if (typeof remote.$stream !== 'function' || typeof remote.account.watch !== 'function') { void refresh(); return; }
        try {
          const opened = remote.$stream({ name: 'persona-shell.account-avatar', open: (signal) => remote.account.watch(signal),
            ended: () => Error('account-stream-ended') }); stream = opened;
          void (async () => {
            for await (const frame of opened) {
              if (stream !== opened) return;
              const token = ++generation; publish(null); frame.accept();
              if (frame.value?.status === 'credential-stored') void profile(token);
            }
          })().catch(() => { if (stream === opened) { generation++; publish(null); } });
        } catch { void refresh(); }
      };
      return {
        read: () => url, refresh,
        subscribe(fn) { subscribers.add(fn); if (subscribers.size === 1) start(); return () => { subscribers.delete(fn); if (!subscribers.size) stop(); }; },
        bind(value, clientMetadata) { stop(); remote = value; metadata = clientMetadata; start(); return () => { if (remote === value) { stop(); remote = undefined; } }; },
      };
    }
    const accountAvatarSource = createAccountAvatarSource();
    function useAccountAvatar(enabled) {
      const [url, setUrl] = React.useState(null);
      React.useEffect(() => {
        if (!enabled) { setUrl(null); return; }
        const update = () => setUrl(accountAvatarSource.read());
        const unsubscribe = accountAvatarSource.subscribe(update); update();
        const focus = () => { void accountAvatarSource.refresh(); };
        window.addEventListener?.('focus', focus);
        return () => { unsubscribe(); window.removeEventListener?.('focus', focus); };
      }, [enabled]);
      return enabled ? url : null;
    }
    const userAvatarMode = (profile) => profile?.avatarMode ?? (profile?.avatar ? 'custom' : 'account');
    function UserChatAvatar({ profile, accountUrl, className }) {
      const mode = userAvatarMode(profile);
      const src = mode === 'account' ? accountUrl : mode === 'custom' ? profile?.avatar : null;
      const [failed, setFailed] = React.useState(false);
      React.useEffect(() => setFailed(false), [src]);
      const safe = typeof src === 'string' && (mode === 'account' ? /^https:\/\//.test(src) : src.startsWith(ROUTE + '/chat-profile/avatar?'));
      if (!safe || failed) return null;
      return h('span', { className, role: 'img', 'aria-label': '你的头像', style: { overflow: 'hidden' } },
        h('img', { src, alt: '', draggable: false, referrerPolicy: 'no-referrer', onError: () => setFailed(true),
          style: { display: 'block', width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' } }));
    }
    function PersonaChatLauncher({ sessionId, conversation } = {}) {
      const [open, setOpen] = React.useState(false);
      const [error,setError]=React.useState('');
      React.useEffect(() => {
        const update = () => setOpen(chatRuntime.opened&&!chatRuntime.minimized);
        chatLaunchListeners.add(update);
        update(); return () => chatLaunchListeners.delete(update);
      }, []);
      React.useEffect(()=>{if(sessionId)chatRuntime.foreground(sessionId);},[sessionId]);
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'dsh-persona-header-action', style: headerButtonStyle, 'aria-haspopup': 'dialog', 'aria-expanded':open, title:error||'打开聊天室', onClick: () => {
          try {chatRuntime.open(sessionId,conversation);setError('');}catch(e){setError(e.message);}
        } }, '聊天室'));
    }
    // A room owns one viewer, one request and one poll timer. Only reads and
    // opens are supersedable. Let an explicit operation finish before sending
    // hidden presence, then reopen on resume without replaying that operation.
    function createChatContextClient(sessionId, roomId, render) {
      const viewer = chatNonce(), route = ROUTE + '/chat-context';
      let sequence = 0, visible = false, disposed = false;
      let request, timer, value, error = '', notice = '';
      const show = () => {
        if (!disposed) render({ value, error, notice, busy: !!request && request.kind !== 'poll' });
      };
      const accept = next => {
        value = next;
        if (next || chatContextCache?.roomId === roomId) chatContextCache = next;
      };
      const post = (body, options) => fetch(route, {
        method: 'POST', headers: { 'content-type': 'application/json' }, ...options,
        body: JSON.stringify({ ...body, roomId, viewer, sequence: ++sequence, revision: value?.revision }),
      });
      const release = () => {
        void post({ action: 'presence', visible: false }, { keepalive: true }).catch(() => {});
      };
      function retireRead() {
        clearTimeout(timer);
        if (request && request.kind !== 'action') {
          request.controller.abort();
          request = undefined;
        }
      }
      async function run(body) {
        if (!visible || disposed || request?.kind === 'action') return;
        const kind = !body ? 'poll' : body.action === 'open' ? 'open' : 'action';
        if (kind !== 'open' && (!value?.initialized || request?.kind === 'open')) return;
        retireRead();
        const own = request = { kind, controller: new AbortController() };
        const signal = own.controller.signal;
        const mutation = ['attach','detach','dismiss'].includes(body?.action);
        if (kind !== 'poll') show();
        let reconnect = false, missing = false;
        // Bound the entire round trip, including reading the body. Some
        // Desktop bridges can deliver a response long after an abort.
        const read = async () => {
          const response = body ? await post(body, { signal }) : await fetch(route + '?' + new URLSearchParams({
            ...(roomId ? { room: roomId } : {}), viewer, sequence: String(++sequence),
          }), { signal });
          if (signal.aborted) throw Error();
          return { response, next:await response.json() };
        };
        const deadline = setTimeout(() => own.controller.abort(), 12000);
        let abort;
        try {
          const { response, next } = await Promise.race([read(),new Promise((_,reject) => {
            abort = () => reject(Error('context-interrupted'));
            signal.addEventListener('abort',abort,{once:true});
            if (signal.aborted) abort();
          })]);
          if (request !== own || disposed) return;
          if (mutation && response.status >= 500) throw Error();
          if (mutation && response.status === 409 && next.error === 'context-not-open')
            notice = '刚才的操作未生效，请核对参考来源或会话更新后重试。';
          // A hide during a user operation invalidates the local snapshot.
          // Keep its effect on the server, and read it back on the next open.
          if (!visible || (kind === 'action' && !value)) return;
          if (response.ok) {
            if (body?.action !== 'sessions') accept(next);
            error = '';
            return next;
          }
          if (response.status === 409 && next.error === 'context-not-open') {
            accept(undefined);
            reconnect = kind !== 'open';
            error = reconnect ? '参考服务需要重新连接，正在重试。' : '参考服务暂未连接，可以重试。';
          } else if (response.status === 404 && next.error === 'chat-room-not-found') {
            accept(undefined);
            missing = true;
            error = '找不到这个房间，请重新打开房间列表。';
          } else {
            if (next.state?.initialized && next.state.roomId === roomId) accept(next.state);
            error = next.error === 'context-capacity' ? '最多同时接入 6 个会话，请先移除不需要的来源。'
              : next.error === 'context-project-changed' ? '项目或会话归属已变化，请刷新参考后重新选择。'
              : next.error === 'chat-context-changed' ? '参考来源已在其他窗口更新，请核对当前列表后再操作。'
                : '参考信息暂未更新，已有来源保留，可以重试。';
          }
        } catch {
          if (request !== own || disposed) return;
          if (mutation) {
            // The Host may have applied it already. Read back the selection
            // once, never retry the write or keep using a stale revision.
            accept(undefined);
            notice = '未收到上次操作的确认，请核对当前参考来源或会话更新。';
            reconnect = true;
          } else error = signal.aborted ? '读取参考超时，请重试。' : '参考信息暂未更新，可以重试。';
        } finally {
          clearTimeout(deadline);
          signal.removeEventListener('abort',abort);
          if (request === own) {
            request = undefined;
            if (!visible) release();
            else if (reconnect || (!missing && kind === 'action' && !value)) void open();
            else {
              show();
              if (!missing) timer = setTimeout(() => value?.initialized ? void run() : void open(), 15000);
            }
          }
        }
      }
      const open = () => run({ action: 'open', sessionId, visible: true });
      function setVisible(next) {
        if ((disposed && next) || visible === next) return;
        visible = next;
        retireRead();
        if (!visible) {
          accept(undefined);
          error = '';
          show();
          if (!request) release();
        } else if (!request) void open();
      }
      return {
        setVisible,
        action(body) { notice = ''; return run(body); },
        clearNotice() { notice = ''; show(); },
        dispose() {
          disposed = true;
          setVisible(false);
        },
      };
    }

    function useChatContext(sessionId, roomId, paused) {
      const [view, setView] = React.useState({ busy: true, error: '' });
      const client = React.useRef();
      // The foreground session can change while the same room remains open.
      // Do not let navigation implicitly replace the room's reference set.
      useLayoutEffect(() => {
        const current = client.current = createChatContextClient(sessionId, roomId, setView);
        return () => { client.current = undefined; current.dispose(); };
      }, [roomId]);
      useLayoutEffect(() => {
        const sync = () => client.current?.setVisible(!paused && document.visibilityState !== 'hidden');
        sync();
        document.addEventListener('visibilitychange', sync);
        return () => document.removeEventListener('visibilitychange', sync);
      }, [paused, roomId]);
      return { ...view, action: body => client.current?.action(body), clearNotice: () => client.current?.clearNotice() };
    }
    const CHAT_ROUND_SEATS=32;
    const CHAT_SILENT_RECEIPTS=8;
    const roomLiveConnections=new Map();
    const roomLiveDisconnects=new Set();
    function subscribeRoomLive(roomId,instance,attempt,listener) {
      const key=JSON.stringify([roomId,instance]);let own=roomLiveConnections.get(key);
      if(!own){
        own={listeners:new Map(),abort:null,generation:0,connected:false,frames:[],live:true,timer:null,delay:750};roomLiveConnections.set(key,own);
        const emit=()=>{for(const update of own.listeners.keys())update(own.frames,own.connected);};
        const needed=()=>[...own.listeners.values()].some(id=>!own.frames.some(f=>f.attemptId===id&&['ready','failed','cancelled','silent'].includes(f.status)));
        own.start=async()=>{
          if(!own.live||own.abort||own.timer!==null||!needed()||document.visibilityState==='hidden')return;
          const token=++own.generation,abort=new AbortController();own.abort=abort;
          try{
            const response=await fetch(ROUTE+'/chat/live?'+new URLSearchParams({room:roomId,batch:'1'}),{signal:abort.signal});
            if(!response.ok||!response.body?.getReader)throw Error('stream-unavailable');
            if(!own.live||token!==own.generation){abort.abort();return;}own.connected=true;emit();
            const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
            try{while(own.live&&token===own.generation&&!abort.signal.aborted){const chunk=await reader.read();if(chunk.done||!own.live||token!==own.generation||abort.signal.aborted)break;
              buffer+=decoder.decode(chunk.value,{stream:true});if(buffer.length>262144)throw Error('stream-too-large');let end;
              while((end=buffer.indexOf('\n\n'))>=0){const event=buffer.slice(0,end);buffer=buffer.slice(end+2);if(!event.startsWith('data:'))continue;
                const value=JSON.parse(event.slice(5));if(value.instanceId!==instance||value.roomId!==roomId||!Array.isArray(value.frames)
                  ||value.frames.length>CHAT_ROUND_SEATS+CHAT_SILENT_RECEIPTS||value.frames.filter(frame=>frame?.status==='silent').length>CHAT_SILENT_RECEIPTS
                  ||value.frames.filter(frame=>frame?.status!=='silent').length>CHAT_ROUND_SEATS)continue;
                own.frames=value.frames;if(value.status==='streaming')own.delay=750;emit();if(value.status!=='streaming')return;
              }
            }}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
          }catch{/* Canonical snapshot polling remains available. */}
          finally{if(own.live&&token===own.generation){own.abort=null;own.connected=false;emit();
            for(const notify of roomLiveDisconnects)notify(key);
            if(needed()&&document.visibilityState!=='hidden'){
              own.timer=setTimeout(()=>{own.timer=null;void own.start();},own.delay);own.delay=Math.min(8000,own.delay*2);
            }}}
        };
        own.visibility=()=>{own.generation++;clearTimeout(own.timer);own.timer=null;own.abort?.abort();own.abort=null;own.connected=false;own.delay=750;emit();if(document.visibilityState!=='hidden')void own.start();};
        document.addEventListener('visibilitychange',own.visibility);
      }
      own.listeners.set(listener,attempt);listener(own.frames,own.connected);void own.start();
      return()=>{own.listeners.delete(listener);if(!own.listeners.size){own.live=false;own.generation++;clearTimeout(own.timer);own.abort?.abort();
        document.removeEventListener('visibilitychange',own.visibility);roomLiveConnections.delete(key);}};
    }
    function useChatLive(personaId,turn,instance,onFinish,roomId) {
      const [frame,setFrame]=React.useState(null),[connected,setConnected]=React.useState(false);
      const finish=React.useRef(onFinish);finish.current=onFinish;
      const attempt=turn?.status==='pending'?turn.attemptId:undefined;
      React.useEffect(()=>{
        if(!attempt){setConnected(false);return;}
        let live=true,abort,generation=0;setFrame(null);
        if(roomId){let finished=false;const stop=subscribeRoomLive(roomId,instance,attempt,(frames,online)=>{
          if(!live)return;setConnected(online);const value=frames.find(f=>f.attemptId===attempt&&f.personaId===personaId);
          if(!value||value.instanceId!==instance||value.roomId!==roomId||value.turnId!==turn.id||!Number.isSafeInteger(value.revision)||value.revision<0
            ||!['queued','streaming','ready','failed','cancelled','silent'].includes(value.status)
            ||!Array.isArray(value.messages)||value.messages.length>6||value.status==='silent'&&value.messages.length!==0
            ||value.messages.some(m=>typeof m.text!=='string'||m.text.length>2000||typeof m.complete!=='boolean'))return;
          setFrame(previous=>previous?.attemptId===attempt&&previous.revision>value.revision?previous:value);
          if(!['streaming','queued'].includes(value.status)&&!finished){finished=true;finish.current?.();}
        });return()=>{live=false;stop();};}
        let retryTimer,delay=750,terminal=false;
        const start=async()=>{
          if(document.visibilityState==='hidden')return;
          const token=++generation,controller=new AbortController();abort=controller;
          try{
            const response=await fetch(ROUTE+'/chat/live?'+new URLSearchParams({persona:personaId,attempt,...(roomId?{room:roomId}:{})}),{signal:controller.signal});
            if(!response.ok||!response.body?.getReader)throw Error('stream-unavailable');
            if(!live||token!==generation){controller.abort();return;}setConnected(true);
            const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
            try{while(live&&token===generation&&!controller.signal.aborted){const chunk=await reader.read();if(chunk.done||!live||token!==generation)break;buffer+=decoder.decode(chunk.value,{stream:true});
              if(buffer.length>65536)throw Error('stream-too-large');let end;
              while((end=buffer.indexOf('\n\n'))>=0){const event=buffer.slice(0,end);buffer=buffer.slice(end+2);if(!event.startsWith('data:'))continue;
                const value=JSON.parse(event.slice(5));if(value.instanceId!==instance||value.personaId!==personaId||value.attemptId!==attempt||value.turnId!==turn.id
                  ||!Number.isSafeInteger(value.revision)||value.revision<0||(roomId&&value.roomId!==roomId))continue;
                if(!['streaming','ready','failed','cancelled','closed','silent'].includes(value.status)||!Array.isArray(value.messages)||value.messages.length>6
                  ||value.status==='silent'&&value.messages.length!==0
                  ||value.messages.some(m=>typeof m.text!=='string'||m.text.length>2000||typeof m.complete!=='boolean'))continue;
                if(live)setFrame(previous=>previous?.attemptId===attempt&&previous.revision>value.revision?previous:value);
                if(value.status!=='streaming'){terminal=value.status!=='closed';if(live)finish.current?.();return;}
                delay=750;
              }
            }}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
          }catch{/* The canonical snapshot poller remains the compatibility fallback. */}
          finally{if(live&&token===generation){setConnected(false);if(!terminal&&document.visibilityState!=='hidden'){
            retryTimer=setTimeout(start,delay);delay=Math.min(8000,delay*2);
          }}}
        };
        const visibility=()=>{generation++;clearTimeout(retryTimer);abort?.abort();delay=750;setConnected(false);if(!terminal&&document.visibilityState!=='hidden')void start();};
        void start();document.addEventListener('visibilitychange',visibility);
        return()=>{live=false;generation++;clearTimeout(retryTimer);abort?.abort();document.removeEventListener('visibilitychange',visibility);};
      },[personaId,attempt,instance,roomId]);
      return {frame,connected};
    }
    const chatEndLabels = new Map([
      ['report', '本轮结束'], ['aborted', '本轮已中止'], ['blocked', '运行受阻'],
      ['error', '运行异常'], ['max-tokens', '触及输出上限'], ['interrupted', '运行中断'],
      ['forked', '本轮在分支处截断'],
    ]);
    const chatPendingLabels = new Map([
      ['approval', '等待授权'], ['question', '等待回答'], ['plan-review', '等待审阅计划'],
    ]);

    // A live indicator, independent of historical notices. Look up only the
    // room's selected IDs, without retaining a request, question or plan.
    function useChatPending(sources) {
      useReaderUpdates();
      const service = sessionStatus;
      const selection = JSON.stringify(sources.map(s => s.sessionId));
      const [pending, setPending] = React.useState(null);
      useLayoutEffect(() => {
        const ids = JSON.parse(selection);
        setPending(null);
        if (!ids.length || !service) return;
        let unsubscribe;
        const read = () => {
          if (!unsubscribe || document.visibilityState === 'hidden') return;
          try {
            const statuses = service.getSnapshot();
            const kinds = new Map();
            for (const id of ids) {
              const request = statuses.get(id)?.pendingInteraction;
              if (request?.sessionId === id && chatPendingLabels.has(request.kind)) kinds.set(id, request.kind);
            }
            setPending(old => old?.service === service && old.kinds.size === kinds.size
              && ids.every(id => old.kinds.get(id) === kinds.get(id)) ? old : { service, kinds });
          } catch { setPending(null); }
        };
        const stop = () => {
          const release = unsubscribe;
          unsubscribe = undefined;
          try { release?.(); } catch { /* Optional service may be gone. */ }
        };
        const sync = () => {
          stop();
          setPending(null);
          if (document.visibilityState === 'hidden') return;
          try {
            const release = service?.subscribe?.(read);
            if (typeof release !== 'function') return;
            unsubscribe = release;
            read();
          } catch { /* Older hosts still show the event history. */ }
        };
        sync();
        document.addEventListener('visibilitychange', sync);
        return () => { stop(); document.removeEventListener('visibilitychange', sync); };
      }, [service, selection]);
      return pending?.service === service ? pending?.kinds : null;
    }

    function OpenWorkSession({ sessionId, name, disabled, minimize }) {
      const [opening, setOpening] = React.useState(false);
      if (!usableSessionId(sessionId)) return null;
      const open = async event => {
        const button = event.currentTarget, revision = chatRuntime.revision;
        const current = () => button.isConnected && !button.closest('details:not([open])')
          && chatRuntime.opened && revision === chatRuntime.revision;
        setOpening(true);
        const accepted = await openWorkSession(sessionId, current);
        if (button.isConnected) setOpening(false);
        if (accepted && current()) minimize({ preserveWorkFocus: true });
      };
      return h('button', { type: 'button', disabled: disabled || opening, onClick: open, 'aria-description': name || undefined,
        title: '收起聊天室，在 DSH 中打开此会话，保留当前参考范围' }, opening ? '打开中…' : '打开会话');
    }

    function WorkFillReceipt({ fill, receiptRef, minimize, disabled }) {
      const time = chatMessageTime(fill.at);
      return h('div', { className: 'dsh-chat-work-receipt', ref: receiptRef },
        h('div', { role: 'status' },
          h('strong', null, '上次填入 · ', time ? h('time', { dateTime: time.dateTime, title: time.title }, time.label) : null),
          h('bdi', { title: fill.title }, fill.title),
          h('span', null, '发送情况请在工作会话中核对。')),
        h(OpenWorkSession, { sessionId: fill.sessionId, name: fill.title, minimize, disabled }));
    }

    function ChatRelatedSessions({ context, busy, action, minimize, detailsRef, input }) {
      const sources = (context.sources ?? []).filter(source => usableSessionId(source?.sessionId));
      const kinds = useChatPending(sources);
      const waiting = sources.flatMap(source => {
        const label = chatPendingLabels.get(kinds?.get(source.sessionId));
        return label ? [{ sessionId: source.sessionId, name: source.name, label }] : [];
      });
      const updates = (context.notices ?? []).filter(n => !n.read).reverse();
      const present = !!(waiting.length || updates.length);
      const returnFocus = React.useRef(null);
      useLayoutEffect(() => {
        const previous = returnFocus.current;
        if (!previous) return;
        // Watch the committed panel, not the waiting list captured before a
        // request. Do not steal focus if the user moved away while it ran.
        if (!present && !previous.isConnected && document.activeElement === document.body)
          input.current?.focus({ preventScroll: true });
        if (!busy || !present || document.activeElement !== previous) returnFocus.current = null;
      }, [busy, present]);
      if (!present) return null;
      const names = new Map(sources.map(s => [s.sessionId, s.name]));
      const update = body => {
        const heading = detailsRef.current?.querySelector('summary');
        heading?.focus({ preventScroll: true });
        returnFocus.current = heading;
        void action(body);
      };
      const row = (item, live) => {
        const parent = !live && !item.attached && names.get(item.relatedTo);
        const label = live ? item.label : chatEndLabels.get(item.kind) ?? '结束原因未知';
        const name = parent ? item.name + ' · 来自 ' + parent : item.name;
        const time = !live && chatMessageTime(item.at);
        return h('li', { key: live ? 'wait:' + item.sessionId : 'end:' + item.id,
          'data-kind': live ? 'pending' : item.kind, 'aria-label': name + ' · ' + label },
          h('div', { className: 'dsh-chat-update-source' }, h('span', { title: name }, name),
            time ? h('time', { dateTime: time.dateTime, title: time.title }, time.label) : null),
          h('div', { className: 'dsh-chat-update-actions' }, h('strong', null, label),
            h(OpenWorkSession, { sessionId: item.sessionId, name, disabled: busy, minimize }),
            !live && !item.attached ? h('button', { type: 'button', disabled: busy,
              title: '将此会话加入当前房间，后续回复可参考其工作片段',
              onClick: () => update({ action: 'attach', sessionId: item.sessionId }) }, '接入参考') : null,
            !live ? h('button', { type: 'button', disabled: busy,
              title: '仅将这条聊天室更新标为已读', onClick: () => update({ action: 'dismiss', noticeId: item.id }) }, '已读') : null));
      };
      return h('details', { className: 'dsh-persona-context-notices', ref: detailsRef },
        h('summary', null, '相关会话',
          waiting.length ? h('strong', null, '待处理 ' + waiting.length) : null,
          updates.length ? h('span', null, '未读更新 ' + updates.length) : null),
        h('ul', { 'aria-label': '相关会话动态' }, ...waiting.map(n => row(n, true)), ...updates.map(n => row(n, false))));
    }
    // Generated by scripts/vendor-room-search.mjs. Caches live only for the active search.
    /*
    @deepseek-ai/dsh-util-text-search@0.4.0-rc.1
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

fuzzysort@4.0.2
MIT License

Copyright (c) 2018 Stephen Kamenar

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
    */
    function createRoomTextSearch() {
      var library = (() => {
        var __defProp = Object.defineProperty;
        var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
        var __getOwnPropNames = Object.getOwnPropertyNames;
        var __hasOwnProp = Object.prototype.hasOwnProperty;
        var __export = (target, all) => {
          for (var name in all)
            __defProp(target, name, { get: all[name], enumerable: true });
        };
        var __copyProps = (to, from, except, desc) => {
          if (from && typeof from === "object" || typeof from === "function") {
            for (let key of __getOwnPropNames(from))
              if (!__hasOwnProp.call(to, key) && key !== except)
                __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
          }
          return to;
        };
        var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

        // text-search.js
        var text_search_exports = {};
        __export(text_search_exports, {
          TextSearchIndex: () => TextSearchIndex,
          cleanup: () => cleanup,
          foldText: () => foldText,
          localizedValues: () => localizedValues
        });

        // node_modules/fuzzysort/fuzzysort.js
        function single(search, target) {
          if (!search || !target) return null;
          let query = getQuery(search);
          if (!isPrepared(target)) target = getPrepared(target);
          if ((query.bitflags & target._bitflags) !== query.bitflags) return null;
          let result = !query.hasSpace && query.lowerCodes.length === 2 ? algorithm2(query, target) : algorithm(query, target);
          return result && materialize(result);
        }
        function highlight(result, open = "<b>", close = "</b>", threshold = 0.5) {
          let callback = typeof open === "function" ? open : null;
          let target = result.target;
          if (result._bestKeyScore !== void 0 && normalizeScore(result._score) < normalizeScore(result._bestKeyScore) * threshold) return callback ? [target] : target;
          let raw = result._indexes;
          let indexes = raw === void 0 ? result.indexes : raw.slice(0, raw.len ?? raw.length).sort((a, b) => a - b);
          if (!indexes.length) return callback ? [target] : target;
          let output = callback ? [] : "";
          let lastIndex = 0;
          let matchI = 0;
          for (let i = 0; i < indexes.length; ) {
            let start = indexes[i++];
            let end = start + 1;
            while (indexes[i] === end) {
              i++;
              end++;
            }
            let before = target.slice(lastIndex, start);
            let match = target.slice(start, end);
            if (callback) output.push(before, callback(match, matchI++));
            else output += before + open + match + close;
            lastIndex = end;
          }
          if (callback) output.push(target.slice(lastIndex));
          else output += target.slice(lastIndex);
          return output;
        }
        function prepare(target) {
          return prepTarget(target);
        }
        function cleanup() {
          targetCache.clear();
          searchCache.clear();
          heap.clear();
          simpleMatch = [];
          strictMatch = [];
          seen = [];
          seenAt = [];
          changes = [];
          partials = [];
          spaceScores = [];
          partIndexes = [];
          winnerIndexes = [];
          winnerScores = [];
          winnerKeys = [];
          keyTargets = [];
          keyResults = [];
          candidateBitOffsets = [];
          seenGeneration = 0;
        }
        function algorithm2(search, target, beginnings = null, start = 0, end = 0, cutoff = -INF) {
          let targetCodes = target._targetLowerCodes;
          let targetLen = targetCodes.length;
          let firstCode = search.lowerCodes[0];
          let secondCode = search.lowerCodes[1];
          let first = 0;
          while (targetCodes[first] !== firstCode) if (++first >= targetLen) return null;
          let second = first + 1;
          while (targetCodes[second] !== secondCode) if (++second >= targetLen) return null;
          if (cutoff !== -INF && scoreCeiling(2, targetLen) <= cutoff) return prunedMatch;
          if (beginnings === null) {
            beginnings = target._beginnings;
            if (beginnings === null) target._beginnings = beginnings = makeBeginnings(target);
            end = beginnings.length;
          }
          let substringI = target._targetLower.indexOf(search._lower, first);
          let substring = substringI !== -1;
          let low = lowerBound(beginnings, start, end, substringI);
          let substringStart = substring && low < end && beginnings[low] === substringI;
          let strict = substringStart && substringI === first;
          if (!strict) {
            let firstBeginning = start;
            while (firstBeginning < end && beginnings[firstBeginning] < first) firstBeginning++;
            for (let backtracks = 0; firstBeginning < end; ) {
              let strictFirst = beginnings[firstBeginning];
              if (targetCodes[strictFirst] !== firstCode) {
                firstBeginning++;
                continue;
              }
              let consecutive = strictFirst + 1;
              if (targetCodes[consecutive] === secondCode) {
                first = strictFirst;
                second = consecutive;
                strict = true;
                break;
              }
              let secondBeginning = firstBeginning + 1;
              while (secondBeginning < end && beginnings[secondBeginning] <= consecutive) secondBeginning++;
              while (secondBeginning < end && targetCodes[beginnings[secondBeginning]] !== secondCode) secondBeginning++;
              if (secondBeginning < end) {
                first = strictFirst;
                second = beginnings[secondBeginning];
                strict = true;
                break;
              }
              if (++backtracks > 200) break;
              firstBeginning++;
            }
          }
          if (substring && !substringStart) {
            while (low < end && beginnings[low] <= substringI) low++;
            for (; low < end; low++) {
              let index = beginnings[low];
              if (targetCodes[index] === firstCode && targetCodes[index + 1] === secondCode) {
                substringI = index;
                substringStart = true;
                break;
              }
            }
          }
          if (substring && (!strict || substringStart)) {
            first = substringI;
            second = substringI + 1;
          }
          let resultScore = second - first === 1 ? 0 : first - second * 2 - 11;
          if (first) resultScore -= first * first * 0.2;
          if (!strict) resultScore *= 1e3;
          else if (end - start > 24) resultScore *= (end - start - 24) * 10;
          let lengthPenalty = (targetLen - 2) / 2;
          resultScore -= lengthPenalty;
          if (substring) resultScore /= 5;
          if (substringStart) resultScore /= 5;
          resultScore -= lengthPenalty;
          let substringEnd = substring && second === first + 1 && (second + 1 === targetLen || isBeginning(beginnings, start, end, second + 1));
          target._score = substringEnd ? resultScore + Math.min(4, -resultScore / 2) : resultScore;
          target._indexes[0] = first;
          target._indexes[1] = second;
          target._indexes.len = 2;
          return target;
        }
        function algorithm(search, target, spaces = false, partial = false, changed = false, singleMatch = true, beginnings = null, start = 0, end = 0, cutoff = -INF) {
          if (!spaces && search.hasSpace) return algorithmSpaces(search, target, partial);
          let searchCodes = search.lowerCodes;
          let targetCodes = target._targetLowerCodes;
          let searchLen = searchCodes.length;
          let targetLen = targetCodes.length;
          let searchCode = searchCodes[0];
          let searchI = 0;
          let targetI = 0;
          for (; ; ) {
            if (searchCode === targetCodes[targetI]) {
              simpleMatch[searchI] = targetI;
              if (++searchI === searchLen) break;
              searchCode = searchCodes[searchI];
            }
            if (++targetI >= targetLen) return null;
          }
          if (cutoff !== -INF && searchLen > 1 && scoreCeiling(searchLen, targetLen) <= cutoff) return prunedMatch;
          if (searchLen === 1 && !changed && singleMatch) {
            let matchI;
            let strict2;
            if (target._singleMatchCode === searchCode) {
              matchI = target._singleMatchIndex;
              strict2 = target._singleMatchStrict;
            } else if (target._nextBeginningIndexes !== null) {
              let next2 = target._nextBeginningIndexes;
              targetI = simpleMatch[0] === 0 ? 0 : next2[simpleMatch[0] - 1];
              while (targetI < targetLen && searchCode !== targetCodes[targetI]) targetI = next2[targetI];
              strict2 = targetI < targetLen;
              matchI = strict2 ? targetI : simpleMatch[0];
            } else {
              prepareSingleMatch(target, searchCode, simpleMatch[0]);
              matchI = target._singleMatchIndex;
              strict2 = target._singleMatchStrict;
            }
            let resultScore = matchI === 0 ? 0 : -matchI * matchI * 0.2;
            if (!strict2) resultScore *= 1e3;
            else if (target._beginningsLen > 24) resultScore *= (target._beginningsLen - 24) * 10;
            target._score = resultScore - (targetLen - 1);
            target._indexes[0] = matchI;
            target._indexes.len = 1;
            return target;
          }
          searchI = 0;
          let strict = false;
          let strictLen = 0;
          let next = target._nextBeginningIndexes;
          if (beginnings === null && next === null) next = target._nextBeginningIndexes = makeNextBeginnings(target);
          let beginningLen = beginnings === null ? changed ? 0 : target._beginningsLen : end - start;
          if (!beginningLen) {
            beginningLen = 1;
            for (let i = next[0]; i < targetLen; i = next[i]) beginningLen++;
            if (!changed) target._beginningsLen = beginningLen;
          }
          let substringI = searchLen <= 1 ? -1 : target._targetLower.indexOf(search._lower, simpleMatch[0]);
          let isSubstring = substringI !== -1;
          let substringStart = isSubstring && (substringI === 0 || (beginnings ? isBeginning(beginnings, start, end, substringI) : next[substringI - 1] === substringI));
          if (substringStart && substringI === simpleMatch[0]) strict = true;
          else {
            targetI = simpleMatch[0] === 0 ? 0 : beginnings ? nextBeginning(beginnings, start, end, simpleMatch[0] - 1, targetLen) : next[simpleMatch[0] - 1];
            let backtracks = 0;
            if (targetI !== targetLen) for (; ; ) {
              if (targetI >= targetLen) {
                if (searchI <= 0 || ++backtracks > 200) break;
                searchI--;
                let previous = strictMatch[--strictLen];
                targetI = beginnings ? nextBeginning(beginnings, start, end, previous, targetLen) : next[previous];
              } else if (searchCodes[searchI] === targetCodes[targetI]) {
                strictMatch[strictLen++] = targetI;
                if (++searchI === searchLen) {
                  strict = true;
                  break;
                }
                targetI++;
              } else targetI = beginnings ? nextBeginning(beginnings, start, end, targetI, targetLen) : next[targetI];
            }
          }
          if (isSubstring && !substringStart) {
            if (beginnings) {
              for (let b = start; b < end; b++) {
                let i = beginnings[b];
                if (i <= substringI) continue;
                let s = 0;
                for (; s < searchLen && searchCodes[s] === targetCodes[i + s]; s++) ;
                if (s === searchLen) {
                  substringI = i;
                  substringStart = true;
                  break;
                }
              }
            } else for (let i = 0; i < next.length; i = next[i]) {
              if (i <= substringI) continue;
              let s = 0;
              for (; s < searchLen && searchCodes[s] === targetCodes[i + s]; s++) ;
              if (s === searchLen) {
                substringI = i;
                substringStart = true;
                break;
              }
            }
          }
          let matches;
          if (!strict) {
            if (isSubstring) for (let i = 0; i < searchLen; i++) simpleMatch[i] = substringI + i;
            matches = simpleMatch;
          } else if (substringStart) {
            for (let i = 0; i < searchLen; i++) simpleMatch[i] = substringI + i;
            matches = simpleMatch;
          } else matches = strictMatch;
          let matchEnd = matches[searchLen - 1] + 1;
          let substringEnd = isSubstring && matchEnd - matches[0] === searchLen && (matchEnd === targetLen || (beginnings ? isBeginning(beginnings, start, end, matchEnd) : next[matchEnd - 1] === matchEnd));
          target._score = calculateScore(matches, searchLen, targetLen, strict, beginningLen, isSubstring, substringStart, substringEnd);
          for (let i = 0; i < searchLen; i++) target._indexes[i] = matches[i];
          target._indexes.len = searchLen;
          return target;
        }
        function appendIndexes(indexes, additions) {
          let length = indexes.len;
          outer: for (let i = 0; i < additions.length; i++) {
            let index = additions[i];
            for (let j = 0; j < length; j++) if (indexes[j] === index) continue outer;
            indexes[length++] = index;
          }
          indexes.len = length;
        }
        function calculateScore(matches, searchLen, targetLen, strict, beginningLen, substring, substringStart, substringEnd) {
          let score = 0;
          let groups = 0;
          for (let i = 1; i < searchLen; i++) if (matches[i] - matches[i - 1] !== 1) {
            score -= matches[i];
            groups++;
          }
          let unmatchedDistance = matches[searchLen - 1] - matches[0] - (searchLen - 1);
          score -= (12 + unmatchedDistance) * groups;
          if (matches[0] !== 0) score -= matches[0] * matches[0] * 0.2;
          if (!strict) score *= 1e3;
          else if (beginningLen > 24) score *= (beginningLen - 24) * 10;
          let lengthPenalty = (targetLen - searchLen) / 2;
          score -= lengthPenalty;
          let substringBonus = 1 + searchLen * searchLen;
          if (substring) score /= substringBonus;
          if (substringStart) score /= substringBonus;
          score -= lengthPenalty;
          return substringEnd ? score + Math.min(4, -score / 2) : score;
        }
        function algorithmSpaces(search, target, partial) {
          let seenLen = 0;
          let generation = ++seenGeneration;
          let score = 0;
          let result = null;
          let previousFirst = 0;
          let searches = search.parts;
          let changesLen = 0;
          let matched = false;
          for (let i = 0; i < searches.length; i++) {
            partials[i] = -INF;
            if (partial) (partIndexes[i] ||= []).length = 0;
            result = algorithm(searches[i], target, false, false, changesLen !== 0, false);
            if (result === null) {
              if (partial) continue;
              resetBeginnings(target, changesLen);
              return null;
            }
            matched = true;
            if (i < searches.length - 1) {
              let indexes = result._indexes;
              let consecutive = true;
              for (let j = 0; j < indexes.len - 1; j++) if (indexes[j + 1] - indexes[j] !== 1) {
                consecutive = false;
                break;
              }
              if (consecutive) {
                let beginning = indexes[indexes.len - 1] + 1;
                let previous = target._nextBeginningIndexes[beginning - 1];
                for (let j = beginning - 1; j >= 0 && target._nextBeginningIndexes[j] === previous; j--) {
                  target._nextBeginningIndexes[j] = beginning;
                  changes[changesLen * 2] = j;
                  changes[changesLen * 2 + 1] = previous;
                  changesLen++;
                }
              }
            }
            if (partial) {
              let indexes = partIndexes[i];
              indexes.length = result._indexes.len;
              for (let j = 0; j < indexes.length; j++) indexes[j] = result._indexes[j];
            }
            let partScore = result._score / searches.length;
            score += partScore;
            partials[i] = partScore;
            if (result._indexes[0] < previousFirst) score -= (previousFirst - result._indexes[0]) * 2;
            previousFirst = result._indexes[0];
            if (!partial) for (let j = 0; j < result._indexes.len; j++) {
              let index = result._indexes[j];
              if (seenAt[index] === generation) continue;
              seenAt[index] = generation;
              seen[seenLen++] = index;
            }
          }
          if (partial && !matched) return null;
          resetBeginnings(target, changesLen);
          if (target._bitflags & SPACE_BIT) {
            let spacedResult = algorithm(search, target, true);
            if (spacedResult !== null && spacedResult._score > score) {
              if (partial) {
                let searchFrom = 0;
                for (let i = 0; i < searches.length; i++) {
                  partials[i] = spacedResult._score / searches.length;
                  let part = searches[i]._lower;
                  let searchI = search._lower.indexOf(part, searchFrom);
                  let indexes = partIndexes[i];
                  indexes.length = part.length;
                  for (let j = 0; j < part.length; j++) indexes[j] = spacedResult._indexes[searchI + j];
                  searchFrom = searchI + part.length;
                }
                if (spacedResult._score < GOOD_PART_SCORE) spacedResult._indexes.len = 0;
              }
              return spacedResult;
            }
          }
          if (partial) {
            result = target;
            let targetLower = target._targetLower;
            for (let i = 1; i < searches.length; i++) {
              let previous = partIndexes[i - 1];
              if (!previous.length || !partIndexes[i].length) continue;
              let previousEnd = previous[previous.length - 1] + 1;
              let at = previousEnd;
              let code;
              while ((code = targetLower.charCodeAt(at)) === 32 || code >= 9 && code <= 13) at++;
              let part = searches[i]._lower;
              if (!targetLower.startsWith(part, at)) continue;
              for (let j = previousEnd; j < at; j++) previous.push(j);
              let indexes = partIndexes[i];
              indexes.length = part.length;
              for (let j = 0; j < part.length; j++) indexes[j] = at + j;
            }
            result._indexes.len = 0;
            for (let i = 0; i < searches.length; i++) if (partials[i] * searches.length >= GOOD_PART_SCORE) {
              appendIndexes(result._indexes, partIndexes[i]);
            }
          } else {
            for (let i = 0; i < seenLen; i++) result._indexes[i] = seen[i];
            result._indexes.len = seenLen;
          }
          result._score = score;
          return result;
        }
        function resetBeginnings(target, changesLen) {
          for (let i = changesLen - 1; i >= 0; i--) {
            target._nextBeginningIndexes[changes[i * 2]] = changes[i * 2 + 1];
          }
        }
        function prepTarget(target) {
          if (isPrepared(target)) target = target.target;
          else if (typeof target === "number") target = "" + target;
          else if (typeof target !== "string") target = "";
          let info = lowerInfo(target);
          return newResult(target, -INF, null, info._lower, info.lowerCodes, info.bitflags);
        }
        function prepQuery(search) {
          if (typeof search === "number") search = "" + search;
          else if (typeof search !== "string") search = "";
          search = remapChars(search).trim();
          let info = lowerInfoRemapped(search);
          info.bitflags &= ~SPACE_BIT;
          info.parts = info.hasSpace ? [...new Set(info._lower.split(/\s+/))].map(prepQuery) : [];
          return info;
        }
        function getPrepared(target) {
          if (target.length > 999) return prepTarget(target);
          let prepared = targetCache.get(target);
          if (prepared === void 0) targetCache.set(target, prepared = prepTarget(target));
          return prepared;
        }
        function getQuery(search) {
          if (search.length > 999) return prepQuery(search);
          let prepared = searchCache.get(search);
          if (prepared === void 0) {
            if (searchCache.size >= 512) searchCache.clear();
            searchCache.set(search, prepared = prepQuery(search));
          }
          return prepared;
        }
        function scanBeginnings(prepared, visit) {
          let target = remapChars(prepared.target);
          let wasUpper = false;
          let wasAlnum = false;
          let count = 0;
          for (let i = 0; i < target.length; i++) {
            let code = target.charCodeAt(i);
            let upper = code >= 65 && code <= 90;
            let alnum = upper || code >= 97 && code <= 122 || code >= 48 && code <= 57;
            let beginning = upper && !wasUpper || !wasAlnum || !alnum;
            wasUpper = upper;
            wasAlnum = alnum;
            if (beginning) {
              count++;
              visit(i);
            }
          }
          prepared._beginningsLen = count;
        }
        function prepareSingleMatch(prepared, searchCode, fallbackIndex) {
          let matchI = fallbackIndex;
          let strict = false;
          scanBeginnings(prepared, (i) => {
            if (!strict && searchCode === prepared._targetLowerCodes[i]) {
              matchI = i;
              strict = true;
            }
          });
          prepared._singleMatchCode = searchCode;
          prepared._singleMatchIndex = matchI;
          prepared._singleMatchStrict = strict;
        }
        function makeBeginnings(prepared) {
          let beginnings = [];
          scanBeginnings(prepared, (i) => beginnings.push(i));
          return beginnings;
        }
        function makeNextBeginnings(prepared) {
          let next = [];
          let fill = 0;
          scanBeginnings(prepared, (i) => {
            for (; fill < i; fill++) next[fill] = i;
          });
          for (; fill < prepared.target.length; fill++) next[fill] = prepared.target.length;
          return next;
        }
        function remapCharacter(char) {
          let remapped = remappings[char];
          if (remapped !== void 0) return remapped;
          if (char.charCodeAt(0) < 128) return char;
          remapped = char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
          return remapped.length === 1 ? remapped : char;
        }
        function remapChars(value) {
          if (customAsciiRemappings) return value.replace(/[\s\S]/g, remapCharacter);
          return /[^\x00-\x7F]|[\\"`]/.test(value) ? value.replace(/[^\x00-\x7F]|[\\"`]/g, remapCharacter) : value;
        }
        function lowerInfo(value) {
          return lowerInfoRemapped(remapChars(value));
        }
        function lowerInfoRemapped(value) {
          let lower = value.toLowerCase();
          let lowerCodes = [];
          let bitflags = 0;
          let hasSpace = false;
          for (let i = 0; i < lower.length; i++) {
            let code = lowerCodes[i] = lower.charCodeAt(i);
            if (code === 32) {
              hasSpace = true;
              bitflags |= SPACE_BIT;
              continue;
            }
            let bit = code >= 97 && code <= 122 ? code - 97 : code >= 48 && code <= 57 ? 26 : code <= 127 ? 30 : 31;
            bitflags |= 1 << bit;
          }
          return { lowerCodes, bitflags, hasSpace, _lower: lower };
        }
        var Result = class {
          get ["indexes"]() {
            return this._indexes.slice(0, this._indexes.len).sort((a, b) => a - b);
          }
          set ["indexes"](value) {
            this._indexes = value;
          }
          ["highlight"](open, close, threshold) {
            return highlight(this, open, close, threshold);
          }
          get ["score"]() {
            return normalizeScore(this._score);
          }
        };
        function newResult(target, score = -INF, obj = null, lower = "", lowerCodes = null, bitflags = 0) {
          let result = new Result();
          result.target = target;
          result.obj = obj;
          result._score = score;
          result._indexes = [];
          result._targetLower = lower;
          result._targetLowerCodes = lowerCodes;
          result._nextBeginningIndexes = null;
          result._beginnings = null;
          result._beginningsLen = 0;
          result._singleMatchCode = result._singleMatchIndex = -1;
          result._singleMatchStrict = false;
          result._bitflags = bitflags;
          return result;
        }
        function materialize(prepared, obj = null) {
          let result = new Result();
          result.target = prepared.target;
          result.obj = obj;
          result._score = prepared._score;
          result._indexes = prepared._indexes;
          return result;
        }
        var normalizeScore = (value) => value === -INF ? 0 : value > 1 ? value : Math.E ** (((-value + 1) ** 0.04307 - 1) * -2);
        var denormalizeScore = (value) => value === 0 ? -INF : value > 1 ? value : 1 - Math.pow(Math.log(value) / -2 + 1, 1 / 0.04307);
        var GOOD_PART_SCORE = denormalizeScore(0.5);
        var isPrepared = (value) => typeof value === "object" && typeof value?._bitflags === "number";
        function scoreCeiling(searchLen, targetLen) {
          let lengthPenalty = (targetLen - searchLen) / 2;
          let bonus = 1 + searchLen * searchLen;
          let score = -lengthPenalty - lengthPenalty / (bonus * bonus);
          return score + Math.min(4, -score / 2);
        }
        function lowerBound(values, start, end, value) {
          while (start < end) {
            let middle = start + end >> 1;
            if (values[middle] < value) start = middle + 1;
            else end = middle;
          }
          return start;
        }
        function nextBeginning(indexes, start, end, index, targetLen) {
          let next = lowerBound(indexes, start, end, index + 1);
          return next < end ? indexes[next] : targetLen;
        }
        function isBeginning(indexes, start, end, index) {
          let found = lowerBound(indexes, start, end, index);
          return found < end && indexes[found] === index;
        }
        function createHeap() {
          let items = [];
          let length = 0;
          function down() {
            let index = 0;
            let item = items[0];
            for (let child = 1; child < length; child = 1 + index * 2) {
              let right = child + 1;
              index = right < length && items[right]._score < items[child]._score ? right : child;
              items[index - 1 >> 1] = items[index];
            }
            for (let parent = index - 1 >> 1; index > 0 && item._score < items[parent]._score; parent = (index = parent) - 1 >> 1) {
              items[index] = items[parent];
            }
            items[index] = item;
          }
          return {
            add(item) {
              let index = length++;
              for (let parent = index - 1 >> 1; index > 0 && item._score < items[parent]._score; parent = (index = parent) - 1 >> 1) {
                items[index] = items[parent];
              }
              items[index] = item;
            },
            poll() {
              if (!length) return;
              let root = items[0];
              let last = items[--length];
              items[length] = void 0;
              if (length) {
                items[0] = last;
                down();
              }
              return root;
            },
            peek() {
              return length ? items[0] : void 0;
            },
            replaceTop(item) {
              items[0] = item;
              down();
            },
            clear() {
              items.length = length = 0;
            }
          };
        }
        var INF = Infinity;
        var SPACE_BIT = 1 << 27;
        var noResults = [];
        noResults.total = 0;
        var targetCache = /* @__PURE__ */ new Map();
        var searchCache = /* @__PURE__ */ new Map();
        var simpleMatch = [];
        var strictMatch = [];
        var seen = [];
        var seenAt = [];
        var changes = [];
        var partials = [];
        var spaceScores = [];
        var partIndexes = [];
        var winnerIndexes = [];
        var winnerScores = [];
        var winnerKeys = [];
        var keyTargets = [];
        var keyResults = [];
        var candidateBitOffsets = [];
        var seenGeneration = 0;
        var remappings = {};
        var remapFrom = '\\"`‘’‚‛“”„‟«»‹›‐–—−⁄∕…øØłŁđĐðÐıħĦŧŦ';
        var remapTo = "/''''''''''''''----//.oOlLdDdDihHtT";
        for (let i = 0; i < remapFrom.length; i++) remappings[remapFrom[i]] = remapTo[i];
        var customAsciiRemappings = false;
        var heap = createHeap();
        var noTarget = prepTarget("");
        var prunedMatch = {};

        // text-search.js
        var FUZZY_PREFIX = 4;
        var FUZZY_SUBSTRING = 3;
        var FUZZY_SUBSEQUENCE = 2;
        var SUBSTRING = 1;
        function localizedValues(text) {
          if (text === void 0) return [];
          return typeof text === "string" ? [text] : Object.values(text);
        }
        var WORD_CHAR = /[\p{L}\p{N}]/u;
        var UPPER = /\p{Lu}/u;
        var LOWER = /\p{Ll}/u;
        var UNSPACED = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
        function codePointAt(text, index) {
          return String.fromCodePoint(text.codePointAt(index));
        }
        function codePointBefore(text, index) {
          const low = text.charCodeAt(index - 1);
          return codePointAt(text, low >= 56320 && low <= 57343 && index >= 2 ? index - 2 : index - 1);
        }
        function wordStart(text, index) {
          if (index === 0) return true;
          const char = codePointAt(text, index);
          const previous = codePointBefore(text, index);
          return !WORD_CHAR.test(previous) || UNSPACED.test(char) || UPPER.test(char) && LOWER.test(previous);
        }
        var PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
        var DIACRITIC = /[\u0300-\u036f]/gu;
        var STROKED = {
          "ø": "o",
          "Ø": "O",
          "ł": "l",
          "Ł": "L",
          "đ": "d",
          "Đ": "D",
          "ð": "d",
          "Ð": "D",
          "ı": "i",
          "ħ": "h",
          "Ħ": "H",
          "ŧ": "t",
          "Ŧ": "T"
        };
        var STROKED_CHAR = /[øØłŁđĐðÐıħĦŧŦ]/gu;
        function strip(value) {
          if (PRINTABLE_ASCII.test(value)) return value;
          return value.normalize("NFKD").replace(DIACRITIC, "").normalize("NFKC").replace(STROKED_CHAR, (char) => STROKED[char]);
        }
        function foldText(value) {
          return strip(value).toLowerCase();
        }
        function prepareKeys(keys, reuse, into) {
          return {
            fuzzy: (keys.fuzzy ?? []).flatMap((value) => {
              if (value === void 0 || value === "") return [];
              let name = into.fuzzy.get(value) ?? reuse?.fuzzy.get(value);
              if (name === void 0) {
                const stripped = strip(value);
                name = {
                  stripped,
                  folded: stripped.toLowerCase(),
                  starts: void 0,
                  tails: /* @__PURE__ */ new Map()
                };
              }
              into.fuzzy.set(value, name);
              return [name];
            }),
            substring: (keys.substring ?? []).flatMap((value) => {
              if (value === void 0 || value === "") return [];
              const folded = into.substring.get(value) ?? reuse?.substring.get(value) ?? foldText(value);
              into.substring.set(value, folded);
              return [folded];
            })
          };
        }
        function build(items, keys, reuse) {
          const preparations = {
            fuzzy: /* @__PURE__ */ new Map(),
            substring: /* @__PURE__ */ new Map()
          };
          return {
            keys: items.map((item) => prepareKeys(keys(item), reuse, preparations)),
            preparations
          };
        }
        function inOrder(term, text) {
          let at = 0;
          for (const char of term) {
            at = text.indexOf(char, at);
            if (at === -1) return false;
            at += char.length;
          }
          return true;
        }
        function fuzzyNameScore(term, name) {
          if (!inOrder(term.folded, name.folded)) return void 0;
          if (name.starts === void 0) {
            const starts = [];
            let index = 0;
            for (const char of name.stripped) {
              if (wordStart(name.stripped, index)) starts.push(index);
              index += char.length;
            }
            name.starts = starts;
          }
          const first = codePointAt(term.stripped, 0).toLowerCase();
          let best;
          for (const start of name.starts) {
            if (codePointAt(name.stripped, start).toLowerCase() !== first) continue;
            let tail = name.tails.get(start);
            if (tail === void 0) {
              tail = prepare(name.stripped.slice(start));
              name.tails.set(start, tail);
            }
            const result = single(term.stripped, tail);
            if (result !== null && wordStart(name.stripped, start + result.indexes[0])) best = best === void 0 ? result.score : Math.max(best, result.score);
          }
          return best;
        }
        function termScore(term, keys) {
          let best;
          const take = (score) => {
            best = best === void 0 ? score : Math.max(best, score);
          };
          for (const name of keys.fuzzy) {
            const at = name.folded.indexOf(term.folded);
            if (at === 0) take(FUZZY_PREFIX);
            else if (at > 0) take(FUZZY_SUBSTRING);
            else {
              const score = fuzzyNameScore(term, name);
              if (score !== void 0) take(FUZZY_SUBSEQUENCE + Math.min(score, 0.99));
            }
          }
          for (const text of keys.substring) if (text.includes(term.folded)) take(SUBSTRING);
          return best;
        }
        var TextSearchIndex = class TextSearchIndex2 {
          #items;
          #keys;
          #preparations;
          /**
          * Prepare every key of every item.
          * @param items - candidates in their display order, which ties keep.
          * @param keys - the search text of one item, called once per item here.
          */
          constructor(items, keys) {
            const built = build(items, keys, void 0);
            this.#items = items;
            this.#keys = built.keys;
            this.#preparations = built.preparations;
          }
          /**
          * Build the index of a changed list. Items added, removed, reordered, or
          * changed are all expressed by the complete new list; a key string that this
          * index already prepared is reused instead of prepared again, and strings no
          * item uses any more are not carried over. This index stays valid.
          * @param items - the complete new list in display order.
          * @param keys - the search text of one item, called once per item here.
          * @returns a new index over `items`.
          */
          update(items, keys) {
            const next = new TextSearchIndex2([], keys);
            const built = build(items, keys, this.#preparations);
            next.#items = items;
            next.#keys = built.keys;
            next.#preparations = built.preparations;
            return next;
          }
          /**
          * Filter and rank the indexed items by a query.
          * @param query - the user's search text.
          * @returns the build list itself when the query is blank or holds only
          * combining marks; otherwise the items matching every query term, best total
          * score first and build order on ties.
          */
          search(query) {
            const terms = query.trim().split(/\s+/u).map((term) => ({
              stripped: strip(term),
              folded: foldText(term)
            })).filter((term) => term.folded !== "");
            if (terms.length === 0) return this.#items;
            const ranked = [];
            this.#keys.forEach((itemKeys, index) => {
              let score = 0;
              for (const term of terms) {
                const hit = termScore(term, itemKeys);
                if (hit === void 0) return;
                score += hit;
              }
              ranked.push({
                index,
                score
              });
            });
            ranked.sort((left, right) => right.score - left.score || left.index - right.index);
            return ranked.map((entry) => this.#items[entry.index]);
          }
        };
        return __toCommonJS(text_search_exports);
      })();
      return library;
    }
    // The official matcher indexes rendered messages only for the lifetime of
    // the open find bar. Keep its positions tied to the same DOM text we paint.
    const roomMessageKeys = row => ({ fuzzy:row.user ? ['我','用户'] : [row.name], substring:[row.text] });
    function findRoomMessages(index, term, foldText = createRoomTextSearch().foldText) {
      // DSH returns the full catalog for an empty folded query.
      if (!foldText(term).trim()) return [];
      return [...index.search(term)].sort((a,b) => b.position - a.position);
    }

    const roomBodySelector = '[data-chat-find-body]';
    const roomFindExcluded = 'button,[role="button"],[data-code-block-banner],[data-text-interaction-exclude],'
      + 'input,textarea,select,svg,math,.katex-mathml,script,style,[hidden],[aria-hidden="true"]:not(.katex-html)';
    function roomBodyText(body) {
      const runs = [];
      let text = '';
      const boundary = () => { if (text && !text.endsWith('\n')) text += '\n'; };
      function visit(node) {
        if (node.nodeType === 3) {
          if (!node.data) return;
          runs.push({node,start:text.length});
          text += node.data;
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.matches(roomFindExcluded) || node.style.display==='none' || node.style.visibility==='hidden') return;
        const block = node.matches('br,p,pre,div,li,td,th,tr,h1,h2,h3,h4,h5,h6,blockquote');
        if (block) boundary();
        for (const child of node.childNodes) visit(child);
        if (block) boundary();
      }
      visit(body);
      return {text,runs};
    }
    function visibleRoomMessages(root,cache) {
      const rows = [];
      for (const body of root.querySelectorAll(roomBodySelector)) {
        const bubble = body.closest('.dsh-persona-chat-message');
        if (!bubble || bubble.dataset.provisional==='true' || body.closest('[hidden]')) continue;
        if (!cache.has(body)) cache.set(body,roomBodyText(body));
        const content = cache.get(body);
        if (!content.text.trim()) continue;
        const user = bubble.dataset.user==='true';
        rows.push({body,bubble,content,text:content.text,user,name:user?'我':bubble.dataset.chatSpeaker||'角色',position:rows.length});
      }
      return rows;
    }
    function roomBodiesChanged(records,cache) {
      let changed = false;
      const containsBody = node => node.nodeType===1 && (node.matches(roomBodySelector) || node.querySelector(roomBodySelector));
      for (const record of records) {
        const el = record.target.nodeType===1 ? record.target : record.target.parentElement;
        if (!el) continue;
        if (record.attributeName==='data-chat-find-body') {
          cache.delete(el);
          changed = true;
          continue;
        }
        if (el.closest('[data-provisional="true"]') && record.attributeName!=='data-provisional') continue;
        const body = el.closest(roomBodySelector);
        if (body) {
          if (record.type!=='attributes' && el.closest(roomFindExcluded)) continue;
          cache.delete(body);
          changed = true;
        } else if (record.type==='attributes' ? containsBody(el)
          : Array.from(record.addedNodes).some(containsBody) || Array.from(record.removedNodes).some(containsBody)) changed = true;
      }
      return changed;
    }

    // A folded match can be shorter (combining marks) or longer (ligatures)
    // than the source. DOM Range offsets are UTF-16 positions in the original.
    function roomMatchOffsets(text,folded,foldText) {
      if (text.length===folded.length && !/\p{M}/u.test(text) && text.normalize('NFKC')===text) return (i,end)=>end?i+1:i;
      const offsets = [];
      const clusters = typeof Intl.Segmenter==='function'
        ? new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)
        : text.matchAll(/\P{M}\p{M}*|\p{M}+/gu);
      for (const item of clusters) {
        const raw = item.segment ?? item[0];
        const span = {start:item.index,end:item.index+raw.length};
        const length = foldText(raw).length;
        for (let i=0;i<length;i++) offsets.push(span);
      }
      return (i,end)=>end?offsets[i]?.end:offsets[i]?.start;
    }
    function roomMessageRanges(row,term,library) {
      const {foldText,TextSearchIndex} = library;
      const speaker = new TextSearchIndex([row],r=>({fuzzy:roomMessageKeys(r).fuzzy}));
      const words = new Set(term.split(/\s+/u).filter(word=>!speaker.search(word).length).map(foldText).filter(Boolean));
      if (!words.size) return [];
      const {text,runs} = row.content;
      const folded = foldText(text), offset = roomMatchOffsets(text,folded,foldText);
      const matches = [];
      for (const word of words) {
        let start = folded.indexOf(word);
        for (let n=0;start!==-1 && n<64;n++) {
          matches.push({start:offset(start,false),end:offset(start+word.length-1,true)});
          start = folded.indexOf(word,start+word.length);
        }
      }
      const ranges = [];
      let pos = 0, lastEnd = -1;
      for (const {start,end} of matches.sort((a,b)=>a.start-b.start || b.end-a.end)) {
        if (end<=lastEnd || start==null || end==null) continue;
        while (pos+1<runs.length && runs[pos+1].start<=start) pos++;
        const first = runs[pos];
        let last = first;
        for (let j=pos+1;j<runs.length && runs[j].start<end;j++) last=runs[j];
        if (start>=first.start+first.node.length || end>last.start+last.node.length) continue;
        const range = document.createRange();
        range.setStart(first.node,start-first.start);
        range.setEnd(last.node,end-last.start);
        ranges.push(range);
        lastEnd = end;
        if (ranges.length===64) break;
      }
      return ranges;
    }
    function highlightRoomMessage(row,term,library) {
      const {bubble} = row;
      bubble.dataset.findCurrent = 'true';
      const registry = globalThis.CSS?.highlights;
      let paint,first;
      try {
        const ranges = roomMessageRanges(row,term,library);
        first = ranges[0];
        if (first && registry && typeof Highlight==='function') {
          paint = new Highlight(...ranges);
          registry.set('dsh-persona-room-hit',paint);
        }
      } catch { /* The bubble outline also works in older WebViews. */ }
      return {first,clear(){
        delete bubble.dataset.findCurrent;
        if (paint && registry.get('dsh-persona-room-hit')===paint) registry.delete('dsh-persona-room-hit');
      }};
    }
    function revealRoomMatch(thread,bubble,range,followLatest) {
      if (!thread?.clientHeight) return;
      const viewport = thread.getBoundingClientRect();
      const target = range?.getClientRects()[0] ?? bubble.getBoundingClientRect();
      if (target.top<viewport.top || target.bottom>viewport.bottom) {
        thread.scrollTop += target.top-viewport.top-Math.max(0,(thread.clientHeight-target.height)/2);
      }
      followLatest(thread.scrollHeight-thread.clientHeight-thread.scrollTop<=1);
    }
    function RoomMessageFinder({thread,field,navigation,followLatest,close}) {
      const [library] = React.useState(createRoomTextSearch);
      const [index,setIndex] = React.useState(null);
      const [query,setQuery] = React.useState(''), [chosen,choose] = React.useState(null);
      const [term,setTerm] = React.useState('');
      const composing = React.useRef(false), selection = React.useRef(null);
      useLayoutEffect(() => {
        const root = thread.current;
        if (!root) return;
        const cache = new WeakMap();
        let rows = [], current, frame;
        const refresh = () => {
          frame = undefined;
          const next = visibleRoomMessages(root,cache);
          if (current && next.length===rows.length && next.every((r,i) =>
            r.body===rows[i].body && r.content===rows[i].content && r.name===rows[i].name && r.user===rows[i].user)) return;
          rows = next;
          current = current ? current.update(rows,roomMessageKeys) : new library.TextSearchIndex(rows,roomMessageKeys);
          setIndex(current);
        };
        const observer = new MutationObserver(records => {
          if (roomBodiesChanged(records,cache) && frame===undefined) frame = requestAnimationFrame(refresh);
        });
        observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,
          attributeFilter:['data-provisional','data-chat-speaker','data-user','data-chat-find-body','hidden','aria-hidden']});
        refresh();
        field.current?.focus({preventScroll:true});
        return () => {
          observer.disconnect();
          if (frame!==undefined) cancelAnimationFrame(frame);
          library.cleanup();
        };
      }, []);
      const hits = React.useMemo(() => index ? findRoomMessages(index,term,library.foldText) : [], [index,term]);
      const position = Math.max(0,hits.findIndex(row=>row.body===chosen));
      const current = hits[position];
      useLayoutEffect(() => {
        if (!current?.body.isConnected) { selection.current = null;return; }
        if (current.body!==chosen) choose(current.body);
        const highlight = highlightRoomMessage(current,term,library);
        const previous = selection.current;
        selection.current = {body:current.body,term,range:highlight.first};
        if (previous?.body!==current.body || previous.term!==term)
          revealRoomMatch(thread.current,current.bubble,highlight.first,followLatest);
        return highlight.clear;
      }, [current,term]);
      const move = delta => {
        if (composing.current || !hits.length) return;
        if (hits.length===1) revealRoomMatch(thread.current,current.bubble,selection.current?.range,followLatest);
        else choose(hits[(position+delta+hits.length)%hits.length].body);
      };
      useLayoutEffect(() => {
        navigation.current = move;
        return () => { navigation.current = null; };
      });
      const commit = value => { choose(null);setTerm(value.trim()); };
      const status = term ? hits.length ? (position+1)+' / '+hits.length : '无匹配' : '';
      return h('div',{className:'dsh-chat-query dsh-room-find',role:'search','aria-label':'查找本房间消息'},
        h('input',{ref:field,type:'search',maxLength:160,autoComplete:'off',value:query,
          'aria-label':'查找房间消息',placeholder:'查找消息或发言人',
          title:'回车或 F3 查找更早的消息，按住 Shift 反向查找。',
          onChange:e=>{setQuery(e.target.value);if(!composing.current&&!e.nativeEvent?.isComposing)commit(e.target.value);},
          onCompositionStart:()=>{composing.current=true;},
          onCompositionEnd:e=>{composing.current=false;setQuery(e.target.value);commit(e.target.value);},
          onKeyDown:e=>{
            if (composing.current || e.nativeEvent?.isComposing || e.keyCode===229) {e.stopPropagation();return;}
            if (e.key==='Enter') {e.preventDefault();e.stopPropagation();move(e.shiftKey?-1:1);}
          }}),
        h('span',{role:'status',title:current?.name,'aria-label':current?status+' · '+current.name:undefined},status),
        ...[[1,'上一条匹配消息','↑'],[-1,'下一条匹配消息','↓']].map(([delta,label,symbol])=>
          h('button',{key:label,type:'button','aria-label':label,title:label,disabled:!hits.length,onClick:()=>move(delta)},symbol)),
        h('button',{type:'button','aria-label':'关闭消息查找',title:'关闭查找 · Esc',onClick:close},'×'));
    }
    // Use the sidebar's searchable population, ranking, continuation and cancellation.
    // There is no room subscription, attachment or model dispatch while searching.
    let workSearchService;
    const workSearchListeners = new Set();
    function mountWorkSearch(ctx) {
      const publish = service => {
        workSearchService = service;
        for (const consumer of workSearchListeners) optionalReaderCallback(consumer)(service);
      };
      optionalReaderCallback(() => ctx.inject(['sessions'], optionalReaderCallback(owner => {
        const service = owner.get('sessions');
        if (typeof service?.searchStream !== 'function') return;
        owner.effect(() => {
          publish(service);
          return () => { if (workSearchService === service) publish(); };
        });
        owner.on?.('connection/reset', () => { if (workSearchService === service) publish(service); });
      })))();
    }

    const workSearchFields = new Map([
      ['title','会话标题'], ['prompt','你的消息'], ['response','助手回复'],
      ['thinking','思考'], ['tool-call','工具调用'], ['tool-result','工具结果'],
    ]);
    // Sidebar offsets are UTF-16. Never put a truncation or mark boundary
    // between the two code units of a supplementary character.
    const workSearchBoundary = (text,i) => !(i>0 && text.codePointAt(i-1)>0xffff);
    const workSearchClip = (text,limit) => text.slice(0,workSearchBoundary(text,limit)?limit:limit-1);
    function workSearchItem(item) {
      const id = item?.sessionId, field = item?.field;
      if (!usableSessionId(id) || id.trim() !== id || id.length > 200 || /[\u0000-\u001f]/u.test(id) || !workSearchFields.has(field)) return;
      const title = typeof item.title === 'string' && item.title.trim() ? workSearchClip(item.title.trim(),120) : '未命名会话';
      const visible = ['title','prompt','response'].includes(field);
      // Do not retain or reserialize tool arguments, results or hidden reasoning.
      const excerpt = visible && typeof item.snippet === 'string' ? workSearchClip(item.snippet,512) : '';
      const spans = [];
      let last = 0;
      for (const span of Array.isArray(item.highlights) ? item.highlights.slice(0,32) : []) {
        const start = span?.start, end = span?.end;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < last || end <= start || end > excerpt.length) continue;
        if (!workSearchBoundary(excerpt,start) || !workSearchBoundary(excerpt,end)) continue;
        spans.push({ start, end }); last = end;
      }
      return { id, title, field, excerpt, spans };
    }

    function waitForWorkIndex(ms, signal) {
      return new Promise(resolve => {
        const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, ms);
        signal.addEventListener('abort', done, { once:true });
        if (signal.aborted) done();
      });
    }
    async function searchWorkSessions(service, query, prior, signal, update, wait = waitForWorkIndex) {
      const maximum = 60;
      const seen = prior.map(row => row.id);
      for (let attempt = 0; attempt < 5 && !signal.aborted; attempt++) {
        const rows = new Map(prior.map(row => [row.id,row]));
        const request = { query, archived:'exclude', ...(seen.length ? { expanded:true, seen } : {}),
          ...(seen.length || attempt ? { continuation:true } : {}) };
        let retry = false;
        for await (const frame of service.searchStream(request, signal)) {
          if (signal.aborted) return;
          if (frame?.type === 'matches' && Array.isArray(frame.items)) {
            for (const item of frame.items) {
              if (rows.size >= maximum) break;
              const row = workSearchItem(item);
              if (row && !rows.has(row.id)) rows.set(row.id, row);
            }
            update({ rows:[...rows.values()], loading:true, message:'正在搜索…' });
          } else if (frame?.type === 'done') {
            if (frame.available !== true) return update({ message:'DSH 全文搜索不可用，可以按项目选择会话。' });
            const indexing = frame.complete === false && (frame.progress?.state ?? 'indexing') === 'indexing';
            if (indexing && attempt < 4) {
              update({ rows:[...rows.values()], loading:true, message:'索引更新中，正在核对结果…' });
              retry = true;
              break;
            }
            const more = !!frame.hasMore && rows.size > prior.length && rows.size < maximum;
            const message = frame.complete !== true ? '索引尚不完整，稍后可重新搜索。'
              : rows.size >= maximum ? '已显示前 60 个会话，请缩小搜索范围。'
              : rows.size ? '找到 ' + rows.size + ' 个会话' : '没有找到匹配的工作会话。';
            return update({ rows:[...rows.values()], message, more });
          }
        }
        if (signal.aborted) return;
        if (!retry) throw Error('incomplete-work-search');
        await wait(250 * 2 ** attempt, signal);
      }
    }

    function WorkSearchExcerpt({ row }) {
      const parts = [];
      let cursor = 0;
      for (const {start,end} of row.spans) {
        parts.push(row.excerpt.slice(cursor,start), h('mark',{key:start},row.excerpt.slice(start,end)));
        cursor = end;
      }
      parts.push(row.excerpt.slice(cursor));
      return h('div', { className:'dsh-work-excerpt' }, ...(row.excerpt ? parts : ['仅显示命中类型，请打开会话查看。']));
    }

    // A title or the sidebar's representative snippet is not a report address.
    // Resolve response seqs on demand and re-check the chosen snapshot before opening.
    function WorkReportLookup({ row, query, minimize, lookup }) {
      const [state,setState] = React.useState({});
      const choices = React.useRef();
      useLayoutEffect(() => () => {
        if (lookup.current?.id === row.id) lookup.current.cancel(false);
      }, [lookup,row.id]);
      useLayoutEffect(() => {
        if (!state.message) return;
        choices.current?.focus({preventScroll:true});
        choices.current?.scrollIntoView({block:'nearest',behavior:'instant'});
      }, [state.message]);
      const run = async chosen => {
        // All hits open the same reader. Transfer ownership at click time,
        // even if an earlier response has already crossed the network.
        lookup.current?.cancel();
        const controller = new AbortController();
        const job = lookup.current = { id:row.id, cancel(reset = true) {
          if (lookup.current !== job) return;
          lookup.current = undefined;
          clearTimeout(timeout);
          controller.abort();
          if (reset) setState(state);
        } };
        // A view transition can leave the old panel mounted after a close or
        // minimize. Its response does not belong to a subsequently reopened chat.
        const revision = chatRuntime.revision;
        const live = () => lookup.current === job && !clientStopped && document.visibilityState !== 'hidden'
          && chatRuntime.opened && !chatRuntime.minimized && chatRuntime.revision === revision;
        const timeout = setTimeout(() => {
          if (!live()) return job.cancel();
          job.cancel(false);
          setState({ message:'读取超时，请重试。' });
        }, 7500);
        setState({ loading:true });
        try {
          let record = chosen;
          if (!record) {
            const response = await fetch(ROUTE + '/report-search', { method:'POST', signal:controller.signal,
              headers:{'content-type':'application/json'}, body:JSON.stringify({sessionId:row.id,query}) });
            if (!live()) return;
            if (!response.ok) throw Error();
            const result = await response.json();
            if (!live()) return;
            const items = result.items.filter(v => Number.isSafeInteger(v?.seq) && v.seq >= 0 && /^[0-9a-f]{64}$/u.test(v.hash)
              && typeof v.excerpt === 'string' && (v.blockId === undefined || /^b[1-9]\d*$/u.test(v.blockId))).slice(0,16);
            if (items.length !== 1 || result.incomplete) {
              const message = result.incomplete ? '搜索覆盖不完整，可稍后重试或打开会话。'
                : items.length ? '有多份匹配的定稿，请选择。' : '没有匹配的留存定稿，可打开工作会话查看。';
              setState({items,message});
              return;
            }
            record = items[0];
          }
          const source = await readIndexedReport(row.id,record,controller.signal);
          if (!live()) return;
          if (record.blockId && !source.blocks.some(b => b.id === record.blockId)) throw Error();
          const owner = readerOwners.get(rowKey(row.id,record.seq));
          minimize({preserveWorkFocus:true});
          reportReadingRuntime.open(row.id,record.seq,owner,{ hash:record.hash, blockId:record.blockId, workSearch:true });
        } catch {
          if (live()) setState({ message:'定稿暂不可读或已更新，请重新查找或打开会话。' });
        } finally {
          clearTimeout(timeout);
          if (lookup.current === job) {
            if (!live()) job.cancel();
            else lookup.current = undefined;
          }
        }
      };
      return h(React.Fragment,null,
        h('button',{type:'button',disabled:!!state.loading,'aria-description':row.title,
          title:'只查看匹配的留存定稿，不接入参考',onClick:()=>void run()},state.loading?'正在核对…':'阅读报告'),
        state.message ? h('div',{className:'dsh-work-reports',tabIndex:-1,ref:choices},
          h('div',{role:'status'},state.message),...(state.items??[]).map(item=>h('button',{type:'button',key:item.seq,
            onClick:()=>void run(item)},'定稿 #'+item.seq+' · '+item.excerpt))) : null);
    }

    function WorkSessionSearch({context, busy, action, minimize}) {
      const [service,setService] = React.useState(() => workSearchService);
      const [query,setQuery] = React.useState(''), [state,setState] = React.useState({});
      const active = React.useRef(), lookup = React.useRef(), field = React.useRef(), region = React.useRef();
      const cancel = (keepRows = false) => {
        lookup.current?.cancel(keepRows);
        const job = active.current;
        if (job) { active.current = undefined; clearTimeout(job.timer); job.controller.abort(); }
      };
      const reset = () => { cancel(); setState({}); setQuery(''); };
      useLayoutEffect(() => {
        const change = next => { reset(); setService(next); };
        const hide = () => { if (document.visibilityState === 'hidden') reset(); };
        workSearchListeners.add(change);
        setService(workSearchService);
        document.addEventListener('visibilitychange',hide);
        return () => { cancel(); workSearchListeners.delete(change); document.removeEventListener('visibilitychange',hide); };
      }, []);
      if (!service || service !== workSearchService) return null;
      const search = async more => {
        const term = query.trim();
        if (!term || document.visibilityState === 'hidden') return;
        cancel(more);
        const prior = more ? state.rows ?? [] : [];
        const job = active.current = {controller:new AbortController()};
        const live = () => active.current === job && service === workSearchService && !clientStopped;
        const update = next => { if (live()) setState(next); };
        const failed = message => { update({message,rows:prior,more:prior.length>0}); };
        job.timer = setTimeout(() => { if (live()) { failed('搜索超时，可重试或按项目选择。'); cancel(more); } }, 10000);
        update({ loading:true, rows:prior, message:'正在搜索…' });
        if (!more) region.current?.scrollIntoView({block:'nearest',behavior:'instant'});
        try {
          await searchWorkSessions(service, term, prior, job.controller.signal, update);
        } catch { failed('暂时无法搜索，可重试或按项目选择。'); }
        finally { clearTimeout(job.timer); if (live()) active.current = undefined; }
      };
      const linked = new Set((context?.sources??[]).map(s=>s.sessionId));
      return h('section',{className:'dsh-work-search','aria-label':'工作会话搜索',ref:region},
        h('div',{className:'dsh-chat-query'},
          h('input',{ref:field,type:'search',autoComplete:'off',maxLength:500,placeholder:'搜索 DSH 工作会话',value:query,
            'aria-label':'搜索工作会话',onChange:event=>{ cancel();setState({});setQuery(event.target.value.replaceAll('\0','')); },
            onKeyDown:event=>{
              if (event.nativeEvent?.isComposing || event.keyCode===229) return;
              if (event.key==='Enter') {event.preventDefault();event.stopPropagation();if(!state.loading)void search(false);}
              if (event.key==='Escape' && query) {event.preventDefault();event.stopPropagation();reset();}
            }}),
          h('button',{type:'button',disabled:!query.trim(),onClick:()=>{
            if (state.loading) { cancel();setState({message:'已停止搜索。'});field.current?.focus(); }
            else void search(false);
          }},state.loading?'停止':'搜索')),
        h('p',null,'查找未归档工作会话。查看结果不会接入参考。'),
        h('div',{role:'status'},state.message),
        ...(state.rows??[]).map(row=>{
          const attached=linked.has(row.id),full=linked.size>=6;
          return h('article',{className:'dsh-work-hit',key:row.id,'data-field':row.field},
              h('div',{className:'dsh-work-title'},row.title===row.excerpt?h(WorkSearchExcerpt,{row}):h('strong',{title:row.title},row.title),
                h('span',null,workSearchFields.get(row.field))),
              row.title===row.excerpt?null:h(WorkSearchExcerpt,{row}),
            h('div',{className:'dsh-work-actions'},
              h(OpenWorkSession,{sessionId:row.id,name:row.title,disabled:busy,minimize}),
              h('button',{type:'button','aria-description':row.title,disabled:busy||attached||full||!context?.initialized,
                title:full&&!attached?'最多接入 6 个会话':'接入这个会话近期的工作内容，不会单独引用命中片段',
                onClick:()=>void action({action:'attach',sessionId:row.id})},attached?'已接入':full?'来源已满':'接入参考'),
              row.field==='response' ? h(WorkReportLookup,{row,query:query.trim(),minimize,lookup}) : null));
        }),
        state.more ? h('button',{type:'button',onClick:()=>void search(true)},'更多结果') : null);
    }
    function chatQuotedSource(room,ref,scope){
      if(!room||!ref||ref.roomId!==room.id||(ref.generation??0)!==(room.generation??0))return null;
      const turn=ref.kind==='user'?room.turns.find(t=>chatUserParts(t).some(part=>part.id===ref.messageId)):room.turns.find(t=>t.id===ref.turnId&&t.attemptId===ref.attemptId);
      if(!turn||(turn.scopeKey??turn.contextKey??null)!==scope)return null;
      const text=ref.kind==='user'?chatUserParts(turn).find(part=>part.id===ref.messageId)?.text:turn.status==='ready'?turn.assistant[ref.index]:null;
      return typeof text==='string'?{turn,text}:null;
    }
    function ChatQuotedMessage({quote,available,onJump,draft=false,onCancel}){
      const [expanded,setExpanded]=React.useState(false),key=JSON.stringify(quote.ref),long=quote.text.length>100||quote.text.includes('\n');
      React.useEffect(()=>setExpanded(false),[key]);
      return h('div',{className:'dsh-persona-chat-quote','data-draft':draft,'data-expanded':expanded,'aria-label':draft?'正在引用的消息':'引用的原消息'},
        h('div',null,h('div',{className:'dsh-persona-chat-quote-heading'},h('strong',null,(draft?'引用 ':'')+(quote.author.role==='user'?'我':quote.author.name)),
          long?h('button',{type:'button','aria-expanded':expanded,'aria-label':expanded?'收起引用全文':'展开引用全文',onClick:()=>setExpanded(!expanded)},expanded?'收起':'全文'):null),
          h('span',{className:'dsh-persona-chat-quote-text',tabIndex:expanded?0:undefined,'aria-label':expanded?'引用原话全文':undefined},quote.text),
          !available?h('small',{role:draft?'status':undefined},'原消息已更改或不在当前参考范围，请重新选择。'):null),
        h('div',{className:'dsh-persona-chat-quote-actions'},onJump?h('button',{type:'button',disabled:!available,'aria-label':'查看引用原消息',title:available?'定位到原消息':'原消息暂不可用',onClick:onJump},'↗'):null,
          draft?h('button',{type:'button','aria-label':'取消引用',title:'取消引用 · Esc',onClick:onCancel},'×'):null));
    }
    function ChatMessageAction({discussion=false,remember=false,saved=false,label,title,onClick,expanded}) {
      // Lucide bookmark and reply, bundled locally; see LICENSE.
      return h('button',{type:'button',className:'dsh-persona-chat-quote-action','data-bookmarked':saved||undefined,'aria-label':label,'aria-expanded':expanded,title,onClick},
        h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:saved?'currentColor':'none',stroke:'currentColor',strokeWidth:1.8,
          strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,focusable:false},
          !remember && !discussion && h('polyline',{points:'9 17 4 12 9 7'}),
          h('path',{d:discussion?'M4 4h16v12H9l-5 4z M8 10h8 M12 6v8':remember?'m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z':'M20 18v-2a4 4 0 0 0-4-4H4'})));
    }
    function ChatReplyBubbles({turn,frame,avatar,colorStyle,onPresented,latest=true,running=false,showSpeaker=false,showTyping=true,onQuote,onDiscuss,onMemory,memoryOpen}) {
      const animate=latest&&(chatAnimatedAttempts.has(turn.attemptId)||turn.status==='pending');
      const [entrance]=React.useState(()=>animate&&!chatSurfaceMotion);
      const messages=turn.status==='ready'?turn.assistant.map(text=>({text,complete:true}))
        :turn.status==='pending'&&frame?.attemptId===turn.attemptId?frame.messages??[]:[];
      const [count,setCount]=React.useState(()=>animate?1:messages.length);
      const visible=animate?messages.slice(0,count):messages;
      const displayed=visible.map((message,index)=>({message,index})).filter(({message})=>message.text);
      const waiting = (turn.status === 'pending' && running) || (turn.status === 'ready' && animate && count < messages.length);
      const typing = waiting && (!visible.at(-1)?.text || visible.at(-1).complete);
      React.useEffect(()=>{
        if(!animate)return;
        if(turn.status==='pending')markChatAnimation(turn.attemptId);
        if(turn.status!=='pending'&&turn.status!=='ready'){chatAnimatedAttempts.delete(turn.attemptId);return;}
        if(count>=messages.length){if(turn.status==='ready'){chatAnimatedAttempts.delete(turn.attemptId);onPresented?.(turn);}return;}
        if(count===0){setCount(1);return;}
        if(!messages[count-1]?.complete)return;
        const wait=Math.min(500,200+messages[count-1].text.length*5);
        const timer=setTimeout(()=>setCount(n=>n+1),wait);return()=>clearTimeout(timer);
      },[turn.attemptId,turn.status,count,messages.length,messages[Math.max(0,count-1)]?.complete,animate]);
      const portrait=continuation=>continuation?h('span',{className:'dsh-persona-chat-avatar-spacer','aria-hidden':true}):avatar();
      return h(React.Fragment,null,...displayed.map(({message,index},position)=>h('div',{key:index,className:'dsh-persona-chat-message','data-user':'false','data-chat-bubble':index,'data-arriving':entrance||undefined,
        'data-chat-persona':turn.recipientId,'data-chat-speaker':turn.speakerName,style:colorStyle,
        'data-chat-continuation':position>0||undefined,'data-provisional':turn.status==='pending'},portrait(position>0),h('div',{className:'dsh-persona-chat-bubble','data-live':!message.complete},
          showSpeaker&&position===0?h('small',{className:'dsh-persona-chat-speaker'},turn.speakerName):null,
          h('div',{className:'dsh-persona-chat-body','data-chat-find-body':turn.status==='ready'?'':undefined},renderMarkdown(message.text,turn.status==='pending'&&!message.complete,{margin:0}))),
          onQuote&&turn.status==='ready'?h(ChatMessageAction,{label:'引用'+turn.speakerName+'的第'+(index+1)+'条消息',title:'引用这句；回复对象仍按 @ 选择',onClick:()=>onQuote(turn,index,message.text)}):null,
          onDiscuss&&onQuote&&turn.status==='ready'?h(ChatMessageAction,{discussion:true,label:'记为候选 · '+turn.speakerName+'的第'+(index+1)+'条消息',title:'记为候选',onClick:()=>onDiscuss(turn,index)}):null,
          onMemory&&position===0?h(ChatMessageAction,{remember:true,expanded:memoryOpen,label:'查看这次回复的记忆背景',title:'这次回复的记忆背景',onClick:onMemory}):null)),
        typing&&showTyping ? h('div', { key:visible.length, className:'dsh-persona-chat-message dsh-persona-chat-typing', 'data-user':'false',
          'data-chat-persona':turn.recipientId,style:colorStyle,
          'data-chat-continuation':displayed.length>0||undefined,role:'status','aria-label':turn.status==='pending'?'角色输入中':'还有后续消息','aria-live':'polite','aria-atomic':true }, portrait(displayed.length>0),
          h('div',{className:'dsh-persona-chat-bubble'},turn.status==='pending'?'输入中':'',h('span',{className:'dsh-persona-chat-typing-dots','aria-hidden':true},h('span',null,'...')))) : null);
    }
    function chatDateBoundary(at,previous){
      const next=new Date(at),before=new Date(previous);if(!Number.isFinite(next.getTime())||!Number.isFinite(before.getTime()))return false;
      return next.getFullYear()!==before.getFullYear()||next.getMonth()!==before.getMonth()||next.getDate()!==before.getDate();
    }
    function chatMessageTime(at,now=Date.now()){
      if(!Number.isFinite(at))return null;const date=new Date(at);if(!Number.isFinite(date.getTime()))return null;
      const today=new Date(now),yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
      const pad=value=>String(value).padStart(2,'0'),clock=pad(date.getHours())+':'+pad(date.getMinutes());
      const day=date.getFullYear()+'/'+(date.getMonth()+1)+'/'+date.getDate(),full=day+' '+clock+':'+pad(date.getSeconds());
      const label=!chatDateBoundary(at,today.getTime())?clock:!chatDateBoundary(at,yesterday.getTime())?'昨天 '+clock:day+' '+clock;
      return{label,title:full,dateTime:date.toISOString()};
    }
    function ChatMessageTime({at,now}){
      const value=chatMessageTime(at,now);return value?h('p',{className:'dsh-persona-chat-time'},h('time',{dateTime:value.dateTime,title:value.title,'aria-label':value.title},value.label)):null;
    }
    function chatClientTime(){
      const value={};try{const offset=-new Date().getTimezoneOffset();if(Number.isInteger(offset)&&Math.abs(offset)<=840)value.utcOffsetMinutes=offset;}catch{}
      try{const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;if(typeof zone==='string'&&zone.length>0&&zone.length<=80&&!/[\s\u0000-\u001f\u007f]/u.test(zone))value.timeZone=zone;}catch{}
      return Object.keys(value).length?value:undefined;
    }
    const memoryTagList = value => [...new Set(value.trim().split(/[\s,，、]+/u).filter(Boolean))];
    function suggestedMemoryTags(text) {
      if (!Intl.Segmenter) return '';
      const words = [...new Intl.Segmenter('zh',{granularity:'word'}).segment(text)].filter(s=>s.isWordLike)
        .map(s=>s.segment).filter(s=>s.length>=2 && s.length<=12 && !/^(?:以后|今天|昨天|我们|你们|他们|希望|一起|觉得|可以|还是|一下|就是|一个|已经|不要|自己)$/u.test(s));
      return [...new Set(words)].slice(0,3).join('，');
    }
    function MemoryMetadataFields({value, change, controlStyle}) {
      return h(React.Fragment,null,h('label',null,'标签（最多 6 个）',h('input',{style:controlStyle,value:value.tags??'',onChange:e=>change({tags:e.target.value}),placeholder:'用逗号或空格分隔'})),
        h('label',null,'有效期',h('select',{style:controlStyle,'aria-label':'有效期',value:value.ttl??'',onChange:e=>change({ttl:e.target.value})},...['','7','30','long'].map((id,i)=>h('option',{key:id,value:id},['默认','7 天','30 天','长期'][i])))),
        h('label',null,'发生日期（可选）',h('input',{style:controlStyle,type:'date',value:value.date??'',onChange:e=>change({date:e.target.value})})));
    }
    function memoryMetadata(value) {
      return {tags:memoryTagList(value.tags??''),expiresAt:value.ttl==='long'?null:value.ttl?Date.now()+Number(value.ttl)*86400000:undefined,
        occurredAt:value.date?new Date(value.date+'T00:00:00').getTime():undefined};
    }
    function chatMemoryPosition(room,head,part,scopeKey) {
      return {room:room.id,generation:room.generation??0,scopeKey,messageId:head.messageId,part:head.userParts?.findIndex(p=>p.id===part.id)??0};
    }
    const dailyMemoryKinds={'user-preference':'日常偏好','user-fact':'个人事实'};
    const chatMemoryKinds={agreement:'约定',episode:'经历',...dailyMemoryKinds};
    function chatMemoryScope(entry,contacts) {
      if(entry.scope==='shared')return '所有人格共享';
      return entry.scope==='persona'?'仅 '+(contacts.find(p=>p.id===entry.personaId)?.name??entry.personaId):'本房间';
    }
    async function saveChatMemory(body) {
      const response=await fetch(ROUTE+'/chat/memory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const value=await response.json();
      if(!response.ok)throw Error(value.capacity?'记忆已满（200 条）。请到设置 → 记忆中整理。可清理 '+value.capacity.cleanable+' 条，相近 '+value.capacity.groups+' 组。':value.error);
      if(!value.entry?.id||value.entry.status!=='active')throw Error('memory-save-failed');
      notifyChatMemoryChanged();
      return value.entry;
    }
    function chatMemorySaveError(error) {
      return ({'chat-memory-source':'原话或参考范围已变化，请重新选择。','chat-memory-member':'这位人格已离开房间。',
        'memory-disabled':'请先在设置中开启记忆。','invalid-memory-tags':'最多 6 个标签，每个最多 32 字。','chat-memory-evidence-limit':'这条记忆已有 4 处原话依据。可以调整内容另存。'})[error.message]
        ??(error.message.startsWith('记忆已满')?error.message:'未能保存，请重试。');
    }
    function explicitMemoryContent(text) {
      if(/[?？]\s*$|(?:吗|么)[。！!\s]*$/u.test(text))return null;
      const prefix=/^\s*(?:请你?\s*)?(?:(?:你\s*)?帮我\s*)?记(?:住|着(?:点(?=别|要|不要))?|一下)/u.exec(text);
      const suffix=/(?:[\s，,。；;！!、]+(?:请你?|你)?(?:帮我)?记(?:住|着|一下)|(?:你(?:帮我)?|帮我)记(?:住|着|一下))[哦呀吧啊]?[。.!！\s]*$/u.exec(text);
      if(!prefix&&!suffix)return null;
      const content=text.slice(prefix?.[0].length??0,suffix?.index).replace(/^[\s，,：:、]+/u,'').trim();
      if(prefix&&/^(?:了|着呢|呢|就好|就行)[啦哦呀吧啊了。！!\s]*$/u.test(content))return null;
      if(suffix&&/(?:别|不用|不要|不必|没(?:有)?让|没(?:有)?叫)(?:再|特意|特地)?[\s，,]*$/u.test(content))return null;
      return content&&content.length<=240?content:null;
    }
    function ExplicitChatMemory({room,head,part,content,scopeKey,contacts,saved,onSaved}) {
      const [status,setStatus]=React.useState('idle'),[error,setError]=React.useState('');
      const writing=React.useRef(false),mounted=React.useRef(false);
      React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
      React.useEffect(()=>{if(saved){writing.current=false;setStatus('idle');setError('');}},[saved]);
      if(saved||status==='saved')return null;
      const recipients=head.recipients.map(p=>p.id),roster=head.memberIdsAtSend;
      if(!roster||roster.length!==room.memberIds.length||!room.memberIds.every(id=>roster.includes(id)))return null;
      const solo=recipients.length===1?recipients[0]:!recipients.length&&roster.length===1?roster[0]:null;
      if(solo&&(!room.memberIds.includes(solo)||!contacts.some(p=>p.id===solo&&!p.archived)))return null;
      if(!solo&&recipients.length&&!roster.every(id=>recipients.includes(id)))return null;
      const targets=solo?[{scope:'persona',personaId:solo}]:[];
      if(!solo||roster.length>1)targets.push({scope:'room'});
      const save=async(kind,target)=>{
        if(writing.current)return;
        writing.current=true;setStatus('saving');setError('');
        try{
          const entry=await saveChatMemory({...chatMemoryPosition(room,head,part,scopeKey),...target,kind,content});
          if(mounted.current){setStatus('saved');onSaved('已记住 · '+chatMemoryScope(entry,contacts)+' · '+chatMemoryKinds[entry.kind]);}
        }catch(error){if(mounted.current){writing.current=false;setStatus('idle');setError(chatMemorySaveError(error));}}
      };
      return h('div',{className:'dsh-persona-chat-turn-state dsh-persona-chat-remember-request',role:'group','aria-label':'保存这条长期记忆'},
        h('details',null,h('summary',null,'将记住的内容'),h('blockquote',null,content)),
        ...targets.map(target=>h('div',{key:target.scope,className:'dsh-persona-chat-bookmark-actions'},h('span',null,chatMemoryScope(target,contacts)),
          targets.length>1&&target.scope==='persona'?h('small',null,'仅独处时读取'):null,
          ...Object.entries(dailyMemoryKinds).map(([kind,name])=>h('button',{key:kind,type:'button',disabled:status==='saving',onClick:()=>void save(kind,target),
            'aria-label':targets.length>1&&target.scope==='room'?'记为本房间'+name:undefined},'记为'+name)))),
        status==='saving'?h('span',{role:'status'},'正在保存…'):null,error?h('span',{role:'alert'},error):null);
    }
    function RememberChatPart({room, contacts, head, part, scopeKey, onClose, dismissButton}) {
      const [content,setContent]=React.useState(part.text.slice(0,240)), [kind,setKind]=React.useState('agreement');
      const available=room.memberIds.filter(id=>contacts.some(p=>p.id===id&&!p.archived));
      const initialId=head.recipients.find(p=>available.includes(p.id))?.id??available[0];
      const initialTarget=initialId?'persona:'+initialId:'';
      const [target,setTarget]=React.useState(initialTarget);
      const removed=target.startsWith('persona:')&&!available.includes(target.slice('persona:'.length));
      const daily=Object.hasOwn(dailyMemoryKinds,kind);
      const [busy,setBusy]=React.useState(false), [error,setError]=React.useState('');
      const [selection,setSelection]=React.useState(null),[excerpt,setExcerpt]=React.useState(null);
      const [meta,setMeta]=React.useState(()=>({tags:suggestedMemoryTags(part.text)}));
      const [includeReply,setIncludeReply]=React.useState(false);
      const [capacityData,setCapacityData]=React.useState(null);
      async function organize(action){
        setBusy(true);try{const result=await fetch(ROUTE+'/memory',action?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(action)}:undefined);
          if(!result.ok)throw Error();setCapacityData(await result.json());if(action)notifyChatMemoryChanged();}catch{setError('整理未完成，请重新读取当前记录。');}finally{setBusy(false);}}
      const save=async event=>{
        event.preventDefault(); if (busy || removed || !content.trim()) return;
        const form = event.currentTarget;
        setBusy(true); setError('');
        try {
          const scope=target===''?'room':target==='shared'?'shared':'persona';
          const entry=await saveChatMemory({...chatMemoryPosition(room,head,part,scopeKey),kind,scope,
            personaId:scope==='persona'?target.slice('persona:'.length):undefined,content,includeReply,...memoryMetadata(meta),...excerpt});
          if (form.isConnected) {
            onClose((excerpt ? '片段已留档' : '已记住') + ' · ' + chatMemoryScope(entry,contacts));
          }
        } catch (e) {setBusy(false);setError(chatMemorySaveError(e));}
      };
      const returnToForm=()=>{setCapacityData(null);setError('');};
      if(capacityData)return h('section',{role:'dialog','aria-label':'整理记忆',className:'dsh-persona-chat-info'},h('h3',null,'记忆占用 '+capacityData.capacity.used+' / '+capacityData.capacity.limit),
        h(CapacityTools,{data:capacityData,write:organize,busy}),h('button',{type:'button',ref:dismissButton,autoFocus:true,disabled:busy,onClick:returnToForm},'返回记住这句'),!error.startsWith('记忆已满')?h('p',{role:'status'},error):null);
      return h('form',{onSubmit:save,role:'dialog','aria-label':'记住这句',className:'dsh-persona-chat-info',style:{display:'grid',gap:6,minWidth:0}},h('strong',null,'记住这句'),
        h('label',null,'原话',h('textarea',{readOnly:true,value:part.text,style:{width:'100%',boxSizing:'border-box'},onSelect:e=>{
          const {selectionStart:start,selectionEnd:end}=e.currentTarget;setSelection(start<end && (start>0||end<part.text.length)?{start,end}:null);}})),
        excerpt?h('div',null,h('blockquote',null,part.text.slice(excerpt.start,excerpt.end)),h('span',null,'所选片段仅留档核对，不会自动带入聊天。要在聊天中使用，请选择整段原话。'),
          h('button',{type:'button',onClick:()=>setExcerpt(null)},'使用整段原话')):selection&&!daily?h('button',{type:'button',onClick:()=>setExcerpt(selection)},'以所选片段为依据'):null,
        h('label',null,'类型 ',h('select',{autoFocus:true,value:kind,onChange:e=>{const next=e.target.value;setKind(next);
          if(Object.hasOwn(dailyMemoryKinds,next))setExcerpt(null);else if(target==='shared')setTarget(initialTarget);}},...Object.entries(chatMemoryKinds).map(([id,label])=>h('option',{key:id,value:id},label)))),
        h('label',null,'范围 ',h('select',{value:target,onChange:e=>setTarget(e.target.value)},removed?h('option',{value:target,disabled:true},'原成员已移除，请重新选择'):null,...available.map(id=>h('option',{key:id,value:'persona:'+id},chatMemoryScope({scope:'persona',personaId:id},contacts))),h('option',{value:''},'本房间所有成员'),daily?h('option',{value:'shared'},'跨房间 · 所有人格共享'):null)),
        daily&&target.startsWith('persona:')&&room.memberIds.length>1?h('small',null,'仅在与这个人格单独聊天时读取，可在设置 → 记忆中查看或更正。'):null,
        h('label',null,'内容',h('textarea',{style:{width:'100%',boxSizing:'border-box'},maxLength:240,value:content,onChange:e=>setContent(e.target.value)})),
        h('details',null,h('summary',null,'标签与日期'),h(MemoryMetadataFields,{value:meta,change:patch=>setMeta({...meta,...patch})})),
        room.turns.some(t=>t.messageId===head.messageId && t.phase!=='anchor' && t.status==='ready' && t.assistant?.length)?h('label',null,h('input',{type:'checkbox',checked:includeReply,onChange:e=>setIncludeReply(e.target.checked)}),'附上紧邻回复供设置页核对'):null,
        error?h('span',{role:'alert'},error):null,error.startsWith('记忆已满')?h('button',{type:'button',disabled:busy,onClick:()=>organize()},'去整理'):null,
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',disabled:busy||removed||!content.trim()},'记住'),h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:()=>onClose(false)},'取消')));
    }
    function ChatPartBookmarks({room,head,part,scopeKey,contacts,onClose,onAdd,dismissButton}) {
      const [entries,setEntries]=React.useState(null),[edit,setEdit]=React.useState(null);
      const [error,setError]=React.useState(null),[busy,setBusy]=React.useState(false),[reload,setReload]=React.useState(0);
      const request=React.useRef(null),returnFocus=React.useRef(null);
      useLayoutEffect(()=>{
        if(edit||!returnFocus.current)return;
        const {row,action}=returnFocus.current;returnFocus.current=null;
        (row.querySelector('[data-memory-action="'+action+'"]:enabled')??dismissButton.current)?.focus({preventScroll:true});
      },[edit]);
      const readOrWrite=async(action,fields={})=>{
        if(request.current)return;
        const pending={read:action==='bookmarks'?new AbortController():null};request.current=pending;setBusy(true);setError(null);
        try{
          const response=await fetch(ROUTE+'/chat/memory',{method:'POST',signal:pending.read?.signal,headers:{'content-type':'application/json'},
            body:JSON.stringify({...chatMemoryPosition(room,head,part,scopeKey),action,...fields})});
          const value=await response.json();
          if(!response.ok||!Array.isArray(value.entries))throw Error(value.error);
          if(!pending.read)notifyChatMemoryChanged();
          if(request.current!==pending)return;
          if(action==='bookmarks')setEntries(value.entries);
          else onClose((action==='revise'?'已更正':'已忘掉')+' · '+chatMemoryScope(edit.entry,contacts));
        }catch(e){if(request.current===pending)setError(e.message||'request-failed');}
        finally{if(request.current===pending){request.current=null;setBusy(false);}}
      };
      React.useEffect(()=>{
        void readOrWrite('bookmarks');return()=>{request.current?.read?.abort();request.current=null;};
      },[reload]);
      const submit=e=>{
        e.preventDefault();const fields=e.currentTarget.elements,content=fields.content?.value.trim();
        if(edit.action==='revise'&&(!content||content===edit.entry.content)){setError('invalid-memory-replacement');return;}
        void readOrWrite(edit.action,{id:edit.entry.id,version:edit.entry.version,
          content,statement:content??'用户在原消息上撤销了这条记忆'});
      };
      const stale=error==='memory-conflict'||error==='chat-memory-source';
      return h('section',{role:'dialog','aria-label':'这句的记忆',className:'dsh-persona-chat-info dsh-persona-chat-bookmarks'},
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('strong',null,'这句的记忆'),h('button',{type:'button',ref:edit?null:dismissButton,autoFocus:true,disabled:busy&&!!edit,onClick:()=>onClose()},'关闭')),
        entries===null&&!error?h('span',{role:'status'},'正在读取…'):null,
        entries?.length===0?h('p',null,'这句原话目前没有在用的记忆。'):null,
        ...(entries??[]).map(entry=>h('section',{key:entry.id},h('small',null,chatMemoryScope(entry,contacts)+' · '+(chatMemoryKinds[entry.kind]??entry.kind)+(entry.complete?'':' · 片段仅留档核对')),
          h('p',null,entry.content),(entry.quote||entry.complete)?h('details',null,h('summary',null,'查看原话依据'),h('blockquote',null,entry.quote??part.text)):null,
          edit?.entry.id===entry.id?h('form',{key:edit.action,onSubmit:submit},edit.action==='revise'?
            h('label',null,'更正内容',h('textarea',{name:'content',autoFocus:true,required:true,maxLength:240,defaultValue:entry.content})):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
            h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.action==='retract',disabled:busy||stale},edit.action==='revise'?'确认更正':'确认忘掉'),
              h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:e=>{returnFocus.current={row:e.currentTarget.closest('section'),action:edit.action};setEdit(null);if(!stale)setError(null);}},'取消'))):
            h('div',{className:'dsh-persona-chat-bookmark-actions'},...['revise','retract'].map(action=>h('button',{key:action,type:'button','data-memory-action':action,disabled:busy||!!error,onClick:()=>setEdit({action,entry})},action==='revise'?'更正':'忘掉'))))),
        error?h('div',{role:'alert'},({'memory-conflict':'这条记忆已在别处更新，请重新读取后核对。','chat-memory-source':'这句原话已离开当前参考范围。','invalid-memory-replacement':'请输入更正后的内容。'})[error]??'暂时无法读取或保存这条记忆，请重试。',' ',
          (stale||!entries)?h('button',{type:'button',disabled:busy,onClick:()=>{setEntries(null);setEdit(null);setReload(n=>n+1);}},'重新读取'):null):null,
        entries!==null&&!error&&!edit?h('button',{type:'button',disabled:busy,onClick:onAdd},'另存一条'):null);
    }
    async function chatMemorySpace(room,personaId,change,signal) {
      const res=await fetch(ROUTE+'/chat/memory',{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify({
        action:change?'space-change':'space',room:room.id,personaId,generation:room.generation??0,configRevision:room.configRevision,...change})});
      const value=await res.json();if(!res.ok)throw Error(value.error);
      if(change)notifyChatMemoryChanged();return value;
    }
    function ReplyMemory({room,turn,revision,onClose,dismissButton}) {
      const [record,setRecord]=React.useState(null),[error,setError]=React.useState('');
      const [edit,setEdit]=React.useState(null),[busy,setBusy]=React.useState(false);
      const summary=React.useRef(null),restoreFocus=React.useRef(false),alive=React.useRef(false);
      React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
      useLayoutEffect(()=>{
        if(busy||!restoreFocus.current)return;
        restoreFocus.current=false;
        if(document.activeElement===document.body)summary.current?.focus({preventScroll:true});
      },[busy]);
      React.useEffect(()=>{
        const abort=new AbortController();setRecord(null);setEdit(null);setError('');
        (async()=>{const res=await fetch(ROUTE+'/chat-references?room='+encodeURIComponent(room.id),{signal:abort.signal});
          if (!res.ok) throw Error();const data=await res.json();if(abort.signal.aborted)return;
          setRecord(data.records.find(r=>r.inScope && r.attemptId===turn.attemptId && r.messageId===turn.messageId)??{memory:[]});
        })().catch(()=>{if(!abort.signal.aborted)setError('暂时读不到参考记录。');});return ()=>abort.abort();
      },[room.id,turn.attemptId,revision]);
      const submit=async e=>{e.preventDefault();if(busy)return;const form=e.currentTarget,fields=form.elements;
        const content=fields.content?.value.trim(),statement=fields.statement?.value.trim();
        if(edit.op==='revise'&&(!content||content===edit.ref.content||!statement)){setError('请输入更正后的内容和说明。');return;}
        setBusy(true);setError('');
        try {await chatMemorySpace(room,turn.recipientId,{operation:edit.op,id:edit.ref.id,version:edit.ref.version,attemptId:turn.attemptId,messageId:turn.messageId,
          statement:statement??'用户在回复中选择忘掉这条记忆',content});
          if(!alive.current)return;
          restoreFocus.current=form.contains(document.activeElement)||document.activeElement===document.body;
          setEdit(null);
        }catch{if(alive.current)setError('未能保存，请重新核对当前版本。');}finally{if(alive.current)setBusy(false);}};
      const refs=record?.memory.filter(r=>r.personal)??[];
      return h('section',{className:'dsh-persona-chat-info dsh-persona-chat-bookmarks',role:'region','aria-label':'这次回复的记忆背景'},
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('strong',null,'这次回复的记忆背景'),h('button',{type:'button',ref:node=>{summary.current=node;if(!edit)dismissButton.current=node;},disabled:busy,autoFocus:true,onClick:onClose},'收起背景')),
        !record&&!error?h('small',{role:'status'},'正在读取…'):null,
        record&&!refs.length?h('p',null,'这次回复没有可查看的记忆背景。'):null,
        h('div',null,...refs.map(ref=>h('div',{key:ref.id},ref.available?h(React.Fragment,null,
          h('p',null,ref.content+' · '+(ref.scope==='persona'?'仅 '+record.personaName:ref.scope==='shared'?'所有人格共享':'本房间')+(ref.recordedAt?' · '+new Date(ref.recordedAt).toLocaleDateString():'')),
          ...ref.evidence.map((q,i)=>h('blockquote',{key:i},q)),h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'button',disabled:busy,onClick:e=>setEdit({op:'revise',ref,button:e.currentTarget})},'更正'),h('button',{type:'button',disabled:busy,onClick:e=>setEdit({op:'retract',ref,button:e.currentTarget})},'忘掉'))):ref.status??'原版本已不可用')),
          edit?h('form',{key:edit.ref.id+edit.op,onSubmit:submit},edit.op==='revise'?h(React.Fragment,null,h('label',null,'更正内容',h('textarea',{autoFocus:true,required:true,name:'content',maxLength:240,defaultValue:edit.ref.content})),h('label',null,'更正说明',h('input',{name:'statement',required:true,maxLength:1000}))):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
            h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.op==='retract',disabled:busy},edit.op==='revise'?'确认更正':'确认忘掉'),h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:()=>{setEdit(null);setError('');edit.button.focus({preventScroll:true});}},'取消'))):null,
          error?h('span',{role:'status'},error):null));
    }
    function ChatImages({images,roomId,generation=0}){
      const [failed,setFailed]=React.useState({});
      if(!Array.isArray(images)||!images.length||!roomId)return null;
      return h('div',{className:'dsh-persona-chat-images','aria-label':'用户附图'},...images.map((image,index)=>{
        const src=ROUTE+'/chat-image?room='+encodeURIComponent(roomId)+'&generation='+generation+'&id='+encodeURIComponent(image.attachmentId);
        return failed[image.attachmentId]?h('span',{key:image.attachmentId+':'+index,role:'status'},'图片暂时无法读取'):
          h('a',{key:image.attachmentId+':'+index,href:src,target:'_blank',rel:'noopener noreferrer','aria-label':'查看图片 '+(index+1)},
            h('img',{src,alt:image.name||'用户图片 '+(index+1),loading:'lazy',onError:()=>setFailed(old=>({...old,[image.attachmentId]:true}))}));
      }));
    }
    function chatInputHistory(groups,queuedInputs,scopeKey){
      const matches=head=>(head.scopeKey??head.contextKey??null)===scopeKey;
      return [...groups.filter(group=>matches(group.head)).flatMap(group=>group.parts),
        ...queuedInputs.filter(batch=>matches(batch)&&['pending','sending'].includes(batch.status)).flatMap(batch=>batch.parts)]
        .filter(part=>part.text?.trim()&&!part.images?.length).reverse();
    }
    function chatUserParts(turn){
      const parts=turn?.userParts;
      if(Array.isArray(parts)&&!parts.length)return[];
      return Array.isArray(parts)&&parts.length&&parts.every(part=>part&&chatUiId(part.id)&&typeof part.text==='string'&&part.text.length<=4000&&Number.isFinite(part.at))
        ?parts:[{id:turn?.messageId,text:turn?.user??'',at:turn?.at}];
    }
    const chatSupportRequestPrefixes={research:'请先调查公开资料，附上来源，再回答下面的问题：\n',reason:'请使用深入推演，分析下面的问题与关键条件：\n'};
    const chatSupportCards = {
      research:{name:'调查资料',setting:'chatResearchEnabled',description:'联网查公开网页，带回来源。',request:'调查请求'},
      reason:{name:'深入推演',setting:'chatDeepReasoningEnabled',description:'用思考模式分析条件与取舍，不联网。',request:'推演请求'},
      summarize:{name:'整理工作参考',setting:'chatSummarizeEnabled',description:'梳理已接入会话的目标、报告和上轮结果。'},
    };
    function ChatSupportMenu({id,capabilities,disabled,busy,notice,onToggle,onInsert,onClose}){
      const known=typeof capabilities?.research==='boolean'&&typeof capabilities?.reason==='boolean';
      return h('section',{id,className:'dsh-persona-chat-support-menu','aria-label':'聊天室子代理能力','aria-busy':busy,style:{padding:'8px 10px',marginBottom:7,border:'1px solid var(--chat-border)',borderRadius:8,background:'var(--chat-soft)',fontSize:12,maxHeight:'min(240px,30vh)',overflowY:'auto',overflowWrap:'anywhere'}},
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}},h('strong',null,'子代理辅助'),h('button',{type:'button','aria-label':'收起子代理入口',onClick:onClose},'收起')),
        h('p',{style:{margin:'4px 0 7px',fontSize:11,color:'var(--chat-muted)'}},'发送消息后，成员可按需调查、推演或整理会话参考。'),
        h('div',{style:{display:'flex',flexWrap:'wrap',gap:8}},...Object.entries(chatSupportCards).filter(([id])=>id!=='summarize'||typeof capabilities?.summarize==='boolean').map(([template,card])=>{
          const {name,description,request}=card,enabled=capabilities?.[template]===true,available=template!=='research'||capabilities?.searchService===true;
          return h('div',{key:template,style:{flex:'1 1 180px',minWidth:0,padding:7,border:'1px solid var(--chat-border)',borderRadius:6}},
            h('strong',null,name),h('p',{style:{margin:'3px 0',fontSize:11}},description),
            h('label',{style:{display:'flex',alignItems:'center',gap:5,fontSize:11,margin:'5px 0'}},h('input',{type:'checkbox',checked:enabled,disabled:disabled||busy||!known||!available&&!enabled,'aria-label':'允许按需'+name,onChange:e=>void onToggle(template,e.target.checked)}),'允许按需调用'),
            !available?h('p',{style:{margin:'3px 0',fontSize:11}},'当前宿主没有搜索服务，暂不能调查资料。'):null,
            request?h('button',{type:'button',disabled:disabled||busy||!known||!available,onClick:()=>void onInsert(template)},(enabled?'填入':'启用并填入')+request):null);
        })),
        h('p',{style:{margin:'6px 0 0',fontSize:11,color:'var(--chat-muted)'}},'开关对所有聊天室生效，开启后也可由判断线程按需使用。更多模型配置见插件设置 → 聊天室。'),
        !known?h('p',{role:'status',style:{margin:'5px 0 0'}},'辅助能力状态暂未就绪，请稍后重试。'):null,
        busy?h('p',{role:'status',style:{margin:'5px 0 0'}},'正在保存辅助设置…'):null,
        notice?h('p',{role:'status',style:{margin:'5px 0 0'}},notice):null);
    }
    function ChatSupportStatus({tasks=[],onStop,minimized=false}){
      const task=tasks.find(t=>t.status==='running')??tasks.at(-1),[,tick]=React.useState(0);
      const received=React.useRef({id:null,elapsed:0,at:0});
      if(task&&(received.current.id!==task.id||received.current.elapsed!==task.elapsedMs))received.current={id:task.id,elapsed:task.elapsedMs??0,at:Date.now()};
      React.useEffect(()=>{if(!task||task.status!=='running'||minimized)return;const timer=setInterval(()=>tick(v=>v+1),1000);return()=>clearInterval(timer);},[task?.id,task?.status,minimized]);
      if(!task)return null;
      const name=chatSupportCards[task.template]?.name??'辅助任务',running=task.status==='running';
      const stages={preparing:'准备任务',thinking:'整理检索方向',searching:'正在搜索',reading:'正在阅读网页',reasoning:'正在深入推演',summarizing:'正在整理会话原文'};
      const terminal={completed:'已完成',partial:'部分完成',failed:'未完成',cancelled:'已停止',interrupted:'上次任务已中断'};
      const errors={timeout:'已到时间上限',budget:'已到调用上限',format:'结果格式未通过检查',capacity:'其他辅助任务正在运行',unavailable:'模型、搜索或网络暂不可用',
        stale:'原话或参考已变化',cancelled:'已停止',interrupted:'没有自动重跑', 'save-failed':'任务记录暂未保存',
        'reference-unavailable':'本次暂未取得可整理的工作会话原文。','thinking-unavailable':'当前模型无法启用已声明的思考模式，请在设置中选择支持思考的推演模型。'};
      const elapsed=Math.max(0,(received.current.elapsed??0)+(running?Date.now()-received.current.at:0));
      return h('section',{className:'dsh-persona-support', 'aria-label':'聊天室辅助任务',style:{flex:'none',margin:'4px 12px',padding:'7px 9px',border:'1px solid var(--chat-border,#dce3eb)',borderRadius:8,fontSize:11,color:'var(--chat-muted)',overflowWrap:'anywhere'}},
        h('div',{style:{display:'flex',alignItems:'center',gap:'4px 8px',flexWrap:'wrap'}},
          h('span',{role:'status','aria-live':'polite'},(task.actorName?task.actorName+' · ':'')+name+' · '+(running?stages[task.stage]??'进行中':terminal[task.status]??'未完成')),
          h('span',{'aria-hidden':true},Math.floor(elapsed/1000)+' 秒'),
          running?h('button',{type:'button',onClick:()=>onStop(task.id),'aria-label':'停止'+name,style:{marginInlineStart:'auto',font:'inherit',padding:'2px 7px',cursor:'pointer'}},'停止'):null),
        task.error?h('p',{style:{margin:'3px 0 0'}},errors[task.error]??'本次任务未完整完成；不会当作已经查明。'):null,
        h('details',null,h('summary',{style:{cursor:'pointer',marginTop:3}},'任务详情'),
          h('p',{style:{margin:'4px 0'}},task.goal),
          h('p',{style:{margin:'4px 0'}},task.countsIncomplete?'上次任务中断，计数可能未完整保存；不会自动重跑。':'模型步骤 '+(task.counts?.calls??0)+' / '+(task.limits?.calls??4)
            +(task.template==='research'?' · 搜索 '+(task.counts?.searches??0)+' / '+(task.limits?.searches??3)+' · 阅读 '+(task.counts?.reads??0)+' / '+(task.limits?.reads??4):' · 未联网')),
          task.model?h('p',{style:{margin:'4px 0'}},'模型：'+task.model.model+(task.model.provider?' · '+task.model.provider:'')+(task.model.thinking?' · 思考：'+task.model.thinking:'')):null,
          ...(task.sources??[]).filter(s=>typeof s.url==='string'&&/^https:\/\//u.test(s.url)).map((source,i)=>h('p',{key:i,style:{margin:'4px 0'}},h('a',{href:source.url,target:'_blank',rel:'noopener noreferrer'},source.title||source.url)))));
    }

    function SlowChatStatus({data,minimized}){
      const [clock,setClock]=React.useState(Date.now()),[visible,setVisible]=React.useState(document.visibilityState!=='hidden');
      const anchor=React.useRef({id:null,elapsed:0,at:Date.now()});
      const reported=Math.max(0,Number(data?.roundElapsedMs)||0);
      if(anchor.current.id!==data?.roundId||reported!==anchor.current.reported)anchor.current={id:data?.roundId,reported,elapsed:reported,at:Date.now()};
      React.useEffect(()=>{const update=()=>setVisible(document.visibilityState!=='hidden');document.addEventListener('visibilitychange',update);return()=>document.removeEventListener('visibilitychange',update);},[]);
      React.useEffect(()=>{if(!data?.running||!data.roundId||minimized||!visible)return;setClock(Date.now());const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[data?.running,data?.roundId,minimized,visible]);
      if(!data?.running||!data.roundId||minimized||!visible)return null;
      const elapsed=Math.max(reported,anchor.current.elapsed+clock-anchor.current.at);if(elapsed<8000)return null;
      const active=data.room?.turns.find(turn=>turn.status==='pending'&&data.activeAttemptIds?.includes(turn.attemptId));
      const stage=data.roundPhase==='preparing'?'还在准备这次回应…':data.roundPhase==='listening'?'还在等这一轮的后续回应…':active?'还在等'+active.speakerName+'的回复…':'还在接收本轮回应…';
      const timing='本轮已用时 '+Math.floor(elapsed/1000)+' 秒',model=typeof data.roundModel?.model==='string'?data.roundModel.model:null;
      return h('details',{className:'dsh-persona-chat-wait','aria-label':'本轮等待情况',title:timing+(model?' · 模型 '+model:'')},
        h('summary',null,stage),h('span',null,timing,model?' · 当前调用模型：'+model+(data.roundModel.provider?'（'+data.roundModel.provider+'）':''):' · 尚未取得模型信息'));
    }
    function ChatExpandIcon({ expanded }) {
      return h('svg', { width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,
        strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,focusable:false },
        h('path', { d:expanded ? 'M20 4l-6 6M14 4v6h6M4 20l6-6M4 14h6v6' : 'M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6' }));
    }
    function ChatTurnReply({turn,instance,roomId,running,started,onFinish,onSilent,held,memoryRoom,memoryRevision,openScope,setOpenScope,replyDismiss,...props}) {
      const live=useChatLive(turn.recipientId,turn,instance,onFinish,roomId);
      const silent=live.frame?.attemptId===turn.attemptId&&live.frame.status==='silent';
      const opener=React.useRef(null);
      const scope=memoryRoom&&JSON.stringify([turn.attemptId,instance,memoryRoom.generation,memoryRoom.referenceRevision,memoryRoom.configRevision,memoryRoom.memberIds]);
      const open=!!scope&&scope===openScope;
      const close=()=>{setOpenScope(null);opener.current?.focus({preventScroll:true});};
      useLayoutEffect(()=>{if(silent)onSilent?.(turn);},[silent,turn.attemptId]);
      return held||silent?null:h(React.Fragment,null,h(ChatReplyBubbles,{...props,turn,showTyping:!roomId,running:running&&(live.frame?live.frame.status==='streaming':started),frame:live.frame,
        memoryOpen:open,onMemory:scope?e=>{opener.current=e.currentTarget;setOpenScope(open?null:scope);}:undefined}),
        open?h(ReplyMemory,{room:memoryRoom,turn,revision:memoryRevision,onClose:close,dismissButton:replyDismiss}):null);
    }
    function chatMemberStatus(data,id){
      const state=data?.running&&data.memberActivity?.find(item=>item.id===id)?.state;
      if(!['listening','typing'].includes(state))return null;
      const text=state==='typing'?'输入中':'在听',elapsed=(Number.isFinite(data.roundElapsedMs)?' · 本轮 '+Math.floor(Math.max(0,data.roundElapsedMs)/1000)+' 秒':'')
        +(Number.isFinite(data.roundFirstTextMs)?' · 首字 '+(data.roundFirstTextMs/1000).toFixed(1)+' s':'');
      const model=typeof data.roundModel?.model==='string'?' · 模型 '+data.roundModel.model:'';
      return {state,text,detail:text+elapsed+model};
    }
    function ChatMemberActivity({status,name}){
      return status?h('span',{className:'dsh-persona-chat-member-activity','data-state':status.state,role:'status','aria-live':'polite','aria-label':name+'：'+status.text,title:status.detail},
        ...Array.from({length:status.state==='typing'?3:1},(_,index)=>h('i',{key:index,'aria-hidden':true}))):null;
    }
    function RoomAvatar({ memberIds = [], contacts = [] }) {
      const count=memberIds.length,visible=memberIds.slice(0,count>4?3:4);
      const layout=count===1?[[50,50,82,0]]:count===2?[[32,32,64,-2],[68,68,64,2]]
        :count===3?[[27,27,55,-2],[73,27,55,2],[50,73,55,0]]:[[25,25,46,0],[75,25,46,0],[25,75,46,0],[75,75,46,0]];
      const position=index=>{const [left,top,size,angle]=layout[index];return{left:left+'%',top:top+'%',width:size+'%',height:size+'%',
        '--tile-angle':angle+'deg',zIndex:index+1};};
      const names=memberIds.map(id=>contacts.find(p=>p.id===id)?.name??'已移除的人格');
      return h('span',{className:'dsh-persona-room-avatar','data-count':String(count),'data-visible-count':String(visible.length),role:'img',
        'aria-label':count?'聊天室成员：'+names.join('、')+'，共 '+count+' 位':'暂无成员的聊天室'},
        ...visible.map((id,index)=>{const person=contacts.find(p=>p.id===id);return h('span',{key:id,'aria-hidden':true,
          className:'dsh-persona-room-avatar-tile',style:position(index)},h(PersonaAvatar,{id,name:person?.name??'角色',src:person?.avatar,
            style:{display:'grid',placeItems:'center',width:'100%',height:'100%',borderRadius:'inherit',background:'var(--chat-soft)',
              color:'var(--chat-text)',fontSize:'var(--room-avatar-letter)'}}));}),
        count>4?h('span',{className:'dsh-persona-room-avatar-tile dsh-persona-room-avatar-more','aria-hidden':true,style:position(3)},'+'+(count-3)):null);
    }
    function RoomRecipient({ contacts, memberIds, value, disabled, onChange,activityData }) {
      const root=React.useRef(null);
      if(memberIds.length<2)return null;
      const targets=value.filter(id=>memberIds.includes(id)&&contacts.some(p=>p.id===id&&!p.archived));
      return h('div',{className:'dsh-persona-chat-recipient',ref:root,role:'group','aria-label':'回复对象','aria-description':targets.length?'已选 '+targets.length+' 位，第一位优先回应，其余按顺序关注':'发给房间，未指定回复对象','data-density':memberIds.length>6?'large':memberIds.length>4?'medium':'small',title:'不点名时发给房间；第一位点名对象优先，其余依次关注',onKeyDown:e=>{
        if(disabled||!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
        e.preventDefault();const options=[...root.current.querySelectorAll('[role=checkbox]:not(:disabled)')];
        if(!options.length)return;const index=options.indexOf(document.activeElement);
        const next=e.key==='Home'?0:e.key==='End'?options.length-1:(index+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)+options.length)%options.length;
        options[next].focus({preventScroll:true});
      }},
        !targets.length?h('small',{className:'dsh-persona-chat-recipient-broadcast'},
          h('span',{className:'dsh-persona-chat-recipient-broadcast-full'},'发给房间'),h('span',{className:'dsh-persona-chat-recipient-broadcast-short'},'房间')):null,
        ...memberIds.map(id=>{const person=contacts.find(p=>p.id===id),selected=targets.includes(id);
        const order=selected&&targets.length>1?targets.indexOf(id)+1:undefined,status=chatMemberStatus(activityData,id);
        const hint=person?.archived?'这位角色已移除':selected?targets.indexOf(id)===0?'优先回应，点击取消 @'+person.name:'第 '+order+' 位关注对象，点击取消 @'+person.name:'同时 @'+(person?.name??'角色');
        return h('button',{
        key:id,type:'button',role:'checkbox',className:'dsh-persona-chat-recipient-option','aria-label':person?.name??'已移除的人格',
        'aria-checked':selected,'aria-description':hint+(status?' · '+status.text:''),disabled:disabled||!person||person.archived,
        title:(person?.name??'已移除的人格')+' · '+hint+(status?' · '+status.detail:''),onClick:()=>{const next=selected?targets.filter(p=>p!==id):[...targets,id];void onChange(next);}},
        h('span',{className:'dsh-persona-chat-recipient-portrait','data-order':order},h(PersonaAvatar,{id,name:person?.name??'已移除的人格',src:person?.avatar,className:'dsh-persona-chat-avatar'}),h(ChatMemberActivity,{status,name:person?.name??'角色'})),
        h('span',{className:'dsh-persona-chat-recipient-name'},((id==='大肥鱼（默认）'&&person?.name==='大肥鱼（默认）')?'大肥鱼':(id==='鲸鲸（实验性）'&&person?.name==='小肥鱼（实验性）')?'小肥鱼':person?.name??'已移除的人格')+(person?.archived?'（已移除）':'')));}));
    }
    function roomReferenceHint(context, foreground) {
      if (!context?.initialized) return { text: '连接中', title: '正在初始化参考来源', different: false };
      const sources = Array.isArray(context.sources) ? context.sources : [];
      const primary = sources.find(source => source.sessionId === context.primarySessionId) ?? sources[0];
      const name = typeof primary?.name === 'string' ? primary.name.trim() : '';
      const different = !!foreground && !!primary?.sessionId && foreground !== primary.sessionId;
      const names = sources.map(source => typeof source.name === 'string' ? source.name.trim() : '').filter(Boolean);
      return {
        text: name ? (different ? '固定 · ' : '来源 · ') + name + (sources.length > 1 ? ' +' + (sources.length - 1) : '') : '来源 · ' + sources.length,
        title: '固定参考 · ' + (names.length ? names.join('、') : sources.length + ' 个会话')
          + '。切换工作页不会更换来源。' + (different ? '主要参考与当前工作页不同。' : ''),
        different,
      };
    }

    function WorkDraftPanel({roomId,fromDiscussion,scopeKey,generation,referenceRevision,discussionRevision,primarySource,onClose,onMinimize}){
      const [saved,setSaved]=React.useState(()=>chatWorkDrafts.get(roomId)??{instruction:'',refs:[],draft:'',basis:null});
      const [data,setData]=React.useState(null),[loading,setLoading]=React.useState(false),[busy,setBusy]=React.useState(false),[placing,setPlacing]=React.useState(false);
      const [info,setInfo]=React.useState(''),[filter,setFilter]=React.useState(''),[confirmation,setConfirmation]=React.useState(null),[,redraw]=React.useState(0);
      const own=React.useRef({live:true,token:0,abort:null,requestId:null,busy:false,editing:0}),state=React.useRef(saved),output=React.useRef(null),heading=React.useRef(null);
      const confirmationRoot=React.useRef(null),draftAction=React.useRef(null),localAction=React.useRef(null),conclusionAction=React.useRef(null);
      const receiptRef=React.useRef(null);
      useLayoutEffect(()=>{
        if(confirmation)confirmationRoot.current?.querySelector('button')?.focus();
        else if(own.current.restoreAction){
          own.current.restoreAction.current?.focus({preventScroll:true});
          own.current.restoreAction=null;
        }
      },[confirmation]);
      const cancelConfirmation=()=>{
        own.current.restoreAction=confirmation?.intent.mode==='conclusion'?conclusionAction:confirmation?.intent.mode==='local'?localAction:draftAction;
        setConfirmation(null);
      };
      state.current=saved;
      const refKey=ref=>JSON.stringify(ref),topics=data?.discussion?.entries??[],choices=[...(data?.choices??[])];
      for(const q of topics.flatMap(t=>[t.source,t.evidence]))if(q&&!choices.some(item=>refKey(item.ref)===refKey(q.ref)))choices.push(q);
      const selected=saved.refs.map(ref=>choices.find(q=>refKey(q.ref)===refKey(ref)));
      const unavailable=selected.filter(q=>!q).length,available=selected.filter(Boolean);
      const keep=value=>{state.current=value;keepDraft(chatWorkDrafts,roomId,value);setSaved(value);};
      const stop=(update=true)=>{const current=own.current,id=current.requestId;current.token++;current.abort?.abort();current.abort=null;current.requestId=null;current.busy=false;
        if(id)void fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},keepalive:true,body:JSON.stringify({action:'cancel',roomId,requestId:id})}).catch(()=>{});
        if(update&&current.live){setBusy(false);setPlacing(false);setLoading(false);setConfirmation(null);}};
      const load=async()=>{
        if(own.current.busy)return;const current=own.current,token=++current.token;current.abort?.abort();const abort=new AbortController();current.abort=abort;
        let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        setLoading(true);setInfo('');setData(null);setConfirmation(null);
        try{const response=await fetch(ROUTE+'/chat-work-draft?room='+encodeURIComponent(roomId),{signal:abort.signal}),value=await response.json();
          if(!response.ok)throw Error(value.error);if(value.room?.id!==roomId||!Array.isArray(value.choices))throw Error('invalid');
          if(current.live&&current.token===token&&!abort.signal.aborted)setData(value);
        }catch{if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut))setInfo('暂时无法读取原话，草稿保留。请重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token)setLoading(false);}
      };
      React.useEffect(()=>{own.current.live=true;heading.current?.focus({preventScroll:true});void load();
        const refresh=()=>redraw(v=>v+1);workInputListeners.add(refresh);chatForegroundListeners.add(refresh);
        return()=>{own.current.live=false;stop(false);workInputListeners.delete(refresh);chatForegroundListeners.delete(refresh);};},[]);
      const context=React.useRef({scopeKey,generation,referenceRevision,discussionRevision});
      React.useEffect(()=>{const previous=context.current;context.current={scopeKey,generation,referenceRevision,discussionRevision};
        if(previous.scopeKey===scopeKey&&previous.generation===generation&&previous.referenceRevision===referenceRevision&&previous.discussionRevision===discussionRevision)return;
        stop();setData(null);setInfo('房间参考或讨论状态已变化，请刷新核对原话。已有草稿保留。');
      },[scopeKey,generation,referenceRevision,discussionRevision]);
      const edit=value=>{own.current.editing++;setConfirmation(null);keep({...state.current,...value,lastFill:undefined,...(value.refs||value.instruction!==undefined?{basis:null}:{})});};
      const sameBasis=(basis,expected)=>basis?.roomId===roomId&&basis.scopeKey===expected.scopeKey&&basis.epoch===expected.epoch
        &&(basis.referenceRevision??0)===(expected.referenceRevision??0)&&basis.discussionRevision===expected.discussionRevision&&JSON.stringify(basis.refs)===JSON.stringify(expected.refs);
      const emptyInput=emptyWorkInput;
      const target=chatForegroundSession,binding=workInputBindings.get(target);
      const captureTarget=()=>{
        const fixed=chatForegroundSession,adapter=workInputBindings.get(fixed),snapshot=adapter?.state;
        if(!fixed||!adapter){setInfo('工作输入框暂不可用。可先整理草稿并复制。');return null;}
        if(fixed!==target||adapter!==binding){setInfo('工作会话已切换，请核对填入目标后再试。');return null;}
        if(!emptyInput(snapshot)){setInfo('工作输入框已有文字、附件或正在发送。请先处理原输入，也可以只整理草稿。');return null;}
        let span;try{span=adapter.actions.captureInsertion();}catch{setInfo('工作输入框暂不可用，草稿保留，可以复制。');return null;}
        if(span?.start!==0||span.end!==0||span.draftRev!==snapshot.draftRev){setInfo('工作输入框已变化，请重新核对后再试。');return null;}
        const captured = {fixed,adapter,span,title:adapter.title||'未命名工作会话'};
        own.current.destination = {fixed,title:captured.title};
        return captured;
      };
      const targetUnchanged=captured=>captured&&chatForegroundSession===captured.fixed&&workInputBindings.get(captured.fixed)===captured.adapter
        &&emptyInput(captured.adapter.state)&&captured.adapter.state.draftRev===captured.span.draftRev;
      const insertDraft=async(value,captured,token,editing,abort,automatic)=>{
        const current=own.current;if(!targetUnchanged(captured))throw Error('target-changed');
        setPlacing(true);let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        try{const response=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:'validate',...value.basis,instruction:value.instruction})}),checked=await response.json();
          if(!response.ok||checked.valid!==true||!sameBasis(checked.basis,value.basis))throw Error('source-changed');
          if(!current.live||current.token!==token||abort.signal.aborted)return false;
          if(current.editing!==editing||!targetUnchanged(captured))throw Error('target-changed');
          if(captured.adapter.actions.insertText(value.draft,captured.span)!==true)throw Error('target-changed');
          try{captured.adapter.actions.persistDraft?.();}catch{/* The native draft already contains the text; never duplicate the insertion. */}
          // Only this in-memory draft remembers the insertion. No copy of the
          // input, no reference to its editor, and no assumption about sending.
          const lastFill={sessionId:captured.fixed,title:captured.title,at:Date.now()};
          if(!automatic)current.revealFill=lastFill;
          keep({...value,lastFill});
          setInfo('');
          if(automatic)onMinimize?.({preserveWorkFocus:true});
          return true;
        }catch(error){if(timedOut)throw Object.assign(Error('source-changed'),{timedOut:true});throw error;}
        finally{clearTimeout(timeout);}
      };
      const begin=async mode=>{
        if(own.current.busy||confirmation||!data||!saved.refs.length||unavailable)return;
        const captured=mode==='conclusion'?captureTarget():null;if(mode==='conclusion'&&!captured)return;
        const current=own.current,editing=current.editing,token=++current.token,abort=new AbortController(),previous=data;
        if(!captured)current.destination=null;
        const intent={mode,captured,editing,basis:{roomId,epoch:data.epoch,scopeKey:data.scopeKey,referenceRevision:data.referenceRevision??0,discussionRevision:data.discussionRevision,refs:saved.refs},instruction:saved.instruction};
        current.abort?.abort();current.abort=abort;current.busy=true;setLoading(true);setInfo('');setConfirmation(null);
        let checkedIntent=null,timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        try{const response=await fetch(ROUTE+'/chat-work-draft?room='+encodeURIComponent(roomId),{signal:abort.signal}),value=await response.json();
          if(!response.ok)throw Error(value.error);
          if(!current.live||current.token!==token||abort.signal.aborted)return;
          if(value.room?.id!==roomId||!Array.isArray(value.choices))throw Error('invalid');
          if(value.epoch!==intent.basis.epoch||value.scopeKey!==intent.basis.scopeKey||(value.referenceRevision??0)!==intent.basis.referenceRevision||value.discussionRevision!==intent.basis.discussionRevision){
            setData(value);setInfo('房间参考或讨论状态已变化，请刷新核对原话。已有草稿保留。');return;}
          if(current.editing!==editing){setData(value);setInfo('你已修改选择或草稿，请核对后重新整理。');return;}
          const missing=intent.basis.refs.filter(ref=>!value.choices.some(q=>refKey(q.ref)===refKey(ref)));
          if(missing.length){
            const validation=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
              body:JSON.stringify({action:'validate',...intent.basis,instruction:intent.instruction})}),valid=await validation.json();
            if(!current.live||current.token!==token||abort.signal.aborted)return;
            if(!validation.ok||valid.valid!==true||!sameBasis(valid.basis,intent.basis)){setData(value);setInfo('所选原话已变化，请刷新核对。已有草稿保留。');return;}
            for(const ref of missing){const quote=previous.choices.find(q=>refKey(q.ref)===refKey(ref));if(quote)value.choices.push(quote);}
          }
          if(!current.live||current.token!==token||abort.signal.aborted)return;
          if(current.editing!==editing){setInfo('你已修改选择或草稿，请核对后重新整理。');return;}
          setData(value);checkedIntent={...intent,defaultThinking:value.thinking===true};
        }catch{if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut))setInfo('暂时无法核对原话与思考设置，已有草稿保留。请重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token){current.busy=false;setLoading(false);}}
        if(!checkedIntent||!current.live||current.token!==token)return;
        if(checkedIntent.mode==='conclusion'&&!targetUnchanged(checkedIntent.captured)){setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        if(state.current.draft.trim()){setConfirmation({stage:'replace',intent:checkedIntent});return;}chooseThinking(checkedIntent);
      };
      const chooseThinking=intent=>{
        if(own.current.busy||intent.editing!==own.current.editing)return;
        if(intent.mode==='conclusion'&&!targetUnchanged(intent.captured)){setConfirmation(null);setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        if(intent.mode==='local'){void generate(intent,false);return;}
        if(intent.defaultThinking===true)void generate(intent,true);else setConfirmation({stage:'thinking',intent});
      };
      const generate=async(intent,thinking)=>{
        if(own.current.busy||!data||intent.editing!==own.current.editing)return;
        if(intent.mode==='conclusion'&&!targetUnchanged(intent.captured)){setConfirmation(null);setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        const current=own.current,token=++current.token,editing=current.editing,abort=new AbortController(),requestId=chatNonce();
        const local=intent.mode==='local';
        current.abort?.abort();current.abort=abort;current.requestId=local?null:requestId;current.busy=true;setBusy(true);setInfo('');setConfirmation(null);
        const basis=intent.basis;
        let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();
          if(!local)void fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'cancel',roomId,requestId})}).catch(()=>{});},thinking?70000:25000);
        try{const response=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:local?'local':'generate',requestId,...basis,instruction:intent.instruction,thinking})}),value=await response.json();
          if(!response.ok)throw Object.assign(Error(value.error),{status:response.status});
          if(current.live&&current.token===token&&!abort.signal.aborted){
            if(!sameBasis(value.basis,basis)||typeof value.draft!=='string'||!value.draft.trim()||value.draft.length>6000
              ||(local?value.local!==true:value.requestId!==requestId||value.thinking!==thinking
              ||!['enabled','unavailable','unknown','off'].includes(value.thinkingStatus)))throw Error('invalid');
            if(current.editing!==editing){setInfo('整理已结束，但你已修改草稿，保留你的编辑。');return;}
            const next={...state.current,draft:value.draft,basis:value.basis,thinking:value.thinking,thinkingStatus:value.thinkingStatus,lastFill:undefined};keep(next);
            clearTimeout(timeout);current.requestId=null;
            if(local){setInfo('已按原话整理，可直接编辑。没有调用模型。');output.current?.focus();return;}
            if(value.reviewRequired){setInfo('所选讨论包含搁置或否决项。请对照本人表态检查草稿后手动填入。');return;}
            if(thinking&&value.thinkingStatus==='unavailable'){setInfo('模型不支持本次思考，已保留草稿。请核对后手动填入。');return;}
            if(intent.mode==='conclusion'&&thinking&&value.thinkingStatus==='unknown'){
              setInfo('无法确认模型本次思考方式，结论已保留为草稿。请核对后手动填入。');return;}
            if(intent.mode==='conclusion')await insertDraft(next,intent.captured,token,editing,abort,true);
            else setInfo(value.thinkingStatus==='unknown'?'草稿已整理；思考方式由模型提供方决定。请核对后使用。':'草稿已整理，可修改后复制，或填入当前工作输入框。不会自动发送。');
          }
        }catch(error){if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut||error.timedOut))setInfo(error.message?.endsWith('too-large')?'所选内容过长，请缩小选择或分批整理。已有草稿保留。':error.status===409
          ?'所选原话或讨论状态已变化，请刷新核对。已有草稿保留。':error.message==='target-changed'
            ?'工作会话或输入框已变化，没有填入。结论草稿已保留，可核对后手动填入或复制。':error.message==='source-changed'
              ?'原话依据已变化或暂不可核对，没有填入。结论草稿已保留。':'这次未能整理完成，要求、选择和已有草稿都保留，可以重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token){current.busy=false;current.requestId=null;setBusy(false);setPlacing(false);}}
      };
      const copy=async()=>{const text=state.current.draft;if(!text.trim())return;
        try{if(typeof navigator.clipboard?.writeText!=='function')throw Error('unavailable');await navigator.clipboard.writeText(text);
          if(own.current.live)setInfo('已复制工作指令草稿；尚未发送到工作会话。');
        }catch{if(own.current.live){output.current?.focus();output.current?.select();setInfo('复制未完成，已选中文本，请按 Ctrl+C 或长按复制。');}};
      };
      const destination = confirmation?.intent?.captured ?? (own.current.busy ? own.current.destination : null);
      const targetTitle = destination ? destination.title
        : target ? binding?.title || '当前工作会话（名称暂不可用）' : '暂无前台工作会话';
      const shownTarget = destination?.fixed ?? target;
      const otherTarget = shownTarget && primarySource && primarySource.sessionId !== shownTarget;
      const targetLabel = h('span', null, '填入目标：', h('bdi', null, targetTitle),
        otherTarget ? h('strong', { 'data-other-target': '' }, '与主要参考「', h('bdi', null, primarySource.name), '」不同。') : null);
      const place=async()=>{
        const value=state.current,current=own.current;if(current.busy||confirmation||!value.draft.trim()||!value.basis)return;
        const captured=captureTarget();if(!captured)return;
        const token=++current.token,abort=new AbortController(),editing=current.editing;current.abort?.abort();current.abort=abort;current.busy=true;setPlacing(true);setInfo('');
        try{await insertDraft(value,captured,token,editing,abort,false);
        }catch(error){if(current.live&&current.token===token&&(!abort.signal.aborted||error.timedOut))setInfo(error.message==='target-changed'
          ?'工作会话或输入框已变化，没有填入。草稿保留，可重新核对或复制。':'原话依据已变化或暂不可核对，没有填入。请刷新后重新整理，也可以复制草稿。');}
        finally{if(current.live&&current.token===token){current.busy=false;setPlacing(false);}}
      };
      const selectedKeys=new Set(saved.refs.map(refKey)),filtered=choices.filter(q=>!filter.trim()||(q.author.name+' '+q.text).toLowerCase().includes(filter.trim().toLowerCase()));
      const related=topics.filter(t=>selectedKeys.has(refKey(t.source.ref))||selectedKeys.has(refKey(t.evidence?.ref)));
      const blocked=data?.discussion?.blocked?.some(ref=>selectedKeys.has(refKey(ref)));
      const tooLarge=available.reduce((n,q)=>n+q.text.length,0)>12000;
      const modelLimit=related.length>8||related.reduce((n,t)=>n+t.title.length+t.source.text.length
        +(t.evidence&&refKey(t.source.ref)!==refKey(t.evidence.ref)?t.evidence.text.length:0),0)>3000;
      const hasDraft=!!saved.draft.trim();
      const staleDraft=hasDraft&&saved.basis&&data&&(saved.basis.scopeKey!==data.scopeKey||saved.basis.discussionRevision!==data.discussionRevision
        ||(saved.basis.referenceRevision??0)!==(data.referenceRevision??0)||saved.basis.epoch!==data.epoch||unavailable||blocked||tooLarge);
      const lastFill = saved.basis && data && !staleDraft && saved.basis.scopeKey === scopeKey ? saved.lastFill : null;
      useLayoutEffect(()=>{
        if(!lastFill||lastFill!==own.current.revealFill)return;
        own.current.revealFill=null;
        receiptRef.current?.scrollIntoView?.({block:'nearest'});
      },[lastFill]);
      const cannotStart=!!confirmation||loading||busy||placing||!data||!saved.refs.length||!!unavailable||blocked||tooLarge;
      const topicRow=(t,selectable)=>{
        const ref=t.source.ref,key=refKey(ref),evidenceKey=refKey(t.evidence?.ref);
        const checked=selectedKeys.has(key)||selectedKeys.has(evidenceKey);
        return h('div',{key:t.id,className:'dsh-persona-work-choice'},
          selectable?h('input',{type:'checkbox','aria-label':'选择讨论 '+t.title,checked,disabled:busy||placing||(!checked&&saved.refs.length>=12),
            onChange:()=>edit({refs:checked?saved.refs.filter(r=>refKey(r)!==key&&refKey(r)!==evidenceKey):[...saved.refs,ref]})}):null,
          h('details',{open:!selectable||checked},h('summary',null,discussionLabels[t.status]+' · '+t.title),
            h('blockquote',null,(t.source.author.role==='user'?'我':t.source.author.name)+' · '+t.source.text),
            t.evidence&&key!==evidenceKey?h('blockquote',null,'我的表态 · '+t.evidence.text):null));
      };
      return h('section',{className:'dsh-persona-work-draft',role:'region','aria-label':'工作指令草稿',onKeyDown:event=>{
        if(event.key==='Escape'&&!event.nativeEvent?.isComposing&&confirmation){event.stopPropagation();event.preventDefault();cancelConfirmation();}
      }},h('style',null,
        `.dsh-persona-work-draft{position:absolute;z-index:4;inset:80px 10px 10px;overflow:auto;overscroll-behavior:contain;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:11px;box-shadow:0 12px 35px #0002;padding:12px;min-width:0;font-size:12px}.dsh-persona-work-draft header{position:sticky;top:-12px;z-index:1;display:flex;align-items:center;gap:10px;margin:-12px -12px 8px;padding:10px 12px;background:var(--chat-bg);border-bottom:1px solid var(--chat-border)}.dsh-persona-work-draft header strong{flex:1;font-size:14px}.dsh-persona-work-draft p{margin:7px 0;color:var(--chat-muted);line-height:1.65;overflow-wrap:anywhere}.dsh-persona-work-draft label{display:block;margin:9px 0}.dsh-persona-work-draft input[type=search],.dsh-persona-work-draft textarea{width:100%;min-width:0;font:inherit;line-height:1.65;color:var(--chat-text);background:var(--chat-soft);border:1px solid var(--chat-border);border-radius:7px;padding:7px 9px;box-sizing:border-box}.dsh-persona-work-draft textarea{resize:vertical;min-height:62px}.dsh-persona-work-draft .dsh-persona-work-output{min-height:170px}.dsh-persona-work-choice-list{max-height:190px;overflow:auto;border-block:1px solid var(--chat-border);padding:5px 0}.dsh-persona-work-choice{display:flex;align-items:start;gap:7px;padding:5px 0}.dsh-persona-work-choice input{flex:none;margin-top:5px;accent-color:var(--chat-brand)}.dsh-persona-work-choice details{min-width:0;flex:1}.dsh-persona-work-choice summary{cursor:pointer;line-height:1.7;overflow-wrap:anywhere}.dsh-persona-work-choice blockquote{white-space:pre-wrap;overflow-wrap:anywhere;margin:7px 0;padding:7px 9px;border-inline-start:2px solid var(--chat-brand);max-height:130px;overflow:auto}.dsh-persona-work-draft-actions{display:flex;gap:7px;flex-wrap:wrap;margin:10px 0}.dsh-persona-work-draft-actions button{font-size:11px;min-height:29px}.dsh-persona-work-draft-status{font-size:11px}@media(max-width:420px){.dsh-persona-work-draft{inset:70px 7px 7px;padding:10px}.dsh-persona-work-draft header{top:-10px;margin:-10px -10px 8px;padding:9px 10px}.dsh-persona-work-choice-list{max-height:160px}}`),
        h('style',null,'.dsh-persona-work-draft-actions button[data-primary]{background:var(--chat-brand);color:#fff;border-color:transparent}'),
        h('header',null,h('strong',{ref:heading,tabIndex:-1},'整理工作指令'),h('button',{type:'button','aria-label':'收起指令草稿',onClick:onClose},'收起')),
        h('p',null,'选择本房间原话，整理成可编辑的工作指令。生成只在你点击后进行；不会自动发送或写入记忆。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',disabled:busy||placing||loading,onClick:load},loading?'正在读取原话…':'刷新可选原话'),h('span',null,'已选 '+saved.refs.length+'/12')),
        data?.discussion?h('details',{open:fromDiscussion||undefined},h('summary',{style:{cursor:'pointer'}},'从讨论整理 · '+topics.length),
          topics.length?h('div',{className:'dsh-persona-work-choice-list'},...topics.map(t=>topicRow(t,true))):h('p',null,'没有可用的讨论，请先在讨论面板核对原话。')):null,
        data?h(React.Fragment,null,h('label',null,'筛选原话',h('input',{type:'search','aria-label':'筛选整理原话',value:filter,onChange:e=>setFilter(e.target.value)})),
          unavailable?h('p',{role:'status'},'有 '+unavailable+' 条原话已失效，请取消选择后重新核对。',h('button',{type:'button',disabled:busy||placing,onClick:()=>edit({refs:available.map(q=>q.ref)})},'清除失效选择')):null,
          h('div',{className:'dsh-persona-work-choice-list','aria-label':'可整理的原话'},...filtered.map((q,index)=>{const key=refKey(q.ref),checked=selectedKeys.has(key),author=q.author.role==='user'?'我':q.author.name;
            return h('div',{key,className:'dsh-persona-work-choice'},h('input',{type:'checkbox','aria-label':'选择原话 '+author+' '+q.text.slice(0,28),checked,disabled:busy||placing||(!checked&&saved.refs.length>=12),onChange:()=>edit({refs:checked?saved.refs.filter(ref=>refKey(ref)!==key):[...saved.refs,q.ref]})}),
              h('details',null,h('summary',null,author+' · '+Array.from(q.text.replace(/\s+/g,' ')).slice(0,70).join('')),h('blockquote',null,q.text)));}),
            !choices.length?h('p',null,'当前范围还没有可整理的原话，先聊几句再来。'):!filtered.length?h('p',null,'没有匹配的原话，试试其他关键词。'):null)) :null,
        related.length?h('div',{className:'dsh-persona-work-choice-list','aria-label':'关联讨论和我的表态'},...related.map(t=>topicRow(t,false))):null,
        blocked||tooLarge?h('p',{role:'status'},blocked?'关联原话已暂停或失效，请到讨论中核对。':'原话超过 12000 字，请缩小选择或分批整理。'):modelLimit?h('p',{role:'status'},'模型整理最多带入 8 项讨论、3000 字。请缩小选择，或先按原话生成清单。'):null,
        data?.discussion?h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',ref:localAction,disabled:cannotStart,onClick:()=>begin('local')},'按原话生成清单'),h('small',null,'本地整理，不调用模型')):null,
        h('label',null,'整理要求（可选）',h('textarea',{'aria-label':'工作指令整理要求',maxLength:2000,rows:2,value:saved.instruction,disabled:busy||placing,onChange:e=>edit({instruction:e.target.value})})),
        h('p',{'data-work-draft-target':'conclusion'},targetLabel,destination?'本次目标已固定，不会改投其他会话。':'只填入空输入框，由你在工作区发送。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',ref:draftAction,disabled:cannotStart||modelLimit,onClick:()=>begin('draft')},busy?'正在整理…':'整理草稿'),
          h('button',{type:'button',ref:conclusionAction,'data-primary':'',disabled:cannotStart||modelLimit,onClick:()=>begin('conclusion')},'整理结论并填入'),
          busy?h('button',{type:'button',onClick:()=>{stop();setInfo('已停止这次整理，已有草稿保留。');}},'停止整理'):null),
        confirmation?h('div',{ref:confirmationRoot,className:'dsh-persona-chat-info',role:'group','aria-label':confirmation.stage==='thinking'?'本次结论思考设置':'重新整理确认'},
          destination&&destination.fixed!==target?h('p',{role:'status'},'工作页已切换，请取消后重新核对填入目标。'):null,
          confirmation.stage==='replace'?h(React.Fragment,null,'重新整理会替换下方已有草稿。',
            h('button',{type:'button',onClick:()=>chooseThinking(confirmation.intent)},'确认重新整理'),
            h('button',{type:'button',onClick:cancelConfirmation},'保留当前草稿'))
            :h(React.Fragment,null,h('strong',null,'这次整理是否开启思考？'),h('p',null,'只影响本次整理，不改变聊天室设置。思考能力以模型支持为准。'),
              confirmation.intent.mode==='conclusion'?h('p',null,'结论将填入：',h('bdi',null,confirmation.intent.captured.title),h('br'),'成功后聊天室会最小化，仍由你修改并发送。'):null,
              h('button',{type:'button',onClick:()=>void generate(confirmation.intent,true)},'开启思考并继续'),
              h('button',{type:'button',onClick:()=>void generate(confirmation.intent,false)},'保持关闭并继续'),
              h('button',{type:'button',onClick:cancelConfirmation},'取消本次整理'))):null,
        h('p',{className:'dsh-persona-work-draft-status',role:'status','aria-live':'polite'},info),
        hasDraft&&!saved.basis?h('p',null,'这份草稿可以编辑或复制。按当前选择重新整理后，才能直接填入工作会话。'):null,
        staleDraft?h('p',{role:'status'},'原话依据已变化或暂不可核对，没有填入。请刷新后重新整理，也可以复制草稿。'):null,
        h('label',null,'工作指令草稿',h('textarea',{ref:output,className:'dsh-persona-work-output','aria-label':'可编辑的工作指令草稿',maxLength:6000,rows:7,value:saved.draft,onChange:e=>edit({draft:e.target.value})})),
        saved.thinkingStatus==='unknown'?h('p',null,'本次思考方式由模型提供方决定，请核对结论。'):saved.thinkingStatus==='unavailable'?h('p',null,'模型不支持本次思考。草稿保留供你核对，不会自动填入。'):null,
        h('p',{'data-work-draft-target':'manual'},targetLabel,confirmation?'请先处理上方的整理确认。':!binding?'宿主尚未提供可用的输入框接口，可以复制草稿。':!emptyInput(binding.state)?'输入框已有文字、附件或正在发送时不会填入。':'只填入空输入框，由你在工作区确认发送。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',disabled:!hasDraft,onClick:()=>void copy()},'复制草稿'),
          h('button',{type:'button',disabled:!!confirmation||loading||busy||placing||!data||!hasDraft||!saved.basis||!!staleDraft||!binding||!emptyInput(binding.state),onClick:()=>void place()},placing?'正在核对…':'填入当前工作输入框')),
        lastFill ? h(WorkFillReceipt,{key:lastFill.sessionId,fill:lastFill,receiptRef,minimize:onMinimize,disabled:busy||placing||loading||!!confirmation}) : null);
    }
    function MemberMemoryList({room,personaId,contacts,revision}) {
      const [view,setView]=React.useState(null),[edit,setEdit]=React.useState(null),[notice,setNotice]=React.useState(''),[error,setError]=React.useState('');
      const [busy,setBusy]=React.useState(false),[refresh,setRefresh]=React.useState(0);
      const alive=React.useRef(false),writing=React.useRef(false),reader=React.useRef(null),heading=React.useRef(null),focusAfter=React.useRef(null);
      React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
      React.useEffect(()=>{
        if(writing.current)return;
        const abort=new AbortController();reader.current=abort;
        chatMemorySpace(room,personaId,null,abort.signal).then(result=>{
          if(!abort.signal.aborted){setView(result);setError('');}
        }).catch(()=>{if(!abort.signal.aborted)setError('暂时读不到当前成员的记忆。');});
        return()=>abort.abort();
      },[refresh,revision]);
      useLayoutEffect(()=>{const target=focusAfter.current;if(!target||edit||busy)return;focusAfter.current=null;
        const card=heading.current?.parentElement.querySelector('[data-memory-id="'+CSS.escape(target.id)+'"]');
        (card?.querySelector('[data-memory-action="'+target.op+'"]:enabled')??card?.querySelector('button:enabled')??heading.current)?.focus({preventScroll:true});},[edit,view,busy]);
      const write=async(operation,item,fields={})=>{
        if(writing.current)return;
        reader.current?.abort();writing.current=true;setBusy(true);setError('');setNotice('');
        try{const next=await chatMemorySpace(room,personaId,{operation,id:item.id,version:item.version,...fields});
          if(alive.current){
            const previous=[...view.pending,...view.entries],remaining=[...next.pending,...next.entries];
            const successor=operation==='revise'?next.entries.find(e=>e.content===fields.content&&!view.entries.some(old=>old.id===e.id)):null;
            const previousIndex=previous.findIndex(e=>e.id===item.id);
            focusAfter.current={id:(successor??remaining.find(e=>e.id===item.id)??remaining[Math.min(previousIndex,remaining.length-1)])?.id??item.id,op:operation};
            setView(next);setEdit(null);setNotice(({adopt:'已采用。',ignore:'已忽略。',revise:'已更正。',retract:'已忘掉。'})[operation]);}}
        catch{if(alive.current)setError('未能保存，请重新读取当前版本。');}
        finally{writing.current=false;if(alive.current)setBusy(false);}
      };
      const actions=(item,options)=>h('div',{className:'dsh-persona-chat-bookmark-actions'},...options.map(([op,label])=>h('button',{type:'button',key:op,'data-memory-action':op,disabled:busy||!!error,onClick:()=>{
        setNotice('');if(op==='adopt'||op==='ignore')void write(op,item);
        else setEdit({item,op});}},label)));
      const card=(item,pending)=>h('section',{key:item.id,'data-memory-id':item.id,'aria-label':pending?'待核对记忆':'已记住的条目'},
        h('small',null,chatMemoryScope({...item,personaId:item.personaId??personaId},contacts)+' · '+(chatMemoryKinds[item.kind]??item.kind)),
        item.previous?h('p',null,h('small',null,'原来　'),item.previous):null,h('p',null,item.previous?h('small',null,'改为　'):null,item.content),
        item.quote?h('details',null,h('summary',null,'原话依据'),h('blockquote',null,item.quote)):null,
        edit?.item.id===item.id?h('form',{onSubmit:e=>{e.preventDefault();const content=e.currentTarget.elements.content?.value.trim();
          if(edit.op==='revise'&&(!content||content===edit.item.content)){setNotice('请输入更正后的内容。');return;}
          void write(edit.op,edit.item,{content,statement:content??'用户在成员面板中选择忘掉这条记忆'});}},
          edit.op==='revise'?h('label',null,'更正内容',h('textarea',{autoFocus:true,name:'content',maxLength:240,required:true,defaultValue:edit.item.content})):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
          h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.op==='retract',disabled:busy||!!error},edit.op==='revise'?'确认更正':'确认忘掉'),
            h('button',{type:'button','data-room-cancel':'',disabled:busy,onClick:()=>{focusAfter.current={id:item.id,op:edit.op};setEdit(null);}},'取消')))
        :actions(item,pending?[['adopt','采用'],['ignore','忽略']]:[['revise','更正'],['retract','忘掉']]));
      return h('div',{className:'dsh-persona-chat-bookmarks dsh-persona-member-memory'},
        h('p',{ref:heading,tabIndex:-1},room.memberIds.length===1?'独处时可见的记忆':'本房间与所有人格共享的记忆'),
        room.memoryRead===false?h('p',null,'本房间已关闭长期记忆读取，回复时不会参考这些记忆。'):null,
        notice?h('p',{role:'status'},notice):null,error?h('p',{role:'alert'},error,' ',h('button',{type:'button',disabled:busy,onClick:()=>{setEdit(null);setRefresh(n=>n+1);}},'重新读取')):null,
        !view&&!error?h('p',{role:'status'},'正在读取…'):null,
        view?h(React.Fragment,null,view.pending.length?h(React.Fragment,null,h('strong',null,'待核对（'+view.pending.length+'）'),...view.pending.map(item=>card(item,true))):null,
          h('strong',null,'已记住（'+view.entries.length+'）'),...view.entries.map(item=>card(item,false)),!view.entries.length?h('p',null,'还没有可用的记忆。'):null):null);
    }
    function RoomChatWorkspace({sessionId,conversation,onClose}) {
      const [data,setData]=React.useState(null),[roomId,setRoomId]=React.useState(null),[panel,setPanel]=React.useState(null);
      const [notice,setNotice]=React.useState(''),[busy,setBusy]=React.useState(false),[name,setName]=React.useState(''),[members,setMembers]=React.useState([]),[deleting,setDeleting]=React.useState(false);
      const [retractMemories,setRetractMemories]=React.useState(true);
      const [memoryRead,setMemoryRead]=React.useState(true),[memoryCollect,setMemoryCollect]=React.useState(false);
      const [memoryMember,setMemoryMember]=React.useState(null);
      const memoryBack=React.useRef(null),memoryEntry=React.useRef(null),focusMemoryEntry=React.useRef(false),panelRoot=React.useRef(null),panelOpener=React.useRef(null);
      useLayoutEffect(()=>{if(panel==='memory')memoryBack.current?.focus({preventScroll:true});
        if(panel==='edit'&&focusMemoryEntry.current){focusMemoryEntry.current=false;memoryEntry.current?.focus({preventScroll:true});}},[panel]);
      const [search,setSearch]=React.useState('');
      const openingSurface=React.useRef(null);
      const openingFloating=useFloatingWindow({id:'chat',ref:openingSurface,active:!(roomId&&data?.room&&data.chatSchema===3&&data.discussionVersion===2),wide:chatRoomLayout.wide,onWideChange:value=>{chatRoomLayout.wide=value;},minHeight:360});
      // The loading surface already represents this opening. Replacing its content must not restart the fade.
      useLayoutEffect(()=>enterChatSurface(openingSurface.current),[]);
      const lifetime=React.useRef({live:true,sequence:0,busy:false,readAbort:null,needsFirstRoom:true}),selected=React.useRef(null),creation=React.useRef(chatNonce()),editVersion=React.useRef(0);
      const draftMembersEdited=React.useRef(false);
      const accept=value=>{useChatUiNamespace(value.localStateKey,value.instanceId);restoreChatUi(value.room,value.scopeKey);observeRoomReplies(value);
        if(value.ready&&Array.isArray(value.rooms)){const ids=new Set(value.rooms.map(room=>room.id));for(const id of chatUi.keys())if(!ids.has(id))clearChatUi(id);}
        if(value.room&&selected.current!==value.room.id)updateChatUi(value.room.id,{visitedAt:Date.now()});
        setData(value);selected.current=value.room?.id??null;if(selected.current)lifetime.current.needsFirstRoom=false;setRoomId(selected.current);};
      const readChat=async(signal)=>{
        const query=new URLSearchParams(),foreground=chatForegroundSession??sessionId;
        if(selected.current)query.set('room',selected.current);if(foreground)query.set('session',foreground);
        const response=await fetch(ROUTE+'/chat?'+query,{signal}),value=await response.json();
        if(!response.ok)throw Error(value.error);return value;
      };
      const request=async(body)=>{const response=await fetch(ROUTE+'/chat-rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error),{state:value.state});return value;};
      const load=async(createDefault=false)=>{
        const own=lifetime.current,token=++own.sequence;setNotice('');
        own.readAbort?.abort();const abort=new AbortController();own.readAbort=abort;
        try{let value=await readChat(abort.signal);
          if(!own.live||token!==own.sequence)return;
          if(value.chatSchema!==3||value.discussionVersion!==2){accept(value);setNotice('聊天室后台需要重新加载，请完整退出并重新打开 DSH。');return;}
          if(!value.room&&createDefault&&value.ready){const id=value.reportPersonaId??value.defaultPersonaId,person=value.contacts.find(p=>p.id===id&&!p.archived);
            if(person)value=await request({action:'ensure-first',requestId:creation.current,name:('与'+person.name+'的聊天').slice(0,60),memberIds:[id],targetPersonaId:id,epoch:value.epoch});}
          if(own.live&&token===own.sequence)accept(value);
        }catch(error){if(own.live&&token===own.sequence&&!abort.signal.aborted)setNotice(chatErrorText(error.message));}
      };
      React.useEffect(()=>{lifetime.current.live=true;void load(true);return()=>{lifetime.current.live=false;lifetime.current.sequence++;lifetime.current.readAbort?.abort();lifetime.current.discovery?.abort();};},[]);
      const dismissPanel=(restore=true)=>{setPanel(null);lifetime.current.discovery?.abort();
        if(restore)panelOpener.current?.focus({preventScroll:true});};
      const escapePanel=()=>{const cancel=panelRoot.current?.querySelector('[data-room-cancel]');
        if(cancel)cancel.click();else if(panel==='memory')memoryBack.current?.click();else dismissPanel();};
      const discover=async()=>{
        const own=lifetime.current;if(!own.live||own.busy||selected.current!==roomId)return;
        const abort=new AbortController(),token=++own.sequence;own.discovery=abort;own.busy=true;setBusy(true);setNotice('');
        const current=()=>own.live&&!abort.signal.aborted&&token===own.sequence&&selected.current===roomId;
        try{
          const response=await fetch(ROUTE+'/chat/memory',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
            body:JSON.stringify({action:'discover',room:roomId,generation:room.generation??0,referenceRevision:room.referenceRevision??0,scopeKey:data.scopeKey})});
          const result=await response.json();if(!current())return;
          if(!response.ok){setNotice('整理未完成，请核对房间与记忆开关后重试。');return;}
          if(result.count>0)notifyChatMemoryChanged();
          const destination=room.memberIds.length===1?'可在「她记得的事」核对。':'房间候选可在「她记得的事」核对，个人候选请到设置 → 记忆核对。';
          setNotice(result.count?'已整理 '+result.count+' 条候选，'+destination:'这次没有新的记忆候选。');
        }catch{if(current())setNotice('整理未完成，请重试。');}
        finally{if(own.discovery===abort){own.discovery=null;own.busy=false;if(own.live)setBusy(false);}}
      };
      const change=async(body)=>{
        const own=lifetime.current;if(own.busy)return;own.busy=true;setBusy(true);setNotice('');const token=++own.sequence;
        chatUiFlushers.get(selected.current)?.();
        try{const value=await request({...body,epoch:data.epoch});if(!own.live||token!==own.sequence)return;
          if(body.action==='delete')clearChatUi(body.roomId);
          accept(value);if(!value.room)setSearch('');setPanel(value.room?null:'rooms');setDeleting(false);return true;
        }catch(error){if(own.live&&token===own.sequence){if(error.state?.room?.id===selected.current)setData(error.state);
          setNotice(error.message==='chat-conflict'?'聊天室资料已变化，草稿保留。请重新载入成员核对后保存。':chatErrorText(error.message));}return false;
        }finally{own.busy=false;if(own.live)setBusy(false);}
      };
      const openCreate=()=>{creation.current=chatNonce();let number=1;while(data?.rooms?.some(r=>r.name==='新聊天室 '+number))number++;
        setName('新聊天室 '+number);draftMembersEdited.current=false;setMembers([]);setMemoryRead(true);setMemoryCollect(false);setPanel('create');setDeleting(false);setNotice('');};
      React.useEffect(()=>{
        if(panel!=='create')return;
        // Read the foreground work persona when starting this draft. Room snapshots normally describe the fixed source.
        const abort=new AbortController();
        void readChat(abort.signal).then(value=>{
          if(abort.signal.aborted)return;
          const id=value.reportPersonaId??value.defaultPersonaId;
          if(!value.ready||!value.contacts.some(p=>p.id===id&&!p.archived))throw Error('persona-unavailable');
          setData(previous=>previous?{...previous,contacts:value.contacts}:previous);
          if(!draftMembersEdited.current)setMembers([id]);
        }).catch(()=>{if(!abort.signal.aborted&&!draftMembersEdited.current)setNotice('暂时无法读取当前汇报人格，请手动选择参与人格。');});
        return()=>abort.abort();
      },[panel]);
      const openEdit=trigger=>{if(!data?.room)return;if(trigger instanceof HTMLElement)panelOpener.current=trigger;setName(data.room.name);setMembers([...data.room.memberIds]);setMemoryRead(data.room.memoryRead!==false);setMemoryCollect(data.room.memoryCollect===true);
        editVersion.current=data.room.configRevision;setPanel('edit');setDeleting(false);setNotice('');};
      const openRooms=trigger=>{setSearch('');panelOpener.current=trigger;lifetime.current.discovery?.abort();setPanel('rooms');setDeleting(false);void load(false);};
      const contacts=data?.contacts??[],room=data?.room;
      const normalizeSearch=text=>text.normalize('NFKC').toLowerCase();
      const keywords=normalizeSearch(search.trim()).split(/\s+/u).filter(Boolean);
      const matchingRooms=(data?.rooms??[]).filter(item=>{
        const label=normalizeSearch([item.name,...item.memberIds.map(id=>contacts.find(person=>person.id===id)?.name??'')].join(' '));
        return keywords.every(word=>label.includes(word));
      })
        .sort((a,b)=>(chatUi.get(b.id)?.visitedAt??b.at??0)-(chatUi.get(a.id)?.visitedAt??a.at??0));
      const unread=item=>item.id!==roomId && item.replyRevision>roomReceipts.get(item.id)?.revision;
      const backgroundRunning=data?.rooms?.some(item=>item.id!==roomId&&item.running);
      React.useEffect(()=>{
        if(panel!=='rooms'||!backgroundRunning||busy)return;
        let active=true,timer;
        const poll=async()=>{
          if(document.visibilityState!=='hidden'&&!chatRuntime.minimized&&!lifetime.current.busy)await load(false);
          if(active)timer=setTimeout(poll,2000);
        };
        timer=setTimeout(poll,2000);
        return()=>{active=false;clearTimeout(timer);};
      },[panel,backgroundRunning,busy,roomId]);
      const availableMembers=room?.memberIds.filter(id=>contacts.some(p=>p.id===id&&!p.archived))??[];
      const viewingMember=availableMembers.includes(memoryMember)?memoryMember:availableMembers[0];
      const panelView=panel?h('div',{key:panel,ref:panelRoot,className:'dsh-persona-chat-room-panel',role:'region','aria-label':panel==='memory'?'她记得的事':panel==='rooms'?'聊天室列表':panel==='create'?'创建聊天室':'管理聊天室'},
        h('header',null,h('strong',null,panel==='memory'?'她记得的事':panel==='rooms'?'聊天室':panel==='create'?'新建聊天室':'房间资料与成员'),h('button',{type:'button',onClick:()=>dismissPanel()},'收起面板')),
        notice?h('p',{role:'status'},notice):null,
        panel==='edit' && data.memoryEnabled?h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button',ref:memoryEntry,disabled:busy||!availableMembers.length,onClick:()=>{setNotice('');setMemoryMember(room.targetPersonaIds.find(id=>availableMembers.includes(id)));setPanel('memory');}},'她记得的事'),h('button',{type:'button',disabled:busy,onClick:discover},'整理本房近期记忆候选')):null,
        panel==='memory'?h(React.Fragment,null,h('button',{type:'button',ref:memoryBack,onClick:()=>{focusMemoryEntry.current=true;setPanel('edit');}},'返回成员'),
          data.memoryEnabled&&viewingMember?h(React.Fragment,null,availableMembers.length>1?h('label',null,'查看成员 ',h('select',{value:viewingMember,onChange:e=>setMemoryMember(e.target.value)},
            ...availableMembers.map(id=>h('option',{key:id,value:id},contacts.find(p=>p.id===id).name)))):null,
            h(MemberMemoryList,{key:JSON.stringify([data.instanceId,room.id,room.generation,room.configRevision,room.memberIds,viewingMember]),room,personaId:viewingMember,contacts,revision:data.memoryRevision})):h('p',null,'当前没有可读取的记忆。')):
        panel==='rooms'?h(React.Fragment,null,h('input',{type:'search','aria-label':'搜索聊天室',value:search,placeholder:'搜索房间或成员',onChange:event=>setSearch(event.target.value),style:{width:'100%',minWidth:0,marginBottom:10,padding:'7px 9px',border:'1px solid var(--chat-border)',borderRadius:7,background:'var(--chat-soft)',color:'inherit'}}),
          h('div',{className:'dsh-persona-chat-room-list'},...matchingRooms.map(item=>h('button',{
          key:item.id,type:'button','aria-label':'打开聊天室 '+item.name,'aria-description':unread(item)?'有新回复':undefined,'aria-pressed':item.id===roomId,disabled:busy,onClick:()=>void change({action:'select',roomId:item.id})},
          h(RoomAvatar,{memberIds:item.memberIds,contacts}),h('span',null,h('strong',null,item.name),h('small',null,item.memberIds.length+' 位人格 · '+item.turnCount+' 轮聊天'
            +((chatDrafts.get(item.id)?.text.trim()||chatDrafts.get(item.id)?.quote||chatUi.get(item.id)?.draft.text.trim()||chatUi.get(item.id)?.draft.quoteRef)?' · 有草稿':'')+(item.running?' · 正在回复':''),unread(item)?h('span',null,h('span',{'aria-hidden':true,style:{color:'#d54d55'}},' ● '),'有新回复'):null))))),
          !matchingRooms.length?h('p',{role:'status'},'没有找到匹配的聊天室。'):null,
          h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button',disabled:busy||!data?.ready,onClick:openCreate},'新建聊天室'),h('button',{type:'button',disabled:busy,onClick:()=>void load(false)},'刷新列表')))
          :h(React.Fragment,null,h('label',null,'聊天室名称',h('input',{type:'text','aria-label':'聊天室名称',maxLength:60,value:name,disabled:busy,onChange:e=>setName(e.target.value)})),
            h('strong',null,'参与人格 · '+members.length+'/8'),
            h('div',{className:'dsh-persona-chat-room-members'},...contacts.map(person=>h('label',{key:person.id},h('input',{type:'checkbox','aria-label':'成员 '+person.name,
              checked:members.includes(person.id),disabled:busy||(person.archived&&!members.includes(person.id))||(!members.includes(person.id)&&members.length>=8),onChange:e=>{draftMembersEdited.current=true;const checked=e.target.checked;setMembers(previous=>checked?[...previous,person.id]:previous.filter(id=>id!==person.id));}}),
              h(PersonaAvatar,{id:person.id,name:person.name,src:person.avatar,className:'dsh-persona-chat-avatar'}),h('span',null,person.name+(person.archived?'（已移除）':''))))),
            h('p',null,'加入的角色可以阅读本房间近期聊天。其他房间的记录和各人格的私有记忆仍分别隔离；修改成员不会自动发言。'),
            h('fieldset',null,h('legend',null,'房间长期记忆'),
              h('label',null,h('input',{type:'checkbox',disabled:busy,checked:memoryRead,onChange:e=>setMemoryRead(e.target.checked)}),'回复时读取适用的长期记忆'),
              h('label',null,h('input',{type:'checkbox',disabled:busy,checked:memoryCollect,onChange:e=>setMemoryCollect(e.target.checked)}),'从本房用户原话收集待确认候选'),
              !data.memoryEnabled?h('small',null,'开启全局记忆后生效。'):null),
            h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button','data-primary':'',disabled:busy||!name.trim()||!members.length,onClick:()=>void change(panel==='create'
              ?{action:'create',requestId:creation.current,name:name.trim(),memberIds:members,targetPersonaId:members[0],memoryRead,memoryCollect}
              :{action:'update',roomId,configRevision:editVersion.current,name:name.trim(),memberIds:members,memoryRead,memoryCollect})},busy?'保存中…':panel==='create'?'创建聊天室':'保存聊天室'),
              panel==='edit'?h('button',{type:'button',disabled:busy,onClick:openEdit},'重新载入成员'):null,
              panel==='edit'?h('button',{type:'button',disabled:busy,onClick:()=>{setRetractMemories(true);setDeleting(true);}},'删除聊天室'):null),
            deleting?h('div',null,h('p',null,'删除「'+room.name+'」？聊天记录和房间讨论状态会一起删除。'),data.roomMemoryCount>0?h('label',null,
              h('input',{type:'checkbox',checked:retractMemories,onChange:e=>setRetractMemories(e.target.checked)}),'同时撤销本房间的 '+data.roomMemoryCount+' 条房间记忆（人格专属记忆保留）'):null,h('div',{className:'dsh-persona-chat-room-buttons'},
              h('button',{type:'button',disabled:busy,onClick:()=>void change({action:'delete',roomId,revision:room.revision,retractMemories:data.roomMemoryCount>0&&retractMemories})},'确认删除聊天室'),
              h('button',{type:'button','data-room-cancel':'',onClick:()=>setDeleting(false)},'取消删除'))):null)) : null;
      if(roomId&&room&&data.chatSchema===3&&data.discussionVersion===2)return h(PersonaChatWindow,{key:roomId,roomId,initialState:data,roomBusy:busy,sessionId:chatForegroundSession??sessionId,conversation,onClose,animateEntrance:false,
        roomPanel:panelView,onEscapePanel:escapePanel,onDismissPanel:dismissPanel,onOpenRooms:openRooms,onOpenMembers:openEdit,
        onRoomState:value=>{if(lifetime.current.live&&value.room?.id===selected.current){observeRoomReplies(value);setData(value);}},onRoomMissing:()=>{setSearch('');selected.current=null;setRoomId(null);setPanel('rooms');void load(false);}});
      return h('section',{ref:openingSurface,className:'dsh-persona-chat',style:{'--chat-brand':readChatTheme().color},'data-wide':String(chatRoomLayout.wide),role:'dialog','aria-label':'聊天室',onKeyDown:e=>{if(e.key==='Escape'&&!e.nativeEvent?.isComposing){e.stopPropagation();if(panel)setPanel(null);else onClose();}}},h('style',null,CHAT_CSS,ROOM_CHAT_CSS,FLOATING_WINDOW_CSS),
        h(FloatingWindowHandles,{controls:openingFloating,label:'聊天室'}),
        h('header',{...openingFloating.dragProps,style:{display:'flex',justifyContent:'space-between',padding:'12px'}},h('strong',null,'聊天室'),h('button',{type:'button','aria-label':'关闭聊天室',onClick:onClose},'关闭')),
        h('div',{className:'dsh-persona-chat-room-loading'},h('p',{role:'status'},notice||(!data?'正在读取聊天室…':!data.ready?'聊天存储正在准备，稍后可重新读取。':'选择一个聊天室，或新建一段讨论。')),
          h('button',{type:'button',onClick:()=>void load(lifetime.current.needsFirstRoom)},'重新读取'),data?.chatSchema===3&&data.ready&&!panel?h('button',{type:'button',onClick:openCreate},'新建聊天室'):null),panelView);
    }
    function ChatSourceActions({ contextState, foreground }) {
      const { value, busy, action } = contextState;
      const projects = value?.projects ?? [];
      const [choice,setChoice] = React.useState();
      const generation = React.useRef(0);
      const selected = projects.find(p => p.id === choice?.id && p.name === choice.name);
      // Never render or submit a session from an obsolete project list.
      useLayoutEffect(() => () => { generation.current++; }, []);
      useLayoutEffect(() => {
        if (choice && !selected) { generation.current++; setChoice(undefined); }
      }, [choice,selected]);
      const choose = async (project, refresh = false) => {
        const ticket = ++generation.current;
        if (refresh) {
          setChoice(undefined);
          const next = await action({action:'refresh'});
          if (ticket !== generation.current) return;
          project = next?.projects?.find(p => p.id === project?.id);
        }
        if (!project) { setChoice(undefined); return; }
        const next = { id:project.id, name:project.name, sessionId:'' };
        setChoice(next);
        const result = await action({action:'sessions',projectId:project.id});
        if (ticket === generation.current) setChoice(result?.items ? {...next,items:result.items} : undefined);
      };
      const attach = async () => {
        const ticket = generation.current;
        const next = await action({action:'attach',projectId:selected.id,sessionId:choice.sessionId});
        if (!next && ticket === generation.current) setChoice(undefined);
      };
      const disabled = busy || !value?.initialized;
      return h('div',{className:'dsh-persona-chat-source-actions'},
        h('button',{type:'button',disabled,onClick:()=>void choose(selected,true)},'刷新参考'),
        h('button',{type:'button',disabled:!foreground||disabled,onClick:()=>action({action:'attach',sessionId:foreground,primary:true})},'接入当前会话'),
        h('select',{'aria-label':'选择项目',value:selected?.id ?? '',disabled,
          onChange:e=>void choose(projects.find(p=>p.id===e.target.value))},
          h('option',{value:''},'其他项目…'),...projects.map(p=>h('option',{key:p.id,value:p.id},p.name))),
        selected ? h('select',{'aria-label':'选择参考会话',value:choice.sessionId,disabled:disabled||!choice.items?.length,
          onChange:e=>setChoice({...choice,sessionId:e.target.value})},
          h('option',{value:''},!choice.items?'正在读取会话…':choice.items.length?'选择会话…':'没有可用会话'),
          ...(choice.items??[]).map(s=>h('option',{key:s.sessionId,value:s.sessionId},s.name))) : null,
        selected && choice.items?.some(s=>s.sessionId===choice.sessionId)
          ? h('button',{type:'button',disabled,onClick:()=>void attach()},'接入所选会话') : null);
    }
    function PersonaChatWindow({ onClose, sessionId, conversation,roomId:explicitRoomId,initialState,roomBusy=false,onRoomState,onRoomMissing,
      roomPanel,onEscapePanel,onDismissPanel,onOpenRooms,onOpenMembers,animateEntrance=true }) {
      const [minimized,setMinimized]=React.useState(()=>chatRuntime.minimized);
      const dockButton=React.useRef(null),dockSession=React.useRef(null),surface=React.useRef(null);
      useFloatingDock(surface,minimized);
      useLayoutEffect(()=>{const update=()=>setMinimized(chatRuntime.minimized);chatLaunchListeners.add(update);update();
        return()=>chatLaunchListeners.delete(update);},[]);
      const contextState=useChatContext(sessionId,explicitRoomId,minimized),context=contextState.value;
      const fixedSessionId=context?.primarySessionId??sessionId;
      const fixedReportPersona=context?.reportPersonaId??conversation?.effectivePersonaId;
      const [foreground,setForeground]=React.useState(chatForegroundSession??sessionId);
      const updatesPanel=React.useRef(null);
      const [sourcesOpen,setSourcesOpen]=React.useState(false);
      const [findOpen,setFindOpen]=React.useState(false);
      const findField=React.useRef(null),findOpener=React.useRef(null),findNavigation=React.useRef(null);
      React.useEffect(()=>{const update=()=>setForeground(chatForegroundSession);chatForegroundListeners.add(update);return()=>chatForegroundListeners.delete(update);},[]);
      const [data, setData] = React.useState(initialState);
      const [silenced,setSilenced]=React.useState({owner:null,attempts:[]});
      const latestData=React.useRef(initialState),roomMembers=React.useRef(initialState?.room?.memberIds??[]);
      const windowOwner = React.useRef({});
      const scope = '@global-chat';
      const [choice, setChoice] = React.useState(() => chatPersonaChoices.get(scope) ?? '');
      const [persona, setPersona] = React.useState(() => explicitRoomId?initialState?.personaId:chatPersonaChoices.get(scope) || fixedReportPersona);
      const personaRef = React.useRef(persona); personaRef.current = persona;
      const draftScope=explicitRoomId??persona;
      const [draft, setDraft] = React.useState(() => chatDrafts.get(explicitRoomId??persona) ?? emptyChatDraft());
      const imageScope=(explicitRoomId??persona)+':'+(data?.room?.generation??0),imageScopeRef=React.useRef(imageScope);imageScopeRef.current=imageScope;
      const [images,setImages]=React.useState(()=>chatImageDrafts.get(imageScope)??[]),[imageBusy,setImageBusy]=React.useState(false),[imageInfo,setImageInfo]=React.useState('');
      const imageInput=React.useRef(null),imageSending=React.useRef(false);
      const [imageDragging,setImageDragging]=React.useState(false),imageDragDepth=React.useRef(0);
      React.useEffect(()=>{setImages(chatImageDrafts.get(imageScope)??[]);setImageInfo('');setImageBusy(false);imageSending.current=false;imageDragDepth.current=0;setImageDragging(false);},[imageScope]);
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const [info, setInfo] = React.useState('');
      const [supportOpen,setSupportOpen]=React.useState(false),[supportSaving,setSupportSaving]=React.useState(false),[supportNotice,setSupportNotice]=React.useState('');
      const supportButton=React.useRef(null),supportWrite=React.useRef(null),supportMenuId=React.useRef('dsh-chat-support-'+chatNonce());
      React.useEffect(()=>()=>supportWrite.current?.abort(),[]);
      React.useEffect(()=>{supportWrite.current?.abort();supportWrite.current=null;setSupportSaving(false);setSupportNotice('');setSupportOpen(false);},[imageScope]);
      const [syncDelayed,setSyncDelayed]=React.useState(false);
      const activityData=syncDelayed?null:data;
      const [wide, setWide] = React.useState(()=>explicitRoomId?chatRoomLayout.wide:false);
      const floating=useFloatingWindow({id:'chat',ref:surface,active:!minimized,wide,onWideChange:value=>{if(explicitRoomId)chatRoomLayout.wide=value;setWide(value);},minHeight:360});
      const [composeExpanded, setComposeExpanded] = React.useState(()=>explicitRoomId?chatRoomLayout.composeExpanded:false);
      const firstSurface=React.useRef(true);
      useLayoutEffect(()=>{const initial=firstSurface.current;firstSurface.current=false;
        if(initial&&!animateEntrance)return;return enterChatSurface(surface.current);},[minimized]);
      const [clearConfirm, setClearConfirm] = React.useState(false);
      const [retryConfirm, setRetryConfirm] = React.useState(null);
      const [appearance, setAppearance] = React.useState(false);
      const { theme, choose:chooseTheme, notice:themeNotice } = useChatTheme();
      const [discussion,setDiscussion]=React.useState(null),discussionButton=React.useRef(null);
      const closeDiscussion=()=>{setDiscussion(null);discussionButton.current?.focus({preventScroll:true});};
      const [workOpen,setWorkOpen]=React.useState(false);
      const [remember,setRemember]=React.useState(null);
      const rememberDismiss=React.useRef(null);
      const [replyScope,setReplyScope]=React.useState(null);
      const replyDismiss=React.useRef(null),sourcesButton=React.useRef(null),clearButton=React.useRef(null),retryButton=React.useRef(null);
      const [memoryReceipt,setMemoryReceipt]=React.useState(null);
      React.useEffect(()=>{
        if (!memoryReceipt) return;
        const timer=setTimeout(()=>setMemoryReceipt(null),6000);
        return ()=>clearTimeout(timer);
      },[memoryReceipt]);
      const [suggestMode, setSuggestMode] = React.useState(false);
      const [suggestions, setSuggestions] = React.useState([]);
      const [suggestBusy, setSuggestBusy] = React.useState(false);
      const [suggestInfo, setSuggestInfo] = React.useState('');
      const suggestRequest = React.useRef({ revision: 0, abort: undefined, busy: false });
      const [scrolledUp, setScrolledUp] = React.useState(false);
      const [newReplies,setNewReplies]=React.useState(0);
      const readRevision = React.useRef(0), live = React.useRef(true), reading = React.useRef(undefined);
      const deferredLoad=React.useRef(null);
      const host = React.useRef({ id: undefined, retired: new Set() });
      const input = React.useRef(null), thread = React.useRef(null), atBottom = React.useRef(chatUi.get(explicitRoomId)?.reading?.atBottom!==false), appearanceButton = React.useRef(null),workButton=React.useRef(null);
      const threadContent=React.useRef(null),threadPosition=React.useRef(null);
      const readingRestore=React.useRef(chatUi.get(explicitRoomId)?.reading??null),readingRestored=React.useRef(false),readingTimer=React.useRef(null);
      const knownReading=React.useRef(new Set(chatUi.get(explicitRoomId)?.reading?.known??(initialState?.room?.turns??[]).filter(turn=>turn.status==='ready'&&turn.phase!=='anchor').map(turn=>turn.attemptId)));
      const knownGeneration=React.useRef(initialState?.room?.generation??0);
      const boundUiScope=React.useRef(chatUiNamespace);
      const layoutTop=(node,root)=>{let top=0;for(let current=node;current&&current!==root;current=current.offsetParent)top+=current.offsetTop;return top;};
      const saveReading=()=>{
        if(!explicitRoomId||!thread.current?.isConnected||!readingRestored.current||chatUi.get(explicitRoomId)?.generation!==(latestData.current?.room?.generation??0))return;
        const element=thread.current;
        const bubble=[...element.querySelectorAll('.dsh-persona-chat-message')].find(node=>layoutTop(node,element)+node.offsetHeight>element.scrollTop+8);
        if(!bubble&&latestData.current?.room?.turns.length)return;
        const owner=bubble?.closest('[data-chat-turn],[data-chat-user-head]'),anchor=owner?{turnId:owner.getAttribute('data-chat-turn')??owner.getAttribute('data-chat-user-head'),kind:bubble.dataset.user==='true'?'user':'assistant',index:Number(bubble.dataset.chatBubble??0),
          ...(bubble.dataset.user==='true'&&bubble.dataset.chatUserPart?{messageId:bubble.dataset.chatUserPart}:{})}:null;
        updateChatUi(explicitRoomId,{selection:{start:input.current?.selectionStart??0,end:input.current?.selectionEnd??0},reading:{
          atBottom:atBottom.current,scrollTop:element.scrollTop,anchor,offset:bubble?layoutTop(bubble,element)-element.scrollTop:0,known:[...knownReading.current].slice(-256)}});
      };
      const scheduleReading=()=>{clearTimeout(readingTimer.current);readingTimer.current=setTimeout(saveReading,120);};
      const noteReadyReplies=value=>{
        const ids=(value?.room?.turns??[]).filter(turn=>turn.status==='ready'&&turn.phase!=='anchor').map(turn=>turn.attemptId);
        if(atBottom.current){knownReading.current=new Set(ids);setNewReplies(0);}
        else{knownReading.current=new Set(ids.filter(id=>knownReading.current.has(id)));setNewReplies(ids.filter(id=>!knownReading.current.has(id)).length);}
      };
      const readThreadPosition=element=>({top:element.scrollTop,height:element.scrollHeight,viewport:element.clientHeight});
      const syncThreadLayout=()=>{
        const element=thread.current;
        if(!element?.clientHeight)return;
        const position=readThreadPosition(element);
        if(atBottom.current&&position.height-position.viewport-position.top>1){
          element.scrollTop=position.height;
          position.top=element.scrollTop;
        }
        threadPosition.current=position;
      };
      const followLatest=value=>{
        atBottom.current=value;
        setScrolledUp(!value);
        syncThreadLayout();
        noteReadyReplies(latestData.current);
        scheduleReading();
      };
      const onThreadScroll=event=>{
        const position=readThreadPosition(event.currentTarget),previous=threadPosition.current;
        const sameLayout=previous?.height===position.height&&previous.viewport===position.viewport;
        const gap=position.height-position.viewport-position.top;
        // Reflow can change the scrollbar range and dispatch its own scroll event.
        // Only movement within the same layout changes which position the user follows.
        if(sameLayout&&position.top!==previous.top){
          if(atBottom.current&&position.top<previous.top&&gap>1){followLatest(false);return;}
          if(!atBottom.current&&position.top>previous.top&&gap<=1){followLatest(true);return;}
        }
        syncThreadLayout();
        scheduleReading();
      };
      useLayoutEffect(()=>{
        const element=thread.current,content=threadContent.current;
        if(minimized||!element||!content)return;
        const observer=new ResizeObserver(syncThreadLayout);
        observer.observe(element);
        observer.observe(content);
        return()=>observer.disconnect();
      },[minimized]);
      const minimize=(options={})=>{
        setFindOpen(false);
        saveReading();
        const snapshot=latestData.current;
        const known=new Set((snapshot?.room?.turns??[]).filter(t=>t.status==='ready'&&t.phase!=='anchor').map(t=>t.attemptId));
        for(const id of known)chatAnimatedAttempts.delete(id);
        dockSession.current={instance:snapshot?.instanceId,generation:snapshot?.room?.generation,known,count:0,
          scroll:thread.current?.scrollTop??0,start:input.current?.selectionStart,end:input.current?.selectionEnd,preserveWorkFocus:options.preserveWorkFocus===true};
        chatRuntime.setMinimized(true);
      };
      useLayoutEffect(()=>{
        if(minimized){if(!dockSession.current?.preserveWorkFocus)dockButton.current?.focus({preventScroll:true});return;}
        const last=dockSession.current;if(!last)return;
        dockSession.current=null;
        if(last.missing){onRoomMissing?.();return;}
        if(thread.current&&!atBottom.current)thread.current.scrollTop=last.scroll;
        syncThreadLayout();
        input.current?.focus({preventScroll:true});if(last.start!=null)input.current?.setSelectionRange(last.start,last.end);
        if(!busyRef.current)void currentLoad.current(undefined,true);
      },[minimized]);
      const closeAppearance = () => { setAppearance(false); appearanceButton.current?.focus(); };
      const closeWorkDraft = () => {setWorkOpen(false);workButton.current?.focus({preventScroll:true});};
      const openHeaderPanel=open=>{
        if(roomPanel)onDismissPanel?.(false);
        setFindOpen(false);
        setDiscussion(null);setAppearance(false);setWorkOpen(false);setSourcesOpen(false);setClearConfirm(false);setRetryConfirm(null);
        open();
      };
      const openFind=trigger=>{
        if(findOpen){findField.current?.focus({preventScroll:true});findField.current?.select();return;}
        findOpener.current=trigger;
        openHeaderPanel(()=>setFindOpen(true));
      };
      const closeFind=()=>{
        setFindOpen(false);
        const opener=findOpener.current;
        if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
        if(document.activeElement!==opener||opener?.disabled)input.current?.focus({preventScroll:true});
        findOpener.current=null;
      };
      const focusOnce = React.useRef(true);
      const contact = data?.contacts?.find((p) => p.id === persona);
      const bubbleColors=useChatBubbleColors(data?.contacts,data?.room);
      // Existing replies, unread counts and local drafts live with the room.
      // Only new operations using work references require an active context.
      const roomReady = data?.personaId === persona && (!explicitRoomId||data?.room?.id===explicitRoomId) && data?.ready;
      const ready = roomReady && context?.initialized;
      roomMembers.current=data?.room?.memberIds??[];
      const turns = roomReady ? data.room?.turns ?? [] : [];
      const chatNow=Date.now();
      const committedInputs=new Set(),userPartsByTurn=new Map();
      for(const turn of turns){const parts=chatUserParts(turn).filter(part=>!committedInputs.has(part.id));if(parts.length)userPartsByTurn.set(turn.id,parts);for(const part of parts)committedInputs.add(part.id);}
      const activeAttempts=new Set(data?.activeAttemptIds??[]),emitted=turn=>Number.isSafeInteger(turn.emittedOrder)&&turn.emittedOrder>=0&&turn.emittedOrder<CHAT_ROUND_SEATS;
      const silenceOwner=JSON.stringify([data?.instanceId,explicitRoomId??persona]);
      const silenceKey=turn=>JSON.stringify([turn.id,turn.attemptId]);
      const silentAttempts=new Set(silenced.owner===silenceOwner?silenced.attempts:[]);
      const rememberSilence=turn=>setSilenced(previous=>{
        const attempts=previous.owner===silenceOwner?previous.attempts:[],key=silenceKey(turn);
        return attempts.includes(key)?previous:{owner:silenceOwner,attempts:[...attempts.slice(-255),key]};
      });
      const groups=[],byMessage=new Map();
      for(const turn of turns){let group=byMessage.get(turn.messageId);if(!group){group={id:turn.messageId,head:turn,parts:[],turns:[]};byMessage.set(turn.messageId,group);groups.push(group);}group.parts.push(...(userPartsByTurn.get(turn.id)??[]));group.turns.push(turn);}
      for(const group of groups)group.responses=group.turns.map((turn,index)=>({turn,index})).filter(({turn})=>turn.phase!=='anchor'&&!silentAttempts.has(silenceKey(turn))&&(turn.status!=='pending'||emitted(turn)||activeAttempts.has(turn.attemptId))
          &&!(turn.status==='cancelled'&&!emitted(turn)&&!turn.assistant?.length&&['reaction','followup'].includes(turn.phase)))
        .sort((a,b)=>(emitted(a.turn)?a.turn.emittedOrder:a.index)-(emitted(b.turn)?b.turn.emittedOrder:b.index)||a.index-b.index).map(({turn})=>turn);
      const responseTurns=groups.flatMap(group=>group.responses),responseIndex=new Map(responseTurns.map((turn,index)=>[turn.id,index]));
      const queuedInputs=(roomReady&&Array.isArray(data.queuedInputs)?data.queuedInputs:[]).map(batch=>({...batch,
        parts:(Array.isArray(batch.parts)?batch.parts:[]).filter(part=>part&&chatUiId(part.id)&&typeof part.text==='string'&&!committedInputs.has(part.id))})).filter(batch=>chatUiId(batch.id)&&batch.parts.length);
      const queueWaiting=queuedInputs.some(batch=>batch.status==='pending'||batch.status==='sending');
      const latestMessage=turns.at(-1)?.messageId;
      const directorIssue=data?.directorFailure&&data.directorFailure.messageId===latestMessage?data.directorFailure:null;
      const directorAnswered=!!directorIssue&&turns.some(turn=>turn.messageId===latestMessage&&turn.phase!=='anchor'&&turn.status==='ready'&&turn.assistant?.length);
      const directorIssueReason=directorIssue?chatDirectorIssueReason(directorIssue):'';
      const [presented,setPresented]=React.useState({messageId:null,attempts:[]});
      const afterPresentation=turn=>setPresented(old=>{
        const attempts=old.messageId===turn.messageId?old.attempts:[];
        return attempts.includes(turn.attemptId)?old:{messageId:turn.messageId,attempts:[...attempts.slice(1-CHAT_ROUND_SEATS),turn.attemptId]};
      });
      // A queued speaker can receive stream updates, but cannot appear ahead of an earlier speaker's last bubble.
      // Historical groups render immediately, including when the user sends a new message during local playback.
      const presentationPending=t=>t.status==='pending'||(t.status==='ready'&&chatAnimatedAttempts.has(t.attemptId)
        &&!(presented.messageId===latestMessage&&presented.attempts.includes(t.attemptId)));
      const barrier=responseTurns.findIndex(t=>t.messageId===latestMessage&&presentationPending(t));
      const responseHeld=t=>barrier>=0&&responseIndex.get(t.id)>barrier&&(t.status!=='ready'||presentationPending(t));
      const pending = roomReady && data.running;
      const stopMessageId=pending && data.roundId && (data.roundMessageId??latestMessage);
      const pendingTurn=stopMessageId?turns.find(t=>t.messageId===stopMessageId && t.status==='pending'):undefined;
      const stopTurn=pendingTurn??(stopMessageId && ['preparing','listening','support'].includes(data.roundPhase)?turns.find(t=>t.messageId===stopMessageId):undefined);
      const currentContextKey = context?.id ? context.id + ':' + context.revision : null;
      // /chat can trail a source edit by a poll. Take the scope and the
      // presence of references from the same, current room snapshot.
      const summaryScope = explicitRoomId ? context?.scopeKey : data?.scopeKey;
      const summaryAvailable = !!summaryScope && (explicitRoomId
        ? !!context?.sources?.length : data?.supportCapabilities?.workReferences === true);
      const quoteScope=context?.scopeKey??data?.scopeKey??null;
      const discussionOpen=discussion&&discussion.roomId===explicitRoomId&&discussion.scopeKey===quoteScope
        &&discussion.generation===data?.room?.generation&&discussion.instanceId===data?.instanceId;
      React.useEffect(()=>{setDiscussion(null);},[explicitRoomId,quoteScope,data?.room?.generation,data?.instanceId]);
      const openDiscussion=ref=>openHeaderPanel(()=>setDiscussion({roomId:explicitRoomId,scopeKey:quoteScope,
        generation:data.room.generation,instanceId:data.instanceId,ref,nonce:chatNonce()}));
      const showMemoryReceipt=(part,message)=>{
        setMemoryReceipt({roomId:explicitRoomId,generation:data.room.generation,scopeKey:quoteScope,partId:part.id,message});
      };
      React.useEffect(()=>{setRemember(null);setMemoryReceipt(null);},[explicitRoomId,quoteScope,data?.room?.generation,data?.room?.referenceRevision,data?.memoryEnabled,data?.instanceId]);
      useLayoutEffect(()=>{
        if(!ready||minimized||readingRestored.current||!thread.current)return;
        const saved=readingRestore.current,element=thread.current;
        if(saved){atBottom.current=saved.atBottom;const owner=[...element.querySelectorAll('[data-chat-turn],[data-chat-user-head]')].find(node=>(node.getAttribute('data-chat-turn')??node.getAttribute('data-chat-user-head'))===saved.anchor?.turnId);
          const bubble=saved.anchor?.kind==='user'?(saved.anchor.messageId?[...element.querySelectorAll('[data-user=true][data-chat-user-part]')].find(node=>node.dataset.chatUserPart===saved.anchor.messageId):owner?.querySelector('[data-user=true]')):owner?.querySelector('[data-chat-bubble="'+(saved.anchor?.index??0)+'"]');
          if(!saved.atBottom)element.scrollTop=bubble?layoutTop(bubble,element)-saved.offset:saved.scrollTop;
          setScrolledUp(!saved.atBottom);
        }else atBottom.current=true;
        syncThreadLayout();
        const selection=chatUi.get(explicitRoomId)?.selection;if(selection)input.current?.setSelectionRange(selection.start,selection.end);
        readingRestored.current=true;noteReadyReplies(latestData.current);saveReading();
      },[ready,minimized,turns.length,data?.instanceId,data?.localStateKey,data?.room?.generation]);
      useLayoutEffect(()=>{const save=()=>saveReading();window.addEventListener('pagehide',save);if(explicitRoomId)chatUiFlushers.set(explicitRoomId,save);
        return()=>{clearTimeout(readingTimer.current);saveReading();window.removeEventListener('pagehide',save);if(chatUiFlushers.get(explicitRoomId)===save)chatUiFlushers.delete(explicitRoomId);};},[]);
      React.useEffect(()=>{
        if(!explicitRoomId||!data?.room)return;
        const next=restoreChatUi(data.room,quoteScope);if(next)setDraft(next);
      },[quoteScope,data?.room?.generation]);
      React.useEffect(()=>{const update=()=>{
        const snapshot=latestData.current;if(!snapshot?.room||!explicitRoomId)return;
        if(chatUiIssues.has(explicitRoomId))setInfo(chatUiIssues.get(explicitRoomId));
        if(!chatUi.has(explicitRoomId)||chatUi.get(explicitRoomId).generation>(snapshot.room.generation??0)){void currentLoad.current();return;}
        const old=chatDrafts.get(explicitRoomId),next=restoreChatUi(snapshot.room,snapshot.scopeKey);
        if(next&&old?.requestId!==next.requestId){setDraft(next);setInfo('此房间的草稿已在另一页面更新，已同步最新内容。');}
      };chatUiListeners.add(update);return()=>chatUiListeners.delete(update);},[]);
      const quoteAvailable=!draft.quote||!!chatQuotedSource(data?.room,draft.quote.ref,quoteScope);
      const avatar = (id, name) => h(PersonaAvatar, { src:data?.contacts?.find(p=>p.id===id)?.avatar, id, name, className: 'dsh-persona-chat-avatar' });
      const accept = (value, token) => {
        if (!live.current || token !== readRevision.current || (explicitRoomId?value.room?.id!==explicitRoomId:personaRef.current && value.personaId !== personaRef.current)) return;
        if (host.current.retired.has(value.instanceId) || retiredInstances.has(value.instanceId)) return;
        if(latestData.current?.instanceId===value.instanceId&&latestData.current.room?.id===value.room?.id
          &&latestData.current.room?.revision>value.room?.revision)return;
        const previousInput=latestData.current;
        if(previousInput?.instanceId===value.instanceId&&previousInput.room?.id===value.room?.id
          &&previousInput.room?.generation===value.room?.generation&&previousInput.scopeKey===value.scopeKey
          &&Number.isSafeInteger(value.inputRevision)&&previousInput.inputRevision>value.inputRevision)
          value={...value,inputRevision:previousInput.inputRevision,queuedInputs:previousInput.queuedInputs,nextReplyAt:previousInput.nextReplyAt};
        if (host.current.id && host.current.id !== value.instanceId) host.current.retired.add(host.current.id);
        host.current.id = value.instanceId;
        personaRef.current = value.personaId; setPersona(value.personaId);
        // Reactions or retry successors may finish between two snapshots. Pace those new attempts
        // just like the original recipients, without replaying a room's saved history on opening.
        useChatUiNamespace(value.localStateKey,value.instanceId);restoreChatUi(value.room,value.scopeKey);
        if(knownGeneration.current!==(value.room?.generation??0)||boundUiScope.current!==chatUiNamespace){knownGeneration.current=value.room?.generation??0;boundUiScope.current=chatUiNamespace;
          const stored=chatUi.get(explicitRoomId)?.reading;knownReading.current=new Set(stored?.known??[]);readingRestore.current=stored??null;
          readingRestored.current=false;atBottom.current=stored?.atBottom!==false;setScrolledUp(!atBottom.current);setNewReplies(0);}
        const previous=latestData.current,lastMessage=value.room?.turns.at(-1)?.messageId;
        if(lastMessage&&previous?.instanceId===value.instanceId&&previous.room?.id===value.room.id
          &&(previous.room.turns.at(-1)?.messageId===lastMessage||chatAnimatedAttempts.has(lastMessage))){
          const known=new Set(previous.room.turns.filter(t=>t.messageId===lastMessage).map(t=>t.attemptId));
          for(const t of value.room.turns)if(t.phase!=='anchor'&&t.messageId===lastMessage&&!known.has(t.attemptId))markChatAnimation(t.attemptId);
        }
        if(previous?.instanceId===value.instanceId&&previous.room?.id===value.room.id){const queuedIds=new Set((previous.queuedInputs??[]).flatMap(batch=>(batch.parts??[]).map(part=>part.id)));
          for(const turn of value.room.turns)if(turn.messageId===lastMessage&&chatUserParts(turn).some(part=>queuedIds.has(part.id)))markChatAnimation(turn.attemptId);}
        latestData.current=value;
        noteReadyReplies(value);
        setData((previous) => previous?.instanceId === value.instanceId && (previous.userProfile?.revision ?? -1) > (value.userProfile?.revision ?? -1)
          ? { ...value, userProfile: previous.userProfile } : value);
        const key=explicitRoomId??value.personaId;
        const imageKey=key+':'+(value.room?.generation??0),submitted=chatImageSends.get(imageKey);
        const imageParts=[...(value.queuedInputs??[]).flatMap(b=>b.parts??[]),...(value.room?.turns??[]).flatMap(t=>chatUserParts(t))];
        if(submitted&&imageParts.some(p=>p.id===submitted.requestId&&(p.images?.length??0)>0)){
          const remaining=(chatImageDrafts.get(imageKey)??[]).filter(image=>!submitted.ids.includes(image.id));
          rememberChatImages(imageKey,remaining);chatImageSends.delete(imageKey);
          if(imageScopeRef.current===imageKey)setImages(remaining);
        }
        for(const turn of value.room?.turns??[])if(chatRetryIds.get(key+':'+turn.id)===turn.attemptId)chatRetryIds.delete(key+':'+turn.id);
        const current = chatDrafts.get(key);
        const acknowledged=current&&((value.queuedInputs??[]).some(batch=>batch.parts?.some(part=>part.id===current.requestId&&part.text===current.text))
          ||value.room?.turns.some(turn=>chatUserParts(turn).some(part=>part.id===current.requestId&&part.text===current.text)));
        if (acknowledged) {
          for(const turn of value.room.turns)if(turn.phase!=='anchor'&&turn.messageId===current.requestId)markChatAnimation(turn.attemptId);
          const empty = saveChatDraft(key,emptyChatDraft(),current.requestId,value.room,value.scopeKey);setDraft(empty);
        } else setDraft(current ?? emptyChatDraft());
        // Only durable replies completed while this particular room was tucked away are unread.
        // A streaming delta, a cancelled attempt and the three bubbles of a single answer are not three replies.
        const dock=dockSession.current;
        if(dock&&chatRuntime.minimized){
          const reset=dock.instance!==value.instanceId||dock.generation!==value.room?.generation;
          if(reset){dock.instance=value.instanceId;dock.generation=value.room?.generation;dock.known.clear();dock.count=0;}
          for(const t of value.room?.turns??[])if(t.status==='ready'&&t.phase!=='anchor'){
            if(!reset&&!dock.known.has(t.attemptId))dock.count++;
            dock.known.add(t.attemptId);chatAnimatedAttempts.delete(t.attemptId);
          }
        }
        onRoomState?.(value);
      };
      const load = async (id = personaRef.current, background = false) => {
        // Keep the action's acknowledgement authoritative, then read any changes made while it was pending.
        if(busyRef.current){deferredLoad.current={id,background};return;}
        reading.current?.abort();
        const abort = new AbortController(); reading.current = abort;
        let timedOut=false;
        const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        const token = ++readRevision.current;
        try {
          const query = new URLSearchParams(); if(explicitRoomId)query.set('room',explicitRoomId);else if (id) query.set('persona', id); if (fixedSessionId) query.set('session', fixedSessionId);
          const response = await fetch(ROUTE + '/chat' + (query.size ? '?' + query : ''), { signal: abort.signal });
          if (!live.current || token !== readRevision.current) return;
          if (response.status === 404 && id) {
            if(explicitRoomId){
              if(chatRuntime.minimized&&dockSession.current){
                // Another window removed the room. Stay tucked away until the user opens the room list.
                dockSession.current.missing=true;setSyncDelayed(false);setData(old=>old?.running?{...old,running:false}:old);return true;
              }
              onRoomMissing?.();return;
            }
            personaRef.current = undefined; chatPersonaChoices.delete(scope); setChoice(''); setPersona(undefined); void load(undefined); return;
          }
          const value = await response.json();
          if (!live.current||token!==readRevision.current||abort.signal.aborted)return;
          if (!response.ok) throw new Error(value.error);
          accept(value, token);setSyncDelayed(false);return true;
        } catch (error) {
          if (live.current && token === readRevision.current && (!abort.signal.aborted||timedOut)) {
            setSyncDelayed(true);
            if(!background&&error.message!=='Failed to fetch')setInfo(chatErrorText(error.message));
          }
          return false;
        }finally{clearTimeout(timeout);}
      };
      const currentLoad=React.useRef(load);currentLoad.current=load;
      React.useEffect(() => {
        live.current = true; const previous = typeof document !== 'undefined' ? document.activeElement : undefined;
        const update = (id, owner) => { if (owner !== windowOwner.current && (explicitRoomId?id===explicitRoomId||roomMembers.current.includes(id):id === personaRef.current) && !busyRef.current) void load(id); };
        const profileUpdate = (value) => setData((previous) => previous?.instanceId === value.instanceId
          && (previous.userProfile?.revision ?? -1) <= value.revision ? { ...previous, userProfile: value } : previous);
        chatUpdates.add(update);
        const updateMemory=()=>void currentLoad.current(undefined,true);
        chatMemoryUpdates.add(updateMemory);
        chatProfileUpdates.add(profileUpdate);
        void load(); input.current?.focus();
        return () => { live.current = false; chatUpdates.delete(update); chatMemoryUpdates.delete(updateMemory); chatProfileUpdates.delete(profileUpdate); readRevision.current += 1; reading.current?.abort();
          if(explicitRoomId)for(const turn of latestData.current?.room?.turns??[])chatAnimatedAttempts.delete(turn.attemptId);
          suggestRequest.current.revision += 1; suggestRequest.current.abort?.abort(); if (previous?.isConnected) previous.focus(); };
      }, []);
      React.useEffect(()=>{if(explicitRoomId&&initialState)accept(initialState,readRevision.current);},[initialState]);
      React.useEffect(() => {
        if (explicitRoomId || choice || !fixedReportPersona || personaRef.current === fixedReportPersona) return;
        const id = fixedReportPersona;
        personaRef.current = id; setPersona(id); setData(undefined); setInfo(''); setClearConfirm(false);
        atBottom.current = true; setScrolledUp(false); void load(id);
      }, [choice, fixedReportPersona]);
      const accountAvatar = useAccountAvatar(!minimized && !!data?.userProfile && userAvatarMode(data.userProfile) === 'account');
      React.useEffect(() => {
        if (roomReady && focusOnce.current) { input.current?.focus(); focusOnce.current = false; }
      }, [roomReady]);
      React.useEffect(() => {
        if ((!pending&&!queueWaiting&&!syncDelayed) || busy) return;
        let timer,sequence=0,alive=true,interval=1000;
        const streamKey=JSON.stringify([explicitRoomId,data?.instanceId]);
        const poll=async()=>{
          if(!alive||busyRef.current||document.visibilityState==='hidden')return;
          const token=++sequence,ok=await currentLoad.current(undefined,true);
          if(!alive||token!==sequence||document.visibilityState==='hidden'||(ok&&!latestData.current?.running&&!(latestData.current?.queuedInputs??[]).some(batch=>batch.status==='pending'||batch.status==='sending')))return;
          const state=latestData.current,stream=roomLiveConnections.get(streamKey);
          const covered=ok&&state?.roundPhase==='speaking'&&!state.queuedInputs?.length&&stream?.connected
            &&stream.frames.some(frame=>frame.status==='streaming'&&state.activeAttemptIds?.includes(frame.attemptId));
          interval=ok?(covered?8000:1000):Math.min(8000,interval*2);
          timer=setTimeout(poll,interval);
        };
        const visibility=()=>{sequence++;clearTimeout(timer);interval=1000;
          if(document.visibilityState!=='hidden')void poll();else reading.current?.abort();
        };
        if(document.visibilityState!=='hidden')timer=setTimeout(poll,interval);
        const disconnected=key=>{if(key===streamKey&&interval===8000){clearTimeout(timer);interval=1000;timer=setTimeout(poll,0);}};
        roomLiveDisconnects.add(disconnected);document.addEventListener('visibilitychange',visibility);
        return()=>{alive=false;sequence++;clearTimeout(timer);roomLiveDisconnects.delete(disconnected);document.removeEventListener('visibilitychange',visibility);};
      }, [pending,queueWaiting,syncDelayed,busy,explicitRoomId,persona,data?.instanceId]);
      const resetSuggestions = () => {
        suggestRequest.current.revision += 1; suggestRequest.current.abort?.abort(); suggestRequest.current.busy = false;
        setSuggestions([]); setSuggestBusy(false); setSuggestInfo('');
      };
      const chatGeneration=explicitRoomId?(data?.room?.generation??0):data?.epoch;
      React.useEffect(resetSuggestions, [persona, data?.room?.id, data?.room?.revision, data?.instanceId, chatGeneration, suggestMode, context?.id, context?.revision]);
      React.useEffect(() => setRetryConfirm(null), [persona, data?.room?.revision, data?.instanceId, chatGeneration, currentContextKey]);
      const historyCursor = React.useRef(null);
      const edit = (text) => {
        historyCursor.current=null;
        resetSuggestions();
        const next = { ...draft,text, requestId: chatNonce() }; saveChatDraft(draftScope, next); setDraft(next);
      };
      const toggleSupport=async(template,enabled)=>{
        if(!Object.hasOwn(chatSupportCards,template)||supportWrite.current)return false;
        const owner=imageScope,field=chatSupportCards[template].setting,abort=new AbortController();
        supportWrite.current=abort;setSupportSaving(true);setSupportNotice('');const timeout=setTimeout(()=>abort.abort(),10000);
        try{
          const response=await fetch(ROUTE+'/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({[field]:enabled}),signal:abort.signal}),value=await response.json();
          if(!live.current||imageScopeRef.current!==owner||abort.signal.aborted)return false;
          if(!response.ok||value.settings?.[field]!==enabled)throw Error('support-settings-save');
          const current=latestData.current;if(!current)return false;
          const next={...current,supportCapabilities:{...current.supportCapabilities,[template]:enabled}};latestData.current=next;setData(next);void currentLoad.current(undefined,true);return true;
        }catch{if(live.current&&imageScopeRef.current===owner)setSupportNotice('辅助设置暂未保存，草稿保持原样；请重试。');return false;}
        finally{clearTimeout(timeout);if(supportWrite.current===abort)supportWrite.current=null;if(live.current&&imageScopeRef.current===owner)setSupportSaving(false);}
      };
      const insertSupportRequest=async template=>{
        const prefix=chatSupportRequestPrefixes[template];if(!prefix||supportWrite.current)return;
        const owner=imageScope;
        const build=current=>{const existing=Object.values(chatSupportRequestPrefixes).find(value=>current.text.startsWith(value));return prefix+(existing?current.text.slice(existing.length):current.text);};
        if(build(chatDrafts.get(draftScope)??draft).length>4000){setSupportNotice('当前草稿较长，请先缩短后再填入辅助请求。');return;}
        if(!latestData.current?.supportCapabilities?.[template]&&!await toggleSupport(template,true))return;
        if(!live.current||imageScopeRef.current!==owner)return;
        const current=chatDrafts.get(draftScope)??draft,text=build(current);
        if(text.length>4000){setSupportNotice('草稿已更新，请先缩短后再填入辅助请求。');return;}
        resetSuggestions();const next={...current,text,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);setSupportOpen(false);
        setInfo('已填入'+(template==='research'?'调查':'推演')+'请求，可修改后发送。');input.current?.focus();
      };
      const messageRef=(turn,index,partId)=>({roomId:explicitRoomId,generation:data.room.generation??0,...(index===null?{kind:'user',messageId:partId??turn.messageId}
          :{kind:'assistant',turnId:turn.id,attemptId:turn.attemptId,index})});
      const chooseQuote=(turn,index,text,partId)=>{
        resetSuggestions();
        const ref=messageRef(turn,index,partId);
        const author=index===null?{role:'user',name:'我'}:{role:'assistant',id:turn.recipientId,name:turn.speakerName};
        const next={...draft,requestId:chatNonce(),quote:{ref,author,text}};saveChatDraft(draftScope,next);setDraft(next);input.current?.focus();
      };
      const cancelQuote=()=>{const {quote,...rest}=draft;const next={...rest,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);resetSuggestions();input.current?.focus();};
      const jumpQuote=ref=>{
        const source=chatQuotedSource(data.room,ref,quoteScope);if(!source||!thread.current)return;
        const node=[...thread.current.querySelectorAll('[data-chat-turn]')].find(el=>el.getAttribute('data-chat-turn')===source.turn.id);
        const target=ref.kind==='user'?[...thread.current.querySelectorAll('[data-user=true]')].find(element=>element.dataset.chatUserPart===ref.messageId):node?.querySelector('[data-chat-bubble="'+ref.index+'"]');
        if(!target)return;
        thread.current.querySelectorAll('.dsh-persona-chat-quoted-highlight').forEach(el=>el.classList.remove('dsh-persona-chat-quoted-highlight'));
        atBottom.current=false;target.scrollIntoView({block:'center',behavior:'instant'});followLatest(false);target.tabIndex=-1;target.focus({preventScroll:true});
        target.classList.add('dsh-persona-chat-quoted-highlight');target.addEventListener('blur',()=>target.classList.remove('dsh-persona-chat-quoted-highlight'),{once:true});
      };
      const generateSuggestions = async () => {
        if (!ready || !suggestMode || suggestRequest.current.busy || pending || queueWaiting || contact?.archived) return;
        const suggestionPersona=explicitRoomId?(data.room.targetPersonaIds[0]??data.room.memberIds.find(id=>data.contacts.some(p=>p.id===id&&!p.archived))):persona;
        if(!suggestionPersona)return;
        const abort = new AbortController(), token = ++suggestRequest.current.revision;
        suggestRequest.current.abort = abort; suggestRequest.current.busy = true;
        setSuggestBusy(true); setSuggestInfo(''); setSuggestions([]);
        try {
          const response = await fetch(ROUTE + '/chat/suggestions', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ personaId: suggestionPersona, roomId: data.room?.id ?? null, revision: data.room?.revision ?? 0, epoch: data.epoch, instruction: draft.text,
              contextKey:context?.id?context.id+':'+context.revision:undefined }), signal: abort.signal });
          const value = await response.json();
          if (!live.current || token !== suggestRequest.current.revision || abort.signal.aborted) return;
          if (!response.ok) throw new Error(value.error);
          setSuggestions(value.suggestions);
        } catch (error) {
          if (live.current && token === suggestRequest.current.revision && !abort.signal.aborted) setSuggestInfo(error.message === 'suggestions-context-changed'
            ? '讨论或参考来源已经更新，请重新生成参考。' : error.message==='suggestions-no-context'
              ?'请先在当前参考范围下聊几句，或在输入框中说明希望生成什么。':'暂时没有生成参考，输入仍保留，可以重试。');
        } finally {
          if (token === suggestRequest.current.revision) { suggestRequest.current.busy = false; if (live.current) setSuggestBusy(false); }
        }
      };
      const act = async (body,endpoint='chat') => {
        if (busyRef.current || !ready) return;
        busyRef.current = true; setBusy(true); setInfo(''); reading.current?.abort();
        const id = persona, token = ++readRevision.current;
        try {
          const { ok, value } = await actionRequest(endpoint, { ...body,roomId:explicitRoomId, personaId: id, epoch: data.epoch,
            contextKey:context?.id?context.id+':'+context.revision:undefined });
          if(ok&&body.action==='send')for(const turn of (value?.state??value)?.room?.turns??[])if(turn.phase!=='anchor'&&chatUserParts(turn).some(part=>part.id===body.requestId))markChatAnimation(turn.attemptId);
          if (value?.state) accept(value.state, token); else if (ok) accept(value, token);
          if (!ok) throw new Error(value.error);
          if (body.action === 'clear' && live.current && personaRef.current === id) {
            setClearConfirm(false); setInfo('已清空聊天记录，已保存的长期记忆可在设置 → 记忆中管理。');
            if (!value.contacts?.some((p) => p.id === id)) { personaRef.current = undefined; setPersona(undefined); void load(); }
          }
        } catch (error) {
          if (live.current && token === readRevision.current) { setInfo(chatErrorText(error.message)); void load(id); }
        } finally {
          busyRef.current = false;
          const deferred=deferredLoad.current;deferredLoad.current=null;
          if (live.current) {setBusy(false);if(deferred)void currentLoad.current(deferred.id,deferred.background);}
          for (const update of chatUpdates) update(explicitRoomId??id, windowOwner.current);
        }
      };
      const inspectImageModel=async(owner)=>{
        try{
          const response=await fetch(ROUTE+'/chat-model-options?room='+encodeURIComponent(explicitRoomId),{signal:AbortSignal.timeout(8500)});
          const value=await response.json();
          if(!live.current||imageScopeRef.current!==owner)return null;
          const status=value.vision??'unknown';
          setImageInfo(status==='unsupported'?'当前模型只支持文字。可切换视觉模型，或仅发送文字；图片会保留。':status==='unknown'?'当前模型未声明视觉能力，将尝试发送；若不支持，可换模型重试。':'');
          return status;
        }catch{return live.current&&imageScopeRef.current===owner?'unknown':null;}
      };
      const addImages=async(files)=>{
        if(!explicitRoomId||!ready||imageSending.current||imageBusy)return;
        if(data?.imagesAvailable===false){setImageInfo(chatErrorText('chat-images-unavailable'));return;}
        if(busyRef.current){setImageInfo('正在发送，请稍候再添加图片。');return;}
        const owner=imageScopeRef.current,old=chatImageDrafts.get(owner)??[],chosen=Array.from(files??[]);
        if(!chosen.length)return;
        if(old.length+chosen.length>3||chosen.some(f=>!['image/png','image/jpeg','image/webp','image/gif'].includes(chatImageType(f))||!f.size||f.size>4*1024*1024)
          ||old.reduce((n,i)=>n+i.bytes,0)+chosen.reduce((n,f)=>n+f.size,0)>8*1024*1024){setImageInfo(chatErrorText('invalid-chat-images'));return;}
        imageSending.current=owner;setImageBusy(true);setImageInfo('');
        try{
          const selected=await Promise.all(chosen.map(file=>new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve({id:chatNonce(),mediaType:chatImageType(file),data:String(reader.result).split(',')[1],name:file.name,bytes:file.size});
            reader.readAsDataURL(file);
          })));
          if(!live.current||imageScopeRef.current!==owner)return;
          const next=[...(chatImageDrafts.get(owner)??[]),...selected];
          rememberChatImages(owner,next);setImages(next);
          const changed={...(chatDrafts.get(draftScope)??draft),requestId:chatNonce()};saveChatDraft(draftScope,changed);setDraft(changed);
          void inspectImageModel(owner);
        }catch{if(live.current&&imageScopeRef.current===owner)setImageInfo('图片暂时无法读取，原输入保留。');}
        finally{if(imageSending.current===owner)imageSending.current=false;if(live.current&&imageScopeRef.current===owner)setImageBusy(false);}
      };
      const removeImage=id=>{
        const next=(chatImageDrafts.get(imageScope)??[]).filter(i=>i.id!==id);rememberChatImages(imageScope,next);setImages(next);setImageInfo('');
        const changed={...draft,requestId:chatNonce()};saveChatDraft(draftScope,changed);setDraft(changed);
      };
      const send = async (textOnly=false) => {
        const selected=textOnly===true?[]:[...(chatImageDrafts.get(imageScope)??[])];
        if (!ready || (!draft.text.trim()&&!selected.length) || imageBusy || imageSending.current || !quoteAvailable || (pending&&!data?.canQueue&&!data?.canYield) || roomBusy || contact?.archived || !data?.modelReady || contextState.busy) return;
        const owner=imageScope;imageSending.current=owner;setImageBusy(true);
        try{
        if(selected.length&&await inspectImageModel(owner)==='unsupported')return;
        if(!live.current||imageScopeRef.current!==owner)return;
        resetSuggestions();
        const current={...draft,text:draft.text.trim()?draft.text:'（发送了 '+selected.length+' 张图片）',...(textOnly===true&&images.length?{requestId:chatNonce()}:{})};
        if(selected.length)chatImageSends.set(owner,{requestId:current.requestId,ids:selected.map(i=>i.id)});
        else chatImageSends.delete(owner);
        while(chatImageSends.size>32)chatImageSends.delete(chatImageSends.keys().next().value);
        if((chatDrafts.get(draftScope)?.requestId??draft.requestId)===draft.requestId){saveChatDraft(draftScope, current);setDraft(current);}
        followLatest(true);
        markChatAnimation(current.requestId);
        return await act({ action: 'send', requestId: current.requestId, content: current.text, revision: data.room?.revision ?? 0,clientTime:chatClientTime(),
          ...(summaryAvailable&&current.summaryScope===summaryScope?{summarize:true}:{}),
          ...(selected.length?{images:selected.map(({mediaType,data,name})=>({mediaType,data,name}))}:{}),
          ...(textOnly===true?{withoutImages:true}:{}),
          ...(draft.quote?{quote:draft.quote.ref}:{}),
          ...(explicitRoomId?{recipientIds:data.room.targetPersonaIds}:{}),
          ...(data.canYield&&!data.canQueue?{afterMessageId:data.roundMessageId,configRevision:data.room.configRevision}:{}) });
        }finally{if(imageSending.current===owner)imageSending.current=false;if(live.current&&imageScopeRef.current===owner)setImageBusy(false);}
      };
      const retry = (turn, confirmed = false) => {
        if (!ready || busyRef.current || roomBusy || contextState.busy || pending || !data.modelReady) return;
        const sameScope=explicitRoomId&&turn.scopeKey&&turn.scopeKey===(context?.scopeKey??data.scopeKey);
        if ((turn.contextKey ?? null) !== currentContextKey && !sameScope && !confirmed) { setRetryConfirm(turn); return; }
        setRetryConfirm(null); resetSuggestions(); followLatest(true);
        const key = draftScope + ':' + turn.id, id = chatRetryIds.get(key) ?? chatNonce();
        keepDraft(chatRetryIds, key, id); markChatAnimation(id);
        return act({ action: 'retry', id: turn.id, attemptId: id, revision: data.room.revision,clientTime:chatClientTime(),
          ...(confirmed ? { previousContextKey: turn.contextKey ?? null } : {}) });
      };
      const unread=dockSession.current?.count??0;
      const sourceHint = roomReferenceHint(context, foreground);
      const resetImageDrag=()=>{imageDragDepth.current=0;setImageDragging(false);};
      const dragImages=event=>{
        if(!explicitRoomId||!chatTransferHasFiles(event.dataTransfer))return;
        event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';setImageDragging(true);
      };
      const themeStyle = {'--chat-brand':theme.color};
      const view = minimized?h('aside',{ref:surface,className:'dsh-persona-chat-dock',style:themeStyle,'data-dock-order':0,'aria-label':'已最小化的聊天室'},
        h('style',null,ROOM_CHAT_CSS),
        h('button',{type:'button',ref:dockButton,'aria-label':'还原聊天室'+(unread?'，'+unread+' 条新回复':''),title:'还原 · '+(data?.room?.name??'聊天室'),onClick:()=>chatRuntime.setMinimized(false)},
          h('span',{'aria-hidden':true},h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts})),h('span',null,'聊天室'),
          unread?h('span',{key:unread,className:'dsh-persona-chat-dock-count','aria-hidden':true},unread>99?'99+':String(unread)):null),
        h('button',{type:'button','aria-label':'关闭聊天室',title:pending?'关闭窗口，已发送的回复会继续保存；需要中止请先停止回复。':'关闭聊天室',onClick:onClose},'×'),
        h('span',{className:'dsh-persona-chat-dock-status',role:'status','aria-live':'polite','aria-atomic':true},unread?'聊天室收到 '+unread+' 条新回复':'')):
        h('section', { ref:surface,className: 'dsh-persona-chat', style:themeStyle, 'data-wide': String(wide), 'data-compose-expanded':String(composeExpanded), role: 'dialog', 'aria-modal': false,
        onDragEnterCapture:event=>{if(explicitRoomId&&chatTransferHasFiles(event.dataTransfer)){imageDragDepth.current++;dragImages(event);}},
        onDragOverCapture:dragImages,onDragEndCapture:resetImageDrag,
        onDragLeaveCapture:()=>{if(imageDragDepth.current>0&&!--imageDragDepth.current)setImageDragging(false);},
        onDropCapture:event=>{if(!explicitRoomId||!chatTransferHasFiles(event.dataTransfer))return;event.preventDefault();event.stopPropagation();resetImageDrag();
          const files=chatTransferImages(event.dataTransfer);if(files.length)void addImages(files);else setImageInfo('这里只支持图片；文字草稿已保留。');},
        'aria-label': '聊天室', onKeyDown: (event) => {
          if(event.nativeEvent?.isComposing||event.keyCode===229)return;
          if(explicitRoomId&&!roomPanel&&!discussionOpen&&!workOpen&&!sourcesOpen&&!appearance&&!remember&&!clearConfirm&&!retryConfirm
              &&!updatesPanel.current?.open&&!supportOpen&&!replyDismiss.current&&!event.altKey){
            const cycle=event.key==='F3'&&!event.ctrlKey&&!event.metaKey;
            if(cycle||((event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key?.toLowerCase()==='f')){
              event.preventDefault();event.stopPropagation();
              if(cycle&&findOpen)findNavigation.current?.(event.shiftKey?-1:1);
              else openFind(event.target);
              return;
            }
          }
          if (event.key === 'Escape') {
          event.stopPropagation();event.preventDefault();
          if(roomPanel)onEscapePanel?.();
          else if(discussionOpen)closeDiscussion();
          else if(workOpen)closeWorkDraft();
          else if(appearance)closeAppearance();
          else if(rememberDismiss.current)rememberDismiss.current.click();
          else if(clearConfirm){setClearConfirm(false);clearButton.current?.focus();}
          else if(retryConfirm){setRetryConfirm(null);retryButton.current?.focus();}
          else if(sourcesOpen){setSourcesOpen(false);sourcesButton.current?.focus();}
          else if(updatesPanel.current?.open){updatesPanel.current.open=false;updatesPanel.current.querySelector('summary')?.focus();}
          else if(supportOpen){setSupportOpen(false);supportButton.current?.focus();}
          else if(replyDismiss.current)replyDismiss.current.click();
          else if(findOpen)closeFind();
          else if(draft.quote)cancelQuote();else onClose();
        } } },
        h('style', null, CHAT_CSS, CHAT_APPEARANCE_CSS,ROOM_CHAT_CSS,FLOATING_WINDOW_CSS),
        h(FloatingWindowHandles,{controls:floating,label:'聊天室'}),
        h('header', { ...floating.dragProps,className: 'dsh-persona-chat-top','data-room':String(!!explicitRoomId) }, explicitRoomId?h('span',{className:'dsh-persona-room-avatar-display',title:data?.room?.memberIds.length===1?chatMemberStatus(activityData,data.room.memberIds[0])?.detail:undefined},
          h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts}),data?.room?.memberIds.length===1?h(ChatMemberActivity,{status:chatMemberStatus(activityData,data.room.memberIds[0]),name:data.contacts.find(p=>p.id===data.room.memberIds[0])?.name??'角色'}):null):avatar(persona, contact?.name),
          explicitRoomId?h('div',{className:'dsh-persona-chat-room-heading'},
            h('button',{type:'button',className:'dsh-persona-chat-room-title','aria-label':'切换聊天室',disabled:roomBusy,title:'切换聊天室 · '+(data?.room?.name??'聊天室'),onClick:e=>openHeaderPanel(()=>onOpenRooms?.(e.currentTarget))},
              h('span',null,data?.room?.name??'聊天室'),h('span',{'aria-hidden':true},'⌄')),
            h('nav',{className:'dsh-persona-chat-room-tools','aria-label':'聊天室管理'},
              h('button',{type:'button','aria-label':'管理聊天室成员',disabled:roomBusy,
                title:'管理成员 · '+(data?.room?.memberIds.length??0)+' 位人格',onClick:e=>openHeaderPanel(()=>onOpenMembers?.(e.currentTarget))},'成员'),
              h('button',{type:'button',ref:sourcesButton,'aria-label':sourcesOpen?'收起来源':'参考来源','aria-expanded':sourcesOpen,'aria-controls':'dsh-persona-chat-source-panel',
                title:sourceHint.title,'data-source-different':sourceHint.different,'data-source-count':context?.initialized?context.sources?.length??0:undefined,style:{flex:'0 1 auto',minWidth:0,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis'},
                onClick:()=>openHeaderPanel(()=>setSourcesOpen(!sourcesOpen))},
                h('span',{className:'dsh-persona-chat-source-full'},sourceHint.text),h('span',{className:'dsh-persona-chat-source-short'},sourceHint.different?'固定':'来源')),
              h('button',{type:'button',ref:discussionButton,'aria-label':'房间讨论','aria-expanded':!!discussionOpen,disabled:roomBusy||!ready,
                onClick:()=>discussionOpen?closeDiscussion():openDiscussion()},'讨论'),
              h('button',{type:'button',ref:workButton,'aria-label':'整理工作指令','aria-expanded':!!workOpen,disabled:roomBusy||!ready,
                onClick:()=>openHeaderPanel(()=>setWorkOpen(!workOpen))},'整理指令'),
              h('button',{type:'button',className:'dsh-room-find-toggle','aria-label':'查找房间消息','aria-expanded':findOpen,
                title:'查找房间消息 · Ctrl / ⌘ + F',onClick:e=>findOpen?closeFind():openFind(e.currentTarget)},
                h('svg',{width:14,height:14,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},
                  h('circle',{cx:8,cy:8,r:5.8}),h('path',{d:'M12.5 12.5 18 18',strokeLinecap:'round'}))))):h('strong', { className:'dsh-persona-chat-title' }, '聊天室'),
          h('div', { className:'dsh-persona-chat-actions' },
            h('button', { type: 'button', ref:clearButton,onClick:()=>openHeaderPanel(()=>setClearConfirm(!clearConfirm)), disabled: !turns.length || busy || roomBusy }, '清空'),
            h('button', { type: 'button', ref: appearanceButton, 'aria-label':'聊天室设置','aria-expanded': appearance, onClick:()=>openHeaderPanel(()=>setAppearance(!appearance)) }, '设置'),
            h('button', { type:'button',disabled:roomBusy,'aria-label':'最小化聊天室',title:'最小化到右下角，收到回复时提醒',onClick:minimize },
              h('svg',{width:13,height:13,viewBox:'0 0 16 16',fill:'none','aria-hidden':true,style:{verticalAlign:'middle'}},
                h('path',{d:'M3 11h10',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}))),
            h('button', { type: 'button', onClick: () => {if(explicitRoomId)chatRoomLayout.wide=!wide;setWide(!wide);} }, wide ? '还原' : '放大'),
            h('button', { type: 'button', 'aria-label': '关闭聊天室', title:pending?'关闭窗口，已发送的回复会继续保存；需要中止请先停止回复。':'关闭聊天室', onClick: onClose }, '关闭')),
          !explicitRoomId?h('div', { className:'dsh-persona-chat-context-row' },
            h('select', { 'aria-label': '聊天人格',title:choice?contact?.name:'跟随主要参考会话的汇报人格', value: choice, disabled: busy || !data,
              onChange: (event) => {
                resetSuggestions();
                const selected = event.target.value; setChoice(selected);
                if (selected) keepDraft(chatPersonaChoices, scope, selected); else chatPersonaChoices.delete(scope);
                const id = selected || fixedReportPersona || data?.reportPersonaId || data?.defaultPersonaId;
                personaRef.current = id; setPersona(id);
                setDraft(chatDrafts.get(id) ?? emptyChatDraft()); setInfo(''); setClearConfirm(false); atBottom.current = true; setScrolledUp(false); void load(id);
              } }, !data ? h('option', { value: '' }, '正在读取…') : null,
              data ? h('option', { value: '' }, '跟随汇报 · ' + (data.contacts?.find(p => p.id === (fixedReportPersona || data.reportPersonaId || data.defaultPersonaId))?.name ?? '默认人格')) : null,
              ...(data?.contacts ?? []).map((p) => h('option', { key: p.id, value: p.id }, p.name + (p.archived ? '（已移除）' : '')))),
            h('button',{type:'button',ref:sourcesButton,'aria-label':sourcesOpen?'收起来源':'参考来源','aria-expanded':sourcesOpen,'aria-controls':'dsh-persona-chat-source-panel',
              title:sourceHint.title,'data-source-different':sourceHint.different,'data-source-count':context?.initialized?context.sources?.length??0:undefined,style:{flex:'0 1 auto',minWidth:0,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis'},
              onClick:()=>openHeaderPanel(()=>setSourcesOpen(!sourcesOpen))},sourceHint.text)):null),
        findOpen?h(RoomMessageFinder,{key:data?.room?.generation,thread,field:findField,navigation:findNavigation,followLatest,close:closeFind}):null,
        sourcesOpen || contextState.error || contextState.notice ? h('div', { id:'dsh-persona-chat-source-panel', className: 'dsh-persona-chat-info dsh-persona-chat-sources' },
          contextState.notice?h('p',{role:'status'},contextState.notice,h('button',{type:'button',onClick:contextState.clearNotice},'知道了')):null,
          contextState.error?h('p',{role:'status'},contextState.error,h('button',{type:'button',disabled:contextState.busy,onClick:()=>contextState.action({action:'open',sessionId,visible:true})},'重试连接')):null,
          sourcesOpen?h('div',null,
            h('p',null,'切换工作页会保留这些来源。接入后，后续聊天可参考该会话近期的工作内容。'),
            ...(context?.sources??[]).map(source=>h('div',{key:source.sessionId,className:'dsh-persona-source-item'},
              h('span',null,source.sessionId===context.primarySessionId?'主要 · ':'',source.name,source.focused?' · 焦点':'',source.error?' · 更新暂未完成':!source.available?' · 暂不可读':''),
              h(OpenWorkSession,{sessionId:source.sessionId,name:source.name,disabled:roomBusy||contextState.busy,minimize}),
              h('button',{type:'button',disabled:contextState.busy,'aria-label':'移除来源'+source.name,onClick:()=>contextState.action({action:'detach',sessionId:source.sessionId})},'移除'))),
            h(ChatSourceActions,{contextState,foreground}),
            h(WorkSessionSearch,{key:'work-search',context,busy:roomBusy||contextState.busy,action:contextState.action,minimize}),
            h('p',null,'焦点依据近期查看、接入和聊天操作计算，仅调整已接入来源的更新频率。改变参考范围后，后续回复使用新的来源；旧范围的聊天不自动提供给模型。')):null) : null,
        context?.initialized&&!sourcesOpen&&!findOpen&&!roomPanel&&!discussionOpen&&!workOpen&&!appearance&&!clearConfirm&&!retryConfirm
          ?h(ChatRelatedSessions,{context,busy:roomBusy||contextState.busy,action:contextState.action,minimize,detailsRef:updatesPanel,input}):null,
        appearance ? h('section', { className: 'dsh-persona-chat-appearance','aria-label':'聊天室设置' },
          h('div',{className:'dsh-persona-chat-settings-heading'},h('strong',null,'聊天室设置'),h('button',{type:'button',onClick:closeAppearance},'收起设置')),
          h('div',{className:'dsh-persona-chat-settings-body'},
            h('fieldset',{className:'dsh-persona-chat-themes'},h('legend',null,'主题色'),
              h('div',{className:'dsh-persona-chat-swatches'},...CHAT_THEMES.map(option=>
                h('label',{key:option.id,style:{'--swatch':option.color}},
                  h('input',{type:'radio',name:'dsh-persona-chat-theme',value:option.id,checked:option.id===theme.id,onChange:()=>chooseTheme(option)}),option.name))),
              themeNotice?h('small',{role:'status'},themeNotice):null),
            h(ChatThinkingControls,{visible:!minimized,roomId:explicitRoomId,routeKey:context?.primarySessionId??fixedSessionId}),
            h('div',{className:'dsh-persona-chat-settings-appearance'},h(ChatUserSettings)))) : null,
        discussionOpen&&roomReady?h(RoomReferencesPanel,{key:discussion.nonce,visible:true,inline:discussion,
          onClose:closeDiscussion,onDraft:()=>openHeaderPanel(()=>setWorkOpen('discussion')),onSaved:()=>void load(undefined,true)}):null,
        workOpen&&explicitRoomId?h(WorkDraftPanel,{key:explicitRoomId,fromDiscussion:workOpen==='discussion',roomId:explicitRoomId,scopeKey:quoteScope,generation:data?.room?.generation,
          primarySource:context?.sources?.find(source=>source.sessionId===context.primarySessionId),
          referenceRevision:data?.room?.referenceRevision??0,discussionRevision:data?.room?.discussion?.revision??0,onClose:closeWorkDraft,onMinimize:minimize}):null,
        roomPanel,
        remember&&data?.memoryEnabled&&remember.roomId===explicitRoomId&&remember.scopeKey===quoteScope&&remember.generation===data?.room?.generation&&remember.referenceRevision===(data.room.referenceRevision??0)&&groups.some(g=>g.id===remember.head.messageId)?h(remember.saved?ChatPartBookmarks:RememberChatPart,{...remember,key:JSON.stringify([remember.head.messageId,remember.part.id]),room:data.room,contacts:data.contacts,
          dismissButton:rememberDismiss,onAdd:()=>setRemember({...remember,saved:false}),
          onClose:message=>{
            setRemember(null);(remember.button?.isConnected?remember.button:input.current)?.focus({preventScroll:true});
            if(message)showMemoryReceipt(remember.part,message);
          }}):null,
        clearConfirm ? h('div', { className: 'dsh-persona-chat-info' }, explicitRoomId?'清空这个聊天室的记录？成员、参考来源和长期记忆仍保留。':'清空这个角色的聊天？已保存偏好仍保留。',
          h('button', { type: 'button', disabled: busy, onClick: () => act({ action: 'clear', revision: data.room?.revision ?? 0 }) }, '确认清空聊天'),
          h('button', { type: 'button', onClick: () => setClearConfirm(false) }, '取消清空')) : null,
        info ? h('div', { className: 'dsh-persona-chat-info', role: 'status', 'aria-live': 'polite' }, info,
          h('button', { type: 'button', onClick: () => { setInfo(''); void load(); } }, '刷新')) : null,
        syncDelayed?h('div',{className:'dsh-persona-chat-info',role:'status'},'连接暂时中断，正在重新读取回复…'):null,
        contact?.archived ? h('div', { className: 'dsh-persona-chat-info' }, explicitRoomId?'这位角色已移除，请选择其他回复对象，或在成员管理中加入新角色。原有聊天保留。':'角色已移除，可以查看或清空历史记录。') : null,
        h('div', { className: 'dsh-persona-chat-thread-wrap' }, h('div', { className: 'dsh-persona-chat-thread', ref: thread, 'aria-label': '聊天消息', 'data-following':!scrolledUp,onScroll:onThreadScroll }, turns.length === 0 && queuedInputs.length === 0 ? h('div', { className: 'dsh-persona-chat-empty' },
          explicitRoomId?h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts}):avatar(persona, contact?.name),
          h('strong', null, roomReady ? data?.room?.targetPersonaIds.length!==1?'和大家聊点什么吧':`和${contact?.name ?? '这位角色'}聊点什么吧` : '正在读取聊天记录…'),
          h('p', null, explicitRoomId&&data?.room?.memberIds.length>1?'不点名时发给房间，也可以在下方 @ 想先听的人。':'从一个想法，或今天的小事开始。')) : null,
          h('div',{className:'dsh-persona-chat-thread-content',ref:threadContent},...groups.map((group,groupIndex)=>h('div',{key:group.id,'data-chat-message':group.id},
            h('div',{'data-chat-user-head':group.head.id},
            (groupIndex === 0 || group.head.at - groups[groupIndex-1].head.at > 300000 || chatDateBoundary(group.head.at,groups[groupIndex-1].head.at)) ? h(ChatMessageTime,{at:group.head.at,now:chatNow}) : null,
            group.parts.map((part,partIndex)=>{
              const inScope=explicitRoomId&&(group.head.scopeKey??group.head.contextKey??null)===quoteScope;
              const memoryContent=inScope&&data.memoryEnabled&&explicitMemoryContent(part.text);
              return h(React.Fragment,{key:part.id},h('div', { className: 'dsh-persona-chat-message', 'data-user': 'true','data-chat-user-part':part.id,
              'data-arriving':group.id===latestMessage&&(group.head.status==='pending'||chatAnimatedAttempts.has(group.head.attemptId))||undefined },
              h(UserChatAvatar, { profile: data.userProfile, accountUrl: accountAvatar, className: 'dsh-persona-chat-avatar' }), h('div', { className: 'dsh-persona-chat-bubble' },
                explicitRoomId&&(group.head.memberIdsAtSend?.length>1||group.head.recipients.length>1)?h('small',{className:'dsh-persona-chat-mentions'},group.head.recipients.map(p=>'@'+p.name).join(' ')):null,
                partIndex===0&&group.head.quote?h(ChatQuotedMessage,{quote:group.head.quote,available:!!chatQuotedSource(data.room,group.head.quote.ref,quoteScope),onJump:()=>jumpQuote(group.head.quote.ref)}):null,h('span',{'data-chat-find-body':''},part.text),
                h(ChatImages,{images:part.images,roomId:data.room?.id,generation:data.room?.generation??0})),
              inScope?h(React.Fragment,null,
                h(ChatMessageAction,{label:'引用我的消息',title:'引用这句',onClick:()=>chooseQuote(group.head,null,part.text,part.id)}),
                part.text?h(ChatMessageAction,{discussion:true,label:'记为候选 · 我的消息',title:'记为候选',onClick:()=>openDiscussion(messageRef(group.head,null,part.id))}):null,
                part.text&&data.memoryEnabled?h(ChatMessageAction,{remember:true,saved:data.bookmarkCounts?.[part.id]>0,
                  label:data.bookmarkCounts?.[part.id]>0?'查看这句的记忆':'记住我的这句',title:data.bookmarkCounts?.[part.id]>0?'查看这句保存的 '+data.bookmarkCounts[part.id]+' 条记忆':'记住这句',
                  onClick:e=>{setMemoryReceipt(null);setRemember({part,head:group.head,saved:data.bookmarkCounts?.[part.id]>0,roomId:explicitRoomId,scopeKey:quoteScope,generation:data.room.generation,referenceRevision:data.room.referenceRevision??0,button:e.currentTarget});}}):null):null),
              memoryReceipt?.partId===part.id && memoryReceipt.roomId===explicitRoomId && memoryReceipt.generation===data.room.generation && memoryReceipt.scopeKey===quoteScope
                ? h('div',{className:'dsh-persona-chat-turn-state',role:'status'},memoryReceipt.message) : null,
              memoryContent?h(ExplicitChatMemory,{key:JSON.stringify([data.instanceId,data.room.generation,data.room.referenceRevision,quoteScope]),room:data.room,contacts:data.contacts,
                head:group.head,part,content:memoryContent,scopeKey:quoteScope,saved:data.bookmarkCounts?.[part.id]>0,onSaved:message=>showMemoryReceipt(part,message)}):null);})),
            ...group.responses.map(turn=>h('div',{key:turn.id,'data-chat-turn':turn.id},
            h(ChatTurnReply,{key:turn.attemptId,turn,instance:data.instanceId,roomId:explicitRoomId,running:data.running,
              held:responseHeld(turn),latest:turn.messageId===latestMessage,onPresented:afterPresentation,onSilent:rememberSilence,
              started:data.activeAttemptIds?.includes(turn.attemptId),
              onFinish:()=>{if(live.current&&!busyRef.current&&document.visibilityState!=='hidden')void load(undefined,true);},
              showSpeaker:!!explicitRoomId&&(data.room.memberIds.length>1||turn.recipientId!==persona),
              onDiscuss:(turn,index)=>openDiscussion(messageRef(turn,index)),
              onQuote:explicitRoomId&&(turn.scopeKey??turn.contextKey??null)===quoteScope?chooseQuote:undefined,
              openScope:replyScope,setOpenScope:setReplyScope,replyDismiss,
              memoryRoom:explicitRoomId&&turn.status==='ready'&&data.personalCounts?.[turn.attemptId]&&(turn.scopeKey??turn.contextKey??null)===quoteScope?data.room:null,memoryRevision:data.memoryRevision,
              avatar:()=>avatar(turn.recipientId??persona,turn.speakerName),
              colorStyle:chatPalette.style(bubbleColors.get(turn.recipientId??persona))}),
            !responseHeld(turn)&&turn.status !== 'ready' && !(turn.status === 'pending' && data.running)
              && !(turn.status==='interrupted'&&turn.messageId!==latestMessage&&['reaction','followup'].includes(turn.phase)) ? h('div', { className: 'dsh-persona-chat-turn-state', role: 'status', 'aria-live': 'polite' },
              explicitRoomId&&(data.room.memberIds.length>1||turn.recipients.length>1||turn.phase==='reaction')?h('strong',null,turn.speakerName+' · '):null,
              h('span',null,chatReplyStateText(turn, data.running)),
              turn.messageId === turns.at(-1)?.messageId && !pending
                &&(!explicitRoomId||data.room.memberIds.includes(turn.recipientId)&&!data.contacts.find(p=>p.id===turn.recipientId)?.archived)
                ? h('button', { type: 'button', disabled: busy || roomBusy || contextState.busy || !ready || !data.modelReady,
                  title:turn.directedPlanId?'只重试 '+turn.speakerName+' 的这条回复，其他已完成回复保留。':'从 '+turn.speakerName+' 开始重试；后续接话会重新生成，前面的回复保留。',onClick:e=>{retryButton.current=e.currentTarget;void retry(turn);} },
                  !turn.directedPlanId&&group.responses.indexOf(turn)<group.responses.length-1?'从这里重试':'重试回复') : null) : null)))),
          ...queuedInputs.map(batch=>h('div',{key:'input-'+batch.id,'data-chat-user-head':batch.id,'data-queued-input':batch.id,role:'group','aria-label':'待回应的消息'},
            ...batch.parts.map((part,partIndex)=>h('div',{key:part.id,className:'dsh-persona-chat-message','data-user':'true','data-chat-user-part':part.id},
              h(UserChatAvatar,{profile:data.userProfile,accountUrl:accountAvatar,className:'dsh-persona-chat-avatar'}),
              h('div',{className:'dsh-persona-chat-bubble'},batch.recipients?.length?h('small',{className:'dsh-persona-chat-mentions'},batch.recipients.map(person=>'@'+person.name).join(' ')):null,
                partIndex===0&&batch.quote?.ref&&typeof batch.quote.text==='string'?h(ChatQuotedMessage,{quote:batch.quote,available:!!chatQuotedSource(data.room,batch.quote.ref,quoteScope),onJump:()=>jumpQuote(batch.quote.ref)}):null,h('span',{'data-chat-find-body':''},part.text),
                h(ChatImages,{images:part.images,roomId:data.room?.id,generation:data.room?.generation??0})))),
            h('div',{className:'dsh-persona-chat-input-state',role:'status','aria-live':'polite'},batch.status==='failed'
              ?h(React.Fragment,null,h('span',null,'这几条暂时没接上，原话已保留。'),
                h('button',{type:'button',disabled:busy||roomBusy||!ready,'aria-label':'重试这组消息',onClick:()=>act({action:'retry-input',requestId:batch.id})},'重试'),
                h('button',{type:'button',disabled:busy||roomBusy||!ready,'aria-label':'取消这组消息',onClick:()=>act({action:'cancel-input',requestId:batch.id})},'取消'))
              :batch.status==='sending'?'正在接上这几句…':'等待回应'))))),
        scrolledUp&&(turns.length||queuedInputs.length)?h('button',{type:'button',className:'dsh-persona-chat-jump',onClick:()=>followLatest(true)},newReplies?newReplies+' 条新回复 · 回到最新消息':'回到最新消息'):null),
        !explicitRoomId&&pending&&(data.roundPhase==='preparing'||barrier<0)?h('div',{role:'status',style:{fontSize:11,color:'var(--chat-muted)',padding:'0 12px 6px'}},data.roundPhase==='preparing'?'正在接上这句话…':data.roundPhase==='listening'?'大家在听…':'等待回应'):null,
        h(ChatSupportStatus,{tasks:(data?.supportTasks??[]).filter(t=>t.messageId===(data?.roundMessageId??turns.at(-1)?.messageId)),minimized,onStop:jobId=>act({action:'cancel-support',jobId})}),
        directorIssue&&!data?.activeAttemptIds?.length?h('div',{className:'dsh-persona-chat-info',role:'status','aria-live':'polite',style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'4px 8px'}},
          h('span',null,directorAnswered?'后续接话暂未继续':'暂时没接上，原话已保留'),h('small',{style:{color:'var(--chat-muted)'}},directorIssueReason),
          h('button',{type:'button',disabled:busy||roomBusy||contextState.busy||!ready||!data.modelReady,title:'重新判断接话安排',
            onClick:()=>act({action:'retry-director',messageId:directorIssue.messageId})},directorAnswered?'继续接话':'重试回应')):null,
        !explicitRoomId?h(SlowChatStatus,{data,minimized}):null,
        retryConfirm ? h('div', { className: 'dsh-persona-chat-info', role: 'status' },
          '参考来源与这条消息发送时不同。按当前来源重试同一句话？旧范围的聊天不会带入，用户消息不会重复。',
          h('button', { type: 'button', disabled: busy || contextState.busy, onClick: () => void retry(retryConfirm, true) }, '按当前来源重试'),
          h('button', { type: 'button', onClick: () => setRetryConfirm(null) }, '暂不重试')) : null,
        h('div', { className: 'dsh-persona-chat-compose','data-image-dragging':imageDragging||undefined,style:supportOpen?{maxHeight:'calc(100% - 100px)',overflowY:'auto'}:undefined,
          onPasteCapture:event=>{const files=chatTransferImages(event.clipboardData);if(files.length){event.stopPropagation();if(!event.clipboardData.getData('text/plain'))event.preventDefault();void addImages(files);}} },
          imageDragging?h('span',{className:'dsh-persona-chat-drop-hint',role:'status'},'松开以添加图片'):null,
          h('input',{ref:imageInput,type:'file',hidden:true,multiple:true,accept:'image/png,image/jpeg,image/webp,image/gif','aria-label':'选择聊天图片',
            onChange:event=>{const files=Array.from(event.target.files??[]);event.target.value='';void addImages(files);}}),
          images.length?h('div',{className:'dsh-persona-chat-image-drafts','aria-label':'待发送图片'},...images.map((image,index)=>
            h('div',{key:image.id},h('img',{src:'data:'+image.mediaType+';base64,'+image.data,alt:image.name||'待发图片 '+(index+1)}),
              h('button',{type:'button',disabled:imageBusy||busy,'aria-label':'移除图片 '+(index+1),title:'移除图片',onClick:()=>removeImage(image.id)},'×')))):null,
          imageInfo?h('div',{className:'dsh-persona-chat-image-note',role:'status'},imageInfo,
            images.length&&draft.text.trim()?h('button',{type:'button',disabled:imageBusy||busy,onClick:()=>void send(true)},'仅发送文字'):null):null,
          explicitRoomId&&data?.room?.memberIds.length>1?h('div',{className:'dsh-persona-chat-participants'},
            h(RoomRecipient,{contacts:data?.contacts??[],memberIds:data?.room?.memberIds??[],value:data.room.targetPersonaIds,disabled:busy||roomBusy||!data,activityData,
              onChange:ids=>act({action:'update',targetPersonaIds:ids,configRevision:data.room.configRevision},'chat-rooms')})):null,
          draft.quote?h(ChatQuotedMessage,{quote:draft.quote,available:quoteAvailable,draft:true,onCancel:cancelQuote,onJump:()=>jumpQuote(draft.quote.ref)}):null,
          suggestMode ? h('div', { className: 'dsh-persona-chat-suggest' }, h('div', { className: 'dsh-persona-chat-suggest-head' },
            h('small',null,'点选参考后，可修改再发送。'),
            h('button', { type: 'button', onClick: generateSuggestions, disabled: suggestBusy || busy || !ready || pending || queueWaiting || contact?.archived
              || !data?.modelReady || (!draft.text.trim() && !turns.length) }, suggestBusy ? '正在生成…' : '生成参考')),
            suggestInfo ? h('small', { role: 'status', 'aria-live': 'polite' }, suggestInfo) : null,
            h('div', { className: 'dsh-persona-chat-suggestions', 'aria-label': '参考快捷回复' }, ...suggestions.map((text, index) =>
              h('button', { type: 'button', key: index, onClick: () => {
                const next = { ...draft,text, requestId: chatNonce() }; saveChatDraft(draftScope, next); setDraft(next); input.current?.focus(); setSuggestInfo('已填入，可修改后发送。');
              } }, text)))) : null,
          supportOpen?h(ChatSupportMenu,{id:supportMenuId.current,capabilities:data?.supportCapabilities,disabled:busy||roomBusy||!ready,busy:supportSaving,notice:supportNotice,onToggle:toggleSupport,onInsert:insertSupportRequest,onClose:()=>{setSupportOpen(false);supportButton.current?.focus();}}):null,
          h('textarea', { id:'dsh-persona-chat-input', ref: input, value: draft.text, maxLength: 4000, rows:2,
          'aria-label': '发送给角色的消息', title:'Enter 发送 · Shift+Enter 换行', placeholder: contact?.archived ? '这位角色已移除' : '说点什么…', disabled: !roomReady, readOnly: contact?.archived === true,
          onSelect:()=>{if(explicitRoomId)updateChatUi(explicitRoomId,{selection:{start:input.current?.selectionStart??0,end:input.current?.selectionEnd??0}});},
          onChange: (event) => edit(event.target.value), onKeyDown: (event) => {
            if (explicitRoomId && ready && ['ArrowUp','ArrowDown'].includes(event.key) && !event.nativeEvent?.isComposing && event.keyCode!==229
              && !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && !draft.quote && !images.length && !supportOpen && !imageBusy
              && !busy && !roomBusy && !contact?.archived && event.target.selectionStart===event.target.selectionEnd) {
              const scope=JSON.stringify([data.instanceId,explicitRoomId,quoteScope,data.room.generation]);
              const rows=chatInputHistory(groups,queuedInputs,quoteScope);
              const cursor=historyCursor.current;
              const index=!draft.text?-1:cursor?.scope===scope&&cursor.requestId===draft.requestId?rows.findIndex(part=>part.id===cursor.id):-1;
              const caret=event.target.selectionStart;
              const boundary=event.key==='ArrowUp'?!draft.text.slice(0,caret).includes('\n'):!draft.text.slice(caret).includes('\n');
              if (boundary && (!draft.text || index>=0) && (event.key==='ArrowUp'||index>=0)) {
                const position=index+(event.key==='ArrowUp'?1:-1);
                if (position<rows.length) {
                  event.preventDefault();
                  const next={...draft,text:rows[position]?.text??'',requestId:chatNonce()};
                  historyCursor.current=position<0?null:{scope,id:rows[position].id,requestId:next.requestId};
                  resetSuggestions();saveChatDraft(draftScope,next);setDraft(next);return;
                }
              }
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing && event.keyCode !== 229) { event.preventDefault(); void send(); }
          } }),
          !data?.modelReady && ready ? h('p', { style: { fontSize: '11px', margin: '0 0 7px' } }, '请先在插件设置中选择聊天室或转述模型。') : null,
          h('div', { className: 'dsh-persona-chat-compose-row' },
            h('div', { className: 'dsh-persona-chat-compose-tools' },
            explicitRoomId?h('button',{type:'button',disabled:!ready||busy||imageBusy||data?.imagesAvailable===false||images.length>=3,title:data?.imagesAvailable===false?'当前宿主没有图片附件服务':'添加图片，也可粘贴截图或拖入','aria-label':'添加图片',onClick:()=>imageInput.current?.click()},'图片'):null,
            explicitRoomId?h('button',{type:'button',ref:supportButton,'aria-label':'聊天室子代理','aria-expanded':supportOpen,'aria-controls':supportMenuId.current,title:'调查资料、深入推演和整理工作参考',onClick:()=>{setSupportOpen(!supportOpen);setSupportNotice('');}},'子代理'):null,
            summaryAvailable?h('label',{title:'仅整理下一条消息用到的工作会话原文'},h('input',{
              type:'checkbox',checked:draft.summaryScope===summaryScope,disabled:!ready||imageBusy||contextState.busy,'aria-label':'本条整理工作参考',onChange:event=>{
                const next={...draft,summaryScope:event.target.checked?summaryScope:undefined,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);
              }}),h('span',{className:'dsh-persona-chat-compose-full'},'整理工作参考'),h('span',{className:'dsh-persona-chat-compose-short'},'整理参考')):null,
            h('label', {title:'快捷回复参考'}, h('input', { type: 'checkbox', checked: suggestMode, 'aria-label': '快捷回复参考', onChange: (event) => setSuggestMode(event.target.checked) }),
              h('span',{className:'dsh-persona-chat-compose-full'},'快捷回复参考'),h('span',{className:'dsh-persona-chat-compose-short'},'回复参考'))),
            h('div', { className: 'dsh-persona-chat-compose-actions' },
            h('small', {title:'Enter 发送 · Shift+Enter 换行'}, 'Enter 发送'),
            h('button', {type:'button',className:'dsh-persona-chat-compose-expand','aria-label':composeExpanded?'收起输入框':'展开输入框',
              title:composeExpanded?'收起输入框':'展开输入框','aria-expanded':composeExpanded,'aria-controls':'dsh-persona-chat-input',
              onClick:()=>{if(explicitRoomId)chatRoomLayout.composeExpanded=!composeExpanded;setComposeExpanded(!composeExpanded);input.current?.focus({preventScroll:true});}},h(ChatExpandIcon,{expanded:composeExpanded})),
            stopTurn && !((data.canQueue||data.canYield)&&(draft.text.trim()||images.length)) ? h('button', { type: 'button', disabled: busy, onClick: () => {
              void act({ action: 'cancel', id: stopTurn.id, attemptId: stopTurn.attemptId,messageId:stopTurn.messageId,roundId:data.roundId,
                attempts:turns.filter(t=>t.messageId===stopTurn.messageId&&t.status==='pending').map(t=>({id:t.id,attemptId:t.attemptId})) });
            } }, data.roundPhase==='listening'?'停止接话':'停止回复') : h('button', { type: 'button', 'data-primary': '', disabled: !quoteAvailable || (pending&&!data.canQueue&&!data.canYield) || busy || imageBusy || roomBusy || contextState.busy || !ready || (!draft.text.trim()&&!images.length) || contact?.archived || !data?.modelReady,
              title:data?.canQueue&&draft.text.trim()?'发送后先保留这几句，再一起回应':data?.canYield&&draft.text.trim()?'发送新消息，结束本轮接话':undefined,
              onClick:()=>void send() }, pending&&!data.canQueue&&!data.canYield ? (data.roundPhase==='preparing'?'正在确认…':'同步中…') : busy||imageBusy ? '发送中…' : '发送')))));
      // The workspace already has a dedicated body root; another portal would remount the loaded window.
      return view;
    }

    // Use the configured DSH service only. A capability read never starts speech.
    function ReportBriefSpeech({ source, answer }) {
      const [provider, setProvider] = React.useState(null);
      const [phase, setPhase] = React.useState('idle');
      const playback = React.useRef(null);
      const lookup = React.useRef(null);
      function release() {
        lookup.current?.abort();
        lookup.current = null;
        const job = playback.current;
        if (!job) return;
        playback.current = null;
        job.abort.abort();
        try { job.node?.stop(); } catch { /* already ended */ }
        void job.audio.close().catch(() => {});
      }
      async function readVoice(confirm) {
        if (lookup.current || playback.current) return;
        const abort = lookup.current = new AbortController();
        if (confirm) setPhase('checking');
        try {
          const response = await fetch(ROUTE + '/report-speech', { signal: abort.signal, cache:'no-store' });
          const next = response.ok && (await response.json())?.provider;
          if (abort.signal.aborted) return;
          if (!(next?.maxCharacters >= answer.result.summary.text.length)) throw Error();
          setProvider(next);
          if (confirm) setPhase('confirm');
        } catch {
          if (confirm && !abort.signal.aborted) setPhase('error');
        } finally {
          if (lookup.current === abort) lookup.current = null;
        }
      }
      useLayoutEffect(() => {
        if (typeof window.AudioContext !== 'function') return;
        void readVoice(false);
        return release;
      }, []);
      async function play() {
        if (playback.current) return;
        let job;
        try {
          job = { abort: new AbortController(), audio: new window.AudioContext() };
          playback.current = job;
          setPhase('loading');
          await job.audio.resume();
          if (playback.current !== job) return;
          const response = await fetch(ROUTE + '/report-speech', {
            method: 'POST', headers: { 'content-type': 'application/json' }, signal: job.abort.signal,
            body: JSON.stringify({ sessionId:source.sessionId, seq:source.seq, sourceHash:source.hash, requestId:answer.revision, provider }),
          });
          if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream') throw Error();
          const data = new DataView(await response.arrayBuffer());
          if (playback.current !== job) return;
          const buffer = job.audio.createBuffer(1, data.byteLength / 2, provider.sampleRate);
          const samples = buffer.getChannelData(0);
          for (let i = 0; i < samples.length; i++) samples[i] = data.getInt16(i * 2, true) / 32768;
          const node = job.node = job.audio.createBufferSource();
          node.buffer = buffer;
          node.connect(job.audio.destination);
          node.onended = () => { if (playback.current === job) stop(); };
          node.start();
          setPhase('playing');
        } catch {
          if (!job || playback.current === job) { release(); setPhase('error'); }
        }
      }
      function stop() { release(); setPhase('idle'); }
      if (!provider) return null;
      if (phase === 'confirm') return h('div', { className:'rr-ex-item' },
        h('p', null, '只将上方简答交给 ' + provider.name + '（' + (provider.location === 'cloud' ? '云端，可能收费' : '本地') +
          '），使用声音「' + provider.voice + '」。停止后已产生的用量可能仍会计费。'),
        h('div', { className:'rr-ex-row' },
          h('button', { type:'button', onClick:play }, '确认朗读'),
          h('button', { type:'button', onClick:stop }, '取消朗读')));
      const busy = phase === 'playing' || phase === 'loading' || phase === 'checking';
      return h('div', { className:'rr-ex-row' },
        h('button', { type:'button', onClick:busy ? stop : () => readVoice(true) }, busy ? '停止朗读' : '朗读简答'),
        h('small', { role:'status' }, phase === 'checking' ? '正在核对语音设置…' : phase === 'loading' ? '正在合成…'
          : phase === 'error' ? '朗读暂不可用，请核对 DSH 语音设置。' : ''));
    }
    const EXPLANATION_NOTICE_KEY = 'dsh-persona-shell:explanation-notice:v1';
    const REPORT_EXPLANATION_CSS = `
      .dsh-report-reading .rr-document p[data-explain-ref]{position:relative}
      .dsh-report-reading .rr-document button.rr-ex-point{position:absolute;inset-inline-end:-26px;top:0;border:0;border-radius:6px;padding:0;background:transparent;color:var(--rr-accent);width:26px;height:28px;font:600 14px/1 system-ui;cursor:pointer;opacity:0}
      .dsh-report-reading .rr-ex-point:before{content:'?'}
      .dsh-report-reading .rr-document :is(p,.rr-readable-passage):hover>.rr-ex-point,.dsh-report-reading .rr-document button.rr-ex-point:focus-visible{opacity:1;background:var(--rr-soft)}
      .dsh-report-reading .rr-ex{max-width:740px;margin:auto;color:var(--rr-ink);font-size:14px;line-height:1.8;overflow-wrap:anywhere}
      .dsh-report-reading .rr-ex :is(p,h2,h3){margin:0}
      .dsh-report-reading .rr-ex h2{font-size:18px;line-height:1.5}
      .dsh-report-reading .rr-ex h3{font-size:13px;font-weight:600;color:var(--rr-accent)}
      .dsh-report-reading .rr-ex button{font-size:12px}
      .dsh-report-reading .rr-ex-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;justify-content:space-between;font-size:12px}
      .dsh-report-reading .rr-ex-scope{display:flex;align-items:center;gap:10px;flex:1 1 210px;min-width:0;white-space:nowrap}
      .dsh-report-reading .rr-ex :is(select,textarea){font:inherit;box-sizing:border-box;border:1px solid var(--rr-border);color:var(--rr-ink);background:var(--rr-bg);padding:6px 8px;border-radius:7px}
      .dsh-report-reading .rr-ex select{min-width:0;max-width:365px;flex:1;text-overflow:ellipsis}
      .dsh-report-reading .rr-ex textarea{display:block;width:100%;min-height:65px;resize:vertical;font-size:14px;line-height:1.6}
      .dsh-report-reading .rr-ex summary{cursor:pointer;padding-block:5px;color:var(--rr-accent);font-size:12px}
      .dsh-report-reading .rr-ex-selected,.dsh-report-reading .rr-ex-ask{margin-top:8px}
      .dsh-report-reading .rr-ex-generate{margin:8px 0 19px;border-bottom:1px solid var(--rr-border);padding-bottom:16px}
      .dsh-report-reading .rr-ex-generate span{flex:1 1 155px}
      .dsh-report-reading .rr-ex-muted,.dsh-report-reading .rr-ex .rr-ex-question{color:var(--rr-muted);font-size:12px}
      .dsh-report-reading .rr-ex-result,.dsh-report-reading .rr-ex .rr-ex-question{margin-bottom:10px}
      .dsh-report-reading .rr-ex-text,.dsh-report-reading .rr-ex-question{white-space:pre-wrap;overflow-wrap:anywhere}
      .dsh-report-reading .rr-ex-item{margin-bottom:15px}
      .dsh-report-reading .rr-ex-item[data-tone]{padding-inline-start:13px;border-inline-start:3px solid var(--rr-accent)}
      .dsh-report-reading .rr-ex-item[data-tone=limit]{border-inline-start-color:var(--rr-risk)}
      .dsh-report-reading .rr-ex-item[data-tone=limit] h3{color:var(--rr-risk)}
      .dsh-report-reading .rr-ex-quote,.dsh-report-reading .rr-ex .rr-ex-example,.dsh-report-reading .rr-ex-selected .rr-ex-text{margin:5px 0 10px;padding:10px 13px;background:var(--rr-soft);border-radius:8px;font-size:13px}
      .dsh-report-reading .rr-ex-quote .rr-ex-row{margin-bottom:6px;justify-content:flex-start;color:var(--rr-muted)}
      .dsh-report-reading .rr-ex-quote .rr-ex-row span{margin-inline-end:auto}
      .dsh-report-reading .rr-ex .rr-ex-more{border-top:1px solid var(--rr-border);padding-block:6px}
      .dsh-report-reading .rr-ex-more>summary{color:var(--rr-ink);font-size:14px;font-weight:500}
      .dsh-report-reading .rr-ex-more>summary span{margin-inline-end:12px}
      .dsh-report-reading .rr-ex p.rr-ex-muted{margin:14px 0}
      .dsh-report-reading .rr-ex-item[data-tone=limit]>summary{color:var(--rr-risk)}
      @media (hover:none),(pointer:coarse){.dsh-report-reading .rr-document button.rr-ex-point{opacity:.7}}
      @media (max-width:600px){
        .dsh-report-reading .rr-document{padding-inline-end:11px;box-sizing:border-box}
        .dsh-report-reading .rr-reading-mode button{padding-inline:5px}
      }
      @media (max-width:355px){
        .dsh-report-reading .rr-reading-mode{width:100%}
        .dsh-report-reading .rr-reading-mode button{padding-inline:1px}
      }
      @container dsh-floating-report (max-width:586px){
        .dsh-report-reading .rr-document{padding-inline-end:11px;box-sizing:border-box}
        .dsh-report-reading .rr-reading-mode button{padding-inline:5px}
      }
      @container dsh-floating-report (max-width:340px){
        .dsh-report-reading .rr-reading-mode{width:100%}
        .dsh-report-reading .rr-reading-mode button{padding-inline:1px}
      }
    `;
    const EXPLANATION_ACTIONS = { confirm: '需要你确认或操作', suggestion: '报告建议', assistant: '由助手继续' };
    const explanationItems = result => [result.summary, ...result.limits, ...result.actions, ...result.terms, ...result.questions];

    function validExplanation(value, source, ref) {
      if (value?.schemaVersion !== 4 || !['limits','actions','terms','questions'].every(name => Array.isArray(value[name]))) return false;
      const ids = new Set(source.blocks.map(block => block.id));
      const text = v => typeof v === 'string' && !!v.trim();
      return explanationItems(value).every(item => text(item?.text) && Array.isArray(item.refs) && item.refs.length
        && item.refs.every(id => ids.has(id)) && (item.example === undefined || text(item.example)))
        && (!ref || value.summary.refs.includes(ref))
        && value.actions.every(item => typeof item.kind === 'string' && Object.hasOwn(EXPLANATION_ACTIONS, item.kind))
        && value.terms.every(item => text(item.term)) && value.questions.every(item => text(item.question));
    }

    const explanationShortcuts = [
      ['换个例子', '请用一个日常生活中的例子解释这段，说明哪些只是类比。'],
      ['从头讲步骤', '请按顺序从头讲这段涉及的步骤，区分已做和待做，原文没写的步骤不要补。'],
    ];
    const answerKey = ({ hash, focusRef, question, previousQuestion, detail }) =>
      JSON.stringify([hash, focusRef || '', question || '', previousQuestion || '', !!detail]);

    function useReportExplanation(source, active, blocked, minimized) {
      const [saved, setFull] = React.useState(null), [answers, setAnswers] = React.useState(new Map());
      const drafts = React.useRef(new Map());
      const [selectedKey, setSelectedKey] = React.useState(''), [previous, setPrevious] = React.useState('');
      const [ref, setRef] = React.useState(''), [draft, setDraft] = React.useState('');
      const [notice, setNotice] = React.useState(null), [retry, setRetry] = React.useState(null);
      const [info, setInfo] = React.useState(''), [issue, setIssue] = React.useState(null);
      const [following, setFollowing] = React.useState(false);
      const [phase, setPhase] = React.useState('');
      const pending = React.useRef(null), loadedHash = React.useRef(null);
      const busy = phase === 'generate' || phase === 'stopping';
      // Never render a previous report's answer, even during the render before
      // the source-change effect runs. Block IDs are reused across reports.
      const full = saved?.hash === source?.hash ? saved : null;
      const history = [...answers.values()].reverse().filter(answer => answer.hash === source?.hash);
      const temporary = history.find(answer => answer.key === selectedKey && answer.focusRef === ref);
      const alternate = temporary && answers.get(answerKey({ ...temporary, detail: !temporary.detail }));
      const current = temporary ?? (!ref ? full : null);
      const disabled = !!phase || blocked;

      function clearStatus() {
        setNotice(null);
        setRetry(null);
        setInfo('');
        setIssue(null);
      }
      function select(blockId, answer) {
        if (pending.current?.requestId) return;
        clearStatus();
        const latest = answer ?? history.find(item => item.focusRef === blockId);
        setRef(blockId);
        setSelectedKey(latest?.key ?? '');
        if (answer) drafts.current.delete(blockId);
        setPrevious(drafts.current.has(blockId) ? '' : latest?.previousQuestion ?? '');
        setFollowing(false);
        setDraft(drafts.current.get(blockId) ?? latest?.question ?? '');
      }
      function resetFull() {
        drafts.current.delete('');
        setRef('');
        setDraft('');
        setSelectedKey('');
        setPrevious('');
        setFollowing(false);
        clearStatus();
      }
      function cancelRequest(job) {
        return actionRequest('report-visualization', { ...job.ids, action: 'cancel', requestId: job.requestId });
      }
      function dispose() {
        const job = pending.current;
        pending.current = null;
        job?.untrack?.();
        job?.abort.abort();
        if (job?.requestId && !job.stopping) void cancelRequest(job).catch(() => {});
      }
      useLayoutEffect(() => {
        loadedHash.current = null;
        drafts.current.clear();
        setFollowing(false);
        setSelectedKey('');
        setPrevious('');
        clearStatus();
        setPhase('');
        setFull(null);
        setRef('');
        setDraft('');
        setAnswers(new Map());
        return dispose;
      }, [source?.hash]);
      React.useEffect(() => { if (minimized || !active) setNotice(null); }, [minimized, active]);

      async function stop() {
        const job = pending.current;
        if (!job?.requestId || job.stopping) return;
        job.stopping = true;
        setPhase('stopping');
        setInfo('正在请求停止…');
        try {
          const { ok, value } = await cancelRequest(job);
          if (pending.current !== job) return;
          if (!ok) throw Error();
          if (value?.outcome === 'saving') { setInfo('解释正在保存，完成后会显示结果。'); return false; }
          return true;
        } catch {
          if (pending.current !== job) return;
          job.stopping = false;
          setPhase('generate');
          setInfo('停止请求未送达，仍在等待本次结果。'); return false;
        }
      }
      async function run(options) {
        if (!source || pending.current || (options && (options.hash !== source.hash || blocked || !active || reportReadingRuntime.minimized))) return;
        const ids = { sessionId: source.sessionId, seq: source.seq, sourceHash: source.hash, presentation: 'explanation' };
        const job = { ids, abort: new AbortController(), requestId: options ? chatNonce() : null };
        pending.current = job;
        if (job.requestId) trackReaderJob(job, stop);
        clearStatus();
        setPhase(options ? 'generate' : 'read');
        const scoped = options && (options.focusRef || options.question);
        const url = ROUTE + '/report-visualization';
        try {
          const response = options ? await fetch(url, {
            method: 'POST', signal: job.abort.signal, headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...ids, action: 'generate', requestId: job.requestId,
              ...(options.focusRef ? { focusRef: options.focusRef } : {}),
              ...(options.question ? { question: options.question } : {}),
              ...(options.previousQuestion ? { previousQuestion: options.previousQuestion } : {}),
              ...(options.detail ? { detail: true } : {}),
              ...(options.regenerate ? { regenerate: true } : {}), ...(options.withoutThinking ? { thinking: false } : {}) }),
          }) : await fetch(url + '?session=' + encodeURIComponent(ids.sessionId) + '&seq=' + ids.seq + '&presentation=explanation',
            { signal: job.abort.signal });
          const value = await response.json();
          if (pending.current !== job) return;
          if (!response.ok) throw Object.assign(Error(value.error ?? value.reason), { issue: value.issue });
          if (value.source?.hash !== ids.sourceHash || value.source.sessionId !== ids.sessionId
            || value.source.seq !== ids.seq || value.source.text !== source.text) throw Error('report-source-changed');
          if (value.presentation !== 'explanation' || (value.result || options || value.cached !== false)
            && !validExplanation(value.result, source, options?.focusRef)) throw Error('report-invalid-output');
          const answer = { hash: ids.sourceHash, result: value.result, warnings: value.warnings, model: value.model,
            persistence: value.persistence, cached: value.cached, focusRef: value.focusRef, revision: job.requestId ?? value.generatedAt };
          if (scoped) {
            if (value.persistence !== 'temporary' || (value.focusRef ?? '') !== options.focusRef) throw Error('report-source-changed');
            const key = answerKey(options);
            setSelectedKey(key);
            setFollowing(false);
            setPrevious(options.previousQuestion ?? '');
            drafts.current.delete(options.focusRef);
            setDraft(options.question);
            setAnswers(old => {
              const next = new Map(old);
              next.delete(key);
              next.set(key, { ...answer, key, focusRef: options.focusRef, question: options.question,
                previousQuestion: options.previousQuestion, detail: options.detail });
              if (next.size > 8) next.delete(next.keys().next().value);
              return next;
            });
          } else {
            if (value.persistence === 'temporary') throw Error('report-source-changed');
            setFull(value.result ? answer : null);
            loadedHash.current = ids.sourceHash;
            if (options) resetFull();
          }
          if (job.stopping) setInfo(scoped ? '本次解释已生成。' : '本次解释已保存。');
        } catch (error) {
          if (pending.current !== job) return;
          if (options && !options.withoutThinking && error.message === 'report-thinking-unavailable') {
            setRetry({ ...options, withoutThinking: true });
            setInfo('报告阅读模型无法启用思考。你可以只为这次解释关闭思考。');
          } else setInfo(reportReadingError(error.message));
          setIssue(error.issue ?? null);
        } finally {
          job?.untrack?.();
          if (pending.current === job) {
            pending.current = null;
            setPhase('');
          }
        }
      }
      React.useEffect(() => {
        if (active && source && loadedHash.current !== source.hash) void run();
      }, [active, source?.hash]);
      function request(options) {
        if (disabled || !source || !active || notice || pending.current) return;
        if (!options && previous && !draft.trim()) return;
        const next = options ?? { hash: source.hash, focusRef: ref, question: draft.trim(), previousQuestion: previous,
          detail: temporary?.detail && temporary.question === draft.trim() && (temporary.previousQuestion ?? '') === previous,
          regenerate: !ref && !draft.trim() && !!full };
        try {
          if (localStorage.getItem(EXPLANATION_NOTICE_KEY) === readableLocalDate()) { void run(next); return; }
        } catch { /* Keep the explicit notice. */ }
        setNotice(next);
      }
      function confirm(today) {
        setNotice(null);
        if (!notice || source?.hash !== notice.hash || !active || reportReadingRuntime.minimized) return;
        if (today) try { localStorage.setItem(EXPLANATION_NOTICE_KEY, readableLocalDate()); } catch { /* Ask again next time. */ }
        void run(notice);
      }
      function edit(value, continuing = following) {
        if (!continuing) setPrevious('');
        drafts.current.delete(ref);
        drafts.current.set(ref, value);
        if (drafts.current.size > 8) drafts.current.delete(drafts.current.keys().next().value);
        setDraft(value);
        clearStatus();
      }
      function switchDetail() {
        if (alternate) select(ref, alternate);
        else if (temporary) request({ hash: source.hash, focusRef: ref, question: temporary.question,
          previousQuestion: temporary.previousQuestion, detail: !temporary.detail });
      }
      function follow(up) {
        if (!up) { select(ref, temporary); return; }
        setPrevious(temporary.question);
        setFollowing(true);
        edit('', true);
      }
      return { ref, select, resetFull, full, current, temporary, draft, setDraft: edit,
        previous, following, follow, history, alternate, switchDetail,
        busy, phase, disabled, info, issue, retry, setInfo, notice, dismiss: () => setNotice(null), confirm, request,
        stop, dispose, refresh: () => run() };
    }

    function ExplanationEvidence({ refs, context, expanded = false }) {
      const [open, setOpen] = React.useState(expanded);
      return h('details', { className: 'rr-ex-evidence', open },
        h('summary', { onClick:event=>{event.preventDefault();setOpen(value=>!value);} }, '原文依据 · ' + refs.map(id => '第 ' + id.slice(1) + ' 段').join('、')),
        open ? refs.map(id => {
          const block = context.blocks.get(id);
          return h('div', { key: id, className: 'rr-ex-quote' },
            h('div', { className: 'rr-ex-row' }, h('span', null, '原文第 ' + id.slice(1) + ' 段'),
              context.targets.has(id) ? h('button', { type: 'button', onClick: () => context.jump(id) }, '跳到原文') : null,
              context.ref !== id ? h('button', { type: 'button', disabled: context.busy, onClick: () => context.pick(id) }, '解释这段') : null),
            h('div', { className: 'rr-ex-text' }, block.text.trim()));
        }) : null);
    }

    function explanationLabel(item) {
      return item.term || item.question || EXPLANATION_ACTIONS[item.kind];
    }
    function explanationBlockLabel(block, index) {
      const raw = block.text.trim();
      const preview = block.kind === 'code' ? '代码 · ' + raw.replace(/^(?:`{3,}|~{3,})[^\n]*\n/u, '')
        : raw.replace(/^#{1,6}\s+/u, '').replace(/\*\*|__|`/gu, '').replace(/!?\[([^\]]+)\]\([^)]+\)/gu, '$1');
      return '第 ' + (index + 1) + ' 段 · ' + [...preview.replace(/\s+/gu, ' ')].slice(0, 42).join('');
    }
    function explanationCopy(value, omitted, removed) {
      const result = value.result;
      const passage = item => [explanationLabel(item), item.text, item.example && '举个例子　' + item.example,
        '依据　' + item.refs.map(id => '第 ' + id.slice(1) + ' 段').join('、')].filter(Boolean).join('\n');
      return ['通俗解释（模型生成，请对照原报告）', value.focusRef && '关注原文第 ' + value.focusRef.slice(1) + ' 段',
        value.previousQuestion && '上一问　' + value.previousQuestion,
        value.question && '关注点　' + value.question, passage(result.summary),
        result.limits.length && '限制与风险', ...result.limits.map(passage),
        ...result.actions.map(passage), result.terms.length && '背景知识', ...result.terms.map(passage),
        result.questions.length && '再讲讲', ...result.questions.map(passage),
        value.warnings?.some(note => note.code === 'explanation-uncertain') && '有些状态缺少明确依据，请核对原文。',
        removed && '部分说明未通过原文核对，已略过。',
        omitted.length && '还需核对原文　' + omitted.map(id => '第 ' + id.slice(1) + ' 段').join('、'),
      ].filter(Boolean).join('\n\n');
    }
    function ReportActionDraft({ source, item }) {
      const [message, setMessage] = React.useState('');
      const insert = () => {
        const id = source.sessionId, adapter = workInputBindings.get(id);
        const unchanged = () => id === chatForegroundSession && adapter && workInputBindings.get(id) === adapter &&
          states.get(id)?.reports?.some(r => r.final && r.available && r.seq === source.seq && r.hash === source.hash);
        if (!unchanged()) return setMessage('请回到这份报告的工作会话，核对原文和输入框。');
        const state = adapter.state;
        if (!emptyWorkInput(state)) return setMessage('输入框已有内容、附件或正在发送，未填入。');
        try {
          const span = adapter.actions.captureInsertion();
          const text = '关于定稿 #' + source.seq + ' 的「' + explanationLabel(item) + '」，请帮我核对下面这条建议的依据和影响，先不要执行。\n' + item.text;
          if (!unchanged() || !emptyWorkInput(adapter.state) || span?.start !== 0 || span.end !== 0 ||
              span.draftRev !== state.draftRev || adapter.state.draftRev !== state.draftRev ||
              adapter.actions.insertText(text, span) !== true) throw Error();
        } catch { return setMessage('工作输入框已变化或暂不可用，请核对后再试。'); }
        try { adapter.actions.persistDraft?.(); } catch { /* the insertion already succeeded */ }
        setMessage('已填入这份报告的工作输入框，尚未发送。');
      };
      return h('div', { className:'rr-ex-row' },
        h('button', { type:'button', onClick:insert, title:'只把这条解释作为待核对的问题填入本会话的空输入框，不自动发送' }, '填入工作输入框'),
        message ? h('small', { role:'status' }, message) : null);
    }
    function ExplanationItem({ item, context, label }) {
      const content = h(React.Fragment, null,
        item.term ? h('span', { className: 'rr-ex-muted' }, '背景知识 · 原文依据标出术语出现的位置') : null,
        h('p', { className: 'rr-ex-text' }, item.text),
        item.example ? h('p', { className: 'rr-ex-example' }, h('strong', null, '举个例子　'), item.example) : null,
        ['confirm','suggestion'].includes(item.kind) ? h(ReportActionDraft, { key:item.text, source:context.source, item }) : null,
        h(ExplanationEvidence, { refs: item.refs, context, expanded: /^原文(?:只说明执行过测试|包含不同范围)/u.test(item.text) }));
      return item.term || item.question
        ? h('details', { className: 'rr-ex-more' }, h('summary', null,
          h('span', { className: 'rr-ex-muted' }, item.term ? '术语' : '再讲讲'), explanationLabel(item)), content)
        : h('div', { className: 'rr-ex-item', 'data-tone': label ? 'limit' : item.kind },
          label || item.kind ? h('h3', null, label ?? EXPLANATION_ACTIONS[item.kind]) : null, content);
    }

    function ReportExplanationPanel({ controller: c, source, readingPlan, targets, jump, visible }) {
      const root = React.useRef(null);
      const blocks = React.useMemo(() => new Map(source.blocks.map(block => [block.id, block])), [source]);
      const selected = blocks.get(c.ref), result = c.current?.result, custom = !!c.draft.trim();
      const size = [...c.draft].length;
      React.useEffect(() => {
        if (!c.temporary) return;
        const ask = root.current?.querySelector('.rr-ex-ask');
        if (ask) ask.open = false;
      }, [c.temporary?.revision]);
      const pick = id => {
        c.select(id);
        const content = root.current?.closest('.rr-content');
        if (content) content.scrollTop = 0;
        root.current?.querySelector('select')?.focus({ preventScroll: true });
      };
      const context = { source, blocks, targets, busy: c.busy, ref: c.ref, jump, pick };
      const related = selected && !result && c.full ? explanationItems(c.full.result).filter(item => item.refs.includes(c.ref)) : [];
      const omitted = [];
      if (result) {
        const covered = new Set([result.summary, ...result.limits, ...result.actions].flatMap(item => item.refs));
        for (const entry of readingPlan.entries) {
          if (!covered.has(entry.blockId) && (['risk','condition','decision'].includes(entry.reason)
            || ['risk','decision'].includes(entry.role))) omitted.push(entry.blockId);
        }
      }
      const removed = c.current?.warnings?.some(note => note.code === 'ungrounded-item-omitted');
      const changed = c.draft.trim() !== (c.current?.question ?? '') || c.previous !== (c.current?.previousQuestion ?? '');
      const evidence = c.issue?.refs?.filter(id => blocks.has(id));
      const label = c.busy ? '正在解释…' : c.following ? '发送追问' : !changed && c.temporary?.detail ? '重新生成详解' : custom ? (!changed ? '重新回答' : '按关注点生成')
        : selected ? (result ? '重新解释这段' : '生成本段解释') : c.full ? '重新生成通俗解释' : '生成通俗解释';
      const copy = async () => {
        try {
          await navigator.clipboard.writeText(explanationCopy(c.current, omitted, removed));
          c.setInfo('已复制通俗解释。');
        } catch { c.setInfo('当前环境暂不支持复制，请选中解释后复制。'); }
      };
      return h('section', { ref: root, className: 'rr-ex', 'aria-label': '通俗解释内容' },
        h('div', { className: 'rr-ex-row' },
          h('label', { className: 'rr-ex-scope' }, '解释范围',
            h('select', { 'aria-label': '解释范围', disabled: c.busy, value: c.ref, onChange: event => pick(event.target.value) },
              h('option', { value: '' }, '整篇报告'),
              ...source.blocks.map((block, index) => h('option', { key: block.id, value: block.id }, explanationBlockLabel(block, index))))),
          selected || c.temporary || custom ? h('button', { type: 'button', disabled: c.busy,
            onClick: c.resetFull }, '回到整篇解释') : null),
        c.history.length ? h('div', { className: 'rr-ex-row' },
          h('label', { className: 'rr-ex-scope' }, '临时回看',
            h('select', { 'aria-label': '临时回看', disabled: c.busy, value: c.temporary?.key ?? '',
              onChange: event => {
                const item = c.history.find(answer => answer.key === event.target.value);
                if (item) c.select(item.focusRef, item);
              } },
              h('option', { value: '', disabled: true }, '选择最近的解读'),
              ...c.history.map((item, i) => h('option', { key: item.key, value: item.key },
                (i + 1) + ' · ' + (item.focusRef ? '第 ' + item.focusRef.slice(1) + ' 段' : '整篇')
                + (item.detail ? ' · 详解' : ' · 简答') + (item.question ? ' · ' + item.question : '')
                + (item.previousQuestion ? '（接着问 ' + item.previousQuestion + '）' : ''))))),
          h('span', { className: 'rr-ex-muted' }, '最近 8 条，回看不调用模型')) : null,
        selected ? h('details', { key: c.ref, className: 'rr-ex-selected' },
          h('summary', null, '查看选中的原文 · 第 ' + c.ref.slice(1) + ' 段'),
          h('div', { className: 'rr-ex-text' }, selected.text.trim())) : null,
        h('details', { key: 'ask-' + c.ref, className: 'rr-ex-ask' },
          h('summary', null, '我更关心…', custom ? '（已填写）' : '（选填）'),
          c.following ? h('div', { className: 'rr-ex-row' }, h('span', null, '只带上问题「' + c.previous + '」，不带回答。'),
            h('button', { type: 'button', disabled: c.busy, onClick: () => c.follow(false) }, '取消追问')) : null,
          h('textarea', { 'aria-label': '解释关注点', rows: 2, value: c.draft, disabled: c.busy, 'aria-invalid': size > 400,
            placeholder: '例如，旧存档能直接用吗？请用日常例子讲讲。',
            onChange: event => c.setDraft(event.target.value) }),
          h('span', { className: 'rr-ex-muted' }, size > 400 ? '关注点超过 400 字，请缩短后生成。' : size + ' / 400 字')),
        h('div', { className: 'rr-ex-row rr-ex-generate' },
          h('span', { className: 'rr-ex-muted' }, c.phase === 'read' ? '正在读取已有解释…'
            : selected || custom || c.previous ? '发送完整原文和关注点。默认独立简答，仅在当前窗口保留。'
              : result ? '展开无需再次调用模型。重新生成会替换整篇解释。'
                : '用日常语言讲清结果、限制和你需要做的事。生成会调用一次报告阅读模型。'),
          h('button', { type: 'button', 'data-primary': result ? undefined : '', disabled: c.disabled || size > 400 || (!!c.previous && !custom), onClick: () => c.request() }, label)),
        evidence?.length ? h('section', { className: 'rr-ex-item', 'data-tone': 'limit' },
          h('h3', null, '本次结论未通过核对，已略过。' + reportIssueExplanation(c.issue) + '请查看原文。'),
          h(ExplanationEvidence, { refs: evidence, context })) : null,
        related.length ? h('section', { className: 'rr-ex-related' },
          h('h3', null, '整篇解释中已提到这段'), ...related.map((item, i) => h(ExplanationItem, {
            key: i, item, context, label: c.full.result.limits.includes(item) ? '需要留意' : undefined,
          }))) : null,
        result ? h('section', { key: c.ref + ':' + c.current.revision, 'aria-label': '本次解释' },
          h('div', { className: 'rr-ex-row rr-ex-result' },
            h('h2', null, c.temporary?.detail ? '展开讲解' : c.current.question ? '关于你的问题' : selected ? '这段在说什么' : '先说结果'),
            h('button', { type: 'button', onClick: copy }, '复制解释')),
          c.current.question ? h('p', { className: 'rr-ex-question' }, c.current.question) : null,
          c.temporary?.previousQuestion ? h('p', { className: 'rr-ex-muted' }, '接着问「' + c.temporary.previousQuestion + '」') : null,
          changed ? h('p', { className: 'rr-ex-muted' }, '关注点已修改，下方仍是上次的解释。') : null,
          h(ExplanationItem, { item: result.summary, context }),
          visible && c.temporary && !c.temporary.detail && !changed && !c.busy
            ? h(ReportBriefSpeech, { source, answer:c.temporary }) : null,
          c.temporary && !changed ? h('div', { className: 'rr-ex-row' },
            h('button', { type: 'button', disabled: c.disabled, onClick: c.switchDetail },
              (c.temporary.detail ? '回到简答' : '展开讲讲') + (c.alternate ? '（已生成）' : '（调用一次模型）')),
            c.temporary.question ? h('button', { type: 'button', disabled: c.disabled, onClick: () => {
              c.follow(true);
              const ask = root.current.querySelector('.rr-ex-ask');
              ask.open = true;
              ask.querySelector('textarea').focus();
            } }, '接着这句问') : null,
            selected ? h('div', { className:'rr-ex-row' },
              ...explanationShortcuts.map(([title,question]) =>
                h('button', { key:title, type:'button', disabled:c.disabled, style:{borderRadius:20},
                  onClick:()=>c.request({ hash:source.hash, focusRef:c.ref, question,
                    previousQuestion:explanationShortcuts.some(([,text]) => text === c.temporary.question)
                      ? c.temporary.previousQuestion : c.temporary.question, detail:true }) }, title)),
              h('small', { className:'rr-ex-muted' }, '每次调用一次模型')) : null) : null,
          ...result.limits.map((item, i) => h(ExplanationItem, { key: 'limit' + i, item, context, label: '需要留意' })),
          ...result.actions.map((item, i) => h(ExplanationItem, { key: 'action' + i, item, context })),
          !result.actions.length && !removed && !omitted.length && !c.temporary
            ? h('p', { className: 'rr-ex-muted' }, '这次解释没有列出需要你操作的事项。') : null,
          c.current.warnings?.some(note => note.code === 'explanation-uncertain')
            ? h('p', { className:'rr-ex-item', 'data-tone':'limit' }, '有些状态缺少明确依据，请核对原文。') : null,
          removed ? h('p', { className: 'rr-ex-muted' }, '部分说明未通过原文核对，已略过。请查看完整原文。') : null,
          omitted.length ? h('details', { className: 'rr-ex-item', 'data-tone': 'limit' },
            h('summary', null, '另有 ' + omitted.length + ' 段可能包含条件、风险或待确认事项'),
            ...omitted.map(id => h(ExplanationEvidence, { key: id, refs: [id], context }))) : null,
          ...[...result.terms, ...result.questions].map((item, i) => h(ExplanationItem, { key: 'more' + i, item, context })),
          h('p', { className: 'rr-ex-muted' }, '模型解释可能遗漏信息或理解有误。重要结论和操作请对照原文。')) : null);
    }
    // Compare exact blocks only. A moved or repeated paragraph consumes one
    // occurrence from the opposite side, never every identical paragraph.
    function compareReportBlocks(previous, current) {
      const key = block => JSON.stringify([block.kind, block.text.replace(/(?:\r?\n)+$/u, '')]);
      const pool = new Map(),
        pairs = [new Map(), new Map()];
      for (const block of previous.blocks) {
        const k = key(block);
        if (!pool.has(k)) pool.set(k, []);
        pool.get(k).push(block.id);
      }
      for (const block of current.blocks) {
        const id = pool.get(key(block))?.shift();
        if (id) {
          pairs[0].set(id, block.id);
          pairs[1].set(block.id, id);
        }
      }
      return pairs;
    }

    function ReportComparison({ source, history, jump, explain, busy }) {
      const [chosen,setChosen]=React.useState(null);
      const previous=chosen===null?history[0]:history.find(item=>item.seq===chosen);
      const missing=chosen!==null&&!previous;
      return h(React.Fragment,null,
        history.length>1||missing?h('label',{className:'rr-compare-select',style:{display:'flex',alignItems:'center',gap:8,marginBottom:12,fontSize:13}},
          '对照定稿',h('select',{'aria-label':'选择对照定稿',value:chosen??'',style:{minWidth:0,maxWidth:'100%',color:'inherit',background:'var(--rr-bg)',font:'inherit',padding:5,borderRadius:6,border:'1px solid var(--rr-border)'},
            onChange:event=>setChosen(event.target.value===''?null:Number(event.target.value))},
            missing?h('option',{value:chosen,disabled:true},'#'+chosen+' 已清理'):null,
            ...history.map((item,i)=>h('option',{key:item.seq,value:i?item.seq:''},(i?'':'上次 · ')+'#'+item.seq+(!item.available||!item.hash?'（不可读）':''))))) :null,
        missing?h('p',{role:'status'},'所选定稿已清理，请重新选择。'):
          h(ComparisonPair,{key:JSON.stringify([previous?.seq,previous?.hash]),source,previous,jump,explain,busy,earlier:previous!==history[0]}));
    }

    function ComparisonPair({ source, previous, jump, explain, busy, earlier }) {
      const [result, setResult] = React.useState(null);
      const [all, setAll] = React.useState(null),
        [retry, setRetry] = React.useState(0);
      const blocks = React.useRef(new Map());
      React.useEffect(() => {
        if (!previous?.available || !previous.hash) return;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 10000);
        let active = true;
        setResult(null);
        void (async () => {
          try {
            if (retry && !(await refresh(source.sessionId, { signal: abort.signal })).ok) throw Error();
            if (!active || abort.signal.aborted) return;
            const older = await readIndexedReport(source.sessionId, previous, abort.signal);
            if (active && !abort.signal.aborted) setResult({ older, pairs: compareReportBlocks(older, source) });
          } catch {
            if (active) setResult({ failed: true });
          } finally {
            clearTimeout(timer);
          }
        })();
        return () => {
          active = false;
          clearTimeout(timer);
          abort.abort();
        };
      }, [source.hash, previous?.seq, previous?.hash, previous?.available, retry]);
      const label = earlier && previous ? '定稿 #' + previous.seq : '上次';
      if (!previous || !previous.available || !previous.hash || !result || result.failed) {
        return h(
          'div',
          { className: 'rr-intro', role: 'status' },
          !previous
            ? '没有更早的定稿，或上次原文已清理。'
            : previous.reason === 'report-too-long'
              ? (earlier ? label : '上次定稿') + '过长，无法读取。请在工作会话中查看。'
              : !previous.available || !previous.hash
                ? (earlier ? label : '上次定稿') + '原文不可用，无法对照。'
                : !result
                  ? '正在读取' + (earlier ? label : '上次定稿') + '…'
                  : h(
                      React.Fragment,
                      null,
                      label + '原文已变化或暂不可读。',
                      h('button', { type: 'button', onClick: () => setRetry(n => n + 1) }, '重新读取')
                    )
        );
      }
      const { older, pairs } = result,
        common = pairs[0].size;
      const full = all ?? common * 4 < Math.max(older.blocks.length, source.blocks.length);
      const go = (side, id) => {
        const node = blocks.current.get(side + id);
        node?.scrollIntoView({ block: 'center' });
        node?.focus({ preventScroll: true });
      };
      return h(
        'section',
        { className: 'rr-compare', 'aria-label': '定稿原文对照' },
        h(
          'style',
          null,
          '.rr-compare{font-size:13px;line-height:1.7;overflow-wrap:anywhere}.rr-compare-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,265px),1fr));gap:14px}.rr-compare article{width:100%;margin:12px 0 0;min-width:0;max-width:none}.rr-compare h3{font-size:14px;margin:0 0 6px}.rr-compare p{margin:0 0 8px}.rr-compare article:last-child section{border-color:var(--rr-risk);background:color-mix(in srgb,var(--rr-risk) 6%,transparent)}.rr-compare section{margin:9px 0;padding:10px;border-inline-start:2px solid var(--rr-accent);background:color-mix(in srgb,var(--rr-accent) 6%,transparent)}.rr-compare article section[data-shared=true]{border-color:var(--rr-muted);background:none}.rr-compare pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:6px 0;tab-size:4}.rr-compare pre[data-code=true]{font:12px/1.6 ui-monospace,monospace}.rr-compare summary{cursor:pointer}.rr-compare button{font-size:12px;margin:3px;padding:4px 7px}'
        ),
        h('p', null, '只比较原文。此前提到、本次没提的事项仍需核对。'),
        h(
          'button',
          { type: 'button', 'aria-pressed': full, onClick: () => setAll(!full) },
          full ? '只看不同段落' : '展开完整上下文'
        ),
        h('span', null, '相同 ' + common + ' 段'),
        h(
          'div',
          { className: 'rr-compare-grid' },
          ...[older, source].map((doc, side) => {
            const title = side ? '本次' : label,
              own = doc.blocks.filter(b => !pairs[side].has(b.id));
            return h(
              'article',
              { key: doc.seq },
              h('h3', null, title + '独有 · ' + own.length + ' 段'),
              own.length
                ? h(
                    'details',
                    null,
                    h('summary', null, '定位段落'),
                    ...own.map(b =>
                      h('button', { key: b.id, type: 'button', onClick: () => go(side, b.id) }, '第 ' + b.id.slice(1) + ' 段')
                    )
                  )
                : null,
              !full && !own.length ? h('p', null, '没有独有段落。') : null,
              ...(full ? doc.blocks : own).map(b => {
                const other = pairs[side].get(b.id);
                return h(
                  'section',
                  {
                    key: b.id,
                    tabIndex: -1,
                    'data-shared': !!other,
                    ref: n => {
                      if (n) blocks.current.set(side + b.id, n);
                      else blocks.current.delete(side + b.id);
                    },
                  },
                  h('small', null, title + ' · 第 ' + b.id.slice(1) + ' 段'),
                  other
                    ? h(
                        'button',
                        { type: 'button', onClick: () => go(1 - side, other) },
                        '同' + (side ? earlier ? '定稿 #'+older.seq+' ' : '上次' : '本次') + '第 ' + other.slice(1) + ' 段'
                      )
                    : null,
                  h('pre', { 'data-code': b.kind === 'code' }, b.text.replace(/\n+$/u, '')),
                  side ? h('button', { type: 'button', onClick: () => jump(b.id) }, '跳到本次原文') : null,
                  side && !other ? h('button', { type:'button', disabled:busy, onClick:()=>explain(b.id) }, '解释这段') : null
                );
              })
            );
          })
        )
      );
    }
    // Selection owners don't identify the message. Never infer a role from matching words.
    let reportSearch;
    function ReportSelectionAction({ sessionId, readText, dismiss }) {
      if (
        !usableSessionId(sessionId) ||
        typeof readText !== 'function' ||
        typeof createChatRoot !== 'function' ||
        typeof globalThis.HTMLDialogElement?.prototype.showModal !== 'function'
      )
        return null;
      return h(
        'button',
        {
          type: 'button',
          style: { ...toggleStyle, whiteSpace: 'nowrap' },
          onPointerDown: event => event.preventDefault(),
          onClick: event => {
            const trigger = event.currentTarget;
            const phrase = readText()?.trim();
            dismiss?.();
            if (!phrase) return;
            reportSearch?.();
            const node = document.createElement('div');
            document.body.appendChild(node);
            const root = createChatRoot(node);
            const close = () => {
              if (reportSearch !== close) return;
              reportSearch = undefined;
              root.unmount();
              node.remove();
              if (trigger?.isConnected) trigger.focus({ preventScroll: true });
            };
            reportSearch = close;
            root.render(h(ReportSearch, { sessionId, phrase, close }));
          },
        },
        '在报告里查找'
      );
    }
    async function readIndexedReport(sessionId, record, signal) {
      const url =
        ROUTE + '/report-visualization?session=' + encodeURIComponent(sessionId) + '&seq=' + record.seq + '&presentation=emphasis';
      const response = await fetch(url, { signal }),
        value = await response.json(),
        source = value?.source;
      if (
        !response.ok ||
        !value.available ||
        source?.sessionId !== sessionId ||
        source.seq !== record.seq ||
        source.hash !== record.hash ||
        typeof source.text !== 'string' ||
        !Array.isArray(source.blocks)
      )
        throw Error('report-search-stale');
      return source;
    }
    function matchingRewrite(state, record, phrase) {
      return state?.rows?.find(row => row.seq === record.seq && row.status === 'ready' && row.final === true
        && row.sourceHash === record.hash && typeof row.text === 'string' && row.text.includes(phrase));
    }
    function searchExcerpt(text, pos, length) {
      const from = Math.max(0, pos - 35), to = pos + Math.max(100, length + 35);
      return (from ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '');
    }
    function ReportSearch({ sessionId, phrase, close }) {
      const [rows, setRows] = React.useState(null),
        [retry, setRetry] = React.useState(0),
        [message, setMessage] = React.useState('');
      const { state } = useHostState(sessionId, undefined);
      React.useEffect(() => {
        const abort = new AbortController(),
          { signal } = abort;
        let active = true;
        const timeout = setTimeout(() => abort.abort(), 15000);
        setRows(null);
        setMessage('');
        void (async () => {
          try {
            if (!(await refresh(sessionId, { signal })).ok || signal.aborted) throw Error();
            const index = states.get(sessionId)?.reports;
            if (!Array.isArray(index)) throw Error();
            const records = index
              .filter(r => r.final && r.available && r.hash && Number.isSafeInteger(r.seq))
              .sort((a, b) => b.seq - a.seq)
              .slice(0, 16);
            const hits = [], rewrites = [];
            let failed = 0,
              cursor = 0;
            async function worker() {
              while (!signal.aborted && cursor < records.length) {
                const record = records[cursor++];
                try {
                  const source = await readIndexedReport(sessionId, record, signal);
                  for (const block of source.blocks) {
                    const pos = block.text.indexOf(phrase);
                    if (pos < 0) continue;
                    hits.push({
                      seq: record.seq,
                      hash: record.hash,
                      blockId: block.id,
                      excerpt: searchExcerpt(block.text, pos, phrase.length),
                    });
                  }
                  const persona = matchingRewrite(states.get(sessionId), record, phrase);
                  if (persona) rewrites.push({ seq:record.seq, hash:record.hash, persona:true, version:persona.version,
                    excerpt:searchExcerpt(persona.text, persona.text.indexOf(phrase), phrase.length) });
                } catch {
                  failed++;
                }
              }
            }
            await Promise.all([worker(), worker()]);
            if (!active) return;
            if (signal.aborted) throw Error();
            setRows((hits.length ? hits : rewrites).sort((a, b) => b.seq - a.seq));
            if (failed) setMessage('部分原文已更新或暂不可读，请核对结果。');
          } catch {
            if (active) {
              setRows([]);
              setMessage('未能读取报告，请重新查找。');
            }
          } finally {
            clearTimeout(timeout);
          }
        })();
        return () => {
          active = false;
          abort.abort();
          clearTimeout(timeout);
        };
      }, [sessionId, phrase, retry]);
      const valid = (row, snapshot) => snapshot?.reports?.some(r => r.final && r.available && r.seq === row.seq && r.hash === row.hash)
        && (!row.persona || matchingRewrite(snapshot,row,phrase)?.version === row.version && row.version != null);
      const current = rows?.filter(row => valid(row,state));
      const changed = rows && current.length !== rows.length;
      const open = row => {
        const owner = readerOwners.get(rowKey(sessionId, row.seq));
        // Close the native dialog and restore its trigger before the reader captures focus.
        queueMicrotask(() => {
          if (reportSearch !== close || clientStopped || !valid(row,states.get(sessionId))) return;
          close();
          reportReadingRuntime.open(sessionId, row.seq, owner, { hash: row.hash, blockId: row.blockId });
        });
      };
      return h(
        NativeComparisonModal,
        { className: 'dsh-rr-search', title: '在报告里查找', onClose: close },
        h(
          'style',
          null,
          '.dsh-rr-search{box-sizing:border-box;width:min(520px,94vw);max-height:80vh;padding:18px;border:1px solid var(--dsw-alias-border-l2,#8886);border-radius:16px;color:inherit;background:var(--dsw-alias-bg-layer-1,Canvas);font:14px/1.65 system-ui;overflow-wrap:anywhere}.dsh-rr-search::backdrop{background:#10172255}.dsh-rr-search button{color:inherit;font:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2,#8886);border-radius:10px;background:transparent;padding:5px 10px}.dsh-rr-search button:hover{background:#8882}.dsh-rr-search .rr-hit{display:grid;text-align:left;width:100%;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere}.rr-hit small{opacity:.8}'
        ),
        h(
          'header',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          h('strong', null, '在报告里查找'),
          h('button', { type: 'button', onClick: close }, '关闭')
        ),
        h(
          'p',
          { role: 'status' },
          !rows
            ? '正在查找同一会话的定稿…'
            : current.length
              ? (current.some(row => row.persona)
                ? '在 ' + current.length + ' 份人格转述中找到相同文字。请选择要核对的定稿原文。'
                : '找到 ' + current.length + ' 段相同文字，请确认要打开的原文。')
              : '可读定稿和本地人格转述里没有相同原句。请手动选择段落。'
        ),
        changed || message
          ? h(
              'p',
              { role: 'status' },
              changed ? '原文有变化，已移除过期结果。' : message,
              h('button', { type: 'button', onClick: () => setRetry(n => n + 1) }, '重新查找')
            )
          : null,
        current?.map(row =>
          h(
            'button',
            { className: 'rr-hit', type: 'button', key: row.seq + ':' + row.blockId, onClick: () => open(row) },
            h('small', null, row.persona ? '定稿 #' + row.seq + ' 的人格转述 · 打开原文' : '定稿 #' + row.seq + ' · 第 ' + row.blockId.slice(1) + ' 段'),
            row.excerpt
          )
        )
      );
    }
    const readerKind = 'persona-shell-reader';
    const readerPanes = new Map(),
      readerOwners = new Map(),
      readerUpdates = new Set();
    const readerActivities = new Map();
    let readerSidebar,
      sessionStatus,
      readerPinned = false,
      readerPinTimer;
    function clearReaderPinTimer() {
      clearTimeout(readerPinTimer);
      readerPinTimer = undefined;
    }
    // Optional client services must not take down the reader when a host changes its API.
    function optionalReaderCallback(fn) {
      return (...args) => {
        try {
          const result = fn(...args);
          return typeof result === 'function' ? optionalReaderCallback(result) : undefined;
        } catch {
          /* Keep core controls and other integrations alive. */
        }
      };
    }
    const notifyReaders = () => {
      for (const update of readerUpdates) {
        try {
          update();
        } catch {
          /* isolate each activity observer */
        }
      }
    };
    function useReaderUpdates() {
      const [, refresh] = React.useState(0);
      useLayoutEffect(() => {
        const update = () => refresh(n => n + 1);
        readerUpdates.add(update);
        update();
        return () => readerUpdates.delete(update);
      }, []);
    }
    function usePendingInteraction(sessionId) {
      useReaderUpdates();
      const [, update] = React.useState(0);
      const service = sessionStatus;
      React.useEffect(
        optionalReaderCallback(() => service?.subscribe?.(() => update(n => n + 1))),
        [service]
      );
      try {
        return !!service?.getSnapshot?.()?.get?.(sessionId)?.pendingInteraction;
      } catch {
        return false;
      }
    }
    // Move the single React root. Recreating it would cancel an in-flight answer
    // and lose temporary questions when switching sidebar tabs.
    function placeReader(pinned) {
      const runtime = reportReadingRuntime,
        node = runtime.container;
      clearReaderPinTimer();
      readerPinned = pinned && !!runtime.target;
      if (node) {
        const pane = readerPinned && readerPanes.get(runtime.target.sessionId);
        const destination = pane || (!readerPinned && document.body);
        if (destination && node.parentNode !== destination) {
          const content = node.querySelector('.rr-content');
          const restore = content && { content, top: runtime.scrollRestore?.content === content ? runtime.scrollRestore.top : content.scrollTop };
          runtime.scrollRestore = restore;
          destination.appendChild(node);
          if (restore) content.scrollTop = restore.top;
        }
        node.style.height = pane ? '100%' : '';
      }
      notifyReaders();
    }
    function canPinReader(sessionId) {
      return !!readerSidebar && usableSessionId(sessionId) && sessionId === activeSessionId;
    }
    function pinReader() {
      const target = reportReadingRuntime.target;
      if (!target || !canPinReader(target.sessionId)) return;
      try {
        readerSidebar.openTabIn(target.sessionId, readerKind);
      } catch {
        return;
      }
      if (target !== reportReadingRuntime.target || !canPinReader(target.sessionId)) return;
      placeReader(true);
      if (readerPanes.has(target.sessionId)) return;
      readerPinTimer = setTimeout(() => {
        readerPinTimer = undefined;
        if (readerPinned && target === reportReadingRuntime.target && !readerPanes.has(target.sessionId)) placeReader(false);
      }, 1500);
    }
    function ReportPane({ readerSession }) {
      const host = React.useRef(null);
      useReaderUpdates();
      const valid = usableSessionId(readerSession);
      const matches = valid && reportReadingRuntime.target?.sessionId === readerSession;
      useLayoutEffect(() => {
        if (!valid) return;
        const node = host.current;
        readerPanes.set(readerSession, node);
        if (readerPinned && reportReadingRuntime.target?.sessionId === readerSession) placeReader(true);
        return () => {
          if (readerPanes.get(readerSession) !== node) return;
          readerPanes.delete(readerSession);
          if (readerPinned && reportReadingRuntime.target?.sessionId === readerSession) {
            placeReader(false);
            reportReadingRuntime.minimize();
          }
        };
      }, [readerSession, valid]);
      if (!valid) return null;
      return h(
        'div',
        { style: { height: '100%', minWidth: 0, overflow: 'hidden' } },
        !matches || !readerPinned
          ? h(
              'p',
              { style: { padding: 16, fontSize: 13 } },
              matches && canPinReader(readerSession)
                ? h(
                    'button',
                    {
                      type: 'button',
                      onClick: () => {
                        reportReadingRuntime.restore();
                        pinReader();
                      },
                    },
                    '在右栏继续阅读'
                  )
                : '请从本会话的最终汇报打开阅读页。'
            )
          : null,
        h('div', { ref: host, style: { height: '100%', minWidth: 0 } })
      );
    }
    const emptyActivities = [];
    function trackReaderActivity(job, text, go, stop) {
      const { sessionId } = job.ids;
      const item = {
        id: job.requestId,
        status: 'running',
        text,
        time: Date.now(),
        action: { kind: 'goto', onClick: () => {
          if (readerActivities.get(sessionId)?.includes(item)) go();
        } },
        onStop: () => readerActivities.get(sessionId)?.includes(item) && !job.stopping && !job.stopRequested
          ? stop() : false,
      };
      readerActivities.set(sessionId, [...(readerActivities.get(sessionId) ?? []), item]);
      const dispose = () => {
        const current = readerActivities.get(sessionId);
        if (!current?.includes(item)) return;
        const next = current.filter(entry => entry !== item);
        if (next.length) readerActivities.set(sessionId, next);
        else readerActivities.delete(sessionId);
        notifyReaders();
      };
      job.untrack = dispose;
      notifyReaders();
    }
    function trackReaderJob(job, stop) {
      const { sessionId, seq } = job.ids;
      const readable = job.ids.presentation === 'readable';
      trackReaderActivity(job, readable ? '正在生成顺畅稿' : '正在解释报告', () => {
        if (reportReadingRuntime.target?.sessionId !== sessionId || reportReadingRuntime.target?.seq !== seq) return;
        reportReadingRuntime.restore();
        if (readerPinned) pinReader();
        reportReadingRuntime.container?.querySelector(readable ? '[data-readable-tab]' : '[data-explain-tab]')?.click();
      }, () => reportReadingRuntime.target?.sessionId === sessionId && reportReadingRuntime.target.seq === seq ? stop() : false);
    }
    function mountReportExtensions(ctx) {
      if (typeof ctx.inject !== 'function') return;
      const inject = (names, setup) => optionalReaderCallback(() => ctx.inject(names, optionalReaderCallback(setup)))();
      const registerSlot = (owner, name, register) =>
        optionalReaderCallback(() => owner.slots.inject(name, optionalReaderCallback(register)))();
      registerSlot(ctx, 'conversation.chat.selection-actions', () =>
        ctx.slots.register(
          {
            name: 'conversation.chat.selection-actions',
            id: readerKind,
            order: 40,
            inject: id => ({ sessionId: id }),
          },
          ReportSelectionAction
        )
      );
      inject(['uiSession.sessionStatus'], owner => {
        const service = owner.get('uiSession.sessionStatus');
        if (typeof service?.getSnapshot !== 'function') return;
        owner.effect(() => {
          sessionStatus = service;
          notifyReaders();
          return () => {
            if (sessionStatus === service) {
              sessionStatus = undefined;
              notifyReaders();
            }
          };
        });
      });
      inject(['sessionPanelActivities'], owner => {
        const hub = owner.get('sessionPanelActivities');
        if (typeof hub?.register !== 'function') return;
        owner.effect(
          optionalReaderCallback(() =>
            hub.register({
              id: readerKind,
              title: () => '报告阅读',
              order: 55,
              observe: sessionId => ({
                getSnapshot: () => readerActivities.get(sessionId) ?? emptyActivities,
                subscribe: update => {
                  readerUpdates.add(update);
                  return () => readerUpdates.delete(update);
                },
              }),
            })
          )
        );
      });
      inject(['sidebarRightTabs', 'sidebarRight', 'slots'], owner => {
        const tabs = owner.get('sidebarRightTabs'),
          sidebar = owner.get('sidebarRight');
        if (typeof tabs?.register !== 'function' || typeof sidebar?.openTabIn !== 'function') return;
        let registered = false;
        owner.effect(
          optionalReaderCallback(() => {
            const dispose = tabs.register({
              id: readerKind,
              kind: readerKind,
              priority: 'extension',
              keepMounted: true,
              title: () => '阅读报告',
            });
            registered = true;
            return dispose;
          })
        );
        if (!registered) return;
        if (typeof sidebar.registerCloseHandler === 'function')
          owner.effect(
            optionalReaderCallback(() =>
              sidebar.registerCloseHandler(readerKind, id => {
                if (readerPinned && reportReadingRuntime.target?.sessionId === id) reportReadingRuntime.close();
              })
            )
          );
        registerSlot(owner, 'sidebar.right.pane.tab', () => {
          const unregister = owner.slots.register(
            { name: 'sidebar.right.pane.tab', key: readerKind, inject: id => ({ readerSession: id }) },
            ReportPane
          );
          if (typeof unregister !== 'function') return;
          readerSidebar = sidebar;
          notifyReaders();
          return () => {
            if (readerSidebar === sidebar) {
              readerSidebar = undefined;
              placeReader(false);
            }
            unregister();
          };
        });
      });
    }
    // Drafts stay on the client; closing a dialog never submits or discards them.
    const conversationDrafts = new Map();
    const feedbackDrafts = new Map();
    function keepDraft(map, key, value) {
      if (!map.has(key) && map.size >= 100) map.delete(map.keys().next().value);
      map.set(key, value);
    }
    const ACTION_CSS = `
      .dsh-persona-action[data-native]{box-sizing:border-box;position:fixed;inset:0;margin:auto;transform:none;width:min(520px,calc(100vw - 32px));height:fit-content;max-width:calc(100vw - 32px);max-height:calc(100dvh - 48px);border:0;padding:0;background:transparent;color:var(--dsw-alias-label-primary);overflow:visible;text-align:left}
      .dsh-persona-action::backdrop{background:#0007}
      .dsh-persona-action-surface{box-sizing:border-box;position:relative;width:100%;max-width:100%;min-width:0;max-height:calc(100dvh - 48px);overflow:auto;overscroll-behavior:contain;padding:24px;border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 20px 80px #0003;font-size:14px;line-height:1.65;overflow-wrap:anywhere}
      .dsh-persona-action-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
      .dsh-persona-action-top h2{font-size:18px;margin:0}.dsh-persona-action-top button{flex:none}
      .dsh-persona-action-surface label{display:grid;gap:6px;margin:14px 0}
      .dsh-persona-action-surface select,.dsh-persona-action-surface textarea{box-sizing:border-box;width:100%;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-2,#f6f8fb);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:9px;min-width:0}
      .dsh-persona-action-surface textarea{min-height:96px;resize:vertical}
      .dsh-persona-action-surface button{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 12px;background:var(--dsw-alias-bg-layer-2,#f6f8fb);cursor:pointer;min-height:34px}
      .dsh-persona-action-surface button:disabled{opacity:.5;cursor:default}.dsh-persona-action-surface button:focus-visible,.dsh-persona-action-surface select:focus-visible,.dsh-persona-action-surface textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
      .dsh-persona-action-surface button[data-primary]{background:var(--dsw-alias-brand-primary,#386fba);color:var(--dsw-alias-on-brand-primary,var(--dsw-alias-bg-layer-1,#fff));border-color:transparent}
      .dsh-persona-action-note{color:var(--dsw-alias-label-secondary);font-size:12px;margin:8px 0}
      .dsh-persona-action-box{padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f6f8fb);margin:16px 0}
      .dsh-persona-action-buttons{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
      @media(prefers-reduced-motion:no-preference){
        @keyframes dsh-action-enter{from{opacity:0;translate:0 4px}to{opacity:1;translate:0 0}}
        .dsh-persona-action[data-native][open]{animation:dsh-action-enter 160ms ease-out}
        .dsh-persona-action-surface button:not(.dsh-floating-resize):enabled{transition:background-color 120ms ease,transform 100ms ease}
        .dsh-persona-action-surface button:not(.dsh-floating-resize):enabled:active{transform:translateY(1px)}
      }
      @media(max-width:520px){.dsh-persona-action-surface{padding:18px}}
    `;
    function ActionDialog({ title, onClose, children }) {
      const surface = React.useRef(null);
      const floating=useFloatingWindow({id:'action:'+title,getNode:()=>surface.current?.closest?.('dialog'),minHeight:180,topGap:16});
      useLayoutEffect(() => lockComparisonScroll(surface.current.ownerDocument), []);
      // Native top-layer geometry is independent of the header container and host Modal sizing.
      return h(NativeComparisonModal, { onClose, title, className: 'dsh-persona-action' },
        h('style', null, ACTION_CSS,FLOATING_WINDOW_CSS), h('div', { ref: surface, className: 'dsh-persona-action-surface' },
          h('div', { ...floating.dragProps,className: 'dsh-persona-action-top' }, h('h2', null, title),
            h('button', { type: 'button', onClick: onClose, 'aria-label': `关闭${title}` }, '关闭')), children,h(FloatingWindowHandles,{controls:floating,label:title})));
    }
    const actionError = (error) => ({
      'conversation-conflict': '会话选择已在别处更新。已读入最新状态，请核对后重新保存。',
      'relay-conflict': '这次接力状态已经变化，请核对最新状态。',
      'relay-already-pending': '已有一项等待中的接力，请先取消。',
      'relay-same-persona': '请选择另一位接手角色。',
      'session-capacity': '独立会话选择已达上限，暂时无法新增。已有会话仍可调整。',
      'persona-not-found': '这个人格已经被删除，请重新选择。',
      'storage-not-ready': '保存服务尚未就绪，请稍后重试。输入已经保留。',
      'memory-capacity': '记忆已满，请先在设置里整理旧条目。输入已经保留。',
      'memory-conflict': '保存期间记忆又有更新，请核对后重试。输入已经保留。',
      'memory-disabled': '记忆已关闭。可以只调整这一次，或先到设置开启记忆。',
      'report-conflict': '这份汇报已经更新，请核对后再提交。输入已经保留。',
      'feedback-in-progress': '这份汇报正在调整，请等本次完成。',
      'rewrite-disabled': '当前转述已关闭，开启后可以重试。',
      'source-unavailable': '这份旧汇报没有保存原始来源，暂时不能重新转述。',
      'report-incomplete': '这份汇报还没有完成，请等正文稳定后再调整。',
      'report-no-prose': '这份汇报没有可调整的文字，代码等原样保留。',
      'feedback-rewrite-failed': '这次调整没有完成，已保留原来的汇报和你的输入。',
      'feedback-thinking-unavailable':'当前模型无法启用思考，原汇报与输入已保留；可更换模型，或关闭本次思考后重试。',
      'precision-thinking-unavailable': '本次高精度转述使用的模型无法启用思考。请在「设置 → 高级 → 高精度转述」中选择支持思考的模型。',
      'precision-model-unavailable': '未能找到本次高精度转述使用的模型。请检查「设置 → 高级 → 高精度转述」中的选择。',
      'precision-cancelled': '已停止高精度转述，原汇报保持不变。',
      'precision-review-failed': '独立语义审查未完成或格式异常，未采用改写，原汇报已保留。',
      'precision-markers-failed': '高精度转述未能完整保留技术字面量，未采用改写，原汇报已保留。',
      'precision-timeout': '高精度转述等待超时，原汇报已保留，可以稍后重试。',
      'precision-rewrite-failed': '这次高精度转述未完成，原汇报已保留。',
      'precision-final-only': '仅最终汇报支持启用高精度转述。',
      'precision-same-language': '这份汇报与当前目标语言一致，无需跨语言高精度转述。',
    }[error] ?? '没有保存成功，请重试。你的输入已经保留。');
    async function actionRequest(path, body) {
      const response = await fetch(`${ROUTE}/${path}`, body === undefined ? undefined
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const value = await response.json();
      return { ok: response.ok, value };
    }

    const REPORT_THEME_PREFERENCE_KEY='dsh-persona-shell:report-reading-appearance:v1';
    const reportThemePreference=value=>({theme:['system','catppuccin','nord','rosepine'].includes(value?.theme)?value.theme:'system',
      appearance:['auto','light','dark'].includes(value?.appearance)?value.appearance:'auto'});
    function parseReportThemePreference(raw){
      try{return typeof raw==='string'&&raw.length<=1024?reportThemePreference(JSON.parse(raw)):reportThemePreference(null);}
      catch{return reportThemePreference(null);}
    }
    function readReportThemePreference(){try{return parseReportThemePreference(localStorage.getItem(REPORT_THEME_PREFERENCE_KEY));}catch{return reportThemePreference(null);}}
    function reportHostAppearance(){
      const root=document.documentElement,body=document.body;
      // The native ThemePresenter marks the actual appearance on body, including an empty boolean attribute.
      if(body?.hasAttribute('data-ds-dark-theme'))return'dark';
      if(root.hasAttribute('data-ds-theme-source'))return'light';
      for(const node of [root,body].filter(Boolean)){
        for(const name of ['data-theme','data-color-scheme','data-color-mode','data-theme-mode']){
          const value=node.getAttribute(name)?.toLowerCase();if(value==='dark'||value==='light')return value;
        }
        if(node.classList.contains('dark')||node.classList.contains('theme-dark')||node.classList.contains('dark-theme'))return'dark';
        if(node.classList.contains('light')||node.classList.contains('theme-light')||node.classList.contains('light-theme'))return'light';
      }
      const scheme=getComputedStyle(root).colorScheme?.trim();if(scheme==='dark'||scheme==='light')return scheme;
      const background=body?getComputedStyle(body):getComputedStyle(root);
      const colors=[background.getPropertyValue('--dsw-alias-bg-layer-1'),background.backgroundColor,getComputedStyle(root).backgroundColor];
      for(const color of colors){
        const value=color.trim(),hex=/^#([\da-f]{3}|[\da-f]{6})$/iu.exec(value),rgb=/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/iu.exec(value);
        const channels=hex? (hex[1].length===3?[...hex[1]].map(part=>parseInt(part+part,16)):[0,2,4].map(index=>parseInt(hex[1].slice(index,index+2),16)))
          :rgb&&(!rgb[4]||Number(rgb[4])>.9)?rgb.slice(1,4).map(Number):null;
        if(channels)return channels.reduce((total,part,index)=>total+part*[.2126,.7152,.0722][index],0)<128?'dark':'light';
      }
      return typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
    }
    function useReportTheme(){
      const [preference,setPreference]=React.useState(readReportThemePreference),[hostAppearance,setHostAppearance]=React.useState(reportHostAppearance),[notice,setNotice]=React.useState('');
      const current=React.useRef(preference);current.current=preference;
      React.useEffect(()=>{
        const update=()=>setHostAppearance(previous=>{const next=reportHostAppearance();return previous===next?previous:next;});
        const media=typeof window.matchMedia==='function'?window.matchMedia('(prefers-color-scheme: dark)'):null;
        const observer=typeof MutationObserver==='function'?new MutationObserver(update):null;
        const options={attributes:true,attributeFilter:['class','style','data-theme','data-color-scheme','data-color-mode','data-theme-mode','data-ds-dark-theme','data-ds-theme-source']};
        observer?.observe(document.documentElement,options);if(document.body)observer?.observe(document.body,options);
        media?.addEventListener?.('change',update);
        const storage=event=>{if(event.key!==REPORT_THEME_PREFERENCE_KEY)return;const next=parseReportThemePreference(event.newValue);current.current=next;setPreference(next);setNotice('');};
        window.addEventListener('storage',storage);update();
        return()=>{observer?.disconnect();media?.removeEventListener?.('change',update);window.removeEventListener('storage',storage);};
      },[]);
      const change=patch=>{const next=reportThemePreference({...current.current,...patch});current.current=next;setPreference(next);setNotice('');
        try{localStorage.setItem(REPORT_THEME_PREFERENCE_KEY,JSON.stringify({version:1,...next}));}
        catch{setNotice('本页配色已应用，暂时无法保存在本机。');}};
      const appearance=preference.theme==='system'||preference.appearance==='auto'?hostAppearance:preference.appearance;
      const theme=React.useMemo(()=>createReportTheme(preference.theme,appearance),[preference.theme,appearance]);
      return{preference,theme,change,notice};
    }
    const REPORT_READING_CSS = `
      [role=dialog][aria-label="报告图片预览"]{z-index:1160}
      .dsh-report-reading,.dsh-report-reading-dock{--rr-bg:var(--dsw-alias-bg-layer-1,#fff);--rr-soft:var(--dsw-alias-bg-layer-2,#f5f7fa);--rr-ink:var(--dsw-alias-label-primary,#243244);--rr-muted:var(--dsw-alias-label-secondary,#687788);--rr-border:var(--dsw-alias-border-l1,#dce3eb);--rr-accent:var(--dsw-alias-brand-primary,#436cba);--rr-risk:color-mix(in srgb,#b47a24 78%,var(--rr-ink));--rr-support:color-mix(in srgb,#398b91 73%,var(--rr-ink));box-sizing:border-box;color:var(--rr-ink);font:13px/1.65 system-ui,'Microsoft YaHei',sans-serif;-webkit-app-region:no-drag}
      .dsh-report-reading{position:fixed;z-index:1150;right:max(16px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));width:min(860px,calc(100vw - 32px));height:min(820px,calc(100dvh - 72px));max-height:calc(100dvh - 72px);display:flex;flex-direction:column;overflow:hidden;background:var(--rr-bg);border:1px solid var(--rr-border);border-radius:15px;box-shadow:0 18px 70px #0003;animation:rr-enter 180ms ease-out both}
      .dsh-report-reading[data-wide=true]{width:min(1120px,calc(100vw - 32px));height:calc(100dvh - 72px)}
      .dsh-report-reading button:not(:where(.rr-document *)),.dsh-report-reading-dock button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--rr-border);border-radius:7px;background:var(--rr-bg);padding:4px 9px;min-height:29px;line-height:1.45}.dsh-report-reading button:not(:where(.rr-document *)):hover,.dsh-report-reading-dock button:hover{background:var(--rr-soft)}.dsh-report-reading button:not(:where(.rr-document *)):disabled{opacity:.45;cursor:default}.dsh-report-reading :focus-visible:not(:where(.rr-document *)),.dsh-report-reading-dock :focus-visible{outline:2px solid var(--rr-accent);outline-offset:2px}.dsh-report-reading button[data-primary]:not(:where(.rr-document *)){background:var(--rr-accent);color:var(--rr-on-accent,#fff);border-color:transparent}
      .dsh-report-reading .rr-head{display:flex;align-items:center;gap:10px;padding:13px 17px;border-bottom:1px solid var(--rr-border);flex:none}.dsh-report-reading .rr-head-title{flex:1;min-width:0}.dsh-report-reading .rr-head-title h2{font-size:14px;font-weight:650;margin:0}.dsh-report-reading .rr-head-title small{display:block;color:var(--rr-muted);font-size:10px;margin-top:1px}.dsh-report-reading .rr-head-actions{display:flex;gap:4px;flex:none}.dsh-report-reading .rr-head-actions button{font-size:11px;padding:4px 7px}
      .dsh-report-reading .rr-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:10px 17px;flex:none}
      .dsh-report-reading .rr-reading-mode{display:flex;align-items:center;gap:3px;padding:2px;border:1px solid var(--rr-border);border-radius:8px}.dsh-report-reading .rr-reading-mode button{border:0;background:transparent;min-height:27px;padding:3px 10px;font-size:11px;color:var(--rr-muted)}.dsh-report-reading .rr-reading-mode button[aria-pressed=true]{background:var(--rr-soft);color:var(--rr-ink);font-weight:600}.dsh-report-reading .rr-appearance{position:relative;font-size:10px;color:var(--rr-muted)}.dsh-report-reading .rr-appearance summary{cursor:pointer;list-style:none;padding:4px}.dsh-report-reading .rr-appearance summary::-webkit-details-marker{display:none}.dsh-report-reading .rr-appearance summary:after{content:'⌄';margin-left:5px}.dsh-report-reading .rr-appearance[open] summary:after{content:'⌃'}.dsh-report-reading .rr-appearance-options{position:absolute;z-index:3;top:calc(100% + 5px);right:0;width:max-content;max-width:calc(100vw - 42px);padding:9px;border:1px solid var(--rr-border);border-radius:9px;box-shadow:0 7px 22px #0002;background:var(--rr-bg)}.dsh-report-reading .rr-guide{display:flex;align-items:center;gap:3px 9px;flex-wrap:wrap;flex:none;margin:0 17px;padding:0 0 9px;border-bottom:1px solid var(--rr-border);font-size:10px;color:var(--rr-muted)}.dsh-report-reading .rr-guide>span{font-size:9px;margin-right:2px}.dsh-report-reading .rr-guide button{display:inline-flex;align-items:center;gap:5px;font-size:10px;border:0;border-radius:5px;background:transparent;min-height:24px;padding:2px 5px;color:var(--rr-muted)}.dsh-report-reading .rr-guide button[aria-pressed=true]{color:var(--rr-accent);background:var(--rr-soft)}.dsh-report-reading .rr-guide button[data-kind=risk]{color:var(--rr-risk)}.dsh-report-reading .rr-guide button>span{font-variant-numeric:tabular-nums;font-size:9px;opacity:.75}.dsh-report-reading .rr-reading-status{margin:0 auto 16px;max-width:740px;font-size:10px;line-height:1.75;color:var(--rr-muted)}.dsh-report-reading .rr-sr-only{position:absolute;clip:rect(0,0,0,0);clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}.dsh-report-reading .rr-document [data-rr-hidden=true]{display:none!important}.dsh-report-reading .rr-document button.rr-fold-toggle{display:flex;align-items:center;gap:7px;min-height:29px;max-width:100%;margin:.45em 0 .85em;padding:3px 7px;border:0;border-radius:5px;background:var(--rr-soft);color:var(--rr-muted);font:10px/1.7 system-ui,'Microsoft YaHei',sans-serif;text-align:left;cursor:pointer}.dsh-report-reading .rr-document button.rr-fold-toggle:before{content:'›';font-size:15px;line-height:1;transform-origin:center}.dsh-report-reading .rr-document button.rr-fold-toggle[aria-expanded=true]:before{transform:rotate(90deg)}.dsh-report-reading .rr-document button.rr-fold-toggle:hover{color:var(--rr-ink)}.dsh-report-reading .rr-document button.rr-fold-toggle:focus-visible,.dsh-report-reading .rr-document p:focus-visible{outline:2px solid var(--rr-accent);outline-offset:3px}.dsh-report-reading .rr-document p[data-rr-locate]{position:relative}.dsh-report-reading .rr-document p[data-rr-locate]:before{content:"";position:absolute;inset-inline-start:-11px;top:.28em;width:2px;height:1.35em;border-radius:2px;background:var(--rr-accent);pointer-events:none;animation:rr-locate 2200ms ease-out both}.dsh-report-reading .rr-document p[data-rr-locate=risk]:before{background:var(--rr-risk)}

      .dsh-report-reading .rr-content{overflow:auto;overscroll-behavior:contain;min-width:0;min-height:0;flex:1;padding:29px 34px 38px;scrollbar-gutter:stable}.dsh-report-reading .rr-document{max-width:740px;margin:0 auto;font-size:14px;line-height:1.95;overflow-wrap:anywhere}.dsh-report-reading .rr-document h1{font-size:1.65em;line-height:1.5;margin:1.4em 0 .75em;letter-spacing:-.02em}.dsh-report-reading .rr-document h2{font-size:1.3em;line-height:1.6;margin:1.65em 0 .7em;letter-spacing:-.01em}.dsh-report-reading .rr-document h3{font-size:1.1em;line-height:1.65;margin:1.4em 0 .55em}.dsh-report-reading .rr-document :is(h1,h2,h3):first-child{margin-top:0}.dsh-report-reading .rr-document p{margin:0 0 1.05em}.dsh-report-reading .rr-document strong{font-weight:650}.dsh-report-reading .rr-document :is(ul,ol){padding-inline-start:1.65em;margin:.7em 0 1.25em}.dsh-report-reading .rr-document li{padding-left:.15em;margin:.4em 0}.dsh-report-reading .rr-document li>p{margin:.45em 0}.dsh-report-reading .rr-document :not(pre)>code{font-size:.9em;overflow-wrap:anywhere}.dsh-report-reading .rr-document pre{max-width:100%;overflow:auto;border-radius:9px}.dsh-report-reading .rr-document table{max-width:100%;display:block;overflow:auto;border-collapse:collapse;font-size:.92em;margin:1.2em 0}.dsh-report-reading .rr-document :is(td,th){padding:8px 11px;border:1px solid var(--rr-border)}.dsh-report-reading .rr-document blockquote{margin:1.3em 0;padding:.1em 0 .1em 1em;border-left:2px solid var(--rr-border);color:var(--rr-muted)}.dsh-report-reading .rr-document hr{border:0;border-top:1px solid var(--rr-border);margin:1.8em 0}.dsh-report-reading .rr-document img{max-width:100%}
      .dsh-report-reading .rr-intro,.dsh-report-reading .rr-unavailable{max-width:740px;margin:0 auto 22px;color:var(--rr-muted);font-size:12px;line-height:1.8}.dsh-report-reading .rr-intro{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:0 0 17px;border-bottom:1px solid var(--rr-border)}.dsh-report-reading .rr-intro p{margin:0}.dsh-report-reading .rr-intro button{white-space:nowrap;font-size:11px}.dsh-report-reading .rr-unavailable{padding:28px 0}.dsh-report-reading .rr-unavailable h3{color:var(--rr-ink);font-size:17px;margin:0 0 10px}.dsh-report-reading .rr-unavailable button{margin-top:10px}.dsh-report-reading .rr-note{font-size:11px;color:var(--rr-muted);margin:12px auto 0;max-width:740px;line-height:1.75}
      .dsh-report-reading .rr-explanation{max-width:740px;margin:0 auto 18px;font-size:11px;color:var(--rr-muted);line-height:1.75}.dsh-report-reading .rr-explanation summary{cursor:pointer}.dsh-report-reading .rr-explanation p{margin:6px 0 0}.dsh-report-reading .rr-status{padding:7px 17px;background:var(--rr-soft);font-size:11px;flex:none;line-height:1.75}.dsh-report-reading .rr-status p{margin:0}.dsh-report-reading .rr-status details{margin-top:3px}.dsh-report-reading .rr-status summary{cursor:pointer}.dsh-report-reading .rr-footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 17px;border-top:1px solid var(--rr-border);font-size:10px;color:var(--rr-muted);flex:none}.dsh-report-reading .rr-footer>span{flex:1;min-width:120px;overflow-wrap:anywhere}.dsh-report-reading .rr-footer button{font-size:11px;min-height:27px}
      .dsh-report-reading-dock{position:fixed;z-index:1100;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));display:flex;align-items:center;gap:2px;max-width:calc(100vw - 32px);padding:3px 4px 3px 3px;background:var(--rr-bg);border:1px solid var(--rr-border);border-radius:18px;box-shadow:0 3px 16px #0002;animation:rr-enter 150ms ease-out both;font:12px/1.35 system-ui,sans-serif}.dsh-report-reading-dock button{border:0;background:transparent;border-radius:12px;min-height:28px;padding:2px 6px}.dsh-report-reading-dock button:first-child{display:flex;gap:7px;align-items:center;min-height:36px;padding-left:4px}.dsh-report-reading-dock .rr-dock-icon{display:inline-flex;align-items:center;justify-content:center;width:24px;height:26px;font-size:18px;color:var(--rr-accent)}.dsh-report-reading-dock button:last-child{width:24px;height:28px;color:var(--rr-muted);font-size:16px}.dsh-report-reading-dock[data-busy=true] .rr-dock-icon{opacity:.6}
      .dsh-report-reading .rr-document>div{color:var(--rr-ink)}.dsh-report-reading .rr-document h1{color:var(--rr-heading-1,var(--rr-accent))}.dsh-report-reading .rr-document h2{color:var(--rr-heading-2,var(--rr-accent))}.dsh-report-reading .rr-document :is(h3,h4,h5,h6){color:var(--rr-ink)}.dsh-report-reading .rr-document li::marker{color:var(--rr-muted)}.dsh-report-reading .rr-document a:not(:where(pre *,code *)){color:var(--rr-link,var(--rr-accent))}.dsh-report-reading .rr-document :not(pre)>code{color:var(--rr-ink)}.dsh-report-reading:not([data-reading-theme=system]) .rr-document :not(pre)>code{background-color:var(--rr-soft)}
      .dsh-report-reading .rr-theme-fields{display:grid;gap:8px}.dsh-report-reading .rr-theme-field{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:11px;color:var(--rr-ink)}.dsh-report-reading .rr-theme-field select{font:inherit;color:var(--rr-ink);background:var(--rr-bg);border:1px solid var(--rr-border);border-radius:6px;padding:4px 7px;min-height:29px;min-width:145px;max-width:190px}.dsh-report-reading .rr-theme-field select:disabled{opacity:.65}.dsh-report-reading .rr-theme-current,.dsh-report-reading .rr-theme-notice{margin:0;font-size:10px;color:var(--rr-muted);line-height:1.7;max-width:290px}.dsh-report-reading .rr-theme-notice{padding-top:3px}
      .dsh-report-reading .rr-appearance{margin-inline-start:auto}.dsh-report-reading .rr-readable-note{max-width:740px;margin:0 auto 24px;display:flex;align-items:flex-start;gap:12px;color:var(--rr-muted);font-size:11px}.dsh-report-reading .rr-readable-note p{flex:1;margin:0}.dsh-report-reading .rr-readable-note button{flex:none;font-size:10px}
      .dsh-report-reading .rr-readable-passage{position:relative;margin-bottom:1.15em;min-width:0}.dsh-report-reading .rr-readable-source{margin:0;color:var(--rr-muted)}
      .dsh-report-reading .rr-source-toggle{position:absolute;inset-inline-start:-28px;top:0;display:flex;align-items:center;justify-content:center;width:28px;height:28px;box-sizing:border-box;padding:0;border-radius:5px;list-style:none;cursor:pointer;color:var(--rr-muted);font:17px/1 system-ui,sans-serif;opacity:0;pointer-events:none;-webkit-tap-highlight-color:transparent}
      .dsh-report-reading .rr-source-toggle::-webkit-details-marker{display:none}.dsh-report-reading .rr-readable-passage:hover .rr-source-toggle,.dsh-report-reading .rr-readable-passage:focus-within .rr-source-toggle,.dsh-report-reading .rr-readable-source[open]>.rr-source-toggle{opacity:1;pointer-events:auto}
      .dsh-report-reading .rr-source-toggle:hover{color:var(--rr-accent);background:var(--rr-soft)}.dsh-report-reading .rr-source-toggle:focus-visible{opacity:1;outline:2px solid var(--rr-accent);outline-offset:1px}
      .dsh-report-reading .rr-readable-original{border-inline-start:2px solid var(--rr-border);padding:3px 0 1px 12px;margin:.35em 0 1em;font-size:.94em;line-height:1.85}
      .dsh-report-reading .rr-source-caption{font-size:10px;color:var(--rr-muted);margin-bottom:5px}.dsh-report-reading .rr-readable-original :last-child{margin-bottom:0}
      @media(hover:none),(pointer:coarse){.dsh-report-reading .rr-source-toggle{opacity:.55;pointer-events:auto}}
      @media(max-width:600px){.dsh-report-reading .rr-readable-document{padding-inline-start:13px;box-sizing:border-box}}
      @keyframes rr-enter{from{opacity:0;transform:translateY(7px) scale(.99)}to{opacity:1;transform:none}}@keyframes rr-locate{0%,70%{opacity:.9}100%{opacity:0}}@media(prefers-reduced-motion:reduce){.dsh-report-reading,.dsh-report-reading-dock{animation:none;scroll-behavior:auto}.dsh-report-reading .rr-document p[data-rr-locate]:before{animation:none;opacity:.9}}
      .dsh-report-reading .rr-review-nav,.dsh-report-reading .rr-review-marker{display:flex;align-items:center;gap:4px 10px;flex-wrap:wrap;font-size:12px;color:var(--rr-muted)}
      .dsh-report-reading .rr-review-nav{max-width:740px;margin:0 auto 18px;padding-bottom:8px;border-bottom:1px solid var(--rr-border)}
      .dsh-report-reading .rr-review-marker{margin:0 0 5px}.dsh-report-reading .rr-review-marker span{border-inline-start:2px solid var(--rr-accent);padding-inline-start:7px}
      .dsh-report-reading :is(.rr-review-nav,.rr-review-marker) button{font:inherit;color:var(--rr-accent);border:0;background:transparent;padding:3px 2px;text-decoration:underline;text-underline-offset:3px}
      .dsh-report-reading .rr-readable-passage:focus-visible{outline:2px solid var(--rr-accent);outline-offset:4px}
      .dsh-report-reading .rr-reading-mode{position:relative;isolation:isolate;display:grid;grid-template-columns:repeat(4,1fr);max-width:100%;box-sizing:border-box}
      .dsh-report-reading .rr-reading-mode::before{content:'';position:absolute;z-index:-1;pointer-events:none;inset:2px auto 2px 2px;width:calc((100% - 13px) / 4);border-radius:7px;background:color-mix(in srgb,var(--rr-accent) 10%,var(--rr-bg));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--rr-accent) 24%,transparent)}
      .dsh-report-reading .rr-reading-mode:has(>button:nth-child(2)[aria-pressed=true])::before{transform:translateX(calc(100% + 3px))}
      .dsh-report-reading .rr-reading-mode:has(>button:nth-child(3)[aria-pressed=true])::before{transform:translateX(calc(200% + 6px))}
      .dsh-report-reading .rr-reading-mode:has(>button:nth-child(4)[aria-pressed=true])::before{transform:translateX(calc(300% + 9px))}
      .dsh-report-reading .rr-reading-mode button[aria-pressed=true]{background:transparent}
      .dsh-report-reading .rr-head-actions button:enabled:active{background-color:color-mix(in srgb,var(--rr-accent) 16%,var(--rr-bg))}
      .dsh-report-reading .rr-status p+button{margin-block-start:5px}
      @media(prefers-reduced-motion:no-preference){
        .dsh-report-reading .rr-reading-mode::before{transition:transform 160ms cubic-bezier(.2,.8,.2,1)}
        .dsh-report-reading :is(.rr-head-actions,.rr-guide,.rr-intro,.rr-status,.rr-footer,.rr-review-nav,.rr-readable-note) button:enabled{transition:background-color 120ms ease-out,box-shadow 120ms ease-out,transform 100ms ease-out}
        .dsh-report-reading :is(.rr-head-actions,.rr-guide,.rr-intro,.rr-status,.rr-footer,.rr-review-nav,.rr-readable-note) button:enabled:active{transform:translateY(1px);transition-duration:50ms}
        @keyframes rr-reveal{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
        .dsh-report-reading :is(.rr-appearance[open]>.rr-appearance-options,.rr-readable-original,.rr-explanation[open]>p){animation:rr-reveal 150ms ease-out}
        .dsh-report-reading .rr-document .rr-fold-toggle::before{transition:transform 140ms ease-out}
      }
      @media(max-width:600px){.dsh-report-reading,.dsh-report-reading[data-wide=true]{right:7px;bottom:max(7px,env(safe-area-inset-bottom));width:calc(100vw - 14px);height:calc(100dvh - 60px);max-height:calc(100dvh - 60px);border-radius:12px}.dsh-report-reading .rr-head{padding:10px;gap:5px}.dsh-report-reading .rr-head-title h2{font-size:13px}.dsh-report-reading .rr-head-title small{font-size:9px}.dsh-report-reading .rr-head-actions{gap:3px}.dsh-report-reading .rr-head-actions button{font-size:10px;padding:4px 6px}.dsh-report-reading .rr-toolbar{padding:9px 10px;gap:4px}.dsh-report-reading .rr-content{padding:23px 17px 30px}.dsh-report-reading .rr-document{font-size:14px;line-height:1.95}.dsh-report-reading .rr-intro{align-items:flex-start;gap:9px;font-size:11px}.dsh-report-reading .rr-footer{padding:8px 10px}.dsh-report-reading .rr-status{padding:7px 10px}}
      .dsh-report-reading[data-pinned=true]{position:relative!important;inset:auto!important;transform:none!important;z-index:0;width:100%!important;min-width:0!important;height:100%!important;max-height:100%!important;border:0;border-radius:0;box-shadow:none;container-type:inline-size;container-name:dsh-floating-report}
      .dsh-report-reading[data-pinned=true] .rr-head{cursor:auto;touch-action:auto}
      .dsh-report-reading[data-pinned=true] .rr-reading-mode{min-width:0;grid-template-columns:repeat(4,minmax(0,1fr))}
      .dsh-report-reading .rr-reading-mode[data-comparing=true]::before{display:none}
      .dsh-report-reading[data-pinned=true] .rr-content{padding:18px 14px}
      .dsh-report-reading[data-pinned=true] .rr-toolbar,.dsh-report-reading[data-pinned=true] .rr-head{padding:8px;gap:4px}
      .dsh-report-reading[data-pinned=true] .rr-head small{display:none}
      @media(max-width:760px){.dsh-report-reading:not([data-pinned=true]) .rr-pin{display:none}}
      @media(max-width:330px){.dsh-report-reading .rr-head-title small{display:none}.dsh-report-reading .rr-head-actions button{padding:3px 5px;min-width:26px}.dsh-report-reading .rr-toolbar{align-items:flex-start}.dsh-report-reading .rr-content{padding:18px 13px}}
    `;
    const reportReadingListeners=new Set();
    const reportReadingRuntime={root:null,container:null,target:null,minimized:false,previousFocus:null,
      open(sessionId,seq,markdownOwner,location){
        if(typeof createChatRoot!=='function')throw Error('当前客户端暂不支持独立阅读页，请升级 DSH。');
        if(chatRuntime.opened&&!chatRuntime.minimized)chatRuntime.setMinimized(true);
        if(!this.root){this.container=document.createElement('div');this.container.dataset.personaShell='report-reading-runtime';document.body.appendChild(this.container);this.root=createChatRoot(this.container);}
        if(readerPinned&&this.target?.sessionId!==sessionId)placeReader(false);
        if(this.target?.sessionId!==sessionId||this.target?.seq!==seq)this.scrollRestore=undefined;
        this.returnDock=location?.workSearch?chatRuntime.revision:undefined;
        this.previousFocus=location?.workSearch?null:document.activeElement;
        this.minimized=false;this.target={sessionId,seq};
        this.root.render(h(ReportVisualizationWindow,{key:rowKey(sessionId,seq),sessionId,seq,markdownOwner,location,onClose:()=>this.close()}));
        if(readerPinned)pinReader();else notifyReaders();
        for(const notify of reportReadingListeners)notify(false);
      },
      minimize(){if(readerPinned||!this.target||this.minimized)return;this.minimized=true;for(const notify of reportReadingListeners)notify(true);},
      restore(){if(!this.target)return;if(chatRuntime.opened&&!chatRuntime.minimized)chatRuntime.setMinimized(true);this.minimized=false;for(const notify of reportReadingListeners)notify(false);},
      close(){
        this.root?.render(null);this.target=null;placeReader(false);this.scrollRestore=undefined;this.minimized=false;
        if(this.returnDock===chatRuntime.revision&&chatRuntime.opened&&chatRuntime.minimized){
          // Escape may arrive before the minimize transition has mounted the dock.
          if(!chatRuntime.container?.querySelector('.dsh-persona-chat-dock'))cancelChatMotion();
          chatRuntime.container?.querySelector('.dsh-persona-chat-dock > button')?.focus({preventScroll:true});
        }else if(this.previousFocus?.isConnected)this.previousFocus.focus({preventScroll:true});
        this.previousFocus=null;this.returnDock=undefined;
      },
      dispose(){clearReaderPinTimer();readerPinned=false;this.scrollRestore=undefined;readerActivities.clear();notifyReaders();this.root?.unmount();this.container?.remove();this.root=null;this.container=null;this.target=null;this.minimized=false;this.previousFocus=null;this.returnDock=undefined;reportReadingListeners.clear();}
    };
    const reportReadingError=reason=>({
      'report-not-found':'这份报告尚未保留完整原文。可以在后续任务的最终汇报中使用阅读页。',
      'report-unavailable':'这份报告尚未保留完整原文。可以在后续任务的最终汇报中使用阅读页。',
      'source-unavailable':'这份报告没有可读取的完整原文。',
      'report-incomplete':'报告还没有完整结束，请等最终汇报完成后再打开。',
      'report-too-long':'原报告超过本次分析的上限，没有截断处理。请在工作会话查看完整原文。',
      'too-long':'原报告超过本次可整理的上限，没有截断处理。',
      'report-source-changed':'这份报告的原文已更新，请重新读取后再整理。',
      'report-visualization-conflict':'报告原文或整理设置已变化，请重新读取后再试。',
      'report-visualization-invalid':'这次整理未通过内容或原文依据检查，原报告和已有阅读页均保留。',
      'report-invalid-output':'这次整理未通过检查，原报告和已有阅读页均保留。',
      'report-visualization-busy':'这份报告正在整理，请稍后重新读取。',
      'report-busy':'这份报告正在整理，请稍后重新读取。',
      'report-request-conflict':'本次整理请求已变化，请重新读取后再试。',
      'report-capacity':'同时整理的报告较多，请等已有任务完成后再试。',
      'report-model-unavailable':'暂时没有可用模型，请在设置中选择转述或报告阅读模型。',
      'report-thinking-unavailable':'当前报告阅读模型无法启用思考。原文和已有顺畅稿均保留。',
      'report-save-failed':'这次阅读页没有保存成功，原报告和已有阅读页均保留，可以重新整理。',
      'report-timeout':'这次整理等待超时，原报告和已有阅读页均保留，可以手动重试。',
      'report-cancelled':'这次整理已停止，原报告和已有阅读页均保留。',
      'storage-not-ready':'本地保存服务尚未就绪，请稍后重新读取。',
      'model-unavailable':'暂时没有可用模型，请在设置中选择转述或报告阅读模型。',
      'disposed':'插件已重载，请关闭后重新打开阅读页。',
    }[reason]??'这次读取或整理没有完成，原报告和已有阅读页均保留，可以手动重试。');
    function reportIssueExplanation(issue){
      const code=typeof issue?.code==='string'?issue.code:'';
      if(code==='readable-all-fallback')return'这次返回的正文没有可采用的段落。当前显示的仍是上次保存的顺畅稿，没有自动重试。';
      if(code==='source-invalid')return'原文快照暂时无法核对。请先重新读取这份报告，再决定是否重新生成。';
      if(/(?:refs?|reference|citation|evidence)/i.test(code))return'有内容缺少有效的原文依据，无法安全整理。请先查看原文，或手动重新生成一次。';
      if(/(?:number|literal|command|path|version|ground)/i.test(code))return'有数字、路径或命令无法与引用的原文对应。为避免改错技术内容，这次没有采用该结果。';
      if(/(?:length|long|limit|budget)/i.test(code))return'返回的内容超过阅读页的长度限制。原文没有被截断；可以尝试使用输出更简洁的模型。';
      if(code==='explanation-status-change')return'这次解释中的数量、对象或结果和引用的原文不一致，保留了已有内容。';
      if(/(?:state|badge|status)/i.test(code))return'返回的验证状态无法从原文确认，这次没有把它当成已验证的结果。';
      if(/(?:unsafe|execut|script|html)/i.test(code))return'返回内容含有阅读页不支持的代码或界面指令，因此没有显示。原文仍可查看。';
      if(/(?:json|schema|format|field|type|duplicate|structure|template)/i.test(code))return'模型返回的结构没有完整匹配阅读页格式。这通常是输出格式问题，原文和已有结果没有改变。';
      return'这次返回内容未能完成格式或原文依据核对。没有自动追加模型调用，原文与已有阅读页仍然保留。';
    }
    function useReportReadingLayout(root,source,plan,focused,jump,onStatus,active=true,onExplain){
      const explainRef=React.useRef(onExplain);explainRef.current=onExplain;
      const opened=React.useRef({hash:source.hash,ids:new Set()}),handledJump=React.useRef(null),continuity=React.useRef(null),locator=React.useRef(null),activeView=React.useRef(active);
      activeView.current=active;
      const clearLocator=()=>{const own=locator.current;if(!own)return;locator.current=null;own.view.clearTimeout(own.timer);
        if(own.blur)own.node.removeEventListener('blur',own.blur);
        for(const [name,value]of own.attrs){if(own.node.getAttribute(name)!==value.written)continue;if(value.before===null)own.node.removeAttribute(name);else own.node.setAttribute(name,value.before);}};
      useLayoutEffect(()=>{if(!active)clearLocator();return clearLocator;},[active,source.hash]);
      if(opened.current.hash!==source.hash){opened.current={hash:source.hash,ids:new Set()};handledJump.current=null;continuity.current=null;}
      useLayoutEffect(()=>{
        const element=root.current,view=element?.ownerDocument.defaultView;if(!active||!element||!view)return;
        let frame,live=true,observer,records=[],targets=new Map(),foldRecords=[],explainButtons=[];
        const normalize=text=>String(text??'').replace(/\s+/gu,' ').trim();
        const remember=(node,name,value)=>{let record=records.find(item=>item.node===node);if(!record){record={node,attrs:new Map()};records.push(record);}if(!record.attrs.has(name))record.attrs.set(name,{before:node.getAttribute(name),written:value});else record.attrs.get(name).written=value;
          if(value===null)node.removeAttribute(name);else node.setAttribute(name,value);};
        const clear=()=>{for(const item of foldRecords)item.button.remove();foldRecords=[];
          for(const button of explainButtons)button.remove();explainButtons=[];
          for(const {node,attrs}of records)for(const [name,value]of attrs){if(node.getAttribute(name)!==value.written)continue;if(value.before===null)node.removeAttribute(name);else node.setAttribute(name,value.before);}records=[];};
        const report=()=>onStatus?.({targets:[...targets.keys()],foldable:[...targets.values()].filter(item=>item.entry.foldable===true&&item.entry.keep===false).length,folded:foldRecords.filter(item=>!opened.current.ids.has(item.entry.blockId)).length});
        const observe=()=>observer?.observe(element,{subtree:true,childList:true,characterData:true});
        const visibleAnchor=()=>{const content=element.closest('.rr-content');if(!content)return null;const top=content.getBoundingClientRect().top;
          const node=[...element.querySelectorAll('p')].find(paragraph=>!paragraph.closest('[hidden]')&&paragraph.getBoundingClientRect().bottom>top+10);
          return node?{node,top:node.getBoundingClientRect().top-top,hash:source.hash}:null;};
        const setDisclosure=(record,expanded)=>{
          if(expanded){remember(record.node,'hidden',null);remember(record.node,'data-rr-hidden',null);}else{remember(record.node,'hidden','');remember(record.node,'data-rr-hidden','true');}
          record.button.textContent=expanded?'收起这段说明':'展开这段说明';record.button.setAttribute('aria-expanded',String(expanded));
          const preview=record.entry.matchText.slice(0,96);record.button.title=preview;
          record.button.setAttribute('aria-label',(expanded?'收起':'展开')+'第 '+record.index+' 段说明：'+preview);
        };
        const apply=()=>{frame=undefined;if(!live||!activeView.current||!element.isConnected)return;observer?.disconnect();
          const focusedBlock=foldRecords.find(item=>item.button===element.ownerDocument.activeElement)?.entry.blockId;
          const content=element.closest('.rr-content'),previous=continuity.current?.hash===source.hash&&continuity.current.node.isConnected?continuity.current:visibleAnchor();continuity.current=null;
          const anchor=previous?.node,oldTop=previous?.top;
          clear();targets=new Map();
          if(plan?.sourceHash!==source.hash||!Array.isArray(plan?.entries)||source.blocks.map(block=>block.text).join('')!==source.text){report();observe();return;}
          const paragraphs=[...element.querySelectorAll('p')],byText=new Map(),entryTexts=new Map(),sourceBlocks=new Map();let offset=0;
          for(const block of source.blocks){sourceBlocks.set(block.id,{...block,start:offset});offset+=block.text.length;}
          for(const node of paragraphs){const text=normalize(node.textContent);if(text)byText.set(text,[...(byText.get(text)??[]),node]);}
          for(const entry of plan.entries)if(typeof entry.matchText==='string'&&normalize(entry.matchText))entryTexts.set(normalize(entry.matchText),(entryTexts.get(normalize(entry.matchText))??0)+1);
          for(const entry of plan.entries){const text=typeof entry.matchText==='string'?normalize(entry.matchText):'',matches=byText.get(text),block=sourceBlocks.get(entry.blockId);
            if(!text||entryTexts.get(text)!==1||matches?.length!==1||!block||block.kind==='code'||entry.start!==block.start||entry.end!==block.start+block.text.length)continue;
            const node=matches[0];if(node.closest('li,table,blockquote,pre,code,button,svg,math,.katex,[hidden]')||node.querySelector('a,button,input,textarea,svg,math,.katex,[data-no-emphasis]'))continue;
            targets.set(entry.blockId,{entry,node});
          }
          const pending=locator.current;if(pending&&(!pending.node.isConnected||targets.get(pending.blockId)?.node!==pending.node))clearLocator();
          if(explainRef.current)for(const {node,entry} of targets.values()){
            const button=element.ownerDocument.createElement('button');
            button.type='button';button.className='rr-ex-point';button.title='解释这段';
            button.setAttribute('aria-label','解释原文第 '+entry.blockId.slice(1)+' 段');
            button.addEventListener('click',()=>explainRef.current?.(entry.blockId));
            remember(node,'data-explain-ref',entry.blockId);node.append(button);explainButtons.push(button);
          }
          const requested=activeView.current&&jump?.sourceHash===source.hash&&handledJump.current!==jump.token?targets.get(jump.blockId):null;
          if(requested)opened.current.ids.add(jump.blockId);
          if(focused)for(const {entry,node}of targets.values())if(entry.foldable===true&&entry.keep===false){
            const button=element.ownerDocument.createElement('button'),index=plan.entries.findIndex(item=>item.blockId===entry.blockId)+1;
            button.type='button';button.className='rr-fold-toggle';button.dataset.rrOwned='fold';
            const id=node.id||'rr-'+source.hash.slice(0,12)+'-'+entry.blockId;remember(node,'id',id);button.setAttribute('aria-controls',id);
            const record={entry,node,button,index};foldRecords.push(record);setDisclosure(record,opened.current.ids.has(entry.blockId));node.before(button);
            button.addEventListener('click',()=>{observer?.disconnect();const expanded=!opened.current.ids.has(entry.blockId);
              if(expanded)opened.current.ids.add(entry.blockId);else opened.current.ids.delete(entry.blockId);
              setDisclosure(record,expanded);report();observe();});
          }
          if(requested){handledJump.current=jump.token;clearLocator();
            const own={node:requested.node,blockId:jump.blockId,view,attrs:new Map(),timer:null};
            const locate=(name,value)=>{own.attrs.set(name,{before:own.node.getAttribute(name),written:value});own.node.setAttribute(name,value);};
            locate('data-rr-locate',requested.entry.role==='risk'?'risk':'context');
            if(jump.keyboard)locate('tabindex','-1');
            locator.current=own;own.timer=view.setTimeout(()=>{if(locator.current!==own)return;own.timer=null;
              const cue=own.attrs.get('data-rr-locate');if(own.node.getAttribute('data-rr-locate')===cue.written){if(cue.before===null)own.node.removeAttribute('data-rr-locate');else own.node.setAttribute('data-rr-locate',cue.before);}own.attrs.delete('data-rr-locate');
              // Removing tabindex while the paragraph is focused makes Chromium drop keyboard focus.
              if(own.attrs.has('tabindex')&&own.node.ownerDocument.activeElement===own.node){own.blur=()=>{if(locator.current===own)clearLocator();};own.node.addEventListener('blur',own.blur,{once:true});}
              else clearLocator();},2200);
            if(content){const bounds=content.getBoundingClientRect();content.scrollTop+=requested.node.getBoundingClientRect().top-bounds.top-18;}
            if(jump.keyboard)requested.node.focus({preventScroll:true});
          }else if(content&&anchor?.isConnected&&oldTop!==undefined){const replacement=anchor.hidden?foldRecords.find(item=>item.node===anchor)?.button:anchor;
            if(replacement)content.scrollTop+=replacement.getBoundingClientRect().top-content.getBoundingClientRect().top-oldTop;}
          if(!requested&&focusedBlock)foldRecords.find(item=>item.entry.blockId===focusedBlock)?.button.focus({preventScroll:true});
          report();observe();
        };
        const schedule=()=>{if(frame===undefined)frame=view.requestAnimationFrame(apply);};
        observer=typeof view.MutationObserver==='function'?new view.MutationObserver(schedule):null;apply();
        return()=>{live=false;observer?.disconnect();if(frame!==undefined)view.cancelAnimationFrame(frame);clearLocator();continuity.current=activeView.current?visibleAnchor():null;clear();};
      },[source.hash,source.text,source.blocks,plan,focused,jump,active]);
    }
    function ReportOriginalDocument({source,readingPlan,focused,jump,onReadingStatus,active,media,onExplain}){
      const root=React.useRef(null);
      const markdown=React.useMemo(()=>renderMarkdown(source.text,false,{margin:0},media),[source.text,media]);
      useReportReadingLayout(root,source,readingPlan,focused,jump,onReadingStatus,active,onExplain);
      return h('div',{ref:root,className:'rr-document','data-source-hash':source.hash,'aria-label':'原始报告全文'},markdown);
    }
    function readableReportMatches(value,source){
      return value?.schemaVersion===3&&Array.isArray(value.blocks)&&value.blocks.length===source.blocks.length
        &&value.blocks.every((block,index)=>block?.ref===source.blocks[index].id&&typeof block.text==='string'&&block.text.trim());
    }
    function readableReviewLocations(warnings,length){
      const marked=new Map(),unlocated=new Set();
      for(const warning of Array.isArray(warnings)?warnings:[]){
        const code=warning?.code;
        if(code!=='readable-block-original'&&code!=='readable-wording-review')continue;
        const match=/^\$\.blocks\[(0|[1-9]\d*)\](?:\.text)?$/.exec(warning.path);
        const index=match?Number(match[1]):-1;
        if(index<0||index>=length){unlocated.add(code);continue;}
        if(!marked.has(index)||code==='readable-block-original')marked.set(index,code);
      }
      return {marked,ordered:[...marked.keys()].sort((a,b)=>a-b),unlocated};
    }
    function ReportReadableSource({text,media,references}){
      const [expanded,setExpanded]=React.useState(false);
      const original=React.useMemo(()=>expanded?renderMarkdown(text,false,{margin:0},media,references):null,[expanded,text,media,references]);
      return h('details',{className:'rr-readable-source',onToggle:event=>setExpanded(event.currentTarget.open)},
        h('summary',{className:'rr-source-toggle',title:expanded?'收起本段原文':'核对本段原文','aria-label':'核对本段原文'},
          h('span',{'aria-hidden':true},'↔'),h('span',{className:'rr-sr-only'},'核对原文')),
        expanded?h('div',{className:'rr-readable-original',role:'region','aria-label':'本段原文'},h('div',{className:'rr-source-caption'},'原文'),original):null);
    }
    function ReportReadableDocument({source,result,warnings,media,onExplain}){
      const root=React.useRef(null);
      const passages=React.useMemo(()=>result.blocks.map((block,index)=>({ref:block.ref,text:block.text,
        original:source.blocks[index].text,references:source.blocks[index].kind!=='code',content:renderMarkdown(block.text,false,{margin:0},media,source.blocks[index].kind!=='code')})),[source,result,media]);
      const {marked,ordered,unlocated}=React.useMemo(()=>readableReviewLocations(warnings,passages.length),[warnings,passages.length]);
      const locate=index=>{
        const section=root.current?.children[index],pane=root.current?.closest('.rr-content');
        if(!pane||!section||section.dataset.readableRef!==passages[index]?.ref)return;
        section.focus({preventScroll:true});
        pane.scrollTop+=section.getBoundingClientRect().top-pane.getBoundingClientRect().top-18;
      };
      return h(React.Fragment,null,
        ordered.length?h('nav',{className:'rr-review-nav','aria-label':'顺畅稿段落核对'},h('span',null,'已标出 '+ordered.length+' 段'),h('button',{type:'button',onClick:()=>locate(ordered[0])},'查看第一处')):null,
        unlocated.has('readable-block-original')?h('p',{className:'rr-reading-status'},'部分段落保留了原文，可就地核对。'):null,
        unlocated.has('readable-wording-review')?h('p',{className:'rr-reading-status'},'部分表达建议对照原文核对。'):null,
        h('div',{ref:root,className:'rr-document rr-readable-document','data-source-hash':source.hash,'aria-label':'顺畅阅读稿'},
        ...passages.map((block,index)=>{
          const code=marked.get(index),label=code==='readable-block-original'?'已保留原文':'建议核对措辞';
          return h('section',{key:block.ref,className:'rr-readable-passage','data-readable-ref':block.ref,
            ...(code?{tabIndex:-1,'aria-label':'第 '+(index+1)+' 段：'+label}:{})},
          code?h('div',{className:'rr-review-marker'},h('span',null,label),ordered.length>1?h('button',{type:'button',onClick:()=>locate(ordered[(ordered.indexOf(index)+1)%ordered.length])},'下一处'):null):null,block.content,
          block.text.trim()!==block.original.trim()?h(ReportReadableSource,{text:block.original,media,references:block.references}):null,
          h('button',{type:'button',className:'rr-ex-point',title:'解释这段','aria-label':'解释原文第 '+(index+1)+' 段',onClick:()=>onExplain(block.ref)}));
        })));
    }
    const READABLE_NOTICE_KEY='dsh-persona-shell:readable-notice:v1';
    function readableLocalDate(){const date=new Date();return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');}
    function readableNoticeDismissedToday(){try{return localStorage.getItem(READABLE_NOTICE_KEY)===readableLocalDate();}catch{return false;}}
    function ReadableGenerationNotice({onClose,onConfirm,explanation}){
      const [today,setToday]=React.useState(false),content=React.useRef(null),cancel=React.useRef(null);
      useLayoutEffect(()=>{const dialog=content.current?.closest('dialog');if(!dialog)return;cancel.current?.focus({preventScroll:true});
        const trap=event=>{if(event.key!=='Tab')return;const controls=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),[tabindex="0"]')].filter(node=>!node.closest('[hidden]'));
          const first=controls[0],last=controls.at(-1),active=dialog.ownerDocument.activeElement;
          if((event.shiftKey&&(active===first||!dialog.contains(active)))||(!event.shiftKey&&(active===last||!dialog.contains(active)))){event.preventDefault();(event.shiftKey?last:first)?.focus();}};
        dialog.addEventListener('keydown',trap,true);return()=>dialog.removeEventListener('keydown',trap,true);},[]);
      return h(ActionDialog,{title:'生成前请留意',onClose},h('div',{ref:content},
        explanation?h(React.Fragment,null,
          h('p',null,'本次会将完整原始报告'+(explanation.previousQuestion?'、上一问和当前问题':explanation.question?'和你填写的关注点':'')+'发给报告阅读模型，预计调用一次。'+(explanation.focusRef?'将重点解释第 '+explanation.focusRef.slice(1)+' 段，同时参考前后条件。':'')),
          h('p',null,explanation.focusRef||explanation.question?'本次解读只在当前阅读窗口保留。':'成功后将保存为本报告的整篇解释。','模型可能遗漏或误解信息，请对照原文核对。')):
          h('p',null,'顺畅稿由模型润色，不保证信息准确，也可能遗漏内容或改变原意。重要结论和操作条件，请对照原文核对。'),
        h('label',{style:{display:'flex',alignItems:'center',gap:8}},h('input',{type:'checkbox',checked:today,onChange:event=>setToday(event.target.checked)}),'今日不再提醒'),
        h('div',{className:'dsh-persona-action-buttons'},h('button',{ref:cancel,type:'button',onClick:onClose},'取消'),
          h('button',{type:'button','data-primary':'',onClick:()=>onConfirm(today)},'确认生成'))));
    }
    function ReportVisualizationWindow({sessionId,seq,onClose,markdownOwner,location}){
      useReaderUpdates();
      const pinned=readerPinned&&reportReadingRuntime.target?.sessionId===sessionId&&readerPanes.has(sessionId);
      const readingTheme=useReportTheme(),themeStyle={...readingTheme.theme.vars,colorScheme:readingTheme.theme.appearance};
      const [data,setData]=React.useState(null),[loading,setLoading]=React.useState(true),[busy,setBusy]=React.useState(false),[info,setInfo]=React.useState(''),[issue,setIssue]=React.useState(null);
      const [wide,setWide]=React.useState(false),[minimized,setMinimized]=React.useState(reportReadingRuntime.minimized);
      const [focused,setFocused]=React.useState(false),[readingStatus,setReadingStatus]=React.useState({targets:[],foldable:0,folded:0}),[jump,setJump]=React.useState(null),[guidePosition,setGuidePosition]=React.useState(null);
      const [view,setView]=React.useState('original'),[visited,setVisited]=React.useState(false);
      const [comparison,setComparison]=React.useState(false);
      const readable=view==='readable',explaining=view==='explanation',original=view==='original'&&!comparison;
      const {state:readerState}=useHostState(sessionId,seq);
      const records=readerState?.reports;
      const record=records?.find(item=>item.seq===seq);
      const prior=records?.filter(item=>item.final&&Number.isSafeInteger(item.seq)&&item.seq<seq).sort((a,b)=>b.seq-a.seq)??[];
      const [readableData,setReadableData]=React.useState(null),[readableLoading,setReadableLoading]=React.useState(false),[readableBusy,setReadableBusy]=React.useState(false),[readableInfo,setReadableInfo]=React.useState(''),[readableIssue,setReadableIssue]=React.useState(null);
      const [readableNotice,setReadableNotice]=React.useState(null),readableNoticeRef=React.useRef(null);
      const [readableRetry,setReadableRetry]=React.useState(null);
      const readableLifetime=React.useRef({live:true,revision:0,abort:null,task:null,loadedHash:null});
      const guideCursors=React.useRef(new Map()),jumpSequence=React.useRef(0);
      const lifetime=React.useRef({live:true,revision:0,abort:null,task:null}),heading=React.useRef(null),surface=React.useRef(null),dock=React.useRef(null),dockSurface=React.useRef(null),readingPosition=React.useRef(0);
      const modePositions=React.useRef({original:0,readable:0,explanation:0}),jumping=React.useRef(false);
      const indexChanged=readerState?.instanceId!==data?.observedState?.instanceId||readerState?.rev!==data?.observedState?.rev;
      const stale=indexChanged&&!!data?.source&&Array.isArray(records)&&(!record?.final||record.available===false||record.hash&&record.hash!==data.source.hash);
      const source=stale?undefined:data?.source,result=stale?undefined:data?.result;
      const explanation=useReportExplanation(source,explaining,busy||loading||readableBusy,minimized);
      const floating=useFloatingWindow({id:'report-reading',ref:surface,active:!minimized&&!pinned,wide,onWideChange:setWide,minWidth:320,minHeight:300});
      useFloatingDock(dockSurface,minimized);
      const latest=React.useRef(data);latest.current=data;
      const clearReadableNotice=()=>{readableNoticeRef.current=null;setReadableNotice(null);};
      const stop=()=>{const own=lifetime.current,task=own.task;own.revision++;own.abort?.abort();own.abort=null;own.task=null;
        if(task)void actionRequest('report-visualization',{action:'cancel',sessionId,seq,presentation:'emphasis',requestId:task.requestId,sourceHash:task.hash}).catch(()=>{});};
      const stopReadable=()=>{clearReadableNotice();setReadableRetry(null);const own=readableLifetime.current,task=own.task;task?.untrack?.();own.revision++;own.abort?.abort();own.abort=null;own.task=null;
        if(task)void actionRequest('report-visualization',{action:'cancel',sessionId,seq,presentation:'readable',requestId:task.requestId,sourceHash:task.hash}).catch(()=>{});};
      const acceptReadable=(value,source)=>{
        if(!value?.source||value.source.sessionId!==sessionId||value.source.seq!==seq||value.source.hash!==source.hash)throw Error('report-source-changed');
        if(value.result&&!readableReportMatches(value.result,source))throw Error('report-invalid-output');
        if(!value.result&&value.cached!==false)throw Error('report-invalid-output');
        setReadableData(value);
      };
      const loadReadable=async(force=false)=>{const own=readableLifetime.current,source=latest.current?.source;
        if(!source||(!force&&own.loadedHash===source.hash)||own.abort)return;
        stopReadable();const token=own.revision,abort=new AbortController();own.abort=abort;setReadableLoading(true);setReadableInfo('');setReadableIssue(null);
        try{const response=await fetch(ROUTE+'/report-visualization?session='+encodeURIComponent(sessionId)+'&seq='+seq+'&presentation=readable',{signal:abort.signal});const value=await response.json();
          if(!own.live||token!==own.revision)return;if(!response.ok)throw Object.assign(Error(value.error??value.reason),{issue:value.issue});
          if(latest.current?.source?.hash!==source.hash)throw Error('report-source-changed');acceptReadable(value,source);own.loadedHash=source.hash;
        }catch(error){if(own.live&&token===own.revision&&!abort.signal.aborted){setReadableInfo(reportReadingError(error.message));setReadableIssue(error.issue??null);}}
        finally{if(own.live&&token===own.revision){own.abort=null;setReadableLoading(false);}}
      };
      const generateReadable=async({regenerate,hash,withoutThinking})=>{const own=readableLifetime.current,source=latest.current?.source;
        // Local jobs own the live busy state. A cache read's running flag is only a snapshot;
        // the Host still rejects a conflicting job without permanently disabling this action.
        if(!source||source.hash!==hash||!own.live||own.abort||own.task||reportReadingRuntime.minimized||readableBusy||readableLoading||busy||loading||!latest.current?.available)return;
        stopReadable();const token=own.revision,abort=new AbortController(),requestId=chatNonce();own.abort=abort;own.task={requestId,hash:source.hash,ids:{sessionId,seq,presentation:'readable'}};
        trackReaderJob(own.task,()=>requestStop(true));setReadableBusy(true);setReadableInfo('正在整理句子，原文和已有顺畅稿保留。');setReadableIssue(null);
        try{const response=await fetch(ROUTE+'/report-visualization',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:'generate',sessionId,seq,presentation:'readable',sourceHash:hash,requestId,...(regenerate?{regenerate:true}:{}),...(withoutThinking?{thinking:false}:{})})});const value=await response.json();
          if(!own.live||token!==own.revision)return;if(!response.ok)throw Object.assign(Error(value.error??value.reason),{issue:value.issue});
          if(latest.current?.source?.hash!==source.hash)throw Error('report-source-changed');if(!readableReportMatches(value.result,source))throw Error('report-invalid-output');acceptReadable(value,source);own.loadedHash=source.hash;setReadableInfo(own.task?.stopRequested?'已保存本次顺畅稿。':'');
        }catch(error){if(own.live&&token===own.revision&&!abort.signal.aborted){
          if(!withoutThinking&&error.message==='report-thinking-unavailable'){setReadableInfo('');setReadableRetry({hash,regenerate});}
          else setReadableInfo(error.message==='report-cancelled'?'已停止整理，原文和已有顺畅稿保留。':error.issue?.code==='readable-all-fallback'?'这次没有可用的润色段落，已保留上次的顺畅稿。':reportReadingError(error.message));setReadableIssue(error.issue??null);}}
        finally{if(own.live&&token===own.revision){own.task?.untrack?.();own.abort=null;own.task=null;setReadableBusy(false);}}
      };
      const requestReadable=(regenerate=false,retryHash)=>{const own=readableLifetime.current,source=latest.current?.source;
        if(!source||!own.live||own.abort||own.task||readableNoticeRef.current||readableBusy||readableLoading||busy||loading||!latest.current?.available)return;
        if(retryHash!==undefined&&retryHash!==source.hash)return;
        const pending={hash:source.hash,regenerate,withoutThinking:retryHash!==undefined};
        if(readableNoticeDismissedToday()){void generateReadable(pending);return;}
        readableNoticeRef.current=pending;setReadableNotice(pending);
      };
      const confirmReadable=today=>{const pending=readableNoticeRef.current;clearReadableNotice();
        if(!pending||!readableLifetime.current.live||reportReadingRuntime.minimized||latest.current?.source?.hash!==pending.hash
          ||reportReadingRuntime.target?.sessionId!==sessionId||reportReadingRuntime.target?.seq!==seq)return;
        if(today)try{localStorage.setItem(READABLE_NOTICE_KEY,readableLocalDate());}catch{/* This confirmation still applies; a later request may remind again. */}
        void generateReadable(pending);
      };
      const accept=value=>{
        if(value?.source&&(value.source.sessionId!==sessionId||value.source.seq!==seq||typeof value.source.hash!=='string'||typeof value.source.text!=='string'||!Array.isArray(value.source.blocks)))throw Error('report-source-changed');
        const compatible=value?.result?.schemaVersion===2&&Array.isArray(value.result.annotations);
        const observed=states.get(sessionId);
        const next={...value,observedState:{instanceId:observed?.instanceId,rev:observed?.rev},result:compatible?value.result:undefined,cached:compatible&&value.cached===true};setData(next);latest.current=next;
      };
      const load=async(refreshReadable=false)=>{stop();const own=lifetime.current,token=own.revision,abort=new AbortController(),previousHash=latest.current?.source?.hash;own.abort=abort;setLoading(true);setInfo('');setIssue(null);
        try{const response=await fetch(ROUTE+'/report-visualization?session='+encodeURIComponent(sessionId)+'&seq='+seq+'&presentation=emphasis',{signal:abort.signal});const value=await response.json();
          if(!own.live||token!==own.revision)return;if(!response.ok)throw Object.assign(Error(value.error??value.reason),{issue:value.issue});accept(value);
          if(!value.available)setInfo(reportReadingError(value.reason));
          else if(refreshReadable&&previousHash===value.source?.hash)await loadReadable(true);
          else if(explaining&&previousHash===value.source?.hash)await explanation.refresh();
        }catch(error){if(own.live&&token===own.revision&&!abort.signal.aborted){setInfo(reportReadingError(error.message));setIssue(error.issue??null);if(explaining)explanation.setInfo(reportReadingError(error.message));if(refreshReadable){setReadableInfo(reportReadingError(error.message));setReadableIssue(error.issue??null);}}}
        finally{if(own.live&&token===own.revision){setLoading(false);own.abort=null;}}
      };
      React.useEffect(()=>{lifetime.current.live=true;readableLifetime.current.live=true;void load();return()=>{lifetime.current.live=false;readableLifetime.current.live=false;stop();stopReadable();};},[sessionId,seq]);
      React.useEffect(()=>{const update=value=>{if(value){clearReadableNotice();readingPosition.current=surface.current?.querySelector('.rr-content')?.scrollTop??0;}setMinimized(value);};reportReadingListeners.add(update);return()=>reportReadingListeners.delete(update);},[]);
      useLayoutEffect(()=>{if(minimized){dock.current?.focus({preventScroll:true});return;}const content=surface.current?.querySelector('.rr-content');if(content)content.scrollTop=readingPosition.current;heading.current?.focus({preventScroll:true});return enterChatSurface(surface.current);},[minimized]);
      useLayoutEffect(()=>{const content=surface.current?.querySelector('.rr-content');if(content&&!jumping.current)content.scrollTop=modePositions.current[view];jumping.current=false;},[view]);
      const generate=async(regenerate=false)=>{const own=lifetime.current,source=latest.current?.source;if(busy||loading||!latest.current?.available||!source)return;
        stop();const token=own.revision,abort=new AbortController(),requestId=chatNonce();own.abort=abort;own.task={requestId,hash:source.hash};setBusy(true);setInfo('正在分析阅读重点，原始报告保持不变。');setIssue(null);
        try{const response=await fetch(ROUTE+'/report-visualization',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:'generate',sessionId,seq,presentation:'emphasis',sourceHash:source.hash,requestId,...(regenerate?{regenerate:true}:{})})});const value=await response.json();
          if(!own.live||token!==own.revision)return;if(!response.ok)throw Object.assign(Error(value.error??value.reason),{issue:value.issue});
          if(value.result?.schemaVersion!==2||!Array.isArray(value.result.annotations)||value.source?.hash!==source.hash)throw Error('report-source-changed');accept(value);setInfo(own.task?.stopRequested?'已保存本次阅读重点。':'');
        }catch(error){if(own.live&&token===own.revision&&!abort.signal.aborted){setInfo(error.message==='report-cancelled'?'已停止分析，原文和已有导览保留。':reportReadingError(error.message));setIssue(error.issue??null);}}
        finally{if(own.live&&token===own.revision){setBusy(false);own.abort=null;own.task=null;}}
      };
      React.useEffect(()=>{setComparison(false);},[source?.hash]);
      React.useEffect(()=>{if(stale){stop();latest.current=null;setData({reason:'report-source-changed'});setBusy(false);setLoading(false);}},[stale]);
      // The opener owns this report's resource scope, even after the main session changes.
      // A changed report must never inherit another source's cwd or callbacks.
      const media=React.useMemo(()=>reportMarkdownMedia(markdownOwner?.sessionId===sessionId&&markdownOwner?.seq===seq
        &&(source&&(markdownOwner?.text===source.text||(source.hash&&markdownOwner?.hash===source.hash)))?markdownOwner:undefined,source),[markdownOwner,sessionId,seq,source?.text,source?.hash]);
      const readableResult=source&&readableData?.source?.hash===source.hash&&readableReportMatches(readableData.result,source)?readableData.result:null;
      const readingPlan=React.useMemo(()=>source?createReportReadingPlan(source,result):null,[source,result]);
      React.useEffect(()=>{setFocused(false);setJump(null);setGuidePosition(null);guideCursors.current.clear();stopReadable();readableLifetime.current.loadedHash=null;setReadableData(null);setReadableLoading(false);setReadableBusy(false);setReadableInfo('');setReadableIssue(null);modePositions.current={original:0,readable:0,explanation:0};setView('original');setVisited(false);},[source?.hash]);
      const guideLabels={result:'主要结果',risk:'风险与条件',decision:'需要你确认',evidence:'验证依据',next:'下一步'};
      const targetIds=new Set(readingStatus.targets),guideGroups=['result','risk','decision','evidence','next'].map(kind=>({kind,items:(readingPlan?.navigation??[]).filter(item=>item.kind===kind&&targetIds.has(item.blockId))})).filter(group=>group.items.length);
      const navigate=(group,event)=>{const index=((guideCursors.current.get(group.kind)??-1)+1)%group.items.length;guideCursors.current.set(group.kind,index);
        setGuidePosition({kind:group.kind,index:index+1,total:group.items.length});setJump({blockId:group.items[index].blockId,token:++jumpSequence.current,sourceHash:source.hash,keyboard:event.detail===0});};
      const warnings=Array.isArray(data?.warnings)?data.warnings:[],contentWarnings=warnings.filter(warning=>!['json-fence-normalized','schema-version-defaulted','duplicate-refs-normalized'].includes(warning?.code));
      // Keep the generation response attached: only it can report whether a pending save committed.
      const requestStop=async(isReadable)=>{
        const own=(isReadable?readableLifetime:lifetime).current,task=own.task;
        if(!own.live||!task||task.stopRequested)return;
        const show=isReadable?setReadableInfo:setInfo;
        task.stopRequested=true;show('正在请求停止…');
        try{
          const {ok,value}=await actionRequest('report-visualization',{action:'cancel',sessionId,seq,presentation:isReadable?'readable':'emphasis',requestId:task.requestId,sourceHash:task.hash});
          if(!own.live||own.task!==task)return;
          if(!ok)throw Error('cancel-request-failed');
          if(value?.outcome==='saving'){show('正在保存，完成后会显示结果。');return false;}
          return true;
        }catch{if(own.live&&own.task===task){task.stopRequested=false;show('停止请求未送达，仍在等待本次结果。');}return false;}
      };
      const copy=async()=>{if(!source)return;const notify=explaining?explanation.setInfo:readable?setReadableInfo:setInfo;
        try{await navigator.clipboard.writeText(source.text);notify('已复制完整原文。');}
        catch{notify('当前环境暂不支持复制，请在「完整原文」中选中文字复制。');}};
      const copyReadable=async()=>{if(!readableResult)return;try{await navigator.clipboard.writeText(readableResult.blocks.map(block=>block.text.trim()).join('\n\n'));setReadableInfo('已复制顺畅稿。原始报告仍可在「完整原文」中核对。');}catch{setReadableInfo('当前环境暂不支持复制，请选中顺畅稿后复制。');}};
      useLayoutEffect(()=>{
        const restore=reportReadingRuntime.scrollRestore;
        if(!restore||!surface.current?.contains(restore.content))return;
        restore.content.scrollTop=restore.top;
        reportReadingRuntime.scrollRestore=undefined;
      });
      const close=()=>{stop();stopReadable();explanation.dispose();onClose();};
      const selectView=next=>{
        setComparison(false);
        if(next!==view){
          clearReadableNotice();explanation.dismiss();
          modePositions.current[view]=surface.current?.querySelector('.rr-content')?.scrollTop??0;
          setView(next);
        }
        if(next==='readable')void loadReadable();
        if(next==='explanation')setVisited(true);
      };
      const explainBlock=id=>{
        if(!explanation.busy){explanation.select(id);modePositions.current.explanation=0;}
        selectView('explanation');
        surface.current?.querySelector('[data-explain-tab]')?.focus({preventScroll:true});
      };
      const jumpFromExplanation=blockId=>{
        jumping.current=view!=='original';
        selectView('original');setFocused(false);
        setJump({blockId,token:++jumpSequence.current,sourceHash:source.hash,keyboard:true});
      };
      const usedLocation=React.useRef(null);
      React.useEffect(()=>{
        if(!location||!source||usedLocation.current===location)return;
        usedLocation.current=location;
        heading.current?.focus({preventScroll:true});
        if(source.hash===location.hash&&!location.blockId){
          selectView('original');setFocused(false);setJump(null);
          setInfo(location.workSearch?'已打开匹配的定稿，请对照完整原文。':'在这份定稿的人格转述中找到相同文字，请对照完整原文。');return;
        }
        if(source.hash!==location.hash||!source.blocks.some(b=>b.id===location.blockId)){
          selectView('original');setInfo('原文已更新，请重新查找。');return;
        }
        jumpFromExplanation(location.blockId);
      },[location,source]);
      const visibleInfo=explaining?explanation.info:readable?readableInfo:info;
      const visibleIssue=explaining?explanation.issue:readable?readableIssue:issue;
      const visibleData=explaining?explanation.current:readable?readableData:data;
      const visibleModel=visibleData?.model,anyBusy=busy||readableBusy||explanation.busy;
      const retry=readable&&readableRetry?.hash===source?.hash?readableRetry:null;
      const readingChanged=value=>setReadingStatus(previous=>previous.foldable===value.foldable&&previous.folded===value.folded&&previous.targets.join('|')===value.targets.join('|')?previous:value);
      return h(React.Fragment,null,h('style',null,REPORT_READING_CSS,REPORT_EXPLANATION_CSS,FLOATING_WINDOW_CSS),
        explaining&&explanation.notice&&!minimized?h(ReadableGenerationNotice,{explanation:explanation.notice,onClose:explanation.dismiss,onConfirm:explanation.confirm}):null,
        readableNotice&&!minimized?h(ReadableGenerationNotice,{onClose:clearReadableNotice,onConfirm:confirmReadable}):null,minimized?h('div',{ref:dockSurface,className:'dsh-report-reading-dock','data-dock-order':1,'data-busy':anyBusy,style:themeStyle,role:'region','aria-label':'已最小化的报告阅读页'},
        h('button',{ref:dock,type:'button','aria-label':'恢复报告阅读页',title:anyBusy?'正在整理报告':'原始报告与阅读导览',onClick:()=>reportReadingRuntime.restore()},h('span',{className:'rr-dock-icon','aria-hidden':true},'▤'),h('span',null,anyBusy?'整理中':'阅读页')),
        h('button',{type:'button','aria-label':'关闭报告阅读页',title:anyBusy?'关闭并停止本页未完成的生成':'关闭报告阅读页',onClick:close},'×')):null,
        h('section',{ref:surface,className:'dsh-report-reading',role:'dialog','aria-label':'报告阅读页','aria-modal':false,'data-wide':wide,'data-reading-theme':readingTheme.theme.id,'data-reading-appearance':readingTheme.theme.appearance,'data-pinned':pinned,style:minimized?{...themeStyle,display:'none'}:themeStyle,onKeyDown:event=>{
          if(event.key==='Escape'&&!event.nativeEvent?.isComposing){event.preventDefault();event.stopPropagation();close();}}},
          pinned?null:h(FloatingWindowHandles,{controls:floating,label:'报告阅读页'}),
          h('header',{...(pinned?{}:floating.dragProps),className:'rr-head'},h('div',{className:'rr-head-title'},h('h2',{ref:heading,tabIndex:-1},'报告阅读页'),h('small',null,'保留原文 · 按需展开')),
            h('div',{className:'rr-head-actions'},h('button',{type:'button','aria-label':'复制完整原文',disabled:!source,onClick:()=>void copy()},'复制'),
              pinned?null:h('button',{type:'button','aria-label':'最小化报告阅读页',title:'最小化',onClick:()=>reportReadingRuntime.minimize()},'—'),
              pinned?null:h('button',{type:'button','aria-label':wide?'还原报告阅读页':'放大报告阅读页',onClick:()=>setWide(!wide)},wide?'还原':'放大'),h('button',{type:'button','aria-label':'关闭报告阅读页',title:anyBusy?'关闭并停止本页未完成的生成':'关闭报告阅读页',onClick:close},'关闭'))),
          source?h('div',{className:'rr-toolbar'},h('div',{className:'rr-reading-mode','data-comparing':comparison,role:'group','aria-label':'阅读范围'},
            h('button',{type:'button','aria-pressed':original&&!focused,onClick:()=>{selectView('original');setFocused(false);}},'完整原文'),
            h('button',{type:'button','aria-pressed':original&&focused,onClick:()=>{selectView('original');setFocused(true);}},'重点阅读'),
            h('button',{type:'button','data-readable-tab':'','aria-pressed':readable,onClick:()=>selectView('readable')},'顺畅阅读'),
            h('button',{type:'button','data-explain-tab':'','aria-pressed':explaining,onClick:()=>selectView('explanation')},'通俗解释')),
            pinned||canPinReader(sessionId)?h('button',{type:'button',className:'rr-pin',onClick:()=>pinned?placeReader(false):pinReader()},pinned?'移回浮窗':'固定到右栏'):null,
            view==='original'?h('button',{type:'button','aria-expanded':comparison,onClick:()=>{setComparison(!comparison);const el=surface.current?.querySelector('.rr-content');if(el)el.scrollTop=0;}},comparison?'返回原文':'对照上次'):null,
            h('details',{className:'rr-appearance'},h('summary',null,'阅读外观'),h('div',{className:'rr-appearance-options'},
              h('div',{className:'rr-theme-fields'},h('label',{className:'rr-theme-field'},'阅读主题',h('select',{'aria-label':'阅读主题',value:readingTheme.preference.theme,onChange:event=>readingTheme.change({theme:event.target.value})},...[['system','跟随 DSH'],['catppuccin','Catppuccin'],['nord','Nord'],['rosepine','Rosé Pine']].map(([value,label])=>h('option',{key:value,value},label)))),
                h('label',{className:'rr-theme-field'},'外观',h('select',{'aria-label':'阅读页外观',disabled:readingTheme.preference.theme==='system',value:readingTheme.preference.theme==='system'?'auto':readingTheme.preference.appearance,title:readingTheme.preference.theme==='system'?'跟随 DSH 主题时，明暗由客户端决定':undefined,onChange:event=>readingTheme.change({appearance:event.target.value})},h('option',{value:'auto'},'跟随客户端'),h('option',{value:'light'},'浅色'),h('option',{value:'dark'},'深色'))),
                h('p',{className:'rr-theme-current'},readingTheme.theme.name+(readingTheme.theme.flavour?' · '+readingTheme.theme.flavour:'')),
                readingTheme.notice?h('p',{className:'rr-theme-notice',role:'status'},readingTheme.notice):null)))):null,
          original&&guideGroups.length?h('nav',{className:'rr-guide','aria-label':'原文导览'},h('span',null,'跳到'),...guideGroups.map(group=>h('button',{key:group.kind,type:'button','data-kind':group.kind,'aria-pressed':guidePosition?.kind===group.kind,'aria-label':'查看'+guideLabels[group.kind]+'，共 '+group.items.length+' 处',title:'逐处定位原文，保留原顺序',onClick:event=>navigate(group,event)},guideLabels[group.kind],h('span',{'aria-hidden':true},group.items.length))),h('span',{className:'rr-sr-only',role:'status','aria-live':'polite'},guidePosition?'已定位'+guideLabels[guidePosition.kind]+'，第 '+guidePosition.index+' 处，共 '+guidePosition.total+' 处':'')):null,
          h('main',{className:'rr-content','aria-label':'报告阅读内容'},source?h(React.Fragment,null,
            comparison?h(ReportComparison,{key:source.hash,source,history:record?.hash===source.hash?prior:[],jump:jumpFromExplanation,explain:explainBlock,busy:anyBusy}):null,
            original&&jump?.sourceHash===source.hash&&!targetIds.has(jump.blockId)
              ?h('p',{className:'rr-reading-status',role:'status'},'原文第 '+jump.blockId.slice(1)+' 段不便自动定位，请手动核对。'):null,
            original&&focused?h('p',{className:'rr-reading-status',role:'status'},readingStatus.folded?'已收起 '+readingStatus.folded+' 段补充说明；结论、条件与风险仍保留，可逐段展开。':readingStatus.foldable?'补充说明已全部展开，原文顺序保持不变。':!result?'完整原文保持可读。分析阅读重点后，可收起能可靠定位的补充说明。':!Array.isArray(result.reading)?'这份分析没有段落分类，原文保持完整；可按需重新分析。':'没有可安全收起的说明，原文保持完整。'):null,
            original&&!result?h('div',{className:'rr-intro'},h('p',null,'原文已完整载入。分析后可定位重点，点段旁的 ? 可单独解释。'),h('button',{type:'button','data-primary':'',disabled:anyBusy||loading,onClick:()=>void generate()},busy?'正在分析…':'分析阅读重点')):null,
            original&&warnings.length?h('details',{className:'rr-explanation','aria-label':'本次分析说明'},h('summary',null,contentWarnings.length?'部分结果未采用，原文保持完整':'已规范化分析格式'),h('p',null,'只有能与原文可靠对应的段落才会加入导览或收起。无法核对的结果会被忽略，原文保持完整。')):null,
            readable?h(React.Fragment,null,h('div',{className:'rr-readable-note'},h('p',null,'段旁 ↔ 可对照原文；重要事实、条件与风险请核对。'),
              readableResult?h('button',{type:'button',onClick:()=>void copyReadable()},'复制顺畅稿'):null),
              readableResult?h(ReportReadableDocument,{source,result:readableResult,warnings:readableData.warnings,media,onExplain:explainBlock}):h('div',{className:'rr-intro'},h('p',null,readableLoading?'正在读取已有顺畅稿…':'首次生成会调用一次模型，原始报告保持不变。'),h('button',{type:'button','data-primary':'',disabled:anyBusy||loading||readableLoading,onClick:()=>requestReadable()},readableBusy?'正在整理…':'生成顺畅稿'))):null,
            visited?h('div',{hidden:!explaining},h(ReportExplanationPanel,{key:source.hash,visible:explaining&&!minimized,controller:explanation,source,readingPlan,targets:targetIds,jump:jumpFromExplanation})):null,
            h('div',{hidden:!original,'aria-hidden':!original||undefined},h(ReportOriginalDocument,{source,readingPlan,focused,jump,onReadingStatus:readingChanged,active:!minimized&&original,media,onExplain:explainBlock}))):
            h('div',{className:'rr-unavailable'},loading?h('p',{role:'status'},'正在读取原始报告…'):h(React.Fragment,null,h('h3',null,'这份报告暂时无法读取'),h('p',null,reportReadingError(data?.reason)),h('button',{type:'button',onClick:()=>void load()},'重新读取')))),
          visibleInfo||retry?h('div',{className:'rr-status',role:'status','aria-live':'polite'},visibleInfo?h('p',null,visibleInfo):null,
            retry?h(React.Fragment,null,h('p',null,reportReadingError('report-thinking-unavailable')),h('button',{type:'button',disabled:anyBusy||loading||readableLoading,onClick:()=>requestReadable(retry.regenerate,retry.hash)},'本次关闭思考并重试')):null,
            explaining&&explanation.retry?h('button',{type:'button',disabled:explanation.disabled,onClick:()=>explanation.request(explanation.retry)},'本次关闭思考并重试'):null,
            visibleIssue?h('details',{'aria-label':explaining?'本次解释未生成的原因':readable?'本次顺畅稿未生成的原因':'本次分析未完成的原因'},h('summary',null,'查看原因'),h('p',null,reportIssueExplanation(visibleIssue))):null):null,
          h('footer',{className:'rr-footer'},h('span',null,visibleModel?.model?'整理模型：'+visibleModel.model+(visibleModel.provider?' · '+visibleModel.provider:'')+(visibleData.cached?' · 已缓存':visibleData.persistence==='temporary'?' · 临时解读':''):'导览、展开和外观切换均在本地完成。'),
            explanation.busy?h('button',{type:'button',disabled:explanation.phase==='stopping',onClick:()=>void explanation.stop()},'停止解释'):
            readableBusy?h('button',{type:'button',disabled:!!readableLifetime.current.task?.stopRequested,onClick:()=>void requestStop(true)},'停止整理'):
            busy?h('button',{type:'button',disabled:!!lifetime.current.task?.stopRequested,onClick:()=>void requestStop(false)},'停止分析'):
            readable&&readableResult?h('button',{type:'button',disabled:loading||readableLoading||!data?.available,onClick:()=>requestReadable(true)},'重新生成顺畅稿'):
            original&&result?h('button',{type:'button',disabled:loading||!data?.available,onClick:()=>void generate(true)},'重新分析'):null,
            h('button',{type:'button',disabled:loading||anyBusy||readableLoading||explanation.phase==='read',onClick:()=>void load(readable)},'重新读取'))));
    }
    function ConversationPanel({ sessionId, conversation, onClose }) {
      const [data, setData] = React.useState(conversation);
      const [draft, setDraft] = React.useState(() => conversationDrafts.get(sessionId) ?? null);
      const [target, setTarget] = React.useState('');
      const [summary,setSummary]=React.useState(''), [choices,setChoices]=React.useState([]), [selected,setSelected]=React.useState([]);
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const [message, setMessage] = React.useState('');
      const accept = (next, request) => {
        if (!acceptInstance(next, request)) return false;
        setData((old) => {
          if (!old || old.instanceId !== next.instanceId) return next;
          if (Number.isSafeInteger(old.stateRev) && Number.isSafeInteger(next.stateRev)) {
            return next.stateRev >= old.stateRev ? next : old;
          }
          return next.revision >= old.revision ? next : old;
        });
        return true;
      };
      React.useEffect(() => { if (conversation) accept(conversation, ++requestSequence); }, [conversation]);
      React.useEffect(() => {
        let stopped = false;
        const request = ++requestSequence;
        actionRequest(`conversation?session=${encodeURIComponent(sessionId)}`).then(({ ok, value }) => {
          if (!stopped) { if (ok) accept(value, request); else setMessage(actionError(value.error)); }
        }).catch(() => { if (!stopped) setMessage('暂时无法读取会话设置，请关闭后重试。'); });
        return () => { stopped = true; };
      }, [sessionId]);
      const choice = draft ?? { personaId: data?.personaId ?? null, trigger: data?.trigger ?? 'inherit' };
      const edit = (patch) => { const next = { ...choice, ...patch }; setDraft(next); keepDraft(conversationDrafts, sessionId, next); };
      const write = async (body) => {
        if (busyRef.current || !data) return;
        busyRef.current = true; setBusy(true); setMessage('正在保存…');
        const request = ++requestSequence;
        try {
          const { ok, value } = await actionRequest('conversation', { sessionId, revision: data.revision, ...body });
          if (!ok) { if (value.conversation) accept(value.conversation, request); setMessage(actionError(value.error)); return; }
          if (!accept(value, request)) { setMessage('插件状态已更新，请核对当前会话后重试。输入已经保留。'); return; }
          if (body.action==='relay') {setSummary('');setSelected([]);}
          if (body.action === 'select' && conversationDrafts.get(sessionId) === draft) {
            conversationDrafts.delete(sessionId); setDraft(null);
          }
          setMessage(body.action === 'relay' ? '已安排，下一份符合范围的原始汇报到达后接手。'
            : body.action === 'cancel' ? '已取消等待中的接力。' : '已保存，从后续汇报开始生效。');
          void refresh(sessionId);
        } catch { setMessage(actionError()); }
        finally { busyRef.current = false; setBusy(false); }
      };
      const presets = data?.presets ?? [];
      const relay = data?.relay;
      const name = (id) => presets.find((p) => p.id === id)?.name ?? '已删除的人格';
      const disabled = busy || !data?.ready;
      return h(ActionDialog, { title: '当前会话的人格', onClose },
        h('p', { className: 'dsh-persona-action-note' }, '只影响这个会话的后续转述。其他会话和历史署名保持各自的选择。'),
        data ? h('div', null,
          h('div', { className: 'dsh-persona-action-box' }, `正在使用：${data.effectivePersonaName}`,
            data.missingPersona ? h('p', { className: 'dsh-persona-action-note' }, '原先选择的人格已被删除，当前使用全局默认。') : null),
          data.relayError ? h('p', { role: 'status', className: 'dsh-persona-action-note' }, data.relayError) : null,
          h('label', null, '会话人格', h('select', { 'aria-label': '会话人格', value: choice.personaId ?? '', disabled,
            onChange: (e) => edit({ personaId: e.target.value || null }) }, h('option', { value: '' }, '跟随全局默认'),
            choice.personaId && !presets.some((p) => p.id === choice.personaId)
              ? h('option', { value: choice.personaId, disabled: true }, '已删除的人格，请重新选择') : null,
            presets.map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
          h('label', null, '转述范围', h('select', { 'aria-label': '会话转述范围', value: choice.trigger, disabled,
            onChange: (e) => edit({ trigger: e.target.value }) },
            h('option', { value: 'inherit' }, '跟随全局设置'), h('option', { value: 'step' }, '全部汇报'),
            h('option', { value: 'report' }, '仅最终汇报'))),
          h('div', { className: 'dsh-persona-action-buttons' },
            h('button', { type: 'button', disabled: disabled || (!!choice.personaId && !presets.some((p) => p.id === choice.personaId)),
              'data-primary': '', onClick: () => write({ action: 'select', ...choice }) }, '保存会话选择'),
            draft ? h('button', { type: 'button', disabled: busy, onClick: () => { setDraft(null); conversationDrafts.delete(sessionId); setMessage('已放弃未提交的选择。'); } }, '放弃修改') : null),
          h('details', { style: { marginTop: '22px' } }, h('summary', { style: { cursor: 'pointer' } },
            relay?.status === 'pending' ? `等待${name(relay.toPersonaId)}接手 · 查看接力` : '交给另一位角色'),
            h('p', { className: 'dsh-persona-action-note' }, '从下一份原始汇报接手，不重写对方的改写稿，也不接管底层工作。仅共享偏好与适用的会话偏好会继续参考。'),
            relay ? h('div', { className: 'dsh-persona-action-box', role: 'status' },
              `${relay.status === 'pending' ? '等待接手' : relay.status === 'active' ? '上次接力已接手' : '上次接力已取消'}：${name(relay.toPersonaId)}`,
              relay.status === 'pending' ? h('div', { className: 'dsh-persona-action-buttons' },
                h('button', { type: 'button', disabled, onClick: () => write({ action: 'cancel', relayId: relay.id }) }, '取消接力')) : null) : null,
            h('label', null, '接手角色', h('select', { 'aria-label': '接手角色', disabled: disabled || relay?.status === 'pending',
              value: relay?.status === 'pending' ? relay.toPersonaId : target, onChange: (e) => setTarget(e.target.value) }, h('option', { value: '' }, '选择一位角色'),
              presets.filter((p) => p.id !== data.effectivePersonaId).map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
            relay?.status!=='pending'?h('details',{onToggle:async e=>{if(e.target!==e.currentTarget || !e.currentTarget.open)return;
              try{const {ok,value}=await actionRequest('memory/handoffs?session='+encodeURIComponent(sessionId)+'&persona='+encodeURIComponent(data.effectivePersonaId));
                if(!ok)throw Error();setChoices(value.choices??[]);if(!value.enabled)setMessage('使用交接卡需要先开启记忆。');}catch{setMessage('读取交接记忆失败。');}}},
              h('summary',null,'附上交接卡'),h('label',null,'交接说明',h('textarea',{value:summary,maxLength:240,onChange:e=>setSummary(e.target.value)})),
              ...choices.map(c=>h('label',{key:c.id},h('input',{type:'checkbox',checked:selected.includes(c.id),disabled:!selected.includes(c.id)&&selected.length>=10,
                onChange:e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}),c.content))):null,
            h('button', { type: 'button', disabled: disabled || !target || relay?.status === 'pending' || !!draft || (selected.length>0 && !summary.trim()),
              onClick: () => write({ action: 'relay', toPersonaId: target, ...(summary.trim()?{handoff:{summary:summary.trim(),memoryIds:selected}}:{}) }) }, '安排下一份汇报接力'),
            draft ? h('p', { className: 'dsh-persona-action-note' }, '请先保存或放弃上面的会话选择，再安排接力。') : null))
          : h('p', null, '正在读取…'),
        h('p', { role: 'status', 'aria-live': 'polite', className: 'dsh-persona-action-note' }, message || (!data?.ready ? '正在等待保存服务就绪…' : '修改后点击保存。')));
    }

    function ReportFeedback({ sessionId, row, onClose, showResult = false }) {
      const key = rowKey(sessionId, row.seq);
      const [target,setTarget]=React.useState(()=>({sessionId,seq:row.seq,version:row.version,sourceHash:row.sourceHash,personaId:row.speaker?.id,name:row.speaker?.name??'原汇报人格'}));
      const [acceptedVersion,setAcceptedVersion]=React.useState(null);
      const [draft, setDraft] = React.useState(() => {
        const existing = feedbackDrafts.get(key);
        if (existing?.scope === 'once') return existing;
        const next = { content: existing?.content ?? '', scope: 'once',thinking:true };
        if (existing) keepDraft(feedbackDrafts, key, next);
        return next;
      });
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const input=React.useRef(null);
      const [message, setMessage] = React.useState('');
      const edit = (patch) => { const next = { ...draft, ...patch }; setDraft(next); keepDraft(feedbackDrafts, key, next); };
      const identityChanged=sessionId!==target.sessionId||row.seq!==target.seq||row.speaker?.id!==target.personaId||row.sourceHash!==target.sourceHash;
      const awaitingOwnUpdate=!identityChanged&&acceptedVersion===target.version&&row.version<target.version;
      const stale=identityChanged||(row.version!==target.version&&!awaitingOwnUpdate);
      const unavailable=!row.canRetry||!target.personaId;
      const quickChoices=[['短一点','这次短一点，保留结论、必要条件和风险。'],['先说结论','先说结论，再按需要补充依据。'],
        ['少些调侃','少些调侃，直接说明结果和需要注意的事。'],['更正式','表达更正式一些，保留事实与不确定性。']];
      if (row.reason === 'source-quantity-change' || row.reason === 'source-quantity-attribution') {
        quickChoices.push(['保留原文数字','保留原文中的每个数字、单位、版本号和对应对象，包括所有零值。只调整措辞，不合并或重复数值。']);
      }
      const choose=text=>{
        const old=draft.content.trim(),content=!old||quickChoices.some(([,value])=>value===old)?text:old.includes(text)?old:old+'\n'+text;
        if(content.length>240){setMessage('输入已接近上限，请先精简一些，再添加这项要求。');return;}
        edit({content});setMessage('已填入要求，可修改后再重新转述。');input.current?.focus({preventScroll:true});
      };
      const submit = async () => {
        if (busyRef.current || row.retrying || unavailable || stale || awaitingOwnUpdate || !draft.content.trim() || draft.content.length>240) return;
        busyRef.current = true; setBusy(true); setMessage('正在调整，当前正文会保留到新版本完成…');
        try {
          const { ok, value } = await actionRequest('feedback', { sessionId:target.sessionId, seq: target.seq, version: target.version,
            personaId: target.personaId, ...(target.sourceHash?{sourceHash:target.sourceHash}:{}), content: draft.content, scope: 'once',thinking:draft.thinking!==false });
          if (!ok) { setMessage(actionError(value.error)); void refresh(sessionId); return; }
          if (feedbackDrafts.get(key) === draft) {
            feedbackDrafts.delete(key); setDraft({ content: '', scope: 'once',thinking:draft.thinking!==false });
          }
          if(Number.isSafeInteger(value.version)&&value.version===target.version+1&&value.personaId===target.personaId){
            setTarget({...target,version:value.version});setAcceptedVersion(value.version);
          }
          setMessage(showResult?'已按这次偏好重新转述，可在下方查看。':'已按这次偏好重新转述。'); void refresh(sessionId);
        } catch { setMessage(actionError()); }
        finally { busyRef.current = false; setBusy(false); }
      };
      return h(ActionDialog, { title: '调整这份汇报的表达', onClose },
        h('p', { className: 'dsh-persona-action-note' }, `对应人格：${target.name}。只调整措辞，事实、条件和风险仍以原文为准。`),
        h('div',{className:'dsh-persona-action-buttons',role:'group','aria-label':'常用表达要求',style:{marginTop:10}},
          ...quickChoices.map(([name,text])=>h('button',{key:name,type:'button',disabled:busy||row.retrying,
            'aria-pressed':draft.content.trim()===text,title:'只填入要求，确认后再重新转述',onClick:()=>choose(text)},name))),
        h('label', null, '希望怎么说', h('textarea', { ref:input,'aria-label': '表达反馈','aria-describedby':'dsh-persona-feedback-limit', maxLength: 240,
          disabled: busy || row.retrying, value: draft.content, placeholder: '例如：少一点调侃，先说结论，再解释原因。',
          onChange: (e) => edit({ content: e.target.value }) })),
        h('p',{id:'dsh-persona-feedback-limit',className:'dsh-persona-action-note'},draft.content.length+' / 240 字符'),
        h('label',{style:{display:'flex',alignItems:'center',gap:7}},h('input',{type:'checkbox','aria-label':'本次调整开启思考',checked:draft.thinking!==false,disabled:busy||row.retrying||unavailable||stale||awaitingOwnUpdate,onChange:e=>edit({thinking:e.target.checked})}),'本次调整开启思考'),
        h('p', { className: 'dsh-persona-action-note' }, '仅调整这份汇报，不改变人格开关；开关关闭时主消息保留原文，结果在本弹窗查看。长期偏好与记忆请在插件设置中管理。'),
        stale?h('p',{className:'dsh-persona-action-note',role:'status'},'这份汇报的会话、版本或说话者已变化。输入已保留，请关闭后重新打开，核对目标再调整。')
          :unavailable?h('p',{className:'dsh-persona-action-note',role:'status'},actionError(row.retryUnavailableReason??(!target.personaId?'persona-not-found':'source-unavailable'))):null,
        h('div', { className: 'dsh-persona-action-buttons' },
          h('button', { type: 'button', 'data-primary': '', disabled: busy || row.retrying || !draft.content.trim() || draft.content.length>240 || unavailable || stale || awaitingOwnUpdate,
            onClick: submit }, busy || row.retrying ? '处理中…' : '重新转述'),
          h('button', { type: 'button', disabled: busy, onClick: () => { edit({ content: '' }); setMessage('已清空输入。'); } }, '清空输入')),
        h('p', { role: 'status', 'aria-live': 'polite', className: 'dsh-persona-action-note' }, message || '关闭后保留未提交的输入。'),
        showResult&&!stale&&row.status==='ready'&&row.text?h('section',{'aria-label':'表达结果'},
          h('h3',null,acceptedVersion===row.version?'本次调整结果':'当前表达'),renderMarkdown(row.text),
          h('button',{type:'button',onClick:async()=>{try{await navigator.clipboard.writeText(row.text);setMessage('已复制本次调整结果。');}catch{setMessage('暂时无法复制，请选中结果复制。');}}},'复制调整结果')):null);
    }

    /**
     * Whether a value is usable as a session id.
     *
     * A literal `"undefined"` or `"null"` passes a plain `typeof` check and then
     * silently fetches nothing: the host answers `rows: []` for an unknown
     * session, so every row falls back to the plain report and the whole persona
     * view disappears with no error anywhere. Rejecting those values turns a
     * silent blank into a visible one.
     * @param {unknown} value
     */
    function usableSessionId(value) {
      if (typeof value !== 'string' || value === '') return false;
      if (value === 'undefined' || value === 'null') return false;
      return true;
    }

    function useHostState(sessionId, seq) {
      const [version, setVersion] = React.useState(0);
      React.useEffect(() => {
        const listener = () => setVersion((value) => value + 1);
        listeners.add(listener);
        const stop = usableSessionId(sessionId) && typeof seq === 'number' ? watch(sessionId, seq) : () => {};
        if (!usableSessionId(sessionId)) {
          // Report once per page: this is the difference between "the plugin is
          // off" and "the plugin cannot see the session", and they look identical.
          reportDiagnostics({ sessionId: String(sessionId), sessionIdUsable: false });
        }
        return () => {
          listeners.delete(listener);
          stop();
        };
      }, [sessionId, seq]);
      return { state: states.get(sessionId), version };
    }

    // --- text rendering ------------------------------------------------------

    /**
     * The shipped markdown renderer, resolved from the shell's module table.
     *
     * `@deepseek-ai/dsh-client-ui-primitives` is part of the frozen
     * `PLATFORM_MODULES` baseline the shell seeds before any plugin runs: the
     * shipped chat package resolves it exactly this way and declares no
     * `dsh.client.external` entry for it. Reusing it means the persona view runs
     * the host's real renderer — same parser, same Shiki highlighting, same
     * KaTeX, same tables — instead of a look-alike.
     *
     * Isolated previews and role-chat bubbles use this helper; the transcript uses the full
     * official assistant adapter below. Missing primitives get plain text,
     * never an imitation Markdown implementation.
     */
    /**
     * @typedef {object} MarkdownRenderer
     * @property {(props: object) => unknown} component - renderer for one markdown document.
     */

    /**
     * Resolve the shipped markdown renderer from the shell's module table.
     *
     * `MarkdownText` is `React.memo(...)`, so its runtime value is an exotic
     * object, **not** a function: a `typeof === 'function'` check rejects the
     * very thing it is looking for. What matters for rendering is that React can
     * treat the value as an element type, which is true for memo and forwardRef
     * objects alike, so the check asks for something callable *or* one of those
     * wrapper shapes.
     * @param {unknown} value
     * @returns {boolean}
     */
    function isElementType(value) {
      if (typeof value === 'function') return true;
      if (value === null || typeof value !== 'object') return false;
      // React.memo({$$typeof: Symbol(react.memo), type}) and forwardRef both
      // carry a $$typeof marker; either one is a valid element type.
      return typeof value.$$typeof === 'symbol';
    }

    /**
     * Whether the shipped renderer resolved. Mirrored locally so the settings
     * page can warn without a round trip: the degradation is visible in the
     * transcript, but the reason belongs next to the controls that cause it.
     */
    let shippedRendererOk = true;

    function shippedMarkdownText() {
      if (markdownResolved) return markdownComponent;
      markdownResolved = true;
      try {
        const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
        const candidate = primitives?.MarkdownText;
        markdownComponent = isElementType(candidate) ? candidate : undefined;
        shippedRendererOk = markdownComponent !== undefined;
        reportDiagnostics({
          ...describePrimitives(primitives, candidate),
          accepted: markdownComponent !== undefined,
        });
      } catch (error) {
        markdownComponent = undefined;
        shippedRendererOk = false;
        reportDiagnostics({
          shippedMarkdown: 'unresolvable',
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      return markdownComponent;
    }

    /**
     * Describe what the module table actually handed over.
     *
     * A bare "not a function" is not enough to act on: the value could be a
     * namespace without the key, a lazy proxy, or a module object that needs a
     * different access path. Reporting the shape once per page turns guesswork
     * into a fact.
     * @param {unknown} primitives
     * @param {unknown} component
     * @returns {Record<string, unknown>}
     */
    function describePrimitives(primitives, component) {
      const accepted = isElementType(component);
      const report = {
        shippedMarkdown: accepted ? 'ok' : 'missing',
        reason: accepted ? '' : `MarkdownText is ${component === null ? 'null' : typeof component}`,
        componentType: component === null ? 'null' : typeof component,
        moduleType: typeof primitives,
      };
      try {
        if (primitives !== null && typeof primitives === 'object') {
          const keys = Object.keys(primitives);
          report.keyCount = keys.length;
          report.markdownKeys = keys.filter((key) => /mark/i.test(key)).slice(0, 12);
          report.hasDefault = 'default' in primitives;
        }
      } catch (error) {
        report.shapeError = error instanceof Error ? error.message : String(error);
      }
      return report;
    }

    /**
     * Tell the host half whether the shipped renderer resolved in this page.
     *
     * There is no way to see a page's module table from the outside, and a
     * silent fallback is indistinguishable from a working one. Reporting it once
     * per page turns "did it work?" into a queryable fact.
     * @param {{ shippedMarkdown: string, reason: string }} payload
     */
    function reportDiagnostics(payload) {
      try {
        void fetch(`${ROUTE}/diagnostics`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // Every report carries the build id. The page cannot be force-reloaded
          // in the desktop client, so "is the running code the installed code?"
          // is otherwise unanswerable — and a stale bundle silently invalidates
          // every fix made since the last restart.
          body: JSON.stringify({ clientBuild: CLIENT_BUILD, ...payload }),
        }).catch(() => {});
      } catch {
        // Diagnostics must never interfere with rendering.
      }
    }

    let markdownResolved = false;
    let markdownComponent;

    /** Labels the shipped renderer shows on code blocks and footnote sections. */
    const MARKDOWN_LABELS = {
      code: {
        copyLabel: '复制',
        copiedLabel: '已复制',
        toolbarLabels: {
          codeLabel: '代码',
          wrapLabel: '自动换行',
          unwrapLabel: '取消换行',
        },
      },
      footnotes: '脚注',
    };

    /**
     * Last-resort body when the shipped renderer cannot be resolved.
     *
     * Intentionally obvious: plain preformatted text with no attempt to look
     * like markdown. A fake markdown renderer would hide its own gaps (no
     * highlighting, no KaTeX, no footnotes) behind a plausible appearance, so
     * the reader would keep using a broken view for months. This cannot be
     * mistaken for correct, and the settings page raises a warning alongside it.
     */
    const PLAIN_FALLBACK_STYLE = {
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      font: 'var(--dsw-font-markdown-base, inherit)',
      margin: '16px 0',
    };

    /**
     * Render one block of markdown through the shipped renderer.
     *
     * There is deliberately no local re-implementation behind this. A copy of
     * the shipped renderer never keeps up with the original, and "looks nearly
     * right but silently lacks highlighting, KaTeX and footnotes" is a worse
     * outcome than an obviously degraded one: the first hides the problem for
     * months, the second gets reported immediately.
     *
     * If the module table ever stops carrying `MarkdownText`, the preview degrades
     * to plain preformatted text — visibly wrong, cheap to maintain — and the
     * settings page shows a warning. Fidelity is the shipped component's job.
     * @param {string} text
     * @returns {any}
     */
    // Match the published AssistantMarkdown/ChatView file-image rules. The existing
    // authenticated Host route owns file access; this is only a display URL.
    function reportFileMediaUrl(base,path) {
      if(typeof path!=='string'||(!/^https?:/u.test(base)&&!base.startsWith('dsh-app://app/'))
        ||!(/^[A-Za-z]:[/\\]/u.test(path)||path.startsWith('/'))||/^[/\\]{2}/u.test(path)||/[\u0000-\u001f\u007f]/u.test(path))return undefined;
      return new URL('api/file?path='+encodeURIComponent(path),base).href;
    }
    function reportMarkdownMedia(owner,source) {
      const base=document.baseURI,cwd=typeof owner?.cwd==='string'?owner.cwd:'';
      const fileImages={resolve:path=>{
        const absolute=path.startsWith('/')||/^[A-Za-z]:[/\\]/u.test(path)||path.startsWith('\\\\');
        const separator=(/^[A-Za-z]:[/\\]/u.test(cwd)||cwd.startsWith('\\\\'))&&cwd.includes('\\')?'\\':'/';
        return reportFileMediaUrl(base,absolute||!cwd?path:cwd.replace(/[/\\]+$/u,'')+separator+path.replace(/^[/\\]+/u,''));
      },labels:{open:'打开图片',loading:'正在加载图片…',failed:'图片加载失败',dialog:'报告图片预览',close:'关闭'}};
      // Definition-only source blocks supply the document vocabulary to split readable
      // passages. Leave mixed/ambiguous Markdown to the complete original document.
      const definitions=(source?.blocks??[]).filter(block=>block.kind!=='code'
        &&/^(?: {0,3}\[(?!\^)[^\]\n]+\]:[^\n]+(?:\n[ \t]+["'(][^\n]*["')][ \t]*)?)(?:\n {0,3}\[(?!\^)[^\]\n]+\]:[^\n]+(?:\n[ \t]+["'(][^\n]*["')][ \t]*)?)*[ \t]*$/u.test(block.text.trimEnd()))
        .map(block=>block.text).join('\n');
      return {fileImages,definitions,openFile:owner?.openFile,pathImages:{resolve:value=>{
        try{return reportFileMediaUrl(base,decodeURIComponent(value.split(/[?#]/u)[0]??''));}catch{return undefined;}
      }}};
    }
    function renderMarkdown(text, streaming = false, plainStyle, media, references = false) {
      const MarkdownText = shippedMarkdownText();
      if (MarkdownText !== undefined) {
        const body=h(MarkdownText, { text:references&&media?.definitions?text+'\n\n'+media.definitions:text, streaming, labels: MARKDOWN_LABELS, ...(media?{pathImages:media.pathImages}:{}) });
        if(media){
          const Provider=require('@deepseek-ai/dsh-client-ui-primitives').MarkdownDelegateProvider;
          if(isElementType(Provider))return h(Provider,{fileImages:media.fileImages,openFile:media.openFile},body);
        }
        return body;
      }
      return h('div', { style: plainStyle ? { ...PLAIN_FALLBACK_STYLE, ...plainStyle } : PLAIN_FALLBACK_STYLE }, text);
    }

    // --- official assistant adapter -----------------------------------------

    const CHAT_SLOT = 'conversation.chat.node';
    const REASONING_SLOT = 'conversation.chat.reasoning.body';
    const TRANSLATION_OUTLET = 'persona-shell.reasoning.body';
    const TRANSLATION_MODULE = '@deepseek-ai/dsh-experimental-client-ui-cot-translation';
    const CHILD_FACTORIES = {
      'conversation.chat.reasoning.body': 'conversation.chat.reasoning.content',
      'conversation.chat.message.images': 'conversation.images.content',
    };
    let chatRendererState = { status: 'disabled', reason: '' };
    const rendererListeners = new Set();

    function setChatRendererState(status, reason = '', translated = false) {
      if (chatRendererState.status === status && chatRendererState.reason === reason && chatRendererState.translated === translated) return;
      chatRendererState = { status, reason, translated };
      reportDiagnostics({ chatRenderer: status, chatRendererReason: reason, officialTranslation: translated });
      for (const listener of rendererListeners) listener();
    }

    function componentName(component) {
      return typeof component === 'function' ? component.name : component?.type?.name;
    }

    /** Read-only inspection; an unknown host/extension keeps its own renderer. */
    function resolveChatDelegate(slots, ownComponent) {
      const reject = (reason) => ({ ok: false, reason });
      if (['entries', 'entriesOfSlot', 'subscribe', 'snapshot', 'onEntryError'].some((key) => typeof slots?.[key] !== 'function')) {
        return reject('registry-api-unavailable');
      }
      const entries = slots.entries(CHAT_SLOT).filter((entry) => entry.options?.key === 'assistant-step'
        && entry.component !== ownComponent);
      if (entries.length !== 1) return reject(entries.length === 0 ? 'official-assistant-missing' : 'assistant-slot-conflict');
      const entry = entries[0];
      // `registrant` is a Cordis display name (often an ancestor's name), not
      // a package id. Check the supported contract, not diagnostic provenance.
      if (componentName(entry.component) !== 'AssistantNodeView' || (entry.options.priority ?? 0) !== 0
        || !isElementType(entry.component) || entry.locale !== 'chat' || typeof entry.inject !== 'function'
        || entry.store !== undefined || entry.select !== undefined) return reject('unsupported-assistant-contract');
      const childKeys = Object.keys(entry.children ?? {});
      if (childKeys.length !== 2 || childKeys.some((key) => !Object.hasOwn(CHILD_FACTORIES, key)
        || entry.children[key]?.kind !== 'single' || entry.children[key]?.scope !== 'session'
        || Object.keys(entry.children[key]).some((field) => field !== 'kind' && field !== 'scope'))) {
        return reject('unsupported-assistant-children');
      }
      const children = [];
      let translation;
      for (const key of childKeys) {
        const expectedName = key.endsWith('.images') ? 'MessageImages' : 'DefaultReasoningBody';
        const candidates = slots.entries(key);
        const winners = slots.entriesOfSlot(key);
        if (winners.length !== 1 || winners[0] !== candidates[0]) return reject('child-slot-conflict');
        // 0.3 installs a session-scoped translation UI ahead of the default.
        // Keep all other overrides and ambiguous registries on the native path.
        const winner = winners[0];
        if (key === REASONING_SLOT && candidates.length === 2
          && winner.module === TRANSLATION_MODULE && componentName(winner.component) === 'TranslationBody'
          && isElementType(winner.component) && winner.locale === 'cotTranslation'
          && (winner.options?.priority ?? 0) === 0 && typeof winner.inject === 'function'
          && winner.children === undefined && winner.store === undefined && winner.select === undefined) {
          translation = winner;
        } else if (candidates.length !== 1) return reject('child-slot-conflict');
        const child = candidates.at(-1);
        if (!child
          || child.options?.priority !== 100
          || componentName(child.component) !== expectedName
          || child.inject !== undefined || child.children !== undefined || child.store !== undefined
          || child.locale !== undefined || child.select !== undefined) return reject('child-slot-conflict');
        const factory = slots.snapshot(`factory:${CHILD_FACTORIES[key]}`)[0];
        if (factory?.type !== 'factory' || factory.name !== CHILD_FACTORIES[key]
          || factory.scope !== 'root' || factory.registrant !== child.registrant
          || factory.children?.length > 0) return reject('official-factory-unavailable');
        children.push(child);
      }
      return { ok: true, entry, children, translation };
    }

    /** Only a display copy changes; the durable finalNode and other blocks stay shared. */
    function displayNode(node, text) {
      if (typeof text !== 'string' || node?.data?.status !== 'settled') return node;
      const blocks = node.data.blocks;
      const content=Array.isArray(blocks)?blocks.filter(block=>block?.kind==='text' && typeof block.text==='string' && block.text.trim()):[];
      if (content.length!==1 || content[0].text===text) return node;
      return { ...node, data: { ...node.data, blocks: blocks.map(block => block===content[0] ? { ...block, text } : block) } };
    }

    const childRendererCache = new WeakMap();
    const childAnchorStyle = { display: 'contents' };

    // Only the original AssistantNodeView owns the public child slots.
    // For the official translation UI the registry assembles its own hooks,
    // locale and peer-scoped request callback on a private session outlet.
    function renderOfficial(delegate, props, node = props.node) {
      if (typeof props.renderFactorySlot !== 'function') throw new Error('persona-shell: Factory renderer unavailable');
      const outlet = delegate.translation ? props.renderSlot : undefined;
      if (delegate.translation && typeof outlet !== 'function') throw new Error('persona-shell: missing translation outlet');
      const renderFactorySlot = props.renderFactorySlot;
      const binding = outlet ?? renderFactorySlot;
      let cached = childRendererCache.get(binding);
      if (cached?.factory !== renderFactorySlot || cached.outlet !== outlet) {
        const renderSlot = (key, owner) => {
          if (!Object.hasOwn(CHILD_FACTORIES, key)) throw new Error('persona-shell: unsupported official child');
          // Preserve the default outlet's addressable, layout-neutral anchor;
          // themes may select it even though we cannot borrow its authorization.
          const content = outlet && key === REASONING_SLOT
            ? outlet(TRANSLATION_OUTLET, owner)
            : renderFactorySlot(CHILD_FACTORIES[key], owner);
          return h('div', { 'data-slot': key, style: childAnchorStyle }, content);
        };
        cached = { factory: renderFactorySlot, outlet, renderSlot };
        childRendererCache.set(binding, cached);
      }
      return h(delegate.entry.component, { ...props, node, renderSlot: cached.renderSlot });
    }

    /** Chat owns its own locale seat; missing shell copy must not display a key. */
    function shellTranslate(t) {
      return (key) => {
        const value = t?.(key);
        return typeof value === 'string' && value !== key && !value.endsWith(`.${key}`) ? value : undefined;
      };
    }

    // --- components ----------------------------------------------------------

    const headerStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      marginBottom: '4px',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: '12px',
      lineHeight: '1.4',
    };
    const badgeStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '0 6px',
      borderRadius: '4px',
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: '11px',
    };
    const toggleStyle = {
      border: 'none',
      background: 'transparent',
      color: 'var(--dsw-alias-brand-primary)',
      cursor: 'pointer',
      font: 'inherit',
      padding: 0,
    };
    const headerButtonStyle = {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      height: '24px', padding: '0 8px', margin: 0, borderRadius: '999px',
      border: '0.5px solid var(--dsw-alias-border-l2,#d8dce4)',
      background: 'var(--dsw-alias-bg-layer-1,#fff)', color: 'var(--dsw-alias-label-secondary,#525c6b)',
      fontFamily: 'inherit', fontSize: '12px', fontWeight: 400, lineHeight: 1, whiteSpace: 'nowrap', cursor: 'pointer',
    };
    const paneLabelStyle = {
      marginBottom: '4px',
      fontSize: '11px',
      lineHeight: '16px',
      letterSpacing: '0.04em',
      textTransform: 'uppercase',
      color: 'var(--dsw-alias-label-tertiary)',
    };

    const COMPARISON_NARROW_WIDTH = 720;
    const COMPARISON_CSS = `
      .persona-shell-comparison[role="dialog"] {
        width: min(1100px, 100%); max-width: 100%; min-width: 0;
        height: min(720px, 80vh); height: min(720px, 80dvh);
        max-height: 100%; min-height: 0; padding: 0; gap: 0;
        color: var(--dsw-alias-label-primary);
      }
      .persona-shell-comparison-surface {
        display: flex; flex-direction: column; flex: 1;
        min-width: 0; min-height: 0; overflow: hidden;
        font-size: var(--dsh-content-font-size, 14px); line-height: 1.6;
      }
      .persona-shell-comparison-header {
        display: flex; align-items: center; justify-content: space-between;
        flex: none; gap: 12px; padding: 14px 18px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .persona-shell-comparison-header h2 {
        margin: 0; font-size: 16px; font-weight: 500; overflow-wrap: anywhere;
      }
      .persona-shell-comparison button {
        font: inherit; cursor: pointer; border: 0; border-radius: 4px;
        padding: 4px 10px; min-height: 32px;
        color: var(--dsw-alias-label-secondary); background: transparent;
      }
      .persona-shell-comparison button:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .persona-shell-comparison-header button { flex: none; }
      .persona-shell-comparison-tabs { display: flex; flex: none; gap: 4px; padding: 8px 12px; }
      .persona-shell-comparison-tabs button { flex: 1; }
      .persona-shell-comparison-tabs [aria-selected="true"] {
        color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover);
      }
      .persona-shell-comparison-panes { display: grid; flex: 1; min-width: 0; min-height: 0; }
      .persona-shell-comparison-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
      .persona-shell-comparison-pane + .persona-shell-comparison-pane {
        border-inline-start: 0.5px solid var(--dsw-alias-border-l1);
      }
      .persona-shell-comparison-surface[data-narrow="true"] .persona-shell-comparison-pane { border: 0; }
      .persona-shell-comparison-pane h3 {
        flex: none; margin: 0; padding: 10px 18px; font-size: 12px;
        font-weight: 500; color: var(--dsw-alias-label-secondary);
      }
      .persona-shell-comparison-scroll {
        flex: 1; min-width: 0; min-height: 0; padding: 4px 18px 18px;
        overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere;
        scrollbar-gutter: stable;
      }
      .persona-shell-comparison-scroll pre { max-width: 100%; overflow: auto; }
      .persona-shell-comparison [hidden] { display: none; }
      .persona-shell-comparison[data-native] {
        box-sizing: border-box; position: fixed; margin: auto;
        width: min(1100px, calc(100vw - 48px));
        max-height: calc(100dvh - 48px); border: 0;
        border-radius: var(--dsw-radius-panel, 12px); overflow: hidden;
        background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent);
      }
      .persona-shell-comparison[data-native][open] { display: flex; flex-direction: column; }
      .persona-shell-comparison[data-native]::backdrop { background: var(--dsw-alias-bg-mask-1); }
      @media (prefers-reduced-motion: no-preference) {
        @keyframes dsh-comparison-reveal { from { opacity: .45 } to { opacity: 1 } }
        .persona-shell-comparison[data-native][open],
        .persona-shell-comparison-surface[data-narrow=true] .persona-shell-comparison-pane:not([hidden]) { animation: dsh-comparison-reveal 150ms ease-out; }
        .persona-shell-comparison :is(.persona-shell-comparison-tabs,.persona-shell-comparison-header) button { transition: background-color 140ms ease-out,transform 100ms ease-out; }
        .persona-shell-comparison :is(.persona-shell-comparison-tabs,.persona-shell-comparison-header) button:active { transform: translateY(1px); }
      }
      @media (pointer: coarse) { .persona-shell-comparison button { min-height: 44px; min-width: 44px; } }
    `;
    let nextComparisonId = 0;
    let comparisonModal;
    let comparisonModalResolved = false;
    const comparisonScrollLocks = new WeakMap();

    /** The host Modal traps focus, but wheel/page keys can still scroll the page. */
    function lockComparisonScroll(doc) {
      if (!doc.documentElement?.style || !doc.body?.style) return () => {};
      let lock = comparisonScrollLocks.get(doc);
      if (lock === undefined) {
        const root = doc.documentElement;
        const saved = [root, doc.body].map((element) => ({ element,
          overflow: ['overflow-x', 'overflow-y'].map((name) => [name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)]),
        }));
        const gutter = root.style.getPropertyValue('scrollbar-gutter');
        const gutterPriority = root.style.getPropertyPriority('scrollbar-gutter');
        const reserveGutter = doc.defaultView?.innerWidth > root.clientWidth
          && !/\bstable\b/.test(doc.defaultView.getComputedStyle(root).scrollbarGutter);
        if (reserveGutter) root.style.setProperty('scrollbar-gutter', 'stable');
        for (const { element } of saved) element.style.setProperty('overflow', 'hidden');
        lock = { count: 0, restore() {
          for (const { element, overflow } of saved) {
            if (element.style.getPropertyValue('overflow') === 'hidden') {
              element.style.removeProperty('overflow');
              for (const [name, value, priority] of overflow) if (value) element.style.setProperty(name, value, priority);
            }
          }
          if (reserveGutter && root.style.getPropertyValue('scrollbar-gutter') === 'stable') {
            if (gutter) root.style.setProperty('scrollbar-gutter', gutter, gutterPriority);
            else root.style.removeProperty('scrollbar-gutter');
          }
        } };
        comparisonScrollLocks.set(doc, lock);
      }
      lock.count += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--lock.count !== 0) return;
        lock.restore(); comparisonScrollLocks.delete(doc);
      };
    }

    function shippedComparisonModal() {
      if (!comparisonModalResolved) {
        comparisonModalResolved = true;
        try {
          const candidate = require('@deepseek-ai/dsh-client-ui-primitives')?.Modal;
          if (isElementType(candidate)) comparisonModal = candidate;
        } catch { /* Older hosts can still use the browser's modal dialog. */ }
        if (comparisonModal === undefined) reportDiagnostics({ comparisonModal: 'native-fallback' });
      }
      return comparisonModal ?? NativeComparisonModal;
    }

    /** Only used when a host lacks Modal; native top-layer focus/escape semantics. */
    function NativeComparisonModal({ onClose, title, className, children }) {
      const ref = React.useRef(null);
      useLayoutEffect(() => {
        const dialog = ref.current;
        const previous = dialog.ownerDocument.activeElement;
        dialog.showModal();
        return () => {
          dialog.close();
          if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
      }, []);
      return h('dialog', {
        ref, className, role: 'dialog', 'aria-modal': true, 'aria-label': title, 'data-native': '',
        onCancel: (event) => { event.preventDefault(); onClose(); },
        onClick: (event) => {
          if (event.target !== event.currentTarget) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
        },
      }, children);
    }

    /** Read-only snapshots in a body portal; the live assistant is never moved. */
    function ComparisonDialog({ original, persona, location, onClose, t }) {
      const renderSide = (side, text) => {
        if (!location) return renderMarkdown(text);
        const [start, end] = location[side];
        return h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
          text.slice(0, start), h('mark', null, text.slice(start, end)), text.slice(end));
      };
      const [active, setActive] = React.useState('original');
      const [narrow, setNarrow] = React.useState(false);
      const surfaceRef = React.useRef(null);
      const floating=useFloatingWindow({id:'comparison',getNode:()=>surfaceRef.current?.closest?.('[role=dialog]'),minWidth:320,minHeight:260,topGap:16});
      const originalRef = React.useRef(null);
      const personaRef = React.useRef(null);
      const originalTabRef = React.useRef(null);
      const personaTabRef = React.useRef(null);
      const positions = React.useRef({});
      const idRef = React.useRef(null);
      if (idRef.current === null) idRef.current = `persona-shell-comparison-${++nextComparisonId}`;
      const id = idRef.current;
      useLayoutEffect(() => {
        const element = surfaceRef.current;
        const view = element.ownerDocument.defaultView;
        const releaseScroll = lockComparisonScroll(element.ownerDocument);
        const measure = () => {
          const width = element.getBoundingClientRect().width;
          if (width > 0) setNarrow(width < COMPARISON_NARROW_WIDTH);
        };
        measure();
        const observer = typeof view?.ResizeObserver === 'function' ? new view.ResizeObserver(measure) : undefined;
        observer?.observe(element);
        view?.addEventListener('resize', measure);
        return () => { observer?.disconnect(); view?.removeEventListener('resize', measure); releaseScroll(); };
      }, []);
      useLayoutEffect(() => {
        for (const [side, ref] of [['original', originalRef], ['persona', personaRef]]) {
          if (narrow && active !== side) continue;
          const pane = ref.current, mark = location && pane.querySelector('mark');
          const top = mark ? mark.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - pane.clientHeight / 3 : 0;
          pane.scrollTop = positions.current[side] ?? Math.max(0, top);
        }
      }, [active, narrow]);
      const title = t?.('shell.compareTitle') ?? '原文对照';
      const labels = { original: t?.('shell.originalLabel') ?? '原文', persona: t?.('shell.personaLabel') ?? '人格版' };
      const tabs = [['original', originalTabRef], ['persona', personaTabRef]];
      return h(shippedComparisonModal(), { open: true, onClose, title, headless: true, className: 'persona-shell-comparison' },
        h('style', null, COMPARISON_CSS,FLOATING_WINDOW_CSS),
        h('div', { ref: surfaceRef, className: 'persona-shell-comparison-surface', 'data-narrow': narrow },
          h('div', { ...floating.dragProps,className: 'persona-shell-comparison-header' },
            h('h2', null, title),
            h('button', { type: 'button', 'data-modal-autofocus': '', onClick: onClose,
              'aria-label': t?.('shell.compareClose') ?? '关闭原文对照' }, t?.('shell.compareCloseShort') ?? '关闭'),
          ),
          h('div', { className: 'persona-shell-comparison-tabs', role: 'tablist', 'aria-label': title, hidden: !narrow,
            onKeyDown: (event) => {
              if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey
                || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const side = event.key === 'Home' ? 'original' : event.key === 'End' ? 'persona' : active === 'original' ? 'persona' : 'original';
              setActive(side);
              (side === 'original' ? originalTabRef : personaTabRef).current.focus({ preventScroll: true });
            },
          }, tabs.map(([side, ref]) => h('button', { key: side, ref, type: 'button', role: 'tab',
            id: `${id}-${side}-tab`, 'aria-controls': `${id}-${side}`, 'aria-selected': active === side,
            tabIndex: active === side ? 0 : -1, onClick: () => setActive(side), onFocus: () => setActive(side),
          }, labels[side]))),
          h('div', { className: 'persona-shell-comparison-panes',
            style: { gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' } },
            [['original', original, originalRef], ['persona', persona, personaRef]].map(([side, text, ref]) => h('section', {
              key: side, className: 'persona-shell-comparison-pane', id: `${id}-${side}`,
              role: narrow ? 'tabpanel' : 'region', hidden: narrow && active !== side,
              'aria-labelledby': `${id}-${side}-${narrow ? 'tab' : 'label'}`,
            },
            h('h3', { id: `${id}-${side}-label`, hidden: narrow }, labels[side]),
            h('div', { ref, className: 'persona-shell-comparison-scroll', 'data-comparison-side': side,
              tabIndex: 0, role: 'region', 'aria-label': labels[side],
              onScroll: (event) => { if (!narrow || active === side) positions.current[side] = event.currentTarget.scrollTop; },
            }, renderSide(side, text)),
            )),
          ),
          h(FloatingWindowHandles,{controls:floating,label:title}),
        ),
      );
    }

    // Cache integrity only, not a security hash. Keep in sync with lib/review.js.
    function reviewFingerprint(text) {
      let a = 0x811c9dc5;
      let b = 0x9e3779b9;
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        a = Math.imul(a ^ code, 0x01000193);
        b = Math.imul(b ^ code, 0x85ebca6b);
      }
      return `v1:${text.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
    }

    const REVIEW_REASON_LABELS = {
      'negation-change':'否定表达变化', 'condition-change':'条件表达变化',
      'uncertainty-change':'不确定性表达变化', 'quantity-change':'数字表达变化',
      'literal-order':'字面量顺序变化', 'self-reference':'转述者可能使用了自称',
    };
    const REVIEW_REASONS = Object.keys(REVIEW_REASON_LABELS);

    const PRECISION_LANGUAGE_LABELS = { zh: '中文', en: '英文' };
    const PRECISION_VERDICT_LABELS = {
      consistent: '语义一致',
      'minor-diff': '存在细节差异',
      mismatch: '发现语义偏差，请对照原文',
    };
    const precisionOfferDismissed = new Set();
    const PRECISION_UI_CSS = `
      .dsh-persona-precision-offer,.dsh-persona-precision-review{box-sizing:border-box;margin:6px 0 8px;padding:9px 12px;border:1px solid var(--dsw-alias-border-l1,#d8dfe7);border-inline-start:3px solid var(--dsw-alias-brand-primary,#3976c3);border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f5f7fa);color:var(--dsw-alias-label-primary,inherit);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
      .dsh-persona-precision-offer p,.dsh-persona-precision-review p{margin:0}
      .dsh-persona-precision-note{margin-top:3px!important;color:var(--dsw-alias-label-secondary,#607080);font-size:11px}
      .dsh-persona-precision-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:8px}
      .dsh-persona-precision-offer button,.dsh-persona-precision-review button{font:inherit;font-size:12px;line-height:1.4;min-height:28px;padding:4px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1,#d8dfe7);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,inherit);cursor:pointer}
      .dsh-persona-precision-offer button[data-primary]{background:var(--dsw-alias-brand-primary,#3976c3);border-color:transparent;color:#fff;font-weight:500}
      .dsh-persona-precision-offer button:disabled,.dsh-persona-precision-review button:disabled{opacity:.55;cursor:default}
      .dsh-persona-precision-offer :is(button,summary):focus-visible,.dsh-persona-precision-review :is(button,summary):focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor);outline-offset:2px}
      .dsh-persona-precision-error{margin-top:6px!important;color:var(--dsw-alias-state-warning-primary,#b45309)}
      .dsh-persona-precision-review{margin:8px 0 2px;color:var(--dsw-alias-label-secondary,#607080)}
      .dsh-persona-precision-review[data-verdict=consistent]{border-inline-start-color:#398879}
      .dsh-persona-precision-review[data-verdict=minor-diff]{border-inline-start-color:var(--dsw-alias-state-warning-primary,#b47a24)}
      .dsh-persona-precision-review[data-verdict=mismatch]{border-inline-start-color:var(--dsw-alias-state-warning-primary,#c66d55)}
      .dsh-persona-precision-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}
      .dsh-persona-precision-score{color:var(--dsw-alias-label-primary,inherit);font-weight:600;font-variant-numeric:tabular-nums}
      .dsh-persona-precision-verdict{color:var(--dsw-alias-label-secondary,#607080)}
      .dsh-persona-precision-review[data-verdict=mismatch] .dsh-persona-precision-verdict{color:var(--dsw-alias-state-warning-primary,#c66d55);font-weight:500}
      .dsh-persona-precision-review .dsh-persona-precision-compare{margin-inline-start:auto;border:0;background:transparent;color:var(--dsw-alias-brand-primary,#3976c3);padding:2px 4px;min-height:24px}
      .dsh-persona-precision-details{margin-top:6px}
      .dsh-persona-precision-details>summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#607080);user-select:none}
      .dsh-persona-precision-summary{margin-top:6px!important;color:var(--dsw-alias-label-primary,inherit)}
      .dsh-persona-precision-issues{margin:6px 0 4px;padding-inline-start:18px;color:var(--dsw-alias-label-primary,inherit)}
      .dsh-persona-precision-issues li{margin:2px 0}
      @media (prefers-reduced-motion:no-preference){
        @keyframes dsh-precision-enter{from{opacity:.5;transform:translateY(3px)}to{opacity:1;transform:none}}
        .dsh-persona-precision-offer,.dsh-persona-precision-review{animation:dsh-precision-enter 150ms ease-out}
        .dsh-persona-precision-offer button:enabled,.dsh-persona-precision-review button:enabled{transition:background-color 120ms ease,transform 100ms ease}
        .dsh-persona-precision-offer button:enabled:active,.dsh-persona-precision-review button:enabled:active{transform:translateY(1px)}
      }
    `;

    function validPrecisionReview(row, original) {
      const precision = row?.precision;
      if (row?.status !== 'ready' || typeof row.text !== 'string' || typeof original !== 'string') return false;
      if (!precision || precision.version !== 1 || precision.method !== 'llm-semantic-v1') return false;
      if (!Object.prototype.hasOwnProperty.call(PRECISION_VERDICT_LABELS, precision.verdict)) return false;
      if (!Number.isFinite(precision.confidence) || precision.confidence < 0 || precision.confidence > 100) return false;
      if (typeof precision.summary !== 'string' || !precision.summary.trim() || !Array.isArray(precision.issues)) return false;
      if (precision.issues.some(issue => typeof issue !== 'string' || !issue.trim())) return false;
      return precision.sourceHash === reviewFingerprint(original) && precision.targetHash === reviewFingerprint(row.text);
    }

    function PrecisionOfferBanner({ sessionId, row, offer, onDismiss, running, error, onRun, onCancel }) {
      const sourceName = PRECISION_LANGUAGE_LABELS[offer.sourceLanguage] ?? offer.sourceLanguage;
      const targetName = PRECISION_LANGUAGE_LABELS[offer.targetLanguage] ?? offer.targetLanguage;
      const busy = running || (row.retrying === true && typeof row.precisionStage === 'string');
      const stageText = row.precisionStage === 'reviewing'
        ? '第 2/2 步：正在独立思考审查语义一致性…'
        : '第 1/2 步：正在开启思考进行跨语言转写…';
      return h('section', {
        className: 'dsh-persona-precision-offer',
        'data-persona-shell': 'precision-offer',
        'data-precision-key': rowKey(sessionId, row.seq), tabIndex: -1,
        'aria-label': '跨语言高精度转述提示',
      },
      h('style', null, PRECISION_UI_CSS),
      h('p', null, `原始汇报（${sourceName}）与你常用语言（${targetName}）不一致，常规转述未通过核对。是否额外启用一次高精度转述？`),
      h('p', { className: 'dsh-persona-precision-note' }, '将开启思考转写一次，再调用同一模型以独立上下文审查语义一致性，并在正文下方给出评分。'),
      h('div', { className: 'dsh-persona-precision-actions' },
        h('button', {
          type: 'button', 'data-primary': '', disabled: busy || row.retrying === true || !row.speaker?.id,
          onClick: onRun,
        }, busy ? (row.precisionStage === 'reviewing' ? '正在审查语义…' : '正在思考转写…') : '启用高精度转述'),
        busy
          ? h('button', { type: 'button', onClick: onCancel }, '停止')
          : h('button', { type: 'button', disabled: row.retrying === true, onClick: onDismiss }, '暂不需要')),
      busy ? h('p', { className: 'dsh-persona-precision-note', role: 'status', 'aria-live': 'polite' }, stageText) : null,
      error ? h('p', { className: 'dsh-persona-precision-error', role: 'alert' }, error) : null);
    }

    function PrecisionReviewCard({ precision, onCompare }) {
      const label = PRECISION_VERDICT_LABELS[precision.verdict] ?? '已完成核对';
      return h('section', {
        className: 'dsh-persona-precision-review',
        'data-persona-shell': 'precision-review',
        'data-verdict': precision.verdict,
        'aria-label': '高精度转述独立语义审查',
      },
      h('style', null, PRECISION_UI_CSS),
      h('div', { className: 'dsh-persona-precision-head' },
        h('span', { className: 'dsh-persona-precision-score' }, `语义一致性评分 ${precision.confidence}/100`),
        h('span', { className: 'dsh-persona-precision-verdict' }, label),
        h('button', {
          type: 'button', className: 'dsh-persona-precision-compare',
          onClick: () => onCompare(),
        }, '对照原文')),
      h('details', { className: 'dsh-persona-precision-details', open: precision.verdict === 'mismatch' ? true : undefined },
        h('summary', null, precision.issues.length > 0 ? `查看审查明细（${precision.issues.length} 项提示）` : '查看审查明细'),
        h('p', { className: 'dsh-persona-precision-summary' }, precision.summary),
        precision.issues.length > 0
          ? h('ul', { className: 'dsh-persona-precision-issues' }, ...precision.issues.map((item, index) => {
            const location = precision.locations?.find?.(row => row.index === index);
            return h('li', { key: index }, item, ' ', h('button', { type: 'button', style: toggleStyle,
              onClick: () => onCompare(location) }, location ? '定位差异' : '查看整段对照'));
          }))
          : null,
        precision.selfReference
          ? h('p', { className: 'dsh-persona-precision-note' }, '严格转述提示：转述者可能使用了自称，建议核对原文归属。')
          : null,
        h('p', { className: 'dsh-persona-precision-note' }, '同一模型以独立上下文进行思考审查，评分仅供参考。重要事实、数字和执行条件可以对照原文核实。')));
    }

    function reviewNeeded(row, original, settings) {
      const review = row?.review;
      if (settings?.reviewHints === false || row?.status !== 'ready'
        || typeof row.text !== 'string' || typeof original !== 'string'
        || review?.version !== 1 || review.scope !== 'message' || review.method !== 'local-lexical-v1'
        || !Number.isFinite(review.editScore) || review.editScore < 0 || review.editScore > 1
        || !Array.isArray(review.reasons) || review.reasons.some((reason) => !REVIEW_REASONS.includes(reason))
        || (review.criticalReasons !== undefined && (!Array.isArray(review.criticalReasons)
          || review.criticalReasons.some(reason => !['quantity-change','negation-change'].includes(reason) || !review.reasons.includes(reason))))) return false;
      const threshold = Number.isFinite(settings?.reviewThreshold)
        && settings.reviewThreshold >= 0 && settings.reviewThreshold <= 1 ? settings.reviewThreshold : 0.55;
      // A small edit can change a count or a local assertion. These signals
      // invite a comparison independently of the overall wording threshold.
      const factual = review.reasons.includes('quantity-change') || review.reasons.includes('literal-order') || review.reasons.includes('self-reference') || review.criticalReasons?.length > 0;
      if (!factual && !(review.editScore > 0 && review.editScore >= threshold)) return false;
      return review.sourceHash === reviewFingerprint(original) && review.targetHash === reviewFingerprint(row.text);
    }

    let nextReviewId = 0;
    let reviewPortal;
    try { reviewPortal = require('react-dom').createPortal; } catch { /* Old/minimal hosts keep the fixed-position fallback. */ }
    const reviewPanelStyle = {
      position: 'fixed',
      left: 0,
      top: 0,
      zIndex: 100,
      boxSizing: 'border-box',
      width: 'min(560px, calc(100vw - 24px))',
      maxHeight: 'min(420px, 55vh)',
      overflow: 'auto',
      overscrollBehavior: 'contain',
      padding: '12px',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '8px',
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      boxShadow: '0 4px 18px #0002',
      fontSize: '13px',
      lineHeight: '1.6',
      overflowWrap: 'anywhere',
    };

    /** Prefer above when it fits; never hang a long preview underneath the composer. */
    function reviewPlacement(anchor, height, bounds) {
      const gap = 6;
      const width = Math.max(0, Math.min(560, bounds.right - bounds.left));
      const cap = Math.max(0, Math.min(420, (bounds.bottom - bounds.top) * 0.55));
      const above = Math.max(0, anchor.top - gap - bounds.top);
      const below = Math.max(0, bounds.bottom - anchor.bottom - gap);
      const onTop = above >= Math.min(height, cap) || above >= below;
      const maxHeight = Math.min(cap, onTop ? above : below);
      return {
        left: Math.max(bounds.left, Math.min(anchor.left, bounds.right - width)),
        top: onTop ? Math.max(bounds.top, anchor.top - gap - Math.min(height, maxHeight)) : anchor.bottom + gap,
        width,
        maxHeight,
      };
    }

    /** Hover/focus is a non-interactive preview; click pins an accessible dialog. */
    function ReviewHint({ original, review, t, renderOriginal }) {
      const [hovered, setHovered] = React.useState(false);
      const [focused, setFocused] = React.useState(false);
      const [pinned, setPinned] = React.useState(false);
      const [dismissed, setDismissed] = React.useState(false);
      const [position, setPosition] = React.useState(null);
      const rootRef = React.useRef(null);
      const triggerRef = React.useRef(null);
      const panelRef = React.useRef(null);
      const leaveTimer = React.useRef(undefined);
      const idRef = React.useRef(null);
      if (idRef.current == null) idRef.current = `persona-shell-review-${++nextReviewId}`;
      const id = idRef.current;
      const open = pinned || (!dismissed && (hovered || focused));
      const label = t?.('shell.reviewHint') ?? '改写变化提示，查看原文';
      const closeLabel = t?.('shell.reviewClose') ?? '关闭原文预览';
      const contains = (target) => rootRef.current?.contains(target) || panelRef.current?.contains(target);
      const cancelLeave = () => {
        if (leaveTimer.current !== undefined) clearTimeout(leaveTimer.current);
        leaveTimer.current = undefined;
      };
      const enter = () => { cancelLeave(); setHovered(true); setDismissed(false); };
      const leave = () => {
        cancelLeave();
        leaveTimer.current = setTimeout(() => { leaveTimer.current = undefined; setHovered(false); }, 150);
      };
      const dismiss = (restoreFocus) => {
        cancelLeave();
        setPinned(false);
        setDismissed(true);
        if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
      };

      React.useEffect(() => () => cancelLeave(), []);
      useLayoutEffect(() => {
        if (!open) { setPosition(null); return undefined; }
        const trigger = triggerRef.current;
        const panel = panelRef.current;
        const doc = trigger?.ownerDocument;
        const win = doc?.defaultView;
        if (!trigger || !panel || !win) return undefined;
        const scrollParents = new Set();
        const place = () => {
          const viewport = win.visualViewport;
          const width = viewport?.width ?? doc.documentElement?.clientWidth ?? win.innerWidth;
          const height = viewport?.height ?? doc.documentElement?.clientHeight ?? win.innerHeight;
          if (!(width > 0 && height > 0)) return;
          const left = viewport?.offsetLeft ?? 0;
          const top = viewport?.offsetTop ?? 0;
          const bounds = { left: left + 12, right: left + width - 12, top: top + 12, bottom: top + height - 12 };
          const clearance = Number.parseFloat(win.getComputedStyle?.(doc.documentElement).getPropertyValue('--dsh-frame-top-clearance'));
          if (Number.isFinite(clearance)) bounds.top = Math.max(bounds.top, (doc.documentElement.hasAttribute('data-fullscreen') ? 0 : clearance) + 20);
          // The chat scroller ends above the composer. Respect its vertical
          // reading area, but portal out of its clipping/transform context.
          for (let parent = trigger.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
            const overflow = win.getComputedStyle?.(parent).overflowY;
            if (!/^(auto|scroll)$/.test(overflow)) continue;
            scrollParents.add(parent);
            const rect = parent.getBoundingClientRect();
            bounds.top = Math.max(bounds.top, rect.top + 12);
            bounds.bottom = Math.min(bounds.bottom, rect.bottom - 12);
          }
          const anchor = trigger.getBoundingClientRect();
          if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom || anchor.right <= bounds.left || anchor.left >= bounds.right) {
            setHovered(false); setFocused(false); dismiss(false);
            return;
          }
          const next = reviewPlacement(anchor, panel.getBoundingClientRect().height, bounds);
          setPosition((current) => current && Object.keys(next).every((key) => current[key] === next[key]) ? current : next);
        };
        place();
        const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(place) : undefined;
        observer?.observe(trigger); observer?.observe(panel);
        for (const parent of scrollParents) observer?.observe(parent);
        win.addEventListener('scroll', place, true);
        win.addEventListener('resize', place);
        win.visualViewport?.addEventListener('resize', place);
        win.visualViewport?.addEventListener('scroll', place);
        return () => {
          observer?.disconnect();
          win.removeEventListener('scroll', place, true);
          win.removeEventListener('resize', place);
          win.visualViewport?.removeEventListener('resize', place);
          win.visualViewport?.removeEventListener('scroll', place);
        };
      }, [open, pinned]);
      React.useEffect(() => {
        const doc = rootRef.current?.ownerDocument ?? (typeof document === 'undefined' ? undefined : document);
        if (!open || doc === undefined) return undefined;
        const onPointer = (event) => {
          if (!contains(event.target)) {
            setHovered(false);
            setFocused(false);
            dismiss(false);
          }
        };
        const onKey = (event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          dismiss(pinned);
        };
        doc.addEventListener('pointerdown', onPointer, true);
        doc.addEventListener('keydown', onKey, true);
        return () => {
          doc.removeEventListener('pointerdown', onPointer, true);
          doc.removeEventListener('keydown', onKey, true);
        };
      }, [open, pinned]);
      React.useEffect(() => {
        if (pinned) panelRef.current?.focus({ preventScroll: true });
      }, [pinned]);

      const panel = open ? h('div', {
        id,
        ref: panelRef,
        'data-persona-shell': 'review-panel',
        role: pinned ? 'dialog' : 'tooltip',
        'aria-label': pinned ? label : undefined,
        tabIndex: pinned ? -1 : undefined,
        style: { ...reviewPanelStyle, ...position, visibility: position === null ? 'hidden' : undefined },
        onMouseEnter: enter,
        onMouseLeave: leave,
      },
      h('div', { style: { ...headerStyle, justifyContent: 'space-between' } },
        h('span', null, t?.('shell.originalLabel') ?? '原文'),
        pinned ? h('button', {
          type: 'button', style: toggleStyle, 'aria-label': closeLabel,
          onClick: () => dismiss(true),
        }, t?.('shell.reviewCloseShort') ?? '关闭') : null),
      h('div', { style: { ...paneLabelStyle, textTransform: 'none', letterSpacing: 'normal' } },
        t?.('shell.reviewNotice') ?? '本地表达对照提示，不代表事实错误；低分也不保证语义一致。',
        ` (${Math.round(review.editScore * 100)}/100)`,
        review.reasons.length > 0
          ? h('div', null, review.reasons.map((reason) => t?.(`shell.reviewReasons.${reason}`) ?? REVIEW_REASON_LABELS[reason]).join(' · '))
          : null),
      renderOriginal?.() ?? renderMarkdown(original),
      ) : null;
      const doc = rootRef.current?.ownerDocument;
      return h('div', {
        ref: rootRef,
        'data-persona-shell': 'review-hint',
        style: { display: 'inline-flex', width: 'fit-content', verticalAlign: 'middle', marginTop: '4px' },
        onMouseEnter: enter,
        onMouseLeave: leave,
        onFocus: (event) => {
          setFocused(true);
          if (!contains(event.relatedTarget)) setDismissed(false);
        },
        onBlur: (event) => {
          if (!contains(event.relatedTarget)) setFocused(false);
        },
      },
      h('button', {
        ref: triggerRef,
        type: 'button',
        'aria-label': label,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        'aria-describedby': open && !pinned ? id : undefined,
        style: {
          ...toggleStyle, color: 'var(--dsw-alias-state-warning-primary, var(--dsw-alias-brand-primary))', fontSize: '15px', fontWeight: 600,
          minWidth: '28px', minHeight: '28px', borderRadius: '4px',
        },
        onClick: () => {
          if (pinned) dismiss(false);
          else { setPinned(true); setDismissed(false); }
        },
      }, h('span', { 'aria-hidden': true }, '※')),
      panel && typeof reviewPortal === 'function' && doc?.body ? reviewPortal(panel, doc.body) : panel);
    }

    /** Text of one assistant step, in the order the blocks carry it. */
    function textOf(data) {
      const blocks = data?.blocks ?? [];
      return blocks
        .filter((block) => block !== undefined && block.kind === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n')
        .trim();
    }

    /**
     * How long a placeholder may stand in for a rewrite that is genuinely coming.
     *
     * Deliberately short. It exists to cover the second between a step settling
     * and its rewrite arriving; anything longer turns "opening an old session"
     * into a page of blank boxes, because history rows reach this branch too.
     */
    const HOLD_PLACEHOLDER_MS = 2500;

    /**
     * How long an eligible row may stay in the state-loading placeholder
     * before falling back to the official report. The host's state route is
     * local and normally answers in a frame or two; this bound only protects
     * a failed or stalled request from leaving a permanent blank.
     */
    const STATE_LOADING_MS = 500;

    /**
     * Which body one settled row should render.
     *
     * Split out as a pure function because the interesting cases are timing
     * cases, and timing is exactly what a mocked React cannot reproduce.
     * @param {{ status?: string, text?: string } | undefined} row - the host's record for this step.
     * @param {boolean} conceded - whether the hold window for a pending rewrite has expired.
     * @param {boolean} [fresh] - this step arrived while the page was live, so a
     *   rewrite is plausibly on its way. History rows opened from a restart pass
     *   `false`: nothing is coming for them and a placeholder would be a lie.
     * @returns {'persona' | 'plain' | 'placeholder' | 'streaming'}
     */
    function rowBranch(row, conceded, fresh = false, keepOriginal = false) {
      if (row !== undefined && row.status === 'ready' && typeof row.text === 'string' && row.text !== '') {
        return 'persona';
      }
      // Once the reader has seen the live original, keep it in place until a
      // complete rewrite is ready. Never erase it to replay a partial version.
      if (keepOriginal) return 'plain';
      // Streaming text arrived before the row settled: show it growing rather
      // than a placeholder that says nothing.
      if (row !== undefined && typeof row.partial === 'string' && row.partial !== '') {
        return 'streaming';
      }
      // A rewrite that already failed will never arrive, so the report is the
      // honest answer immediately.
      if (row !== undefined && row.status !== 'pending') return 'plain';
      // A pending row is the only case where text is genuinely on its way.
      // The host keeps a rewrite pending until its own timeout; conceding here
      // would show the original report while the rewrite is still running.
      if (row !== undefined) return 'placeholder';
      // No row at all: the state has not caught up with this step yet. Showing
      // the report here is what produced the flash — the row is new, its rewrite
      // is being computed, and the plain text appeared first and was replaced a
      // moment later. A placeholder is the honest body for that gap, but only for
      // a step that just arrived; a restored history row would otherwise sit on a
      // blank box until its fetch landed.
      return fresh && !conceded ? 'placeholder' : 'plain';
    }

    /**
     * Put the shielded literals back into a partial rewrite.
     *
     * The streaming text is still masked, so `[[0]]` style markers stand in for
     * code, paths and commands. Those markers are only meaningful to the host
     * that issued them, so the row carries the table alongside.
     * @param {string} text
     * @param {readonly string[] | undefined} literals
     * @returns {string}
     */
    function unmaskPartial(text, literals) {
      if (!Array.isArray(literals) || literals.length === 0) return text;
      return text.replace(/\[\[\s*(\d+)\s*\]\]/g, (whole, digits) => {
        const index = Number(digits);
        return literals[index] ?? whole;
      });
    }

    /** Explain a fallback on demand without exposing provider errors or internal codes. */
    function reportFallbackReason(row) {
      if (!row || !['failed', 'skipped'].includes(row.status)) return '';
      const reason = row.reason;
      if (reason === 'source-quantity-change' || reason === 'source-quantity-attribution') {
        const issue = reason === 'source-quantity-change' ? '数字或数量与原文未能对应' : '数量与对应的对象或结果未能匹配';
        return '这次转述的' + issue + '，已保留原文。' + (row.canRetry ? '可在「调整表达」中选择「保留原文数字」再重新转述。' : '');
      }
      if (['source-worker-change', 'source-permission-change', 'source-scope-change', 'source-status-change'].includes(reason)) {
        return '这次转述的数值表达、工作归属或执行条件未通过现有检查，未采用改写。原始汇报仍可阅读；这些检查不构成完整语义核验。';
      }
      if (['dropped-marker', 'unknown-marker', 'duplicate-marker', 'invented-fence'].includes(reason)) {
        return '这次转述没有完整保留受保护的技术内容，未采用改写。原始汇报保持不变。';
      }
      if (reason === 'too-long') return '这次转述超过长度上限，未采用改写。原始汇报保持不变。';
      if (['no-route', 'no-llm'].includes(reason)) return '暂时没有可用的转述模型，当前显示原始汇报。';
      if (reason === 'persona-changed') return '转述期间人格设置已变化，这次结果未采用，当前保留原始汇报。';
      if (reason === 'no-prose') return '这份汇报没有适合转述的普通说明，保留原始内容。';
      if (['disabled', 'session-disabled', 'rewrite-disabled'].includes(reason)) return '按当前开关设置保留原始汇报。';
      if (typeof reason === 'string' && /timeout|timed.out/iu.test(reason)) return '这次转述未能在时限内完成，当前保留原始汇报。';
      return '这次转述没有完成或未被采用，当前保留原始汇报。可以按需要调整表达；不会重新执行工作。';
    }

    /** Keep the official component mounted; change only one settled text block. */
    function PersonaStep({ delegate, ...props }) {
      const { node, sessionId, groupPart } = props;
      const data = node?.data;
      const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
      const seq = data?.finalNode?.seq;
      const original = textOf(data);
      const textBlocks = blocks.filter(block=>block?.kind==='text' && typeof block.text==='string' && block.text.trim());
      const t = shellTranslate(props.t);
      const eligible = data?.status === 'settled' && groupPart !== 'reasoning'
        && (groupPart === undefined || groupPart === 'response') && typeof seq === 'number'
        && usableSessionId(sessionId) && original !== ''
        && textBlocks.length === 1;
      const readingEligible=data?.status==='settled'&&groupPart!=='reasoning'&&(groupPart===undefined||groupPart==='response')
        &&Number.isSafeInteger(seq)&&usableSessionId(sessionId)&&textBlocks.length>0;
      const key = rowKey(sessionId, seq);
      // Selection search uses the original renderer’s resource directory when available.
      // The reader also verifies the exact source text before using this owner.
      const ownerText = readingEligible ? textBlocks.map(block => block.text).join('\n\n') : '';
      useLayoutEffect(() => {
        if (!readingEligible) return;
        const owner = { sessionId, seq, text:ownerText, cwd:props.cwd, openFile:props.openFile };
        readerOwners.set(key, owner);
        return () => { if (readerOwners.get(key) === owner) readerOwners.delete(key); };
      }, [readingEligible, sessionId, seq, key, ownerText, props.cwd, props.openFile]);
      const liveKey = rowKey(sessionId, node?.key);
      if (typeof node?.key === 'string' && data?.status === 'running') liveSeen.add(liveKey);
      const { state } = useHostState(sessionId, readingEligible ? seq : undefined);
      const globallyEnabled = useGlobalEnabled();
      const sessionEnabled = useSessionSwitch(sessionId);
      const [comparison, setComparison] = React.useState(undefined);
      const [feedbackOpen, setFeedbackOpen] = React.useState(false);
      const [expiredKey, setExpiredKey] = React.useState(undefined);
      const [stateExpiredKey, setStateExpiredKey] = React.useState(undefined);
      const [readingError,setReadingError]=React.useState('');
      const [precisionRunning, setPrecisionRunning] = React.useState(false);
      const [precisionError, setPrecisionError] = React.useState('');
      const [, setDismissTick] = React.useState(0);
      const precisionRequestRef = React.useRef(null);
      const precisionMountedRef = React.useRef(true);
      const fallbackSummaryRef = React.useRef(null);
      const row = eligible ? state?.rows?.find((candidate) => candidate.seq === seq) : undefined;
      const switchesReady = state?.switchesReady !== false;
      const switchLoading = eligible && globallyEnabled && state !== undefined && !switchesReady;
      const allowed = eligible && globallyEnabled && !switchLoading && state?.sessionEnabled !== false
        && state?.settings?.enabled !== false && sessionEnabled;
      React.useEffect(() => {
        if (!allowed) return undefined;
        const timer = setTimeout(() => setExpiredKey(key), HOLD_PLACEHOLDER_MS);
        return () => clearTimeout(timer);
      }, [allowed, key]);
      React.useEffect(() => {
        if (!allowed || state !== undefined) return undefined;
        const timer = setTimeout(() => setStateExpiredKey(key), STATE_LOADING_MS);
        return () => clearTimeout(timer);
      }, [allowed, key, state]);
      React.useEffect(() => { setComparison(undefined); }, [key, allowed, row?.status, row?.final]);
      React.useEffect(() => {
        setFeedbackOpen(false);
        setPrecisionError('');
        setPrecisionRunning(false);
        precisionRequestRef.current = null;
      }, [key]);
      React.useEffect(() => { precisionMountedRef.current = true; return () => { precisionMountedRef.current = false; }; }, []);

      if (allowed && !freshDecided.has(key) && state !== undefined) {
        freshDecided.set(key, liveSeen.has(liveKey));
      }
      const stateLoading = allowed && state === undefined && stateExpiredKey !== key;
      const keepOriginal = eligible && liveSeen.has(liveKey);
      const branch = !allowed
        ? (switchLoading && !keepOriginal ? 'placeholder' : 'plain')
        : stateLoading && !keepOriginal ? 'placeholder'
          : rowBranch(row, expiredKey === key, freshDecided.get(key) === true, keepOriginal);
      if (allowed && branchHistory.get(key) !== branch) {
        branchHistory.set(key, branch);
        const trace = diagnosticsTrail.get(key) ?? [];
        trace.push({ branch, at: Date.now() });
        diagnosticsTrail.set(key, trace.slice(-4));
        if (trace.length <= 4) reportDiagnostics({ branchTrail: { [key]: trace } });
      }
      const text = branch === 'persona' ? row.text
        : branch === 'streaming' ? unmaskPartial(row.partial, row.partialLiterals)
          : branch === 'placeholder' ? placeholderText(t) : undefined;
      const report = renderOfficial(delegate, props, displayNode(node, text));
      const ready = branch === 'persona';
      const showHeader = eligible && row?.final === true && ['ready','failed','skipped'].includes(row.status);
      const hasPrecisionReview = ready && validPrecisionReview(row, original);
      const precisionOfferKey = row ? `${key}:${row.version}` : '';
      const precisionOffer = allowed && showHeader && !ready && row?.precisionOffer ? row.precisionOffer : null;
      const precisionDismissed = precisionOfferKey !== '' && precisionOfferDismissed.has(precisionOfferKey);
      const showPrecisionBanner = Boolean(precisionOffer && (!precisionDismissed || precisionRunning || (row.retrying && row.precisionStage)));
      const runPrecision = async () => {
        if (!allowed || !row || precisionRequestRef.current || row.retrying || !row.speaker?.id) return;
        precisionOfferDismissed.delete(precisionOfferKey);
        const request = { key, requestId: chatNonce(), ids: { sessionId, seq: row.seq } };
        precisionRequestRef.current = request;
        trackReaderActivity(request, '正在进行高精度转述', () => {
          const banner = Array.from(document.querySelectorAll('[data-precision-key]')).find(node => node.dataset.precisionKey === key);
          if (!banner) return;
          reportReadingRuntime.minimize();
          if (chatRuntime.opened) chatRuntime.setMinimized(true);
          banner.scrollIntoView({ block: 'center' });
          banner.focus({ preventScroll: true });
        }, () => cancelPrecision(request));
        setPrecisionRunning(true);
        setPrecisionError('');
        try {
          const { ok, value } = await actionRequest('precision-rewrite', {
            action: 'run', requestId: request.requestId,
            sessionId,
            seq: row.seq,
            version: row.version,
            personaId: row.speaker.id,
            ...(row.sourceHash ? { sourceHash: row.sourceHash } : {}),
          });
          if (!precisionMountedRef.current || precisionRequestRef.current !== request) return;
          if (!ok) setPrecisionError(actionError(value.error));
          void refresh(sessionId);
        } catch {
          if (precisionMountedRef.current && precisionRequestRef.current === request) setPrecisionError(actionError());
        } finally {
          request.untrack();
          if (precisionRequestRef.current === request) {
            precisionRequestRef.current = null;
            if (precisionMountedRef.current) setPrecisionRunning(false);
          }
        }
      };
      const cancelPrecision = async request => {
        if (!row || request?.stopping) return false;
        if (request) request.stopping = true;
        try {
          const { ok, value } = await actionRequest('precision-rewrite', { action: 'cancel', sessionId, seq: row.seq, requestId: request?.requestId });
          if (ok && value.cancelled) return true;
        } catch { /* allow another attempt while the rewrite is running */ }
        if (request) request.stopping = false;
        return false;
      };
      const dismissPrecision = () => {
        if (precisionOfferKey) precisionOfferDismissed.add(precisionOfferKey);
        setPrecisionError('');
        setDismissTick((value) => value + 1);
        fallbackSummaryRef.current?.focus({ preventScroll: true });
      };
      const showReading=readingEligible&&(state?.reports?.some(report=>report.seq===seq&&report.final===true)
        ||(!Array.isArray(state?.reports)&&row?.final===true));
      // Original previews contain text only; images/reasoning remain in the
      // continuously mounted main renderer, not duplicated in a comparison.
      const renderOriginal = () => renderOfficial(delegate, { ...props, groupPart: 'response' }, {
        ...node, data: { ...data, blocks: blocks.filter((block) => block?.kind === 'text') },
      });
      const comparisonOpen = comparison?.key === key;
      const rewriteWaiting = allowed && keepOriginal && !comparisonOpen && (row?.status === 'pending'
        || (row === undefined && expiredKey !== key && stateExpiredKey !== key));
      // No layout wrapper or reparenting, even while the portaled modal is open.
      return h(React.Fragment, null,
        // The persona badge and original toggle belong above the report, where
        // the reader meets the row; the ※ review hint stays at the end, where
        // it does not compete with the reading flow.
        showHeader||showReading ? h('div', { style: headerStyle, 'data-persona-shell': 'controls' },
          h('span', { style: badgeStyle }, ready?(row.speaker?.name??'历史人格'):'原始汇报', ready&&row.speaker?.mode === 'relay' ? ' · 转述' : ''),
          showHeader&&ready?h('button', {
            type: 'button', style: toggleStyle, 'aria-expanded': comparisonOpen, 'aria-haspopup': 'dialog',
            onClick: () => setComparison({ key, original:textBlocks[0].text, persona: row.text }),
          }, t('shell.showOriginal') ?? 'origin'):null,
          showHeader?h('button', { type: 'button', style: toggleStyle, 'aria-haspopup': 'dialog',
            onClick: () => setFeedbackOpen({key,row}) }, row.retrying ? (row.precisionStage ? '高精度转述中…' : '正在调整…') : '调整表达'):null,
          showReading?h('button',{type:'button',style:toggleStyle,'aria-haspopup':'dialog',onClick:()=>{try{reportReadingRuntime.open(sessionId,seq,{sessionId,seq,text:ownerText,cwd:props.cwd,openFile:props.openFile});setReadingError('');}catch(error){setReadingError(error.message);}}},'阅读报告'):null,
        ) : null,
        showHeader && !ready && reportFallbackReason(row) ? h('details', { 'data-persona-shell': 'fallback-reason',
          style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1.6, marginBottom: '6px' } },
          h('summary', { ref: fallbackSummaryRef, style: { cursor: 'pointer' } }, '为什么显示原文'),
          h('span', { style: { display: 'block', maxWidth: '42em', marginTop: '3px' } }, reportFallbackReason(row)),
          precisionOffer && precisionDismissed && !precisionRunning && !(row.retrying && row.precisionStage)
            ? h('button', {
              type: 'button', style: { ...toggleStyle, marginTop: '4px' },
              onClick: () => void runPrecision(),
            }, '启用高精度转述') : null) : null,
        showPrecisionBanner
          ? h(PrecisionOfferBanner, {
            sessionId, row, offer: precisionOffer,
            running: precisionRunning,
            error: precisionError || row.feedbackError || '',
            onRun: () => void runPrecision(),
            onCancel: () => void cancelPrecision(precisionRequestRef.current),
            onDismiss: dismissPrecision,
          }) : null,
        readingError?h('small',{role:'status',style:{display:'block',color:'var(--dsw-alias-label-secondary)'}},readingError):null,
        hasPrecisionReview && row.precision.verdict === 'mismatch'
          ? h('button', { type: 'button', style: { ...toggleStyle, marginBlock: '6px', whiteSpace: 'normal',
            color: 'var(--dsw-alias-label-warning,inherit)', fontWeight: 600 },
            onClick: () => setComparison({ key, original: textBlocks[0].text, persona: row.text, location: row.precision.locations?.[0] }) },
          '语义审查发现差异，点此核对') : null,
        report,
        hasPrecisionReview
          ? h(PrecisionReviewCard, {
            precision: row.precision,
            onCompare: location => setComparison({ key, original: textBlocks[0].text, persona: row.text, location }),
          }) : null,
        ready && row.final !== true && state?.settings?.processToolUsage === true
          && state?.settings?.includeToolSteps !== false && typeof row.processNote === 'string'
          && row.processNote !== '' && Array.from(row.processNote).length <= 40
          ? h('small', { 'data-persona-shell': 'process-note',
            title: t('shell.processNote') ?? '过程补充：依据本阶段工具统计与会话节奏生成，不计入正文措辞评分。',
            style: { display: 'block', marginTop: '4px', fontSize: '12px', lineHeight: '1.6',
              color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' } }, row.processNote)
          : null,
        rewriteWaiting ? h('small', { role: 'status', 'data-persona-shell': 'rewrite-pending',
          style: { display:'block', fontSize:'12px', lineHeight:1.6, color:'var(--dsw-alias-label-secondary)' } }, '正在转述，原文可继续阅读。') : null,
        ready && !comparisonOpen && !hasPrecisionReview && reviewNeeded(row, original, state?.settings)
          ? h(ReviewHint, { key: `${key}:${row.review.sourceHash}:${row.review.targetHash}`, original, review: row.review, t, renderOriginal })
          : null,
        showHeader && ready && comparisonOpen ? h(ComparisonDialog, { original: comparison.original,
          persona: comparison.persona, location: comparison.location, t, onClose: () => setComparison(undefined) }) : null,
        eligible && feedbackOpen?.key===key ? h(ReportFeedback, { key, sessionId,showResult:!allowed,
          row:row??{...feedbackOpen.row,canRetry:false,retryUnavailableReason:'source-unavailable'},onClose: () => setFeedbackOpen(false) }) : null,
        showHeader && row.feedbackError && !showPrecisionBanner ? h('small', { role: 'status', style: { display: 'block', color: 'var(--dsw-alias-label-secondary)' } }, row.feedbackError) : null,
      );
    }

    /** The three dots the placeholder shows while the rewrite is in flight. */
    function placeholderText(t) {
      const label = typeof t === 'function' ? t('shell.rewriting') : undefined;
      return typeof label === 'string' && label !== '' ? label : '…';
    }

    // --- settings page -------------------------------------------------------

    const fieldStyle = { display: 'flex', flexDirection: 'column', gap: '4px', margin: '0 0 14px' };
    /** A checkbox and its label on one line. */
    const toggleRowStyle = { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' };
    /** A degradation notice that must not read as ordinary helper text. */
    const warningStyle = {
      margin: '10px 0 0',
      padding: '8px 10px',
      borderRadius: '6px',
      border: '0.5px solid var(--dsw-alias-border-l3)',
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-secondary)',
      fontSize: '12px',
      lineHeight: '1.5',
    };
    const labelStyle = { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' };
    const memoryLineStyle = { color: 'var(--dsw-alias-label-primary)' };
    const presetNameStyle = { color: 'var(--dsw-alias-label-primary)' };
    const presetPreviewStyle = {
      margin: '8px 0 0',
      padding: '8px 10px',
      borderRadius: '6px',
      border: '0.5px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-2)',
      fontSize: '12px',
      lineHeight: '1.6',
    };
    const primaryButtonStyle = {
      padding: '5px 12px',
      borderRadius: '6px',
      border: 'none',
      background: 'var(--dsw-alias-brand-primary)',
      color: '#ffffff',
      cursor: 'pointer',
      fontSize: '12px',
      fontFamily: 'inherit',
    };
    const inputStyle = {
      padding: '6px 8px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontSize: '13px',
    };
    const hintStyle = { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', lineHeight: '1.65' };
    const sectionTitleStyle = { margin: '0 0 12px', fontSize: '15px', fontWeight: '600' };

    // These two global preferences have one draft and write order across both entrances.
    // A failed save stays here when the small room panel is closed or minimized.
    const chatThinkingListeners=new Set();
    const chatThinkingState={settings:null,drafts:{},versions:{},revision:0,ackRevision:0,routeRevision:0,pending:0,errors:{}};
    const chatThinkingSnapshots=new WeakMap();
    let chatThinkingWrites=Promise.resolve();
    const chatThinkingKeys=['chatThinking','chatReasoningEffort','chatProvider','chatModel','provider','model'];
    function notifyChatThinking(){for(const update of chatThinkingListeners)update();}
    const chatThinkingReadAt=()=>({revision:chatThinkingState.revision,ackRevision:chatThinkingState.ackRevision,pending:chatThinkingState.pending,routeRevision:chatThinkingState.routeRevision});
    function acceptChatThinking(settings,context){
      if(!settings||typeof settings!=='object')return;
      const {readAt,ack,routeAt,routeOnly=false}=context??chatThinkingSnapshots.get(settings)??{};
      const current=chatThinkingState.settings;
      const freshRead=readAt&&readAt.revision===chatThinkingState.revision&&readAt.ackRevision===chatThinkingState.ackRevision
        &&readAt.routeRevision===chatThinkingState.routeRevision&&readAt.pending===0&&chatThinkingState.pending===0;
      const acceptValues=!current||(!routeOnly&&(ack!==undefined?ack>=chatThinkingState.ackRevision:readAt?freshRead
        :chatThinkingState.revision===0));
      const acceptRoute=!current||(readAt?freshRead:routeAt!==undefined?routeAt===chatThinkingState.routeRevision:chatThinkingState.revision===0);
      const next={chatThinking:settings.chatThinking!==false,chatReasoningEffort:typeof settings.chatReasoningEffort==='string'?settings.chatReasoningEffort:'',
        chatProvider:settings.chatProvider??'',chatModel:settings.chatModel??'',provider:settings.provider??'',model:settings.model??''};
      if(!acceptValues){next.chatThinking=current.chatThinking;next.chatReasoningEffort=current.chatReasoningEffort;}
      else if(ack!==undefined)chatThinkingState.ackRevision=Math.max(chatThinkingState.ackRevision,ack);
      const routeKeys=['chatProvider','chatModel','provider','model'];
      if(!acceptRoute)for(const key of routeKeys)next[key]=current[key];
      if(!current||routeKeys.some(key=>current[key]!==next[key]))chatThinkingState.routeRevision++;
      if(context)chatThinkingSnapshots.set(settings,routeOnly?{routeOnly:true,routeAt:chatThinkingState.routeRevision}:context);
      if(chatThinkingState.settings&&chatThinkingKeys.every(key=>chatThinkingState.settings[key]===next[key]))return;
      chatThinkingState.settings=next;notifyChatThinking();
    }
    function saveChatThinking(patch,save){
      const versions={};
      for(const [key,value] of Object.entries(patch)){
        const version=++chatThinkingState.revision;
        chatThinkingState.drafts[key]=value;chatThinkingState.versions[key]=version;versions[key]=version;delete chatThinkingState.errors[key];
      }
      chatThinkingState.pending++;notifyChatThinking();
      const task=chatThinkingWrites.then(async()=>{
        const routeAt=chatThinkingState.routeRevision;
        let result;try{result=await save(patch);}catch{/* Keep the current draft on transport/save failure. */}
        if(result?.settings)acceptChatThinking(result.settings,{ack:Math.max(...Object.values(versions)),routeAt});
        for(const [key,version] of Object.entries(versions))if(chatThinkingState.versions[key]===version){
          if(result?.settings){delete chatThinkingState.drafts[key];delete chatThinkingState.versions[key];delete chatThinkingState.errors[key];}
          else chatThinkingState.errors[key]=true;
        }
        chatThinkingState.pending--;notifyChatThinking();return result;
      });
      chatThinkingWrites=task.catch(()=>{});return task;
    }
    const CHAT_THINKING_CSS=`
      .dsh-persona-chat-thinking{display:grid;gap:10px;color:var(--dsw-alias-label-primary,#203044);font-size:13px;line-height:1.55}
      .dsh-persona-chat-thinking p{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#607080);line-height:1.6}
      .dsh-persona-chat-thinking-toggle{display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600}
      .dsh-persona-chat-thinking-toggle input{margin:0;width:15px;height:15px;flex:none;accent-color:var(--dsw-alias-brand-primary,#3976c3)}
      .dsh-persona-chat-thinking-level{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center}
      .dsh-persona-chat-thinking-level select{min-width:0;width:100%;max-width:100%;font:inherit;font-size:13px;padding:7px 9px;border:1px solid var(--dsw-alias-border-l1,#d8dfe7);border-radius:7px;color:inherit;background:var(--dsw-alias-bg-layer-1,#fff)}
      .dsh-persona-chat-thinking-level select:disabled{opacity:.55}
      .dsh-persona-chat-thinking-status{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,#607080)}
      .dsh-persona-chat-thinking-status button{font:inherit;color:var(--dsw-alias-brand-primary,#3976c3);background:none;border:0;padding:2px 0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
      .dsh-persona-chat-settings-appearance{margin-top:16px;padding-top:15px;border-top:1px solid var(--dsw-alias-border-l1,#d8dfe7)}
      @media(max-width:380px){.dsh-persona-chat-thinking-level{grid-template-columns:1fr;gap:5px}}
    `;
    function ChatThinkingControls({visible=true,settings,save=postSettings,roomId,routeKey=''}){
      const [,render]=React.useState(0),[loadError,setLoadError]=React.useState(false),[reload,setReload]=React.useState(0);
      const [metadata,setMetadata]=React.useState({status:'loading',efforts:[],defaultEffort:null});
      const read=React.useRef(0),metadataRead=React.useRef(0);
      React.useEffect(()=>{const update=()=>render(value=>value+1);chatThinkingListeners.add(update);return()=>chatThinkingListeners.delete(update);},[]);
      React.useEffect(()=>{if(settings)acceptChatThinking(settings);},[settings]);
      React.useEffect(()=>{
        if(!visible||settings)return;
        const token=++read.current,abort=new AbortController(),readAt=chatThinkingReadAt();let alive=true;
        setLoadError(false);
        void(async()=>{try{const response=await fetch(ROUTE+'/settings',{signal:abort.signal});if(!response.ok)throw Error('settings-unavailable');
          const value=await response.json();if(alive&&!abort.signal.aborted&&token===read.current){if(!value?.settings)throw Error('settings-unavailable');acceptChatThinking(value.settings,{readAt});}
        }catch{if(alive&&!abort.signal.aborted&&token===read.current)setLoadError(true);}})();
        return()=>{alive=false;read.current++;abort.abort();};
      },[visible,settings!==undefined,reload]);
      const baseline=chatThinkingState.settings,thinking=chatThinkingState.drafts.chatThinking??baseline?.chatThinking??true,
        effort=chatThinkingState.drafts.chatReasoningEffort??baseline?.chatReasoningEffort??'';
      const routeSignature=JSON.stringify([baseline?.chatProvider,baseline?.chatModel,baseline?.provider,baseline?.model]);
      React.useEffect(()=>{
        if(!visible||!baseline)return;
        const token=++metadataRead.current,abort=new AbortController();let alive=true;
        setMetadata({status:'loading',efforts:[],defaultEffort:null});
        void(async()=>{try{const query=roomId?'?room='+encodeURIComponent(roomId):'',response=await fetch(ROUTE+'/chat-model-options'+query,{signal:abort.signal});
          if(!response.ok)throw Error('metadata-unavailable');const value=await response.json();
          if(!alive||abort.signal.aborted||token!==metadataRead.current)return;
          const efforts=Array.isArray(value.efforts)?value.efforts.filter((entry,index,all)=>typeof entry?.id==='string'&&entry.id.trim()&&entry.id.length<=128
            &&entry.id!=='off'&&all.findIndex(other=>other?.id===entry.id)===index).map(entry=>({id:entry.id,name:typeof entry.name==='string'&&entry.name?entry.name:entry.id})):[];
          setMetadata({status:['available','unavailable','unknown'].includes(value.status)?value.status:'unknown',efforts,
            offAvailable:Array.isArray(value.efforts)&&value.efforts.some(entry=>entry?.id==='off'),
            defaultEffort:typeof value.defaultEffort==='string'?value.defaultEffort:null,provider:typeof value.provider==='string'?value.provider:'',model:typeof value.model==='string'?value.model:'',
            error:['metadata-unavailable','no-route'].includes(value.error)?value.error:undefined});
        }catch{if(alive&&!abort.signal.aborted&&token===metadataRead.current)setMetadata({status:'unknown',efforts:[],defaultEffort:null,error:'metadata-unavailable'});}})();
        return()=>{alive=false;metadataRead.current++;abort.abort();};
      },[visible,roomId,routeKey,routeSignature,!!baseline,reload]);
      const unknownEffort=effort&&!metadata.efforts.some(entry=>entry.id===effort),failed=Object.keys(chatThinkingState.errors).length>0;
      const defaultName=metadata.efforts.find(entry=>entry.id===metadata.defaultEffort)?.name??metadata.defaultEffort;
      const hint=metadata.status==='loading'?'正在读取当前聊天室模型的思考选项…':metadata.error==='no-route'?'暂未找到可用的聊天室模型；已保存的设置仍保留。'
        :metadata.status==='unknown'?'暂未读取到模型能力；已保存的选择仍保留，调用时采用提供方兼容策略。'
        :metadata.status==='unavailable'?'当前模型没有公开可开启的思考档；设置仍保留，调用时按模型能力兼容。'
        :!thinking&&metadata.status==='available'&&!metadata.offAvailable?'当前模型没有关闭档位，将使用最低可用档；已保存强度仍保留。'
        :!thinking?'已关闭思考，上次选择的强度仍保留。'
        :effort&&unknownEffort?'当前模型未列出这个强度，调用时回到模型默认；已保存的选择仍保留。'
        :!effort&&metadata.defaultEffort==='off'?'该模型默认关闭思考；开启时会采用最低可用思考档。'
        :!effort&&metadata.defaultEffort===null?'模型未公布默认思考档，由提供方决定；不保证已开启思考。'
        :!effort&&defaultName?'默认使用模型的「'+defaultName+'」档。':'按当前模型支持的档位调用。';
      return h('div',{className:'dsh-persona-chat-thinking','data-persona-shell':'chat-thinking'},h('style',null,CHAT_THINKING_CSS),
        h('label',{className:'dsh-persona-chat-thinking-toggle'},h('input',{type:'checkbox','aria-label':'开启聊天室思考',checked:thinking,disabled:!baseline,
          onChange:event=>void saveChatThinking({chatThinking:event.target.checked},save)}),h('span',null,'开启聊天室思考')),
        h('label',{className:'dsh-persona-chat-thinking-level'},h('span',null,'思考强度'),h('select',{'aria-label':'聊天室思考强度',value:effort,disabled:!baseline||!thinking,
          onChange:event=>void saveChatThinking({chatReasoningEffort:event.target.value},save)},h('option',{value:''},'模型默认'),
          unknownEffort?h('option',{value:effort},effort+'（已保存，当前模型未列出）'):null,
          ...metadata.efforts.map(entry=>h('option',{key:entry.id,value:entry.id},entry.name)))),
        metadata.model?h('p',null,'当前模型：'+metadata.model+(metadata.provider?' · '+metadata.provider:'')):null,
        h('p',{role:'status','aria-live':'polite'},hint),
        h('p',null,'默认开启，强度跟随模型默认。思考可能稍慢、用量稍高；这里只影响之后的聊天与快捷回复。'),
        h('div',{className:'dsh-persona-chat-thinking-status',role:'status','aria-live':'polite'},
          chatThinkingState.pending?h('span',null,'正在保存…'):failed?h('span',null,'设置未保存，当前选择已保留。'):null,
          failed?h('button',{type:'button',disabled:chatThinkingState.pending>0,onClick:()=>void saveChatThinking({...chatThinkingState.drafts},save)},'重试保存思考设置'):null,
          loadError?h('span',null,'暂时无法读取已保存的设置。'):null,
          (loadError||metadata.status==='unknown'||metadata.error==='no-route')?h('button',{type:'button',onClick:()=>setReload(value=>value+1)},'重新读取思考选项'):null));
    }

    async function postSettings(patch) {
      const routeAt=chatThinkingState.routeRevision;
      try {
        const response = await fetch(`${ROUTE}/settings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!response.ok) {
          const failure = await response.json();
          return failure?.error === 'settings-save-failed' ? failure : undefined;
        }
        const value = await response.json();
        if(value?.settings)acceptChatThinking(value.settings,{routeOnly:true,routeAt});
        if (typeof value?.settings?.progressNotices === 'boolean') setProgressEnabled(value.settings.progressNotices);
        return value;
      } catch {
        return undefined;
      }
    }

    /**
     * Send one preset operation.
     *
     * Generation is a model call, so it can take many seconds or fail outright;
     * a failure is returned as data rather than thrown, so the page can say why
     * instead of appearing to hang.
     */
    async function postPreset(body) {
      try {
        const response = await fetch(`${ROUTE}/presets`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          const detail = await response.json().catch(() => ({}));
          return { ok: false, reason: detail?.error ?? `http-${response.status}` };
        }
        return await response.json();
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : 'network' };
      }
    }

    /**
     * Settings page: the persona pack, the rewrite route, and the on/off switch.
     * Written through the plugin's own host route so no codegen is involved.
     */
    const SETTINGS_CSS = [
      '[data-persona-shell="settings"],[data-persona-shell="memory-panel"]{--dsh-persona-accent:var(--dsw-alias-brand-primary,#3976c3);--dsh-persona-border:var(--dsw-alias-border-l1,#d8dfe7);--dsh-persona-bg:var(--dsw-alias-bg-layer-1,#fff);--dsh-persona-soft:var(--dsw-alias-bg-layer-2,#f5f7fa);--dsh-persona-text:var(--dsw-alias-label-primary,#203044);--dsh-persona-muted:var(--dsw-alias-label-secondary,#607080);color:var(--dsh-persona-text)}',
      '.dsh-persona-settings{max-width:880px;width:100%;min-width:0;font:inherit;line-height:1.6;padding:2px 0 12px}',
      '.dsh-persona-settings *,.dsh-persona-memory *{box-sizing:border-box}',
      '.dsh-persona-settings-hero{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:22px;padding:22px 24px;border:1px solid var(--dsh-persona-border);border-radius:14px;background:var(--dsh-persona-soft);background:linear-gradient(115deg,color-mix(in srgb,var(--dsh-persona-accent) 8%,var(--dsh-persona-bg)),var(--dsh-persona-bg))}',
      '.dsh-persona-eyebrow{font-size:10px;letter-spacing:.16em;color:var(--dsh-persona-accent);font-weight:650;margin-bottom:5px}',
      '.dsh-persona-settings-hero h2{font:inherit;font-size:21px;line-height:1.4;font-weight:650;letter-spacing:-.02em;margin:0 0 7px}',
      '.dsh-persona-settings-hero p{font-size:12px;line-height:1.7;margin:0;color:var(--dsh-persona-muted)}',
      '.dsh-persona-save-state{font-size:11px;white-space:nowrap;color:var(--dsh-persona-muted);padding:4px 9px;border:1px solid var(--dsh-persona-border);border-radius:20px;background:var(--dsh-persona-bg)}',
      '.dsh-persona-section{border:1px solid var(--dsh-persona-border);border-radius:12px;margin:0 0 14px;padding:20px;background:var(--dsh-persona-bg);min-width:0}',
      '.dsh-persona-section-heading{display:flex;align-items:flex-start;gap:11px;margin-bottom:16px}',
      '.dsh-persona-step{font-size:11px;font-variant-numeric:tabular-nums;line-height:25px;color:var(--dsh-persona-accent);border-bottom:2px solid var(--dsh-persona-accent);min-width:21px}',
      '.dsh-persona-section-heading h3{font:inherit;font-weight:650;font-size:15px;margin:0 0 3px;line-height:1.5}',
      '.dsh-persona-section-heading p,.dsh-persona-section-note{font-size:12px;color:var(--dsh-persona-muted);margin:0;line-height:1.7}',
      '.dsh-persona-section-note{margin:0 0 14px}',
      '.dsh-persona-preset-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:1px}',
      '.dsh-persona-preset-grid[data-many="true"]{max-height:320px;overflow:auto}',
      '.dsh-persona-preset{position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:13px 14px;border:1px solid var(--dsh-persona-border);border-radius:9px;min-width:0;background:var(--dsh-persona-bg)}',
      '.dsh-persona-preset-name{min-width:0;flex:1 1 130px;overflow-wrap:anywhere;font-size:13px}',
      '.dsh-persona-preset-description{display:block;font-size:11px;line-height:1.5;color:var(--dsh-persona-muted);font-weight:400;white-space:normal;margin-top:3px}',
      '.dsh-persona-preset-tag{font-size:10px;color:var(--dsh-persona-muted);align-self:flex-start;border:1px solid var(--dsh-persona-border);border-radius:4px;padding:0 5px}',
      '.dsh-persona-preset-actions{display:flex;align-items:center;gap:10px;justify-content:flex-end;flex:1 0 100%}',
      '.dsh-persona-preset-actions button{font-size:12px;line-height:1.6}',
      '.dsh-persona-preset-avatar{flex:none;display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--dsh-persona-border);border-radius:12px;background:var(--dsh-persona-soft)}',
      '.dsh-persona-avatar-editor{margin-top:14px;padding:16px;border:1px solid var(--dsh-persona-border);border-radius:10px;background:var(--dsh-persona-soft)}.dsh-persona-avatar-workbench{display:grid;grid-template-columns:128px minmax(0,1fr);gap:18px;align-items:start;margin:14px 0}.dsh-persona-avatar-workbench canvas,.dsh-persona-avatar-preview{display:grid;place-items:center;width:128px;height:128px;border:1px solid var(--dsh-persona-border);border-radius:14px;background:var(--dsh-persona-bg);font-size:26px;color:var(--dsh-persona-accent)}.dsh-persona-avatar-workbench input[type=file]{max-width:100%;font-size:12px}.dsh-persona-avatar-crop{display:grid;gap:8px}.dsh-persona-avatar-crop label{display:flex;gap:12px;align-items:center;font-size:12px}.dsh-persona-avatar-crop input{min-width:0;flex:1;accent-color:var(--dsh-persona-accent)}@media(max-width:520px){.dsh-persona-avatar-workbench{grid-template-columns:minmax(0,1fr)}.dsh-persona-avatar-workbench canvas,.dsh-persona-avatar-preview{justify-self:center}}',
      '.dsh-persona-selected-label{font-size:11px;color:var(--dsh-persona-accent)}',
      '.dsh-persona-persona-tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}',
      '.dsh-persona-persona-tools:has(>.dsh-persona-fold[open]){grid-template-columns:minmax(0,1fr)}',
      '.dsh-persona-fold{border:1px solid var(--dsh-persona-border);border-radius:10px;min-width:0;margin-bottom:14px;background:var(--dsh-persona-bg)}',
      '.dsh-persona-persona-tools>.dsh-persona-fold{margin-bottom:0}',
      '.dsh-persona-fold>summary{position:relative;display:flex;align-items:center;gap:12px;list-style:none;cursor:pointer;padding:15px 39px 15px 17px;min-height:66px;user-select:none}',
      '.dsh-persona-fold>summary::-webkit-details-marker{display:none}',
      '.dsh-persona-fold>summary::after{content:"›";position:absolute;right:17px;top:50%;transform:translateY(-50%);font-size:19px;line-height:1;color:var(--dsh-persona-muted);font-weight:400}',
      '.dsh-persona-fold[open]>summary::after{transform:translateY(-50%) rotate(90deg)}',
      '.dsh-persona-fold[open]>summary{border-bottom:1px solid var(--dsh-persona-border)}',
      '.dsh-persona-fold-title{display:block;font-size:13px;font-weight:600;line-height:1.6}',
      '.dsh-persona-fold-note{display:block;font-size:11px;line-height:1.6;color:var(--dsh-persona-muted);margin-top:2px}',
      '.dsh-persona-fold-badge{margin-left:auto;white-space:nowrap;font-size:10px;color:var(--dsh-persona-muted);border:1px solid var(--dsh-persona-border);border-radius:20px;padding:1px 7px}',
      '.dsh-persona-fold-body{padding:17px;min-width:0}',
      '.dsh-persona-inline-fold{border:0;margin:0}.dsh-persona-inline-fold>summary{min-height:30px;padding:2px 25px 2px 0}.dsh-persona-inline-fold .dsh-persona-fold-note{display:none}.dsh-persona-inline-fold .dsh-persona-fold-title{font-size:12px;font-weight:400;color:var(--dsh-persona-muted)}.dsh-persona-inline-fold>.dsh-persona-fold-body{padding:12px 0 0}.dsh-persona-inline-fold>summary::after{right:3px;font-size:15px}',
      '.dsh-persona-editor-grid,.dsh-persona-advanced-grid,.dsh-persona-common-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px 20px;min-width:0}',
      '.dsh-persona-editor-field:first-child,.dsh-persona-editor-field:last-child,.dsh-persona-wide{grid-column:1/-1}',
      '.dsh-persona-settings textarea,.dsh-persona-settings select,.dsh-persona-settings input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=number]){max-width:100%;min-width:0;width:100%}',
      '.dsh-persona-settings textarea{line-height:1.7;resize:vertical}',
      '.dsh-persona-settings input[type=checkbox],.dsh-persona-settings input[type=radio],.dsh-persona-memory input[type=checkbox]{accent-color:var(--dsh-persona-accent);flex-shrink:0;width:15px;height:15px;margin:1px 0}',
      '.dsh-persona-settings .dsh-persona-setting-field{margin-bottom:0!important;gap:7px!important;min-width:0}',
      '.dsh-persona-settings .dsh-persona-setting-field>label>span{font-size:13px!important;font-weight:550;color:var(--dsh-persona-text)!important}',
      '.dsh-persona-process-options{padding-bottom:17px;margin-bottom:17px;border-bottom:1px solid var(--dsh-persona-border)}',
      '.dsh-persona-common-grid{margin-bottom:17px}',
      '.dsh-persona-settings .dsh-persona-subheading{font:inherit;font-size:13px;font-weight:600;margin:0 0 12px}',
      '.dsh-persona-help-copy{font-size:12px;line-height:1.8;color:var(--dsh-persona-muted)}',
      '.dsh-persona-help-copy p{margin:0 0 10px}.dsh-persona-help-copy p:last-child{margin-bottom:0}',
      '.dsh-persona-footer-note{font-size:11px;line-height:1.7;color:var(--dsh-persona-muted);margin:16px 2px 0}',
      '.dsh-persona-settings :is(button,input,select,textarea,summary):focus-visible,.dsh-persona-memory :is(button,input,select,textarea,summary):focus-visible{outline:2px solid var(--dsh-persona-accent);outline-offset:3px}',
      '.dsh-persona-memory{font:inherit;min-width:0}',
      '.dsh-persona-memory .dsh-persona-fold{margin-top:13px;margin-bottom:0}',
      '.dsh-persona-memory .dsh-persona-fold>summary{min-height:52px;padding:11px 36px 11px 13px}',
      '.dsh-persona-memory .dsh-persona-fold-body{padding:13px}',
      '.dsh-persona-memory-list{position:relative;max-height:min(64vh,680px);overflow:auto;min-width:0;padding-right:4px;scroll-padding:10px}',
      '.dsh-persona-memory-entry{padding:14px 0;border-top:1px solid var(--dsh-persona-border)}',
      '.dsh-persona-memory-entry:first-child{border-top:0}',
      '.dsh-persona-memory-content{font-size:13px;line-height:1.8;margin:5px 0;overflow-wrap:anywhere;white-space:pre-wrap}',
      '.dsh-persona-memory-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:16px 0 8px}',
      '.dsh-persona-memory-toolbar>select{min-width:0;max-width:100%}',
      '.dsh-persona-settings .dsh-persona-memory-toolbar>select{width:auto;max-width:230px;flex:1}',
      '.dsh-persona-settings .dsh-persona-memory .dsh-persona-fold-body select{width:auto;min-width:0;flex:1}',
      '.dsh-persona-memory-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:9px}',
      '.dsh-persona-memory-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}.dsh-persona-memory-tabs button{font:inherit;font-size:12px;cursor:pointer;border:1px solid transparent;border-radius:6px;padding:6px 11px;color:var(--dsh-persona-muted);background:transparent}.dsh-persona-memory-tabs button[aria-pressed=true]{color:var(--dsh-persona-text);border-color:var(--dsh-persona-border);background:var(--dsh-persona-soft);font-weight:600}',
      '.dsh-persona-memory button:disabled{opacity:.5;cursor:default}.dsh-persona-memory-review:focus{outline:2px solid var(--dsh-persona-accent);outline-offset:-2px}',
      '.dsh-persona-memory-review,.dsh-persona-memory-editor{border:1px solid var(--dsh-persona-border);border-radius:9px;padding:14px;margin:10px 0;background:var(--dsh-persona-soft);overflow-wrap:anywhere}',
      '.dsh-persona-memory-review-heading{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;font-size:13px}.dsh-persona-memory-evidence blockquote{margin:5px 0 10px;padding:8px 12px;border-left:2px solid var(--dsh-persona-accent);white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.8;background:var(--dsh-persona-bg)}',
      '.dsh-persona-usage-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0}.dsh-persona-usage-stat{padding:10px;border:1px solid var(--dsh-persona-border);border-radius:8px;background:var(--dsh-persona-soft);font-size:11px;color:var(--dsh-persona-muted)}.dsh-persona-usage-stat strong{display:block;font-size:20px;line-height:1.4;font-weight:600;color:var(--dsh-persona-text);font-variant-numeric:tabular-nums}',
      '.dsh-persona-usage-list{max-height:420px;overflow:auto;padding:1px}.dsh-persona-usage-record{border:1px solid var(--dsh-persona-border);border-radius:8px;margin:0 0 8px;overflow-wrap:anywhere}.dsh-persona-usage-record>summary{padding:11px;cursor:pointer;font-size:12px;line-height:1.7}.dsh-persona-usage-record>summary>span{margin-right:8px;display:inline-block;max-width:100%}.dsh-persona-usage-record-body{padding:0 12px 12px;font-size:12px}.dsh-persona-usage-record-body ul{list-style:none;padding:0;margin:7px 0 12px}.dsh-persona-usage-record-body li{padding:6px 0;border-bottom:1px solid var(--dsh-persona-border)}.dsh-persona-usage-reason{display:block;color:var(--dsh-persona-muted);font-size:11px;margin-top:2px}',
      '.dsh-persona-usage-bar{height:6px;display:flex;overflow:hidden;border-radius:8px;background:var(--dsh-persona-border);margin:10px 0}.dsh-persona-usage-bar>span{height:100%;background:var(--dsh-persona-accent)}.dsh-persona-usage-bar[data-sent=false]>span{background:var(--dsh-persona-muted)}',
      '.dsh-persona-memory-editor textarea,.dsh-persona-memory textarea{width:100%;min-height:72px;margin:6px 0;resize:vertical}.dsh-persona-memory-delete{margin-top:10px;font-size:11px}.dsh-persona-memory-review p{margin:8px 0}',
      '.dsh-persona-memory-footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:12px}',
      '@media(max-width:600px){.dsh-persona-settings-hero{padding:18px;gap:12px;margin-bottom:15px}.dsh-persona-settings-hero h2{font-size:19px}.dsh-persona-section{padding:16px}.dsh-persona-editor-grid,.dsh-persona-advanced-grid,.dsh-persona-common-grid,.dsh-persona-persona-tools{grid-template-columns:minmax(0,1fr)}.dsh-persona-preset-grid[data-many="true"]{max-height:430px}.dsh-persona-common-grid{gap:20px}.dsh-persona-fold>summary{padding-left:15px}.dsh-persona-fold-body{padding:15px}.dsh-persona-inline-fold>summary{padding-left:0}.dsh-persona-inline-fold>.dsh-persona-fold-body{padding-left:0;padding-right:0}}',
      '@media(max-width:400px){.dsh-persona-preset-grid{grid-template-columns:minmax(0,1fr)}.dsh-persona-fold-note{font-size:11px}.dsh-persona-fold-badge{font-size:10px;padding:0 5px}}',
    ].join('\n');

    const SETTINGS_REDESIGN_CSS = `
      .dsh-persona-settings[data-persona-shell=settings]{max-width:800px;font:14px/1.65 system-ui,"Microsoft YaHei",sans-serif;padding:4px 0 20px;--dsh-persona-accent:var(--dsw-alias-brand-primary,#4d63d8);--dsh-persona-wash:color-mix(in srgb,var(--dsh-persona-accent) 6%,var(--dsh-persona-bg))}
      .dsh-persona-settings [hidden]{display:none!important}
      .dsh-persona-settings .dsh-persona-settings-hero{padding:0 0 18px;margin:0;border:0;border-radius:0;background:none;gap:12px;align-items:center}
      .dsh-persona-settings .dsh-persona-settings-hero h2{font-size:20px;font-weight:650;letter-spacing:-.02em;margin:0 0 5px}
      .dsh-persona-settings .dsh-persona-settings-hero p{font-size:13px;color:var(--dsh-persona-muted);margin:0}
      .dsh-persona-settings .dsh-persona-save-state{border:0;padding:0;background:none;font-size:11px;display:inline-flex;align-items:center;gap:6px;white-space:normal}
      .dsh-persona-settings .dsh-persona-save-state::before{content:'';width:6px;height:6px;border-radius:50%;background:#539574;flex:none}
      .dsh-persona-settings .dsh-persona-save-state[data-state=pending]::before{background:#7884bc}
      .dsh-persona-settings .dsh-persona-save-state[data-state=error]::before{background:#c66d55}
      .dsh-persona-settings .dsh-persona-settings-tabs{display:flex;gap:8px;padding:0 0 1px;margin:0 0 24px;border-bottom:1px solid var(--dsh-persona-border);overflow:auto;scrollbar-width:thin}
      .dsh-persona-settings button{font-family:inherit!important;font-size:12px!important;line-height:1.5!important;min-height:28px;padding:4px 10px!important;border-radius:7px!important;border:1px solid var(--dsh-persona-border)!important;transition:background .12s,border-color .12s}
      .dsh-persona-settings button:hover:not(:disabled){filter:brightness(.96)}
      .dsh-persona-settings .dsh-persona-settings-tabs button{position:relative;flex:1;min-width:48px;min-height:38px;padding:8px 10px!important;border:0!important;border-radius:0!important;background:none;color:var(--dsh-persona-muted);font-size:13px!important;font-weight:500;white-space:nowrap}
      .dsh-persona-settings .dsh-persona-settings-tabs button[aria-selected=true]{color:var(--dsh-persona-accent);font-weight:650}
      .dsh-persona-settings .dsh-persona-settings-tabs button::after{content:'';position:absolute;bottom:0;left:16px;right:16px;height:2px;border-radius:2px;background:var(--dsh-persona-accent);opacity:0;transform:scaleX(.6)}
      .dsh-persona-settings .dsh-persona-settings-tabs button[aria-selected=true]::after{opacity:1;transform:scaleX(1)}
      .dsh-persona-settings .dsh-persona-section{padding:0;margin:0;border:0;border-radius:0;background:none}
      .dsh-persona-settings .dsh-persona-section-heading{margin-bottom:18px;gap:0}
      .dsh-persona-settings .dsh-persona-step{display:none}
      .dsh-persona-settings .dsh-persona-section-heading h3{font-size:15px;font-weight:650;margin:0 0 4px}
      .dsh-persona-settings .dsh-persona-section-heading p{font-size:12px;line-height:1.6}
      .dsh-persona-settings .dsh-persona-preset-grid{grid-auto-rows:1fr;gap:10px;padding:1px;max-height:none}
      .dsh-persona-settings .dsh-persona-preset-grid[data-many=true]{max-height:400px}
      .dsh-persona-settings .dsh-persona-preset{align-items:center;padding:14px;gap:10px;border-radius:10px;border-color:var(--dsh-persona-border);background:var(--dsh-persona-bg)}
      .dsh-persona-settings .dsh-persona-preset-avatar{width:46px;height:46px;border-radius:11px;border-color:color-mix(in srgb,var(--dsh-persona-border) 60%,transparent)}
      .dsh-persona-settings .dsh-persona-preset-name{flex:1 1 100px;font-size:14px;line-height:1.45}
      .dsh-persona-settings .dsh-persona-preset-description{font-size:12px;line-height:1.55;margin-top:5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .dsh-persona-settings .dsh-persona-preset-tag{font-size:10px;padding:1px 5px;border:0;background:var(--dsh-persona-soft);border-radius:4px;align-self:flex-start}
      .dsh-persona-settings .dsh-persona-preset-actions{gap:7px;margin-top:2px;min-height:28px}
      .dsh-persona-settings .dsh-persona-selected-label{font-size:11px;color:var(--dsh-persona-accent);display:flex;align-items:center;gap:5px}
      .dsh-persona-settings .dsh-persona-selected-label::before{content:'✓';font-weight:650}
      .dsh-persona-settings .dsh-persona-persona-tools{margin-top:18px;gap:10px}
      .dsh-persona-settings .dsh-persona-fold{border-radius:9px;background:none;border-color:var(--dsh-persona-border)}
      .dsh-persona-settings .dsh-persona-fold>summary{padding:12px 34px 12px 13px;min-height:58px;gap:10px}
      .dsh-persona-settings .dsh-persona-fold>summary::after{right:13px;font-size:16px}
      .dsh-persona-settings .dsh-persona-fold-title{font-size:12px;font-weight:600}
      .dsh-persona-settings .dsh-persona-fold-note{font-size:11px}
      .dsh-persona-settings .dsh-persona-fold-body{padding:15px}
      .dsh-persona-settings .dsh-persona-inline-fold>summary{min-height:30px;padding:3px 24px 3px 0}
      .dsh-persona-settings .dsh-persona-inline-fold>.dsh-persona-fold-body{padding:10px 0}
      .dsh-persona-settings .dsh-persona-process-options{padding:18px 0;margin:0;border-bottom:1px solid var(--dsh-persona-border)}
      .dsh-persona-settings .dsh-persona-common-grid{padding:18px 0;margin:0;gap:20px;border-bottom:1px solid var(--dsh-persona-border)}
      .dsh-persona-settings .dsh-persona-common-grid>div{min-width:0}
      .dsh-persona-settings .dsh-persona-advanced-grid{gap:22px}
      .dsh-persona-settings input,.dsh-persona-settings select,.dsh-persona-settings textarea{font-size:13px!important}
      .dsh-persona-settings textarea,.dsh-persona-settings select,.dsh-persona-settings input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]){border-radius:7px!important;min-height:34px}
      .dsh-persona-settings .dsh-persona-footer-note{padding-top:14px;margin-top:22px;border-top:1px solid var(--dsh-persona-border);font-size:11px}
      .dsh-persona-settings .dsh-persona-avatar-editor{background:var(--dsh-persona-soft)}
      .dsh-persona-settings .dsh-persona-memory-toolbar{margin-top:18px}
      @keyframes dsh-settings-reveal{from{opacity:.55;transform:translateY(4px)}to{opacity:1;transform:none}}
      @media(prefers-reduced-motion:no-preference){
        .dsh-persona-settings>[role=tabpanel]:not([hidden]),.dsh-persona-settings :is(.dsh-persona-avatar-editor,.dsh-persona-memory-list,.dsh-persona-memory-editor,.dsh-persona-room-discussion-editor){animation:dsh-settings-reveal 180ms ease-out}
        .dsh-persona-settings .dsh-persona-settings-tabs button::after{transition:opacity 130ms ease-out,transform 180ms ease-out}
        .dsh-persona-settings button{transition:background-color 120ms,border-color 120ms,color 120ms,filter 120ms,transform 100ms ease-out}
        .dsh-persona-settings button:not([role=tab]):enabled:active{transform:translateY(1px)}
        .dsh-persona-settings details[open]>:not(summary){animation:dsh-settings-reveal 160ms ease-out}
        .dsh-persona-settings .dsh-persona-fold>summary::after{transition:transform 150ms ease-out}
      }
      @media(max-width:520px){.dsh-persona-settings .dsh-persona-settings-hero{align-items:flex-start}.dsh-persona-settings .dsh-persona-save-state{padding-top:6px}.dsh-persona-settings .dsh-persona-preset-grid{grid-template-columns:minmax(0,1fr)}.dsh-persona-settings .dsh-persona-preset{padding:12px}.dsh-persona-settings .dsh-persona-persona-tools,.dsh-persona-settings .dsh-persona-common-grid,.dsh-persona-settings .dsh-persona-advanced-grid{grid-template-columns:minmax(0,1fr)}}
      @media(prefers-reduced-motion:reduce){.dsh-persona-settings button{transition:none}}
      @media(max-width:520px){.dsh-persona-settings .dsh-persona-settings-tabs{gap:4px}.dsh-persona-settings .dsh-persona-settings-tabs button{padding:8px 6px!important}}
    `;
    function settingsHeading(number, title, note) {
      return h('div', { className: 'dsh-persona-section-heading' }, h('span', { className: 'dsh-persona-step', 'aria-hidden': true }, number),
        h('div', null, h('h3', null, title), h('p', null, note)));
    }

    const USAGE_SECTIONS = [
      { label: '工作转述', keys: ['rewrite', 'precision-rewrite', 'precision-review', 'progress', 'completion-notification'], tone: 'rewrite' },
      { label: '报告阅读', keys: ['report-visualization'], tone: 'visualization' },
      { label: '聊天室', keys: ['chat', 'chat-context-selection', 'chat-participation', 'chat-support-research', 'chat-support-reason', 'chat-support-summarize', 'reply-suggestions', 'chat-draft'], tone: 'chat' },
      { label: '其他功能', keys: ['preset', 'persona-preview', 'memory'], tone: 'other' },
    ];
    const USAGE_NAMES = { rewrite: '汇报改写', 'precision-rewrite': '高精度转述', 'precision-review': '语义审查', progress: '静默播报', 'completion-notification':'任务完成通知', 'report-visualization':'报告阅读', chat: '角色发言',
      'chat-support-research':'调查资料', 'chat-support-reason':'深入推演', 'chat-support-summarize':'整理工作参考', 'chat-context-selection':'轮次规划', 'chat-participation': '调度判断', 'reply-suggestions': '快捷回复', 'chat-draft':'指令整理', preset: '预设生成','persona-preview':'人格试说', memory: '记忆提取' };
    const usageNumber = (n) => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString('zh-CN') : '—';
    const usageTokens = (m) => m.calls > 0 && !m.usageCalls ? '未上报' : usageNumber(m.totalTokens);
    const usageDay = (iso) => String(iso ?? '').slice(5).replace('-', '/');
    const MODEL_USAGE_CSS = `
      .dsh-model-usage{--usage-ink:var(--dsh-persona-text);--usage-quiet:var(--dsh-persona-muted);--usage-rule:var(--dsh-persona-border);--usage-first:var(--dsw-alias-brand-primary,#4e6ebb);--usage-second:#398879;--usage-third:#b78544;container-type:inline-size;color:var(--usage-ink);font-variant-numeric:tabular-nums}
      .dsh-model-usage h3,.dsh-model-usage h4,.dsh-model-usage p,.dsh-model-usage figure{margin:0}
      .dsh-model-usage small,.dsh-model-usage p,.dsh-model-usage figcaption{font-size:12px;color:var(--usage-quiet);line-height:1.6}
      .dsh-model-usage .mu-head,.dsh-model-usage .mu-actions,.dsh-model-usage .mu-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .dsh-model-usage .mu-head{justify-content:space-between;gap:9px 20px;margin-bottom:14px}
      .dsh-model-usage h3{font-size:16px;font-weight:650}.dsh-model-usage h4{font-size:14px;font-weight:650}
      .dsh-model-usage .mu-range{display:inline-flex;border-radius:9px;background:var(--dsh-persona-soft);padding:3px;gap:1px}
      .dsh-model-usage .mu-range button{min-height:27px;padding:3px 9px!important;border:0!important;line-height:1.5;background:transparent;color:var(--usage-quiet)}
      .dsh-model-usage .mu-range button[aria-pressed=true]{background:var(--dsh-persona-bg);color:var(--usage-ink);box-shadow:0 1px 3px #0002;font-weight:650}
      .dsh-model-usage .mu-refresh{background:transparent;color:var(--usage-quiet)}
      .dsh-model-usage .mu-hero{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:14px 26px;padding:18px;border:1px solid var(--usage-rule);border-radius:14px;background:linear-gradient(115deg,var(--dsh-persona-wash),var(--dsh-persona-bg) 85%)}
      .dsh-model-usage .mu-metric{display:block;font-size:clamp(24px,5cqi,38px);font-weight:650;line-height:1.2;letter-spacing:-.035em;overflow-wrap:anywhere;margin:4px 0}
      .dsh-model-usage .mu-metric[data-unknown=true]{font-size:23px}
      .dsh-model-usage .mu-chart{display:flex;flex-direction:column;min-width:0;align-self:center}
      .dsh-model-usage .mu-bars{display:flex;align-items:end;gap:clamp(2px,.6cqi,5px);height:46px;margin:5px 0 0;border-bottom:1px solid var(--usage-rule)}
      .dsh-model-usage .mu-bars i{flex:1;border-radius:3px 3px 0 0;background:color-mix(in srgb,var(--usage-first) 65%,var(--dsh-persona-bg))}.dsh-model-usage .mu-bars i:only-child{max-width:36px}
      .dsh-model-usage .mu-bars i:last-child{background:var(--usage-first)}.dsh-model-usage .mu-dates{display:flex;justify-content:space-between;font-size:10px;color:var(--usage-quiet)}
      .dsh-model-usage .mu-card{padding-top:20px}.dsh-model-usage .mu-legend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .dsh-model-usage .mu-card .mu-head{margin:0}.dsh-model-usage .mu-head select{width:auto;font:inherit;color:var(--usage-ink);background:var(--dsh-persona-bg);border:1px solid var(--usage-rule);padding:3px 7px}
      .dsh-model-usage .mu-share{display:flex;height:9px;gap:2px;background:var(--dsh-persona-soft);border-radius:6px;overflow:hidden;margin:11px 0}
      .dsh-model-usage [data-tone=rewrite]{--tone:var(--usage-first)}.dsh-model-usage [data-tone=visualization]{--tone:#8a6cbd}.dsh-model-usage [data-tone=chat]{--tone:var(--usage-second)}.dsh-model-usage [data-tone=other]{--tone:var(--usage-third)}
      .dsh-model-usage .mu-share i{background:var(--tone)}.dsh-model-usage .mu-label{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600}
      .dsh-model-usage .mu-label::before{content:'';width:8px;height:8px;border-radius:2px;background:var(--tone);flex:none}
      .dsh-model-usage .mu-legend small{display:block}.dsh-model-usage .mu-panel{border:1px solid var(--usage-rule);border-radius:10px;margin-top:8px}
      .dsh-model-usage .mu-model+ .mu-model{border-top:1px solid var(--usage-rule)}
      .dsh-model-usage .mu-model>summary{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:10px;cursor:pointer;padding:10px 12px;list-style:none}
      .dsh-model-usage .mu-model>summary::-webkit-details-marker{display:none}
      .dsh-model-usage .mu-model>summary::after{content:'›';display:block;transform:rotate(90deg);color:var(--usage-quiet)}
      .dsh-model-usage .mu-model[open]>summary::after{transform:rotate(-90deg)}
      .dsh-model-usage .mu-model strong{font-size:13px;overflow-wrap:anywhere}.dsh-model-usage .mu-model small{display:block}.dsh-model-usage .mu-model-amount{text-align:right;font-size:13px}
      .dsh-model-usage .mu-breakdown{border-top:1px dashed var(--usage-rule);margin:0 12px;padding:6px 0 9px}.dsh-model-usage .mu-breakdown .mu-line{justify-content:space-between;font-size:12px;padding:2px 0}
      .dsh-model-usage .mu-foot{margin-top:16px}.dsh-model-usage .mu-foot>summary{font-size:12px;color:var(--usage-quiet);cursor:pointer}
      .dsh-model-usage .mu-foot p{margin-top:6px}.dsh-model-usage .mu-notice{border:1px dashed var(--usage-rule);border-radius:12px;padding:20px;color:var(--usage-quiet)}
      .dsh-model-usage .mu-notice strong{display:block;font-size:14px;color:var(--usage-ink);margin-bottom:4px}
      .dsh-model-usage .mu-timing{overflow-x:auto;margin-bottom:16px}.dsh-model-usage .mu-timing table{width:100%;border-collapse:collapse;margin:8px 0;font-size:12px}
      .dsh-model-usage .mu-timing :is(th,td){padding:6px 8px;border-bottom:1px solid var(--usage-rule);text-align:end;white-space:nowrap}.dsh-model-usage .mu-timing :is(th,td):first-child{text-align:start}
      @container(max-width:470px){.dsh-model-usage .mu-hero{grid-template-columns:minmax(0,1fr);gap:12px;padding:14px}.dsh-model-usage .mu-bars{height:35px}.dsh-model-usage .mu-legend{gap:6px}.dsh-model-usage .mu-legend small{font-size:11px}.dsh-model-usage .mu-metric{font-size:29px}}
      @media(max-width:520px){.dsh-persona-settings .dsh-persona-settings-tabs{gap:2px}.dsh-persona-settings .dsh-persona-settings-tabs button{min-width:37px;padding:8px 3px!important}}
    `;

    function ModelUsagePanel({ visible }) {
      const [days, setDays] = React.useState(7);
      const [revision, refresh] = React.useState(0);
      const [snapshot, setSnapshot] = React.useState(null);
      const [source, setSource] = React.useState('all');
      React.useEffect(() => {
        if (!visible) return;
        const ctl = new AbortController();
        setSnapshot({ days, state: 'loading' });
        (async () => {
          try {
            const res = await fetch(ROUTE + '/model-usage?days=' + days, { signal: ctl.signal });
            if (!res.ok) throw Error();
            const data = await res.json();
            if (data?.days !== days || !Number.isSafeInteger(data.totals?.calls)
              || !['daily', 'purposes', 'models', 'breakdown'].every((key) => Array.isArray(data[key]))) throw Error();
            if (!ctl.signal.aborted) setSnapshot({ days, state: 'ready', data });
          } catch {
            if (!ctl.signal.aborted) setSnapshot({ days, state: 'error' });
          }
        })();
        return () => ctl.abort();
      }, [days, revision, visible]);
      const state = snapshot?.days === days ? snapshot.state : 'loading';
      const data = state === 'ready' ? snapshot.data : null;
      const line = (name, content, key) => h('div', { className: 'mu-line', key }, h('span', null, name), h('span', null, content));
      const summary = () => {
        const { totals, daily, models, breakdown } = data;
        const inSection = (section, purpose) => section.keys.includes(purpose)
          || (section.tone === 'other' && !USAGE_SECTIONS.some((s) => s.keys.includes(purpose)));
        const addMetrics = (rows) => Object.fromEntries(['calls', 'usageCalls', 'totalTokens', 'inputTokens',
          'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'reasoningTokens'].map((key) => [key, rows.reduce((sum, row) => sum + (row[key] ?? 0), 0)]));
        const groups = USAGE_SECTIONS.map((section) => {
          const rows = data.purposes.filter(({ purpose }) => inSection(section, purpose));
          return { ...section, ...addMetrics(rows) };
        });
        const section = USAGE_SECTIONS.find((s) => s.tone === source);
        const selectedRows = section ? breakdown.filter((r) => inSection(section, r.purpose)) : breakdown;
        const groupKey = (m) => JSON.stringify([m.provider, m.model]);
        const byModel = new Map();
        for (const row of selectedRows) {
          const key = groupKey(row);
          if (!byModel.has(key)) byModel.set(key, []);
          byModel.get(key).push(row);
        }
        const modelRows = section ? Array.from(byModel.values(), (rows) =>
          ({ provider: rows[0].provider, model: rows[0].model, ...addMetrics(rows) })) : [...models];
        const shareKey = totals.totalTokens > 0 ? 'totalTokens' : 'calls';
        const peak = Math.max(1, ...daily.map((day) => day.calls));
        const known = totals.usageCalls > 0;
        return h(React.Fragment, null,
          h('div', { className: 'mu-hero' },
            h('div', null, h('small', null, '已上报 token'), h('strong', { className: 'mu-metric', 'data-unknown': !known }, usageTokens(totals)),
              h('p', null, '共 ' + usageNumber(totals.calls) + ' 次调用 · ' + usageNumber(totals.usageCalls) + ' 次有用量回执'),
              totals.failedCalls ? h('p', null, '其中 ' + usageNumber(totals.failedCalls) + ' 次未正常完成') : null),
            h('figure', { className: 'mu-chart', 'aria-label': '每日调用次数' }, h('figcaption', null, days === 1 ? '今天的调用' : '每日调用'),
              h('div', { className: 'mu-bars', role: 'img', 'aria-label': daily.map((d) => usageDay(d.date) + '：' + d.calls + ' 次').join('；') },
                ...daily.map((d) => h('i', { key: d.date, title: d.date + ' · ' + d.calls + ' 次',
                  style: { height: d.calls ? Math.max(5, 100 * d.calls / peak) + '%' : '0%' } }))),
              h('div', { className: 'mu-dates' }, h('span', null, usageDay(daily[0]?.date)), daily.length > 1 ? h('span', null, usageDay(daily.at(-1)?.date)) : null))),
          h('section', { className: 'mu-card', 'aria-label': '按用途' }, h('h4', null, '用在哪里'), h('p', null,
            shareKey === 'totalTokens' ? '色带表示各用途占已上报 token 的比例。' : '暂无可比较的 token 消耗，色带按调用次数展示。'),
            h('div', { className: 'mu-share', 'aria-hidden': true }, ...groups.filter((g) => g[shareKey] > 0).map((g) =>
              h('i', { key: g.tone, 'data-tone': g.tone, style: { flex: g[shareKey] } }))),
            h('div', { className: 'mu-legend' }, ...groups.map((g) => h('div', { key: g.tone, 'data-tone': g.tone },
              h('span', { className: 'mu-label' }, g.label), h('small', null, usageNumber(g.calls) + ' 次'),
              h('small', null, g.calls && !g.usageCalls ? 'token 未上报' : usageNumber(g.totalTokens) + ' token'))))),
          h('section', { className: 'mu-card', 'aria-label': '按模型' },
            h('div', { className: 'mu-head' }, h('div', null, h('h4', null, '模型明细'), h('p', null, '展开模型可查看调用与 token 构成。')),
              h('select', { 'aria-label': '筛选模型用途', value: source, onChange: (e) => setSource(e.target.value) },
                h('option', { value: 'all' }, '全部用途'), ...USAGE_SECTIONS.map((s) => h('option', { key: s.tone, value: s.tone }, s.label)))),
            !modelRows.length ? h('p', { className: 'mu-notice' }, '这个时段内没有此用途的调用。') :
            h('div', { className: 'mu-panel' }, ...modelRows.sort((a, b) => b.calls - a.calls || b.totalTokens - a.totalTokens).map((m) => {
              const rows = byModel.get(groupKey(m)) ?? [];
              const tokens = [['inputTokens', '未缓存输入'], ['cacheReadTokens', '缓存读取'], ['cacheWriteTokens', '缓存写入'],
                ['outputTokens', '输出']].filter(([key]) => m[key] > 0).map(([key, label]) => label + ' ' + usageNumber(m[key]));
              return h('details', { className: 'mu-model', key: groupKey(m) },
                h('summary', null, h('div', null, h('strong', null, m.model === '(other)' ? '其他模型（合并）' :
                  !m.model || m.model === '(unknown)' ? '未标明模型' : m.model),
                  h('small', null, m.provider === '(other)' ? '合并统计' : !m.provider || m.provider === '(unknown)' ? '未标明提供方' : m.provider)),
                  h('div', { className: 'mu-model-amount' }, usageNumber(m.calls) + ' 次', h('small', null, m.usageCalls ? usageTokens(m) + ' token' : 'token 未上报'))),
                h('div', { className: 'mu-breakdown' }, ...rows.map((r) => line(USAGE_NAMES[r.purpose] ?? '其他用途',
                  usageNumber(r.calls) + ' 次 · ' + (r.usageCalls ? usageTokens(r) + ' token' : 'token 未上报'), r.purpose)),
                  h('small', null, usageNumber(m.usageCalls) + ' / ' + usageNumber(m.calls) + ' 次有用量回执'),
                  tokens.length ? h('small', null, '已上报 token：' + tokens.join(' · ')) : null,
                  m.usageCalls && m.reasoningTokens > 0 ? h('small', null, '其中推理 ' + usageNumber(m.reasoningTokens) + '（已含在输出，不重复计入）') : null));
            }))),
          h('details', { className: 'mu-foot' }, h('summary', null, '统计口径与费用'), h('p', null,
            '每次实际发出的模型请求计一次，重试与多人发言分别计数。时间按本地自然日划分。没有回执的请求只计次数；未提供货币账单，不估算金额。')));
      };
      return h('section', { className: 'dsh-model-usage', 'aria-label': '模型用量' },
        h('style', null, MODEL_USAGE_CSS),
        h('div', { className: 'mu-head' }, h('div', null, h('h3', null, '模型用量'), h('p', null, '只统计人格套壳发起的模型调用。')),
          h('div', { className: 'mu-actions' }, h('div', { className: 'mu-range', role: 'group', 'aria-label': '统计时段' },
            ...[[1, '今天'], [7, '近 7 天'], [30, '近 30 天']].map(([n, label]) => h('button', {
              type: 'button', key: n, 'aria-pressed': n === days, onClick: () => setDays(n) }, label))),
            h('button', { type: 'button', className: 'mu-refresh', disabled: state === 'loading', onClick: () => refresh((n) => n + 1) }, '刷新'))),
        data && ['failed', 'memory-only'].includes(data.persistence) ? h('p', { role: 'status', style: { marginBottom: '10px' } },
          data.persistence === 'failed' ? '最近一次保存失败，这部分用量可能无法在重启后保留。' : '本地存储不可用，当前记录仅在这次运行中保留。') : null,
        data?.chatTiming&&Object.values(data.chatTiming.paths).some(r=>r.count>0)?h('section',{className:'mu-timing'},h('h4',null,'聊天室响应（最近 200 轮）'),
          h('table',null,h('thead',null,h('tr',null,...['路径','轮数','首字 P50','首字 P90','完成 P50','平均调用'].map(n=>h('th',{key:n},n)))),
            h('tbody',null,...Object.entries(data.chatTiming.paths).map(([path,r])=>h('tr',{key:path},...[{direct:'单人直答',directed:'定向首答',director:'经判断',context:'筛选工作参考',support:'带辅助任务'}[path],r.count,
              ...[r.firstText.p50,r.firstText.p90,r.done.p50].map(n=>n==null?'—':(n/1000).toFixed(1)+' s'),r.avgCalls?.toFixed(1)??'—'].map((v,i)=>h('td',{key:i},v)))))),
          h('p',{style:hintStyle},'有效样本不足 5 轮时隐藏分位数。失败与取消 '+data.chatTiming.failed+' 轮计入轮数，延迟与平均调用仅统计成功轮次。')):null,
        data?.totals.calls ? summary() : h('div', { className: 'mu-notice', role: 'status' },
          h('strong', null, state === 'error' ? '暂时读不到用量' : data ? '这段时间还没有调用记录' : '正在读取用量…'),
          h('p', null, state === 'error' ? '可以点击刷新重试。' : data ? '从启用统计后的第一次模型调用开始记录，也可以切换时段查看。' : '')));
    }

    function settingsFold(id, title, description, content, options = {}) {
      return h('details', { className: 'dsh-persona-fold' + (options.compact ? ' dsh-persona-inline-fold' : ''), 'data-settings-fold': id, open: options.open, onToggle: options.onToggle },
        h('summary', null, h('span', null, h('span', { className: 'dsh-persona-fold-title' }, title),
          h('span', { className: 'dsh-persona-fold-note' }, description)),
        options.badge ? h('span', { className: 'dsh-persona-fold-badge' }, options.badge) : null),
        h('div', { className: 'dsh-persona-fold-body' }, content));
    }

    const discussionLabels={discussing:'讨论中',proposal:'候选方案',confirmed:'已确定',deferred:'已搁置',rejected:'已否决'};
    const assignmentLabels={respond:'先回应用户',complement:'承接并补充',contribute:'旁听补充', 'answer-peer':'回应同伴'};
    function RoomDiscussionPanel({data,busy,saving,change,inline=false,seed}){
      const [editor,setEditor]=React.useState(null),[removeId,setRemoveId]=React.useState(null);
      const board=data.discussion??{revision:0,entries:[],canUndo:false},choices=data.discussionChoices??[],locked=busy||saving;
      const key=ref=>ref?JSON.stringify(ref):'';
      const short=(text,max=38)=>Array.from(text.replace(/\s+/g,' ').trim()).slice(0,max).join('');
      const author=quote=>quote?.author?.role==='user'?'我':quote?.author?.name??'原消息';
      const label=quote=>author(quote)+' · '+short(quote.text);
      const allChoices=[...choices],currentEntry=board.entries.find(item=>item.id===editor?.id&&item.inScope&&item.source?.text);
      for(const value of [currentEntry?.source,currentEntry?.evidence])if(value?.text&&!allChoices.some(q=>key(q.ref)===key(value.ref)))allChoices.push(value);
      const source=allChoices.find(q=>key(q.ref)===key(editor?.source)),evidence=allChoices.find(q=>key(q.ref)===key(editor?.evidence));
      const terminal=editor&&['confirmed','deferred','rejected'].includes(editor.status);
      const openAdd=()=>{const quote=choices.find(q=>q.author.role==='user')??choices[0];
        setRemoveId(null);setEditor({action:'add',requestId:chatNonce(),title:quote?short(quote.text,80):'',status:quote?.author.role==='assistant'?'proposal':'discussing',source:quote?.ref??null,evidence:null});};
      const edit=item=>{setRemoveId(null);setEditor({action:'update',id:item.id,version:item.version,title:item.title,status:item.status,
        source:item.source.ref,evidence:item.available?item.evidence?.ref??null:null});};
      const initial=choices.find(q=>key(q.ref)===key(seed));
      const existing=seed&&board.entries.find(item=>item.inScope&&key(item.source?.ref)===key(seed));
      React.useEffect(()=>{
        if(!seed||!initial)return;
        if(existing)edit(existing);
        else setEditor({action:'add',requestId:chatNonce(),title:short(initial.text,80),status:'proposal',source:initial.ref,evidence:null});
      },[seed]);
      const update=value=>setEditor(old=>({...old,...value}));
      const submit=async event=>{event.preventDefault();if(locked||!editor||!source||!editor.title.trim()||(terminal&&!evidence))return;
        const saved=await change(editor);if(saved)setEditor(null);};
      const quote=(value,title)=>h('details',null,h('summary',null,title),value?.text?h(React.Fragment,null,h('p',null,author(value)),h('blockquote',null,value.text))
        :h('p',{style:hintStyle},'原话已更改、超出保留范围或来源已变，不恢复旧内容。'));
      return h('section',{'aria-label':'房间讨论状态',className:'dsh-persona-room-discussion'},
        h('style',null,`.dsh-persona-room-discussion{margin:14px 0;min-width:0}.dsh-persona-room-discussion>details{border:1px solid var(--dsh-persona-border);border-radius:10px;overflow:hidden}.dsh-persona-room-discussion>details>summary{padding:11px 12px;font-weight:600}.dsh-persona-room-discussion-body{padding:0 12px 12px}.dsh-persona-room-discussion-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}.dsh-persona-room-discussion-toolbar button{font-size:12px}.dsh-persona-room-discussion-row{border-top:1px solid var(--dsh-persona-border);padding:11px 0;min-width:0}.dsh-persona-room-discussion-heading{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.dsh-persona-room-discussion-heading strong{font-size:13px;overflow-wrap:anywhere}.dsh-persona-discussion-badge{font-size:11px;white-space:nowrap;border-radius:5px;padding:2px 6px;background:var(--dsh-persona-soft);color:var(--dsh-persona-muted)}.dsh-persona-discussion-badge[data-state=confirmed]{color:var(--dsh-persona-accent)}.dsh-persona-room-discussion-editor{padding:12px;border:1px solid var(--dsh-persona-border);border-radius:8px;background:var(--dsh-persona-soft);margin:10px 0}.dsh-persona-room-discussion-editor label{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;font-size:12px}.dsh-persona-room-discussion-editor :is(input,select){min-width:0;width:100%;box-sizing:border-box}.dsh-persona-room-discussion-editor p{font-size:12px;margin:7px 0}.dsh-persona-room-discussion-editor button{font-size:12px}.dsh-persona-room-discussion-counts{display:flex;gap:7px;flex-wrap:wrap;font-size:11px;color:var(--dsh-persona-muted);margin:8px 0}.dsh-persona-room-discussion-counts span{padding:2px 6px;background:var(--dsh-persona-soft);border-radius:5px}`),
        h('details',{open:inline?true:undefined},h('summary',null,'房间讨论 · '+board.entries.length),h('div',{className:'dsh-persona-room-discussion-body'},
          h('p',{style:hintStyle},'从本房间原话整理话题与决定。只用于这里的讨论，不写入长期记忆，也不代表工作已经完成。'),
          seed&&!initial?h('p',{role:'status'},'这句话已不在当前可选范围，请重新选择原话。'):null,
          existing&&editor?h('p',{style:hintStyle},'这句已经整理过，可以直接更正。'):null,
          board.entries.length?h('div',{className:'dsh-persona-room-discussion-counts','aria-label':'房间讨论状态概览'},...Object.entries(discussionLabels).map(([state,text])=>{
            const count=board.entries.filter(e=>e.status===state).length;return count?h('span',{key:state},text+' '+count):null;})):h('p',{style:hintStyle},'还没有整理过的话题。可以选一句原话，留作本房间的讨论依据。'),
          h('div',{className:'dsh-persona-room-discussion-toolbar'},h('button',{type:'button',style:toggleStyle,disabled:locked||!!editor||!choices.length||board.entries.length>=16,onClick:openAdd},'新增讨论条目'),
            h('button',{type:'button',style:toggleStyle,disabled:locked||!!editor||!board.canUndo,onClick:()=>void change({action:'undo'})},'撤销最近修改')),
          editor?h('form',{className:'dsh-persona-room-discussion-editor','aria-label':editor.action==='add'?'新增房间讨论':'更正房间讨论',onSubmit:submit},
            editor.action==='add'?h('label',null,'原话来源',h('select',{style:inputStyle,'aria-label':'讨论原话来源',value:key(editor.source),disabled:locked,onChange:event=>{
              const selected=choices.find(q=>key(q.ref)===event.target.value);if(selected)update({source:selected.ref,title:short(selected.text,80),status:selected.author.role==='assistant'?'proposal':'discussing',evidence:null});}},
              ...choices.map(q=>h('option',{key:key(q.ref),value:key(q.ref)},label(q))))):null,
            source?quote(source,'核对条目原话'):h('p',{style:hintStyle},'这句原话已不可用，请取消后重新选择。'),
            h('label',null,'整理标题',h('input',{style:inputStyle,'aria-label':'讨论条目标题',value:editor.title,maxLength:100,autoFocus:true,disabled:locked,onChange:event=>update({title:event.target.value})})),
            h('p',{style:hintStyle},'标题只用于整理，不改写原消息。'),
            h('label',null,'讨论状态',h('select',{style:inputStyle,'aria-label':'讨论条目状态',value:editor.status,disabled:locked,onChange:event=>{
              const status=event.target.value;update({status,evidence:['confirmed','deferred','rejected'].includes(status)?editor.evidence:null});}},
              ...Object.entries(discussionLabels).map(([value,text])=>h('option',{key:value,value},text)))),
            terminal?h(React.Fragment,null,h('label',null,'用户原话依据',h('select',{style:inputStyle,'aria-label':'讨论状态用户依据',value:key(editor.evidence),disabled:locked,onChange:event=>update({evidence:allChoices.find(q=>key(q.ref)===event.target.value)?.ref??null})},
              h('option',{value:''},'选择用户明确表达这项决定的原话…'),...allChoices.filter(q=>q.author.role==='user').map(q=>h('option',{key:key(q.ref),value:key(q.ref)},label(q))))),
              h('p',{style:hintStyle},'角色建议本身不是用户决定。请选同房间的用户原话；确认角色方案时，依据应来自方案之后。'),evidence?quote(evidence,'核对用户依据'):null):null,
            h('div',{className:'dsh-persona-room-discussion-toolbar'},h('button',{type:'submit',style:toggleStyle,disabled:locked||!source||!editor.title.trim()||(terminal&&!evidence)},saving?'正在保存…':'保存讨论条目'),
              h('button',{type:'button',style:toggleStyle,disabled:saving,onClick:()=>setEditor(null)},'取消编辑'))):null,
          ...board.entries.map(item=>h('article',{key:item.id,className:'dsh-persona-room-discussion-row','aria-label':'讨论条目 '+(item.title??'旧参考范围条目')},
            h('div',{className:'dsh-persona-room-discussion-heading'},h('strong',null,item.title??'旧参考范围的讨论条目'),h('span',{className:'dsh-persona-discussion-badge','data-state':item.status},discussionLabels[item.status]??'状态未知')),
            !item.available?h('p',{style:hintStyle},'原话依据已不可用，这项状态不会提供给角色。'):null,
            item.inScope?quote(item.source,'查看条目原话'):null,item.evidence&&item.inScope?quote(item.evidence,'查看状态依据'):null,
            h('div',{className:'dsh-persona-room-discussion-toolbar'},h('button',{type:'button',style:toggleStyle,disabled:locked||!!editor||!item.inScope||!item.source?.text,onClick:()=>edit(item)},'更正'),
              h('button',{type:'button',style:toggleStyle,disabled:locked||!!editor,onClick:()=>setRemoveId(item.id)},'移除')),
            removeId===item.id?h('div',{role:'group','aria-label':'确认移除讨论条目'},h('p',{style:hintStyle},'仅移除整理条目，保留原聊天。可撤销最近修改。'),
              h('div',{className:'dsh-persona-room-discussion-toolbar'},h('button',{type:'button',style:toggleStyle,disabled:locked,onClick:async()=>{if(await change({action:'remove',id:item.id,version:item.version}))setRemoveId(null);}},'确认移除'),
                h('button',{type:'button',style:toggleStyle,disabled:saving,onClick:()=>setRemoveId(null)},'保留条目'))):null)),
          h('p',{style:hintStyle},'保存、更正或撤销会停止本房间尚未完成的旧回复。其他房间不受影响；最多 16 项，最近 10 次修改可撤销。'))));
    }

    function RoomReferencesPanel({visible,inline,onClose,onSaved,onDraft}){
      const [expanded,setExpanded]=React.useState(false),[data,setData]=React.useState(null),[busy,setBusy]=React.useState(false),[saving,setSaving]=React.useState(false);
      const [info,setInfo]=React.useState(''),[roomId,setRoomId]=React.useState(''),[recordId,setRecordId]=React.useState('');
      const [retracting,setRetracting]=React.useState(null);
      const current=React.useRef({token:0,room:'',record:'',abort:null,writing:0});
      const accept=value=>{setData(value);const room=value.room?.id??'';
        if(room!==current.current.room)current.current.record='';current.current.room=room;setRoomId(room);
        if(!value.records?.some(r=>r.id===current.current.record))current.current.record=value.records?.find(r=>r.sentAt!==null)?.id??value.records?.[0]?.id??'';
        setRecordId(current.current.record);};
      const load=async(target=current.current.room,receipt='')=>{
        const own=current.current;if(own.writing)return;const token=++own.token;own.abort?.abort();const abort=new AbortController();own.abort=abort;
        setBusy(true);setInfo(receipt);setRetracting(null);
        try{const response=await fetch(ROUTE+'/chat-references'+(target?'?room='+encodeURIComponent(target):''),{signal:abort.signal});
          const value=await response.json();if(!response.ok)throw Object.assign(Error(),{status:response.status});
          if(typeof value.initialized!=='boolean'||!Array.isArray(value.rooms)||!Array.isArray(value.records))throw Error();
          if(token===own.token&&!abort.signal.aborted)accept(value);
        }catch(error){if(token===own.token&&!abort.signal.aborted){if(error.status===404){own.room='';setRoomId('');setData(null);}
          setInfo(receipt+(error.status===404?'这个房间已删除，请刷新房间列表。':'参考信息暂时无法读取，可以重试。'));}}
        finally{if(token===own.token)setBusy(false);}
      };
      React.useEffect(()=>{
        if(visible&&(expanded||inline))void load(inline?.roomId);
        return()=>{current.current.token++;current.current.abort?.abort();current.current.writing=0;setBusy(false);setSaving(false);};
      },[visible,expanded]);
      const change=async(ref,excluded)=>{
        if(busy||saving||current.current.writing||!data?.room)return;const own=current.current,token=++own.token,abort=new AbortController();own.abort?.abort();own.abort=abort;own.writing=token;
        setSaving(true);setInfo('');
        try{const response=await fetch(ROUTE+'/chat-references',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({roomId:data.room.id,referenceRevision:data.referenceRevision,epoch:data.epoch,ref,excluded})});
          const value=await response.json();if(!response.ok)throw Object.assign(Error(),{status:response.status});
          if(token===own.token&&!abort.signal.aborted){accept(value);setInfo(excluded?'已暂停自动旧话题引用；聊天原记录保留。':'已恢复自动旧话题引用。');}
        }catch(error){if(token===own.token&&!abort.signal.aborted)setInfo(error.status===409?'参考设置已变化，请刷新后再试。':'暂时无法确认修改结果，请刷新核对后重试。');}
        finally{if(own.writing===token)own.writing=0;if(token===own.token)setSaving(false);}
      };
      const retract=async ref=>{
        if(busy||saving||current.current.writing||retracting?.id!==ref.id||retracting.version!==ref.version)return;
        const own=current.current,token=++own.token; own.writing=token;setSaving(true);setInfo('');
        const write=async body=>{const response=await fetch(ROUTE+'/memory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
          if(!response.ok)throw Error();return (await response.json()).result;};
        try{const op=await write({action:'propose',operation:'retract',id:ref.id,version:ref.version,statement:'在本轮参考中撤销这条记忆'});
          await write({action:'confirm',id:op.id,version:op.version});notifyChatMemoryChanged();}
        catch{if(token===own.token)setInfo('未能确认撤销，请刷新后核对。');return;}
        finally{if(own.writing===token){own.writing=0;setSaving(false);}}
        if(token===own.token)await load(own.room,'已撤销，这条记忆已在原适用范围内停用。');
      };
      const changeDiscussion=async(body)=>{
        if(busy||saving||current.current.writing||!data?.room)return false;const own=current.current,token=++own.token,abort=new AbortController();own.abort?.abort();own.abort=abort;own.writing=token;
        setSaving(true);setInfo('');
        try{const response=await fetch(ROUTE+'/chat-discussion',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({...body,roomId:data.room.id,epoch:data.epoch,scopeKey:data.scopeKey,referenceRevision:data.referenceRevision,discussionRevision:data.discussion?.revision??0})});
          const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error),{status:response.status});
          if(token===own.token&&!abort.signal.aborted){accept(value);onSaved?.();setInfo(body.action==='undo'?'已撤销最近一次讨论状态修改。':'房间讨论已保存，原聊天与长期记忆保持各自范围。');return true;}
        }catch(error){if(token===own.token&&!abort.signal.aborted)setInfo(error.status===409?'房间讨论已变化，请刷新核对后再保存。编辑草稿仍保留。'
          :error.message==='chat-discussion-evidence-required'?'请选能够支持这项状态的用户原话；角色方案需要之后的用户确认。编辑仍保留。'
          :error.message==='chat-quote-unavailable'?'原话依据已经改变，请刷新核对或取消后重新选择。编辑仍保留。'
          :error.message==='chat-discussion-capacity'?'房间讨论已满，请先整理或移除不再需要的条目。'
          :error.message==='chat-discussion-duplicate'?'这句原话已经整理过，请更正已有条目。'
          :'暂时无法确认保存结果，请刷新核对后重试。编辑草稿仍保留。');}
        finally{if(own.writing===token)own.writing=0;if(token===own.token)setSaving(false);}return false;
      };
      if(inline){
        const matches=data?.room?.id===inline.roomId&&data.scopeKey===inline.scopeKey;
        return h('section',{className:'dsh-chat-discussion','aria-label':'整理房间讨论'},
          h('div',{className:'dsh-chat-discussion-head'},
            h('strong',null,'讨论'),h('button',{type:'button',disabled:busy||saving,onClick:()=>void load(inline.roomId)},'刷新依据'),
            onDraft?h('button',{type:'button',disabled:busy||saving||!matches,onClick:onDraft},'从讨论整理'):null,
            h('button',{type:'button',disabled:saving,onClick:onClose},'收起讨论')),
          busy||info||data&&!matches?h('p',{role:'status'},busy?'正在读取原话…':info||'房间或来源已变化，请重新打开讨论。'):null,
          matches?h(RoomDiscussionPanel,{data,busy,saving,change:changeDiscussion,inline:true,seed:inline.ref}):null);
      }
      const record=data?.records?.find(r=>r.id===recordId),sent=record?.sentAt!==null&&record?.sentAt!==undefined;
      const selection=record?.coordination&&typeof record.coordination==='object'?record.coordination:null;
      const workChoice={required:'按需参考工作', 'not-needed':'这轮不带工作参考',unclear:'暂不判断为工作请求'};
      const requestChoice={answer:'回应问题',advice:'讨论建议',listen:'以倾听为主',open:'开放交流',unclear:'表达需求尚不明确'};
      const selectionBasis={model:'本轮轻量判断',omitted:'本轮未提供新的资料选择','no-sources':'没有接入工作会话',invalid:'判断返回未通过校验',timeout:'判断超时',unavailable:'判断暂不可用',explicit:'本轮明确指定'};
      const selectedSources=(Array.isArray(selection?.selectedSourceIds)?selection.selectedSourceIds:[]).filter((id,index,all)=>typeof id==='string'&&all.indexOf(id)===index).slice(0,6);
      const sourceLabel=id=>record.work?.find(source=>source.sessionId===id)?.name
        ||data.currentSources?.find(source=>source.sessionId===id)?.name||'来源未提供';
      const time=value=>Number.isFinite(value)?new Date(value).toLocaleString():'未记录';
      const phase=r=>r.request?.responseKind==='normal'?(r.request.replyTo==='user'?'回应用户':'回应同伴'):r.request?.responseKind==='peer'?'回应同伴'
        :r.request?.phase==='reaction'?'旁听接话':r.request?.phase==='followup'?'再次回应':r.request?.available?'主讲 '+r.request.order:'回应';
      const brief=text=>Array.from(text.replace(/\s+/g,' ').trim()).slice(0,38).join('');
      const status={pending:'进行中',generated:'回复已完成',silent:'未发言',failed:'请求失败',rejected:'结果未采用',cancelled:'已停止',interrupted:'结束状态未知'};
      const excerpt=(item,action=false)=>h('div',{className:'dsh-persona-room-reference-item',key:JSON.stringify(item.ref)},
        h('div',null,h('strong',null,item.author?.role==='user'?'我':item.author?.name??'原消息'),
          item.available?h('details',null,h('summary',null,'查看出处'),h('blockquote',null,item.text))
            :h('p',null,'原消息已更改、已清空或不属于当前来源，不显示旧内容。')),
        action?h('button',{type:'button',style:toggleStyle,disabled:busy||saving||(!item.available&&!item.excluded),
          onClick:()=>void change(item.ref,!item.excluded)},item.excluded?'恢复引用':'暂停引用'):null);
      const content=h('section',{'aria-label':'房间参考信息',className:'dsh-persona-room-references'},
        h('style',null,`.dsh-persona-room-references{min-width:0}.dsh-persona-room-reference-toolbar{display:flex;align-items:end;flex-wrap:wrap;gap:10px;margin-bottom:12px}.dsh-persona-room-reference-toolbar label{flex:1;min-width:min(170px,100%)}.dsh-persona-room-reference-toolbar label span{display:block;font-size:12px;margin-bottom:4px}.dsh-persona-room-reference-toolbar select{width:100%}.dsh-persona-room-reference-status{font-size:12px;color:var(--dsw-alias-label-secondary,#65758a);line-height:1.7}.dsh-persona-room-reference-grid{display:grid;gap:10px;margin:12px 0}.dsh-persona-room-reference-card{min-width:0;border:1px solid var(--dsw-alias-border-l1,#d6dfe9);border-radius:10px;padding:12px}.dsh-persona-room-reference-card h4{font-size:13px;margin:0 0 6px}.dsh-persona-room-reference-card p{font-size:12px;line-height:1.65;margin:6px 0;overflow-wrap:anywhere}.dsh-persona-room-reference-item{display:flex;align-items:start;justify-content:space-between;gap:10px;margin-top:10px}.dsh-persona-room-reference-item>div{min-width:0;flex:1}.dsh-persona-room-reference-item strong{font-size:12px}.dsh-persona-room-reference-item button{flex:none;font-size:11px}.dsh-persona-room-references details summary{font-size:12px;cursor:pointer}.dsh-persona-room-references blockquote{font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0;padding:8px 10px;border-inline-start:2px solid var(--dsw-alias-border-l1,#d6dfe9);max-height:210px;overflow:auto}.dsh-persona-room-reference-counts{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.dsh-persona-room-reference-counts span{font-size:11px;border-radius:6px;padding:3px 7px;background:var(--dsw-alias-bg-layer-2,#f3f5f8)}@media(max-width:420px){.dsh-persona-room-reference-item{flex-wrap:wrap}.dsh-persona-room-reference-item button{margin-inline-start:auto}}`),
        h('p',{style:hintStyle},'只核对已经记录的参考，不启动聊天、刷新工作会话或调用模型。'),
        h('div',{className:'dsh-persona-room-reference-toolbar'},
          data?.rooms?.length?h('label',null,h('span',null,'查看房间'),h('select',{style:inputStyle,'aria-label':'查看房间参考',value:roomId,disabled:saving,
            onChange:e=>{const id=e.target.value;current.current.room=id;current.current.record='';setRoomId(id);setRecordId('');setData(old=>({...old,room:null,records:[],excluded:[]}));void load(id);}},
            ...data.rooms.map(room=>h('option',{key:room.id,value:room.id},room.name)))):null,
          h('button',{type:'button',style:toggleStyle,disabled:busy||saving,onClick:()=>void load()},busy?'正在读取…':'刷新参考信息')),
        h('p',{className:'dsh-persona-room-reference-status',role:'status','aria-live':'polite'},info||(!data&&busy?'正在读取房间参考…':'')),
        data?.initialized===false?h('p',{style:hintStyle},'本次运行尚未打开聊天室。打开后，这里会显示房间和实际使用记录。'):null,
        data?.initialized&&!data.room&&!busy?h('p',{style:hintStyle},'还没有聊天室，可以先从工作页打开一间。'):null,
        data?.room?h(React.Fragment,null,
          h('p',{className:'dsh-persona-room-reference-status'},'当前接入：'+(data.currentSources?.length?data.currentSources.map(s=>s.name+(s.primary?'（主要）':'')).join('、'):'未接入工作会话')+'。这里只显示已保存的选择。'),
          h(RoomDiscussionPanel,{key:data.room.id,data,busy,saving,change:changeDiscussion}),
          data.records?.length?h('label',{style:fieldStyle},h('span',{style:labelStyle},'查看哪次回复'),
            h('select',{style:inputStyle,'aria-label':'选择房间参考记录',value:recordId,disabled:saving,onChange:e=>{current.current.record=e.target.value;setRecordId(e.target.value);setRetracting(null);setInfo('');}},
              ...data.records.map(r=>h('option',{key:r.id,value:r.id},r.personaName+' · '+phase(r)+' · '+time(r.at)
                +(r.sentAt===null?' · 尚未发出':'')+(r.request?.available?' · '+brief(r.request.text):'')))))
            :h('p',{style:hintStyle},'这个房间还没有参考使用记录。发送聊天后会在这里记录。'),
          record?h(React.Fragment,null,h('p',{className:'dsh-persona-room-reference-status'},
            (sent?'已提供给模型':'准备选入，尚未提供')+' · '+(status[record.outcome]??'状态未知')+' · '+time(record.sentAt??record.at)),
            !record.inScope?h('p',{style:warningStyle},'这次记录属于之前的参考范围。保留用量信息，旧正文与偏好不在这里展开。'):null,
            h('section',{className:'dsh-persona-room-reference-card','aria-label':'本次回复归属'},h('h4',null,'这次回应了什么'),
              record.request?.available?h(React.Fragment,null,
                h('p',null,record.personaName+' · '+phase(record)),
                record.assignment?.kind?h('p',{className:'dsh-persona-room-reference-status'},'本轮职责：'+(assignmentLabels[record.assignment.kind]??'按本次消息回应')):null,
                h('p',{className:'dsh-persona-room-reference-status'},record.request.recipients.length?'当时点名：'+record.request.recipients.map(p=>'@'+p.name).join(' '):'当时发给整个房间'),
                h('p',{className:'dsh-persona-room-reference-question',style:{display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',overflow:'hidden',whiteSpace:'pre-wrap'}},record.request.text),
                record.request.text.length>120||record.request.text.includes('\n')?h('details',null,h('summary',null,'展开本轮用户原话'),h('blockquote',null,record.request.text)):null)
                :h('p',null,'原轮次已被替换、超出保留范围或来源已变，不用其他消息代替当时的提问。')),
            h('section',{className:'dsh-persona-room-reference-card','aria-label':'本次参考选择',style:{marginTop:10}},h('h4',null,'本轮参考选择'),
              selection?h(React.Fragment,null,
                h('div',{className:'dsh-persona-room-reference-counts'},h('span',null,workChoice[selection.work]??'工作参考选择未记录'),
                  h('span',null,requestChoice[selection.request]??'表达需求未记录')),
                h('p',null,selectedSources.length?'选择的来源：'+selectedSources.map(sourceLabel).join('、')+'。':'这轮没有选择工作来源。'),
                h('details',null,h('summary',null,'查看选择依据'),h('p',null,selectionBasis[selection.basis]??'依据方式未记录'),
                  h('p',null,'参考选择只作用于这条消息，不修改 @ 对象、房间来源或长期偏好；不是对用户意图的确认。'),
                  ['invalid','timeout','unavailable'].includes(selection.basis)?h('p',null,'判断未完成时不扩大工作参考范围，不把已接入会话的正文全部带入。'):null))
                :h('p',null,'这条记录没有保存本轮参考选择，不从现有来源倒推当时的判断。')),
            h('div',{className:'dsh-persona-room-reference-counts','aria-label':'本次参考概览'},
              ...[['工作来源',record.work.length],['旧话题',record.notes.length],...(record.discussion?.length?[['讨论状态',record.discussion.length]]:[]),...(record.quote?[['主动引用',1]]:[]),['记忆',record.memory.length],['近期对话',record.historyCount]].map(([label,count])=>h('span',{key:label},label+' '+count))),
            record.discussion?.length?h('details',null,h('summary',null,'本次采用的房间状态 · '+record.discussion.length),
              ...record.discussion.map(item=>h('p',{key:item.id,style:hintStyle},item.available?(item.title+' · '+(discussionLabels[item.status]??'已核对状态')):'这项状态版本已更改或原话不再适用，不恢复旧内容。'))):null,
            h('div',{className:'dsh-persona-room-reference-grid'},
              h('section',{className:'dsh-persona-room-reference-card','aria-label':'本次工作来源'},h('h4',null,'工作来源'),
                !record.work.length?h('p',null,'这次没有提供工作会话正文。'):null,
                ...record.work.map(s=>h('div',{key:s.sessionId},h('strong',null,s.name||'工作会话'),
                  h('p',null,'读取于 '+time(s.readAt)+' · '+(s.reportStatus==='final'?'本轮结束的原始汇报':s.reportStatus==='progress'?'过程汇报':'尚无汇报')),
                  h('details',null,h('summary',null,'查看来源依据'),h('p',null,'第 '+(s.turn??'—')+' 轮 · 目标事件 '+(s.goalSeq??'—')+' · 汇报事件 '+(s.reportSeq??'—')),
                    s.goalHasAttachments?h('p',null,'目标包含附件，只提供存在性，不读取附件内容。'):null,
                    s.goalOmitted?h('p',null,'目标正文超过预算，本次未提供完整目标。'):null,
                    s.reportOmitted?h('p',null,s.reportExcerpt?.includedChars>0?'本次只提供报告的完整原文片段，省略部分仍未知，不代表已检查全文。':'报告正文超过预算，本次未提供正文。'):null,
                    s.previousReportOmitted?h('p',null,s.previousReport?.excerpt?.includedChars>0?'上轮参考只提供了部分原文，未提供部分仍未知。':'上轮参考正文超过预算，本次未提供正文。'):null,
                    s.previousReport?h('p',null,'另含上轮参考 · 第 '+(s.previousReport.turn??'—')+' 轮 · 事件 '+(s.previousReport.seq??'—')+'，不代表本轮结果。'):null,
                    s.available?h(React.Fragment,null,s.goal?h('div',null,h('strong',null,'本轮目标'),h('blockquote',null,s.goal)):null,
                      s.report?h('div',null,h('strong',null,s.reportStatus==='final'?'本轮原始汇报':'本轮过程汇报'),h('blockquote',null,s.report)):null,
                      s.previousReport?.text?h('div',null,h('strong',null,'上轮参考 · 不代表本轮结果'),h('blockquote',null,s.previousReport.text)):null)
                      :h('p',null,'原始缓存已更新或尚未载入，仅保留当时的来源与轮次，不用新正文冒充旧参考。')))),
                ...record.omitted.map((s,i)=>h('p',{key:i},(s.name||'工作来源')+' · 本次未提供：'+({budget:'超过内容预算','update-pending':'等待更新','read-failed':'读取未完成',unavailable:'暂不可用'}[s.reason]??'暂不可用')))),
              h('section',{className:'dsh-persona-room-reference-card','aria-label':'本次旧话题原话'},h('h4',null,'旧话题原话'),
                h('p',null,'只说明当时说过什么，不代表问题仍未解决或建议已经采纳。'),
                record.notes.length?h('p',null,'暂停仅影响额外选入的旧话题，并停止本房间未完成的旧请求；不删除最近对话，也不阻止主动引用。'):null,
                ...record.notes.map(n=>excerpt(n,record.inScope)),
                !record.notes.length?h('p',null,'这次没有额外选入较早的聊天片段。'):null,
                record.quote?h('div',null,h('strong',null,'用户本次明确引用'),excerpt(record.quote)):null),
              h('section',{className:'dsh-persona-room-reference-card','aria-label':'本次记忆'},h('h4',null,'本次记忆 · '+record.personaName),
                h('p',null,'只用于这位人格的这次回应；其他成员不会因此取得她的私有偏好。'),
                ...[false,true].map(personal=>{const refs=record.memory.filter(ref=>!!ref.personal===personal);return refs.length?h('div',{key:String(personal)},
                  h('strong',null,personal?'日常记忆与约定':'表达偏好与约定'),...refs.map(ref=>h('div',{key:ref.id},ref.available?h(React.Fragment,null,
                    h('p',null,ref.content+' · '+({persona:record.personaName,session:data.room.name,shared:'所有人格'}[ref.scope]??'')),
                    ...(ref.evidence??[]).map((quote,i)=>h('blockquote',{key:i},quote)),
                    retracting?.id===ref.id&&retracting.version===ref.version?h('div',{role:'group','aria-label':'核对撤销记忆'},
                      h('p',null,'撤销后，这条记忆将在原适用范围内停用。'),
                      h('button',{type:'button',style:toggleStyle,disabled:busy||saving,onClick:()=>void retract(ref)},'确认撤销'),
                      h('button',{type:'button',style:toggleStyle,disabled:saving,onClick:()=>setRetracting(null)},'取消')):
                      h('button',{type:'button',style:toggleStyle,disabled:busy||saving,onClick:()=>setRetracting(ref)},'撤销')):
                    (ref.status??'该版本已更改、撤销或不再适用，不显示旧内容。')))):null;}),
                !record.memory.length?h('p',null,record.memoryEnabled?'这次没有选入长期记忆。':'发起这次请求时，记忆读取已关闭。'):null))) :null,
          data.excluded?.length?h('details',null,h('summary',null,'已暂停的旧话题 · '+data.excluded.length),
            h('p',{style:hintStyle},'仅停止自动选入旧话题，不删除聊天，也不阻止你主动引用。修改会停止本房间尚未完成的旧请求。'),
            ...data.excluded.map(n=>excerpt(n,true))):null,
          data.persistence==='failed'?h('p',{style:hintStyle},'使用记录暂未保存成功，重启后可能缺少最近记录。'):null):null);
      return settingsFold('room-references','房间参考','整理房间讨论，核对来源、旧话题和偏好',content,
        {onToggle:event=>{if(event.target===event.currentTarget)setExpanded(event.currentTarget.open);}});
    }

    function MemoryUsagePanel({ data, presets, settings, filter, refresh, busy, scopePending }) {
      const [channel, setChannel] = React.useState('all');
      const [refreshing, setRefreshing] = React.useState(false);
      const [refreshInfo, setRefreshInfo] = React.useState('');
      const refreshState = React.useRef({ busy: false, personaId: undefined });
      refreshState.current.personaId = data?.activePersonaId;
      React.useEffect(() => { setRefreshInfo(''); }, [data?.activePersonaId]);
      const reload = async () => {
        if (refreshState.current.busy || busy || scopePending) return;
        const personaId = data?.activePersonaId;
        refreshState.current.busy = true; setRefreshing(true); setRefreshInfo('');
        try {
          const ok = await refresh();
          if (refreshState.current.personaId === personaId) setRefreshInfo(ok ? '已刷新' : '暂未更新，已有记录仍保留，请稍后重试。');
        } catch { if (refreshState.current.personaId === personaId) setRefreshInfo('暂未更新，已有记录仍保留，请稍后重试。'); }
        finally { refreshState.current.busy = false; setRefreshing(false); }
      };
      const channels = { report: '汇报转述', process: '过程转述与补充', retry: '单次重说', progress: '静默播报', chat: '角色聊天' };
      const outcomes = { pending: '请求进行中', generated: '转述已生成', rejected: '生成内容未采用',
        silent:'未发言',failed: '生成未完成', cancelled: '请求已取消', interrupted: '重启前结束状态未知' };
      const reasons = { candidate: '等待确认', superseded: '已被替代', rejected: '已忽略', retracted: '已撤销',
        expired: '已过期', 'not-expression': '共同经历或会话情况，不用于表达转述', overridden: '已有优先级更高的同类偏好',
        budget: '超出本次内容预算', limit: '超出本次条数上限', irrelevant:'与当前话题无关' };
      const name = (id) => presets.find((p) => p.id === id)?.name ?? '已移除的人格';
      const allRecords = scopePending || data?.usage?.version !== 1 ? [] : (data.usage.records ?? []);
      const records = allRecords.filter((record) =>
        (filter!=='current'&&filter!=='all' ? record.sessionId===filter : filter === 'all' || record.personaId === data.activePersonaId)
        && (channel === 'all' || channel === record.channel)).slice().reverse();
      const sent = (record) => Number.isFinite(record.sentAt);
      const resolve = (ref, record, selected) => {
        const entry = (data.entries ?? []).find((e) => e.id === ref.id && e.version === ref.version);
        const allowed = entry && (entry.scope === 'shared' || (entry.scope === 'persona' && entry.personaId === record.personaId)
          || (entry.scope === 'session' && entry.sessionId === record.sessionId && (!entry.personaId || entry.personaId === record.personaId)));
        if (!allowed || (selected && (entry.status !== 'active' || (entry.expiresAt !== null && entry.expiresAt <= Date.now())))) return undefined;
        return entry.content;
      };
      const list = records.map((record) => {
        const provided = sent(record); const total = record.selected.length + record.omitted.length;
        const selectionLabel = (provided ? '已提供 ' : '准备选入 ') + record.selected.length + ' 条';
        const refList = (refs, selected) => refs.length ? h('ul', null, ...refs.map((ref) => h('li', { key: ref.id },
          resolve(ref, record, selected) ?? '原版本已更改、删除或不再适用，无法展示当时内容。',
          h('span', { className: 'dsh-persona-usage-reason' }, selected ? ({tag:'标签命中', relevant:'话题相关', expression:'表达偏好或约定', pinned:'已置顶', recent:'最近', background:'个人背景'}[ref.basis] ?? '') : reasons[ref.reason] ?? '本次未选中'))))
          : h('p', { style: hintStyle }, selected ? '本次没有选入表达偏好。' : '没有其他同范围记忆被排除。');
        return h('details', { key: record.id, className: 'dsh-persona-usage-record', 'data-memory-usage': record.id },
          h('summary', null, h('span', null, channels[record.channel]), h('span', { style: hintStyle }, name(record.personaId)),
            h('span', { style: hintStyle }, new Date(record.at).toLocaleString()), h('span', { style: { whiteSpace: 'nowrap' } }, selectionLabel)),
          h('div', { className: 'dsh-persona-usage-record-body' },
            h('p', { style: hintStyle }, (record.sessionId === data.sessionId ? '当前会话' : '其他会话') + ' · '
              + (provided ? '已提供给模型请求' : '尚未提供给模型请求') + ' · ' + (outcomes[record.outcome] ?? '状态未知')),
            total ? h('div', { className: 'dsh-persona-usage-bar', 'data-sent': String(provided), role: 'img',
              'aria-label': selectionLabel + '，未选中 ' + record.omitted.length + ' 条' },
              h('span', { style: { width: (record.selected.length / total * 100) + '%' } })) : null,
            h('strong', null, provided ? '已提供的偏好' : '准备选入的偏好（尚未提供）'), refList(record.selected, true),
            record.omitted.length ? h('details', null, h('summary', { style: hintStyle }, '为什么其他 ' + record.omitted.length + ' 条没有选中'),
              refList(record.omitted, false)) : null));
      });
      const content = h('section', { 'aria-label': '记忆使用情况', 'data-persona-shell': 'memory-usage' },
        h('p', { style: hintStyle }, '这里只记录偏好是否提供给模型，不代表模型一定遵守。只保留最近 24 次请求，不保存原话或汇报副本。'),
        h('div', { className: 'dsh-persona-memory-actions' },
          h('select', { style: inputStyle, value: channel, 'aria-label': '筛选使用渠道', onChange: (e) => setChannel(e.target.value) },
            h('option', { value: 'all' }, '所有发言渠道'), ...Object.entries(channels).map(([id, label]) => h('option', { key: id, value: id }, label))),
          h('button', { type: 'button', style: toggleStyle, disabled: busy || scopePending || refreshing, onClick: reload }, refreshing ? '正在刷新…' : '刷新使用情况'),
          h('span', { style: hintStyle, role: 'status', 'aria-live': 'polite' }, refreshInfo)),
        h('div', { className: 'dsh-persona-usage-stats' }, ...[
          ['已记录请求', records.length], ['提供了偏好', records.filter((r) => sent(r) && r.selected.length > 0).length],
          ['未发出请求', records.filter((r) => !sent(r)).length],
        ].map(([label, value]) => h('div', { key: label, className: 'dsh-persona-usage-stat' }, h('strong', null, value), label))),
        settings.memory === false ? h('p', { style: hintStyle }, '记忆已关闭，暂停记录新的使用情况；已有记录保留。') : null,
        data?.usage?.persistence === 'failed' ? h('p', { style: hintStyle }, '最近记录暂未保存成功，重启后可能丢失；不影响正常转述。') : null,
        h('div', { className: 'dsh-persona-usage-list' }, ...list),
        records.length === 0 ? h('p', { style: hintStyle }, scopePending ? '正在读取使用情况…'
          : '这个筛选下还没有记录。开启记忆后发起人格转述，即可在这里查看。') : null,
        filter !== 'all' && records.length === 0 && allRecords.some((record) => record.personaId !== data?.activePersonaId
          && (channel === 'all' || record.channel === channel))
          ? h('p', { style: hintStyle }, '其他人格还有记录，可在上方选择「全部人格」查看。') : null,
        h('p', { style: hintStyle }, '跟随上方人格筛选。展开面板时刷新，也可以手动刷新；不会在聊天中显示。'));
      return settingsFold('memory-usage', '最近使用情况', '看看偏好有没有提供，以及未选中的原因', content,
        { badge: records.length ? records.length + ' 次' : undefined,
          onToggle: (event) => { if (event.target === event.currentTarget && event.currentTarget.open) void reload(); } });
    }

    function personaSummary(preset) {
      if (preset.builtin) {
        if (preset.id === '大肥鱼（默认）') return '鲸鲸的轻松口吻';
        if (preset.id === '大肥龙') return 'GPT，直爽又有主见';
        if (preset.id === 'Claude小姐') return '理性、克制，规矩感强';
        if (preset.id === '鲸鲸（实验性）') return '转达原助手「姐姐」的汇报';
        if (preset.id === 'Gemini') return '猫猫，好奇心旺，接梗快';
      }
      return (preset.pack?.identity ?? '你自己的说话风格').replace(/\s+/g, ' ').slice(0, 36);
    }

    const memoryAddDrafts = new Map();
    const memoryEditDrafts = new Map();
    function CapacityTools({data,write,busy}) {
      if(!data?.capacity)return null;
      const capacity=data.capacity;
      return h('div',null,h('p',null,'表达偏好与约定 '+data.entries.filter(e=>e.status!=='candidate'&&['preference','agreement'].includes(e.kind)).length+
        '　日常偏好与事实 '+data.entries.filter(e=>e.status!=='candidate'&&Object.hasOwn(dailyMemoryKinds,e.kind)).length+
        '　会话情况 '+data.entries.filter(e=>e.status!=='candidate'&&e.kind==='context').length+'　经历 '+data.entries.filter(e=>e.status!=='candidate'&&e.kind==='episode').length+
        '　待核对 '+data.entries.filter(e=>e.status==='candidate').length),
        h('button',{type:'button',style:toggleStyle,disabled:busy||!capacity.cleanable,onClick:()=>write({action:'cleanup',revision:data.revision})},'清理到期或过期历史 '+capacity.cleanable+' 条'),
        ...capacity.similar.map(group=>{const records=group.map(ref=>data.entries.find(e=>e.id===ref.id));return h('form',{key:JSON.stringify(group),onSubmit:event=>{
          event.preventDefault();const fields=event.currentTarget.elements;void write({action:'merge',refs:group,keep:fields.keep.value,content:fields.content.value.trim()||records.find(e=>e.id===fields.keep.value).content});}},
          h('label',{style:fieldStyle},'相近条目 · 选择保留项',h('select',{name:'keep',style:inputStyle},...records.map(e=>h('option',{key:e.id,value:e.id},e.content)))),h('input',{name:'content',style:inputStyle,maxLength:240,'aria-label':'合并后的内容',placeholder:'可选：合并后的内容'}),h('button',{style:toggleStyle,disabled:busy},'确认合并'));}),
        capacity.used>=capacity.limit?h('p',null,'合并后的旧条目保留为历史。需要立即腾出空间时，可在「历史」中删除已核对的条目。'):null);
    }
    function MemoryPanel({ settings, save, presets, importRevision }) {
      const [data, setData] = React.useState(undefined);
      const [notice, setNotice] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const revision = React.useRef(0);
      const currentPreset = React.useRef(settings.presetName);
      currentPreset.current = settings.presetName;
      const expectedPersona = presets.find((p) => p.name === settings.presetName)?.id;
      const draftKey = expectedPersona ?? settings.presetName;
      const [manual, setManual] = React.useState(() => memoryAddDrafts.get(draftKey)
        ?? { content: '', kind: 'preference', scope: 'persona' });
      const editManual = (patch) => {
        const next = { ...manual, ...patch }; setManual(next); keepDraft(memoryAddDrafts, draftKey, next);
      };
      const scopePending = !data || (data.activePresetName !== undefined
        ? data.activePresetName !== settings.presetName : expectedPersona && expectedPersona !== data.activePersonaId);
      const [filter, setFilter] = React.useState('current');
      const [view, setView] = React.useState('active');
      const [query,setQuery]=React.useState(''),[kindFilter,setKindFilter]=React.useState('');
      const [rooms,setRooms]=React.useState([]);
      const roomRead=React.useRef(null);
      const loadRooms=async()=>{
        if(roomRead.current)return;
        const abort=new AbortController();roomRead.current=abort;
        try{const response=await fetch(ROUTE+'/chat',{signal:abort.signal});if(response.ok){const value=await response.json();if(!abort.signal.aborted&&Array.isArray(value.rooms))setRooms(value.rooms);}}
        catch{/* Focusing the room selector can retry a failed read. */}
        finally{if(roomRead.current===abort)roomRead.current=null;}
      };
      React.useEffect(()=>{
        if(manual.scope==='room')void loadRooms();
        return()=>{roomRead.current?.abort();roomRead.current=null;};
      },[draftKey,manual.scope]);
      const memoryList = React.useRef(null);
      const focusOperation = React.useRef(undefined);
      const [editing, setEditing] = React.useState(undefined);
      const [editDraft, setEditDraft] = React.useState({ content: '', statement: '' });
      const [clearConfirm, setClearConfirm] = React.useState(false);
      React.useEffect(() => {
        const list = memoryList.current;
        if (!list) return;
        const review = [...list.querySelectorAll('[data-memory-operation]')].find((el) => el.dataset.memoryOperation === focusOperation.current);
        if (review) {
          list.scrollTop = review.offsetTop;
          review.focus({ preventScroll: true });
          review.querySelector('.dsh-persona-memory-review-heading')?.scrollIntoView({ block: 'nearest' });
          focusOperation.current = undefined;
        }
      }, [data, view]);
      const kindLabels = { preference: '表达偏好', ...dailyMemoryKinds, agreement: '互动约定', context: '会话情况', episode: '共同经历' };
      const labels = { ...kindLabels,
        active: '使用中', candidate: '待核对', superseded: '已替代', rejected: '已忽略', retracted: '已撤销',
        chat:'聊天室原话',manual: '手动记录', explicit: '用户明确表达', model: '后台整理', legacy: '旧版迁移', correction: '已确认更正' };
      const personaName = (id) => presets.find((p) => p.id === id)?.name ?? '已移除的人格';
      const isRoom = id => typeof id === 'string' && (id.startsWith('room:') || /^chat:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(id));
      const channel = e => e.origin === 'chat' ? 'chat-message'
        : e.chatOnly === true || Object.hasOwn(dailyMemoryKinds, e.kind) || isRoom(e.sessionId) ? 'chat-settings' : 'general';
      const scopeLabel = (entry) => entry.scope === 'shared' ? '所有人格共享'
        : entry.scope === 'persona' ? '仅 ' + personaName(entry.personaId)
        : (isRoom(entry.sessionId)?'房间 · '+(rooms.find(r=>r.id===entry.sessionId)?.name??data?.roomNames?.[entry.sessionId]??'已移除房间')
          : '会话 · '+(data?.sessionTitles?.[entry.sessionId]??(entry.sessionId===data?.sessionId?'当前会话':String(entry.sessionId).slice(0, 32))))
          + (entry.personaId ? ' · 仅 ' + personaName(entry.personaId) : ' · 角色共享');
      const errorText = (code) => ({
        'memory-conflict': '记录已变化，尚未应用这次操作。请刷新后重新核对；草稿会保留。',
        'storage-not-ready': '存储尚未就绪，请稍后重试。',
        'memory-save-failed': '保存失败，内容仍保留，请稍后重试。',
        'memory-capacity': '记忆已满（200 条）。展开「记忆占用」可清理过期记录或核对相近条目。',
        'memory-operation-capacity': '待确认项目已满，请先处理不再需要的项目。',
        'memory-target-inactive': '这条记录已失效，请刷新后核对当前记录。',
        'memory-statement-required': '请留下你这次更正或撤销的原话。',
        'invalid-memory-tags': '最多 6 个标签，每个最多 32 字。',
        'invalid-memory-replacement': '请填写与旧记录不同的新内容。',
        'private-memory-needs-scope': '互动约定和共同经历请保留在对应人格或会话中。',
        'memory-extraction-disabled': '请先开启记忆与后台整理。',
      }[code] ?? '操作未完成，输入仍保留，请刷新后重试。');
      const refresh = async () => {
        if (busyRef.current) return false;
        const token = ++revision.current;
        try {
          const response = await fetch(ROUTE + '/memory');
          if (!response.ok) throw new Error('load');
          const value = await response.json();
          if (revision.current === token) {
            setData(value);
            setNotice((previous) => previous.startsWith('暂时无法读取记忆') ? '' : previous);
            return true;
          }
          return false;
        } catch {
          if (revision.current === token) setNotice('暂时无法读取记忆，请稍后刷新。');
          return false;
        }
      };
      React.useEffect(() => {
        setManual(memoryAddDrafts.get(draftKey) ?? { content: '', kind: 'preference', scope: 'persona' });
        setEditing(undefined); setClearConfirm(false); setNotice('');
      }, [draftKey]);
      React.useEffect(() => {
        // A persona change retires the old response, even if it is still saving.
        revision.current += 1;
        void (async () => {
          const token = revision.current;
          try {
            const response = await fetch(ROUTE + '/memory');
            if (!response.ok) throw new Error('load');
            const value = await response.json();
            if (revision.current === token) setData(value);
          } catch { if (revision.current === token) setNotice('暂时无法读取记忆，请稍后刷新。'); }
        })();
        return () => { revision.current += 1; };
      }, [settings.memory, settings.memoryExtraction, settings.presetName, importRevision]);
      const write = async (body) => {
        if (busyRef.current || scopePending || currentPreset.current !== settings.presetName) return false;
        busyRef.current = true; setBusy(true);
        const token = ++revision.current;
        setNotice('正在保存…');
        try {
          const response = await fetch(ROUTE + '/memory', { method: 'POST',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
          const value = await response.json();
          if (!response.ok) throw new Error(value.error);
          if (revision.current !== token) return false;
          if (['propose', 'propose-add'].includes(body.action)) focusOperation.current = value.result?.id;
          setData(value); setNotice(body.action === 'consolidate' ? '已安排整理，稍后可刷新查看。'
            : ['propose', 'propose-add'].includes(body.action) ? '已生成核对单，确认前不会改变正在使用的记忆。'
            : body.action === 'confirm' ? '已确认，后续使用以当前记忆状态为准。'
            : body.action === 'dismiss' ? '已放弃这次操作，原记录保持原样。' : '已保存');
          return true;
        } catch (error) {
          if (revision.current === token) setNotice(errorText(error.message));
          return false;
        } finally { busyRef.current = false; setBusy(false); }
      };
      const scoped = (entry) => filter!=='current'&&filter!=='all' ? entry.sessionId===filter : filter === 'all' || entry.scope === 'shared'
        || (entry.scope === 'persona' && entry.personaId === data?.activePersonaId)
        || (entry.scope === 'session' && entry.sessionId === data?.sessionId
          && (!entry.personaId || entry.personaId === data?.activePersonaId));
      const live = (entry) => entry.status === 'active' && (entry.expiresAt === null || entry.expiresAt > Date.now());
      const matchesQuery=e=>[e.content,...(e.tags??[])].join(' ').toLowerCase().includes(query.trim().toLowerCase());
      const matches=e=>(!kindFilter||kindFilter===e.kind)&&matchesQuery(e);
      const all = scopePending ? [] : (data?.entries ?? []).filter(e=>scoped(e)&&matches(e));
      const pending = scopePending ? [] : (data?.operations ?? []).filter((op) => op.status === 'pending' && scoped(op.target) && matches(op.target));
      const adoptionIds = new Set(pending.filter((op) => op.kind === 'accept').map((op) => op.targetId));
      const candidates = all.filter((entry) => entry.status === 'candidate' && !adoptionIds.has(entry.id));
      const entries = all.filter((entry) => view === 'history' ? !live(entry) && entry.status !== 'candidate'
        : view === 'pending' ? entry.status === 'candidate' && !adoptionIds.has(entry.id) : live(entry));
      const evidenceView = (evidence, missing = '没有保存完整原话，请根据实际情况核对。') => evidence?.length
        ? h('div', { className: 'dsh-persona-memory-evidence' }, ...evidence.map((ref, i) => h('div', { key: i },
          h('span', { style: hintStyle }, (ref.source === 'settings' ? '你在设置页的说明'
            : ref.complete ? '用户原话 · 当前保存的完整片段' : '历史片段 · 完整原话未保存')+(data?.roomNames?.[ref.sessionId]?' · '+data.roomNames[ref.sessionId]:'')),
          ref.quote.length > 320 ? h('details', null,
            h('summary', { style: hintStyle }, (ref.source === 'settings' ? '展开完整说明'
              : ref.complete ? '展开完整原话' : '展开已保存片段') + '（' + ref.quote.length + ' 字符）'),
            h('blockquote', null, ref.quote)) : h('blockquote', null, ref.quote)))) : h('p', { style: hintStyle }, missing);
      const beginEdit = (entry, operation) => {
        const key = entry.id + ':' + operation;
        setEditing({ ...entry, operation });
        setEditDraft(memoryEditDrafts.get(key) ?? { content: operation === 'revise' ? entry.content : '', statement: '' });
      };
      const changeEdit = (patch) => {
        const next = { ...editDraft, ...patch }; setEditDraft(next);
        keepDraft(memoryEditDrafts, editing.id + ':' + editing.operation, next);
      };
      const pendingRows = pending.map((op) => {
        const target = data.entries.find((e) => e.id === op.targetId);
        const currentConflicts = target && op.kind === 'accept' ? data.entries.filter((e) => e.id !== target.id && live(e)
          && e.kind === target.kind && e.key === target.key && e.scope === target.scope
          && e.personaId === target.personaId && e.sessionId === target.sessionId && channel(e)===channel(target)).map((e) => ({ id: e.id, version: e.version })) : [];
        const stale = !target || target.version !== op.targetVersion
          || (target.expiresAt !== null && target.expiresAt <= Date.now())
          || (op.kind === 'accept' && JSON.stringify(currentConflicts) !== JSON.stringify(op.conflicts));
        const name = { revise: '更正', retract: '撤销', accept: '采用' }[op.kind];
        return h('section', { key: op.id, className: 'dsh-persona-memory-review', 'data-memory-operation': op.id, tabIndex: -1,
          'aria-label': '待确认' + name },
        h('div', { className: 'dsh-persona-memory-review-heading' }, h('strong', null, '核对' + name),
          h('span', { style: hintStyle }, (kindLabels[op.target.kind]??op.target.kind)+' · '+scopeLabel(op.target))),
        h('p', { style: hintStyle }, op.origin === 'model' ? '后台整理建议，尚未确认。'
          : op.origin === 'local' ? '从明确表达识别，尚未确认。' : '由你在设置页提出。'),
        target?.expiresAt ? h('p', { style: hintStyle }, '有效至 ' + new Date(target.expiresAt).toLocaleString() + '，本次操作不会延长。') : null,
        h('p', { style: hintStyle }, op.kind === 'accept' ? '准备采用的内容' : '原先的记录'),
        h('div', { className: 'dsh-persona-memory-content' }, op.target.content),
        op.kind === 'revise' ? h('div', null, h('p', { style: hintStyle }, '更正后'),
          h('div', { className: 'dsh-persona-memory-content', 'data-memory-replacement': '' }, op.content)) : null,
        op.kind === 'retract' ? h('p', { style: hintStyle }, '确认后停止使用这条记录。保留撤销记录，不建立相反偏好，也不恢复同范围内已被替代的偏好。') : null,
        evidenceView(op.evidence),
        op.kind === 'accept' && op.conflicts?.length ? h('div', null,
          h('p', { style: hintStyle }, '采用后将替代以下同范围记录：'),
          ...op.conflicts.map((ref) => h('p', { key: ref.id, className: 'dsh-persona-memory-content' },
            data.entries.find((e) => e.id === ref.id)?.content ?? '记录已变化，请重新核对。'))) : null,
        h('p', { style: hintStyle }, Object.hasOwn(dailyMemoryKinds,op.target.kind)?'后续聊天按上述范围读取这条记忆。':'仅影响上述范围的后续表达。原汇报的事实、条件和风险仍以原文为准。'),
        stale ? h('p', { role: 'status', style: hintStyle }, '原记录已经变化，请放弃这张核对单，再对当前记录操作。') : null,
        h('div', { className: 'dsh-persona-memory-actions' },
          h('button', { type: 'button', style: primaryButtonStyle, disabled: busy || stale || scopePending,
            onClick: () => write({ action: 'confirm', id: op.id, version: op.version }) }, '确认' + name),
          h('button', { type: 'button', style: toggleStyle, disabled: busy,
            onClick: () => write({ action: 'dismiss', id: op.id, version: op.version }) }, '放弃这次操作')));
      });
      const memoryRows = entries.map((entry) => h('div', { key: entry.id, 'data-persona-shell': 'memory-entry', 'data-memory-id': entry.id,
        className: 'dsh-persona-memory-entry' },
      h('div', { style: hintStyle }, (labels[entry.kind] ?? entry.kind) + ' · '
        + (entry.expiresAt !== null && entry.expiresAt <= Date.now() ? '已过期' : labels[entry.status] ?? entry.status)),
      h('div', { className: 'dsh-persona-memory-content' }, entry.content),
      h('div', { style: hintStyle }, scopeLabel(entry) + (entry.pinned ? ' · 已置顶' : '')),
      entry.origin==='chat'&&!entry.evidence.some(e=>e.complete && e.source==='message')?h('small',null,'片段仅供核对，聊天时不会引用。'):null,
      entry.key==='address'&&data.hasUserAddress?h('small',null,'聊天室已保存的用户称呼优先'):null,
      h('details',null,h('summary',null,'标签'+(entry.tags?.length?' · '+entry.tags.join('，'):'')),h('form',{key:entry.version,onSubmit:e=>{e.preventDefault();void write({action:'tags',id:entry.id,version:entry.version,tags:memoryTagList(e.currentTarget.elements.tags.value)});}},
        h('input',{name:'tags',style:inputStyle,'aria-label':'编辑记忆标签',defaultValue:entry.tags?.join('，')}),h('button',{style:toggleStyle,disabled:busy},'保存标签'))),
      h('details', null, h('summary', { style: hintStyle }, '查看来源'),
        h('p', { style: hintStyle }, labels[entry.origin] ?? '未知来源'), evidenceView(entry.evidence,
          entry.origin === 'legacy' ? '来自旧版迁移，没有逐条原始依据。' : '旧记录没有保存原话依据。'),
        entry.contextRef?h('p',null,entry.contextNote?'当时的公开回复 · '+entry.contextNote.author+'「'+entry.contextNote.text+'」':'当时的公开回复已不可用'):null,
        ...(data.operations ?? []).filter((op) => op.status === 'applied' && op.targetId === entry.id).map((op) =>
          h('div', { key: op.id }, h('p', { style: hintStyle }, { revise: '更正时的说明', retract: '撤销时的说明', accept: '采用时的依据' }[op.kind]),
            op.kind === 'revise' ? h('p', { className: 'dsh-persona-memory-content' }, '更正为：' + op.content) : null,
            evidenceView(op.evidence)))),
      editing?.id === entry.id ? h('div', { className: 'dsh-persona-memory-editor', 'aria-label': editing.operation === 'revise' ? '更正记忆' : '撤销记忆' },
        h('p', { style: hintStyle }, scopeLabel(editing) + '。更正与撤销不会改变记录的归属。'),
        editing.operation === 'revise' ? h('label', { style: labelStyle }, '现在应该怎样记',
          h('textarea', { style: inputStyle, maxLength: 240, value: editDraft.content, disabled: busy,
            'aria-label': '更正后的记忆内容', onChange: (e) => changeEdit({ content: e.target.value }) })) : null,
        h('label', { style: labelStyle }, '你的原话',
          h('textarea', { style: inputStyle, maxLength: 1000, value: editDraft.statement, disabled: busy,
            'aria-label': '本次更正或撤销的原话', placeholder: editing.operation === 'revise'
              ? '例如：以前说要简短，现在我希望把必要的解释讲清楚。' : '例如：不用再记着提醒我休息了。',
            onChange: (e) => changeEdit({ statement: e.target.value }) })),
        h('span', { style: hintStyle }, '这段说明按原样保存，仅作为你在设置页提交的依据；不会发送到工作对话。'),
        h('div', { className: 'dsh-persona-memory-actions' },
          h('button', { type: 'button', style: primaryButtonStyle,
            disabled: busy || !editDraft.statement.trim() || (editing.operation === 'revise'
              && (!editDraft.content.trim() || editDraft.content.trim() === editing.content)),
            onClick: async () => {
              const key = editing.id + ':' + editing.operation;
              if (await write({ action: 'propose', operation: editing.operation, id: editing.id,
                version: editing.version, content: editDraft.content, statement: editDraft.statement })) {
                memoryEditDrafts.delete(key); setEditing(undefined); setView('pending');
              }
            } }, editing.operation === 'revise' ? '预览更正' : '预览撤销'),
          h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: () => setEditing(undefined) }, '收起，保留草稿')))
        : h('div', { className: 'dsh-persona-memory-actions' },
          entry.status === 'candidate' ? h('button', { type: 'button', style: primaryButtonStyle, disabled: busy,
            onClick: async () => { if (await write({ action: 'propose', operation: 'accept', id: entry.id, version: entry.version })) setView('pending'); } }, '核对并采用') : null,
          entry.status === 'candidate' ? h('button', { type: 'button', style: toggleStyle, disabled: busy,
            onClick: () => write({ action: 'reject', id: entry.id, version: entry.version }) }, '忽略') : null,
          ...(['revise', 'retract'].filter(() => live(entry)).map((operation) => h('button', { key: operation,
            type: 'button', style: toggleStyle, disabled: busy, onClick: () => beginEdit(entry, operation) },
          operation === 'revise' ? '更正' : '撤销'))),
          live(entry) ? h('button', { type: 'button', style: toggleStyle, disabled: busy,
            onClick: () => write({ action: 'pin', id: entry.id, version: entry.version, pinned: !entry.pinned }) }, entry.pinned ? '取消置顶' : '置顶') : null),
      h('details', { className: 'dsh-persona-memory-delete' }, h('summary', { style: hintStyle }, '彻底删除'),
        h('p', { style: hintStyle }, '删除这条记录、相关核对单和待整理来源。只想停用时可选择撤销。'),
        h('button', { type: 'button', style: toggleStyle, disabled: busy,
          onClick: () => write({ action: 'delete', id: entry.id, version: entry.version }) }, '确认删除这条记录'))));
      const scopeFields = (value) => ({ scope: value==='room'?'session':value, personaId: value === 'persona' ? data?.activePersonaId : null,
        sessionId: value === 'room'?manual.roomId:value === 'session' ? data?.sessionId : null });
      const manualEditor = h('div', null,
        h(MemoryMetadataFields,{value:manual,change:editManual,controlStyle:inputStyle}),
        h('textarea', { style: inputStyle, value: manual.content, maxLength: 240, disabled: busy,
          'aria-label': '新增记忆内容', placeholder: '例如：称呼我为阿晴；汇报先说结果，再补充条件。',
          onChange: (e) => editManual({ content: e.target.value }) }),
        h('div', { className: 'dsh-persona-memory-actions' },
          h('select', { style: inputStyle, value: manual.kind, disabled: busy, 'aria-label': '记忆类型',
            onChange: (e) => {const kind=e.target.value;editManual({kind,...(Object.hasOwn(dailyMemoryKinds,kind)&&manual.scope==='session'
              ||['agreement','episode'].includes(kind)&&manual.scope==='shared'?{scope:'persona'}:{})});} },
          ...Object.entries(kindLabels).map(([value,label]) => h('option', { key: value, value }, label))),
          h('select', { style: inputStyle, value: manual.scope, disabled: busy || scopePending, 'aria-label': '记忆适用范围',
            onChange: (e) => editManual({ scope: e.target.value }) },
          h('option', { value: 'persona' }, '当前人格'), h('option', { value: 'shared', disabled: ['agreement', 'episode'].includes(manual.kind) }, '所有人格'),
          h('option', { value: 'session', disabled: !data?.sessionId||Object.hasOwn(dailyMemoryKinds,manual.kind) }, '工作会话（角色共享）'),h('option',{value:'room'},'聊天室房间')),
          manual.scope==='room'?h('select',{style:inputStyle,value:manual.roomId??'','aria-label':'选择聊天室房间',onFocus:loadRooms,onChange:e=>editManual({roomId:e.target.value})},
            h('option',{value:''},'选择房间'),...rooms.map(r=>h('option',{key:r.id,value:r.id},r.name))):null,
          h('button', { type: 'button', style: primaryButtonStyle, disabled: busy || scopePending || !manual.content.trim()
            || (manual.scope === 'room' && !rooms.some(r=>r.id===manual.roomId)) || (manual.scope === 'session' && !data?.sessionId) || (manual.scope === 'shared' && ['agreement', 'episode'].includes(manual.kind)),
            onClick: async () => {
              const added = { kind: manual.kind, content: manual.content, ...scopeFields(manual.scope), ...memoryMetadata(manual) };
              if (await write({ action: 'propose-add', entry: added })) {
                const next = { ...manual, content: '' }; setManual(next); keepDraft(memoryAddDrafts, draftKey, next);
                if (!scoped(added)) setFilter('all');
                if (kindFilter && kindFilter !== added.kind) setKindFilter('');
                if (!matchesQuery(added)) setQuery('');
                setView('pending');
              }
            } }, '预览新记忆')),
        h('p', { style: hintStyle }, manual.scope === 'shared' ? '这条内容会供所有人格使用。'
          : manual.scope === 'room'?'供所选房间所有成员使用，默认长期有效。':manual.scope === 'session' ? '供当前会话中的角色共享，默认一天后失效。' : '只交给当前人格，新建或另存人格不会继承。'));
      const clearControl = h('div', null, h('p', { style: hintStyle }, '清空所有人格的记忆、原话依据、待确认项目和交接记录。'),
        clearConfirm ? h('div', { className: 'dsh-persona-memory-actions' },
          h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: async () => {
            if (busyRef.current) return;
            busyRef.current = true; setBusy(true); const token = ++revision.current;
            try {
              const result = await save({ clearMemory: true });
              if (revision.current !== token) return;
              if (result?.settings) {
                setEditing(undefined); memoryEditDrafts.clear(); setClearConfirm(false);
                setData((previous) => previous ? { ...previous, entries: [], operations: [], usage: { version: 1, records: [] },
                  extraction: { status: 'idle', pending: 0 } } : previous);
                busyRef.current = false; await refresh(); setNotice('已清空记忆、原话依据和待确认项目。');
              } else setNotice('清空未完成，请稍后重试。');
            } catch { if (revision.current === token) setNotice('清空未完成，请稍后重试。');
            } finally { busyRef.current = false; setBusy(false); }
          } }, '确认清空全部记忆'),
          h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: () => setClearConfirm(false) }, '取消清空'))
          : h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: () => setClearConfirm(true) }, '清空记忆'));
      return h('div', { className: 'dsh-persona-memory', style: { ...fieldStyle, marginBottom: 0 }, 'data-persona-shell': 'memory-panel' },
        h('style', null, SETTINGS_CSS),
        h('label', { style: toggleRowStyle }, h('input', { type: 'checkbox', checked: settings.memory !== false,
          onChange: (e) => save({ memory: e.target.checked }) }), h('span', { style: labelStyle }, '记住偏好与约定')),
        h('span', { style: hintStyle }, '主工作会话可以记录表达偏好。聊天室可保存日常偏好、个人事实和约定。每个房间可分别设置读取与候选收集，候选经你确认后生效。'),
        settingsFold('memory-extraction', '后台整理', '可选，额外调用转述模型',
          h('div', null, h('label', { style: toggleRowStyle }, h('input', { type: 'checkbox', checked: settings.memoryExtraction === true,
            disabled: settings.memory === false, onChange: (e) => save({ memoryExtraction: e.target.checked }) }),
          h('span', { style: labelStyle }, '后台整理记忆候选（默认关闭）')),
          h('p', { style: hintStyle }, '从工作会话的用户短消息整理记忆。约每5分钟或积累8条同会话消息处理一次。聊天室的候选收集可在各房间资料中开启。'),
          h('div', { className: 'dsh-persona-memory-footer' }, h('span', { style: hintStyle }, data?.extraction?.status === 'running' ? '正在整理…'
            : data?.extraction?.status === 'failed' ? '上次整理未完成，可稍后重试。' : '待整理 ' + (data?.extraction?.pending ?? 0) + ' 条'),
          h('button', { type: 'button', style: toggleStyle, disabled: busy || !settings.memory || !settings.memoryExtraction,
            onClick: () => write({ action: 'consolidate' }) }, '整理一次'))), { badge: settings.memoryExtraction ? '已开启' : '已关闭' }),
        h('div', { className: 'dsh-persona-memory-toolbar' }, h('span', { style: labelStyle }, '记忆管理'),
          h('select', { style: inputStyle, value: filter, 'aria-label': '筛选记忆', onChange: (e) => { setFilter(e.target.value); setEditing(undefined); } },
          h('option', { value: 'current' }, '当前人格与共享'), ...Object.entries(data?.roomNames??{}).map(([id,name])=>h('option',{key:id,value:id},'房间 · '+name)),h('option', { value: 'all' }, '全部人格')),
          h('select',{style:inputStyle,'aria-label':'筛选类型',value:kindFilter,onChange:e=>setKindFilter(e.target.value)},h('option',{value:''},'全部类型'),...Object.entries(kindLabels).map(([id,label])=>h('option',{key:id,value:id},label))),
          h('input',{type:'search',style:inputStyle,'aria-label':'搜索记忆',placeholder:'搜索内容或标签',value:query,onChange:e=>setQuery(e.target.value)}),
          h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: refresh }, '刷新记忆')),
        h(MemoryUsagePanel, { data, presets, settings, filter, refresh, busy, scopePending }),
        data?.capacity?h('details',null,h('summary',null,'记忆占用 '+data.capacity.used+' / '+data.capacity.limit),h(CapacityTools,{data,write,busy})):null,
        h('div', { className: 'dsh-persona-memory-tabs', role: 'group', 'aria-label': '记忆状态' },
          ...[['active', '使用中', all.filter(live).length], ['pending', '待确认', pending.length + candidates.length],
            ['history', '历史', all.filter((e) => !live(e) && e.status !== 'candidate').length]].map(([id, name, count]) =>
            h('button', { key: id, type: 'button', 'aria-pressed': view === id,
              onClick: () => { setView(id); setEditing(undefined); if (memoryList.current) memoryList.current.scrollTop = 0; } }, name + ' ' + count))),
        h('div', { className: 'dsh-persona-memory-footer' }, h('span', { style: hintStyle, role: 'status', 'aria-live': 'polite' }, notice)),
        h('div', { key: view, className: 'dsh-persona-memory-list', ref: memoryList }, ...(view === 'pending' ? pendingRows : []), ...memoryRows,
          scopePending ? h('p', { style: hintStyle }, '正在读取当前人格的记忆…') : entries.length + (view === 'pending' ? pending.length : 0) === 0
            ? h('p', { style: hintStyle }, view === 'pending' ? '暂时没有需要确认的内容。' : view === 'history' ? '还没有历史记录。'
              : '还没有正在使用的记忆，可以手动记一条。') : null),
        settingsFold('memory-add', '手动记一条', '选择内容与适用范围', manualEditor, { badge: manual.content.trim() ? '有草稿' : undefined }),
        settingsFold('memory-clear', '清理记忆', '清空所有人格的记忆与待确认内容', clearControl));
    }

    // BEGIN GENERATED PERSONA TRIAL
    function personaTrialDefaults() {
  return {
    maxChars: 6000,
    samples: {
      report: 'Windows 通过 7 项，Linux 通过 2 项。已更新 `config.yml`，还没有部署。',
      strict: '用户说“我只要 Linux 的结果”。我运行了 `npm test`，有 2 项失败，原因尚未确认。',
      chat: '今天终于忙完了，陪我聊两句吧。',
    },
  };
}
    // END GENERATED PERSONA TRIAL
    function PersonaTrial({ personaId, draftRevision, readDraft }) {
      const [mode, setMode] = React.useState('report'), [custom, setCustom] = React.useState(false);
      const [sourceDraft, setSourceDraft] = React.useState(null), [result, setResult] = React.useState(null);
      const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
      const pending = React.useRef(null), { samples, maxChars } = personaTrialDefaults();
      const [pinned, setPinned] = React.useState(null);
      const [chatDraft, setChatDraft] = React.useState(null), [chatCustom, setChatCustom] = React.useState(false);
      const chat = mode === 'chat', useCustom = chat ? chatCustom : custom;
      const inputLabel = chat ? '试说消息' : '试说原文';
      const original = (useCustom ? (chat ? chatDraft : sourceDraft) : null) ?? samples[mode], length = [...original].length;
      const sameInput = pinned?.mode === mode && pinned.original === original;
      const invalid = useCustom && (!original.trim() || length > maxChars);
      React.useEffect(() => () => pending.current?.abort(), []);
      function clearTrial() {
        pending.current?.abort();
        pending.current = null;
        setBusy(false); setResult(null); setError('');
      }
      React.useEffect(clearTrial, [draftRevision, personaId]);
      async function run() {
        if (pending.current || invalid) return;
        const abort = new AbortController();
        pending.current = abort; setBusy(true); setResult(null); setError('');
        try {
          const draft = await readDraft();
          if (abort.signal.aborted) return;
          if (!draft.pack) throw Error();
          const res = await fetch(ROUTE + '/presets', { method: 'POST', signal: abort.signal, headers: {'content-type': 'application/json'},
            body: JSON.stringify({ action: 'preview', personaId, mode, pack: draft.pack, ...(useCustom ? {original} : {}) }) });
          if (!res.ok) throw Error();
          const value = await res.json();
          if (!abort.signal.aborted) setResult({ ...value, mode });
        } catch {
          if (!abort.signal.aborted) setError('试说未完成，请核对草稿和模型后重试。');
        } finally {
          if (pending.current === abort && !abort.signal.aborted) { pending.current = null; setBusy(false); }
        }
      }
      const proseStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
      function display(value, label) {
        const noChatText = value.mode === 'chat' && value.fallback === 'no-prose';
        return h('section', { 'aria-label': label, style: { minWidth: 0, padding: '10px', border: '1px solid var(--dsh-persona-border)', borderRadius: '8px' } },
          h('strong', null, label),
          h('div', { style: hintStyle }, ({ report: '工作汇报', strict: '严格转述', chat: '日常闲聊' })[value.mode],
            typeof value.model === 'string' ? ' · ' + [value.provider,value.model].filter(Boolean).join(' / ') : '',
            value.fallback ? (value.fallback==='no-prose'?' · 未调用模型':' · 已回退原文') : ' · 模型输出'),
          h('blockquote', { style: { ...proseStyle, margin: '8px 0', color: 'var(--dsh-persona-muted)' } }, value.original),
          noChatText ? h('p', { role: 'status' }, '请在链接或代码之外补一句想聊的话。这次没有调用模型。')
            : h('p', { style: proseStyle }, value.text),
          value.fallback && !noChatText ? h('p', null, reportFallbackReason({ status: 'skipped', reason: value.fallback })) : null,
          value.reasons?.length ? h('p', null, '建议核对措辞 · ' + value.reasons.map(reason => REVIEW_REASON_LABELS[reason] ?? '表达有变化').join('、')) : null);
      }
      return h('fieldset',null,h('legend',null,'试说一句'),h('label',{style:fieldStyle},'样板',h('select',{style:inputStyle,value:mode,onChange:e=>{clearTrial();setMode(e.target.value);}},
        h('option',{value:'report'},'工作汇报'),h('option',{value:'strict'},'严格转述'),h('option',{value:'chat'},'日常闲聊'))),
        h('label', {style:toggleRowStyle, onMouseDown:e=>e.preventDefault()}, h('input', {type:'checkbox', checked:useCustom,
          onChange:e=>{clearTrial();(chat ? setChatCustom : setCustom)(e.target.checked);}}), chat ? '自填聊天消息' : '使用自定义原文'),
        chat ? h('small', {style:hintStyle}, '仅使用这张卡和本句消息，不读取真实聊天与记忆。') : null,
        useCustom ? h('label', {style:fieldStyle}, inputLabel, h('textarea', {style:inputStyle, rows:chat?2:5, value:original,
          'aria-label':inputLabel, 'aria-invalid':invalid, onChange:e=>{clearTrial();(chat ? setChatDraft : setSourceDraft)(e.target.value);}}),
        h('small', {style:hintStyle}, !original.trim() ? `请输入${inputLabel}，不能只有空白。` : length > maxChars ? `${inputLabel}超过 ${maxChars} 字，请缩短后试说。` : `${length} / ${maxChars} 字`)) : null,
        h('button',{type:'button',style:toggleStyle,disabled:busy || invalid,onMouseDown:e=>e.preventDefault(),onClick:run},busy?'正在试说…':'试说一句'),
        result && !result.fallback && result !== pinned ? h('button', { type:'button', style:toggleStyle, onClick:()=>setPinned(result) },
          pinned ? '用本次替换对照' : '保留作对照') : null,
        pinned ? h('button', { type:'button', style:toggleStyle, onClick:()=>setPinned(null) }, '清除对照') : null,
        pinned ? h('p', { style:hintStyle }, sameInput ? '已保留对照。修改人格后再试说同一句，切卡或关闭后清空。' : '样板或输入已更改，两次结果使用的条件不同。') : null,
        pinned && result && result!==pinned && (pinned.provider!==result.provider||pinned.model!==result.model) && pinned.model && result.model
          ? h('p',{role:'status',style:hintStyle},'两次使用的提供方或模型不同，差异也可能来自模型。') : null,
        pinned && !sameInput ? h('button', { type:'button', style:toggleStyle, onClick:()=>{
          clearTrial(); setMode(pinned.mode);
          (pinned.mode === 'chat' ? setChatCustom : setCustom)(true);
          (pinned.mode === 'chat' ? setChatDraft : setSourceDraft)(pinned.original);
        } }, '恢复对照原句') : null,
        pinned || result ? h('div', { 'aria-live':'polite', style:{ display:'grid', gap:'8px',
          gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))', marginTop:'8px' } },
          pinned ? display(pinned, '保留的试说') : null,
          result && result !== pinned ? display(result, '本次试说') : null) : null,
        error?h('p',{role:'status'},error):null);
    }

    function PersonaAvatarEditor({ preset, busy, onSave, onClose, user = false }) {
      const [picture, setPicture] = React.useState(undefined), [reading, setReading] = React.useState(false);
      const [crop, setCrop] = React.useState({ x: 50, y: 50, zoom: 1 });
      const [notice, setNotice] = React.useState('');
      const canvas = React.useRef(null), live = React.useRef(true), request = React.useRef(0), operation = React.useRef(chatNonce());
      React.useEffect(() => { live.current = true; return () => { live.current = false; request.current += 1; }; }, []);
      const draw = () => {
        if (!picture || !canvas.current) return;
        const el = canvas.current, context = el.getContext('2d');
        const scale = Math.max(256 / picture.naturalWidth, 256 / picture.naturalHeight) * crop.zoom;
        const width = picture.naturalWidth * scale, height = picture.naturalHeight * scale;
        context.clearRect(0, 0, 256, 256);
        context.drawImage(picture, -(width - 256) * crop.x / 100, -(height - 256) * crop.y / 100, width, height);
      };
      React.useEffect(draw, [picture, crop]);
      const pick = async (file) => {
        if (!file || busy) return;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
          setNotice('请选择 8MB 以内的 PNG、JPG 或 WebP 图片。'); return;
        }
        const token = ++request.current; setReading(true); setNotice('');
        const url = URL.createObjectURL(file);
        try {
          const img = new Image();
          await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
          if (!live.current || token !== request.current) return;
          if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 40000000) throw Error('size');
          setPicture(img); setCrop({ x: 50, y: 50, zoom: 1 }); operation.current = chatNonce();
        } catch { if (live.current && token === request.current) setNotice('这张图片无法读取，或尺寸过大。请选择另一张。'); }
        finally { URL.revokeObjectURL(url); if (live.current && token === request.current) setReading(false); }
      };
      const save = async (remove = false) => {
        if (busy || reading || (!picture && !remove)) return;
        draw();
        const avatar = remove ? null : canvas.current.toDataURL('image/png');
        const result = await onSave({ action: 'avatar', id: preset.id, avatar, expectedAvatar: preset.avatar ?? null,
          requestId: (remove ? 'remove-' : '') + operation.current });
        if (live.current && result?.ok !== true) setNotice(result?.reason === 'avatar-conflict'
          ? '头像已在别处更新，请取消后重新打开。已选图片仍保留。' : '保存未完成，已选图片与取景仍保留，可以重试。');
      };
      return h('section', { className: 'dsh-persona-avatar-editor', role: 'group', 'aria-label': user ? '编辑我的头像' : '编辑人格头像' },
        h('div', { className: 'dsh-persona-memory-footer' }, h('strong', null, preset.name + ' · 头像'),
          h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: onClose }, '取消头像修改')),
        h('p', { style: hintStyle }, user ? '这张头像用于所有角色聊天，只改变显示，不影响人格与记忆。' : preset.builtin ? '只覆盖这位内置人格在本机的显示头像，可恢复原图。身份、默认选择、房间成员与私人记忆归属保持不变。' : '只改变这位角色的头像，身份、聊天记录与记忆保持不变。'),
        h('div', { className: 'dsh-persona-avatar-workbench' },
          picture ? h('canvas', { ref: canvas, width: 256, height: 256, 'aria-label': '头像取景预览' })
            : h(PersonaAvatar, { src: preset.avatar, id: preset.id, name: preset.name, className: 'dsh-persona-avatar-preview' }),
          h('div', null, h('label', { style: fieldStyle }, h('span', { style: labelStyle }, '选择头像图片'),
            h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', disabled: busy || reading,
              'aria-label': '选择头像图片', onClick: (event) => { event.target.value = ''; }, onChange: (event) => { void pick(event.target.files?.[0]); } })),
            picture ? h('div', { className: 'dsh-persona-avatar-crop' },
              ...[['x', '左右位置', 0, 100, 1], ['y', '上下位置', 0, 100, 1], ['zoom', '缩放', 1, 3, 0.05]].map(([key, title, min, max, step]) =>
                h('label', { key }, title, h('input', { type: 'range', min, max, step, value: crop[key], 'aria-label': '头像' + title,
                  disabled: busy, onChange: (event) => { setCrop({ ...crop, [key]: Number(event.target.value) }); operation.current = chatNonce(); } }))))
              : h('p', { style: hintStyle }, '支持 PNG、JPG、WebP，选好后可调整取景。图片仅保存在插件内，不发送给模型。'))),
        h('div', { className: 'dsh-persona-memory-actions' },
          h('button', { type: 'button', style: primaryButtonStyle, disabled: busy || reading || !picture, onClick: () => save() },
            busy ? '正在保存…' : user ? '保存我的头像' : '保存头像'),
          (preset.builtin ? preset.avatarOverridden === true : !!preset.avatar) ? h('button', { type: 'button', style: toggleStyle, disabled: busy || reading, onClick: () => save(true) },
            user ? '使用账号头像' : preset.builtin ? '恢复原头像' : '移除头像') : null),
        h('p', { style: hintStyle, role: 'status', 'aria-live': 'polite' }, reading ? '正在读取图片…' : notice));
    }


    function AssetBackup({presets,onImported}) {
      const [type,setType]=React.useState('both'), [history,setHistory]=React.useState(false),[file,setFile]=React.useState(null);
      const [fallback,setFallback]=React.useState(''),[preview,setPreview]=React.useState(null),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState('');
      async function download(){
        setBusy(true);setStatus('');try{
          const query=type.startsWith('card:')?'persona='+encodeURIComponent(type.slice(5)):'type='+type+'&history='+Number(history);
          const res=await fetch(ROUTE+'/backup?'+query);if(!res.ok)throw Error();
          const blob=new Blob([JSON.stringify(await res.json(),null,2)],{type:'application/json'});
          const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=type.startsWith('card:')?'persona-card.json':'persona-shell-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }catch{setStatus('导出失败。');}finally{setBusy(false);}
      }
      async function load(confirm){setBusy(true);setStatus('');try{
        if(file.size>24*1024*1024)throw Error();const value=JSON.parse(await file.text());
        const res=await fetch(ROUTE+'/backup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:confirm?'import':'preview',file:value,token:preview?.token,fallbackPersona:fallback||null})});
        if(!res.ok){setPreview(null);throw Error(res.status===409?'现有数据已变化，请重新预览。':'备份格式或存储不可用。');}
        const result=await res.json();setPreview(confirm?null:result);
        if(confirm){setFile(null);setStatus('已导入 '+result.summary.personas.length+' 张人格卡、'+result.summary.entries+' 条记忆。');await onImported(result.summary);}
      }catch(e){setStatus(e.message?.startsWith('现有')?e.message:'无法读取或保存这份备份，请核对文件。');}finally{setBusy(false);}}
      return h('fieldset',{disabled:busy},h('legend',null,'本地备份'),h('label',{style:fieldStyle},'导出范围',h('select',{style:inputStyle,value:type,onChange:e=>setType(e.target.value)},
        h('option',{value:'both'},'自定义人格卡与记忆'),h('option',{value:'personas'},'自定义人格卡'),h('option',{value:'memory'},'记忆'),...presets.map(p=>h('option',{key:p.id,value:'card:'+p.id},'单卡 · '+p.name)))),
        ['both','memory'].includes(type)?h('div',null,h('label',{style:toggleRowStyle},h('input',{type:'checkbox',checked:history,onChange:e=>setHistory(e.target.checked)}),'包含候选和历史条目'),h('p',null,'文件包含你的依据原话，请妥善保管。')):null,
        type!=='memory'?h('p',null,'卡片包含你填入的聊天表达材料。'):null,
        h('button',{type:'button',style:toggleStyle,onClick:download},'导出 JSON'),h('label',{style:fieldStyle},'导入文件',h('input',{style:inputStyle,type:'file',accept:'.json,application/json',onChange:e=>{
          const selected=e.currentTarget.files[0];e.currentTarget.value='';setFile(selected);setPreview(null);setStatus('');
        }})),
        file?h('div',null,h('label',{style:fieldStyle},'缺失房间的记忆',h('select',{style:inputStyle,value:fallback,onChange:e=>{setFallback(e.target.value);setPreview(null);}},h('option',{value:''},'跳过'),...presets.map(p=>h('option',{key:p.id,value:p.id},'转为私有 · '+p.name)))),
          h('span',null,file.name),h('button',{type:'button',style:toggleStyle,onClick:()=>load(false)},'预览导入')):null,
        preview?h('div',null,h('p',null,'将新增人格卡 '+preview.summary.personas.length+' 张（'+(preview.summary.personas.join('、')||'无')+'），记忆 '+preview.summary.entries+' 条。导入的活跃记忆需要重新采纳。'),
          h('p',null,'跳过重复 '+preview.summary.duplicates+'，缺少人格 '+preview.summary.missingPersona+'，缺少房间 '+preview.summary.missingRoom+'，容量不足 '+preview.summary.capacity+'。'+preview.summary.rooms.join('、')),
          h('button',{type:'button',style:primaryButtonStyle,onClick:()=>load(true)},'确认导入'),h('button',{type:'button',style:toggleStyle,onClick:()=>setPreview(null)},'取消')):null,
        h('p',{role:'status'},status));
    }
    function ChatUserSettings({ onClose, visible = true }) {
      const [value, setValue] = React.useState(undefined), [editing, setEditing] = React.useState(undefined);
      const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState('');
      const [addressDraft,setAddressDraft]=React.useState(()=>chatUserAddressState.draft),[addressNotice,setAddressNotice]=React.useState(()=>chatUserAddressState.notice),
        [addressSaving,setAddressSaving]=React.useState(()=>chatUserAddressState.saving);
      const live = React.useRef(false), request = React.useRef(0), saving = React.useRef(false), state = React.useRef(undefined), retired = React.useRef(new Set()),profileRead=React.useRef(null);
      const accept = (next) => {
        if (!live.current || retiredInstances.has(next?.instanceId) || retired.current.has(next?.instanceId) || !Number.isSafeInteger(next?.revision)) return;
        if (state.current?.instanceId === next.instanceId && state.current.revision > next.revision) return;
        if (state.current?.instanceId && state.current.instanceId !== next.instanceId) retired.current.add(state.current.instanceId);
        state.current = next; setValue(next);
      };
      const refresh = async () => {
        const token = ++request.current,abort=new AbortController();profileRead.current?.abort();profileRead.current=abort;
        const timeout=setTimeout(()=>abort.abort(),10000);setNotice('正在读取个人资料…');
        try {
          const response = await fetch(ROUTE + '/chat-profile',{signal:abort.signal}); const next = await response.json();
          if(abort.signal.aborted)throw Error('profile-timeout');
          if (live.current && token === request.current) {
            if (!response.ok || !next.instanceId) throw Error('unavailable');
            accept(next); for (const update of chatProfileUpdates) update(next); setNotice('');
          }
        } catch { if (live.current && token === request.current) setNotice('个人资料暂时无法读取，可以刷新重试。'); }
        finally{clearTimeout(timeout);}
      };
      React.useEffect(() => {
        live.current = true; const update = (next) => accept(next); chatProfileUpdates.add(update);
        return () => { live.current = false; request.current += 1; profileRead.current?.abort();chatProfileUpdates.delete(update); };
      }, []);
      React.useEffect(()=>{const update=()=>{setAddressDraft(chatUserAddressState.draft);setAddressNotice(chatUserAddressState.notice);setAddressSaving(chatUserAddressState.saving);};
        chatUserAddressListeners.add(update);update();return()=>chatUserAddressListeners.delete(update);},[]);
      React.useEffect(()=>{if(visible)void refresh();},[visible]);
      const persist = async (patch, revision) => {
        if (saving.current) return { ok: false };
        saving.current = true; setBusy(true); request.current += 1;
        const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),10000);
        try {
          const response = await fetch(ROUTE + '/chat-profile', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...patch, revision }),signal:abort.signal });
          const next = await response.json();
          if(abort.signal.aborted)throw Error('profile-timeout');
          if (next.state) { accept(next.state); for (const update of chatProfileUpdates) update(next.state); }
          if (!response.ok) return { ok: false, reason: next.error === 'profile-conflict' ? 'avatar-conflict' : next.error };
          accept(next); for (const update of chatProfileUpdates) update(next);
          if (live.current&&(Object.hasOwn(patch,'avatar')||Object.hasOwn(patch,'avatarMode'))) { setEditing(undefined); setNotice('头像已保存。'); }
          return { ok: true, state:next };
        } catch { return { ok: false,reason:abort.signal.aborted?'profile-timeout':undefined }; }
        finally { clearTimeout(timeout);saving.current = false; if (live.current) setBusy(false); }
      };
      const save = ({ avatar }) => editing ? persist({ avatar }, editing.revision) : Promise.resolve({ ok: false });
      const mode = userAvatarMode(value);
      const accountUrl = useAccountAvatar(visible && !!value && mode === 'account');
      const changeMode = async (avatarMode) => {
        const result = await persist({ avatarMode }, state.current.revision);
        if (live.current && !result.ok) setNotice(result.reason === 'avatar-conflict'
          ? '外观已在别处更新，请核对当前选择后再试。' : '显示方式未保存，原设置仍保留，请重试。');
      };
      const changeGender = async (userGender) => {
        const result = await persist({ userGender }, state.current.revision);
        if (live.current) setNotice(result.ok ? '性别设置已保存，只影响之后的聊天回复。' : result.reason === 'avatar-conflict'
          ? '个人资料已在别处更新，请核对当前性别选择后重试。' : '未能确认性别设置已保存，请核对后重试。');
      };
      const [pendingReportAddress,setPendingReportAddress]=React.useState(null);
      const changeReportAddress=async reportAddress=>{
        setPendingReportAddress(reportAddress);
        const result=await persist({reportAddress},state.current.revision);
        if(live.current){setPendingReportAddress(null);setNotice(result.ok?'汇报称呼设置已保存。':result.reason==='avatar-conflict'?'个人资料已在别处更新，请核对汇报称呼选项后重试。':'设置未保存，请核对当前选择后重试。');}
      };
      const confirmedAddress=typeof value?.userAddress==='string'?value.userAddress:'',address=addressDraft?.text??confirmedAddress,
        addressError=userAddressProblem(address),addressDirty=address!==confirmedAddress;
      const editAddress=text=>{
        const next={text,version:++chatUserAddressDraftVersion};
        chatUserAddressState.draft=next;chatUserAddressState.notice='';notifyUserAddress();
      };
      const saveAddress=async()=>{
        if(!value||busy||chatUserAddressState.saving||editing||addressError||!addressDirty)return;
        const sent=addressDraft??{text:address,version:++chatUserAddressDraftVersion};chatUserAddressState.saving=true;notifyUserAddress();
        try{const result=await persist({userAddress:address},state.current.revision);
          if(result.ok){
            if(chatUserAddressState.draft?.version===sent.version)chatUserAddressState.draft=null;
            chatUserAddressState.notice=chatUserAddressState.draft?'上次称呼已保存，当前输入尚未保存。':'称呼已保存。';
          }else chatUserAddressState.notice=result.reason==='avatar-conflict'
            ?'个人资料已在别处更新，输入仍保留。请核对后重试保存。':result.reason==='profile-timeout'
              ?'未能确认保存，输入已保留。请核对后重试。':'称呼未能保存，输入仍保留，可以重试。';
        }finally{chatUserAddressState.saving=false;notifyUserAddress();}
      };
      return h('div', { 'data-persona-shell': 'user-profile', style: {
        '--dsh-persona-accent': 'var(--dsw-alias-brand-primary,#3976c3)', '--dsh-persona-border': 'var(--dsw-alias-border-l1,#d8dfe7)',
        '--dsh-persona-bg': 'var(--dsw-alias-bg-layer-1,#fff)', '--dsh-persona-soft': 'var(--dsw-alias-bg-layer-2,#f5f7fa)',
        '--dsh-persona-text': 'var(--dsw-alias-label-primary,#203044)', '--dsh-persona-muted': 'var(--dsw-alias-label-secondary,#607080)',
      } }, h('style', null, SETTINGS_CSS),
        h('div', { className: 'dsh-persona-memory-footer' }, h('strong', null, '我的资料'),
          onClose ? h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: onClose }, '收起外观') : null),
        h('label',{style:{...fieldStyle,marginTop:'14px'}},h('span',{style:labelStyle},'角色怎么称呼你'),
          h('input',{type:'text',style:inputStyle,'aria-label':'角色怎么称呼你',placeholder:'不指定，按人设自然称呼',value:address,
            'aria-invalid':!!addressError,disabled:!value,onChange:event=>editAddress(event.target.value)})),
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'12px',marginTop:'8px'}},
          h('span',{style:hintStyle},Array.from(address.trim()).length+'/40'),h('button',{type:'button',style:toggleStyle,'aria-label':'保存称呼',
            disabled:!value||busy||addressSaving||!!editing||!!addressError||!addressDirty,onClick:()=>void saveAddress()},addressSaving?'保存中…':'保存称呼')),
        h('label',{style:{display:'flex',alignItems:'center',gap:'8px',margin:'0 0 14px',fontSize:'13px',cursor:'pointer'}},h('input',{type:'checkbox',style:{margin:0,accentColor:'var(--chat-brand,var(--dsw-alias-brand-primary))'},checked:pendingReportAddress??(value?.reportAddress===true),disabled:!value||busy||addressSaving||!!editing,
          onChange:event=>void changeReportAddress(event.target.checked)}),'工作汇报也使用这个称呼'),
        (pendingReportAddress??value?.reportAddress)&&(addressDirty||!confirmedAddress)?h('p',{style:hintStyle},'保存称呼后，新的工作汇报会使用它。'):null,
        h('p',{style:hintStyle,role:'status','aria-live':'polite'},addressError||addressNotice),
        h('label',{style:{...fieldStyle,marginTop:'14px'}},h('span',{style:labelStyle},'你的性别（聊天室）'),
          h('select',{style:inputStyle,'aria-label':'你的性别（聊天室）',value:value?.userGender??'unset',disabled:!value||busy||addressSaving||!!editing,
            onChange:event=>void changeGender(event.target.value)},
            h('option',{value:'unset'},'不指定'),h('option',{value:'female'},'女性'),h('option',{value:'male'},'男性'),h('option',{value:'none'},'无性别'))),
        h('p',{style:hintStyle},'可选，默认不指定；不指定表示不提供性别，不等于无性别。所有聊天室共用，不改工作汇报或长期记忆。默认不因性别差异拉开距离；设为男性时，女性人格会更克制，不主动肢体接触，收到你的邀请也保留分寸。女性或不指定时按性格自然相处；性别不代表同意接触。'),
        h('strong',{style:{display:'block',marginTop:'18px',marginBottom:'8px'}},'我的头像'),
        h('p', { style: hintStyle }, '默认跟随 DSH 账号头像。没有头像或加载失败时，只显示你的消息气泡。'),
        h('label', { style: { ...fieldStyle, marginTop: '14px' } }, h('span', { style: labelStyle }, '用户头像显示'),
          h('select', { style: inputStyle, 'aria-label': '用户头像显示', value: mode, disabled: !value || busy || !!editing,
            onChange: (event) => { void changeMode(event.target.value); } },
            h('option', { value: 'account' }, '跟随账号头像'), h('option', { value: 'custom', disabled: !value?.avatar }, '使用自定义头像'),
            h('option', { value: 'hidden' }, '不显示头像'))),
        editing ? h(PersonaAvatarEditor, { user: true, preset: { id: 'user', name: '你', avatar: editing.avatar }, busy, onSave: save,
          onClose: () => { setEditing(undefined); setNotice(''); } })
          : h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' } },
            h(UserChatAvatar, { profile: value, accountUrl, className: 'dsh-persona-preset-avatar' }),
            h('button', { type: 'button', style: toggleStyle, disabled: !value || busy, onClick: () => setEditing(value) }, '修改我的头像'),
            h('button', { type: 'button', style: toggleStyle, disabled: busy, onClick: () => { void refresh(); void accountAvatarSource.refresh(); } }, '刷新头像')),
        !editing ? h('p', { style: hintStyle }, mode === 'hidden' ? '用户侧只显示消息气泡；已上传的图片仍保留。'
          : mode === 'account' ? accountUrl ? '使用当前 DSH 账号头像，不保存账号资料。' : '未获取到账号头像时，用户侧只显示消息气泡。'
            : '使用已上传的自定义图片；只保存取景后的图片，不发送给模型。') : null,
        h('p', { style: hintStyle, role: 'status' }, notice),
        notice==='个人资料暂时无法读取，可以刷新重试。'?h('button',{type:'button',style:toggleStyle,disabled:busy,onClick:()=>void refresh()},'重新读取个人资料'):null);
    }

    /** A visible model selector owns its catalogue request and retires it on hide/change. */
    function useModelCatalogue(provider, visible, retry = 0) {
      const [state, setState] = React.useState({ provider: null, models: [], failed: false });
      React.useEffect(() => {
        if (!visible || !provider) return;
        let live = true;
        const abort = new AbortController();
        const fail = () => { if (live) setState({ provider, models: [], failed: true }); };
        const timeout = setTimeout(() => { abort.abort(); fail(); }, 10000);
        setState({ provider, models: [], failed: false });
        void (async () => {
          try {
            const response = await fetch(ROUTE + '/models?provider=' + encodeURIComponent(provider), { signal: abort.signal });
            if (!response.ok) throw Error('models-unavailable');
            const value = await response.json();
            if (value.error || !Array.isArray(value.models)) throw Error('models-unavailable');
            if (live && !abort.signal.aborted) setState({ provider, models: value.models, failed: false });
          } catch { fail(); }
          finally { clearTimeout(timeout); }
        })();
        return () => { live = false; clearTimeout(timeout); abort.abort(); };
      }, [provider, visible, retry]);
      return provider && state.provider === provider ? state : { models: [], failed: false };
    }

    let nextSettingsId = 0;
    function SettingsSection() {
      const [activeTab, setActiveTab] = React.useState('persona');
      const [appearanceVisited,setAppearanceVisited]=React.useState(false);
      React.useEffect(()=>{if(activeTab==='appearance')setAppearanceVisited(true);},[activeTab]);
      const tabsId = React.useRef(null);
      if (tabsId.current === null) tabsId.current = 'dsh-persona-settings-' + (++nextSettingsId);
      const [settings, setSettings] = React.useState(undefined);
      const [memoryImportRevision,setMemoryImportRevision]=React.useState(0);
      const settingsRef = React.useRef(undefined);
      const [packDrafts, setPackDrafts] = React.useState({});
      const draftsRef = React.useRef({ values: {}, versions: {}, revision: 0 });
      const writes = React.useRef(Promise.resolve());
      const editorGeneration = React.useRef(0);
      const editorScope = editorGeneration.current;
      const [presetBusy, setPresetBusy] = React.useState(false);
      const presetBusyRef = React.useRef(false);
      const presetLoadRevision = React.useRef(0);
      const statusTimer = React.useRef(undefined);
      const mounted = React.useRef(true);
      const [rendererState, setRendererState] = React.useState(chatRendererState);
      React.useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; clearTimeout(statusTimer.current); };
      }, []);
      React.useEffect(() => {
        const listener = () => setRendererState(chatRendererState);
        rendererListeners.add(listener);
        listener();
        return () => rendererListeners.delete(listener);
      }, []);
      const [providers, setProviders] = React.useState([]);
      const [providersFailed,setProvidersFailed]=React.useState(false),[catalogueRetry,setCatalogueRetry]=React.useState(0);
      const { models, failed: modelsFailed } = useModelCatalogue(settings?.provider, activeTab === 'advanced', catalogueRetry);
      const { models: precisionModels, failed: precisionModelsFailed } = useModelCatalogue(settings?.precisionProvider, activeTab === 'advanced', catalogueRetry);
      const {models:supportModels,failed:supportModelsFailed}=useModelCatalogue(settings?.chatDeepReasoningProvider,activeTab==='chat'&&settings?.chatDeepReasoningEnabled===true&&!!settings?.chatDeepReasoningProvider,catalogueRetry);
      const { models: chatModels, failed: chatModelsFailed } = useModelCatalogue(settings?.chatProvider, activeTab === 'chat', catalogueRetry);
      const { models: visualizationModels, failed: visualizationModelsFailed } = useModelCatalogue(settings?.visualizationProvider, activeTab === 'advanced', catalogueRetry);
      const [status, setStatus] = React.useState('');
      const [failedSettingsSave, setFailedSettingsSave] = React.useState(false);
      const [reviewThresholdDraft, setReviewThresholdDraft] = React.useState(undefined);
      const [progressMinutesDraft, setProgressMinutesDraft] = React.useState(undefined);
      const [notificationIssue, setNotificationIssue] = React.useState('');
      const [notificationBusy, setNotificationBusy] = React.useState(false);
      const [notificationReceipt, setNotificationReceipt] = React.useState(lastCompletionReceipt);
      React.useEffect(() => {
        receiptListeners.add(setNotificationReceipt);
        setNotificationReceipt(lastCompletionReceipt);
        return () => { receiptListeners.delete(setNotificationReceipt); };
      }, []);
      /** What long-term memory currently claims, so it can be inspected. */
      const [memoryLines, setMemoryLines] = React.useState([]);
      const [memoryStats, setMemoryStats] = React.useState(undefined);

      /** Named persona presets, plus the free-form prompt used to generate one. */
      const [presets, setPresets] = React.useState([]);
      const [{ id: activePresetId, trialKey }, setActivePreset] = React.useState({ id: '', trialKey: 0 });
      const [activePresetName, setActivePresetName] = React.useState('');
      const [personaPrompt, setPersonaPrompt] = React.useState('');
      const [generating, setGenerating] = React.useState(false);
      const [generated, setGenerated] = React.useState(undefined);
      const [generatedSource, setGeneratedSource] = React.useState('');
      const [generatedReviewOpen, setGeneratedReviewOpen] = React.useState(false);
      const generatedReview = React.useRef(null), generatedReviewReturn = React.useRef(null), generateButton = React.useRef(null);
      React.useEffect(() => {
        if (generatedReviewOpen) {
          generatedReview.current?.focus({ preventScroll: true });
          generatedReview.current?.scrollIntoView?.({ block: 'nearest' });
        }
      }, [generatedReviewOpen]);
      const generatingRef = React.useRef(false);
      const [presetStatus, setPresetStatus] = React.useState('');
      /** Name the user chose for a freshly generated preset. */
      const [generatedName, setGeneratedName] = React.useState('');
      /** Preset id being renamed, if the inline editor is open. */
      const [renaming, setRenaming] = React.useState(undefined);
      const [renameValue, setRenameValue] = React.useState('');
      const [editingAvatar, setEditingAvatar] = React.useState(undefined);

      // Keep writes in user order; card drafts remain separate from server snapshots.
      const queueWrite = (write) => {
        const task = writes.current.then(write, write);
        writes.current = task.catch(() => {});
        return task;
      };
      const acceptSettings = (value) => { settingsRef.current = value; setSettings(value); };
      const showStatus = (value, temporary = false) => {
        if (!mounted.current) return;
        clearTimeout(statusTimer.current);
        setStatus(value);
        if (temporary) statusTimer.current = setTimeout(() => setStatus(''), 1500);
      };
      const setDraft = (field, value) => {
        if (presetBusyRef.current || editorGeneration.current !== editorScope) return false;
        const draft = draftsRef.current;
        const revision = draft.revision + 1;
        draftsRef.current = { values: { ...draft.values, [field]: value },
          versions: { ...draft.versions, [field]: revision }, revision };
        setPackDrafts(draftsRef.current.values);
        return true;
      };

      const catalogueVisible = !!settings && (activeTab === 'chat' || activeTab === 'advanced');
      React.useEffect(() => {
        if (!catalogueVisible) return;
        let cancelled = false;
        const abort=new AbortController(),timeout=setTimeout(()=>{abort.abort();if(!cancelled)setProvidersFailed(true);},10000);setProvidersFailed(false);
        (async () => {
          try {
            const response = await fetch(`${ROUTE}/models`,{signal:abort.signal});
            if (!response.ok) throw Error('models-unavailable');
            const value = await response.json();
            if(value.error||!Array.isArray(value.providers))throw Error('models-unavailable');
            if (!cancelled && !abort.signal.aborted) setProviders(value.providers);
          } catch { if(!cancelled)setProvidersFailed(true); }
          finally{clearTimeout(timeout);}
        })();
        return () => { cancelled = true;clearTimeout(timeout);abort.abort(); };
      }, [catalogueVisible,catalogueRetry]);

      // Presets load once, and again whenever a preset operation returns a new
      // list: the host is the source of truth, the page only mirrors it.
      /**
       * Mirror the host's preset state.
       *
       * Takes the whole payload, not just the array. The active name and id move
       * whenever a preset is applied, renamed, deleted or saved, and updating the
       * list without them left the page showing the previous selection — so
       * 「启用」 looked like it did nothing until a reload.
       * @param {{ presets?: unknown, active?: unknown }} [payload]
       */
      const refreshPresets = async (payload, editedBuiltinId) => {
        let value = payload;
        if (value === undefined) {
          const revision = presetLoadRevision.current;
          try {
            const response = await fetch(`${ROUTE}/presets`);
            if (!response.ok) return;
            value = await response.json();
            if (revision !== presetLoadRevision.current) return;
          } catch {
            return;
          }
        } else presetLoadRevision.current += 1;
        const list = Array.isArray(value?.presets) ? value.presets : [];
        setPresets(list);
        const activeName = typeof value?.active === 'string' ? value.active : '';
        setActivePresetName(activeName);
        const match = list.find((preset) => preset.name === activeName);
        const id = match?.id ?? '';
        setActivePreset(previous => {
          if (id === previous.id) return previous;
          // An inline edit can give the current card a new id while the same trial is being composed.
          const keepTrial = previous.id === editedBuiltinId && match?.builtin === false;
          return { id, trialKey: keepTrial ? previous.trialKey : previous.trialKey + 1 };
        });
      };

      React.useEffect(() => { void refreshPresets(); }, []);

      const presetAction = (body) => {
        if (presetBusyRef.current) return Promise.resolve({ ok: false, reason: 'preset-change-pending' });
        presetBusyRef.current = true;
        setPresetBusy(true);
        editorGeneration.current += 1;
        const builtinAvatarOnly = body.action === 'avatar' && presets.some(preset => preset.id === body.id && preset.builtin);
        const replacesCard = body.action === 'apply' || body.action === 'save' || (body.action === 'avatar' && !builtinAvatarOnly)
          || (body.action === 'delete' && body.id === activePresetId);
        return queueWrite(async () => {
          try {
            // A failed blur save must not disappear when another card is selected.
            const changes = draftChanges();
            let requestBody = body;
            if (replacesCard && changes.length > 0) {
              const saved = await persistPackChanges(changes);
              if (!saved?.settings) {
                setPresetStatus(body.action === 'avatar' ? '保存头像前，人格修改未能保存，请重试。' : '切换前保存人格修改失败，请重试。');
                return { ok: false, reason: 'unsaved-persona-edits' };
              }
              if (body.action === 'avatar' && body.id === activePresetId) {
                const current = saved.presets?.find((p) => p.name === saved.settings.presetName);
                if (current && current.id !== body.id) requestBody = { ...body, id: current.id, expectedAvatar: current.avatar ?? null };
              }
            }
            const result = await postPreset(requestBody);
            if (result?.ok === true) {
              await refreshPresets({ presets: result.presets, active: result.active });
              if (result.settings !== undefined) acceptSettings(result.settings);
              setPresetStatus('');
              if (body.action === 'avatar') for (const update of chatUpdates) update(body.id);
            } else {
              setPresetStatus(body.action === 'avatar'
                ? result?.reason === 'avatar-conflict' ? '头像已在别处更新，请取消后重新打开。已选图片仍保留。' : '头像保存未完成，已选图片与取景仍保留，可以重试。'
                : `失败：${result?.reason ?? '未知原因'}`);
            }
            return result;
          } finally {
            presetBusyRef.current = false;
            setPresetBusy(false);
          }
        });
      };

      const returnFromGeneratedReview = (removed = false) => {
        const target = generatedReviewReturn.current;
        if (!removed && target?.isConnected) target.focus();
        else if (removed) generateButton.current?.closest('[data-settings-fold="create-persona"]')?.querySelector('summary')?.focus();
        else generateButton.current?.focus();
      };
      const closeGeneratedReview = () => {
        if (generatingRef.current || presetBusyRef.current) return;
        setGeneratedReviewOpen(false);
        returnFromGeneratedReview();
      };
      const generatePreset = async (event) => {
        if (generatingRef.current || presetBusyRef.current) return;
        generatedReviewReturn.current = event?.currentTarget ?? generateButton.current;
        generatingRef.current = true;
        const prompt = personaPrompt;
        setGenerating(true);
        setPresetStatus('正在读取人设…');
        const result = await postPreset({ action: 'generate', prompt });
        generatingRef.current = false;
        setGenerating(false);
        if (result?.ok === true) {
          setGenerated(result.preset);
          setGeneratedSource(prompt);
          // Seeded from the generated suggestion, but editable: it is a starting
          // point, not the user's decision.
          setGeneratedName(result.preset?.name ?? '');
          setGeneratedReviewOpen(true);
          setPresetStatus('已生成，确认后保存');
        } else {
          setPresetStatus(typeof result?.reason === 'string' && result.reason.startsWith('generation-')
            ? '模型返回的结构或多轮示例不完整，未采用。输入和已有预览已保留，可调整后重新生成。'
            : `生成失败：${result?.reason ?? '未知原因'}`);
        }
      };

      const startRename = (preset) => {
        setRenaming(preset.id);
        setRenameValue(preset.name);
      };

      const commitRename = async () => {
        const name = renameValue.trim();
        if (renaming === undefined || name === '') return;
        const result = await presetAction({ action: 'rename', id: renaming, name });
        if (result?.ok === true) {
          setRenaming(undefined);
          setRenameValue('');
        }
      };

      const pack = settings?.pack;

      const writeSettings = async (patch) => {
        showStatus('正在保存…');
        const result = await postSettings(patch);
        if (result?.settings !== undefined) {
          setFailedSettingsSave(false);
          acceptSettings(result.settings);
          // Saving can change the learned profile (a clear resets it), so the
          // memory panel refreshes from the same response rather than going stale.
          if (Array.isArray(result.memory)) setMemoryLines(result.memory);
          if (result.memoryStats !== undefined) setMemoryStats(result.memoryStats);
          // Editing the card writes back into a preset — or forks one from the
          // builtin — so the list and the selection both move with it.
          if (Array.isArray(result.presets)) {
            const editedBuiltinId = patch.pack && presets.find(p => p.id === activePresetId && p.builtin)?.id;
            await refreshPresets({ presets: result.presets, active: result.settings.presetName }, editedBuiltinId);
          }
          showStatus(result.settingsPersistence === 'pending' ? '当前已生效，存储尚未就绪。'
            : result.settingsPersistence === 'memory-only' ? '仅本次生效，当前没有可用存储。' : '已保存',
            result.settingsPersistence !== 'pending' && result.settingsPersistence !== 'memory-only');
        } else {
          if (result?.error === 'settings-save-failed' && result.appliedSettings) {
            acceptSettings(result.appliedSettings);
            setFailedSettingsSave(true);
            showStatus('当前已生效，但保存失败。');
          } else showStatus('保存失败，请重试');
        }
        // Reset only when the Host actually applied an opt-out. On a rejected
        // write the last receipt, pending claim and active mode remain valid.
        const applied = result?.settings ?? result?.appliedSettings;
        if ((patch.completionNotifications === false && applied?.completionNotifications === false)
          || (patch.completionNotificationMode === 'preset' && applied?.completionNotificationMode === 'preset'))
          resetCompletionNotices();
        return result;
      };
      const save = (patch) => queueWrite(() => writeSettings(patch));
      const draftChanges = () => Object.entries(draftsRef.current.values)
        .map(([field, value]) => ({ field, value, version: draftsRef.current.versions[field] }));
      const persistPackChanges = async (changes,previewOnly=false) => {
        const ordered = [...changes].sort((a, b) => a.version - b.version);
        for (const change of ordered) if (change.field === 'chatVoice') {
          const lines = change.value.split('\n').filter(line => line.trim() !== '');
          if (lines.length > 8 || lines.some(line => line.length > 400)) {
            showStatus('聊天室语气最多8条，每条400字；请缩短后保存。');
            return { error: 'chat-voice-too-long' };
          }
        }
        const nextPack = { ...settingsRef.current?.pack };
        for (const { field, value } of ordered) {
          if (field === 'subagent') nextPack.address = { ...nextPack.address, subagent: value };
          else if (field === 'narrationMode') nextPack.narration = { ...nextPack.narration, mode: value };
          else if (field === 'selfReference') nextPack.narration = { ...nextPack.narration, selfReference: value };
          else if (field === 'selfAliases') {
            const aliases=[...new Set(value.split(/[,，、]/u).map(s=>s.trim()).filter(Boolean))];
            if (aliases.length>3 || aliases.some(s=>[...s].length>8)) {showStatus('其他自称最多 3 个，每个最多 8 字。');return {error:'invalid-self-aliases'};}
            nextPack.narration={...nextPack.narration,selfAliases:aliases};
          }
          else if (field === 'narrationAssistant') nextPack.narration = { ...nextPack.narration, assistant: value };
          else if (field === 'chatVoice') nextPack.chat = { ...(nextPack.chat ?? { samples: [] }), voice: value.split('\n').filter(line => line.trim() !== '') };
          else if (field === 'chatGender') nextPack.chat = { ...(nextPack.chat ?? {}), gender: value };
          else if (field === 'chatSource' && nextPack.chat?.source) {
            const effectiveVoice = nextPack.chat.voice ?? (nextPack.voice ?? []).filter(line => line.trim());
            if (value === 'use' && !chatSourceCanBind(nextPack.identity, effectiveVoice)) {
              const draft = draftsRef.current;
              if (!previewOnly && draft.versions.chatSource === changes.find(change => change.field === 'chatSource')?.version) {
                const values = { ...draft.values }, versions = { ...draft.versions };
                delete values.chatSource; delete versions.chatSource;
                draftsRef.current = { ...draft, values, versions }; setPackDrafts(values);
              }
              showStatus('当前身份或聊天语气超出原始参考的绑定范围，未启用，原文仍保留。');
              return { error: 'chat-source-binding-limit' };
            }
            nextPack.chat = { ...nextPack.chat, source: { ...nextPack.chat.source, enabled: value === 'use',
              ...(value === 'use' ? { identity: nextPack.identity.trim(), voice: [...effectiveVoice] } : {}) } };
          }
          else if (field === 'chatReset') {
            const gender = nextPack.chat?.gender;
            if (gender !== undefined) nextPack.chat = { gender };
            else delete nextPack.chat;
          }
          else nextPack[field] = field === 'identity' ? value : value.split('\n').filter((line) => line.trim() !== '');
        }
        if (previewOnly) return {pack:nextPack};
        const result = await writeSettings({ pack: nextPack });
        if (result?.settings !== undefined) {
          const draft = draftsRef.current;
          const values = { ...draft.values };
          const versions = { ...draft.versions };
          for (const { field, version } of changes) if (versions[field] === version) {
            delete values[field]; delete versions[field];
          }
          const resetVersion = Math.max(-1, ...changes.filter(change => change.field === 'chatReset').map(change => change.version));
          if (versions.chatVoice !== undefined && versions.chatVoice <= resetVersion) {
            delete values.chatVoice; delete versions.chatVoice;
          }
          draftsRef.current = { ...draft, values, versions };
          setPackDrafts(values);
        }
        return result;
      };
      const savePackField = (field, value) => {
        if (!setDraft(field, value)) return Promise.resolve();
        const change = { field, value, version: draftsRef.current.versions[field] };
        return queueWrite(() => persistPackChanges([change]));
      };
      const draftValue = (field, value) => Object.hasOwn(packDrafts, field) ? packDrafts[field] : value;

      if (settings === undefined) {
        return h('div', null,
          h('h2', { style: sectionTitleStyle }, '人格套壳'),
          h(LoadSettings, {
            onLoaded: (value) => {
              acceptSettings(value.settings);
              setMemoryLines(Array.isArray(value.memory) ? value.memory : []);
              setMemoryStats(value.memoryStats);
            },
          }),
        );
      }

      const colloquialControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('label', { style: toggleRowStyle },
            h('input', { type: 'checkbox', checked: settings.colloquialReports !== false,
              'aria-describedby': tabsId.current + '-colloquial-hint',
              onChange: (event) => save({ colloquialReports: event.target.checked }) }),
            h('span', { style: labelStyle }, '口语化转述')),
          h('span', { id: tabsId.current + '-colloquial-hint', style: hintStyle },
            '把书面说明讲得顺口一些，事实、条件和风险完整保留。关闭后更贴近原文句式。'));
      const processControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('label', { style: toggleRowStyle },
            h('input', {
              type: 'checkbox',
              checked: settings?.includeToolSteps !== false,
              disabled: settings.trigger === 'report',
              'aria-describedby': tabsId.current + '-process-scope-hint',
              onChange: (event) => save({ includeToolSteps: event.target.checked }),
            }),
            h('span', { style: labelStyle }, '同时改写阶段性输出'),
          ),
          h('span', { style: hintStyle, id: tabsId.current + '-process-scope-hint' },
            settings.trigger === 'report' ? '仅最终汇报不使用以下过程选项，原选择已保留；独立设为全部汇报的会话仍沿用这些选择。'
              : '让带工具调用的阶段汇报也使用当前人格。',
          ),
          h('label', { style: { ...toggleRowStyle, marginTop: '10px' } },
            h('input', { type: 'checkbox', checked: settings?.processToolUsage === true,
              disabled: settings.trigger === 'report' || settings?.includeToolSteps === false,
              'aria-describedby': tabsId.current + '-process-scope-hint',
              onChange: (event) => save({ processToolUsage: event.target.checked }) }),
            h('span', { style: labelStyle }, '允许过程转述参考运行信息'),
          ),
          h('span', { style: hintStyle },
            '将本段工作的分类统计随转述请求一并提供，可补充一句运行情况。'),
        );
      const permission = notificationPermission();
      async function updateNotification(checked, localOnly = false) {
        setNotificationBusy(true);
        setNotificationIssue('');
        try {
          if (checked && notificationPermission() !== 'granted') {
            if (notificationPermission() !== 'default' || await window.Notification.requestPermission() !== 'granted') {
              if (mounted.current) setNotificationIssue('未获通知权限，请在系统或浏览器设置中允许通知。');
              return;
            }
            if (!mounted.current) return;
          }
          if (localOnly) return;
          await save({ completionNotifications: checked });
        } catch {
          if (mounted.current) setNotificationIssue('无法更新通知设置，请检查通知权限后重试。');
        } finally {
          if (mounted.current) setNotificationBusy(false);
        }
      }
      async function updateNotificationMode(mode) {
        setNotificationBusy(true);
        setNotificationIssue('');
        try { await save({ completionNotificationMode: mode }); }
        finally { if (mounted.current) setNotificationBusy(false); }
      }
      const summaryMode = settings.completionNotificationMode === 'brief';
      const notificationHint = tabsId.current + '-notification-hint';
      const notificationControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
        h('label', { style: toggleRowStyle },
          h('input', { type: 'checkbox', checked: settings.completionNotifications === true,
            disabled: notificationBusy || (permission === 'unsupported' && settings.completionNotifications !== true),
            onChange: event => updateNotification(event.target.checked) }),
          h('span', { style: labelStyle }, '人格化任务完成通知')),
        h('span', { style: hintStyle }, '主会话收到最终汇报时，用当前人格发一条系统通知。'),
        settings.completionNotifications === true ? h('fieldset', {
          disabled: notificationBusy, style: { minWidth: 0, border: 0, margin: '4px 0 4px 23px', padding: 0 },
        },
          h('legend', { style: { ...labelStyle, padding: 0, marginBottom: '4px' } }, '通知文案'),
          ...[['preset', '预设短句', '随机选取，不调用模型'], ['brief', '模型概述', '最多额外调用 1 次，可能计费']].map(([mode, label, cost]) =>
            h('label', { key: mode, style: { ...toggleRowStyle, paddingBlock: '4px' } },
              h('input', { type: 'radio', name: tabsId.current + '-notification-mode', value: mode,
                checked: mode === (summaryMode ? 'brief' : 'preset'), 'aria-describedby': notificationHint,
                onChange: () => updateNotificationMode(mode) }),
              h('span', null, label, h('span', { style: hintStyle }, ' · ' + cost)))),
          h('div', { style: { ...hintStyle, marginTop: '4px' }, id: notificationHint },
            '模型概述会把定稿中筛选的短句（最多 180 字）和语气提示交给转述模型。短回复可能全部入选，锁屏可能显示工作细节。',
            h('div', null, '最多等 5 秒，超时或文案不合适会改用预设。已发出的请求仍可能计费。'),
            summaryMode ? '关闭通知后恢复预设。' : ''),
          summaryMode && notificationReceipt ? h('div', { role: 'status', style: { ...labelStyle, marginTop: '6px' } }, notificationReceipt) : null,
          h('details', { style: { ...hintStyle, marginTop: '6px' } },
            h('summary', { style: { cursor: 'pointer' } }, '如何核对通知用量'),
            '各端共享此设置。会尝试跳过代码、路径和敏感信息，过滤可能有遗漏。没有合适的内容时不调用模型。生成时优先关闭思考，不支持时使用最低档或提供方默认值。'
              + '在「用量 → 模型明细」中展开转述模型，查看「任务完成通知」。实际费用以提供方账单为准。')) : null,
        settings.completionNotifications === true && permission === 'default' ? h('button', {type:'button', disabled:notificationBusy,
          onClick:()=>updateNotification(true,true)}, '允许本机通知') : null,
        notificationIssue || permission !== 'granted' ? h('span', { role: 'status', style: hintStyle }, notificationIssue ||
          (permission === 'unsupported' ? '当前客户端不支持系统通知。' : permission === 'denied'
            ? '通知权限已关闭，请在系统或浏览器设置中允许通知。' : '开启时需要允许系统通知。')) : null);
      const quietControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('label', { style: toggleRowStyle },
            h('input', { type: 'checkbox', checked: settings.progressNotices === true,
              onChange: (event) => save({ progressNotices: event.target.checked }) }),
            h('span', { style: labelStyle }, '静默状态播报'),
          ),
          h('span', { style: hintStyle },
            '等待较久时听到一句状态播报。可选，会额外调用模型。'),
          h('label', { hidden: settings.progressNotices !== true, style: { ...toggleRowStyle, display: settings.progressNotices === true ? 'flex' : 'none', marginTop: '8px', flexWrap: 'wrap' } },
            h('span', { style: labelStyle }, '静默多久后播报（分钟）'),
            h('input', { type: 'number', min: 1, max: 60, step: 1, style: { ...inputStyle, width: '76px' },
              disabled: settings.progressNotices !== true,
              value: progressMinutesDraft ?? settings.progressMinutes ?? 5,
              onChange: (event) => setProgressMinutesDraft(event.target.value),
              onBlur: async (event) => {
                const value = Number(event.target.value);
                if (Number.isInteger(value) && value >= 1 && value <= 60 && value !== settings.progressMinutes) {
                  await save({ progressMinutes: value });
                }
                setProgressMinutesDraft(undefined);
              },
              onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur(); },
            }),
          ),
        );
      const reviewControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('label', { style: toggleRowStyle },
            h('input', {
              type: 'checkbox',
              checked: settings.reviewHints !== false,
              onChange: (event) => save({ reviewHints: event.target.checked }),
            }),
            h('span', { style: labelStyle }, '改写变化提示'),
          ),
          h('span', { style: hintStyle },
            '措辞变化较大，或检测到数字、局部否定变化时显示 ※，方便对照原文。只在本地检查，不增加模型调用。')
        );
      const thresholdControls = h('details', { style: { marginTop: '6px' } },
            h('summary', { style: { ...hintStyle, cursor: 'pointer' } }, '调整变化提示阈值'),
            h('label', { style: { ...toggleRowStyle, marginTop: '6px' } },
              h('span', { style: labelStyle }, `措辞变化阈值：${Math.round((reviewThresholdDraft ?? settings.reviewThreshold ?? 0.55) * 100)}/100`),
              h('input', {
                type: 'range', min: 0, max: 1, step: 0.05,
                'aria-label': '措辞变化提示阈值',
                value: reviewThresholdDraft ?? settings.reviewThreshold ?? 0.55,
                disabled: settings.reviewHints === false,
                onChange: (event) => setReviewThresholdDraft(Number(event.target.value)),
                // Commit once on blur, not one network request per slider tick.
                onBlur: async (event) => {
                  const value = Number(event.target.value);
                  if (value !== settings.reviewThreshold) await save({ reviewThreshold: value });
                  setReviewThresholdDraft(undefined);
                },
                onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur(); },
              })),
            h('span', { style: hintStyle },
              '默认 55；越低越容易提示，移开焦点后保存。低于阈值不显示；关键表达变化只作解释，不绕过阈值。'
              + '修改只影响已有评估的显示，不重新改写；旧记录不补算。'),
          );
      const subagentControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('span', { style: { ...labelStyle, marginBottom: '2px' } }, '子代理会话'),
          h('label', { style: toggleRowStyle },
            h('input', {
              type: 'checkbox',
              checked: settings?.subagentSteps === true,
              onChange: (event) => save({ subagentSteps: event.target.checked }),
            }),
            h('span', { style: labelStyle }, '改写子代理的过程输出'),
          ),
          h('span', { style: hintStyle }, '子代理的中间步骤基本没人看，默认不改写。'),
          h('label', { style: { ...toggleRowStyle, marginTop: '6px' } },
            h('input', {
              type: 'checkbox',
              checked: settings?.subagentReports === true,
              onChange: (event) => save({ subagentReports: event.target.checked }),
            }),
            h('span', { style: labelStyle }, '改写子代理的结论输出'),
          ),
          h('span', { style: hintStyle }, '子代理的最终答复；如果会转述给你，可以打开。'),
        );
      const personaControls = h('div', { className: 'dsh-persona-personas' },


          // Say where edits go before they are made: an edit to the builtin
          // forks a new preset, and that is surprising if it is not announced.


          presets && presets.length > 0
            ? h('div', { className: 'dsh-persona-preset-grid', 'data-many': presets.length > 5 },
              ...presets.map((preset) => h('div', {
                key: preset.id,
                className: 'dsh-persona-preset', 'data-preset-id': preset.id, 'data-active': preset.id === activePresetId,
              },
              preset.avatar ? h(PersonaAvatar, { src: preset.avatar, name: preset.name, id: preset.id, fallback: false,
                className: 'dsh-persona-preset-avatar' }) : null,
              h('span', {
                className: 'dsh-persona-preset-name',
                style: presetNameStyle,
              }, preset.name, h('small', { className: 'dsh-persona-preset-description' }, personaSummary(preset))),
              preset.builtin === true
                ? h('span', { className: 'dsh-persona-preset-tag' }, '内置')
                : null,
              h('div', { className: 'dsh-persona-preset-actions' },
                h('button', { type: 'button', style: toggleStyle, disabled: presetBusy,
                  'aria-label': '修改' + preset.name + '头像', onClick: () => setEditingAvatar(preset) }, '头像'),
                preset.id === activePresetId
                  ? h('span', { className: 'dsh-persona-selected-label' }, '已选择')
                  : h('button', {
                    type: 'button',
                    style: toggleStyle,
                    disabled: presetBusy,
                    onClick: () => presetAction({ action: 'apply', id: preset.id }),
                  }, '启用'),
                preset.builtin === true
                  ? null
                  : h('button', {
                    type: 'button',
                    style: toggleStyle,
                    disabled: presetBusy,
                    onClick: () => startRename(preset),
                  }, '改名'),
                preset.builtin === true
                  ? null
                  : h('button', {
                    type: 'button',
                    style: { ...toggleStyle, color: 'var(--dsw-alias-label-tertiary)' },
                    disabled: presetBusy,
                    onClick: () => presetAction({ action: 'delete', id: preset.id }),
                  }, '删除'),
              ))),
            )
            : null,

          editingAvatar ? h(PersonaAvatarEditor, { key: editingAvatar.id, preset: editingAvatar, busy: presetBusy,
            onClose: () => setEditingAvatar(undefined), onSave: async (body) => {
              const result = await presetAction(body); if (result?.ok === true && mounted.current) setEditingAvatar(undefined); return result;
            } }) : null,

          presets.some(p=>p.builtin&&p.character)?h('details',{className:'dsh-persona-character-guide',style:{marginTop:12}},
            h('summary',{style:{cursor:'pointer',fontSize:12,color:'var(--dsw-alias-label-secondary)'}},'内置人物关系'),
            h('p',{style:hintStyle},'大肥鱼和小肥鱼是姐妹。大家叫大肥龙「GPT」，叫 Gemini「猫猫」。这些是本插件的二创设定，自定义人格有自己的关系。'),
            h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,320px),1fr))',gap:10}},
              ...presets.filter(p=>p.builtin&&p.character).map(p=>h('article',{key:p.id,style:{border:'1px solid var(--dsw-alias-border-l1)',borderRadius:9,padding:'10px 12px'}},
                h('strong',{style:{fontSize:12}},p.name+' · '+p.character.genderLabel),
                h('p',{style:{...hintStyle,margin:'5px 0 8px'}},'称呼：'+p.character.preferredAddress.join('、')),
                ...p.character.relations.map(r=>h('p',{key:r.to,style:{...hintStyle,margin:'5px 0'}},
                  h('span',{style:{color:'var(--dsw-alias-label-primary)'}},'对'+r.address+'：'),r.dynamic)))))):null,

          // Inline rename: a dialog would be heavier than the operation, and the
          // page already has the preset in hand.
          renaming !== undefined
            ? h('div', { style: { ...presetPreviewStyle, display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              h('input', {
                style: { ...inputStyle, flex: 1 },
                value: renameValue,
                disabled: presetBusy,
                onChange: (event) => setRenameValue(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Enter') commitRename(); },
              }),
              h('button', { type: 'button', style: primaryButtonStyle, disabled: presetBusy, onClick: commitRename }, '保存'),
              h('button', {
                type: 'button',
                style: toggleStyle,
                onClick: () => { setRenaming(undefined); setRenameValue(''); },
              }, '取消'),
            )
            : null,
        );
      const chatSourceCanBind = (identity, voice) => typeof identity === 'string' && identity.trim() && identity.trim().length <= 4000
        && Array.isArray(voice) && voice.length <= 8 && voice.every(line => typeof line === 'string' && line.trim() && line.length <= 400);
      const chatSourceActive = (profile, identity, voice) => profile?.source?.enabled === true && profile.source.identity === identity?.trim()
        && Array.isArray(profile.source.voice) && profile.source.voice.length === (profile.voice ?? voice ?? []).length
        && profile.source.voice.every((line, index) => line === (profile.voice ?? voice ?? [])[index]);
      const sourcePreview = (profile, identity, voice) => profile?.source ? h('details', { style: { marginTop: '6px' } },
        h('summary', null, `原始人设参考（${chatSourceActive(profile, identity, voice) ? '用于聊天' : '未启用'}）`),
        h('p', { style: hintStyle }, '仅作虚构角色资料，当前身份、语气和用户本次原话优先；不是实际经历、长期记忆或工具权限，不提供给工作转述。'),
        h('div', { style: { ...memoryLineStyle, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, profile.source.text)) : null;
      const chatExamplesPreview = (profile) => h(React.Fragment, null,
        profile?.samples?.length ? h('details', { style: { marginTop: '6px' } }, h('summary', null, '聊天语气示例'),
          h('div', { style: { ...memoryLineStyle, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, profile.samples.join('\n\n'))) : null,
        ...[['dialogueExamples', '日常虚构示例'], ['workDialogueExamples', '工作讨论虚构示例']].map(([key, label]) =>
          Array.isArray(profile?.[key]) && profile[key].length ? h('details', { key, style: { marginTop: '6px' } },
            h('summary', null, label), ...profile[key].map((group, index) => h('div', { key: index,
              style: { ...memoryLineStyle, marginTop: '6px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
              (group.turns ?? []).map(turn => `${turn.speaker === 'self' ? '本人' : turn.speaker === 'user' ? '用户' : turn.speaker}：${turn.text}`).join('\n')))) : null));
      const editGenerated = (section, key, value) => setGenerated(current => current
        ? section ? { ...current, [section]: { ...current[section], [key]: value } } : { ...current, [key]: value } : current);
      const generatorControls = h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('span', { style: labelStyle }, '从人设提示词生成预设'),
          h('span', { style: hintStyle },
            '粘贴人设提示词，分别准备聊天和转述表达。先预览、改名，再保存启用；生成不会自动替换当前人格。',
          ),
          h('textarea', {
            style: { ...inputStyle, minHeight: '88px', resize: 'vertical' },
            'aria-label': '人设提示词', placeholder: '粘贴人设提示词…',
            value: personaPrompt,
            onChange: (event) => setPersonaPrompt(event.target.value),
          }),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '6px' } },
            h('button', {
              type: 'button',
              ref: generateButton,
              style: primaryButtonStyle,
              disabled: generating || presetBusy || personaPrompt.trim().length < 20,
              onClick: (event) => generatePreset(event),
            }, generating ? '生成中…' : '生成预设'),
            presetStatus !== '' ? h('span', { style: hintStyle }, presetStatus) : null,
          ),
          generated !== undefined
            ? h('details', { style: presetPreviewStyle, open: generatedReviewOpen,
              onToggle: event => { if (event.currentTarget.open !== generatedReviewOpen) setGeneratedReviewOpen(event.currentTarget.open); } },
              h('summary', { style: { ...labelStyle, cursor: 'pointer', overflowWrap: 'anywhere' },
                'aria-disabled': generating || presetBusy,
                onClick: event => {
                  if (generating || presetBusy) event.preventDefault();
                  else if (!generatedReviewOpen) generatedReviewReturn.current = event.currentTarget;
                } }, '核对生成结果（未保存）'),
              h('section', { ref: generatedReview, role: generatedReviewOpen ? 'dialog' : undefined,
                'aria-label': '核对生成的人格', 'aria-modal': false, tabIndex: -1,
                style: { maxHeight: 'min(72vh, 760px)', overflowY: 'auto', padding: '8px 2px 2px', outlineOffset: '2px' },
                onKeyDown: event => {
                  if (event.key === 'Escape' && !event.nativeEvent?.isComposing) {
                    event.preventDefault(); event.stopPropagation(); closeGeneratedReview();
                  }
                } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                h('strong', { style: labelStyle }, '保存前核对一下'),
                h('button', { type: 'button', style: toggleStyle, disabled: presetBusy || generating, onClick: closeGeneratedReview }, '稍后编辑')),
              h('p', { style: hintStyle }, '可以在这里修正身份、性别、称呼和转述关系。关闭后草稿仍保留；只有“保存并启用”才会采用。'),
              // The generated name is a suggestion, not a decision: the user
              // names their own presets.
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
                h('span', { style: labelStyle }, '名称'),
                h('input', {
                  style: { ...inputStyle, flex: 1 },
                  value: generatedName,
                  disabled: presetBusy || generating,
                  'aria-label': '新预设名称', placeholder: '给这个预设起个名字',
                  onChange: (event) => setGeneratedName(event.target.value),
                }),
              ),
              h('label', { style: fieldStyle }, h('span', { style: labelStyle }, '身份摘要（可修正）'),
                h('textarea', { style: { ...inputStyle, minHeight: '74px', resize: 'vertical' }, 'aria-label': '生成身份摘要',
                  value: generated.identity ?? '', disabled: presetBusy || generating, onChange: event => editGenerated(null, 'identity', event.target.value) })),
              h('label',{style:fieldStyle},h('span',{style:labelStyle},'人格性别（聊天室）'),
                h('select',{style:inputStyle,'aria-label':'生成人格性别（聊天室）',value:generated.chat?.gender??'unset',disabled:presetBusy||generating,
                  onChange:event=>editGenerated('chat','gender',event.target.value)},
                  h('option',{value:'unset'},'不指定'),h('option',{value:'female'},'女性'),h('option',{value:'male'},'男性'),h('option',{value:'none'},'无性别（如明确无性别的智能助手）'))),
              h('p', { style: hintStyle }, '不指定表示不作判断；无性别是明确设定，并非所有 AI 都无性别。男娘、假小子是表达风格，不能从气质、衣着或外形推定性别；请按原设或自行选择。'),
              h('label', { style: fieldStyle }, h('span', { style: labelStyle }, '发言关系'),
                h('select', { style: inputStyle, 'aria-label': '生成发言关系', value: generated.narration?.mode ?? 'voice', disabled: presetBusy || generating,
                  onChange: event => editGenerated('narration', 'mode', event.target.value) }, h('option', { value: 'voice' }, '用角色口吻重述'), h('option', { value: 'relay' }, '转达另一位助手的工作'))),
              ...[['narration','assistant','原助手称呼'],['address','user','用户称呼'],['address','subagent','子代理称呼']].map(([section,key,label]) =>
                h('label', { key: label, style: fieldStyle }, h('span', { style: labelStyle }, label), h('input', { style: inputStyle, maxLength: 20,
                  'aria-label': '生成'+label, value: generated[section]?.[key] ?? '', disabled: presetBusy || generating,
                  onChange: event => editGenerated(section, key, event.target.value) }))),
              generated.chat ? h('div', { 'aria-label': '生成的聊天表达', style: { marginTop: '8px' } },
                h('div', { style: labelStyle }, '聊天室'),
                h('div', { style: memoryLineStyle }, (generated.chat.voice ?? []).join(' ／ ')),
                h('p', { style: hintStyle }, `日常多轮示例：${generated.chat.dialogueExamples?.length ?? 0}组；工作讨论示例：${generated.chat.workDialogueExamples?.length ?? 0}组。`),
                h('p', { style: hintStyle }, '示例是虚构风格参考，不是实际经历或记忆。'), chatExamplesPreview(generated.chat),
                sourcePreview(generated.chat, generated.identity, generated.voice),
                generated.chat.source ? h('label', { style: toggleRowStyle }, h('input', { type: 'checkbox',
                  'aria-label': '生成预览参考原始人设', checked: chatSourceActive(generated.chat, generated.identity, generated.voice),
                  disabled: generating || presetBusy || !chatSourceCanBind(generated.identity, generated.chat.voice ?? generated.voice ?? []),
                  onChange: event => { const enabled = event.target.checked; setGenerated(current => current?.chat?.source ? ({ ...current, chat: { ...current.chat,
                    source: { ...current.chat.source, enabled, ...(enabled ? { identity: current.identity.trim(), voice: [...(current.chat.voice ?? current.voice ?? [])] } : {}) } } }) : current); } }), '聊天时参考原始人设') : null)
                : h('p', { style: hintStyle }, '本次未生成独立聊天表达，聊天将沿用基础语感；可以补充人设后再生成。'),
              h('div', { style: { ...labelStyle, marginTop: '8px' } }, '工作转述'),
              (generated.voice ?? []).length ? h('div', { style: memoryLineStyle }, `语气：${generated.voice.join(' ／ ')}`) : null,
              (generated.report ?? []).length > 0
                ? h('div', { style: { ...memoryLineStyle, marginTop: '4px' } },
                  `汇报规则：${generated.report.join(' ／ ')}`)
                : null,
              (generated.samples ?? []).length > 0
                ? h('div', { style: { ...memoryLineStyle, marginTop: '4px' } },
                  h('details', null, h('summary', null, '转述示例'), h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, generated.samples.join('\n\n'))))
                : null,
              generated.avoid?.length ? h('details', { style: { marginTop: '6px' } }, h('summary', null, '表达边界'),
                h('div', { style: { ...memoryLineStyle, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, generated.avoid.join('\n'))) : null,
              h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' } },
                h('button', {
                  type: 'button',
                  style: primaryButtonStyle,
                  disabled: generating || presetBusy || generatedName.trim() === '' || !generated.identity?.trim()
                    || !generated.address?.user?.trim() || !generated.address?.subagent?.trim() || !generated.narration?.assistant?.trim(),
                  onClick: async () => {
                    const result = await presetAction({
                      action: 'save',
                      name: generatedName.trim(),
                      pack: generated,
                      source: generatedSource,
                    });
                    if (result?.ok === true) {
                      setGenerated(undefined);
                      setGeneratedName('');
                      setGeneratedReviewOpen(false);
                      returnFromGeneratedReview(true);
                    }
                  },
                }, '保存并启用'),
                h('button', {
                  type: 'button',
                  style: toggleStyle,
                  disabled: presetBusy || generating,
                  onClick: () => { setGenerated(undefined); setGeneratedReviewOpen(false); setPresetStatus(''); returnFromGeneratedReview(true); },
                }, '丢弃'),
              ),
            ))
            : null,
        );
      const editorControls = h('div', { className: 'dsh-persona-editor-grid' }, h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '身份'),
          h('textarea', {
            style: { ...inputStyle, minHeight: '56px', resize: 'vertical' },
            disabled: presetBusy,
            'aria-label': '身份',
            value: draftValue('identity', pack?.identity ?? ''),
            onChange: (event) => setDraft('identity', event.target.value),
            onBlur: (event) => savePackField('identity', event.target.value),
          }),
        ),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span',{style:labelStyle},'人格性别（聊天室）'),
          h('select',{style:inputStyle,'aria-label':'人格性别（聊天室）',
            value:presets.some(p=>p.id===activePresetId&&p.builtin)?'female':draftValue('chatGender',pack?.chat?.gender??'unset'),
            disabled:presetBusy||presets.some(p=>p.id===activePresetId&&p.builtin),onChange:event=>savePackField('chatGender',event.target.value)},
            h('option',{value:'unset'},'不指定'),h('option',{value:'female'},'女性'),h('option',{value:'male'},'男性'),h('option',{value:'none'},'无性别')),
          h('p',{style:hintStyle},'内置人格保持女性；自定义人格按原设选择。不指定不等于无性别，智能助手也不默认无性别。男娘、假小子是表达风格，不能从气质、衣着或外形判定性别。这里只调整聊天，明确选择优先于旧示例，不自动改写身份文字或转述。')),
        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '汇报里的说话规则（每行一条）'),
          h('textarea', {
            style: { ...inputStyle, minHeight: '76px', resize: 'vertical' },
            disabled: presetBusy,
            'aria-label': '汇报里的说话规则',
            value: draftValue('report', (pack?.report ?? []).join('\n')),
            onChange: (event) => setDraft('report', event.target.value),
            onBlur: (event) => savePackField('report', event.target.value),
          }),
        ),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '通用语感（每行一条）'),
          h('span', { style: hintStyle }, '有独立聊天表达时，这组语感用于工作转述。'),
          h('textarea', {
            style: { ...inputStyle, minHeight: '76px', resize: 'vertical' },
            disabled: presetBusy,
            'aria-label': '通用语感',
            value: draftValue('voice', (pack?.voice ?? []).join('\n')),
            onChange: (event) => setDraft('voice', event.target.value),
            onBlur: (event) => savePackField('voice', event.target.value),
          }),
        ),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '语气示例（每行一条）'),
          h('textarea', {
            style: { ...inputStyle, minHeight: '56px', resize: 'vertical' },
            disabled: presetBusy,
            'aria-label': '语气示例',
            value: draftValue('samples', (pack?.samples ?? []).join('\n')),
            onChange: (event) => setDraft('samples', event.target.value),
            onBlur: (event) => savePackField('samples', event.target.value),
          }),
        ),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '避免出现（每行一条）'),
          h('textarea', {
            style: { ...inputStyle, minHeight: '56px', resize: 'vertical' },
            disabled: presetBusy,
            'aria-label': '避免出现',
            value: draftValue('avoid', (pack?.avoid ?? []).join('\n')),
            onChange: (event) => setDraft('avoid', event.target.value),
            onBlur: (event) => savePackField('avoid', event.target.value),
          }),
        ),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle, 'aria-label': '独立聊天表达' },
          h('span', { style: labelStyle }, '聊天室语气'),
          pack?.chat || Object.hasOwn(packDrafts, 'chatVoice') ? h(React.Fragment, null,
            h('textarea', { style: { ...inputStyle, minHeight: '90px', resize: 'vertical' }, disabled: presetBusy,
              'aria-label': '聊天室语气', value: draftValue('chatVoice', (pack.chat?.voice ?? pack.voice ?? []).join('\n')),
              onChange: event => setDraft('chatVoice', event.target.value), onBlur: event => savePackField('chatVoice', event.target.value) }),
            chatExamplesPreview(pack.chat),
            sourcePreview(pack.chat, pack.identity, pack.voice),
            pack.chat?.source ? h(React.Fragment, null,
              h('label', { style: toggleRowStyle }, h('input', { type: 'checkbox', 'aria-label': '聊天室参考原始人设',
                checked: chatSourceActive(pack.chat, pack.identity, pack.voice), disabled: presetBusy || Object.hasOwn(packDrafts, 'chatReset')
                  || !chatSourceCanBind(pack.identity, pack.chat.voice ?? pack.voice ?? []),
                onChange: event => savePackField('chatSource', event.target.checked ? 'use' : 'skip') }), '聊天时参考原始人设'),
              pack.chat.source.enabled && !chatSourceActive(pack.chat, pack.identity, pack.voice)
                ? h('button', { type: 'button', style: toggleStyle, disabled: presetBusy || Object.hasOwn(packDrafts, 'chatReset'),
                  onClick: () => savePackField('chatSource', 'skip') }, '停用这份原始参考') : null,
              h('p', { style: hintStyle }, '修改身份或聊天室语气会暂停旧参考；重新勾选时，按当前已保存的身份和语气启用。原文保留，可随时查看。')) : null,
            pack.chat?.source && !chatSourceCanBind(pack.identity, pack.chat.voice ?? pack.voice ?? [])
              ? h('p', { style: hintStyle }, '重新启用需要身份摘要在4000字内、有效聊天语气最多8条且每条400字；请调整后再启用，原始材料仍保留。') : null,
            h('p', { style: hintStyle }, '这里单独用于聊天，不改变转述语气。最多8条，每条400字。恢复基础表达会移除独立语气、示例和原始参考。'),
            h('button', { type: 'button', style: toggleStyle, disabled: presetBusy,
              onClick: () => savePackField('chatReset', 'inherit') }, '恢复基础表达并清除聊天示例'))
            : h(React.Fragment, null, h('span', { style: hintStyle }, '尚未单独设置；自定义人格沿用基础语感，内置人格使用自己的聊天材料。'),
              h('button', { type: 'button', style: toggleStyle, disabled: presetBusy,
                onClick: () => savePackField('chatVoice', (pack?.voice ?? []).join('\n')) }, '从基础语感设置聊天表达'))),

        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '子代理称呼'),
          h('input', {
            style: inputStyle,
            disabled: presetBusy,
            'aria-label': '子代理称呼',
            value: draftValue('subagent', pack?.address?.subagent ?? ''),
            onChange: (event) => setDraft('subagent', event.target.value),
            onBlur: (event) => savePackField('subagent', event.target.value),
          }),
        ),
        h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
          h('span', { style: labelStyle }, '发言关系'),
          h('select', { style: inputStyle, disabled: presetBusy, 'aria-label': '发言关系',
            value: draftValue('narrationMode', pack?.narration?.mode ?? 'voice'),
            onChange: (e) => savePackField('narrationMode', e.target.value) },
            h('option', { value: 'voice' }, '用角色口吻重述'), h('option', { value: 'relay' }, '转达另一位助手的工作')),
          h('span', { style: hintStyle }, '小肥鱼（实验性）使用转达模式；切换角色不会改变实际工作的助手。')),
        (draftValue('narrationMode', pack?.narration?.mode ?? 'voice') === 'relay')
          ? h('div', { className: 'dsh-persona-editor-field', style: fieldStyle },
            h('label',null,h('input',{type:'checkbox',disabled:presetBusy,checked:draftValue('selfReference',pack?.narration?.selfReference)==='none',
              onChange:e=>savePackField('selfReference',e.target.checked?'none':'natural')}),'严格转述：引语外避免“我”“我们”“咱们”等自称'),
            draftValue('selfReference',pack?.narration?.selfReference)==='none'?h('label',null,'其他自称（逗号分隔）',h('input',{style:inputStyle,disabled:presetBusy,
              value:draftValue('selfAliases',(pack?.narration?.selfAliases??[]).join('，')),onChange:e=>setDraft('selfAliases',e.target.value),onBlur:e=>savePackField('selfAliases',e.target.value)})):null,
            h('span', { style: labelStyle }, '称呼原助手为'),
            h('input', { style: inputStyle, disabled: presetBusy, maxLength: 20, 'aria-label': '原助手称呼',
              value: draftValue('narrationAssistant', pack?.narration?.assistant ?? '原助手'),
              onChange: (e) => setDraft('narrationAssistant', e.target.value),
              onBlur: (e) => savePackField('narrationAssistant', e.target.value) })) : null);
      const catalogueFailure=message=>h('div',{style:hintStyle,role:'status'},h('p',null,message),h('button',{type:'button',style:toggleStyle,onClick:()=>setCatalogueRetry(value=>value+1)},'重新读取模型目录'));
      const providerFailure=providersFailed?catalogueFailure('模型提供方列表暂时无法读取，已保存选择仍保留。'):null;
      const modelControls = h('div', { className: 'dsh-persona-model-fields' },providerFailure, h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
          h('span', { style: labelStyle }, '改写所用模型'),
          h('select', {
            style: inputStyle,
            'aria-label': '改写所用模型', value: settings?.provider ?? '',
            onChange: (event) => save({ provider: event.target.value, model: '' }),
          },
          h('option', { value: '' }, '跟随会话当前模型'),
          settings.provider&&!providers.some(entry=>entry.provider===settings.provider)?h('option',{value:settings.provider},settings.provider+'（暂未读取）'):null,
          providers.map((entry) => h('option', { key: entry.provider, value: entry.provider }, entry.name ?? entry.provider))),
          h('span', { style: hintStyle }, '留空即跟随当前会话；指定后所有会话都用它改写。'),
          h('span', { style: hintStyle }, settings?.reasoningEffort
            ? `推理强度已指定为 ${settings.reasoningEffort}；模型不支持时回到默认兼容策略。`
            : '改写默认优先关闭思考；模型无法关闭时使用其最低档，能力未知时按提供方默认兼容。失败仍保留原文。'),
        ),

        settings?.provider !== undefined && settings.provider !== ''
          ? h('div', { className: 'dsh-persona-setting-field', style: fieldStyle },
            h('span', { style: labelStyle }, '模型'),
            h('select', {
              style: inputStyle,
              'aria-label': '模型', value: settings.model ?? '',
              onChange: (event) => save({ model: event.target.value }),
            },
            h('option', { value: '' }, '该提供方的默认模型'),
            settings.model&&!models.some(entry=>entry.id===settings.model)?h('option',{value:settings.model},settings.model):null,
            models.map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name))),
          )
          : null,modelsFailed&&!providersFailed?catalogueFailure('模型列表暂时无法读取，已保存选择仍保留。'):null);
      const settingsTabs = [['persona', '人格'], ['rewrite', '转述'], ['chat','聊天室'], ['memory', '记忆'], ['appearance', '外观'], ['usage', '用量'], ['advanced', '高级']];
      function reportModelPicker(label, providerKey, modelKey, choices, failed) {
        const provider = settings[providerKey] ?? '', model = settings[modelKey] ?? '';
        return h(React.Fragment, null,
          h('label', {style:fieldStyle}, h('span', {style:labelStyle}, label),
            h('select', {style:inputStyle, 'aria-label':label, value:provider, onChange:event=>save({[providerKey]:event.target.value, [modelKey]:''})},
              h('option',{value:''},'跟随转述模型（默认）'),
              provider && !providers.some(p=>p.provider===provider) ? h('option',{value:provider},provider+'（暂不可用）') : null,
              ...providers.map(p=>h('option',{key:p.provider,value:p.provider},p.name??p.provider)))),
          provider ? h('label', {style:fieldStyle}, h('span', {style:labelStyle}, '模型名称'),
            h('select', {style:inputStyle, 'aria-label':label+'名称', value:model, onChange:event=>save({[modelKey]:event.target.value})},
              h('option',{value:''},'该提供方的默认模型'),
              model && !choices.some(m=>m.id===model) ? h('option',{value:model},model) : null,
              ...choices.map(m=>h('option',{key:m.id,value:m.id},m.name??m.id)))) : null,
          failed && provider && !providersFailed ? catalogueFailure('模型列表暂时无法读取，已保存的选择仍保留。') : null);
      }
      const visualizationControls=h('div',null,
        reportModelPicker('报告阅读模型', 'visualizationProvider', 'visualizationModel', visualizationModels, visualizationModelsFailed),
        h('label',{style:toggleRowStyle},h('input',{type:'checkbox',checked:settings.visualizationThinking===true,onChange:event=>save({visualizationThinking:event.target.checked})}),h('span',null,'重点分析开启思考')),
        h('p',{style:hintStyle},'重点分析默认关闭思考。导览、展开和阅读主题在本地完成，不再次调用模型。'),
        h('label',{style:toggleRowStyle},h('input',{type:'checkbox',checked:settings.readableThinking!==false,onChange:event=>save({readableThinking:event.target.checked})}),h('span',null,'顺畅阅读和通俗解释开启思考')),
        h('p',{style:hintStyle},'默认开启，强度采用模型默认档位。两种阅读方式都只在你主动生成时调用，计入报告阅读用量。'));
      const panel = (id, content) => h('div', { key: id, role: 'tabpanel', id: tabsId.current + '-' + id,
        'aria-labelledby': tabsId.current + '-tab-' + id, hidden: activeTab !== id, 'data-settings-panel': id }, content);
      return h('div', { 'data-persona-shell': 'settings', className: 'dsh-persona-settings' },
        h('style', null, SETTINGS_CSS, SETTINGS_REDESIGN_CSS),
        h('header', { className: 'dsh-persona-settings-hero' },
          h('div', null,
            h('h2', null, '人格套壳'),
            h('p', null, '只换表达，原文随时可查。')),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', minWidth: 0 } },
            h('span', { className: 'dsh-persona-save-state', role: 'status', 'aria-live': 'polite',
              'data-state': /失败/.test(status) ? 'error' : /正在|尚未就绪/.test(status) ? 'pending' : 'saved' }, status || '自动保存'),
            failedSettingsSave ? h('button', { type: 'button', style: toggleStyle, disabled: status === '正在保存…', onClick: () => save({}) }, '重试保存当前设置') : null)),
        h('div', { className: 'dsh-persona-settings-tabs', role: 'tablist', 'aria-label': '设置分类',
          onKeyDown: (event) => {
            if (event.nativeEvent?.isComposing || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const current = settingsTabs.findIndex(([id]) => id === activeTab);
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? settingsTabs.length - 1
              : (current + (event.key === 'ArrowRight' ? 1 : -1) + settingsTabs.length) % settingsTabs.length;
            setActiveTab(settingsTabs[index][0]); event.currentTarget.querySelectorAll('[role=tab]')[index]?.focus();
          } }, ...settingsTabs.map(([id, label]) => h('button', { key: id, type: 'button', role: 'tab',
            id: tabsId.current + '-tab-' + id, 'aria-controls': tabsId.current + '-' + id,
            'aria-selected': activeTab === id, tabIndex: activeTab === id ? 0 : -1, onClick: () => setActiveTab(id) }, label))),
        shippedRendererOk ? null : h('div', { style: warningStyle },
          '独立原文预览暂以纯文本显示，聊天正文仍由官方组件渲染。'),
        rendererState.status === 'incompatible' || rendererState.status === 'error'
          ? h('div', { style: warningStyle, role: 'status' }, '人格显示已暂停，当前保留官方原文。',
            h('details', null, h('summary', null, '查看原因'), rendererState.reason)) : null,
        panel('persona', h('section', { className: 'dsh-persona-section', 'aria-label': '选择人格' },
          settingsHeading('', '默认人格', '用于没有单独指定角色的会话。' + (presets.length > 5 ? ' 共 ' + presets.length + ' 个，可滚动选择。' : '')),
          personaControls,
          h('div', { className: 'dsh-persona-persona-tools' },
            settingsFold('create-persona', '创建新人格', '从你的人设提示词开始', generatorControls,
              { open: generated !== undefined ? true : undefined }),
            settingsFold('edit-persona', '调整当前人格', Object.keys(packDrafts).length
              ? '有尚未保存的输入' : '身份、语气、示例与称呼',
              h('div', null, h('p', { className: 'dsh-persona-section-note' },
                '编辑后自动保存；调整内置人格会另存一份，原版始终保留。'), editorControls,
              h(PersonaTrial,{key:trialKey,personaId:activePresetId,draftRevision:draftsRef.current.revision,
                readDraft:()=>persistPackChanges(draftChanges(),true)})))))),
        panel('rewrite', h('section', { className: 'dsh-persona-section', 'aria-label': '日常转述' },
          settingsHeading('', '日常转述', '决定哪些汇报换一种口吻。'),
          h('label', { style: fieldStyle }, h('span', { style: labelStyle }, '默认转述范围'),
            h('select', { style: inputStyle, 'aria-label': '默认转述范围', value: settings.trigger ?? 'step',
              onChange: (e) => save({ trigger: e.target.value }) },
              h('option', { value: 'step' }, '全部汇报'), h('option', { value: 'report' }, '仅最终汇报')),
            h('span', { style: hintStyle }, '聊天顶部可以单独选择人格、范围或安排接力；独立选择的会话不随全局切换。')),
          h('div', { className: 'dsh-persona-process-options', style: { display: 'grid', gap: '16px' } }, colloquialControls, processControls),
          h('div', { className: 'dsh-persona-common-grid' }, reviewControls, quietControls),
          notificationControls,
          settingsFold('rewrite-help', '这些选项如何工作', '调用用量与原文边界',
            h('div', { className: 'dsh-persona-help-copy' },
              h('p', null, '阶段性输出关闭后跳过带工具调用的步骤。要严格只改最终汇报，请将转述范围设为仅最终汇报。'),
              h('p', null, '过程转述请求会一并收到分类统计与会话节奏，每条可补充最多 40 字，每轮最多 3 条。'),
              h('p', null, '静默播报仅为前台正在查看的主会话生成，标记为 ◈；每轮最多3次，无新事实不重复调用，也不代表任务完成。'),
              h('p', null, '※ 提示措辞、数字或局部状态变化，不保证语义一致。重要事实、条件和风险仍应对照原文。')), { compact: true }))),
        panel('chat',h(React.Fragment,null,h('section',{className:'dsh-persona-section','aria-label':'聊天室模型设置'},
          settingsHeading('','聊天室','默认跟随转述模型，可以单独选择。修改只影响之后的请求。'),
          providerFailure,
          h('label',{style:fieldStyle},h('span',{style:labelStyle},'聊天室模型'),
            h('select',{style:inputStyle,'aria-label':'聊天室模型',value:settings.chatProvider??'',onChange:e=>save({chatProvider:e.target.value,chatModel:''})},
              h('option',{value:''},'跟随转述模型（默认）'),
              settings.chatProvider&&!providers.some(p=>p.provider===settings.chatProvider)?h('option',{value:settings.chatProvider},settings.chatProvider+'（暂不可用）'):null,
              ...providers.map(p=>h('option',{key:p.provider,value:p.provider},p.name??p.provider)))),
          settings.chatProvider?h('label',{style:fieldStyle},h('span',{style:labelStyle},'模型名称'),
            h('select',{style:inputStyle,'aria-label':'聊天室模型名称',value:settings.chatModel??'',onChange:e=>save({chatModel:e.target.value})},
              h('option',{value:''},'该提供方的默认模型'),
              settings.chatModel&&!chatModels.some(m=>m.id===settings.chatModel)?h('option',{value:settings.chatModel},settings.chatModel):null,
              ...chatModels.map(m=>h('option',{key:m.id,value:m.id},m.name??m.id)))):null,
          chatModelsFailed&&settings.chatProvider&&!providersFailed?catalogueFailure('模型列表暂时无法读取，已保存的选择仍保留。'):null,
          h('div',{className:'dsh-persona-process-options',style:{borderBottom:0,paddingBottom:0}},
            h(ChatThinkingControls,{visible:activeTab==='chat',settings,save}))),h('section',{className:'dsh-persona-section','aria-label':'聊天室辅助能力'},
          settingsHeading('','辅助能力','开启后由判断线程按需使用，每条请求最多一个任务；调查只访问公开网页，推演不联网。'),
          h('label',{style:toggleRowStyle},h('input',{type:'checkbox','aria-describedby':tabsId.current+'-research-hint',checked:settings.chatResearchEnabled===true,onChange:e=>save({chatResearchEnabled:e.target.checked})}),'允许调查资料'),
          h('p',{style:hintStyle,id:tabsId.current+'-research-hint'},'使用 DSH 已配置的搜索服务。最多 4 个模型步骤、3 次搜索、4 次网页读取，60 秒内结束；不读取文件或执行命令。'),
          h('label',{style:toggleRowStyle},h('input',{type:'checkbox','aria-describedby':tabsId.current+'-reason-hint',checked:settings.chatDeepReasoningEnabled===true,onChange:e=>save({chatDeepReasoningEnabled:e.target.checked})}),'允许深入推演'),
          h('p',{style:hintStyle,id:tabsId.current+'-reason-hint'},'一次独立模型请求，默认启用思考，最多 60 秒。未另选模型时沿用聊天室模型；无法启用思考时会提示，不会静默关闭思考。'),
          settings.chatDeepReasoningEnabled?h('div',null,h('label',{style:fieldStyle},h('span',{style:labelStyle},'深入推演模型'),h('select',{style:inputStyle,'aria-label':'深入推演提供方',value:settings.chatDeepReasoningProvider??'',onChange:e=>save({chatDeepReasoningProvider:e.target.value,chatDeepReasoningModel:''})},h('option',{value:''},'沿用聊天室模型'),...providers.map(p=>h('option',{key:p.provider,value:p.provider},p.name??p.provider)))),
            settings.chatDeepReasoningProvider?h('label',{style:fieldStyle},h('span',{style:labelStyle},'模型名称'),h('select',{style:inputStyle,'aria-label':'深入推演模型名称',value:settings.chatDeepReasoningModel??'',onChange:e=>save({chatDeepReasoningModel:e.target.value})},h('option',{value:''},'提供方默认'),...supportModels.map(m=>h('option',{key:m.id,value:m.id},m.name??m.id)))):null,
            supportModelsFailed?h('p',{style:hintStyle},'模型列表暂不可用，已保存的选择仍保留。'):null):null,
          h('label',{style:toggleRowStyle},h('input',{type:'checkbox',checked:settings.chatSummarizeEnabled===true,onChange:e=>save({chatSummarizeEnabled:e.target.checked})}),'允许按需整理工作参考')),h(RoomReferencesPanel,{visible:activeTab==='chat'}))),
        panel('memory', h('section', { className: 'dsh-persona-section', 'aria-label': '记忆与约定' },
          settingsHeading('', '记忆与约定', '查看原话依据，管理人格与房间使用的长期记忆。'), h(MemoryPanel, { settings, save, presets, importRevision:memoryImportRevision }))),
        panel('appearance', h('section', { className: 'dsh-persona-section', 'aria-label': '聊天室外观' },
          settingsHeading('', '聊天室外观', '用户头像只用于展示，不会发送给模型。'),
          (activeTab==='appearance'||appearanceVisited)?h(ChatUserSettings,{visible:activeTab==='appearance'}):null)),
        panel('usage', h(ModelUsagePanel, { visible: activeTab === 'usage' })),
        panel('advanced', h('section', { className: 'dsh-persona-section', 'aria-label': '高级设置' },
          settingsHeading('', '高级设置', '模型与较少使用的选项。'),
          settingsFold('asset-backup','备份与恢复','人格卡与记忆',h(AssetBackup,{presets,onImported:summary=>{
            if(summary.entries)setMemoryImportRevision(n=>n+1);
            if(summary.personas.length)return refreshPresets();
          }})),
          h('div', { className: 'dsh-persona-advanced-grid' },
            h('div', null, h('h3', { className: 'dsh-persona-subheading' }, '转述模型'), modelControls),
            h('div', null, subagentControls),
            h('div', { className: 'dsh-persona-wide' }, thresholdControls)),
          settingsFold('precision-model','高精度转述','转写与语义审查使用同一款支持思考的模型',
            reportModelPicker('高精度转述模型', 'precisionProvider', 'precisionModel', precisionModels, precisionModelsFailed)),
          settingsFold('report-visualization-model','报告阅读','按需生成 · 默认跟随转述模型',visualizationControls))),
        h('p', { className: 'dsh-persona-footer-note' }, '转述失败时显示原文。聊天室保留独立记录。'));
    }

    /** A manual read retry never repeats a settings write or revives a closed page. */
    function LoadSettings({ onLoaded }) {
      const [attempt,setAttempt]=React.useState(0),[status,setStatus]=React.useState('loading'),owner=React.useRef(0),loaded=React.useRef(onLoaded);
      loaded.current=onLoaded;
      React.useEffect(() => {
        const readAt=chatThinkingReadAt(),token=++owner.current,abort=new AbortController();let alive=true,timedOut=false;
        const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);setStatus('loading');
        (async () => {
          try {
            const response = await fetch(`${ROUTE}/settings`,{signal:abort.signal});
            if(!alive||token!==owner.current||abort.signal.aborted)return;
            if(!response.ok){setStatus(response.status===401||response.status===403?'auth':'error');return;}
            const value = await response.json();
            if(!alive||token!==owner.current||abort.signal.aborted)return;
            // The whole payload, not just `settings`: it also carries the learned
            // memory, and the page renders both from one fetch.
            if(!value?.settings||typeof value.settings!=='object'||Array.isArray(value.settings)){setStatus('error');return;}
            chatThinkingSnapshots.set(value.settings,{readAt});loaded.current(value);
          } catch {if(alive&&token===owner.current&&(!abort.signal.aborted||timedOut))setStatus('error');}
          finally{clearTimeout(timeout);}
        })();
        return()=>{alive=false;owner.current++;clearTimeout(timeout);abort.abort();};
      }, [attempt]);
      return h('div',{'aria-label':'读取插件设置',role:'group'},h('p',{style:hintStyle,role:'status','aria-live':'polite'},status==='loading'?'正在读取设置…'
        :status==='auth'?'设置未能读取。请重新连接 DSH 后重试。':'暂时无法读取设置，请重试。'),
        status!=='loading'?h('button',{type:'button',style:toggleStyle,onClick:()=>setAttempt(value=>value+1)},'重新读取设置'):null);
    }

    return {
      inject: ['slots'],
      /**
       * Rendering decisions, exposed for the offline suite.
       *
       * Pure timing/compatibility decisions plus components for the stateful
       * offline harness. renderMarkdown is only an isolated-preview fallback;
       * the main transcript always delegates to the official assistant.
       */
      __testing: {
        chatLocalUi:{bind:useChatUiNamespace,read:readChatUiStorage,saveDraft:saveChatDraft,restore:restoreChatUi,update:updateChatUi,clear:clearChatUi,storageEvent:chatUiStorageEvent,
          inspect:()=>({namespace:chatUiNamespace,records:[...chatUi],drafts:[...chatDrafts],workDrafts:[...chatWorkDrafts]})},
        createAccountAvatarSource,
        accountAvatarSource,
        ConversationPanel,
        ReportFeedback,
        PrecisionOfferBanner,
        PrecisionReviewCard,
        validPrecisionReview,
        ReportVisualizationWindow,
        reportFileMediaUrl,
        reportMarkdownMedia,
        reportReadingRuntime, mountReportExtensions, setActiveSession, compareReportBlocks, ReportComparison,
        mountWorkNavigation,
        mountWorkSearch, workSearchItem, searchWorkSessions, WorkSessionSearch,
        createRoomTextSearch, findRoomMessages,
        SessionPersonaSwitch,
        WorkInputBridge,
        PersonaChatWindow,
        createChatContextClient,
        chatInputHistory,
        RoomChatWorkspace,
        ChatSupportStatus,
        RoomAvatar,
        RoomRecipient,
        ChatReplyBubbles,
        ChatThinkingControls,
        ChatUserSettings,
        userAddressProblem,
        chatMessageTime,
        chatDateBoundary,
        chatClientTime,
        chatDirectorIssueReason,
        chatPalette,
        sampleAvatarColor,
        useChatBubbleColors,
        PersonaAvatar,
        CHAT_CSS,
        ROOM_CHAT_CSS,
        PersonaChatLauncher,
        MemoryPanel,
        SettingsSection,
        useModelCatalogue,
        roomReferenceHint,
        PersonaAvatarEditor,
        reportFallbackReason,
        rowBranch,
        renderMarkdown,
        resolveChatDelegate,
        displayNode,
        renderOfficial,
        PersonaStep,
        refreshState: refresh,
        watchState: watch,
        getHostState: (sessionId) => states.get(sessionId),
        applyControls,
        getChatRendererState: () => chatRendererState,
        unmaskPartial,
        reportToolsEnabled,
        HOLD_PLACEHOLDER_MS,
        STATE_WAIT_MS,
        reviewFingerprint,
        reviewNeeded,
        reviewPlacement,
        ReviewHint,
        ComparisonDialog,
        NativeComparisonModal,
        ActionDialog,
        COMPARISON_NARROW_WIDTH,
        ProgressNotice,
        setProgressEnabled,
        PROGRESS_PREFIX,
      },
      apply(ctx) {
        clientStopped = false;
        // Owned by the plugin lifetime; both are cleared on unload below.
        let heartbeatTimer;
        // Announce this build as soon as the plugin is applied, then keep saying
        // so. The desktop client has no hard reload, so the only way to tell a
        // stale bundle from a broken one is a heartbeat that names the build:
        // without it, "my fix did nothing" and "my fix never loaded" look the
        // same, and that ambiguity cost this plugin several rounds.
        reportDiagnostics({ applied: true, at: Date.now() });
        //
        // Wrapped in try/catch on purpose: diagnostics are a convenience, and a
        // missing timer global must never take the whole plugin down with it.
        try {
          heartbeatTimer = setInterval(() => {
            reportDiagnostics({ heartbeat: Date.now() });
          }, 30000);
          if (typeof heartbeatTimer?.unref === 'function') heartbeatTimer.unref();
        } catch {
          // No timers here; the apply-time report is still enough to prove a load.
        }


        // Keep the official entry (and its child declarations) live. Our entry
        // borrows its inject/locale contract, not its exclusive child ownership.
        let releaseChat = undefined;
        let releaseTranslation;
        let chatComponent;
        let chatDelegate;
        let rendererFailed = false;
        const rendererSubscriptions = [];
        const releaseChatSlot = () => {
          const release = releaseChat, withdraw = releaseTranslation;
          releaseChat = releaseTranslation = chatDelegate = undefined;
          try { withdraw?.(); } finally { release?.(); }
        };
        refreshChatTakeover = (recover = false) => {
          if (stopped) return;
          if(recover)rendererFailed=false;
          if (!reportToolsEnabled(controlsReady)) {
            releaseChatSlot();
            rendererFailed = false;
            setChatRendererState('disabled');
            return;
          }
          if (rendererFailed) {
            releaseChatSlot();
            setChatRendererState('error', 'delegate-render-failed');
            return;
          }
          try {
            const delegate = resolveChatDelegate(ctx.slots, chatComponent);
            if (!delegate.ok) {
              releaseChatSlot();
              setChatRendererState('incompatible', delegate.reason);
              return;
            }
            if (chatDelegate?.entry === delegate.entry && chatDelegate.translation === delegate.translation
              && chatDelegate.children.every((entry, index) => entry === delegate.children[index])) return;
            releaseChatSlot();
            chatComponent = function PersonaDelegate(props) { return h(PersonaStep, { ...props, delegate }); };
            releaseChat = ctx.slots.register({
              name: CHAT_SLOT, key: 'assistant-step', priority: -1,
              locale: delegate.entry.locale, inject: delegate.entry.inject,
              ...(delegate.translation ? { children: { [TRANSLATION_OUTLET]: { kind: 'single', scope: 'session' } } } : {}),
            }, chatComponent);
            if (delegate.translation) {
              const { locale, inject, component } = delegate.translation;
              releaseTranslation = ctx.slots.register({ name: TRANSLATION_OUTLET, locale, inject }, component);
            }
            chatDelegate = delegate;
            setChatRendererState('delegated', '', !!delegate.translation);
          } catch {
            releaseChatSlot();
            rendererFailed = true;
            setChatRendererState('error', 'delegate-setup-failed');
          }
        };

        // Track the switch. The host is the source of truth.
        //
        // Three rules, each from a real failure:
        //
        // 1. Start NOT taken over. Taking over unconditionally meant that if the
        //    settings request kept failing (403, offline), the plugin stayed
        //    shadowing the shipped renderer forever without ever confirming the
        //    server wanted it. The shipped renderer is the safe default.
        // 2. Only an explicit boolean counts. `enabled !== false` reads a missing
        //    field or a malformed payload as "on".
        // 3. One request at a time. `setInterval` allowed overlap, so a stale
        //    `enabled:true` response could land after a newer `enabled:false` and
        //    re-install the takeover — the switch would flip itself back.
        let stopped = false;
        let syncTimer;
        let inFlightController;

        if (typeof ctx.slots.subscribe === 'function') {
          for (const key of [CHAT_SLOT, ...Object.keys(CHILD_FACTORIES)]) {
            rendererSubscriptions.push(ctx.slots.subscribe(key, () => refreshTakeover()));
          }
        }
        if (typeof ctx.slots.onEntryError === 'function') {
          rendererSubscriptions.push(ctx.slots.onEntryError((key, entry) => {
            const ownCrash = key === CHAT_SLOT && entry.component === chatComponent;
            const factoryCrash = releaseChat !== undefined && Object.values(CHILD_FACTORIES)
              .some((name) => key === `factory:${name}`);
            const translationCrash = key === TRANSLATION_OUTLET && releaseTranslation !== undefined;
            if (!ownCrash && !factoryCrash && !translationCrash) return;
            rendererFailed = true;
            // Leave the failing render/commit before releasing its entry. Do
            // not repeatedly reinstall a component the host just abdicated.
            void Promise.resolve().then(() => refreshTakeover());
          }));
        }

        const scheduleSync = (delay) => {
          if (stopped) return;
          clearTimeout(syncTimer);
          syncTimer = setTimeout(() => { void syncEnabled(); }, delay);
        };

        const syncEnabled = async () => {
          if (stopped) return;
          if (['ready', 'blocked'].includes(stateTransport?.status(''))) {
            refreshTakeover(); stateTransport.restart(); scheduleSync(5000); return;
          }
          const request = ++requestSequence;
          // `AbortController` is a host global, not part of the module sandbox.
          // The guard is not paranoia: when it is missing the whole apply() throws
          // and the plugin never registers anything, which looks exactly like "the
          // plugin is off".
          const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
          inFlightController = controller;
          // A hung request must not stop the sync loop for good.
          const timeout = setTimeout(() => controller?.abort(), 10000);
          try {
            const response = await fetch(`${ROUTE}/settings`, controller === undefined ? undefined : { signal: controller.signal });
            if (stopped) return;
            if (response.ok) {
              const value = await response.json();
              if (stopped) return;
              applyControls(value, request);
            }
          } catch {
            // Keep the last confirmed state; a transient failure is not evidence
            // of a switch change.
          } finally {
            clearTimeout(timeout);
            if (inFlightController === controller) inFlightController = undefined;
          }
          // Factory definitions have no public subscription on SlotRegistry;
          // child-slot changes wake us immediately, this also checks quiet churn.
          refreshTakeover();
          stateTransport?.restart();
          scheduleSync(5000);
        };

        // Everything this controller owns is torn down with the plugin. Native
        // timers are not part of Cordis's scope, so without this every reload left
        // one more poller and one more heartbeat behind.
        const removeTimers = () => {
          stopped = true;
          chatRuntime.dispose();
          reportSearch?.();
          reportReadingRuntime.dispose();
          clientStopped = true;
          if (progressViewerSession !== undefined) announceProgressView(undefined);
          progressEnabled = false;
          resetCompletionNotices();
          workWorkspace = undefined;
          workJumpSequence++;
          clearWorkJumpHint();
          clearTimeout(syncTimer);
          if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
          if (inFlightController !== undefined) inFlightController.abort();
          for (const entry of stateSubscriptions) { entry.poll?.(); entry.remote?.(); }
          stateSubscriptions.clear();
          const closingTransport = stateTransport;
          stateTransport = undefined;
          // The pollers are not part of the chat slot; a disabled plugin would
          // otherwise keep one 15s request per session alive after its UI was
          // unmounted.
          for (const poller of pollers.values()) poller.stop();
          pollers.clear();
          states.clear();
          hostInstance = undefined;
          retiredInstances.clear();
          instanceRequestFloor = 0;
          controlRevision = -1;
          sessionOff.clear();
          sessionSwitchRev = -1;
          switchReady = false;
          globalEnabled = false;
          controlsReady = false;
          activeSessionId = undefined;
          for (const unsubscribe of rendererSubscriptions.splice(0)) unsubscribe();
          releaseChatSlot();
          refreshChatTakeover = () => {};
          branchHistory.clear();
          freshDecided.clear();
          liveSeen.clear();
          diagnosticsTrail.clear();
          precisionOfferDismissed.clear();
          setChatRendererState('disabled');
          return closingTransport?.dispose();
        };
        try {
          ctx.effect(() => removeTimers, 'persona-shell.client-timers');
        } catch {
          // No effect scope here; the timers still stop on the next stop().
        }

        // Start the loop; the first response decides whether to take over.
        void syncEnabled();

        // Optional compatibility path: older compositions continue using the
        // authenticated long-poll routes. Official Remote owns transport/auth.
        if (typeof ctx.inject === 'function') ctx.inject(['remote'], (owner) => {
          let gateway;
          try { gateway = require('@deepseek-ai/dsh-api-gateway'); } catch { return; }
          const remote = owner.get('remote');
          if (stopped || stateTransport || typeof remote?.$stream !== 'function'
            || typeof gateway.RemoteSnapshotStream !== 'function') return;
          stateTransport = createClientTransport({ remote, SnapshotStream: gateway.RemoteSnapshotStream,
            CarrierError: gateway.RemoteStreamCarrierError, contribution: createRemoteContract(),
            bindRemote(bind) {
              return owner.inject(['remote', 'remote.personaShell'], (consumer) => {
                bind(consumer.get('remote'));
                consumer.effect(() => () => bind(undefined));
              });
            },
            viewer: progressViewerId, nextRequest: () => ++requestSequence,
            onState(sessionId, value, request) {
              if (stopped || !acceptInstance(value, request)) return false;
              if (sessionId === '') {
                applyControls(value, request);
              } else applyState(sessionId, value);
              return true;
            },
            onStatus(sessionId, status, error) {
              for (const entry of stateSubscriptions) if (entry.sessionId === sessionId) syncSubscription(entry);
              reportDiagnostics({ stateTransport: { status, error: error?.code ?? (error ? 'local-error' : undefined),
                message: typeof error?.message === 'string' ? error.message.slice(0, 160) : undefined } });
            },
          });
          stateTransport.subscribe('');
          for (const entry of stateSubscriptions) entry.remote = stateTransport.subscribe(entry.sessionId);
          if (progressViewerSession !== undefined) stateTransport.setView({ sessionId: progressViewerSession,
            revision: progressViewRevision, visible: typeof document === 'undefined' || document.visibilityState !== 'hidden' });
          void stateTransport.start();
          const transport = stateTransport;
          if (typeof owner.on === 'function') owner.on('connection/reset', () => transport.restart());
          owner.effect(() => () => {
            if (stateTransport === transport) {
              stateTransport = undefined;
              for (const entry of stateSubscriptions) { entry.remote = undefined; syncSubscription(entry); }
            }
            return transport.dispose();
          });
        });

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'persona-shell',
          order: 30,
          label: '人格套壳',
        }, SettingsSection));

        if (typeof ctx.inject === 'function') {
          mountWorkNavigation(ctx);
          mountWorkSearch(ctx);
        }

        // Optional: hosts without the account API simply show user bubbles.
        if (typeof ctx.inject === 'function') ctx.inject(['remote', 'remote.account'], (owner) => {
          const remote = owner.get('remote');
          if (typeof remote?.account?.getProfile !== 'function' || typeof remote?.account?.getState !== 'function') return;
          const release = accountAvatarSource.bind(remote, () => ({ version: 'dsh-persona-shell/0.6.0',
            locale: typeof navigator !== 'undefined' ? navigator.language : 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }));
          owner.effect(() => release);
          if (typeof owner.on === 'function') owner.on('connection/reset', () => { void accountAvatarSource.refresh(); });
        });

        mountReportExtensions(ctx);

        // One switch per Session, in the header's right-aligned utilities.
        // It also tells the page-wide takeover which Session is on screen.
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'persona-shell',
          order: 10,
        }, SessionPersonaSwitch));

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock', id: 'persona-shell-progress', order: 30, locale: 'dsh-persona-shell',
        }, ProgressNotice));
      },
    };
  },
});
