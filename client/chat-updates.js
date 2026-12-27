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
