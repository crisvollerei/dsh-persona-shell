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
