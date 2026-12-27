import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import { createReportSearch, matchedReports } from '../lib/report-search.js';
import { makeReportSource } from '../lib/report-visualization.js';

function client() {
  let entry;
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window:{__ModuleLoader__:{load(m){entry=m;}}}, AbortController, setTimeout, clearTimeout,
  });
  return entry.factory(id => {
    if (id==='react') return { createElement(){},useEffect(){} };
    throw Error('optional service missing');
  }).__testing;
}

const api=client();
const row = (id,field='response')=>({sessionId:id,title:'标题',field,snippet:'日历🎨配色',highlights:[{start:4,end:6}]});
const done = {type:'done',available:true,complete:true,hasMore:false};
const frames = (...batches)=>({async *searchStream(){yield* batches;}});
const run = async (service,prior=[],controller=new AbortController())=>{
  const updates=[], delays=[];
  await api.searchWorkSessions(service,'配色',prior,controller.signal,v=>updates.push(structuredClone(v)),ms=>delays.push(ms));
  return {result:updates.at(-1),updates,delays};
};

test('room find uses the official in-memory matcher, requires all terms in one bubble and navigates newest first',()=>{
  const lib=api.createRoomTextSearch();
  const rows=[
    {position:1,name:'大肥鱼',text:'保留周末的配色。'},
    {position:2,name:'用户',user:true,text:'银河薄荷 ＤＳＨ'},
    {position:3,name:'Claude 小姐',text:'第三页配色 Café'},
  ];
  const keys=r=>({fuzzy:r.user?['我','用户']:[r.name],substring:[r.text]});
  let index=new lib.TextSearchIndex(rows,keys);
  const find=term=>Array.from(api.findRoomMessages(index,term),r=>r.position);
  assert.deepEqual(find('大鱼 配色'),[1]);
  assert.deepEqual(find('我 银河 dsh'),[2]);
  assert.deepEqual(find('用户 dsh'),[2]);
  assert.deepEqual(find('claude cafe'),[3]);
  assert.deepEqual(find('周末 银河'),[]);
  assert.deepEqual(find('配色'),[3,1]);
  assert.deepEqual(find('   '),[]);
  assert.deepEqual(find('\u0301 \u0300'),[]);
  assert.deepEqual(find('\u0301 配色'),[3,1]);
  index=index.update(rows.slice(0,1),keys);
  assert.deepEqual(find('银河'),[]);
  lib.cleanup();
});

test('work search validates UTF-16 highlights, drops raw tool/thinking content and ignores invalid identities',()=>{
  const hit=api.workSearchItem({...row('ok'),highlights:[null,{start:-1,end:1},{start:2,end:4},{start:3,end:5},{start:4,end:6},{start:6,end:30}]});
  assert.deepEqual(structuredClone(hit.spans),[{start:2,end:4},{start:4,end:6}]);
  for(const field of ['thinking','tool-call','tool-result']){
    const value=api.workSearchItem({...row('ok',field),snippet:'PRIVATE_INPUT',cwd:'PRIVATE_DIR',unknown:'PRIVATE_DATA'});
    assert.doesNotMatch(JSON.stringify(value),/PRIVATE/);
    assert.equal(value.excerpt,'');
    assert.equal(value.spans.length,0);
  }
  for(const id of ['','null','undefined','\0','  s', 'a'.repeat(201),{}]) assert.equal(api.workSearchItem(row(id)),undefined);
  assert.equal(api.workSearchItem(row('x','unrecognized')),undefined);
});

test('sidebar snippets, titles and highlight endpoints never split an emoji',()=>{
  const item=api.workSearchItem({...row('other'),title:'题'.repeat(119)+'🎨',snippet:'文'.repeat(511)+'🎨'});
  assert.equal(item.title,'题'.repeat(119));
  assert.equal(item.excerpt,'文'.repeat(511));
  const hit=api.workSearchItem({...row('x'),highlights:[{start:2,end:3},{start:3,end:5},{start:2,end:4}]});
  assert.deepEqual(structuredClone(hit.spans),[{start:2,end:4}]);
});

