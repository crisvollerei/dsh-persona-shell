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
