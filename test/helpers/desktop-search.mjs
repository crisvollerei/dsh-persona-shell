import assert from 'node:assert/strict';
import path from 'node:path';

// Real 0.4 Desktop, index, sessions, reader and room. Only the inference server
// is synthetic. Run with --chat-search so older Desktop builds can stay covered.
export async function checkDesktopSearch({ page, text, room, input, send, selected, output, restore, roomDraft,
  count, enterRoom, setReply }) {
  const prompt = '请核对去年冬季例会确定的蓝桉配色。';
  const button = (root,name) => root.getByRole('button',{name,exact:true});
  const source = room.locator('#dsh-persona-chat-source-panel');
  const search = source.getByRole('region',{name:'工作会话搜索'});
  const box = search.getByRole('searchbox');
  const hit = search.locator('article').first();
  const reader = page.getByRole('dialog',{name:'报告阅读页',exact:true});
  const screenshot = name => room.screenshot({path:path.join(output,name+'.png'),timeout:8000});
  const waitSelection = n => room.locator('button[data-source-count="'+n+'"]').waitFor();
  const find = async term => {
    await box.fill(term);
    await box.press('Enter');
    await search.locator(':scope > [role=status]').filter({hasText:/^(找到|没有找到)/}).waitFor();
    return search.locator('article').count();
  };

  setReply('复核记录。日历页已将周末配色改为湖蓝色，保留节假日标记。');
  await send(prompt);
  await text('阅读报告').waitFor();
  setReply('日历页已将假期标记改为樱花粉，保留周末配色。');
  await send('再调整一下假期的标记。');
  await page.getByText('阅读报告',{exact:true}).nth(1).waitFor();
  await text('新会话').click();
  setReply('复核记录。已调整导出按钮的位置，检查通过。');
  await send('请检查今天的导出按钮。');
  await text('阅读报告').waitFor();
  await text('聊天室').click();
  await waitSelection(1);
  await input.fill(roomDraft);
  const initial = await selected();
  await button(room,'参考来源').click();
  const list = source.getByLabel('选择项目',{exact:true});
  const projects = await list.locator('option').allTextContents();
  assert.ok(projects.length>1 && !projects.includes('未命名项目'));
  await list.selectOption({index:1});
  await source.getByLabel('选择参考会话',{exact:true}).locator('option').nth(2).waitFor({state:'attached'});
  await list.selectOption({index:0});
  const before = count();
  assert.equal(await find('从未存在的临时条目'),0);
  // Hold already received responses to exercise delivery after cancellation.
  // Neither the order of hits nor the order of network callbacks is fixed.
  assert.equal(await find('复核记录'),2);
  await box.press('Control+f');
  assert.equal(await box.inputValue(),'复核记录');
  assert.equal(await search.locator('article').count(),2);
  const first = search.locator('article').filter({hasText:'导出按钮'});
  const last = search.locator('article').filter({hasText:'湖蓝色'});
  await page.evaluate(() => {
    const original = window.fetch;
    const held = window.reportResponses = { original, rows:[] };
    window.fetch = async (input, init) => {
      const result = await original.call(window, input, init);
      if (!String(input).endsWith('/report-search')) return result;
      const data = await result.clone().json();
      return new Promise(resolve => held.rows.push({
        length:data.items?.length, signal:init.signal, release:() => resolve(result),
      }));
    };
  });
  try {
    await button(first,'阅读报告').click();
    await page.waitForFunction(() => window.reportResponses.rows.length === 1);
    await button(last,'阅读报告').click();
    await page.waitForFunction(() => window.reportResponses.rows.length === 2);
    assert.deepEqual(await page.evaluate(() => window.reportResponses.rows.map(r => [r.length,r.signal.aborted])),
      [[1,true],[1,false]]);
    await page.evaluate(() => window.reportResponses.rows[0].release());
    await button(first,'阅读报告').waitFor();
    await page.evaluate(() => window.reportResponses.rows[1].release());
    await reader.locator('.rr-content').getByText(/湖蓝色/).first().waitFor();
    assert.doesNotMatch(await reader.innerText(),/导出按钮/);
    await restore.waitFor();
    assert.equal(await button(reader,'固定到右栏').count(),0);
    assert.ok(await reader.evaluate(el=>el.contains(document.activeElement)),'minimizing chat must not steal reader focus');
  } finally {
    await page.evaluate(() => {
      window.fetch = window.reportResponses.original;
      for (const r of window.reportResponses.rows) r.release();
      delete window.reportResponses;
    });
  }
  await page.keyboard.press('Escape');
  await reader.waitFor({state:'detached'});
  assert.ok(await restore.evaluate(el=>el===document.activeElement),'closing the report returns to the room dock');
  await restore.click();
  await waitSelection(1);
  assert.equal(await find('复核记录'),2);
  await button(first,'阅读报告').click();
  await reader.locator('.rr-content').getByText(/导出按钮/).first().waitFor();
  await button(reader,'固定到右栏').waitFor();
  await button(reader,'关闭报告阅读页').click();
  await restore.click();
  await waitSelection(1);
  assert.deepEqual(await selected(),initial);
  assert.equal(await input.inputValue(),roomDraft);
  assert.equal(await find('湖蓝色'),1);
  assert.equal(await hit.getAttribute('data-field'),'response');
  assert.equal(await hit.locator('mark').first().innerText(),'湖蓝色');
  await screenshot('work-response');
  await button(hit,'阅读报告').click();
  await reader.locator('.rr-content').getByText(/湖蓝色/).first().waitFor();
  assert.doesNotMatch(await reader.innerText(),/樱花粉/);
  await button(reader,'关闭报告阅读页').click();
  await restore.click();
  await waitSelection(1);
  assert.equal(await input.inputValue(),roomDraft);
  assert.equal(await box.inputValue(),'');
  assert.equal(await find('日历页'),1);
  await button(hit,'阅读报告').click();
  const reports = hit.locator('.dsh-work-reports button');
  await reports.nth(1).waitFor();
  assert.equal(await reports.count(),2);
  await screenshot('work-reports');
  await reports.filter({hasText:'樱花粉'}).click();
  await reader.locator('.rr-content').getByText(/樱花粉/).first().waitFor();
  await button(reader,'关闭报告阅读页').click();
  await restore.click();
  await waitSelection(1);
  assert.equal(await find('蓝桉配色'),1);
  assert.equal(await hit.getAttribute('data-field'),'prompt');
  assert.equal(await hit.locator('mark').first().innerText(),'蓝桉配色');
  assert.equal(await button(hit,'阅读报告').count(),0);
  await screenshot('work-prompt');
  assert.deepEqual(await selected(),initial);
  await button(hit,'打开会话').click();
  await restore.waitFor();
  await text(prompt).waitFor();
  assert.deepEqual(await selected(),initial);
  await restore.click();
  await waitSelection(1);
  assert.equal(await box.inputValue(),'');
  await find('蓝桉配色');
  await button(hit,'接入参考').click();
  await waitSelection(2);
  await button(hit,'已接入').waitFor();
  const linked = await selected();
  assert.equal(linked.primarySessionId,initial.primarySessionId);
  assert.equal(linked.sources.length,2);
  await source.locator('.dsh-persona-source-item').filter({hasNotText:'主要 · '}).first()
    .getByRole('button',{name:/移除来源/}).click();
  await waitSelection(1);
  assert.deepEqual(await selected(),initial);
  assert.equal(await input.inputValue(),roomDraft);
  assert.equal(count(),before);

  // Follow the same session through the host's project picker, including
  // a manual directory refresh and the final ownership check at attach.
  const target = linked.sources.find(id => !initial.sources.includes(id));
  assert.ok(target);
  const choices = source.getByLabel('选择参考会话',{exact:true});
  await list.selectOption({index:1});
  await choices.selectOption(target);
  await button(source,'刷新参考').click();
  await choices.locator('option').nth(2).waitFor({state:'attached'});
  assert.equal(await choices.inputValue(),'');
  assert.equal(await button(source,'接入所选会话').count(),0);
  await choices.selectOption(target);
  await button(source,'接入所选会话').click();
  await waitSelection(2);
  assert.deepEqual(await selected(),linked);
  await source.locator('.dsh-persona-source-item').filter({hasNotText:'主要 · '}).first()
    .getByRole('button',{name:/移除来源/}).click();
  await waitSelection(1);
  assert.deepEqual(await selected(),initial);
  assert.equal(await input.inputValue(),roomDraft);
  assert.equal(count(),before);

  await button(room,'收起来源').click();
  enterRoom('就保留周末的配色。\n\n```text\nＣａｆé正文\n```');
  const earlier = await room.locator('[data-chat-find-body]').filter({hasText:'配色'}).count();
  const chatOnly = '仅作讨论，先给配色起名叫银河薄荷。';
  await input.fill(chatOnly);
  await input.press('Enter');
  await room.locator('[data-chat-message]').filter({hasText:chatOnly})
    .locator('[data-chat-bubble][data-provisional=false]').filter({hasText:'就保留周末的配色。'}).waitFor();
  await input.fill(roomDraft);
  const afterRoom = count();
  await input.press('Control+f');
  const local = room.getByRole('search',{name:'查找本房间消息'});
  const term = local.getByRole('searchbox');
  const current = room.locator('[data-find-current=true]');
  await input.press('Control+f');
  assert.ok(await term.evaluate(el=>document.activeElement===el));
  await room.locator('[data-chat-find-body] [data-code-block-banner]').first().waitFor();
  for(const control of ['复制','自动换行']){
    await term.fill(control);
    await local.getByText('无匹配').waitFor();
  }
  await term.fill('cafe正文');
  await local.getByText('1 / 1',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>Array.from(CSS.highlights.get('dsh-persona-room-hit')??[],r=>r.toString())),['Ｃａｆé正文']);
  await term.fill('配色');
  await local.getByText('1 / '+(earlier+2),{exact:true}).waitFor();
  assert.match(await current.innerText(),/就保留周末/);
  await term.press('Enter');
  await local.getByText('2 / '+(earlier+2),{exact:true}).waitFor();
  assert.match(await current.innerText(),/银河薄荷/);
  await term.press('Shift+Enter');
  assert.match(await current.innerText(),/就保留周末/);
  await term.fill('我 银河薄荷');
  await local.getByText('1 / 1',{exact:true}).waitFor();
  await screenshot('room-find');
  await term.fill('樱花粉');
  await local.getByText('无匹配').waitFor();
  await term.press('Escape');
  assert.equal(await current.count(),0);
  assert.equal(await input.inputValue(),roomDraft);
  await button(room,'参考来源').click();
  assert.equal(await find('银河薄荷'),0);
  assert.equal(await find('就保留周末的配色'),0);
  assert.equal(await find('蓝桉配色'),1);
  assert.equal(count(),afterRoom);
  assert.deepEqual(await selected(),initial);
  return { workSearch:true, primaryUnchanged:true, historicalReports:2, latestReportClick:true, nativeJump:true, attachAndDetach:true, projectAttach:true,
    privateRoom:true, localNavigation:true, markdownFind:true, readerFocus:true, foregroundPin:true, extraModelCalls:0 };
}
