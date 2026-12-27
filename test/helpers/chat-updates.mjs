import assert from 'node:assert/strict';

// Exercise the real room, source leases and Host events. Only the two native
// DSH client services are substituted, including late binding and disposal.
export async function checkChatUpdates({ page, open, input, dialog, state, sourceControl, waitSources,
  routeReads, sourceReads, capture, end }) {
  const panel = dialog().locator('.dsh-persona-context-notices');
  const summary = panel.locator('summary');
  const rows = panel.getByRole('listitem');
  const button = (element, name) => element.getByRole('button', { name, exact: true });
  const dock = page.getByRole('button', { name: /^还原聊天室/ });
  const actions = name => routeReads.filter(r => r.context?.action === name);
  await open();
  await input().fill('这条聊天室草稿先不要发。');
  const initial = (await state()).room;
  assert.equal(await panel.count(), 0);
  await page.evaluate(() => {
    const services = new Map(), effects = new Map();
    const ctx = {
      slots: { inject() {} },
      inject([key], setup) {
        if (services.has(key)) setup({ get: id => services.get(id), effect: fn => effects.set(key, fn()) });
      },
    };
    const listeners = new Set();
    const probe = window.probe = {
      opens: [], read: [], leaked: false, mode: 'success', pending: null,
      listeners: () => listeners.size,
      emit(kind, id = 'work') {
        this.pending = kind ? { kind, sessionId: id,
          get questions() { probe.leaked = true; return ['PRIVATE_QUESTION']; },
          get key() { probe.leaked = true; return 'PRIVATE_KEY'; } } : null;
        for (const listener of listeners) listener();
      },
      bind() { window.chatUiAPI.mountWorkNavigation(ctx); },
      release(key) { effects.get(key)?.(); },
    };
    services.set('uiSession.sessionStatus', {
      getSnapshot() {
        if (probe.mode === 'broken-status') throw Error('PRIVATE_STATUS');
        return { get(id) {
          probe.read.push(id);
          return { pendingInteraction: id === 'work' ? probe.pending : { kind: 'approval', sessionId: id } };
        } };
      },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    });
    services.set('uiWorkspace', { openSession(id) {
      probe.opens.push(id);
      if (probe.mode === 'throw') throw Error('PRIVATE_DETAILS');
      if (probe.mode === 'reject') return Promise.reject(Error('PRIVATE_DETAILS'));
      if (probe.mode === 'decline') return false;
      if (probe.mode === 'late-reject') return new Promise((_, reject) => { probe.reject = reject; });
      if (probe.mode === 'hold') return new Promise(resolve => { probe.resolve = resolve; });
      window.switchWorkSession(id);
    } });
    window.chatUiAPI.mountReportExtensions(ctx);
  });
  const pending = kind => page.evaluate(k => window.probe.emit(k), kind);
  await page.waitForFunction(() => window.probe.listeners() === 1);
  await page.evaluate(() => window.probe.emit('approval', 'other'));
  await pending('plugin-extension');
  assert.equal(await panel.count(), 0);
  await pending('approval');
  await summary.click();
  for (const [kind, text] of [['approval', '等待授权'], ['plan-review', '等待审阅计划'], ['question', '等待回答']]) {
    await pending(kind);
    await panel.getByText(text, { exact: true }).waitFor();
    assert.equal(await button(panel, '已读').count(), 0);
  }
  await page.evaluate(() => { window.probe.mode = 'broken-status'; window.probe.emit('question'); });
  await panel.waitFor({ state: 'detached' });
  await page.evaluate(() => { window.probe.mode = 'success'; window.probe.emit('approval'); });
  await summary.waitFor();
  assert.deepEqual(await page.evaluate(() => [...new Set(window.probe.read)]), ['work']);
  assert.equal(await page.evaluate(() => window.probe.leaked), false);
  assert.equal(await summary.innerText().then(s => s.includes('未读')), false);

  end('child', 1, 'completed');
  end('child', 2, 'error');
  end('child', 3, 'max-tokens');
  end('child', 4, 'aborted');
  end('child', 5, 'blocked');
  end('child', 5, 'blocked');
  end('other', 1, 'error');
  await sourceControl().click();
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/chat-context') &&
    r.request().method() === 'POST' && r.request().postDataJSON().action === 'refresh'),
    button(dialog(), '刷新参考').click()]);
  await sourceControl().click();
  await summary.filter({ hasText: '未读更新 5' }).waitFor();
  await input().press('Control+f');
  const finder = dialog().getByRole('search', { name: '查找本房间消息' });
  await finder.waitFor();
  assert.equal(await panel.count(), 0, 'the compact find bar and related session panel are exclusive');
  await finder.getByRole('searchbox').press('Escape');
  await summary.filter({ hasText: '未读更新 5' }).waitFor();
  await summary.click();
  await summary.press('Control+f');
  assert.equal(await finder.count(), 0);
  assert.deepEqual(await rows.locator('strong').allTextContents(),
    ['等待授权', '运行受阻', '本轮已中止', '触及输出上限', '运行异常', '本轮结束']);
  assert.equal(await rows.locator('time[datetime]').count(), 5);
  assert.match(await rows.nth(1).innerText(), /关联会话.*当前任务/);
  assert.doesNotMatch(await panel.innerText(), /PRIVATE|child_GOAL|child_REPORT/);
  assert.equal(sourceReads.includes('child'), false);
  for (const width of [1100, 280, 320]) {
    await capture('related-sessions-' + width, width, width <= 320);
    assert.ok(await panel.evaluate(el => [el, ...el.querySelectorAll('li,button')].every(n => n.scrollWidth <= n.clientWidth + 1)));
    assert.ok(await panel.locator('time').evaluateAll(nodes => nodes.every(n => getComputedStyle(n).whiteSpace === 'nowrap')));
  }
  await input().press('Escape');
  assert.ok(await summary.evaluate(n => n === document.activeElement && !n.parentNode.open));
  await summary.press('Enter');
  const openChild = button(rows.nth(1), '打开会话');
  assert.match(await openChild.getAttribute('aria-description'), /关联会话.*当前任务/);
  const failure = page.locator('[data-persona-shell="session-jump"]');
  for (const mode of ['unbound', 'throw', 'reject', 'decline']) {
    await page.evaluate(key => { window.probe.mode = key; }, mode);
    await openChild.click();
    await failure.waitFor();
    assert.doesNotMatch(await failure.innerText(), /PRIVATE|child/);
    assert.ok(await input().isVisible());
    assert.equal(await rows.count(), 6);
    if (mode === 'unbound') await page.evaluate(() => window.probe.bind());
  }
  await page.evaluate(() => {
    window.probe.mode = 'late-reject';
    window.probe.unhandled = 0;
    window.addEventListener('unhandledrejection', () => { window.probe.unhandled++; });
  });
  await openChild.click();
  await button(rows.nth(1), '打开中…').waitFor();
  await openChild.waitFor({ timeout: 8000 });
  await failure.waitFor();
  await page.evaluate(() => { window.probe.reject(Error('PRIVATE_LATE_FAILURE')); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.probe.unhandled), 0);
  assert.ok(await input().isVisible());
  await page.evaluate(() => { window.probe.mode = 'success'; });
  await openChild.click();
  await dock.waitFor();
  await page.waitForFunction(() => window.currentWorkSession === 'child' && window.probe.listeners() === 0);
  assert.equal(await failure.count(), 0);
  assert.equal(actions('attach').length + actions('dismiss').length, 0);
  assert.deepEqual((await state()).room.sources, initial.sources);
  assert.deepEqual(await page.evaluate(() => [window.nativeFills, window.nativePersists]), [0, 0]);
  // Hold only the operation under test. An unrelated presence request must
  // neither satisfy the wait nor be prevented from reaching the server.
  const whilePending = async (action, trigger, check) => {
    const url = '**/persona-shell/chat-context', gate = Promise.withResolvers();
    const matches = req => req.url().endsWith('/chat-context') && req.method() === 'POST' && req.postDataJSON()?.action === action;
    const hold = async route => {
      if (matches(route.request())) await gate.promise;
      await route.fallback();
    };
    await page.route(url, hold);
    try {
      await Promise.all([page.waitForRequest(matches, { timeout: 5000 }), trigger()]);
      await check();
    } finally {
      gate.resolve();
      await page.unroute(url, hold);
    }
  };
  await whilePending('open', () => dock.click(), async () => {
    assert.equal(await panel.count(), 0, 'no old actions before the new lease has opened');
  });
  await pending(null);
  await summary.filter({ hasText: '未读更新 5' }).waitFor();
  assert.equal(await input().inputValue(), '这条聊天室草稿先不要发。');
  assert.equal(await sourceControl().getAttribute('data-source-different'), 'true');
  await summary.click();
  assert.deepEqual(await page.evaluate(() => [...new Set(window.probe.read)]), ['work']);
  assert.equal(sourceReads.includes('child'), false);
  await button(rows.first(), '已读').click();
  await summary.filter({ hasText: '未读更新 4' }).waitFor();
  assert.equal(actions('dismiss').at(-1).context.noticeId, 'child:5');
  assert.equal(actions('attach').length, 0);

  // A late success must not minimize a different panel opened in the meantime.
  await page.evaluate(() => { window.probe.mode = 'hold'; });
  await button(rows.first(), '打开会话').click();
  await sourceControl().click();
  await page.evaluate(() => { window.probe.resolve(); window.probe.mode = 'success'; });
  assert.match(await button(dialog(), '打开会话').getAttribute('aria-description'), /当前任务/);
  await button(dialog(), '打开会话').click();
  await dock.waitFor();
  await page.waitForFunction(() => window.currentWorkSession === 'work');
  assert.equal(await page.getByLabel('工作会话输入', { exact: true }).inputValue(), 'WORK_ONLY_DO_NOT_READ');
  await dock.click();
  await input().waitFor();
  await sourceControl().click();
  await pending('question');
  await summary.filter({ hasText: '待处理 1' }).waitFor();
  await summary.click();
  await button(rows.first(), '打开会话').click();
  await dock.waitFor();
  assert.equal(actions('dismiss').length, 1);
  await pending(null);
  await dock.click();
  await summary.click();
  assert.equal(sourceReads.includes('child'), false);
  await button(rows.first(), '接入参考').press('Enter');
  await waitSources(2);
  assert.ok(await summary.evaluate(el => el === document.activeElement));
  assert.ok(sourceReads.includes('child'));
  assert.equal(actions('attach').length, 1);
  assert.equal(actions('attach')[0].context.sessionId, 'child');
  assert.equal(await button(panel, '接入参考').count(), 0);
  assert.equal(await input().inputValue(), '这条聊天室草稿先不要发。');
  await panel.locator('[data-kind=pending]').first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.probe.opens), ['child','child','child','child','child','child','work','work']);
  for (const left of [3, 2, 1]) {
    await button(panel, '已读').first().press('Enter');
    await summary.filter({ hasText: '未读更新 ' + left }).waitFor();
  }
  await page.evaluate(() => { window.probe.mode = 'broken-status'; window.probe.emit(null); });
  await panel.locator('[data-kind=pending]').waitFor({ state: 'detached' });
  const dismiss = () => button(panel, '已读').press('Enter');
  await whilePending('dismiss', dismiss, async () => {
    await page.evaluate(() => { window.probe.mode = 'success'; window.probe.emit('question'); });
    await summary.filter({ hasText: '待处理 2' }).waitFor();
  });
  await button(panel, '已读').waitFor({ state: 'detached' });
  assert.ok(await summary.evaluate(el => el === document.activeElement));
  assert.deepEqual(await rows.locator('strong').allTextContents(), ['等待回答', '等待授权']);
  end('child', 6, 'completed');
  await sourceControl().click();
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/chat-context') &&
    r.request().method() === 'POST' && r.request().postDataJSON().action === 'refresh'),
    button(dialog(), '刷新参考').click()]);
  await sourceControl().click();
  await summary.filter({ hasText: '未读更新 1' }).click();
  // The last pending native request can disappear while an acknowledgement
  // is on the wire. Removing the last card must hand focus to the composer.
  await whilePending('dismiss', dismiss, async () => {
    await page.evaluate(() => window.probe.release('uiSession.sessionStatus'));
    await page.waitForFunction(() => window.probe.listeners() === 0);
    await panel.locator('[data-kind=pending]').waitFor({ state: 'detached' });
  });
  await panel.waitFor({ state: 'detached' });
  assert.ok(await input().evaluate(el => el === document.activeElement));
  assert.equal(await input().inputValue(), '这条聊天室草稿先不要发。');

  const summarize = dialog().getByRole('checkbox', { name: '本条整理工作参考' });
  await summarize.check();
  await sourceControl().click();
  for (const remaining of [1, 0]) {
    await dialog().getByRole('button', { name: /^移除来源/ }).first().click();
    await waitSources(remaining);
    if (remaining) assert.equal(await summarize.isChecked(), false, 'the new scope must not reuse an old opt-in');
    else assert.equal(await summarize.count(), 0);
  }
  await button(dialog(), '接入当前会话').click();
  await waitSources(1);
  assert.equal(await summarize.isChecked(), false, 'the first source immediately restores the unchecked option');
  assert.equal(await input().inputValue(), '这条聊天室草稿先不要发。');
}
