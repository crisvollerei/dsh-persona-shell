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
