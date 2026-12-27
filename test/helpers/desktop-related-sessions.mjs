import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';

// The isolated Desktop owns the sessions, question UI, drafts and navigation.
// A loopback model and an optional notification recorder keep the test local.
export async function startRelatedSessionFixture({ sessions = true, notifications = false, search = false } = {}) {
  const titleA = '甲项目已检查，保留日历视图。', titleB = '乙项目已检查，保留导出选项。';
  const promptA = '检查甲项目的日历视图。', promptB = '检查乙项目的导出选项。';
  const roomDraft = '房间草稿，保留。', nativeDraft = '乙项目的草稿，先不发送。';
  const question = '选择本次的示例样式';
  const summaries = [], validSummary = '配置改好了，回归测试还没运行。';
  let ask = false, title = titleA, calls = 0, inRoom = false, directed = false, roomReply = '就保留周末的配色。';
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { return res.writeHead(400).end(); }
    if (!Array.isArray(body?.messages)) return res.writeHead(400).end();
    const requestQuestion = ask && body.tools?.some(tool => tool.function?.name === 'ask_user_question');
    const id = 'fixture-' + (++calls);
    const emit = (delta, finish_reason = null) => {
      const packet = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now()/1000), model: 'local-demo',
        choices: [{ index: 0, delta, finish_reason }] };
      res.write('data: ' + JSON.stringify(packet) + '\n\n');
    };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    emit({ role: 'assistant' });
    const packets = body.messages.flatMap(m => typeof m.content === 'string' ? [m.content] : (m.content ?? []).map(b => b.text));
    const facts = packets.find(t => t?.startsWith('本轮事实：'));
    if (notifications && facts) {
      summaries.push({ facts, max: body.max_tokens ?? body.max_completion_tokens,
        leaked: JSON.stringify(body).includes('PRIVATE_DEMO') });
      emit({ content: summaries.length === 1 ? validSummary : '配置改好了。' });
    } else if (requestQuestion) {
      ask = false;
      const args = { questions: [{ id: 'theme', header: '选择样式', question,
        options: [{ label: '浅色', description: '浅色背景' }, { label: '深色', description: '深色背景' }] }] };
      emit({ tool_calls: [{ index: 0, id: 'ask-theme', type: 'function',
        function: { name: 'ask_user_question', arguments: JSON.stringify(args) } }] });
    } else if (inRoom) {
      const director = packets.find(t => t?.includes('chat-room-director'));
      if (director) {
        const choice = director.match(/"choiceId"\s*:\s*"(c\d+)"/u)?.[1];
        emit({ content: !directed && choice ? choice + ' N' : 'WAIT' });
        directed = true;
      } else emit({ content: JSON.stringify({ messages: [roomReply] }) });
    } else emit({ content: title });
    emit({}, requestQuestion ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  server.unref();
  return {
    patch: `- id: llm-pi-ai
  config:
    providers:
      local-demo:
        api: openai-completions
        displayName: Local test
        apiKeyEnv: PERSONA_LOCAL_FIXTURE
        baseURL: http://127.0.0.1:${server.address().port}/v1
        models:
          - id: local-demo
            name: Sandbox Demo
            input: [text]
            contextWindow: 131072
            maxTokens: 4096`,
    env: { PERSONA_LOCAL_FIXTURE: 'local-test-only' },
    close() { server.closeAllConnections(); server.close(); },
    async verify(page, request, output) {
      page.setDefaultTimeout(12000);
      const text = label => page.getByText(label, { exact: true }).first();
      const field = page.locator('[role=textbox][contenteditable=true]').first();
      const room = page.getByRole('dialog', { name: '聊天室', exact: true });
      const input = room.getByLabel('发送给角色的消息');
      const panel = room.locator('.dsh-persona-context-notices');
      const restore = page.getByRole('button', { name: /还原聊天室/ });
      const send = async message => {
        await page.getByRole('button', { name: /选择模型，当前.*Sandbox Demo/ }).waitFor();
        await field.click();
        await page.keyboard.insertText(message);
        await page.keyboard.press('Enter');
      };
      const selected = async () => {
        const { id, sources, primarySessionId } = (await request('chat')).value.room;
        return { id, sources, primarySessionId };
      };
      await page.getByRole('button', { name: '请选择模型' }).click();
      await text('Sandbox Demo').click();
      let notificationCheck;
      if (notifications) {
        notificationCheck = await verifyNotifications({ page, request, text, send, summaries, validSummary,
          setReport(value) { title = value; } });
        if (!sessions && !search) return { phase: 'completion-notifications-e2e', ...notificationCheck };
        title = titleA;
        await text('新会话').click();
      }
      const verifySearch = async () => {
        const { checkDesktopSearch } = await import('./desktop-search.mjs');
        inRoom = directed = ask = false;
        return checkDesktopSearch({ page, text, room, input, send, selected, output, restore, roomDraft,
          count:()=>calls, enterRoom:value=>{inRoom=true;roomReply=value;}, setReply:value=>{title=value;} });
      };
      if (search && !sessions) return { phase:'chat-search', ...await verifySearch(), notificationCheck };
      await send(promptA);
      await text('阅读报告').waitFor();
      await text('聊天室').click();
      await room.locator('button[data-source-count="1"]').waitFor();
      await input.fill(roomDraft);
      const initial = await selected();
      assert.equal(initial.sources.length, 1);
      ask = true;
      await send('询问我想用的示例样式。');
      await panel.locator('summary').filter({ hasText: '待处理 1' }).waitFor();
      title = titleB;
      await text('新会话').click();
      await send(promptB);
      await text(promptB).waitFor();
      await room.locator('button[data-source-different=true]').waitFor();
      await text('阅读报告').waitFor();
      await field.click();
      await page.keyboard.insertText(nativeDraft);
      await panel.locator('summary').click();
      await panel.getByText('等待回答', { exact: true }).waitFor();
      assert.doesNotMatch(await panel.innerText(), /示例样式|深色背景|浅色背景/);
      await page.screenshot({ path: path.join(output, 'pending-question.png') });
      const beforeJump = calls;
      await panel.getByRole('button', { name: '打开会话', exact: true }).click();
      await restore.waitFor();
      await text(question).waitFor();
      await text(promptA).waitFor();
      assert.deepEqual(await selected(), initial);
      assert.equal(calls, beforeJump);
      await restore.click();
      await room.locator('button[data-source-different=false]').waitFor();
      assert.equal(await input.inputValue(), roomDraft);
      await panel.locator('summary').filter({ hasText: '待处理 1' }).waitFor();
      title = titleA;
      await text('跳过').click();
      await panel.locator('summary').filter({ hasText: '待处理 1' }).waitFor({ state: 'hidden' });
      // Let the normal room refresh deliver its historical notice.
      await panel.locator('summary').filter({ hasText: '未读更新 1' }).waitFor({ timeout: 30000 });
      if (!await panel.evaluate(n => n.open)) await panel.locator('summary').click();
      await panel.getByText('本轮结束', { exact: true }).waitFor();
      await text(titleB).click();
      await text(promptB).waitFor();
      await page.waitForFunction(draft => [...document.querySelectorAll('[contenteditable=true]')]
        .some(el => el.textContent.includes(draft)), nativeDraft);
      assert.equal(await input.inputValue(), roomDraft);
      await page.screenshot({ path: path.join(output, 'returned-drafts.png') });
      const beforeSource = calls;
      await panel.getByRole('button', { name: '已读', exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
      await room.getByRole('button', { name: '参考来源', exact: true }).click();
      await room.getByRole('button', { name: '打开会话', exact: true }).click();
      await restore.waitFor();
      await text(promptA).waitFor();
      assert.deepEqual(await selected(), initial);
      assert.equal(calls, beforeSource);

      // Use an explicit local checklist. The only simulated chat here is
      // triggered by sending the user's own message to the room.
      await restore.click();
      await room.locator('button[data-source-different=false]').waitFor();
      if (await room.getByRole('button', { name: '刷新参考' }).isVisible())
        await room.getByRole('button', { name: '收起来源', exact: true }).click();
      inRoom = true;
      const topic = '只保留日历视图的周末配色。';
      await input.fill(topic);
      await input.press('Enter');
      await room.locator('[data-chat-bubble]').first().waitFor();
      await room.getByRole('button', { name: '整理工作指令', exact: true }).click();
      const work = room.getByRole('region', { name: '工作指令草稿', exact: true });
      await work.getByRole('checkbox', { name: /选择原话 我.*周末配色/ }).check();
      const beforeFill = calls;
      await work.getByRole('button', { name: '按原话生成清单' }).click();
      await work.getByText('已按原话整理，可直接编辑。没有调用模型。').waitFor();
      await work.getByRole('button', { name: '填入当前工作输入框' }).click();
      const receipt = work.locator('.dsh-chat-work-receipt');
      await receipt.waitFor();
      await page.waitForFunction(message => [...document.querySelectorAll('[contenteditable=true]')]
        .some(el => el.textContent.includes(message)), topic);
      const filled = await field.innerText();
      assert.ok(filled.includes(topic));
      await text(titleB).click();
      await work.locator('[data-other-target]').first().waitFor();
      await page.waitForFunction(draft => [...document.querySelectorAll('[contenteditable=true]')]
        .some(el => el.textContent.includes(draft)), nativeDraft);
      assert.equal((await field.innerText()).trim(), nativeDraft);
      await receipt.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, 'draft-receipt.png') });
      await receipt.getByRole('button', { name: '打开会话' }).click();
      await restore.waitFor();
      await text(promptA).waitFor();
      await page.waitForFunction(message => [...document.querySelectorAll('[contenteditable=true]')]
        .some(el => el.textContent.includes(message)), topic);
      assert.equal(await field.innerText(), filled);
      assert.deepEqual(await selected(), initial);
      assert.equal(calls, beforeFill);
      if (search) { await restore.click(); await room.getByRole('button',{name:'关闭聊天室',exact:true}).click(); await text('新会话').click(); }
      return { phase: 'related-sessions', model: 'loopback', pending: 'question', nativeJumps: 3,
        ...(search ? {search:await verifySearch()} : {}),
        extraCallsOnJump: 0, nativeFill: true, retainedBothDrafts: true, fixedSources: true, notificationCheck };
    },
  };
}

