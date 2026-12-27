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
