import assert from 'node:assert/strict';

async function checkFindDetails({page,win,editor,local,localInput,current,button}) {
  const thread=win.locator('.dsh-persona-chat-thread');
  const status=local.getByRole('status');
  const highlights=()=>page.evaluate(()=>Array.from(CSS.highlights.get('dsh-persona-room-hit')??[],r=>r.toString()));
  const settled=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const focused=locator=>locator.evaluate(el=>el===document.activeElement);
  await editor.press('Control+f');
  assert.ok(await focused(localInput));
  await localInput.fill('银河薄荷');
  await editor.press('Meta+f');
  assert.ok(await focused(localInput));
  assert.equal(await localInput.evaluate(el=>el.selectionEnd-el.selectionStart),4);
  await button(win,'聊天室子代理').click();
  await button(win,'聊天室子代理').press('Escape');
  assert.equal(await button(win,'聊天室子代理').getAttribute('aria-expanded'),'false');
  assert.ok(await localInput.isVisible(),'Escape closed the foreground popover only');
  const remember=button(win,'记住我的这句').first();
  await remember.press('Enter');
  const dialog=win.getByRole('dialog',{name:'记住这句',exact:true});
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.ok(await localInput.isVisible());

  // A synthetic Markdown subtree adds toolbar controls, hidden MathML and
  // inline formatting without making the browser fixture depend on KaTeX.
  await thread.evaluate(root=>{
    const bubble=document.createElement('div');
    bubble.className='dsh-persona-chat-message';
    bubble.dataset.chatSpeaker='林间小鹿';
    bubble.innerHTML='<div class="dsh-persona-chat-bubble"><div data-chat-find-body>'
      +'<div data-code-block-banner>代码工具栏<button>复制专用</button><button>自动换行</button></div>'
      +'<pre>正文示例</pre><span class="katex-mathml">隐藏公式树</span><math><mi>数学标记</mi></math>'
      +'<span class="katex-html" aria-hidden="true">可见公式</span>'
      +'<p>林间小鹿 İ ＤＳＨＣ Café Cafe\u0301 Øslo oﬃce 这段<strong>加粗</strong>结尾</p>'
      +'<div style="height:1100px"></div><p>超长气泡终点</p></div></div>';
    const stream=document.createElement('div');
    stream.className='dsh-persona-chat-message';
    stream.dataset.provisional='true';
    stream.appendChild(document.createElement('span'));
    root.append(bubble,stream);
    window.roomProbe={bubble,stream};
  });
  try {
    await settled();
    await localInput.fill('超长气泡终点');
    await status.getByText('1 / 1').waitFor();
    const atEnd=()=>thread.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<=1);
    const visibleHit=()=>thread.evaluate(el=>{
      const rect=CSS.highlights.get('dsh-persona-room-hit').values().next().value.getBoundingClientRect();
      const view=el.getBoundingClientRect();
      return rect.top>=view.top-1&&rect.bottom<=view.bottom+1;
    });
    assert.ok(await visibleHit());
    assert.ok(await atEnd());
    assert.equal(await thread.getAttribute('data-following'),'true');
    assert.equal(await win.getByRole('button',{name:/回到最新消息/}).count(),0);
    await thread.evaluate(el=>el.scrollTop=0);
    await settled();
    assert.equal(await visibleHit(),false);
    await localInput.press('Enter');
    assert.ok(await visibleHit(),'Enter repositions even a single hit');
    for (const absent of ['复制专用','自动换行','代码工具栏','隐藏公式树','数学标记','\u0301']) {
      await localInput.fill(absent);
      await local.getByText('无匹配').waitFor();
      assert.deepEqual(await highlights(),[]);
    }
    for (const [term,expected] of [['正文示例',['正文示例']],['可见公式',['可见公式']],['dshc',['ＤＳＨＣ']],
      ['cafe',['Café','Cafe\u0301']],['oslo',['Øslo']],['office',['oﬃce']],['这段加粗结尾',['这段加粗结尾']],
      ['林间 cafe',['Café','Cafe\u0301']]]) {
      await localInput.fill(term);
      await status.getByText('1 / 1').waitFor();
      assert.deepEqual(await highlights(),expected,term);
      assert.ok(await visibleHit(),term);
    }
    await localInput.dispatchEvent('compositionstart');
    await localInput.fill('pinyin');
    await settled();
    assert.equal(await status.innerText(),'1 / 1');
    assert.deepEqual(await highlights(),['Café','Cafe\u0301']);
    await localInput.dispatchEvent('compositionend',{data:'pinyin'});
    await local.getByText('无匹配').waitFor();

    // Observe only the active finder's full transcript scans, without running
    // Playwright selectors during the synthetic stream.
    await localInput.fill('流式转定稿');
    const scans=await thread.evaluate(async root=>{
      const {stream,bubble}=window.roomProbe, original=root.querySelectorAll;
      let calls=0;
      root.querySelectorAll=function(sel){if(sel==='[data-chat-find-body]')calls++;return original.call(this,sel);};
      try {
        const control=bubble.querySelector('button');
        for (let i=0;i<12;i++) {
          stream.firstChild.textContent='流式转定稿'+i;
          control.textContent='按钮'+i;
          await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        await new Promise(resolve=>requestAnimationFrame(resolve));
        return calls;
      } finally {delete root.querySelectorAll;}
    });
    assert.equal(scans,0);
    assert.equal(await current.count(),0);
    await page.evaluate(()=>{
      const {stream}=window.roomProbe;
      stream.dataset.provisional='false';
      stream.firstChild.setAttribute('data-chat-find-body','');
    });
    await local.getByText('1 / 1').waitFor();
    assert.deepEqual(await highlights(),['流式转定稿']);
    await page.evaluate(()=>window.roomProbe.stream.firstChild.firstChild.data='定稿已更新');
    await local.getByText('无匹配').waitFor();
  } finally {
    await page.evaluate(()=>{window.roomProbe.bubble.remove();window.roomProbe.stream.remove();delete window.roomProbe;});
  }
  await settled();
  await localInput.fill('鱼');
  await local.getByText(/^1 \/ [2-9]/).waitFor();
  await localInput.press('F3');
  assert.match(await status.innerText(),/^2 \//);
  await editor.press('Shift+F3');
  assert.match(await status.innerText(),/^1 \//);
  await editor.press('Control+f');
  const opener=button(win,'查找房间消息');
  await opener.evaluate(el=>el.disabled=true);
  await localInput.press('Escape');
  assert.ok(await focused(editor),'disabled original control falls back to composer');
  await opener.evaluate(el=>el.disabled=false);
  await opener.click();
}

// Hold the render commit independently from the network. The previous view is
// still mounted when the final report arrives, even though chat has closed.
async function checkLateReport({page,win,button,lookup,service,waitSources}) {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.evaluate(()=>{
    window.chatUiAPI.mountWorkSearch({inject:(_,setup)=>setup({
      get:()=>({async *searchStream(){
        yield {type:'matches',items:[{sessionId:'other',field:'response',title:'旧任务',snippet:'历史定稿'}]};
        yield {type:'done',complete:true,available:true,hasMore:false};
      }}),
      effect:setup=>{window.dropSearch=setup();},
    })});
  });
  for (const action of ['最小化聊天室','关闭聊天室']) {
    await page.waitForFunction(()=>!document.activeViewTransition);
    await lookup('历史定稿');
    await page.evaluate(()=>{
      const fetch=window.fetch,transition=document.startViewTransition;
      const probe=window.lateReport={fetch,transition};
      const record={seq:20,hash:'a'.repeat(64),excerpt:'历史定稿'};
      window.fetch=async (url,init)=>{
        if(String(url).endsWith('/report-search'))return Response.json({items:[record]});
        if(String(url).includes('/report-visualization?'))return new Promise(resolve=>{
          probe.release=()=>resolve(Response.json({available:true,source:{
            ...record,sessionId:'other',text:record.excerpt,blocks:[],
          }}));
        });
        return fetch.call(window,url,init);
      };
      document.startViewTransition=commit=>{
        const done=new Promise(resolve=>{probe.commit=()=>{commit();resolve();};});
        return {ready:done,finished:done,updateCallbackDone:done,skipTransition:probe.commit};
      };
    });
    try {
      await button(service,'阅读报告').click();
      await page.waitForFunction(()=>!!window.lateReport.release);
      const result=await button(win,action).evaluate(async el=>{
        el.click();
        window.lateReport.release();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        return {held:!!window.lateReport.commit,mounted:el.isConnected,target:window.reportReadingRuntime.target};
      });
      assert.deepEqual(result,{held:true,mounted:true,target:null},action);
    } finally {
      await page.evaluate(()=>{
        const probe=window.lateReport;
        window.fetch=probe.fetch;
        document.startViewTransition=probe.transition;
        probe.commit?.();
        delete window.lateReport;
      });
    }
    if(action==='最小化聊天室'){
      await page.getByRole('button',{name:/^还原聊天室/}).click();
      await waitSources(1);
    }
  }
  await win.waitFor({state:'detached'});
  await page.evaluate(()=>window.dropSearch());
}

// Exercise old hosts, reconnects, late replies and narrow layouts independently
// of the Desktop scenario that uses the actual session search service.
export async function checkRoomSearch({page,open,input,dialog,state,sourceControl,send,settled,capture,sourceReads,calls,workspaceList,waitSources}) {
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  await open();
  const win=dialog(), editor=input();
  await send('气泡顺序');await settled();
  await send('银河薄荷与 ＤＳＨ');await settled();
  await editor.fill('草稿不参与搜索');
  const snapshot=await state(),before=calls.length;
  const sources=win.locator('.dsh-persona-chat-sources');
  const service=sources.getByRole('region',{name:'工作会话搜索'});
  const term=service.getByRole('searchbox');
  const local=win.getByRole('search',{name:'查找本房间消息'}), localInput=local.getByRole('searchbox');
  const current=win.locator('[data-find-current=true]');
  const geometry=async()=>{
    const bad=await win.evaluate(root=>[...root.querySelectorAll('.dsh-persona-chat-room-tools,.dsh-persona-chat-sources,.dsh-chat-query,.dsh-work-hit')]
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className));
    assert.deepEqual(bad,[]);
    assert.ok(await sourceControl().evaluate(el=>el.getBoundingClientRect().width>=18));
  };
  await button(win,'查找房间消息').click();
  await checkFindDetails({page,win,editor,local,localInput,current,button});
  await localInput.fill('草稿不参与搜索');
  await local.getByText('无匹配').waitFor();
  await localInput.fill('我 dsh');
  await local.getByText('1 / 1').waitFor();
  assert.match(await current.innerText(),/银河薄荷/);
  await localInput.fill('大鱼 第三句');
  await current.filter({hasText:'鱼说完第三句。'}).waitFor();
  await localInput.fill('鱼');
  await button(local,'上一条匹配消息').click();
  await button(local,'下一条匹配消息').click();
  await localInput.fill('鱼接着');
  await current.filter({hasText:'鱼接着说第二句。'}).waitFor();
  await page.emulateMedia({forcedColors:'active'});
  await capture('find-contrast',320,false);
  assert.ok(await current.locator('.dsh-persona-chat-bubble').evaluate(el=>getComputedStyle(el).outlineStyle==='solid'));
  await page.emulateMedia({forcedColors:'none'});
  for(const width of [280,320,1100]){
    await capture('find-'+width,width,width!==1100);
    await geometry();
  }
  await localInput.press('Escape');
  assert.equal(await current.count(),0);
  assert.equal(await page.evaluate(()=>CSS.highlights?.has('dsh-persona-room-hit')??false),false);
  await editor.press('Control+f');
  assert.equal(await localInput.inputValue(),'');
  await localInput.press('Escape');
  assert.ok(await editor.evaluate(el=>el===document.activeElement));
  await sourceControl().click();
  await sources.getByLabel('选择项目',{exact:true}).waitFor();
  assert.equal(await service.count(),0);
  const reads=sourceReads.length;
  await page.evaluate(()=>{
    const sessionService={async *searchStream(request,signal) {
      const term=request.query;
      window.searchRequests.push({...request});
      const done={type:'done',complete:true,available:true,hasMore:false};
      if(term==='旧任务') {
        await new Promise(resolve=>{window.lateMatch=resolve;signal.addEventListener('abort',()=>window.searchStops++);});
      }
      if(term==='无索引'){yield {...done,available:false};return;}
      if(term==='分页延迟'&&request.seen){
        await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
        return;
      }
      if(term==='长标题'){
        const title='这是很长的工作会话标题'.repeat(10);
        yield {type:'matches',items:[{sessionId:'other',field:'title',title,snippet:title,highlights:[{start:0,end:2}]}]};
        yield done;return;
      }
      if(term==='断开')throw Error('PRIVATE_ERROR');
      const tools=term==='工具';
      yield {type:'matches',items:[{sessionId:request.seen?'remote':'other',field:tools?'tool-call':'response',
        title:'任务名称'.repeat(30),snippet:tools?'PRIVATE_ARGS':'配色<img onerror=alert(0)>'+term,
        highlights:[{start:0,end:2}]}]};
      yield {...done,hasMore:!request.seen};
    }};
    window.searchRequests=[];window.searchStops=0;
    window.chatUiAPI.mountWorkSearch({inject([id],setup){
      if(id==='sessions')setup({get:()=>sessionService,effect:fn=>{window.dropSearch=fn();},
        on:(name,fn)=>{if(name==='connection/reset')window.resetSearch=fn;}});
    }});
  });
  const lookup=async value=>{await term.fill(value);await term.press('Enter');};
  await term.fill('只输入');
  assert.deepEqual(await page.evaluate(()=>window.searchRequests),[]);
  await lookup('旧任务');
  await button(service,'停止').waitFor();
  await term.press('Control+f');
  assert.equal(await term.inputValue(),'旧任务');
  assert.equal(await local.count(),0);
  assert.equal(await page.evaluate(()=>window.searchStops),0);
  await lookup('新查询');
  await service.getByText('找到 1 个会话').waitFor();
  await page.evaluate(()=>window.lateMatch());
  assert.equal(await page.evaluate(()=>window.searchStops),1);
  assert.match(await service.innerText(),/新查询/);
  assert.doesNotMatch(await service.innerText(),/旧任务/);
  assert.equal(await service.locator('img').count(),0);
  await button(service,'更多结果').click();
  await service.getByText('找到 2 个会话').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.searchRequests.at(-1).seen),['other']);
  await button(service,'阅读报告').first().click();
  await service.getByText(/定稿暂不可读/).waitFor();
  for(const width of [280,320,1100]){
    await capture('search-'+width,width,width!==1100);
    await geometry();
  }
  await lookup('长标题');
  await service.locator('.dsh-work-title .dsh-work-excerpt').waitFor();
  await page.setViewportSize({width:280,height:850});
  await geometry();
  await page.setViewportSize({width:1100,height:850});
  await lookup('分页延迟');
  await button(service,'更多结果').waitFor();
  await page.evaluate(()=>{
    const before=window.fetch,timer=window.setTimeout;
    const probe=window.slowPage={before,timer};
    window.setTimeout=function(fn,ms,...args){
      if(ms===10000&&!probe.expire)probe.expire=fn;
      return timer.call(window,fn,ms,...args);
    };
    window.fetch=(url,init)=>{
      if(!String(url).endsWith('/report-search'))return before.call(window,url,init);
      probe.lookup=init.signal;
      return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));
    };
  });
  try {
    await button(service,'更多结果').click();
    await button(service,'阅读报告').click();
    await button(service,'正在核对…').waitFor();
    await page.evaluate(()=>window.slowPage.expire());
    await service.getByText(/搜索超时/).waitFor();
    assert.ok(await button(service,'阅读报告').isEnabled(),'timeout leaves the retained row actionable');
    assert.equal(await page.evaluate(()=>window.slowPage.lookup.aborted),true);
  } finally {
    await page.evaluate(()=>{window.fetch=window.slowPage.before;window.setTimeout=window.slowPage.timer;delete window.slowPage;});
  }
  await button(service,'阅读报告').click();
  await service.getByText(/定稿暂不可读/).waitFor();
  await lookup('工具');
  await service.getByText('仅显示命中类型，请打开会话查看。').waitFor();
  assert.doesNotMatch(await service.innerText(),/PRIVATE_ARGS/);
  assert.equal(await button(service,'阅读报告').count(),0);
  await lookup('无索引');
  await service.getByText(/全文搜索不可用/).waitFor();
  await lookup('断开');
  await service.getByText(/暂时无法搜索/).waitFor();
  assert.doesNotMatch(await service.innerText(),/PRIVATE_ERROR/);
  await lookup('旧任务');
  await button(service,'停止').click();
  await page.evaluate(()=>window.lateMatch());
  await service.getByText('已停止搜索。').waitFor();
  assert.equal(await page.evaluate(()=>window.searchStops),2);
  await lookup('旧任务');
  await button(service,'停止').waitFor();
  await page.evaluate(()=>{window.resetSearch();window.lateMatch();});
  await page.waitForFunction(()=>window.searchStops===3);
  assert.equal(await term.inputValue(),'');
  await lookup('旧任务');
  await button(service,'停止').waitFor();
  await page.evaluate(()=>{window.dropSearch();window.lateMatch();});
  await service.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.searchStops),4);
  assert.equal(await editor.inputValue(),'草稿不参与搜索');
  assert.equal(sourceReads.length,reads);
  assert.equal(calls.length,before);
  assert.deepEqual((await state()).room.sources,snapshot.room.sources);

  const projects=sources.getByLabel('选择项目',{exact:true});
  const sessions=sources.getByLabel('选择参考会话',{exact:true});
  const attach=button(sources,'接入所选会话');
  const refresh=button(sources,'刷新参考');
  await projects.selectOption('project-b');
  await sessions.selectOption('remote');
  await attach.waitFor();
  const previous=workspaceList.pop();
  workspaceList.push({id:'project-c',path:'D:/work/Added',sessionIds:['remote']});
  await refresh.click();
  await projects.locator('option[value="project-c"]').waitFor({state:'attached'});
  assert.equal(await projects.inputValue(),'');
  assert.equal(await sessions.count(),0);
  assert.equal(await attach.count(),0);
  await projects.selectOption('project-c');
  await sessions.selectOption('remote');
  workspaceList[1]={id:'project-c',path:'D:/work/Renamed',sessionIds:[]};
  workspaceList.push(previous);
  await refresh.click();
  await sessions.getByRole('option',{name:'没有可用会话'}).waitFor({state:'attached'});
  assert.equal(await projects.locator('option:checked').textContent(),'Renamed');
  assert.equal(await attach.count(),0);
  await projects.selectOption('project-b');
  await sessions.selectOption('remote');
  // The session moved after the list opened but before the click.
  workspaceList.pop();
  await attach.click();
  await sources.getByText(/项目或会话归属已变化/).waitFor();
  assert.deepEqual((await state()).room.sources,snapshot.room.sources);
  workspaceList.splice(1,1,previous);
  await refresh.click();
  await projects.selectOption('project-b');
  await sessions.selectOption('remote');

  // Let the actual Host commit, then simulate losing only its receipt.
  // Deliver that response after recovery to verify the older revision is inert.
  await page.evaluate(()=>{
    const original=window.fetch;
    const probe=window.contextReceipt={original,sent:0};
    window.fetch=async (url,init)=>{
      if (!String(url).endsWith('/chat-context') || !init?.body || JSON.parse(init.body).action!=='attach')
        return original.call(window,url,init);
      probe.sent++;
      const result=await original.call(window,url,init);
      const body=await result.json();
      probe.accepted=result.ok && body.sources.some(s=>s.sessionId==='remote');
      return new Promise(resolve=>{probe.release=()=>resolve(Response.json(body));});
    };
  });
  try {
    await attach.click();
    await page.waitForFunction(()=>window.contextReceipt.accepted);
    await button(win,'最小化聊天室').click();
    await page.getByRole('button',{name:/^还原聊天室/}).click();
    assert.ok(await button(win,'发送').isDisabled());
    await win.getByText(/未收到上次操作的确认/).waitFor({timeout:18000});
    await waitSources(2);
    assert.ok(await button(win,'发送').isEnabled());
    assert.equal(await editor.inputValue(),'草稿不参与搜索');
    await button(win,'知道了').click();
    await win.getByRole('button',{name:/移除来源另一项目会话/}).click();
    await waitSources(1);
    assert.equal(await page.evaluate(()=>window.contextReceipt.sent),1);
  } finally {
    await page.evaluate(async()=>{
      window.fetch=window.contextReceipt.original;
      window.contextReceipt.release?.();
      delete window.contextReceipt;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
  }
  await waitSources(1);
  assert.deepEqual((await state()).room.sources,snapshot.room.sources);
  assert.equal(await editor.inputValue(),'草稿不参与搜索');
  await checkLateReport({page,win,button,lookup,service,waitSources});
  assert.equal(calls.length,before);
}