test('the client and root license ship the same DSH and fuzzysort notices',()=>{
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const notices=read('client/vendor-room-search.js').match(/\/\*([\s\S]*?)\*\//u)[1].trim();
  assert.ok(notices.includes('@deepseek-ai/dsh-util-text-search@')&&notices.includes('fuzzysort@'));
  assert.ok(read('LICENSE').includes(notices));
  assert.ok(read('client.js').includes(notices));
});

test('streamed DSH session search honors sidebar order, de-duplicates before extending and never requests archives',async()=>{
  const calls=[];
  const service={async *searchStream(request,signal){
    calls.push(structuredClone(request));
    assert.equal(signal.aborted,false);
    yield {type:'matches',items:[row('one','prompt'),row('one'),row('two')]};
    if(request.expanded)yield {type:'matches',items:[row('three')]};
    yield {...done,hasMore:!request.expanded};
  }};
  const {result}=await run(service);
  assert.equal(result.more,true);
  assert.equal(result.rows[0].field,'prompt');
  const next=await run(service,result.rows);
  assert.deepEqual(next.result.rows.map(r=>r.id),['one','two','three']);
  assert.equal(next.result.more,false);
  assert.deepEqual(calls,[{query:'配色',archived:'exclude'},
    {query:'配色',archived:'exclude',expanded:true,continuation:true,seen:['one','two']}]);
});

test('unfinished indexes retry with continuation, replace partial results and never claim a definitive miss',async()=>{
  const calls=[];
  const service={async *searchStream(request){
    calls.push(request);
    if(calls.length===1) {yield {type:'matches',items:[row('partial')]};yield {...done,complete:false};return;}
    yield {type:'matches',items:[row('final')]};yield done;
  }};
  const {result,delays}=await run(service);
  assert.equal(calls[1].continuation,true);assert.deepEqual(delays,[250]);
  assert.deepEqual(result.rows.map(r=>r.id),['final']);
  const stale=await run(frames({...done,complete:false,progress:{state:'indexing'}}));
  assert.deepEqual(stale.delays,[250,500,1000,2000]);assert.match(stale.result.message,/不完整/);
  for(const state of ['settled','failed']){
    const stopped=await run(frames({...done,complete:false,progress:{state}}));
    assert.equal(stopped.delays.length,0);assert.match(stopped.result.message,/不完整/);
  }
  assert.match((await run(frames({...done,available:false}))).result.message,/不可用/);
  await assert.rejects(run(frames({type:'matches',items:[]})),/incomplete/);
});

test('work session search is bounded and rejects a late match after cancellation',async()=>{
  const full=await run(frames({type:'matches',items:Array.from({length:80},(_,i)=>row('s'+i))},{...done,hasMore:true}));
  assert.equal(full.result.rows.length,60);assert.equal(full.result.more,false);
  const ctrl=new AbortController();
  const {updates}=await run({async *searchStream(){ctrl.abort();yield {type:'matches',items:[row('late')]};}},[],ctrl);
  assert.equal(updates.length,0);
});

const final=(seq,text)=>makeReportSource({sessionId:'a',seq,text});
const reports=new Map([[18,final(18,'标题\n\n日历页的周末是湖蓝色。')],[27,final(27,'日历页的标记是樱花粉。')],
  [36,final(36,'保留配色。\n\n保留配色。')]]);
const views={read:(_id,seq)=>({source:reports.get(seq)})};
const match=(seq,snippet,field='response')=>({seq,snippet,field,private:'NEVER_FORWARD'});
const result=(...items)=>({sessionId:'a',complete:true,hasMore:false,items});

test('report excerpts preserve a complete emoji at the truncation boundary',()=>{
  for (const suffix of ['🎨尾','🎨尾部']) {
    const text='图'.repeat(158)+suffix;
    const {items}=matchedReports({read:()=>({source:final(9,text)})},'a',result(match(9,text)),64);
    assert.equal(items[0].excerpt, suffix==='🎨尾'?text:'图'.repeat(158)+'🎨…');
  }
});

test('report matching requires a current retained final with the right session, response sequence and matching excerpt',()=>{
  const output=matchedReports(views,'a',result(
    match(18,'…周末是湖蓝色…'),match(27,'日历页的标记是樱花粉。'),match(27,'樱花粉'),match(36,'保留配色。'),
    match(10,'PRIVATE_PROMPT','prompt'),match(18,'PRIVATE_TOOL','tool-result'),match(40,'missing')
  ),64);
  assert.deepEqual(output.items.map(v=>[v.seq,v.blockId]),[[36,undefined],[27,'b1'],[18,'b2']]);
  assert.equal(output.items[2].hash,reports.get(18).hash);
  assert.doesNotMatch(JSON.stringify(output),/PRIVATE|NEVER/);
  assert.equal(output.incomplete,false);
  assert.throws(()=>matchedReports(views,'wrong',result(),64),/invalid-session-search/);
  for(const invalid of [match(18,'已被替换'),match(18,'…'),match('18','湖蓝色'),match(27,'湖蓝色'),match(18,'湖蓝色','thinking')])
    assert.equal(matchedReports(views,'a',result(invalid),64).items.length,0);
  const partial=matchedReports(views,'a',{...result(match(18,'标题 日历页')),hasMore:true},64);
  assert.equal(partial.items[0].blockId,undefined);
  assert.equal(partial.incomplete,true);
});

function endpoint({lookup,enabled=true,archived=()=>false}={}) {
  const calls=[],responses=[];
  const route=createReportSearch({ views, archived, closing:()=>false,
    // Mirror Cordis, whose service access can yield a different bound proxy.
    service:()=>({capabilities:()=>({enabled,maxLimit:40}),async searchSession(request,{signal}){
      calls.push({request,signal});
      return lookup?lookup(request,signal):result(match(18,'湖蓝色'));
    }}),
    waitWithSignal:(value,signal)=>Promise.race([value,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))]),
    sendJson:(_,status,value)=>responses.push({status,value}),
  });
  const send=(body={sessionId:'a',query:' 湖蓝色 '},res=new EventEmitter(),signal,method='POST')=>route.handle({
    method, async *[Symbol.asyncIterator](){ yield typeof body==='string'?body:JSON.stringify(body); },
  },res,signal);
  return {calls,responses,route,send};
}

