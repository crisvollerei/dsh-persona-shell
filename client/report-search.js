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
