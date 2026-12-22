// Optional Host-side consumer. The caller owns the local pet display and the
// lifetime of one session. Do not send receipts to a browser or notification API.
export function watchPetRewrite(shell, sessionId, show) {
  if (shell?.apiVersion !== 1 || !sessionId || typeof show !== 'function') return () => {};
  let current = -1,
    running = false,
    disposed = false;
  const unsubscribe = shell.subscribe(event => {
    if (disposed || event.version !== 1) return;
    if (event.type === 'persona:switched') {
      if (event.sessionId === sessionId || event.sessionId === null) running = false;
      return;
    }
    if (event.sessionId !== sessionId || !Number.isSafeInteger(event.seq)) return;
    if (event.type === 'rewrite:started') {
      if (event.seq <= current || !shell.getActivePersona(sessionId)?.enabled) return;
      current = event.seq;
      running = true;
      show('正在转述');
    } else if (running && event.seq === current && ['rewrite:ready', 'rewrite:fallback'].includes(event.type)) {
      running = false;
      if (shell.getActivePersona(sessionId)?.enabled) show(event.type === 'rewrite:ready' ? '可以阅读' : '回到原文');
    }
  });
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
  };
}
