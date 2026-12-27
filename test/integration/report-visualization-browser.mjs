// Real React/Chromium with a controlled Host and Markdown leaf. No provider/profile/work calls.
// The leaf preserves emphasis, lists, code tokens, links and tables without HTML injection.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { makeReportSource } from '../../lib/report-visualization.js';
import { createReportReadingPlan } from '../../lib/report-reading.js';
const {values}=parseArgs({options:{deps:{type:'string'},'browser-deps':{type:'string'},executable:{type:'string'},output:{type:'string'}}});
assert.ok(values.deps,'Pass --deps <React/esbuild package.json>');
const deps=createRequire(path.resolve(values.deps)),browserDeps=createRequire(path.resolve(values['browser-deps']??values.deps));
const {buildSync}=deps('esbuild'),{chromium}=browserDeps('playwright');
const source=readFileSync(new URL('../../client.js',import.meta.url),'utf8');
const sourceBlocks=[
 {id:'b1',kind:'text',text:'# 本轮工作结果'},
 {id:'b2',kind:'text',text:'已修复房间阅读位置恢复，**草稿在客户端重启后保留**。'},
 {id:'b3',kind:'text',text:'主要改动：按房间保存原话引用和输入选区；本地恢复不触发模型调用。'},
 {id:'b4',kind:'text',text:'- 验证：**17 项本地状态测试通过**。\n- 浏览器验证通过，原始工作流没有被再次执行。'},
 {id:'b5',kind:'text',text:'尚未验证真实付费模型表现。部署前仍需人工核对，不代表已发布。'},
 {id:'b6',kind:'code',text:'```powershell\nnode --test test/chat-local-ui.test.mjs\n```'},
 {id:'b7',kind:'text',text:'配置入口仍为 `cordis.patch.yml`，可查看[官方说明](https://example.invalid/docs)。'},
 {id:'b8',kind:'text',text:'| 项目 | 结果 |\n| --- | --- |\n| 草稿恢复 | 本地保留 |\n| 模型调用 | 仅手动触发 |'},
 {id:'b9',kind:'text',text:'> 只有用户确认后才会发送消息。'},
 {id:'b10',kind:'text',text:'下一步由用户手动核对真实使用表现，再决定是否发布。'},
 {id:'b11',kind:'text',text:'未运行的集成检查仍需安排。'},
 {id:'b12',kind:'text',text:'重复**标记**。重复标记。'},
];
const reportSource=makeReportSource({sessionId:'work',seq:10,text:sourceBlocks.map(b=>b.text).join('\n\n')});
const annotation=(id,blockId,quote,kind,importance)=>({id,blockId,quote,kind,importance,start:reportSource.text.indexOf(quote),end:reportSource.text.indexOf(quote)+quote.length});
const reportResult={schemaVersion:2,annotations:[
 annotation('key','b2','房间阅读位置恢复','conclusion',1),annotation('key-strong','b2','草稿在客户端重启后保留','conclusion',1),
 annotation('validation','b4','17 项本地状态测试通过','evidence',2),annotation('risk','b5','尚未验证真实付费模型表现','risk',1),
 annotation('next','b10','下一步由用户手动核对真实使用表现','next',3),annotation('risk-low','b11','未运行的集成检查仍需安排','risk',3),
 // Backend omits these; the UI independently skips protected/ambiguous DOM and invalid offsets.
 annotation('code','b6','node --test test/chat-local-ui.test.mjs','evidence',2),annotation('inline-code','b7','cordis.patch.yml','evidence',2),
 annotation('link','b7','官方说明','evidence',2),annotation('ambiguous','b12','重复标记','conclusion',2),
 {...annotation('bad-offset','b3','按房间保存原话引用和输入选区','conclusion',2),start:0},
]};
const reportReadable={schemaVersion:3,blocks:reportSource.blocks.map(block=>({ref:block.id,text:block.id==='b2'?'我们已经修复房间阅读位置的恢复。草稿在客户端重启后也会保留。':block.id==='b5'?'真实付费模型的表现还没有验证。部署前仍需人工核对，这也不代表已经发布。':block.text}))};
const seed={reads:[],posts:[],settingsPosts:[],settings:{enabled:false,provider:'',model:'',pack:{identity:'测试人格',voice:[],report:[],avoid:[],samples:[],address:{user:'你'}}},generations:0,cancels:0,seq:10,enabled:false,cache:false,readableCache:false,readableResult:reportReadable,fail:false,hold:false,holdRead:false,source:reportSource,result:reportResult,warnings:[]};
function FixtureMarkdown({text}){
 window.markdownInputs.push(text);window.markdownRenders++;
 const [ready,setReady]=React.useState(!window.deferMarkdown);
 React.useEffect(()=>{window.markdownMounts++;if(!ready)window.releaseMarkdown=()=>setReady(true);},[]);
 if(!ready)return h('div',{'data-markdown-loading':''},'');
 const inline=value=>{
  const values=[],pattern=/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g,decode=text=>text.replace(/&(?:amp|#38|#x26);/gi,'&');let at=0;
  for(const match of value.matchAll(pattern)){values.push(decode(value.slice(at,match.index)));const token=match[0];
   if(token.startsWith('**'))values.push(h('strong',{key:match.index},decode(token.slice(2,-2))));
   else if(token.startsWith('`'))values.push(h('code',{key:match.index},token.slice(1,-1)));
   else values.push(h('a',{key:match.index,href:token.slice(token.indexOf('](')+2,-1)},decode(token.slice(1,token.indexOf('](')))));
   at=match.index+token.length;
  }values.push(decode(value.slice(at)));return values;
 };
 return h('div',{'data-host-markdown':''},...text.split('\n\n').map((block,index)=>{
  if(block.startsWith('```'))return h('div',{key:index,className:'host-code'},h('button',{type:'button'},'复制代码'),h('pre',null,h('code',null,h('span',{'data-syntax-token':'command',style:{color:'#8767c7'}},'node'),block.split('\n')[1].slice(4))));
  if(/^#{1,6} /.test(block)){const marker=/^(#{1,6}) /.exec(block);return h('h'+marker[1].length,{key:index},block.slice(marker[0].length));}
  if(block.startsWith('- '))return h('ul',{key:index},...block.split('\n').map((line,n)=>h('li',{key:n},...inline(line.slice(2)))));
  if(block.startsWith('|')){const rows=block.split('\n').map(line=>line.split('|').slice(1,-1).map(s=>s.trim()));return h('table',{key:index},h('thead',null,h('tr',null,...rows[0].map((v,n)=>h('th',{key:n},v)))),h('tbody',null,...rows.slice(2).map((row,n)=>h('tr',{key:n},...row.map((v,c)=>h('td',{key:c},v))))));}
  if(block.startsWith('> '))return h('blockquote',{key:index},h('p',null,...inline(block.slice(2))));
  return h('p',{key:index},...inline(block));
 }));
}
const entry=`
import * as React from ${JSON.stringify(deps.resolve('react'))};import * as ReactDOM from ${JSON.stringify(deps.resolve('react-dom'))};import {createRoot} from ${JSON.stringify(deps.resolve('react-dom/client'))};
const h=React.createElement;let plugin;window.markdownInputs=[];window.markdownRenders=0;window.markdownMounts=0;
${FixtureMarkdown.toString()}
window.__ModuleLoader__={load(d){plugin=d.factory(id=>{if(id==='react')return React;if(id==='react-dom')return ReactDOM;if(id==='react-dom/client')return{createRoot};if(id==='@deepseek-ai/dsh-client-ui-primitives')return window.noMarkdown?{}:{MarkdownText:FixtureMarkdown};throw Error(id)})}};
${source}
const host=window.visualMock=${JSON.stringify(seed)};
const reply=(value,status=200)=>({ok:status<300,status,json:async()=>structuredClone(value)});
const snapshot=(presentation='emphasis')=>{
 if(presentation==='explanation')return {presentation,source:host.source,available:true,cached:!!host.full,result:host.full,model:host.full?{model:'report-model'}:undefined};
 const cached=presentation==='readable'?host.readableCache:host.cache;return{available:!host.unavailable,reason:host.unavailable?'report-unavailable':undefined,source:host.unavailable?undefined:host.source,result:cached?(presentation==='readable'?host.readableResult:host.result):undefined,model:cached?{provider:'local',model:presentation==='readable'&&host.readableModel||'report-model'}:undefined,cached,running:host.readRunning===true,warnings:host.warnings}};
window.fetch=async(url,options)=>{const parsed=new URL(url,'https://local.invalid'),route=parsed.pathname;
 if(route.endsWith('/state'))return reply({instanceId:'report-test',rev:host.revision??host.seq,rows:window.fallbackReason?[{seq:host.seq,final:true,status:'skipped',reason:window.fallbackReason,speaker:{id:'test',name:'测试人格'}}]:host.rows??[],reports:host.reports??[{seq:host.seq,final:true,available:true,hash:host.source.hash}],settings:{enabled:host.enabled},sessionEnabled:false,switchesReady:true});
 if(route.endsWith('/report-speech')){
  const provider={id:'test',name:'测试语音服务',location:'cloud',voice:'试用声音',sampleRate:24000,maxCharacters:600,...host.voice};
  if(!options?.method){
   if(host.delayVoiceRead){
    host.delayVoiceRead=false;
    options.signal.addEventListener('abort',()=>{host.voiceLookupAborted=true},{once:true});
    await new Promise(resolve=>window.finishVoiceLookup=resolve);
   }
   return reply({provider:host.speech?provider:null});
  }
  host.spoken=JSON.parse(options.body);
  if(!host.speech||Object.keys(provider).some(key=>host.spoken.provider[key]!==provider[key]))return reply({},503);
  if(host.speech==='hold')return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{host.aborted=true;reject(Error('aborted'))}));
  return new Response(new Uint8Array(240000),{headers:{'content-type':'application/octet-stream'}});
 }
 if(route.endsWith('/report-visualization')){
  if(!options?.method){const mode=parsed.searchParams.get('presentation');host.reads.push(parsed.search);
   if(host.earlier?.seq===Number(parsed.searchParams.get('seq')))return reply({available:true,source:host.earlier,cached:false});
   if(host.previous?.seq===Number(parsed.searchParams.get('seq')))return reply({available:true,source:host.previous,cached:false});
   if(mode==='readable'&&host.failReadableRead){host.failReadableRead=false;return reply({error:'report-timeout'},503)}
   if(mode==='readable'&&host.delayOneReadableRead){host.delayOneReadableRead=false;const frozen=structuredClone(snapshot(mode));await new Promise(done=>window.finishOldRead=done);return reply(frozen)}
   if(host.holdRead)await new Promise(resolve=>window.releaseRead=resolve);return reply(snapshot(mode))}
  const body=JSON.parse(options.body);host.posts.push(body);if(body.action==='cancel'){host.cancels++;
   const outcome=host.saving?'saving':'cancelled';if(outcome==='cancelled')(host.cancelledIds??=[]).push(body.requestId);return reply({ok:true,outcome})}
  host.generations++;if(host.hold)await new Promise(resolve=>window.releaseGeneration=resolve);
  if(host.cancelledIds?.includes(body.requestId))return reply({error:'report-cancelled'},409);
  if(host.thinkingUnavailable&&['readable','explanation'].includes(body.presentation)&&body.thinking!==false)return reply({error:'report-thinking-unavailable'},503);
  if(host.failSave){host.failSave=false;return reply({error:'report-save-failed'},503)}
  if(host.fail){const issue=host.fail==='conflict'?{code:'explanation-status-change',path:'$.summary',refs:['b2','b404']}:host.fail==='all-original'?{code:'readable-all-fallback',path:'$.blocks'}:{code:'unknown-evidence',path:'$.annotations[0]',raw:'RAW_MODEL_SECRET'};host.fail=false;return reply({error:'report-invalid-output',issue},422)}
  if(body.presentation==='explanation'){
   const scoped=body.focusRef||body.question;
   const answer=body.focusRef==='b2'?'重启客户端后，之前没发出去的草稿还在，可以接着写。报告没说换一台设备后能否找回。'
    :body.focusRef==='b6'?'这条命令用来运行本地测试。单看命令无法判断执行结果。':'核对完以后，是否发布仍由你来决定。';
   const result={schemaVersion:4,summary:{text:scoped?answer:'重启后还能接着写草稿。',refs:[body.focusRef||(scoped?'b10':'b2')]},
    limits:[{text:'还没试过真实付费模型。',refs:['b5']}],actions:[{kind:'confirm',text:'请核对实际表现后再决定是否发布。',refs:['b10']}],
    terms:[{term:'草稿',text:'还没有发出去的文字。',example:'比如写到一半的消息。',refs:['b2']}],
    questions:[{question:'已经发布了吗？',text:'还没有发布。',refs:['b5']}]};
   if(!scoped)host.full=result;
   return reply({...snapshot(body.presentation),result,focusRef:body.focusRef,persistence:scoped?'temporary':'local',cached:!scoped,model:{model:'report-model'}});
  }
  if(body.presentation==='readable')host.readableCache=true;else host.cache=true;return reply({...snapshot(body.presentation),cached:false});
 }
 if(route.endsWith('/settings')){if(options?.method){const patch=JSON.parse(options.body);host.settingsPosts.push(patch);Object.assign(host.settings,patch);}return reply({settings:host.settings,presets:[],memory:[]})}
 if(route.endsWith('/models'))return reply(parsed.searchParams.has('provider')?{models:[{id:'report-model',name:'报告模型'}]}:{providers:[{provider:'local',name:'本地提供方'}]});return reply({});};
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.copiedText=text}});
plugin.__testing.applyControls({instanceId:'report-test',controlRev:1,settings:{enabled:false},sessionSwitches:{rev:1,values:{work:false}}},1);
plugin.__testing.mountReportExtensions({slots:{inject(name,mount){if(name.endsWith('selection-actions'))mount();},register(def,Action){
 const el=document.createElement('div');document.body.appendChild(el);
 createRoot(el).render(h(Action,{...def.inject('work'),readText:()=>window.selectionPhrase}));
}},inject(keys, setup){
 if(keys[0]==='sessionPanelActivities')setup({effect:fn=>fn(),get:()=>({register(def){window.panel=def;return()=>{};}})});
}});
window.setTestSession=plugin.__testing.setActiveSession;
window.mountTestPane=()=>plugin.__testing.mountReportExtensions({slots:{inject(){}},inject(keys,setup){
 if(keys[0]!=='sidebarRightTabs')return;
 const pane=document.createElement('aside');pane.style.cssText='position:fixed;top:0;right:0;width:320px;height:760px';document.body.appendChild(pane);
 const tabs={register(){return()=>{}}},sidebar={openTabIn(){}};
 setup({effect:fn=>fn(),get:name=>name==='sidebarRight'?sidebar:tabs,slots:{inject:(name,cb)=>cb(),register:(d,Pane)=>{
  const root=createRoot(pane);root.render(h(React.Fragment,null,h(Pane,{}),h(Pane,d.inject('work'))));return()=>root.unmount();
 }}});
}});
function OfficialReport({node}){React.useEffect(()=>{window.officialMounts=(window.officialMounts??0)+1;return()=>window.officialUnmounts=(window.officialUnmounts??0)+1},[]);return h('pre',{'data-official-report':''},node.data.blocks.map(b=>b.text).join('\\n'))}
function App(){const[,update]=React.useState(0);window.repaint=()=>{update(n=>n+1);void plugin.__testing.refreshState('work')};const node={key:'assistant:'+host.seq,location:{kind:'step',turn:{status:'closed'}},data:{status:'settled',blocks:[{kind:'text',text:'源工作流的完整最终报告。'}],finalNode:{seq:host.seq},step:1}};return h('article',null,h('h1',null,'正式工作汇报'),h(plugin.__testing.PersonaStep,{delegate:{entry:{component:OfficialReport}},node,sessionId:'work',renderFactorySlot:()=>null}));}
window.mockInput=()=>{
 const div=document.createElement('div');document.body.appendChild(div);
 const state=window.inputState={phase:'plain',draft:'',draftRev:1,occurrences:[],attachmentIds:[]};
 createRoot(div).render(h(React.Fragment,null,h(plugin.__testing.PersonaChatLauncher,{sessionId:'work'}),
   h(plugin.__testing.WorkInputBridge,{sessionId:'work',useInput:f=>f(state),inputActions:{
    captureInsertion:()=>({start:0,end:0,draftRev:state.draftRev}),insertText:text=>{state.draft=text;state.draftRev++;return true;}
   }})));
};
window.readingRuntime=plugin.__testing.reportReadingRuntime;const appRoot=createRoot(document.getElementById('app'));window.showSettings=()=>appRoot.render(h(plugin.__testing.SettingsSection));appRoot.render(h(App));
`;
const bundle=buildSync({stdin:{contents:entry,resolveDir:path.dirname(deps.resolve('react'))},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'}).outputFiles[0].text;
const browser=await chromium.launch({headless:true,...(values.executable?{executablePath:values.executable}:{})}),errors=[],external=[];
 const styles=`:root{--dsw-alias-label-primary:#243244;--dsw-alias-label-secondary:#697587;--dsw-alias-brand-primary:#416db5;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#f5f7fa;--dsw-alias-border-l1:#dce2e9}:root[data-theme=dark]{--dsw-alias-label-primary:#e2e7ef;--dsw-alias-label-secondary:#a5b2c4;--dsw-alias-brand-primary:#8aaff1;--dsw-alias-bg-layer-1:#19212e;--dsw-alias-bg-layer-2:#222d3e;--dsw-alias-border-l1:#364459}body{font:14px/1.7 system-ui,sans-serif;margin:0;padding:24px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}article{max-width:660px;margin:80px auto}.host-code{border:1px solid #cad2df;border-radius:8px;padding:12px}.host-code button{float:right;width:60px;height:24px;min-height:0;padding:0;font-size:10px}pre{white-space:pre-wrap;font:12px/1.8 ui-monospace,Consolas,monospace}`;
async function prepare(options={}){
 const page=await browser.newPage({viewport:{width:1200,height:900},...(options.touch?{hasTouch:true,isMobile:true}:{})});page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(/^https?:/.test(request.url()))external.push(request.url());});
 await page.setContent('<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+styles+'</style></head><body><main id="app"></main></body></html>');await page.evaluate(options=>{Object.assign(window,options);if(options.noHighlights)Object.defineProperty(CSS,'highlights',{value:undefined,configurable:true});
  const date=new Date(),today=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
  const storage=window.noticeStorage={values:options.showReadableNotice?{}:{'dsh-persona-shell:readable-notice:v1':today},failRead:false,failWrite:false};
  Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:key=>{if(storage.failRead)throw Error('storage-read');return storage.values[key]??null;},setItem:(key,value)=>{if(storage.failWrite)throw Error('storage-write');storage.values[key]=String(value);},removeItem:key=>delete storage.values[key]}});
 },options);await page.addScriptTag({content:bundle});return page;
}
const ownHighlights=page=>page.evaluate(()=>[...(CSS.highlights?.keys()??[])].filter(name=>name.startsWith('dsh-report-')).length);
async function checkQuietComparison(width,touch=false){
 const page=await prepare({touch});await page.setViewportSize({width,height:900});
 const source=makeReportSource({sessionId:'quiet-source',seq:40,text:'# 阅读样例\n\n整理完成，**只处理副本**。版本为 `2.0.0`，见[核对说明](https://example.invalid/check)。\n\n- **先核对副本**\n- 原始命令 `node --check draft.js`\n\n这段保持原样。'});
 const draft={schemaVersion:3,blocks:source.blocks.map((b,i)=>({ref:b.id,text:i===1?'整理已经完成。**只处理副本**，版本为 `2.0.0`，参阅[核对说明](https://example.invalid/check)。':i===2?'- **先检查副本**\n- 原始命令 `node --check draft.js`':b.text}))};
 await page.evaluate(({source,draft})=>{Object.assign(window.visualMock,{source,seq:40,readableCache:true,readableResult:draft});window.readingRuntime.open(source.sessionId,source.seq);},{source,draft});
 const reader=page.getByRole('dialog',{name:'报告阅读页',exact:true});await reader.getByLabel('原始报告全文',{exact:true}).waitFor();await reader.getByRole('button',{name:'顺畅阅读',exact:true}).click();
 const smooth=reader.getByLabel('顺畅阅读稿',{exact:true}),first=smooth.locator('[data-readable-ref=b2]'),second=smooth.locator('[data-readable-ref=b3]');
 const toggle=first.getByLabel('核对本段原文',{exact:true}),next=second.getByLabel('核对本段原文',{exact:true});
 await toggle.waitFor({state:'attached'});await page.mouse.move(1,1);
 assert.equal(await first.getByRole('region',{name:'本段原文',exact:true}).count(),0,'closed source does not mount a duplicate Markdown renderer');
 assert.equal(await page.evaluate(text=>window.markdownInputs.filter(t=>t===text).length,source.blocks[1].text),0);
 assert.equal(await smooth.locator('[data-readable-ref=b4] summary').count(),0,'unchanged text needs no comparison control');
 if(values.output)await reader.screenshot({path:path.join(values.output,'quiet-reading-'+width+(touch?'-touch':'')+'.png')});
 const opacity=el=>Number(getComputedStyle(el).opacity);
 if(touch){assert.ok(await toggle.evaluate(opacity)>.4,'touch has a quiet discoverable control');await toggle.tap();}
 else{
  assert.equal(await toggle.evaluate(opacity),0,'desktop has no repeated comparison labels at rest');
  const resize=reader.getByRole('button',{name:'调整报告阅读页窗口大小'}),initialWidth=(await reader.boundingBox()).width;
  for(let pixels=initialWidth;pixels>570;pixels-=10)await resize.press('ArrowLeft');
  assert.ok((await reader.boundingBox()).width<=570);
  assert.ok(await toggle.evaluate(el=>el.getBoundingClientRect().left>=el.closest('.rr-content').getBoundingClientRect().left),'narrow desktop window keeps the entire source control inside the pane');
  await first.hover();assert.equal(await toggle.evaluate(opacity),1);assert.equal(await next.evaluate(opacity),0,'only the hovered paragraph gains an affordance');
  const target=await toggle.boundingBox();await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:16});assert.equal(await toggle.evaluate(opacity),1,'moving continuously into the margin does not lose the control');
  await toggle.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert.equal(await toggle.evaluate(opacity),1,'keyboard reveals the control');
  await page.keyboard.press('Enter');
 }
 const original=first.getByRole('region',{name:'本段原文',exact:true});await original.waitFor();
 assert.equal(await original.locator('strong').innerText(),'只处理副本');
 assert.equal(await original.locator('code').innerText(),'2.0.0');
 assert.equal(await original.getByRole('link',{name:'核对说明',exact:true}).getAttribute('href'),'https://example.invalid/check');
 assert.doesNotMatch(await original.innerText(),/\*\*|\]\(https/,'Markdown source markers are not exposed as prose');
 assert.equal(await page.evaluate(text=>window.markdownInputs.filter(t=>t===text).length,source.blocks[1].text),1);
 await page.mouse.move(1,1);assert.equal(await toggle.evaluate(opacity),1,'open comparison stays easy to close');
 if(values.output)await reader.screenshot({path:path.join(values.output,'quiet-comparison-'+width+(touch?'-touch':'')+'.png')});
 if(touch)await toggle.tap();else{await toggle.focus();await page.keyboard.press('Space');}
 await original.waitFor({state:'detached'});
 if(values.output)writeFileSync(path.join(values.output,'comparison-input-'+width+'.json'),JSON.stringify(await next.evaluate(el=>({width:innerWidth,touch:navigator.maxTouchPoints,coarse:matchMedia('(pointer:coarse)').matches,noHover:matchMedia('(hover:none)').matches,opacity:getComputedStyle(el).opacity,pointer:getComputedStyle(el).pointerEvents,bounds:el.getBoundingClientRect().toJSON()})),null,2));
 if(touch)await next.tap();else{await second.hover();await next.click();}
 const list=second.getByRole('region',{name:'本段原文',exact:true});await list.waitFor();
 assert.equal(await list.locator('li').count(),2);assert.equal(await list.locator('strong').innerText(),'先核对副本');
 assert.equal(await list.locator('code').innerText(),'node --check draft.js');
 assert.equal(await reader.evaluate(el=>{const pane=el.querySelector('.rr-content');return el.scrollWidth<=el.clientWidth&&pane.scrollWidth<=pane.clientWidth;}),true);
 const box=await next.boundingBox(),bounds=await reader.boundingBox();assert.ok(box.x>=bounds.x&&box.x+box.width<=bounds.x+bounds.width,'margin control fits narrow surfaces');
 assert.equal(await page.evaluate(()=>window.visualMock.posts.length),0,'comparison uses no model or state mutation');
 const other=makeReportSource({sessionId:'other-quiet',seq:50,text:'另一份报告未生成顺畅稿。'});
 await page.evaluate(source=>{Object.assign(window.visualMock,{source,seq:50,readableCache:false});window.readingRuntime.open(source.sessionId,source.seq);},other);
 await reader.getByLabel('原始报告全文',{exact:true}).getByText('另一份报告未生成顺畅稿。',{exact:true}).waitFor();
 assert.equal(await reader.getByRole('region',{name:'本段原文',exact:true}).count(),0,'old comparison cannot survive a source switch');
 await page.close();
}
async function assertQuiet(page){
 assert.equal(await ownHighlights(page),0,'quiet reading never installs sentence highlights');
 assert.equal(await page.locator('.rr-legend,.rr-document mark').count(),0,'no persistent annotation legend or sentence wrappers');
 assert.equal(await page.locator('.rr-document p').evaluateAll(nodes=>nodes.every(node=>getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)')),true,'original paragraphs have no sentence background wash');
}
const revisedDraft=(source,text)=>({schemaVersion:3,blocks:source.blocks.map((b,i)=>({ref:b.id,text:i===1?text:b.text}))});
async function checkReadableRefresh(width,height){
 const page=await prepare();await page.setViewportSize({width,height});
 const reader=page.getByRole('dialog',{name:'报告阅读页',exact:true}),btn=name=>reader.getByRole('button',{name,exact:true});
 const plain=reader.getByLabel('原始报告全文',{exact:true}),draft=reader.getByLabel('顺畅阅读稿',{exact:true});
 const old='第一份顺畅缓存。',updated='另一窗口存入的新顺畅缓存。',otherText='另一报告自己的顺畅稿。';
 try{
  await page.evaluate(d=>{Object.assign(window.visualMock,{readableCache:true,readableResult:d,failReadableRead:true});window.readingRuntime.open('work',10);},revisedDraft(reportSource,old));
  await plain.waitFor();await btn('顺畅阅读').click();await reader.locator('.rr-status').filter({hasText:'超时'}).waitFor();
  await btn('重新读取').click();await draft.getByText(old,{exact:true}).waitFor();
  assert.doesNotMatch(await reader.innerText(),/等待超时/,'a transient GET can be retried with the visible refresh action');
  const saved=revisedDraft(reportSource,updated);await page.evaluate(d=>Object.assign(window.visualMock,{readableResult:d,readableModel:'revised-model',warnings:[{code:'readable-wording-review',path:'$.blocks[1].text'}]}),saved);
  await btn('重新读取').click();await draft.getByText(updated,{exact:true}).waitFor();
  await draft.locator('[data-readable-ref=b2]').getByText('建议核对措辞',{exact:true}).waitFor();
  await reader.locator('footer').getByText(/revised-model/).waitFor();await btn('复制顺畅稿').click();
  assert.equal(await page.evaluate(()=>window.copiedText),saved.blocks.map(b=>b.text.trim()).join('\n\n'));
  await page.evaluate(()=>{window.visualMock.failReadableRead=true;});await btn('重新读取').click();await reader.locator('.rr-status').filter({hasText:'超时'}).waitFor();
  await draft.getByText(updated,{exact:true}).waitFor();assert.equal(await btn('查看第一处').isVisible(),true,'failed refresh preserves the prior marked copy');
  // A read begun on A may finish only after B has reused the same paragraph IDs.
  await page.evaluate(()=>{window.visualMock.delayOneReadableRead=true;});await btn('重新读取').click();await page.waitForFunction(()=>typeof window.finishOldRead==='function');
  const other=makeReportSource({sessionId:'other',seq:20,text:'另一报告。\n\n另一报告的第二段。'});await page.evaluate(({source,result})=>{
   Object.assign(window.visualMock,{source,seq:20,readableResult:result,readableModel:'other-model',warnings:[]});window.readingRuntime.open('other',20);
  },{source:other,result:revisedDraft(other,otherText)});
  await plain.getByText('另一报告。',{exact:true}).waitFor();await btn('顺畅阅读').click();await draft.getByText(otherText,{exact:true}).waitFor();
  await page.evaluate(async()=>{window.finishOldRead();await new Promise(requestAnimationFrame);});assert.doesNotMatch(await reader.innerText(),/另一窗口存入|revised-model/);
  assert.equal(await btn('查看第一处').count(),0);
  await page.evaluate(()=>{window.visualMock.readableCache=false;});await btn('重新读取').click();await btn('生成顺畅稿').waitFor();
  assert.equal(await btn('复制顺畅稿').count(),0,'a successful empty cache response removes the old draft and its copy action');
  assert.equal(await page.evaluate(()=>window.visualMock.posts.length),0,'refresh, retry, copy and switching reports use no model request');
 }finally{await page.close();}
}
async function checkReadableStopDuringSave(width,height){
 const page=await prepare();await page.setViewportSize({width,height});
 const reader=page.getByRole('dialog',{name:'报告阅读页',exact:true}),btn=name=>reader.getByRole('button',{name,exact:true});
 const draft=reader.getByLabel('顺畅阅读稿',{exact:true}),first='上一次的顺畅稿。',saved='这一次已保存的顺畅稿。';
 try{
  await page.evaluate(d=>{Object.assign(window.visualMock,{readableCache:true,readableResult:d});window.readingRuntime.open('work',10);},revisedDraft(reportSource,first));
  await reader.getByLabel('原始报告全文',{exact:true}).waitFor();await btn('顺畅阅读').click();await draft.getByText(first,{exact:true}).waitFor();
  for(const failSave of [false,true]){
   await page.evaluate(fail=>Object.assign(window.visualMock,{saving:true,hold:true,failSave:fail}),failSave);
   await btn('重新生成顺畅稿').click();await btn('停止整理').waitFor();
   await btn('完整原文').click();
   assert.equal(await page.evaluate(()=>{const [job]=window.panel.observe('work').getSnapshot();window.job=job;job.action.onClick();return job.text;}),'正在生成顺畅稿');
   await draft.waitFor();
   if(failSave)await btn('停止整理').click();else assert.equal(await page.evaluate(()=>window.job.onStop()),false);
   await reader.locator('.rr-status').filter({hasText:/正在保存/}).waitFor();
   assert.doesNotMatch(await reader.innerText(),/已停止整理/,'stop during an irreversible save cannot confirm cancellation');
   assert.ok(!await btn('停止整理').count()||await btn('停止整理').isDisabled(),'no duplicate stop once the Host reports saving');
   await page.evaluate(({fail,next})=>{if(!fail)window.visualMock.readableResult=next;Object.assign(window.visualMock,{saving:false,hold:false});window.releaseGeneration();},{fail:failSave,next:revisedDraft(reportSource,saved)});
   await btn('重新生成顺畅稿').waitFor();await draft.getByText(saved,{exact:true}).waitFor();
   await reader.locator('.rr-status').filter({hasText:failSave?/没有保存成功/:/已保存本次顺畅稿/}).waitFor();
   await btn('复制顺畅稿').click();assert.equal(await page.evaluate(()=>window.copiedText),revisedDraft(reportSource,saved).blocks.map(b=>b.text.trim()).join('\n\n'));
  }
  assert.deepEqual(await page.evaluate(()=>window.visualMock.posts.map(p=>p.action)),['generate','cancel','generate','cancel']);
 }finally{await page.close();}
}
async function checkReadableReviewLinks(width,height){
 const page=await prepare();await page.setViewportSize({width,height});
 try{
  const makeLongSource=(sessionId,seq,prefix)=>makeReportSource({sessionId,seq,text:Array.from({length:45},(_,i)=>
   prefix+String(i+1).padStart(2,'0')+'：'+('资料整理已完成，分页列表仍需要逐一确认，各小组按照规定保存对应材料。').repeat(2)).join('\n\n')});
  const asReadable=source=>({schemaVersion:3,blocks:source.blocks.map((block,i)=>({ref:block.id,text:i===39?block.text:block.text.replace('资料整理已完成','材料已整理好')}))});
  const open=async(source,warnings)=>{await page.evaluate(({source,result,warnings})=>{
   Object.assign(window.visualMock,{source,seq:source.seq,readableCache:true,readableResult:result,warnings});
   window.readingRuntime.open(source.sessionId,source.seq);
  },{source,result:asReadable(source),warnings});};
  const original='readable-block-original',review='readable-wording-review';
  const warnings=[{code:original,path:'$.blocks[39].text'},{code:review,path:'$.blocks[11].text'},
   {code:review,path:'$.blocks[39].text'},{code:original,path:'$.blocks[39]'},{code:review,path:'$.blocks[11]'},
   {code:'readable-format-normalized',path:'$.blocks[29].text'},{code:'not-a-readable-warning',path:'$.blocks[32].text'},
   {code:review,path:'$.blocks[20].ref'},{code:original,path:'$.blocks[99].text'},{code:review,path:'$'}];
  const source=makeLongSource('work',10,'段落标记');await open(source,warnings);
  const reader=page.getByRole('dialog',{name:'报告阅读页',exact:true}),btn=name=>reader.getByRole('button',{name,exact:true});
  const smooth=reader.getByLabel('顺畅阅读稿',{exact:true}),paragraph=ref=>smooth.locator('[data-readable-ref="'+ref+'"]');
  const checkFocus=async ref=>{await page.waitForFunction(ref=>{
   const el=document.activeElement;if(!el?.matches('section[data-readable-ref="'+ref+'"]'))return false;
   const pane=el.closest('.rr-content').getBoundingClientRect(),rect=el.getBoundingClientRect();
   return rect.top>=pane.top-2&&rect.top<Math.min(innerHeight,pane.bottom)-12;
  },ref,{timeout:3000});};
  await btn('顺畅阅读').click();await smooth.waitFor();await reader.getByText(/已标出\s*2\s*段/).first().waitFor();
  const labels=await smooth.locator('section').evaluateAll(nodes=>nodes.flatMap(el=>
   ['已保留原文','建议核对措辞'].filter(label=>el.innerText.includes(label)).map(label=>[el.dataset.readableRef,label])));
  assert.deepEqual(labels,[['b12','建议核对措辞'],['b40','已保留原文']],'only verified warning indexes are marked once, in source order; original takes precedence');
  const writes=()=>page.evaluate(()=>window.visualMock.posts.length);assert.equal(await writes(),0);
  await btn('查看第一处').focus();await page.keyboard.press('Enter');await checkFocus('b12');
  assert.equal(await paragraph('b12').locator('details[open]').count(),0,'jumping does not force disclosure');
  await paragraph('b12').hover();await paragraph('b12').getByLabel('核对本段原文',{exact:true}).click();
  assert.equal((await paragraph('b12').getByRole('region',{name:'本段原文',exact:true}).innerText()).replace(/^原文\s*/u,''),source.blocks[11].text.trim(),'wording review renders the corresponding source');
  await paragraph('b12').getByRole('button',{name:'下一处',exact:true}).click();await checkFocus('b40');
  assert.ok((await paragraph('b40').innerText()).includes(source.blocks[39].text.trim()),'retained original is directly readable without a second copy');
  assert.equal(await reader.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.querySelector('.rr-content').scrollWidth<=el.querySelector('.rr-content').clientWidth),true,'warning controls fit the reading surface');
  if(values.output)await reader.screenshot({path:path.join(values.output,'report-readable-mark-'+width+'.png'),animations:'disabled'});
  await paragraph('b40').getByRole('button',{name:'下一处',exact:true}).click();await checkFocus('b12');
  await btn('复制顺畅稿').click();assert.equal(await page.evaluate(()=>window.copiedText),asReadable(source).blocks.map(b=>b.text.trim()).join('\n\n'));
  await btn('复制完整原文').click();assert.equal(await page.evaluate(()=>window.copiedText),source.text);
  assert.equal(await reader.locator('.rr-status p').textContent(),'已复制完整原文。','the active reading mode confirms which text was copied');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('denied')}}}));
  await btn('复制完整原文').click();assert.match(await reader.locator('.rr-status p').textContent(),/暂不支持复制/);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.copiedText=text}}));
  for(const mode of ['完整原文','重点阅读']){await btn(mode).click();assert.equal(await btn('查看第一处').isVisible(),false);assert.equal(await reader.getByLabel('原始报告全文',{exact:true}).isVisible(),true);}
  await btn('顺畅阅读').click();await btn('查看第一处').waitFor();
  const other=makeLongSource('other',20,'其他报告'),otherDraft=asReadable(other);
  await open(other,[{code:review,path:'$'},{code:original,path:'$.blocks[99].text'},
   {code:'readable-format-normalized',path:'$.blocks[11].text'},{code:'unknown-warning',path:'$.blocks[39].text'}]);
  await reader.getByLabel('原始报告全文',{exact:true}).getByText(/^其他报告01/).waitFor();
  await btn('顺畅阅读').click();await paragraph('b12').getByText(otherDraft.blocks[11].text.trim(),{exact:true}).waitFor();
  assert.equal(await btn('查看第一处').count(),0,'old anchors cannot migrate to reused ref ids or malformed paths');
  assert.equal(await smooth.getByRole('button',{name:'下一处',exact:true}).count(),0);
  assert.equal(await smooth.getByText(/已保留原文|建议核对措辞/).count(),0);
  await reader.getByText('部分表达建议对照原文核对。',{exact:true}).waitFor();
  await reader.getByText('部分段落保留了原文，可就地核对。',{exact:true}).waitFor();
  assert.equal(await writes(),0,'cached navigation, disclosure, copy, mode and report switches dispatch no generation or cancellation');
  await page.evaluate(()=>window.visualMock.fail='all-original');await btn('重新生成顺畅稿').click();
  await reader.getByText('这次没有可用的润色段落，已保留上次的顺畅稿。',{exact:true}).waitFor();
  await paragraph('b12').getByText(otherDraft.blocks[11].text.trim(),{exact:true}).waitFor();await btn('复制顺畅稿').click();
  assert.equal(await page.evaluate(()=>window.copiedText),otherDraft.blocks.map(b=>b.text.trim()).join('\n\n'),'rejected all-original result keeps the complete prior readable draft');
  assert.equal(await writes(),1,'explicit regeneration is the sole post, with no automatic retry');
 }finally{await page.close();}
}
async function checkPinnedReader() {
 const page=await prepare();page.setDefaultTimeout(5500);
 const button=name=>page.getByRole('button',{name,exact:true});
 try {
  await page.evaluate(()=>{
    window.mountTestPane();
    window.setTestSession('other');
    window.panel.observe('work').subscribe(()=>{throw Error('broken third party observer')});
    window.visualMock.hold=true;
  });
  await button('阅读报告').click();await page.locator('.rr-ex-point').first().waitFor();
  const content=page.locator('.dsh-report-reading .rr-content');
  assert.equal(await button('固定到右栏').count(),0,'a cached background pane cannot take the reader');
  await page.evaluate(()=>window.setTestSession('work'));
  await button('固定到右栏').click();
  await page.locator('aside .dsh-report-reading[data-pinned=true]').waitFor();
  await page.evaluate(()=>window.setTestSession('other'));
  await page.locator('body > [data-persona-shell="report-reading-runtime"] .dsh-report-reading').waitFor();
  assert.equal(await button('固定到右栏').count(),0);
  await page.evaluate(()=>window.setTestSession('work'));
  await button('固定到右栏').waitFor();
  const setPosition=()=>content.evaluate(el=>{el.scrollTop=75;return el.scrollTop;});
  const position=await setPosition();assert.ok(position>0);
  await button('固定到右栏').click();
  const reader=page.locator('aside .dsh-report-reading[data-pinned=true]');
  await reader.waitFor();assert.equal(await content.evaluate(el=>el.scrollTop),position);
  await page.evaluate(()=>window.readingRuntime.minimize());
  assert.ok(await reader.isVisible());assert.equal(await page.locator('.dsh-report-reading-dock').count(),0);
  assert.equal(await page.locator('aside').getByText('在右栏继续阅读').count(),0);
  const point=reader.locator('[data-explain-ref=b2] .rr-ex-point');await point.waitFor();
  for(const width of [320,400,450]){
    await page.locator('aside').evaluate((el,w)=>el.style.width=w+'px',width);
    await point.scrollIntoViewIfNeeded();
    assert.ok(await point.evaluate(el=>{
      const rect=el.getBoundingClientRect(),box=el.closest('.rr-content').getBoundingClientRect();
      return rect.left>=box.left&&rect.right<=box.right;
    }),'point is reachable at '+width);
    assert.ok(await reader.locator('.rr-toolbar').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'toolbar fits at '+width);
    if(values.output&&width===320)await reader.screenshot({path:path.join(values.output,'pinned-320.png'),animations:'disabled'});
  }
  await button('分析阅读重点').click();await page.waitForFunction(()=>!!window.releaseGeneration);
  await button('通俗解释').click();
  await page.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration()});
  await page.waitForFunction(()=>!!window.visualMock.cache);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await button('完整原文').click();await point.waitFor();
  await reader.getByRole('navigation',{name:'原文导览'}).waitFor();
  await page.evaluate(()=>window.visualMock.readableCache=true);
  await button('顺畅阅读').click();
  const passage=reader.locator('[data-readable-ref=b2]');await passage.waitFor();
  for(const width of [320,400,450]){
    await page.locator('aside').evaluate((el,w)=>el.style.width=w+'px',width);
    await passage.hover();
    const offsets=await passage.evaluate(el=>{
      const bounds=el.closest('.rr-content').getBoundingClientRect();
      return [el.querySelector('.rr-source-toggle').getBoundingClientRect().left-bounds.left,
        bounds.right-el.querySelector('.rr-ex-point').getBoundingClientRect().right];
    });
    assert.ok(offsets.every(px=>px>=0),'both controls fit at '+width+' with margins '+offsets);
  }
  await passage.locator('.rr-source-toggle').click();await passage.getByRole('region',{name:'本段原文'}).waitFor();
  await button('完整原文').click();await point.waitFor();
  await setPosition();await button('移回浮窗').click();await reader.waitFor({state:'detached'});
  assert.equal(await content.evaluate(el=>el.scrollTop),position);
  await page.locator('.dsh-report-reading .rr-ex-point').first().waitFor();
 } finally {await page.close();}
}
async function checkReaderReconnect() {
 const page=await prepare();page.setDefaultTimeout(5000);
 try {
  await page.getByRole('button',{name:'阅读报告',exact:true}).waitFor();
  await page.evaluate(()=>{window.visualMock.holdRead=true;window.readingRuntime.open('work',10)});
  await page.waitForFunction(()=>!!window.releaseRead);
  await page.evaluate(()=>{
    Object.assign(window.visualMock,{revision:13,reports:[{seq:10,available:true,final:true,hash:'older'}]});window.repaint();
  });
  const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await frames();
  await page.evaluate(()=>{window.visualMock.holdRead=false;window.releaseRead()});
  const original=page.getByLabel('原始报告全文',{exact:true});await original.waitFor();await frames();
  assert.ok(await original.isVisible(),'a state received before the read completed does not invalidate the newer response');
  await page.evaluate(()=>{window.visualMock.revision++;window.repaint()});
  await page.getByText(/这份报告的原文已更新/).waitFor();
  assert.equal(await original.count(),0,'a subsequent changed index still invalidates the response');
 } finally {await page.close();}
}
async function checkReportLookup() {
 const page=await prepare();page.setDefaultTimeout(4500);
 try {
  await page.setViewportSize({width:320,height:700});
  const previous=makeReportSource({sessionId:'work',seq:4,text:'第一段。\n\n一样的原句。'});
  const source=makeReportSource({sessionId:'work',seq:10,text:'新报告。\n\n一样的原句。'});
  await page.evaluate(({previous,source})=>{
    window.selectionPhrase='一样的原句';
    Object.assign(window.visualMock,{previous,source,reports:[source,previous].map(({seq,hash})=>({seq,hash,available:true,final:true}))});
  },{previous,source});
  const search=page.getByRole('button',{name:'在报告里查找'}), modal=page.getByRole('dialog',{name:'在报告里查找'});
  await search.focus();await search.press('Enter');await modal.getByText(/找到 2 段/).waitFor();
  assert.equal(await page.evaluate(()=>window.readingRuntime.target),null);
  assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.evaluate(()=>{window.visualMock.reports.shift();window.visualMock.revision=100;window.repaint();});
  await modal.getByText(/移除过期结果/).waitFor();
  await modal.getByRole('button',{name:/定稿 #4/}).click();
  await page.locator('[data-rr-locate]').waitFor();
  assert.equal(await page.evaluate(()=>window.readingRuntime.target.seq),4);
  await page.getByRole('button',{name:'关闭报告阅读页'}).click();
  assert.ok(await search.evaluate(el=>document.activeElement===el),'focus returns to the selection action');
  await page.evaluate(({source,previous})=>{
    window.selectionPhrase='咱们的台词';
    const mock=window.visualMock;mock.revision++;
    mock.reports=[source,previous].map(({seq,hash})=>({seq,hash,available:true,final:true}));
    mock.rows=[source,previous].map(({seq,hash})=>({seq,sourceHash:hash,final:true,status:'ready',version:1,text:'咱们的台词，说给你听'}));
  },{source,previous});
  await search.click();await modal.getByText(/在 2 份人格转述/).waitFor();
  await page.evaluate(()=>{window.visualMock.rows[0].sourceHash='stale';window.visualMock.revision++;window.repaint()});
  await modal.getByText(/移除过期结果/).waitFor();assert.equal(await modal.locator('.rr-hit').count(),1);
  await modal.getByRole('button',{name:/定稿 #4 的人格转述/}).click();
  await page.getByText(/在这份定稿的人格转述中找到/).waitFor();
  assert.equal(await page.locator('[data-rr-locate]').count(),0);
  await page.getByRole('button',{name:'关闭报告阅读页'}).click();
  await page.evaluate(()=>window.selectionPhrase='私人的新句子');await search.click();
  await modal.getByText(/没有相同原句/).waitFor();await page.keyboard.press('Escape');await modal.waitFor({state:'detached'});
  assert.ok(await search.evaluate(el=>document.activeElement===el),'pointer invocation returns focus on Escape');
  const phrase='这句话有点长。'.repeat(20);
  const extended=makeReportSource({sessionId:'work',seq:10,text:'开头。'+phrase+'结尾。'});
  await page.evaluate(({extended,phrase})=>{
    window.selectionPhrase=phrase;
    Object.assign(window.visualMock,{source:extended,revision:105,reports:[{seq:10,hash:extended.hash,available:true,final:true}]});
  },{extended,phrase});
  await search.click();const hit=modal.locator('.rr-hit');await hit.waitFor();
  assert.ok((await hit.innerText()).includes(phrase));
  await page.evaluate(()=>{window.visualMock.source={...window.visualMock.source,hash:'changed-after-search'}});
  await hit.click();await page.getByText('原文已更新，请重新查找。',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>!!document.activeElement.closest('.dsh-report-reading')));
  assert.equal(await page.evaluate(()=>window.visualMock.posts.length),0);
  assert.ok(await page.evaluate(()=>!window.visualMock.reads.some(url=>decodeURIComponent(url).includes('私人的新句子'))));
 } finally {await page.close();}
}
async function checkExplanation(width) {
 const page=await prepare({touch:width<500});
 page.setDefaultTimeout(5000);
 try {
  await page.setViewportSize({width,height:width<500?720:920});
  await page.evaluate(dark=>{
   if(dark)document.documentElement.dataset.theme='dark';
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.copied=text}});
   window.visualMock.readableCache=true;window.visualMock.speech=dark?false:'hold';window.mockInput();
  },width<500);
  const reader=page.getByRole('dialog',{name:'报告阅读页',exact:true}),button=name=>page.getByRole('button',{name,exact:true});
  const count=()=>page.evaluate(()=>window.visualMock.generations);
  const scope=reader.getByLabel('解释范围',{exact:true}),question=reader.getByLabel('解释关注点',{exact:true});
  const fit=()=>reader.evaluate(el=>[el,el.querySelector('.rr-content')].every(n=>n.scrollWidth<=n.clientWidth));
  await button('阅读报告').click();
  await button('通俗解释').click();
  await button('生成通俗解释').click();
  await button('取消').click();
  assert.equal(await count(),0);
  await button('生成通俗解释').click();
  await page.getByLabel('今日不再提醒').check();
  await button('确认生成').click();
  await reader.getByText('重启后还能接着写草稿。',{exact:true}).waitFor();
  assert.equal(await count(),1);
  assert.ok(await fit());
  if(values.output){mkdirSync(values.output,{recursive:true});await reader.screenshot({path:path.join(values.output,'explanation-'+width+'.png'),animations:'disabled'});}
  await reader.locator('.rr-ex-more summary').first().click();
  await reader.getByText('还没有发出去的文字。',{exact:true}).waitFor();
  await reader.locator('.rr-ex-more>summary').last().click();
  await reader.getByText('还没有发布。',{exact:true}).waitFor();
  const place=button('填入工作输入框');await place.first().click();
  const draftText=await page.evaluate(()=>window.inputState.draft);assert.match(draftText,/核对实际表现/);
  await place.first().click();await reader.getByText(/输入框已有内容/).waitFor();
  assert.equal(await page.evaluate(()=>window.inputState.draft),draftText);
  await button('复制解释').click();
  assert.match(await page.evaluate(()=>window.copied),/通俗解释[\s\S]+草稿/);
  await button('复制完整原文').click();
  assert.equal(await page.evaluate(()=>window.copied),reportSource.text);
  const citation=reader.locator('.rr-ex-evidence').first();
  await citation.locator('summary').click();
  assert.match(await citation.innerText(),/草稿在客户端重启后保留/);
  await button('跳到原文').click();
  await reader.locator('p[data-rr-locate][data-explain-ref=b2]').waitFor();
  await button('解释原文第 2 段').focus();
  await page.keyboard.press('Enter');
  await reader.getByText('整篇解释中已提到这段').waitFor();
  assert.equal(await scope.inputValue(),'b2');
  await scope.selectOption('b5');
  const limit=reader.locator('.rr-ex-related [data-tone="limit"]');
  assert.equal(await limit.locator('h3').innerText(),'需要留意');
  assert.match(await limit.innerText(),/还没试过真实付费模型/);
  assert.ok(await limit.evaluate(el=>parseFloat(getComputedStyle(el).borderLeftWidth)>0));
  assert.ok(await fit());
  if(values.output)await reader.screenshot({path:path.join(values.output,'explanation-related-'+width+'.png'),animations:'disabled'});
  await scope.selectOption('b2');
  assert.equal(await count(),1);
  await reader.locator('.rr-ex-ask summary').click();
  await question.fill('字'.repeat(401));
  assert.ok(await button('按关注点生成').isDisabled());
  await question.fill('客户端重启呢？');
  await scope.selectOption('b3');
  assert.equal(await question.inputValue(),'');
  await scope.selectOption('b2');
  assert.equal(await question.inputValue(),'客户端重启呢？');
  await reader.locator('.rr-ex-ask summary').click();
  await button('按关注点生成').click();
  await reader.getByText(/之前没发出去的草稿还在/).waitFor();
  const post=await page.evaluate(()=>window.visualMock.posts.at(-1));
  assert.equal(post.focusRef,'b2');assert.equal(post.question,'客户端重启呢？');assert.equal(post.sourceHash,reportSource.hash);
  if(width===1200){
    await button('朗读简答').click();await reader.getByText(/测试语音服务.*云端/).waitFor();
    await button('取消朗读').click();assert.equal(await page.evaluate(()=>window.visualMock.spoken),undefined);
    await page.evaluate(()=>window.visualMock.delayVoiceRead=true);
    await button('朗读简答').click();await reader.getByText('正在核对语音设置…').waitFor();
    await button('停止朗读').click();
    assert.ok(await page.evaluate(()=>window.visualMock.voiceLookupAborted));
    await page.evaluate(()=>window.finishVoiceLookup());await button('朗读简答').waitFor();
    assert.equal(await button('确认朗读').count(),0);
    assert.equal(await page.evaluate(()=>window.visualMock.spoken),undefined);
    await button('朗读简答').click();await button('确认朗读').click();
    await page.waitForFunction(()=>window.visualMock.spoken);await button('停止朗读').click();
    await page.waitForFunction(()=>window.visualMock.aborted);
    const speech=await page.evaluate(()=>{window.visualMock.speech=true;return window.visualMock.spoken});
    assert.equal(speech.requestId,post.requestId);assert.equal(speech.text,undefined);assert.equal(speech.question,undefined);
    await page.evaluate(()=>window.visualMock.voice={id:'second',name:'本机服务',location:'host-local',voice:'新声音'});
    await button('朗读简答').click();await button('确认朗读').waitFor();
    assert.match(await reader.innerText(),/本机服务.*本地.*新声音/);
    await page.evaluate(()=>window.visualMock.voice.voice='更换后的声音');
    await button('确认朗读').click();await reader.getByText(/朗读暂不可用/).waitFor();
    assert.equal(await page.evaluate(()=>window.visualMock.spoken.provider.voice),'新声音');
    await button('朗读简答').click();await reader.getByText(/本机服务.*更换后的声音/).waitFor();
    await button('取消朗读').click();
    await page.evaluate(()=>window.visualMock.voice.maxCharacters=1);
    await button('朗读简答').click();await reader.getByText(/朗读暂不可用/).waitFor();
    assert.equal(await button('确认朗读').count(),0);
    await page.evaluate(()=>delete window.visualMock.voice.maxCharacters);
    await button('朗读简答').click();await button('确认朗读').click();
    await reader.getByText('正在合成…',{exact:true}).waitFor({state:'hidden'});await button('停止朗读').click();
  }else assert.equal(await button('朗读简答').count(),0);
  assert.ok(await fit());
  if(values.output)await reader.screenshot({path:path.join(values.output,'explanation-focused-'+width+'.png'),animations:'disabled'});
  await page.evaluate(()=>window.visualMock.fail=true);
  await reader.locator('.rr-ex-ask summary').click();
  await question.fill('换个例子');
  await button('按关注点生成').click();
  await reader.getByText('查看原因',{exact:true}).waitFor();
  assert.ok(await reader.getByText(/之前没发出去的草稿还在/).isVisible());
  assert.doesNotMatch(await reader.innerText(),/RAW_MODEL_SECRET/);
  await button('回到整篇解释').click();
  await reader.getByText('重启后还能接着写草稿。').waitFor();
  await button('顺畅阅读').click();
  await button('解释原文第 6 段').click();
  assert.equal(await scope.inputValue(),'b6');
  await reader.locator('.rr-ex-selected summary').click();
  assert.match(await reader.locator('.rr-ex-selected').innerText(),/node --test/);
  await page.evaluate(()=>window.visualMock.thinkingUnavailable=true);
  await button('生成本段解释').click();
  await button('本次关闭思考并重试').click();
  await reader.getByText(/单看命令无法判断执行结果/).waitFor();
  assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).thinking),false);
  await page.evaluate(()=>{window.visualMock.thinkingUnavailable=false;window.visualMock.hold=true;});
  await button('重新解释这段').click();
  await button('停止解释').waitFor();
  const activity=await page.evaluate(()=>{
    const [item]=window.panel.observe('work').getSnapshot();window.activity=item;
    return [item.text,item.status,window.panel.observe('other').getSnapshot().length];
  });
  assert.deepEqual(activity,['正在解释报告','running',0]);
  await button('最小化报告阅读页').click();
  await button('恢复报告阅读页').waitFor();
  await page.evaluate(()=>window.activity.action.onClick());
  await button('停止解释').waitFor();
  if(width===1200)await button('停止解释').click();
  else await page.evaluate(()=>{window.activity.onStop();window.activity.onStop();});
  await page.waitForFunction(()=>window.visualMock.cancels===1);
  await page.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});
  await reader.getByText(/这次整理已停止/).waitFor();
  assert.equal(await count(),6);
  await page.waitForFunction(()=>window.panel.observe('work').getSnapshot().length===0);
  assert.equal(await page.evaluate(()=>window.activity.onStop()),false);
  assert.equal(await page.evaluate(()=>window.visualMock.cancels),1);
  await button('关闭报告阅读页').click();
  await button('阅读报告').click();
  await button('通俗解释').click();
  await reader.getByText('重启后还能接着写草稿。').waitFor();
  await scope.selectOption('b2');
  assert.equal(await question.inputValue(),'');
  assert.equal(await count(),6);
  await button('回到整篇解释').click();
  await reader.locator('.rr-ex-ask summary').click();
  await question.fill('谁来决定发布？');
  await button('按关注点生成').click();
  await reader.getByText(/是否发布仍由你来决定/).waitFor();
  assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).focusRef),undefined);
  await button('重新读取').click();
  await reader.getByText(/是否发布仍由你来决定/).waitFor();
  await button('回到整篇解释').click();
  await reader.getByText('重启后还能接着写草稿。').waitFor();
  assert.equal(await count(),7);
  const history=reader.getByLabel('临时回看',{exact:true});
  await history.selectOption({index:1});
  await button('展开讲讲（调用一次模型）').click();
  await button('回到简答（已生成）').waitFor();
  assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).detail),true);
  await button('回到简答（已生成）').click();
  await button('展开讲讲（已生成）').click();
  assert.equal(await count(),8);
  await button('接着这句问').click();
  await question.fill('那什么时候呢？');
  await button('发送追问').click();
  await reader.locator('.rr-ex-question').filter({hasText:'那什么时候呢？'}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).previousQuestion),'谁来决定发布？');
  assert.ok(await fit());
  if(values.output)await reader.screenshot({path:path.join(values.output,'history-'+width+'.png'),animations:'disabled'});
  await history.selectOption({index:3});
  assert.equal(await question.inputValue(),'谁来决定发布？');
  assert.equal(await count(),9);
  await scope.selectOption('b2');
  for(let i=1;i<=9;i++){
    const text='同一段的第 '+i+' 个问题';
    await reader.locator('.rr-ex-ask summary').click();
    await question.fill(text);
    await button('按关注点生成').click();
    await reader.locator('.rr-ex-question').filter({hasText:text}).waitFor();
    assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).previousQuestion),undefined);
  }
  assert.equal(await history.locator('option:not([disabled])').count(),8);
  await history.selectOption({index:8});
  assert.equal(await question.inputValue(),'同一段的第 2 个问题');
  assert.equal(await count(),18);
  for(const [name,pattern] of [['换个例子',/生活/],['从头讲步骤',/按顺序/]]){
    const before=await count();await button(name).click();await reader.locator('.rr-ex-question').filter({hasText:pattern}).waitFor();
    assert.equal(await count(),before+1);assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).focusRef),'b2');
    assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).previousQuestion),'同一段的第 2 个问题');
    assert.ok(await reader.getByText('接着问「同一段的第 2 个问题」',{exact:true}).isVisible());
  }
  await page.evaluate(()=>window.visualMock.fail='conflict');
  await button('重新生成详解').click();
  const conflict=reader.locator('.rr-ex-item').filter({hasText:'本次结论未通过核对'});
  await conflict.locator('summary').click();
  assert.equal(await conflict.locator('.rr-ex-quote').count(),1);
  assert.equal(await history.locator('option:not([disabled])').count(),8);
  assert.match(await question.inputValue(),/按顺序/);
  await scope.selectOption('b3');
  await button('生成本段解释').click();await button('从头讲步骤').waitFor();
  for (const [title,pattern] of [['从头讲步骤',/按顺序/],['换个例子',/生活/]]) {
    await button(title).click();await reader.locator('.rr-ex-question').filter({hasText:pattern}).waitFor();
    assert.equal(await page.evaluate(()=>window.visualMock.posts.at(-1).previousQuestion),undefined);
    assert.equal(await reader.getByText(/^接着问「/).count(),0);
  }
  await button('回到整篇解释').click();
  await reader.locator('.rr-ex-evidence').first().locator('summary').click();
  const changed=makeReportSource({sessionId:'work',seq:10,text:'全新的报告。'});
  await page.evaluate(updated=>{window.visualMock.source=updated;window.visualMock.full=undefined;},changed);
  await button('重新读取').click();
  await reader.getByText('全新的报告。',{exact:true}).waitFor();
  await button('通俗解释').click();
  await button('生成通俗解释').waitFor();
  assert.doesNotMatch(await reader.innerText(),/重启后还能接着写草稿|是否发布仍由你来决定/);
  assert.equal(await count(),24);
  assert.equal(await history.count(),0);
 } finally { await page.close(); }
}
try{
 await checkPinnedReader();await checkReaderReconnect();await checkReportLookup();await checkExplanation(1200);await checkExplanation(320);
 for(const width of [320,1200]){
  const page=await prepare(); await page.setViewportSize({width,height:800});
  const previous=makeReportSource({sessionId:'work',seq:8,text:'旧档仍未验证。\n\n同一段。\n\n同一段。'});
  const current=makeReportSource({sessionId:'work',seq:10,text:'旧档做过读档测试。\n\n同一段。'});
  const earlier=makeReportSource({sessionId:'work',seq:7,text:'更早的历史定稿。'});
  await page.evaluate(({previous,current,earlier})=>{
    const mock=window.visualMock;mock.earlier=earlier;
    mock.source=current;mock.previous=previous;mock.revision=12;
    mock.reports=[{seq:7,hash:earlier.hash},{seq:8,hash:previous.hash},{seq:10,hash:current.hash},{seq:12,hash:'newer'}].map(r=>({...r,available:true,final:true}));
    window.repaint();
  },{previous,current,earlier});
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('阅读报告').click();
  await page.evaluate(()=>{window.visualMock.previous.hash='changed'});
  await button('对照上次').click();
  const retry=page.locator('.rr-intro').getByRole('button',{name:'重新读取'});await retry.waitFor();
  await page.evaluate(()=>{const mock=window.visualMock;mock.reports[1].hash=mock.previous.hash;mock.revision++});
  await retry.click();
  const compare=page.getByLabel('定稿原文对照');await compare.waitFor();
  assert.equal(await page.locator('.rr-reading-mode').evaluate(el=>getComputedStyle(el,'::before').display),'none');
  assert.equal(await compare.getByText('同一段。',{exact:true}).count(),1);
  assert.ok(await compare.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(values.output)await page.locator('.dsh-report-reading').screenshot({path:path.join(values.output,'compare-'+width+'.png'),animations:'disabled'});
  await button('展开完整上下文').click();assert.equal(await compare.getByText('同一段。',{exact:true}).count(),3);
  assert.equal(await compare.getByRole('button',{name:'解释这段'}).count(),1);
  await page.getByLabel('选择对照定稿').selectOption('7');await compare.getByText('更早的历史定稿。').waitFor();
  await compare.getByRole('button',{name:'解释这段'}).first().click();
  assert.equal(await page.getByLabel('解释范围',{exact:true}).inputValue(),'b1');
  assert.doesNotMatch(await page.locator('.rr-ex-selected').textContent(),/更早的历史/);
  await button('完整原文').click();await button('对照上次').click();
  await page.evaluate(()=>{const mock=window.visualMock;mock.reports[1]={seq:8,final:true,available:false,reason:'report-too-long'};mock.revision++;window.repaint();});
  await page.getByText(/上次定稿过长/).waitFor();assert.equal(await compare.count(),0);
  await page.evaluate(()=>{const mock=window.visualMock;mock.reports[2]={seq:10,final:true,available:false,reason:'report-too-long'};mock.revision++;window.repaint();});
  await page.getByText(/这份报告的原文已更新/).waitFor();
  assert.equal(await page.getByLabel('原始报告全文',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.visualMock.generations),0);
  assert.ok(await page.evaluate(()=>window.visualMock.reads.every(url=>!/[?&]seq=12&/.test(url))));
  await page.close();
 }
 const page=await prepare(),dialog=()=>page.getByRole('dialog',{name:'报告阅读页',exact:true}),button=name=>page.getByRole('button',{name,exact:true});await button('阅读报告').waitFor();
 assert.equal(await page.evaluate(()=>window.visualMock.reads.length),0,'an untouched final report makes no visualization calls');assert.equal(await page.locator('[data-official-report]').innerText(),'源工作流的完整最终报告。');
 await button('阅读报告').click();await button('分析阅读重点').waitFor();await dialog().getByLabel('原始报告全文',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.visualMock.generations),0,'opening displays the full source before any generation');assert.match(await page.evaluate(()=>window.visualMock.reads[0]),/presentation=emphasis/);
 assert.deepEqual(await page.evaluate(()=>window.markdownInputs),[reportSource.text],'the host receives one full original Markdown document');
 const originalDOM=await dialog().locator('.rr-document').innerHTML(),originalText=await dialog().locator('.rr-document').innerText(),codeMarkup=await dialog().locator('.host-code').innerHTML();
 assert.equal(await dialog().locator('h1').innerText(),'本轮工作结果');assert.equal(await dialog().locator('table tbody tr').count(),2);assert.equal(await dialog().locator('ul>li').count(),2);
 assert.deepEqual(await dialog().locator('.host-code button').evaluate(el=>{const css=getComputedStyle(el);return{height:css.height,padding:css.padding,minHeight:css.minHeight};}),{height:'24px',padding:'0px',minHeight:'0px'},'reader chrome does not restyle official code toolbar controls');
 await assertQuiet(page);await button('分析阅读重点').click();await button('重新分析').waitFor();assert.equal(await page.evaluate(()=>window.visualMock.generations),1);
 await assertQuiet(page);assert.equal(await dialog().locator('.rr-document').innerHTML(),originalDOM,'analysis never replaces/wraps original text nodes');assert.equal(await dialog().locator('.host-code').innerHTML(),codeMarkup,'host code syntax and controls are untouched');assert.equal(await page.evaluate(()=>window.markdownRenders),1,'analysis does not rerender the host Markdown tree');
 const capture=async(name,width=1200,dark=false)=>{await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.dataset.theme=value?'dark':'light',dark);assert.equal(await dialog().evaluate(el=>el.scrollWidth<=el.clientWidth),true);assert.equal(await dialog().evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=44&&r.bottom<=innerHeight}),true,'title area and viewport remain clear');assert.equal(await dialog().locator('.rr-head').evaluate(el=>{const r=el.getBoundingClientRect();return [...el.querySelectorAll('button')].every(button=>button.getBoundingClientRect().right<=r.right+1)}),true);assert.equal(await dialog().locator('.rr-document').innerText(),originalText);if(values.output){mkdirSync(values.output,{recursive:true});await dialog().screenshot({path:path.join(values.output,name+'.png')});}};
 await capture('report-quiet-original');await dialog().locator('.rr-appearance summary').click();assert.equal(await dialog().locator('.rr-appearance summary').innerText(),'阅读外观');assert.equal(await button('少量重点').count(),0);assert.equal(await button('风险优先').count(),0);await dialog().locator('.rr-appearance summary').click();
 await button('复制完整原文').click();assert.equal(await page.evaluate(()=>window.copiedText),reportSource.text);assert.equal(await page.evaluate(()=>window.visualMock.generations),1,'appearance and copy never call a model');
 await button('重点阅读').click();await dialog().getByText('这份分析没有段落分类，原文保持完整；可按需重新分析。',{exact:true}).waitFor();assert.equal(await dialog().locator('.rr-fold-toggle').count(),0);assert.equal(await dialog().locator('.rr-document').innerHTML(),originalDOM);assert.equal(await page.evaluate(()=>window.visualMock.generations),1,'old annotation caches never trigger a hidden upgrade call');await button('完整原文').click();
 await capture('report-emphasis-mobile',390);await capture('report-emphasis-mobile-dark',390,true);await capture('report-emphasis-narrow',280);
 await dialog().locator('.rr-content').evaluate(el=>el.scrollTop=180);const position=await dialog().locator('.rr-content').evaluate(el=>el.scrollTop),renders=await page.evaluate(()=>window.markdownRenders);await button('最小化报告阅读页').click();await button('恢复报告阅读页').waitFor();assert.equal(await dialog().count(),0);
 await page.waitForFunction(()=>{const r=document.querySelector('.dsh-report-reading-dock').getBoundingClientRect();return Math.abs(innerHeight-r.bottom-16)<2;});
 if(values.output)await page.screenshot({path:path.join(values.output,'report-emphasis-single-dock-mobile.png')});
 await button('恢复报告阅读页').click();await dialog().waitFor();assert.equal(await dialog().locator('.rr-content').evaluate(el=>el.scrollTop),position);assert.equal(await page.evaluate(()=>window.markdownRenders),renders,'minimize preserves the mounted Markdown and reading position');await button('放大报告阅读页').click();await capture('report-emphasis-expanded',1200);await button('还原报告阅读页').click();
 await page.evaluate(()=>window.visualMock.fail=true);await button('重新分析').click();await dialog().getByRole('status').getByText(/未通过检查/).waitFor();assert.equal(await dialog().locator('.rr-document').innerHTML(),originalDOM);await assertQuiet(page);await dialog().getByText('查看原因',{exact:true}).click();assert.match(await dialog().getByLabel('本次分析未完成的原因').innerText(),/缺少有效的原文依据/);assert.doesNotMatch(await dialog().innerText(),/RAW_MODEL_SECRET|\$\.annotations/);
 await button('关闭报告阅读页').click();await assertQuiet(page);await button('阅读报告').click();await button('重新分析').waitFor();assert.equal(await page.evaluate(()=>window.visualMock.generations),2,'reopening uses the cached result');await page.evaluate(()=>window.visualMock.warnings=[{code:'ungrounded-item-omitted'}]);await button('重新读取').click();await dialog().getByText('部分结果未采用，原文保持完整',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.visualMock.generations),2);
 await page.evaluate(()=>window.visualMock.hold=true);await button('重新分析').click();await button('停止分析').waitFor();await button('停止分析').click();await page.waitForFunction(()=>window.visualMock.cancels===1);await assertQuiet(page);await page.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});await page.waitForTimeout(40);await assertQuiet(page);
 await page.evaluate(()=>window.visualMock.hold=true);await button('重新分析').click();await button('停止分析').waitFor();assert.equal(await button('关闭报告阅读页').getAttribute('title'),'关闭并停止本页未完成的生成');await button('关闭报告阅读页').click();await page.waitForFunction(()=>window.visualMock.cancels===2);await page.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});await page.waitForTimeout(40);assert.equal(await dialog().count(),0);assert.equal(await ownHighlights(page),0,'late responses cannot revive a closed page or its ranges');assert.equal(await page.evaluate(()=>window.officialMounts),1);assert.equal(await page.evaluate(()=>window.officialUnmounts??0),0);assert.ok(await page.evaluate(()=>window.visualMock.posts.every(post=>post.presentation==='emphasis')));
 await page.evaluate(()=>{window.visualMock.result={schemaVersion:1,title:'旧版重排标题'};window.visualMock.cache=true;});await button('阅读报告').click();await button('分析阅读重点').waitFor();assert.doesNotMatch(await dialog().innerText(),/旧版重排标题/);assert.equal(await dialog().locator('.rr-document').innerText(),originalText);assert.equal(await ownHighlights(page),0);await button('关闭报告阅读页').click();
 await page.evaluate(()=>{window.visualMock.unavailable=true;window.visualMock.cache=false;});const generations=await page.evaluate(()=>window.visualMock.generations);await button('阅读报告').click();await dialog().getByRole('heading',{name:'这份报告暂时无法读取',exact:true}).waitFor();assert.equal(await button('分析阅读重点').count(),0);assert.equal(await page.evaluate(()=>window.visualMock.generations),generations);await button('关闭报告阅读页').click();assert.equal(await button('阅读报告').evaluate(el=>el===document.activeElement),true);
 await page.evaluate(()=>window.showSettings());await page.getByRole('tab',{name:'高级',exact:true}).click();await page.locator('[data-settings-fold="report-visualization-model"] summary').click();await page.getByLabel('报告阅读模型',{exact:true}).selectOption('local');await page.getByLabel('报告阅读模型名称',{exact:true}).selectOption('report-model');await page.getByLabel('重点分析开启思考',{exact:true}).check();await page.waitForFunction(()=>window.visualMock.settings.visualizationThinking===true&&window.visualMock.settings.visualizationModel==='report-model');assert.equal(await page.getByLabel('顺畅阅读和通俗解释开启思考',{exact:true}).isChecked(),true,'smooth reading defaults thinking on independently of emphasis');await page.getByLabel('顺畅阅读和通俗解释开启思考',{exact:true}).uncheck();await page.waitForFunction(()=>window.visualMock.settings.readableThinking===false);assert.equal(await page.evaluate(()=>window.visualMock.settings.visualizationThinking),true,'changing smooth thinking keeps the emphasis choice');assert.equal(await page.evaluate(()=>window.visualMock.generations),generations);assert.deepEqual(await page.evaluate(()=>window.visualMock.settingsPosts),[{visualizationProvider:'local',visualizationModel:''},{visualizationModel:'report-model'},{visualizationThinking:true},{readableThinking:false}]);
 const readablePage=await prepare(),readableDialog=readablePage.getByRole('dialog',{name:'报告阅读页',exact:true});
 await readablePage.getByRole('button',{name:'阅读报告',exact:true}).click();await readableDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();await readableDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).waitFor();
 assert.equal(await readablePage.evaluate(()=>window.visualMock.generations),0,'selecting smooth reading only loads an existing cache');
 assert.equal(await readablePage.evaluate(()=>window.visualMock.reads.filter(value=>value.includes('presentation=readable')).length),1);
 await readableDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).click();await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).waitFor();
 const readableDocument=readableDialog.getByLabel('顺畅阅读稿',{exact:true});await readableDocument.waitFor();
 assert.deepEqual(await readableDocument.locator('[data-readable-ref]').evaluateAll(nodes=>nodes.map(node=>node.dataset.readableRef)),reportSource.blocks.map(block=>block.id),'readable paragraphs keep every original source block in order');
 assert.match(await readableDocument.innerText(),/真实付费模型的表现还没有验证/);assert.match(await readableDocument.innerText(),/部署前仍需人工核对/);
 assert.equal(await readableDialog.getByLabel('原始报告全文',{exact:true}).isVisible(),false,'the retained original tree does not duplicate visible smooth content');
 assert.equal(await readableDocument.locator('.host-code button').count(),1,'exact code keeps the native Markdown toolbar');
 assert.equal(await readableDocument.locator('.rr-fold-toggle').count(),0,'smooth reading never folds conditions or risk paragraphs');
 const originalPassage=readableDocument.locator('[data-readable-ref=b5]');await originalPassage.hover();const originalDisclosure=originalPassage.getByLabel('核对本段原文',{exact:true});await originalDisclosure.click();
 assert.equal((await originalPassage.getByRole('region',{name:'本段原文',exact:true}).innerText()).replace(/^原文\s*/u,''),reportSource.blocks.find(block=>block.id==='b5').text.trim());
 await readableDialog.getByRole('button',{name:'复制完整原文',exact:true}).click();assert.equal(await readablePage.evaluate(()=>window.copiedText),reportSource.text,'the header copy always copies the complete original');
 await readableDialog.getByRole('button',{name:'复制顺畅稿',exact:true}).click();assert.equal(await readablePage.evaluate(()=>window.copiedText),reportReadable.blocks.map(block=>block.text.trim()).join('\n\n'));
 await readableDialog.locator('.rr-content').evaluate(element=>element.scrollTop=120);await readableDialog.getByRole('button',{name:'完整原文',exact:true}).click();
 assert.equal(await readableDialog.getByLabel('原始报告全文',{exact:true}).innerText(),originalText);assert.equal(await readableDialog.locator('.rr-content').evaluate(element=>element.scrollTop),0,'first return to the original retains its own reading position');await readableDialog.locator('.rr-content').evaluate(element=>element.scrollTop=180);await readableDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();assert.equal(await readableDialog.locator('.rr-content').evaluate(element=>element.scrollTop),120,'smooth reading restores its separate scroll position');
 assert.equal(await readablePage.evaluate(()=>window.visualMock.generations),1,'local view changes do not multiply model calls');assert.equal(await readablePage.evaluate(()=>window.visualMock.reads.filter(value=>value.includes('presentation=readable')).length),1,'a second smooth-view visit reuses its loaded state');
 await readablePage.evaluate(()=>window.visualMock.warnings=[{code:'readable-block-original',path:'$.blocks[2]'}]);await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await readableDocument.locator('[data-readable-ref=b3]').getByText('已保留原文',{exact:true}).waitFor();
 const markedHTML=await readableDocument.innerHTML();
 await readablePage.evaluate(()=>window.visualMock.fail=true);await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await readableDialog.getByText('这次整理未通过检查，原报告和已有阅读页均保留。',{exact:true}).waitFor();
 assert.equal(await readableDocument.innerHTML(),markedHTML,'a failed regeneration keeps the earlier smooth prose and its review markers');
 await readablePage.evaluate(()=>window.visualMock.hold=true);await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await readableDialog.getByRole('button',{name:'停止整理',exact:true}).waitFor();assert.equal(await readableDocument.isVisible(),true,'old smooth content remains readable during regeneration');
 await readableDialog.getByRole('button',{name:'停止整理',exact:true}).click();await readablePage.waitForFunction(()=>window.visualMock.cancels===1);assert.equal(await readablePage.evaluate(()=>window.visualMock.posts.at(-1).presentation),'readable','cancel only targets the readable request');
 await readablePage.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});await readablePage.waitForTimeout(30);assert.equal(await readableDialog.getByRole('button',{name:'停止整理',exact:true}).count(),0,'late readable replies do not revive cancelled state');
 for(const [width,dark] of [[1200,false],[1200,true],[390,false],[390,true],[280,false]]){await readablePage.setViewportSize({width,height:900});await readablePage.evaluate(value=>document.documentElement.dataset.theme=value?'dark':'light',dark);assert.equal(await readableDialog.evaluate(element=>element.scrollWidth<=element.clientWidth),true);if(values.output)await readableDialog.screenshot({path:path.join(values.output,'report-readable-'+width+(dark?'-dark':'')+'.png')});}
 await readableDialog.getByRole('button',{name:'关闭报告阅读页',exact:true}).click();await readablePage.getByRole('button',{name:'阅读报告',exact:true}).click();await readableDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).waitFor();
 assert.equal(await readablePage.evaluate(()=>window.visualMock.generations),4,'reopening loads the persisted smooth cache without another generation');
 await readablePage.evaluate(()=>window.visualMock.hold=true);await readableDialog.getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await readableDialog.getByRole('button',{name:'停止整理',exact:true}).waitFor();await readableDialog.getByRole('button',{name:'关闭报告阅读页',exact:true}).click();await readablePage.waitForFunction(()=>window.visualMock.cancels===2);
 await readablePage.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});await readablePage.waitForTimeout(30);assert.equal(await readableDialog.count(),0,'late smooth generation cannot reopen a closed reader');
 assert.equal(await readablePage.evaluate(()=>window.officialMounts),1);assert.equal(await readablePage.evaluate(()=>window.officialUnmounts??0),0,'smooth reading never remounts the formal workspace report');
 const readableRace=await prepare();await readableRace.evaluate(()=>{window.visualMock.readableCache=true;window.readingRuntime.open('work',10);});
 const readableRaceDialog=readableRace.getByRole('dialog',{name:'报告阅读页',exact:true});await readableRaceDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();await readableRaceDialog.getByLabel('顺畅阅读稿',{exact:true}).waitFor();
 const nextReadableSource=makeReportSource({sessionId:'work',seq:10,text:'# 新的原始报告\n\n新报告尚未验收；需要你确认后才会发布。'});
 await readableRace.evaluate(source=>{Object.assign(window.visualMock,{source,cache:false,readableCache:false});},nextReadableSource);await readableRaceDialog.getByRole('button',{name:'重新读取',exact:true}).click();
 await readableRaceDialog.getByLabel('原始报告全文',{exact:true}).getByText('新报告尚未验收；需要你确认后才会发布。',{exact:true}).waitFor();
 assert.equal(await readableRaceDialog.getByLabel('顺畅阅读稿',{exact:true}).count(),0,'a new source hash withdraws the prior smooth body');
 assert.equal(await readableRaceDialog.getByRole('button',{name:'完整原文',exact:true}).getAttribute('aria-pressed'),'true');
 await readableRaceDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();await readableRaceDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).waitFor();assert.equal(await readableRace.evaluate(()=>window.visualMock.generations),0,'refreshing and selecting the new source never generates silently');
 await readableRaceDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).click();await readableRaceDialog.getByText('这次整理未通过检查，原报告和已有阅读页均保留。',{exact:true}).waitFor();
 assert.equal(await readableRaceDialog.getByLabel('顺畅阅读稿',{exact:true}).count(),0,'a cached body with the old block identities is not accepted for the new report');
 await readableRace.evaluate(()=>window.visualMock.hold=true);await readableRaceDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).click();await readableRaceDialog.getByRole('button',{name:'停止整理',exact:true}).waitFor();
 const otherReadableSource=makeReportSource({sessionId:'other',seq:20,text:'# 另一份报告\n\n只完成本地修改，未验证客户端。'});
 await readableRace.evaluate(source=>{Object.assign(window.visualMock,{source,seq:20,cache:false,readableCache:false});window.readingRuntime.open('other',20);},otherReadableSource);await readableRace.waitForFunction(()=>window.visualMock.cancels===1);
 await readableRaceDialog.getByLabel('原始报告全文',{exact:true}).getByText('只完成本地修改，未验证客户端。',{exact:true}).waitFor();
 assert.deepEqual(await readableRace.evaluate(()=>{const cancel=window.visualMock.posts.find(post=>post.action==='cancel');return[cancel.sessionId,cancel.seq,cancel.presentation];}),['work',10,'readable'],'switching report cancels only the old smooth request');
 await readableRace.evaluate(()=>{window.visualMock.hold=false;window.releaseGeneration();});await readableRace.waitForTimeout(30);assert.equal(await readableRaceDialog.getByLabel('顺畅阅读稿',{exact:true}).count(),0);assert.match(await readableRaceDialog.getByLabel('原始报告全文',{exact:true}).innerText(),/只完成本地修改/);await readableRace.evaluate(()=>window.readingRuntime.close());
 const otherWindow=await prepare();await otherWindow.evaluate(()=>window.visualMock.readRunning=true);
 await otherWindow.getByRole('button',{name:'阅读报告',exact:true}).click();
 const otherReader=otherWindow.getByRole('dialog',{name:'报告阅读页',exact:true});
 const analyze=otherReader.getByRole('button',{name:'分析阅读重点',exact:true});await analyze.waitFor();
 await otherWindow.evaluate(()=>window.visualMock.readRunning=false);
 assert.ok(await analyze.isEnabled(),'a finished job in another window must not lock this page');
 await otherReader.getByRole('button',{name:'顺畅阅读',exact:true}).click();
 const generateDraft=otherReader.getByRole('button',{name:'生成顺畅稿',exact:true});await generateDraft.click();
 await otherReader.getByLabel('顺畅阅读稿',{exact:true}).waitFor();
 assert.equal(await otherWindow.evaluate(()=>window.visualMock.generations),1);
 await otherWindow.close();
 const readableBusyRace=await prepare();await readableBusyRace.getByRole('button',{name:'阅读报告',exact:true}).click();
 const readableBusyDialog=readableBusyRace.getByRole('dialog',{name:'报告阅读页',exact:true});await readableBusyDialog.getByRole('button',{name:'分析阅读重点',exact:true}).waitFor();
 await readableBusyRace.evaluate(()=>{window.visualMock.hold=true;window.visualMock.readRunning=true;});await readableBusyDialog.getByRole('button',{name:'分析阅读重点',exact:true}).click();await readableBusyDialog.getByRole('button',{name:'停止分析',exact:true}).waitFor();
 await readableBusyDialog.getByRole('button',{name:'顺畅阅读',exact:true}).click();await readableBusyRace.waitForFunction(()=>window.visualMock.reads.some(value=>value.includes('presentation=readable')));
 assert.equal(await readableBusyDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).isDisabled(),true,'the smooth request stays disabled while this page is generating emphasis');
 await readableBusyRace.evaluate(()=>{window.visualMock.hold=false;window.visualMock.readRunning=false;window.releaseGeneration();});
 await readableBusyDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).waitFor();await readableBusyRace.waitForFunction(()=>![...document.querySelectorAll('button')].find(button=>button.textContent==='生成顺畅稿')?.disabled);
 assert.equal(await readableBusyRace.evaluate(()=>window.visualMock.reads.length),2,'a transient busy snapshot does not start background polling or cache reloads');
 assert.equal(await readableBusyRace.evaluate(()=>window.visualMock.generations),1,'finishing emphasis does not silently generate smooth prose');
 await readableBusyDialog.getByRole('button',{name:'生成顺畅稿',exact:true}).click();await readableBusyDialog.getByLabel('顺畅阅读稿',{exact:true}).waitFor();
 assert.deepEqual(await readableBusyRace.evaluate(()=>window.visualMock.posts.filter(post=>post.action==='generate').map(post=>post.presentation)),['emphasis','readable'],'the readable action becomes usable after the earlier analysis ends');await readableBusyRace.evaluate(()=>window.readingRuntime.close());
 const retryPage=await prepare({showReadableNotice:true});
 const retryReader=retryPage.getByRole('dialog',{name:'报告阅读页',exact:true});
 const retryNotice=retryPage.getByRole('dialog',{name:'生成前请留意',exact:true});
 const readerButton=name=>retryReader.getByRole('button',{name,exact:true});
 const retryOnce=readerButton('本次关闭思考并重试');
 const attempts=()=>retryPage.evaluate(()=>window.visualMock.posts.filter(p=>p.action==='generate').map(p=>({thinking:p.thinking,regenerate:p.regenerate})));
 await retryPage.evaluate(()=>{window.visualMock.thinkingUnavailable=true;window.readingRuntime.open('work',10);});
 await readerButton('顺畅阅读').click();await readerButton('生成顺畅稿').click();
 await retryNotice.getByRole('button',{name:'确认生成'}).click();await retryOnce.waitFor();
 await retryOnce.click();await retryNotice.getByRole('button',{name:'取消'}).click();
 assert.deepEqual(await attempts(),[{thinking:undefined,regenerate:undefined}],'an unavailable model and a cancelled retry never dispatch a second request');
 await retryOnce.click();await retryNotice.getByLabel('今日不再提醒').check();await retryNotice.getByRole('button',{name:'确认生成'}).click();
 await retryReader.getByLabel('顺畅阅读稿',{exact:true}).waitFor();assert.equal(await retryOnce.count(),0);
 await readerButton('重新生成顺畅稿').click();await retryOnce.waitFor();
 assert.equal(await retryReader.getByLabel('顺畅阅读稿',{exact:true}).isVisible(),true,'the previous draft stays readable after a failed regeneration');
 await retryOnce.click();await retryOnce.waitFor({state:'detached'});await readerButton('重新生成顺畅稿').waitFor();
 assert.deepEqual(await attempts(),[{thinking:undefined,regenerate:undefined},{thinking:false,regenerate:undefined},
   {thinking:undefined,regenerate:true},{thinking:false,regenerate:true}]);
 assert.deepEqual(await retryPage.evaluate(()=>window.visualMock.settingsPosts),[]);
 await readerButton('重新生成顺畅稿').click();await retryOnce.waitFor();await readerButton('关闭报告阅读页').click();
 await retryPage.getByRole('button',{name:'阅读报告',exact:true}).click();await readerButton('顺畅阅读').click();
 await retryReader.getByLabel('顺畅阅读稿',{exact:true}).waitFor();assert.equal(await retryOnce.count(),0);
 assert.equal((await attempts()).length,5,'reopening a cached draft clears the error and never resends the retry');
 await retryPage.close();
 const noticePage=await prepare({showReadableNotice:true});await noticePage.clock.setFixedTime(new Date('2026-11-10T04:00:00Z'));
 const noticeDialog=()=>noticePage.getByRole('dialog',{name:'生成前请留意',exact:true}),noticeReader=()=>noticePage.getByRole('dialog',{name:'报告阅读页',exact:true}),noticeKey='dsh-persona-shell:readable-notice:v1';
 await noticePage.getByRole('button',{name:'阅读报告',exact:true}).click();await noticeReader().getByRole('button',{name:'顺畅阅读',exact:true}).click();await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).waitFor();
 assert.equal(await noticeDialog().count(),0,'browsing the smooth view does not raise a generation reminder');await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();
 assert.match(await noticeDialog().innerText(),/不保证信息准确.*遗漏内容或改变原意.*重要结论和操作条件/);assert.equal(await noticeDialog().getByLabel('今日不再提醒',{exact:true}).isChecked(),false);assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),0,'the reminder itself never calls a model');
 for(let step=0;step<7;step++){await noticePage.keyboard.press('Tab');assert.equal(await noticeDialog().evaluate(element=>element.contains(document.activeElement)),true,'native confirmation keeps keyboard focus within its controls');}
 for(const [width,dark] of [[1200,false],[390,true],[280,false]]){await noticePage.setViewportSize({width,height:900});await noticePage.evaluate(value=>document.documentElement.dataset.theme=value?'dark':'light',dark);assert.equal(await noticeDialog().evaluate(element=>{const rect=element.getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight;}),true);if(values.output)await noticeDialog().screenshot({path:path.join(values.output,'report-readable-notice-'+width+(dark?'-dark':'')+'.png')});}
 await noticePage.keyboard.press('Escape');await noticeDialog().waitFor({state:'detached'});assert.equal(await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).evaluate(element=>element===document.activeElement),true,'Escape returns focus to the requested generation button');assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),0);
 await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).click();await noticeDialog().getByLabel('今日不再提醒',{exact:true}).check();await noticeDialog().getByRole('button',{name:'取消',exact:true}).click();assert.equal(await noticePage.evaluate(key=>window.noticeStorage.values[key]??null,noticeKey),null,'checking the daily option and cancelling does not save consent');assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),0);
 await noticePage.evaluate(()=>window.visualMock.warnings=[{code:'readable-wording-review',path:'$.blocks[1]'},{code:'readable-format-normalized',path:'$'}]);await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).click();assert.equal(await noticeDialog().getByLabel('今日不再提醒',{exact:true}).isChecked(),false,'a new reminder starts unchecked');await noticeDialog().getByRole('button',{name:'确认生成',exact:true}).click();await noticeReader().getByLabel('顺畅阅读稿',{exact:true}).waitFor();assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),1);assert.equal(await noticePage.evaluate(key=>window.noticeStorage.values[key]??null,noticeKey),null);
 assert.equal(await noticeReader().locator('[data-readable-ref=b2]').getByText('建议核对措辞',{exact:true}).count(),1);assert.equal(await noticeReader().getByText('已保留原文',{exact:true}).count(),0,'format and wording normalization are not mislabeled as original-block fallbacks');
 await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();await noticeDialog().getByLabel('今日不再提醒',{exact:true}).check();await noticePage.evaluate(()=>{const button=[...document.querySelectorAll('dialog button')].find(element=>element.textContent==='确认生成');button.click();button.click();});await noticePage.waitForFunction(()=>window.visualMock.generations===2);await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).waitFor();
 const suppressedDay=await noticePage.evaluate(key=>window.noticeStorage.values[key],noticeKey);assert.match(suppressedDay,/^2026-11-10$/);assert.equal(await noticeDialog().count(),0,'double confirmation dispatches only one request');await noticePage.evaluate(()=>{const button=[...document.querySelectorAll('.dsh-report-reading button')].find(element=>element.textContent==='重新生成顺畅稿');button.click();button.click();});await noticePage.waitForFunction(()=>window.visualMock.generations===3);assert.equal(await noticeDialog().count(),0,'the confirmed daily preference suppresses subsequent generation reminders');assert.equal(await noticePage.evaluate(()=>window.visualMock.cancels),0,'double-clicking with today suppression neither cancels nor duplicates the first request');
 const noticeOther=makeReportSource({sessionId:'other-notice',seq:20,text:'# 另一份阅读报告\n\n还没有验证客户端，须由用户核对。'});
 await noticePage.evaluate(source=>{Object.assign(window.visualMock,{source,seq:20,cache:false,readableCache:false,readableResult:{schemaVersion:3,blocks:source.blocks.map(block=>({ref:block.id,text:block.text}))}});window.readingRuntime.open(source.sessionId,source.seq);},noticeOther);await noticeReader().getByRole('button',{name:'顺畅阅读',exact:true}).click();await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).click();await noticePage.waitForFunction(()=>window.visualMock.generations===4);assert.equal(await noticeDialog().count(),0,'daily suppression is shared across reports, not stored per persona or report');
 await noticePage.clock.setFixedTime(new Date('2026-11-11T04:00:00Z'));await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),4,'the next local date restores the reminder');await noticeDialog().getByRole('button',{name:'取消',exact:true}).click();
 await noticePage.evaluate(()=>window.noticeStorage.failWrite=true);await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().getByLabel('今日不再提醒',{exact:true}).check();await noticeDialog().getByRole('button',{name:'确认生成',exact:true}).click();await noticePage.waitForFunction(()=>window.visualMock.generations===5);assert.equal(await noticePage.evaluate(key=>window.noticeStorage.values[key],noticeKey),suppressedDay,'failed storage does not block this confirmed generation or falsely persist the new day');await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();await noticeDialog().getByRole('button',{name:'取消',exact:true}).click();
 await noticePage.evaluate(()=>{window.noticeStorage.failRead=true;window.noticeStorage.failWrite=false;});await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().getByRole('button',{name:'确认生成',exact:true}).click();await noticePage.waitForFunction(()=>window.visualMock.generations===6,'storage-read failure still allows an explicit one-time confirmation');
 await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();await noticePage.evaluate(()=>window.readingRuntime.minimize());await noticeDialog().waitFor({state:'detached'});await noticePage.getByRole('button',{name:'恢复报告阅读页',exact:true}).click();assert.equal(await noticeDialog().count(),0);assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),6,'minimizing discards an unconfirmed generation instead of delaying it');
 await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();await noticePage.evaluate(()=>window.readingRuntime.close());await noticeDialog().waitFor({state:'detached'});assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),6,'closing an unconfirmed generation makes no model request');
 await noticePage.evaluate(()=>window.readingRuntime.open('other-notice',20));await noticeReader().getByRole('button',{name:'顺畅阅读',exact:true}).click();await noticeReader().getByRole('button',{name:'重新生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();
 const noticeReplacement=makeReportSource({sessionId:'replacement-notice',seq:30,text:'# 改看的报告\n\n尚未推送，先核对原文。'});
 await noticePage.evaluate(source=>{window.oldNoticeButton=[...document.querySelectorAll('dialog button')].find(element=>element.textContent==='确认生成');Object.assign(window.visualMock,{source,seq:30,cache:false,readableCache:false});window.readingRuntime.open(source.sessionId,source.seq);},noticeReplacement);await noticeDialog().waitFor({state:'detached'});await noticeReader().getByLabel('原始报告全文',{exact:true}).getByText('尚未推送，先核对原文。',{exact:true}).waitFor();await noticePage.evaluate(()=>window.oldNoticeButton.click());assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),6,'a detached confirmation cannot generate for another report');
 await noticeReader().getByRole('button',{name:'顺畅阅读',exact:true}).click();await noticeReader().getByRole('button',{name:'生成顺畅稿',exact:true}).click();await noticeDialog().waitFor();
 const noticeChanged=makeReportSource({sessionId:'replacement-notice',seq:30,text:'# 原文已变化\n\n新的原文条件需要重新核对。'});
 await noticePage.evaluate(source=>{window.visualMock.source=source;document.querySelector('.dsh-report-reading .rr-footer button:last-child').click();},noticeChanged);await noticeDialog().waitFor({state:'detached'});await noticeReader().getByLabel('原始报告全文',{exact:true}).getByText('新的原文条件需要重新核对。',{exact:true}).waitFor();assert.equal(await noticePage.evaluate(()=>window.visualMock.generations),6,'source-hash refresh cancels the pending confirmation');await noticePage.evaluate(()=>window.readingRuntime.close());
 const readingTexts=[
  '# 本轮交付报告',
  '本轮功能已经完成，阅读位置和草稿一并保留。',
  '## 实现补充',
  '实现补充甲：段落标识采用原始偏移，阅读器沿用宿主文本树。'.repeat(18),
  '实现补充乙：**文本树保持原顺序**，本地索引使用 `reader-cache` 保存段落位置。'.repeat(15),
  '实现补充丙：配色来自主题变量，正文间距采用固定比例，层级样式沿用标题。'.repeat(16),
  '这段相关依据描述结论对应的实现位置，正文、缓存与导览共享同一份原始快照。',
  '部署前必须人工确认权限，真实模型效果尚未验证；仅在完成核对后使用。',
  '只有保留原始输入和已有附件，这项操作才适用；否则请保持原样。',
  '请你确认是否继续发布，或者先保留本地版本。',
  '## 验证结果',
  '本地回归检查全部通过，原始工作流保持原状。',
  '## 其它资料',
  '附加背景丁：阅读组件使用单一主题，字体与间距来自同一套布局参数。'.repeat(16),
  '这段没有被模型归类，仍属于完整报告正文。',
  '```powershell\nnode --test test/report-reading.test.mjs\n```',
  '| 项目 | 说明 |\n| --- | --- |\n| 原文 | 完整保留 |',
  '- 原顺序中的列表项目。\n- 原顺序中的另一个项目。',
 ];
 const readingSource=makeReportSource({sessionId:'work',seq:10,text:readingTexts.join('\n\n')});
 const passage=(index,role,importance=3,relatedRefs=[])=>({blockId:'b'+index,role,importance,relatedRefs});
 const readingResult={schemaVersion:2,annotations:[],reading:[passage(2,'result',1,['b7']),passage(4,'detail'),passage(5,'detail'),passage(6,'detail'),passage(7,'detail'),passage(8,'detail'),passage(9,'detail'),passage(10,'decision',1),passage(12,'evidence',2),passage(14,'detail'),passage(16,'detail'),passage(17,'detail'),passage(18,'detail')]};
 const readingPlan=createReportReadingPlan(readingSource,readingResult),foldable=readingPlan.entries.filter(entry=>entry.foldable);
 assert.ok(foldable.length>=3,'the long report has genuine supplemental paragraphs to fold');
 for(const id of ['b7','b8','b9','b10','b15','b16','b17','b18'])assert.equal(readingPlan.entries.find(entry=>entry.blockId===id).foldable,false,'context, caveats, unknown and structures are kept: '+id);
 const readingPage=await prepare();await readingPage.evaluate(({source,result})=>{Object.assign(window.visualMock,{source,result,cache:true});window.readingRuntime.open('work',10);},{source:readingSource,result:readingResult});
 const readingDialog=readingPage.getByRole('dialog',{name:'报告阅读页',exact:true}),readingDocument=readingDialog.locator('.rr-document');
 await readingPage.getByRole('button',{name:'重新分析',exact:true}).waitFor();await readingDialog.getByRole('navigation',{name:'原文导览',exact:true}).waitFor();
 const readingOriginalDOM=await readingDocument.innerHTML(),readingCode=await readingDocument.locator('.host-code').innerHTML(),fullHeight=await readingDocument.evaluate(element=>element.scrollHeight);
 const nativeOrder=await readingDocument.locator('h1,h2,p,pre,table,ul').allTextContents();
 assert.equal(await readingPage.getByRole('button',{name:'完整原文',exact:true}).getAttribute('aria-pressed'),'true');assert.equal(await readingDocument.locator('[hidden]').count(),0);
 assert.equal(await readingPage.evaluate(()=>window.visualMock.generations),0,'cached reading plans never trigger analysis on open');
 await readingPage.getByRole('button',{name:'重点阅读',exact:true}).click();await readingPage.waitForFunction(count=>document.querySelectorAll('.rr-document p[data-rr-hidden=true]').length===count,foldable.length);
 const focusedHeight=await readingDocument.evaluate(element=>element.scrollHeight);assert.ok(fullHeight-focusedHeight>300,'focused reading measurably reduces the native document height');
 assert.equal(await readingDocument.locator('button.rr-fold-toggle').count(),foldable.length);assert.deepEqual(await readingDocument.locator('h1,h2,p,pre,table,ul').allTextContents(),nativeOrder,'folding preserves the original native node order');
 assert.equal(await readingDocument.locator('.host-code').innerHTML(),readingCode,'folding leaves code and its toolbar unchanged');
 for(const index of [7,8,9,10,15])assert.equal(await readingDocument.getByText(readingTexts[index-1],{exact:true}).isVisible(),true,'the source context remains visible: b'+index);
 const controls=await readingDocument.getByRole('button',{name:/^展开第 /}).first().getAttribute('aria-controls'),firstDisclosure=readingDocument.locator('button[aria-controls="'+controls+'"]');
 assert.equal(await firstDisclosure.getAttribute('title'),foldable[0].matchText.slice(0,96),'disclosure previews only its own original paragraph');
 await firstDisclosure.focus();await firstDisclosure.press('Enter');assert.equal(await firstDisclosure.getAttribute('aria-expanded'),'true');assert.equal(await firstDisclosure.evaluate(element=>element===document.activeElement),true,'keyboard expansion retains its own button focus');
 assert.equal(await readingPage.locator('#'+controls).isVisible(),true);await firstDisclosure.press('Enter');assert.equal(await firstDisclosure.getAttribute('aria-expanded'),'false');
 const beforeNativeMutationScroll=await readingDialog.locator('.rr-content').evaluate(element=>element.scrollTop);
 await readingDocument.locator('.host-code [data-syntax-token]').evaluate(element=>element.replaceWith(element.cloneNode(true)));await readingPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await firstDisclosure.evaluate(element=>element===document.activeElement),true,'asynchronous native code updates preserve the disclosure focus');assert.equal(await firstDisclosure.getAttribute('aria-expanded'),'false');assert.ok(Math.abs(await readingDialog.locator('.rr-content').evaluate(element=>element.scrollTop)-beforeNativeMutationScroll)<2);
 const riskGuide=readingDialog.getByRole('button',{name:/^查看风险与条件，共 /}),decisionGuide=readingDialog.getByRole('button',{name:/^查看需要你确认，共 /}),resultGuide=readingDialog.getByRole('button',{name:/^查看主要结果，共 /});
 await readingPage.clock.install();
 assert.equal(await readingDocument.locator('[data-rr-locate]').count(),0,'opening and folding never add a persistent side mark');await assertQuiet(readingPage);
 await riskGuide.click();assert.equal(await riskGuide.evaluate(element=>element===document.activeElement),true,'pointer navigation leaves focus on its guide control');assert.match(await readingDocument.locator('[data-rr-locate=risk]').innerText(),/部署前必须|只有保留/);assert.ok(await readingDialog.locator('.rr-content').evaluate(element=>element.scrollTop)>0);
 const firstRisk=await readingDocument.locator('[data-rr-locate]').innerText();await riskGuide.click();assert.equal(await readingDocument.locator('[data-rr-locate]').count(),1,'only the current source paragraph has a side cue');assert.notEqual(await readingDocument.locator('[data-rr-locate]').innerText(),firstRisk,'the guide advances in source order');
 await decisionGuide.focus();await decisionGuide.press('Enter');assert.equal(await readingPage.evaluate(()=>document.activeElement.textContent),readingTexts[9],'keyboard navigation moves focus to the original target paragraph');assert.equal(await readingDocument.getByText(readingTexts[9],{exact:true}).isVisible(),true);assert.equal(await readingDocument.locator('[data-rr-locate=context]').innerText(),readingTexts[9]);
 const keyboardTarget=await readingPage.evaluate(()=>{const node=document.activeElement;return{outline:getComputedStyle(node).outlineStyle,width:getComputedStyle(node).outlineWidth}});assert.notEqual(keyboardTarget.outline,'none');assert.notEqual(keyboardTarget.width,'0px','keyboard target has visible focus');
 await readingPage.clock.fastForward(2300);assert.equal(await readingDocument.locator('[data-rr-locate]').count(),0);assert.equal(await readingPage.evaluate(()=>document.activeElement.textContent),readingTexts[9],'a keyboard target retains focus when only its temporary cue expires');assert.equal(await readingPage.evaluate(()=>{const node=document.activeElement,style=getComputedStyle(node);return node.matches(':focus-visible')&&style.outlineStyle!=='none'&&style.outlineWidth!=='0px';}),true,'keyboard focus remains visible after the transient side line disappears');
 await readingPage.keyboard.press('Tab');assert.notEqual(await readingPage.evaluate(()=>document.activeElement.textContent),readingTexts[9]);assert.equal(await readingDocument.getByText(readingTexts[9],{exact:true}).getAttribute('tabindex'),null,'Tab restores the temporary paragraph tabindex after focus leaves');
 await resultGuide.click();await readingPage.clock.fastForward(1250);await readingDocument.locator('[data-rr-locate]').evaluate(element=>{window.previousLocationAnimation=element.getAnimations({subtree:true})[0];if(window.previousLocationAnimation)window.previousLocationAnimation.currentTime=1900;});await resultGuide.click();
 const renewedOpacity=await readingDocument.locator('[data-rr-locate]').evaluate(element=>{const previous=window.previousLocationAnimation;if(previous&&previous.playState!=='idle')previous.currentTime=2200;return Number(getComputedStyle(element,'::before').opacity);});assert.ok(renewedOpacity>.1,'revisiting the same paragraph visibly renews its cue after the prior animation has ended');
 await readingPage.clock.fastForward(1250);assert.equal(await readingDocument.locator('[data-rr-locate]').count(),1,'repeated navigation refreshes the cue lifetime');
 await readingPage.clock.fastForward(1200);assert.equal(await readingDocument.locator('[data-rr-locate]').count(),0);assert.equal(await resultGuide.evaluate(element=>element===document.activeElement),true,'cue expiry never moves keyboard or pointer focus');
 const beforeFullAnchor=await readingDocument.evaluate(element=>{const content=element.closest('.rr-content'),top=content.getBoundingClientRect().top,node=[...element.querySelectorAll('p')].find(p=>!p.closest('[hidden]')&&p.getBoundingClientRect().bottom>top+10);return{text:node.textContent,offset:node.getBoundingClientRect().top-top};});
 await readingPage.getByRole('button',{name:'完整原文',exact:true}).click();await readingPage.waitForFunction(()=>document.querySelectorAll('.rr-fold-toggle').length===0);
 assert.equal(await readingDocument.innerHTML(),readingOriginalDOM,'returning to the full report restores every owned attribute and removes controls');
 const afterFullOffset=await readingDocument.evaluate((element,text)=>{const content=element.closest('.rr-content'),node=[...element.querySelectorAll('p')].find(p=>p.textContent===text);return node.getBoundingClientRect().top-content.getBoundingClientRect().top;},beforeFullAnchor.text);assert.ok(Math.abs(beforeFullAnchor.offset-afterFullOffset)<45,'returning to the full report keeps the visible source paragraph in place');
 await readingPage.getByRole('button',{name:'重点阅读',exact:true}).click();await readingPage.waitForFunction(()=>document.querySelectorAll('.rr-fold-toggle').length>0);
 const nativeIdText=foldable[0].matchText;await readingDocument.evaluate((element,text)=>{const node=[...element.querySelectorAll('p')].find(p=>p.textContent.replace(/\s+/g,' ').trim()===text);node.id='host-native-reader-id';},nativeIdText);
 await readingPage.getByRole('button',{name:'完整原文',exact:true}).click();assert.equal(await readingDocument.locator('#host-native-reader-id').count(),1,'cleanup does not overwrite a newer native id');assert.equal(await readingDocument.locator('#host-native-reader-id').getAttribute('hidden'),null);await readingDocument.locator('#host-native-reader-id').evaluate(element=>element.removeAttribute('id'));
 await readingPage.getByRole('button',{name:'重点阅读',exact:true}).click();await readingPage.waitForFunction(()=>document.querySelectorAll('.rr-fold-toggle').length>0);
 const duplicateId=foldable[0].blockId,duplicateText=foldable[0].matchText;
 await readingDocument.evaluate((element,text)=>{const original=[...element.querySelectorAll('p')].find(node=>node.textContent.replace(/\s+/g,' ').trim()===text),clone=original.cloneNode(true);clone.removeAttribute('hidden');clone.removeAttribute('data-rr-hidden');clone.removeAttribute('id');clone.dataset.testDuplicate='';original.before(clone);},duplicateText);
 await readingPage.waitForFunction(({text})=>[...document.querySelectorAll('.rr-document p')].filter(node=>node.textContent.replace(/\s+/g,' ').trim()===text).every(node=>!node.hidden),{text:duplicateText});
 assert.equal(await readingDocument.locator('button[aria-controls$="-'+duplicateId+'"]').count(),0,'ambiguous native paragraphs are never folded');
 await readingDocument.locator('[data-test-duplicate]').evaluate(element=>element.remove());await readingPage.waitForFunction(count=>document.querySelectorAll('.rr-fold-toggle').length===count,foldable.length);
 await readingDialog.getByRole('button',{name:/^查看主要结果，共 /}).click();await readingDialog.locator('.rr-content').evaluate(element=>element.scrollTop=0);
 const captureReading=async(name,width=1200,dark=false)=>{await readingPage.setViewportSize({width,height:900});await readingPage.evaluate(value=>document.documentElement.dataset.theme=value?'dark':'light',dark);
  assert.equal(await readingDialog.evaluate(element=>element.scrollWidth<=element.clientWidth),true);assert.equal(await readingDialog.evaluate(element=>{const bounds=element.getBoundingClientRect();return bounds.left>=0&&bounds.right<=innerWidth+1;}),true);
  if(values.output){mkdirSync(values.output,{recursive:true});await readingDialog.screenshot({path:path.join(values.output,name+'.png')});}};
 await captureReading('report-reading-focused');await captureReading('report-reading-focused-mobile',390);await captureReading('report-reading-focused-mobile-dark',390,true);await captureReading('report-reading-focused-narrow',280);
 await readingPage.getByRole('button',{name:'复制完整原文',exact:true}).click();assert.equal(await readingPage.evaluate(()=>window.copiedText),readingSource.text,'copy ignores the current fold state');
 const focusedRenders=await readingPage.evaluate(()=>window.markdownRenders);await resultGuide.click();assert.equal(await readingDocument.locator('[data-rr-locate]').count(),1);await readingPage.getByRole('button',{name:'最小化报告阅读页',exact:true}).click();assert.equal(await readingDocument.locator('[data-rr-locate]').count(),0,'minimizing removes the current cue immediately');await readingPage.getByRole('button',{name:'恢复报告阅读页',exact:true}).click();
 assert.equal(await readingPage.getByRole('button',{name:'重点阅读',exact:true}).getAttribute('aria-pressed'),'true');assert.equal(await readingDocument.locator('button.rr-fold-toggle').count(),foldable.length);assert.equal(await readingPage.evaluate(()=>window.markdownRenders),focusedRenders,'minimizing keeps the same full Markdown tree');
 assert.equal(await readingDocument.locator('[data-rr-locate]').count(),0,'restoration never replays an expired cue');assert.equal(await readingPage.evaluate(()=>window.visualMock.reads.length),1,'navigation, cue timers, folding and restoration make no extra Host requests');assert.equal(await readingPage.evaluate(()=>window.visualMock.generations),0,'navigation, folding and restoration are local');
 await riskGuide.focus();await riskGuide.press('Enter');await readingPage.evaluate(()=>window.oldCueNode=document.querySelector('.rr-document [data-rr-locate]'));await readingPage.evaluate(()=>window.readingRuntime.close());
 // Runtime close schedules a React commit; inspect cleanup after that commit.
 await readingPage.waitForFunction(()=>document.querySelectorAll('.rr-fold-toggle').length===0);
 assert.equal(await readingPage.locator('[data-rr-locate]').count(),0);assert.equal(await readingPage.evaluate(()=>window.oldCueNode?.getAttribute('data-rr-locate')),null,'closing clears owned cue attributes even on the detached source node');assert.equal(await readingPage.evaluate(()=>window.oldCueNode?.getAttribute('tabindex')),null,'closing also restores the focused paragraph tabindex');
 const readingDelayed=await prepare({deferMarkdown:true});await readingDelayed.evaluate(({source,result})=>{Object.assign(window.visualMock,{source,result,cache:true});window.readingRuntime.open('work',10);},{source:readingSource,result:readingResult});await readingDelayed.getByRole('button',{name:'重点阅读',exact:true}).click();assert.equal(await readingDelayed.locator('.rr-fold-toggle').count(),0);
 await readingDelayed.evaluate(()=>window.releaseMarkdown());await readingDelayed.waitForFunction(count=>document.querySelectorAll('.rr-fold-toggle').length===count,foldable.length);await readingDelayed.getByRole('button',{name:'完整原文',exact:true}).click();assert.equal(await readingDelayed.locator('.rr-document [hidden]').count(),0);await readingDelayed.evaluate(()=>window.readingRuntime.close());
 const delayed=await prepare({deferMarkdown:true});await delayed.evaluate(()=>{window.visualMock.cache=true;window.readingRuntime.open('work',10);});await delayed.getByRole('button',{name:'重新分析',exact:true}).waitFor();await assertQuiet(delayed);await delayed.evaluate(()=>window.releaseMarkdown());await delayed.locator('.rr-document h1').waitFor();await assertQuiet(delayed);await delayed.evaluate(()=>window.readingRuntime.close());assert.equal(await ownHighlights(delayed),0);
 const unsupported=await prepare({noHighlights:true});await unsupported.evaluate(({source,result})=>{Object.assign(window.visualMock,{source,result,cache:true});window.readingRuntime.open('work',10);},{source:readingSource,result:readingResult});await unsupported.getByRole('navigation',{name:'原文导览',exact:true}).waitFor();await assertQuiet(unsupported);assert.equal(await unsupported.getByText('当前客户端暂不支持细粒度着色，原文仍完整显示。',{exact:true}).count(),0,'quiet reading does not need the Custom Highlight API');await unsupported.getByRole('button',{name:/^查看风险与条件，共 /}).click();assert.equal(await unsupported.locator('.rr-document [data-rr-locate=risk]').count(),1,'source navigation remains available without highlights');
 await unsupported.emulateMedia({reducedMotion:'reduce'});await unsupported.getByRole('button',{name:/^查看风险与条件，共 /}).click();assert.deepEqual(await unsupported.locator('.rr-document [data-rr-locate]').evaluate(element=>({animation:getComputedStyle(element,'::before').animationName,background:getComputedStyle(element).backgroundColor})),{animation:'none',background:'rgba(0, 0, 0, 0)'},'reduced motion shows a static side cue without painting the sentence');
 const sourceRacePage=await prepare(),sourceBefore=makeReportSource({sessionId:'work',seq:10,text:'# 前一份报告\n\n前一份报告的风险尚未验证，请先保持原样。'}),sourceAfter=makeReportSource({sessionId:'work',seq:10,text:'# 当前报告\n\n当前报告的风险必须重新核对，不应继承旧定位。'}),sourceRaceResult={schemaVersion:2,annotations:[],reading:[{blockId:'b2',role:'risk',importance:1,relatedRefs:[]}]};
 await sourceRacePage.evaluate(({source,result,nextText})=>{Object.assign(window.visualMock,{source,result,cache:true});window.nextSourceParagraph=nextText;window.staleSourceCues=[];window.staleSourceFocus=[];new MutationObserver(records=>{for(const record of records)if(record.oldValue===null&&record.target.textContent===window.nextSourceParagraph)window.staleSourceCues.push(record.attributeName);}).observe(document.body,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['data-rr-locate']});document.addEventListener('focusin',event=>{if(event.target.textContent===window.nextSourceParagraph)window.staleSourceFocus.push(event.target.textContent);});window.readingRuntime.open('work',10);},{source:sourceBefore,result:sourceRaceResult,nextText:'当前报告的风险必须重新核对，不应继承旧定位。'});
 await sourceRacePage.getByRole('navigation',{name:'原文导览',exact:true}).waitFor();const raceRisk=sourceRacePage.getByRole('button',{name:/^查看风险与条件，共 /});await raceRisk.focus();await raceRisk.press('Enter');assert.match(await sourceRacePage.evaluate(()=>document.activeElement.textContent),/前一份报告的风险/);await sourceRacePage.evaluate(source=>{window.previousSourceCue=document.querySelector('.rr-document [data-rr-locate]');window.visualMock.source=source;},sourceAfter);await sourceRacePage.getByRole('button',{name:'重新读取',exact:true}).click();await sourceRacePage.locator('.rr-document').getByText('当前报告的风险必须重新核对，不应继承旧定位。',{exact:true}).waitFor();
 assert.equal(await sourceRacePage.locator('.rr-document [data-rr-locate]').count(),0,'a changed source never inherits the old b2 jump');assert.equal(await sourceRacePage.evaluate(()=>window.previousSourceCue.getAttribute('data-rr-locate')),null);assert.deepEqual(await sourceRacePage.evaluate(()=>window.staleSourceCues),[],'no transient stale cue is attached to the same block id in a new source');assert.deepEqual(await sourceRacePage.evaluate(()=>window.staleSourceFocus),[],'no transient stale keyboard jump steals focus after a source refresh');assert.equal(await sourceRacePage.evaluate(()=>window.visualMock.generations),0);
 const fallback=await prepare({fallbackReason:'source-quantity-change'}),fallbackInfo=fallback.locator('[data-persona-shell="fallback-reason"]');
 await fallbackInfo.locator('summary').waitFor();assert.equal(await fallbackInfo.evaluate(element=>element.open),false,'fallback details stay collapsed');
 assert.equal(await fallbackInfo.locator('span').isVisible(),false);await fallbackInfo.locator('summary').click();
 await fallbackInfo.getByText('这次转述的数字或数量与原文未能对应，已保留原文。',{exact:true}).waitFor();
 const headerReader=fallback.locator('[data-persona-shell="controls"]').getByRole('button',{name:'阅读报告',exact:true});
 assert.equal(await fallback.getByRole('button',{name:'阅读报告',exact:true}).count(),1);
 assert.ok(await headerReader.evaluate(el=>!!(el.compareDocumentPosition(document.querySelector('[data-official-report]'))&Node.DOCUMENT_POSITION_FOLLOWING)));
 await headerReader.click();await fallback.getByLabel('原始报告全文',{exact:true}).waitFor();
 await fallback.getByRole('button',{name:'关闭报告阅读页',exact:true}).click();
 assert.equal(await fallback.evaluate(()=>window.visualMock.generations),0,'opening a fallback explanation makes no model request');
 assert.equal(await fallback.locator('[data-official-report]').innerText(),'源工作流的完整最终报告。');
 await fallback.setViewportSize({width:390,height:700});assert.equal(await fallback.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'fallback details fit a narrow report');
 assert.equal(await fallback.locator('[data-persona-shell="controls"]').evaluate(element=>[...element.children].every(child=>child.getBoundingClientRect().height<30)),true,'expanded explanations do not squeeze the toolbar into vertical text');
 if(values.output)await fallback.screenshot({path:path.join(values.output,'report-fallback-reason.png'),fullPage:true,animations:'disabled'});
 const privateFallback=await prepare({fallbackReason:'PRIVATE_PROVIDER_SECRET'});await privateFallback.getByText('为什么显示原文',{exact:true}).click();
 assert.doesNotMatch(await privateFallback.locator('body').innerText(),/PRIVATE_PROVIDER_SECRET/);
 const plain=await prepare({noMarkdown:true});await plain.evaluate(()=>window.readingRuntime.open('work',10));await plain.getByRole('button',{name:'分析阅读重点',exact:true}).waitFor();assert.equal(await plain.locator('.rr-document').textContent(),reportSource.text);
 await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>{window.visualMock.unavailable=false;window.readingRuntime.open('work',10);});await page.getByRole('dialog',{name:'报告阅读页',exact:true}).waitFor();assert.equal(await page.getByRole('dialog',{name:'报告阅读页',exact:true}).evaluate(el=>getComputedStyle(el).animationName),'none');
 const checks=['lazy complete original Markdown','manual reading analysis and versioned cache','no sentence highlights, backgrounds or legacy annotation controls','untouched native code/link controls','exact original copy','390/280 px dark/expanded geometry','minimize preserves renderer/position and clears cue','failed analysis preserves original and cached result','cancel/close and late replies','formal report stays mounted','old summary cache omitted','async Markdown observer','local source navigation and focused reading','source-hash refresh cannot inherit an old block-id jump or steal focus','related context, conditions, risks, decisions and unknown blocks remain visible','keyboard paragraph disclosure and guide focus','temporary source cue expiry and renewed lifetime with a controlled clock','full original restores every owned attribute and control','ambiguous native paragraphs never fold','focused content measurably shrinks without source reordering','async native Markdown supports safe folding','old caches stay complete without extra model calls','no Highlight API dependency and plain fallback','static reduced-motion side cue','lazy model settings','smooth prose is manual and independently cached','all smooth blocks keep source order and include risk text','smooth wording has adjacent exact-source disclosure','original and smooth clipboard commands are distinct','smooth regeneration failure and late cancellation preserve content','smooth source hash and cross-report cancellation stay isolated','a transient emphasis busy snapshot cannot permanently disable smooth generation'];
 checks.push('independent smooth thinking defaults on and saves without a model call','generation reminder is explicit and cancellation makes no request','reminder focus trap and Escape return work at narrow light/dark sizes','daily suppression needs confirmation, spans reports and expires on the next local day','storage failure preserves one-time confirmation without false suppression','normal and suppressed double-clicks dispatch only once','close, minimize, report switch and source changes discard unconfirmed tasks','wording and format notices are distinguished from original-block fallbacks','in-flight close tooltip matches reading cancellation','fallback explanations are local, collapsed, narrow-safe and redact provider details');
 for(const [width,height] of [[1200,900],[390,700]]){
  await checkReadableReviewLinks(width,height);await checkReadableRefresh(width,height);await checkReadableStopDuringSave(width,height);
 }
 checks.push('refresh retries a transient readable GET without generation','same-source refresh updates copy, model and marked paragraphs','failed refresh retains the marked draft; late reads cannot cross reports','stop during save displays the actual success or write failure on desktop and mobile');
 checks.push('45-block warning anchors cycle and focus on desktop and mobile','deduplicated source-bound review marks distinguish retained originals and wording','unbound warnings and reused refs never create false jumps','exact copy, modes and source disclosure stay local while inspecting warnings','all-original regeneration visibly retains the previous readable draft');
 checks.push('full and focused explanations, evidence, keyboard jumps, cache, confirmation, retry, stop, copying and source changes on desktop and touch');
 await checkQuietComparison(1200);await checkQuietComparison(390,true);
 checks.push('quiet margin controls reveal only on hover, keyboard focus or open comparison','touch comparison remains discoverable without repeated text rows','source Markdown renders emphasis, code, links and lists lazily in place','comparison controls fit narrow surfaces and never generate');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(JSON.stringify({result:'passed',checks,reading:{fullHeight,focusedHeight,foldedParagraphs:foldable.length,localModelCalls:await readingPage.evaluate(()=>window.visualMock.generations)},notice:{confirmedGenerations:await noticePage.evaluate(()=>window.visualMock.generations),dailyStorage:'controlled localStorage',calendar:'fixed browser Date'},generations,pageErrors:errors,screenshots:values.output}));
}finally{await browser.close();}