// Exercise the real task end, Host state stream, client claim and usage meter.
// Never grant OS permission, raise an actual toast or inspect a user's sessions.
async function verifyNotifications({ page, request, text, send, summaries, validSummary, setReport }) {
  await page.evaluate(() => {
    window.banners = [];
    Object.defineProperty(window, 'Notification', { configurable: true, value: class Recorder {
      static permission = 'granted';
      constructor(title, { body }) {
        this.row = { title, body };
        window.banners.push(this.row);
      }
      close() { this.row.closed = true; }
    } });
  });
  const claims = [], outcomes = [];
  const collect = response => {
    if (response.url().endsWith('/persona-shell/completion-notification')) claims.push(response);
  };
  const enable = async (on, mode) => {
    const result = await request('settings', { completionNotifications: on, completionNotificationMode: mode });
    assert.equal(result.status, 200);
    assert.equal(result.value.settings.completionNotificationMode, mode);
  };
  const check = async (report, outcome, calls) => {
    const index = outcomes.length + 1, prompt = '检查演示项目，第 ' + index + ' 轮。';
    setReport(report);
    if (index > 1) await text('新会话').click();
    await send(prompt);
    await text(prompt).waitFor();
    await text('阅读报告').waitFor();
    if (outcome === 'off') {
      await page.waitForFunction(() => window.banners.every(n => n.closed));
      assert.equal(await page.evaluate(() => window.banners.length), index - 1);
    } else {
      await page.waitForFunction(n => window.banners.length >= n, index);
      const banners = await page.evaluate(() => window.banners);
      assert.equal(banners.length, index);
      assert.equal(banners.at(-1).title, '大肥鱼');
      if (outcome === 'generated') assert.equal(banners.at(-1).body, validSummary);
      else assert.ok(['鲸鲸回来啦。', '这轮忙完啦，鲸鲸冒个泡。'].includes(banners.at(-1).body));
      const { receipt } = await claims.at(-1).json();
      assert.equal(receipt?.outcome ?? 'preset', outcome);
      if (receipt) assert.equal(receipt.dispatched, ['generated', 'invalid'].includes(outcome));
    }
    assert.equal(claims.length, outcome === 'off' ? index - 1 : index);
    assert.equal(summaries.length, calls);
    assert.deepEqual((await request('settings')).value.completions, []);
    outcomes.push(outcome);
  };
  const report = '已修改配置。\n\n回归测试尚未运行。\n\n示例路径 C:/PRIVATE_DEMO/release.txt';
  page.on('response', collect);
  try {
    await enable(true, 'preset');
    await check(report, 'preset', 0);
    await enable(true, 'brief');
    await check(report, 'generated', 1);
    await check(report, 'invalid', 2);
    await check('已修改配置，但 \x60npm test\x60 失败。', 'no-facts', 2);
    await enable(false, 'preset');
    await check('新手指南补充了快捷键说明。', 'off', 2);
    for (const summary of summaries) assert.deepEqual(summary,
      { facts: '本轮事实：已修改配置；回归测试尚未运行', max: 96, leaked: false });
    const usage = (await request('model-usage?days=1')).value;
    assert.equal(usage.purposes.find(p => p.purpose === 'completion-notification')?.calls, 2);
    return { outcomes, claims: claims.length, simulatedCalls: summaries.length };
  } finally { page.off('response', collect); }
}
