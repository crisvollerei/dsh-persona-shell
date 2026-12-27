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