test('report lookup is an explicit, bounded, response-only query with no event or raw index passthrough',async()=>{
  const f=endpoint();
  await f.send();
  assert.deepEqual(f.calls[0].request,{sessionId:'a',query:'湖蓝色',fields:['response'],limit:40});
  assert.deepEqual(f.responses,[{status:200,value:{items:[{seq:18,hash:reports.get(18).hash,blockId:'b2',excerpt:'湖蓝色'}],incomplete:false}}]);
  assert.equal(f.calls.length,1);
});
test('unsupported or malformed requests, missing indexes, archived sessions and native errors fail closed',async()=>{
  const f=endpoint();
  for(const invalid of ['{',null,[],{}, {query:'word',sessionId:'undefined'}, {query:'\0',sessionId:'x'},
    {query:'a'.repeat(501),sessionId:'x'}, {query:' ',sessionId:'x'}, {query:'a',sessionId:'x',fields:['thinking']}]){
    await f.send(invalid);assert.equal(f.responses.at(-1).status,400);
  }
  await f.send('x'.repeat(4097));assert.equal(f.responses.at(-1).status,413);
  await f.send(undefined,undefined,undefined,'GET');assert.equal(f.responses.at(-1).status,405);
  assert.equal(f.calls.length,0);
  for(const config of [{enabled:false},{archived:()=>true},{lookup:()=>{throw Error('PRIVATE');}},
    {lookup:()=>({...result(),sessionId:'other'})}]){
    const probe=endpoint(config);
    await probe.send();
    assert.deepEqual(probe.responses,[{status:503,value:{error:'report-search-unavailable'}}]);
    if(!config.lookup)assert.equal(probe.calls.length,0);
  }
});
test('a disconnect, revoked peer or disposal interrupts report searches and never writes into a closed response',async()=>{
  for(const cause of ['close','peer','dispose']){
    const f=endpoint({lookup:()=>new Promise(()=>{})}), peer=new AbortController(),res=new EventEmitter();
    const pending=f.send(undefined,res,peer.signal);
    await new Promise(setImmediate);
    assert.equal(f.calls.length,1);
    if(cause==='close'){res.destroyed=true;res.emit('close');}
    if(cause==='peer')peer.abort();
    if(cause==='dispose')f.route.stop();
    await pending;
    assert.equal(f.calls[0].signal.aborted,true);
    assert.equal(res.listenerCount('close'),0);
    assert.equal(f.responses.length,cause==='dispose'?1:0);
  }
});
test('an archived session loses its lookup result even when the provider finishes successfully',async()=>{
  const latch=Promise.withResolvers();let hidden=false;
  const f=endpoint({archived:()=>hidden,lookup:()=>latch.promise});
  const running=f.send();
  await new Promise(setImmediate);
  hidden=true;
  latch.resolve(result(match(18,'湖蓝色')));
  await running;
  assert.equal(f.responses[0].status,503);
  assert.doesNotMatch(JSON.stringify(f.responses),/湖蓝色/);
});
