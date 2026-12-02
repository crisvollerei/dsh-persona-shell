import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, domain, whale, dragon, reply, jsonReply, newRoom, roomSend, roomState, settledRoom, flush} from './helpers/persona-chat-host.mjs';

const runtime = {chatIntervalMs:0,chatMemoryIdleMs:0};
const memoryPrompt = options => options.system.includes('整理聊天室的用户原话');
async function settings(f, room, patch) {
  const state = await roomState(f, room);
  return f.request('chat-rooms',{action:'update',roomId:room.roomId,configRevision:state.room.configRevision,epoch:state.epoch,...patch});
}
async function eventually(check) {
  const end = Date.now()+2500;
  do { const result = await check(); if (result) return result; await flush(); } while (Date.now()<end);
  assert.fail('room collection did not reach the expected state');
}
function proposal(source) {
  return {eventId:source.id,quote:source.text,content:source.text,kind:'user-preference',scope:source.scope};
}
const coldTea = '我平时喝冰茶。', newHabit = '今后我喝常温茶。';
const reviseTea = (source,target) => ({...proposal(source), operation:'revise',content:newHabit,target:{id:target.id, version:target.version}});
async function discover(f,room) {
  const state=await roomState(f,room);
  return f.request('chat/memory',{action:'discover',room:room.roomId,generation:state.room.generation,scopeKey:state.scopeKey,referenceRevision:state.room.referenceRevision??0});
}

for (const ending of ['confirm','settings-source','read-paused','dismiss','edited','excluded','wrong-target','wrong-quote']) test('room daily revision keeps its evidence and requires a current target: '+ending,async t=>{
  let request;
  const f=fixture(t,{runtime,script(options){
    if (!memoryPrompt(options)) return reply();
    request=JSON.parse(options.messages[0].content[0].text);
    const candidate=reviseTea(request.sources[0],request.targets[0]);
    if (ending==='wrong-target') candidate.target.version++;
    if (ending==='wrong-quote') candidate.quote='以前喝热的';
    return jsonReply({entries:[candidate]});
  }});
  await f.ready();await f.request('settings',{memory:true});
  const oldRoom=await newRoom(f,[whale],'旧私聊','old-tea');
  await roomSend(f,oldRoom,whale,coldTea,'old');const old=await settledRoom(f,oldRoom);
  const entry=ending==='settings-source' ? (await f.request('memory',{action:'add',entry:{kind:'user-preference',scope:'persona',personaId:whale,content:coldTea}})).value.result
    : (await f.request('chat/memory',{room:oldRoom.roomId,scopeKey:old.scopeKey,generation:old.room.generation,messageId:'old',part:0,kind:'user-preference',scope:'persona',personaId:whale})).value.entry;
  const room=await newRoom(f,[whale],'新私聊','new-tea');
  await roomSend(f,room,whale,'以后都改常温吧，冰的喝着不舒服。','change');const state=await settledRoom(f,room);
  const result=await discover(f,room);
  assert.deepEqual(request.targets,[{id:entry.id,version:entry.version,scope:'persona',kind:'user-preference',content:coldTea}]);
  const pending=(await f.request('memory')).value;
  assert.equal(pending.entries.length,1);assert.equal(pending.entries[0].status,'active');
  if (ending.startsWith('wrong-')) {assert.equal(result.status,400);assert.equal(pending.operations.length,0);return;}
  assert.equal(result.status,200);assert.equal(result.value.count,1);
  const [op]=pending.operations;
  assert.equal(op.kind,'revise');assert.equal(op.status,'pending');assert.equal(op.targetId,entry.id);
  assert.deepEqual(op.evidence.map(r=>[r.eventId,r.quote,r.sessionId,r.complete]),[['change#0','以后都改常温吧，冰的喝着不舒服。',room.roomId,true]]);
  assert.equal((await discover(f,room)).value.count,0);
  await f.dispose();const reopened=fixture(t,{storage:f.storage,runtime});await reopened.ready();
  if(ending==='edited') await reopened.request('memory',{action:'pin',id:entry.id,version:entry.version,pinned:true});
  if(ending==='excluded') {
    await reopened.request('chat-context',{action:'open',roomId:room.roomId,viewer:'review',sequence:1,sessionId:'work'});
    const view=(await reopened.request('chat-references?room='+encodeURIComponent(room.roomId))).value;
    const exclude=await reopened.request('chat-references',{roomId:room.roomId,excluded:true,epoch:view.epoch,
      referenceRevision:view.referenceRevision,ref:{roomId:room.roomId,generation:state.room.generation,kind:'user',messageId:'change'}});
    assert.equal(exclude.status,200,JSON.stringify(exclude.value));
  }
  const apply=()=>reopened.request('memory',{action:ending==='dismiss'?'dismiss':'confirm',id:op.id,version:op.version});
  if(ending==='read-paused') {
    assert.equal((await settings(reopened,room,{memoryRead:false})).status,200);
    assert.equal((await apply()).status,409);
    assert.equal((await reopened.request('memory')).value.operations[0].status,'pending');
    assert.equal((await settings(reopened,room,{memoryRead:true})).status,200);
  }
  const response=await apply();
  if(['edited','excluded'].includes(ending)){assert.equal(response.value.error,'memory-conflict');return;}
  assert.equal(response.status,200,JSON.stringify(response.value));
  if(ending==='dismiss') {assert.equal(response.value.entries.length,1);assert.equal(response.value.operations[0].status,'rejected');return;}
  const replacement=response.value.entries.find(e=>e.status==='active');
  assert.equal(replacement.content,newHabit);assert.equal(replacement.replaces,entry.id);assert.equal(replacement.origin,'chat');
  assert.ok(replacement.evidence.some(r=>r.quote===op.evidence[0].quote));
  assert.equal(response.value.entries.find(e=>e.id===entry.id).supersededBy,replacement.id);
  assert.equal((await apply()).value.result.resultId,replacement.id);
  const reloaded=(await reopened.request('memory')).value.entries.find(e=>e.id===replacement.id);
  assert.equal(reloaded.status,'active');assert.ok(reloaded.evidence.every(e=>e.source==='message'&&e.complete));
});

test('group discovery sees only room targets for broadcast; addressed, shared and other-room habits cannot be revised',async t=>{
  let batch;
  const f=fixture(t,{runtime,script(options){
    if(!memoryPrompt(options))return reply();
    batch=JSON.parse(options.messages[0].content[0].text);
    return jsonReply({entries:[]});
  }});
  await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale,dragon]); const other=await newRoom(f,[whale],'别处','elsewhere');
  for(const scope of [{scope:'shared'},{scope:'persona',personaId:whale},{scope:'session',sessionId:other.roomId},{scope:'session',sessionId:room.roomId}])
    assert.equal((await f.request('memory',{action:'add',entry:{kind:'user-preference',content:coldTea,...scope}})).status,200);
  await settings(f,room,{targetPersonaIds:[whale]});await roomSend(f,room,whale,'我平常要热茶','one');await settledRoom(f,room);
  assert.equal((await discover(f,room)).status,200);assert.deepEqual(batch.targets,[]);
  await settings(f,room,{targetPersonaIds:[]});await roomSend(f,room,whale,'以后改常温吧','all');await settledRoom(f,room);
  assert.equal((await discover(f,room)).status,200);assert.deepEqual(batch.targets.map(r=>[r.scope,r.content]),[['room',coldTea]]);
  await settings(f,room,{memoryRead:false});assert.equal((await discover(f,room)).status,200);assert.deepEqual(batch.targets,[]);
});

for (const change of ['clear','delete','expand','detach','exclude','legacy-clear']) test('a retired chat correction leaves both pending lists and stays retired after reopening: '+change, async t => {
  const f=fixture(t,{runtime,config:{memory:true},script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources,targets}=JSON.parse(options.messages[0].content[0].text);
    return jsonReply({entries:[reviseTea(sources[0],targets[0])]});
  }});
  await f.ready();
  const observer=await newRoom(f,[whale],'另一个私聊','observer');
  const source=await newRoom(f,[whale],'改口的房间','source');
  const old=(await f.request('memory',{action:'add',entry:{kind:'user-preference',scope:'persona',personaId:whale,content:coldTea}})).value.result;
  await roomSend(f,source,whale,'以后都改喝常温茶','change');
  const state=await settledRoom(f,source);
  assert.equal((await discover(f,source)).value.count,1);
  const op=(await f.request('memory')).value.operations[0];
  const view=async host=>{
    const {room}=await roomState(host,observer);
    return (await host.request('chat/memory',{action:'space',room:room.id,generation:room.generation,configRevision:room.configRevision,personaId:whale})).value;
  };
  assert.equal((await view(f)).pending[0].id,op.id);
  let response;
  if (change==='expand') response=await settings(f,source,{memberIds:[whale,dragon]});
  if (change==='clear' || change==='legacy-clear') response=await f.request('chat',{action:'clear',roomId:source.roomId,personaId:whale,revision:state.room.revision,epoch:state.epoch});
  if (change==='delete') response=await f.request('chat-rooms',{action:'delete',roomId:source.roomId,revision:state.room.revision,epoch:state.epoch,retractMemories:false});
  if (change==='detach') response=await f.request('chat-context',{action:'detach',...source,sessionId:'work',revision:Number(source.contextKey.split(':').at(-1))});
  if (change==='exclude') response=await f.request('chat-references',{roomId:source.roomId,excluded:true,referenceRevision:state.room.referenceRevision??0,
    epoch:state.epoch,ref:{roomId:source.roomId,generation:state.room.generation,kind:'user',messageId:'change'}});
  assert.equal(response.status,200,response.value?.error);
  if(change==='expand') assert.equal((await settings(f,source,{memberIds:[whale]})).status,200);
  assert.deepEqual((await view(f)).pending,[]);
  assert.equal((await f.request('memory')).value.operations.find(o=>o.id===op.id).status,'expired');
  assert.equal((await f.request('memory',{action:'confirm',id:op.id,version:op.version})).status,409);
  await f.dispose();
  // Older versions left the original proposal pending even after clearing its source.
  if (change==='legacy-clear') f.storage.tables.get('profile').get('structuredMemory').operations=[op];
  const reopened=fixture(t,{storage:f.storage,runtime});await reopened.ready();
  assert.equal((await reopened.request('memory')).value.operations.find(o=>o.id===op.id).status,'expired');
  assert.deepEqual((await view(reopened)).entries.map(e=>[e.id,e.content]),[[old.id,coldTea]]);
  assert.deepEqual((await view(reopened)).pending,[]);
});

test('room discovery bounds revision targets and keeps other suggestions alongside a no-change revision', async t=>{
  let batch;
  const f=fixture(t,{runtime,config:{memory:true},script(options){
    if (!memoryPrompt(options)) return reply();
    batch=JSON.parse(options.messages[0].content[0].text);
    const [old,addition]=batch.sources, target=batch.targets[0];
    return jsonReply({entries:[{...reviseTea(old,target),kind:target.kind,content:' '+target.content+' '},proposal(addition)]});
  }});
  await f.ready();const room=await newRoom(f,[whale]);
  for(let i=0;i<23;i++) assert.equal((await f.request('memory',{action:'add',entry:{kind:'user-fact',scope:'persona',personaId:whale,content:`我收藏了编号 ${i} 的唱片`}})).status,200);
  await roomSend(f,room,whale,'那些收藏的唱片还在','same');await settledRoom(f,room);
  await roomSend(f,room,whale,'我喜欢素色手柄的杯子','new');await settledRoom(f,room);
  assert.deepEqual((await discover(f,room)).value,{count:1});
  assert.equal(batch.targets.length,20);
  const {operations,entries}=(await f.request('memory')).value;
  assert.deepEqual(operations,[]);
  assert.deepEqual(entries.filter(e=>e.status==='candidate').map(e=>e.content),['我喜欢素色手柄的杯子']);
});

for (const initiallyEnabled of [false,true]) test('collection requires uninterrupted opt-in from admission through the saved input, initially '+initiallyEnabled,async t=>{
  let waiting=false, target=false,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const storage=domain(undefined,{async beforePut(key){if (target && key==='chatInputQueue') {waiting=true;await gate;}}});
  const f=fixture(t,{runtime,storage});t.after(release);await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale]);
  if (initiallyEnabled) await settings(f,room,{memoryCollect:true});
  target=true;
  const send=roomSend(f,room,whale,'我偏爱灰色的纸','racing');
  await eventually(()=>waiting);
  if (initiallyEnabled) await settings(f,room,{memoryCollect:false});
  await settings(f,room,{memoryCollect:true});
  release();assert.equal((await send).status,200);
  await settledRoom(f,room);await flush();
  assert.ok(!f.calls.some(memoryPrompt));
});

test('opt-in room collects only newly sent user bubbles at idle, independent of reading and workspace extraction', async t => {
  const batches=[];
  let unblock;
  const gate=new Promise(resolve=>{unblock=resolve;});
  const f=fixture(t,{runtime,script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);
    batches.push(sources);
    return (async function*(){await gate;yield*jsonReply({entries:sources.map(proposal)});})();
  }});
  t.after(unblock);
  await f.ready();await f.request('settings',{memory:true,memoryExtraction:false});
  const room=await newRoom(f,[whale]);
  const initial=(await roomState(f,room)).room;
  assert.equal(initial.memoryRead,true);assert.equal(initial.memoryCollect,false);
  assert.equal((await settings(f,room,{memoryCollect:'yes'})).status,400);
  await roomSend(f,room,whale,'我的书架是白色的','before');await settledRoom(f,room);
  assert.equal((await settings(f,room,{memoryCollect:true,memoryRead:false,targetPersonaIds:[]})).status,200);
  await flush();assert.deepEqual(batches,[]);
  await roomSend(f,room,whale,'我喜欢浅焙的咖啡','new');
  const idle=await settledRoom(f,room);
  await eventually(()=>batches.length);
  assert.equal(idle.running,false);
  assert.deepEqual(batches[0].map(s=>[s.id,s.text,s.scope]),[['new#0','我喜欢浅焙的咖啡','persona']]);
  assert.deepEqual((await f.request('memory')).value.entries,[]);
  unblock();
  const record=await eventually(async()=>(await f.request('memory')).value.entries[0]);
  assert.equal(record.status,'candidate');assert.equal(record.personaId,whale);assert.equal(record.kind,'user-preference');
  assert.equal(record.evidence[0].quote,'我喜欢浅焙的咖啡');assert.equal(record.evidence[0].sessionId,room.roomId);
  await f.dispose();
  const reopened=fixture(t,{storage:f.storage,runtime});await reopened.ready();
  const saved=(await roomState(reopened,room)).room;
  assert.equal(saved.memoryRead,false);assert.equal(saved.memoryCollect,true);
  assert.deepEqual(saved.turns.find(t=>t.id==='new').memoryScannedParts,[0]);
  assert.equal(reopened.calls.length,0);
});

for (const change of ['collection','members','read','global','clear','dispose']) test('late automatic extraction is cancelled on '+change,async t=>{
  let signal,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const f=fixture(t,{runtime,script(options){
    if (!memoryPrompt(options)) return reply();
    signal=options.signal;
    const [source]=JSON.parse(options.messages[0].content[0].text).sources;
    return (async function*(){await gate;yield*jsonReply({entries:[proposal(source)]});})();
  }});
  t.after(release);await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale,dragon]);
  await settings(f,room,{memoryCollect:true,targetPersonaIds:[]});
  await roomSend(f,room,whale,'我喜欢用蓝色的钢笔','late');
  const state=await settledRoom(f,room);await eventually(()=>signal);
  if (change==='dispose') await f.dispose();
  else if (change==='global') await f.request('settings',{memory:false});
  else if (change==='clear') await f.request('chat',{...room,action:'clear',personaId:whale,revision:state.room.revision,epoch:state.epoch});
  else await settings(f,room,change==='members'?{memberIds:[whale]}:change==='read'?{memoryRead:false}:{memoryCollect:false});
  assert.equal(signal.aborted,true);release();await flush();
  if (change==='dispose') return;
  assert.deepEqual((await f.request('memory')).value.entries,[]);
  if (change==='global') await f.request('settings',{memory:true});
  if (change==='collection') await settings(f,room,{memoryCollect:true});
  const newId=change==='clear'?'late':'new-policy';
  await roomSend(f,room,whale,'我喜欢绿色的纸',newId);await settledRoom(f,room);
  await eventually(async()=>(await f.request('memory')).value.entries.length===1);
  const sources=f.calls.filter(memoryPrompt).map(call=>JSON.parse(call.messages[0].content[0].text).sources.map(s=>[s.id,s.text]));
  assert.deepEqual(sources,[[['late#0','我喜欢用蓝色的钢笔']],[[newId+'#0','我喜欢绿色的纸']]]);
});

test('broadcast proposals remain room candidates and a rejected model response stays discoverable after restart', async t=>{
  let invalid=false;
  const batches=[];
  function script(options) {
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);
    batches.push(sources);
    return jsonReply({entries:sources.map(s=>({...proposal(s),scope:invalid?'shared':s.scope}))});
  }
  const f=fixture(t,{runtime,script});await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale,dragon]);await settings(f,room,{memoryCollect:true,targetPersonaIds:[]});
  await roomSend(f,room,whale,'我偏爱木杆铅笔','all');await settledRoom(f,room);
  const first=await eventually(async()=>(await f.request('memory')).value.entries[0]);
  assert.equal(first.scope,'session');assert.equal(first.sessionId,room.roomId);
  invalid=true;await settings(f,room,{targetPersonaIds:[dragon]});
  await roomSend(f,room,dragon,'我从小就爱爬山','one');await settledRoom(f,room);await eventually(()=>batches.length===2);
  assert.equal(batches[1][0].scope,'persona');
  await f.dispose();
  const reopened=fixture(t,{runtime,script,storage:f.storage});await reopened.ready();
  const state=await roomState(reopened,room);
  assert.equal(state.room.turns.find(t=>t.id==='one').memoryScannedParts,undefined);
  invalid=false;
  assert.deepEqual((await discover(reopened,room)).value,{count:1});
  assert.deepEqual(batches[2].map(s=>s.id),['one#0']);
  assert.deepEqual((await discover(reopened,room)).value,{count:0});
  assert.equal(batches.length,3);
});

test('manual discovery can find an agreement on a bubble already scanned for daily facts',async t=>{
  const f=fixture(t,{runtime,script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);
    return jsonReply({entries:options.system.includes('kind 可用 agreement') ? [{...proposal(sources[0]),kind:'agreement'}] : []});
  }});
  await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale]);await settings(f,room,{memoryCollect:true});
  await roomSend(f,room,whale,'我们约好每周三碰面','meet');await settledRoom(f,room);
  await eventually(async()=>(await roomState(f,room)).room.turns.find(t=>t.id==='meet')?.memoryScannedParts?.includes(0));
  assert.deepEqual((await f.request('memory')).value.entries,[]);
  assert.deepEqual((await discover(f,room)).value,{count:1});
  assert.equal((await f.request('memory')).value.entries[0].kind,'agreement');
});

for (const failure of ['new-input','stream','memory-save','receipt-save']) test('unfinished background collection can resume on new input after '+failure,async t=>{
  const batches=[];
  let firstSignal,release,failedWrite=false;
  const gate=new Promise(resolve=>{release=resolve;});t.after(release);
  const storage=domain(undefined,{beforePut(id,value){
    if (!failedWrite && (failure==='memory-save' && id==='structuredMemory' && value.entries.some(entry=>entry.evidence.some(e=>e.eventId==='first#0'))
      || failure==='receipt-save' && id==='personaChats' && value.rooms.some(room=>room.turns.some(turn=>turn.id==='first' && turn.memoryScannedParts?.length)))) {
      failedWrite=true;throw Error('disk');
    }
  }});
  const f=fixture(t,{runtime,storage,script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);
    batches.push(sources.map(s=>s.id));
    if (batches.length===1) {
      firstSignal=options.signal;
      if (failure==='new-input') return (async function*(){await gate;yield* jsonReply({entries:sources.map(proposal)});})();
      if (failure==='stream') return (async function*(){yield {type:'error'};})();
    }
    return jsonReply({entries:sources.map(proposal)});
  }});
  await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale]);await settings(f,room,{memoryCollect:true});
  await roomSend(f,room,whale,'我喜欢黑色墨水','first');await settledRoom(f,room);
  await eventually(()=>firstSignal && (!failure.endsWith('-save') || failedWrite));await flush();
  assert.deepEqual(batches,[['first#0']]);
  assert.equal((await roomState(f,room)).room.turns.find(t=>t.id==='first').memoryScannedParts,undefined);
  assert.deepEqual((await f.request('memory')).value.entries,[]);
  await roomSend(f,room,whale,'我喜欢用钢笔','second');
  if (failure==='new-input') assert.equal(firstSignal.aborted,true);
  release();await settledRoom(f,room);
  await eventually(async()=>(await f.request('memory')).value.entries.length===2);
  assert.deepEqual(batches,[['first#0'],['first#0','second#0']]);
  const state=await roomState(f,room);
  assert.deepEqual(state.room.turns.filter(t=>t.phase==='anchor').map(t=>t.memoryScannedParts),[[0],[0]]);
});

for (const mode of ['new','policy-changed','already-saved']) test('retry-input collects only newly committed owner bubbles under uninterrupted opt-in: '+mode,async t=>{
  const batches=[];
  let failed=false,retrying=false,saving=false,release;
  const gate=new Promise(resolve=>{release=resolve;});t.after(release);
  const storage=domain(undefined,{async beforePut(id,value){
    if (!failed && (mode==='already-saved' ? id==='chatInputQueue' && value.receipts.some(r=>r.requestId==='retry' && r.completed)
      : id==='personaChats' && value.rooms.some(r=>r.turns.some(t=>t.id==='retry')))) {
      failed=true;throw Error('disk');
    }
    if (mode==='policy-changed' && retrying && id==='chatInputQueue') {saving=true;await gate;}
  }});
  const f=fixture(t,{runtime,storage,script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);batches.push(sources.map(s=>s.id));
    return jsonReply({entries:sources.map(proposal)});
  }});
  await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale]);
  await roomSend(f,room,whale,'我日常使用黑色墨水','retry');
  const failedState=await eventually(async()=>{const state=await roomState(f,room);return state.queuedInputs[0]?.status==='failed' && state;});
  await settings(f,room,{memoryCollect:true});
  retrying=true;
  const retry=f.request('chat',{action:'retry-input',...room,personaId:whale,requestId:'retry',epoch:failedState.epoch});
  if (mode==='policy-changed') {
    await eventually(()=>saving);await settings(f,room,{memoryCollect:false});await settings(f,room,{memoryCollect:true});release();
  }
  assert.equal((await retry).status,200);await settledRoom(f,room);await flush();
  if (mode==='new') await eventually(async()=>(await f.request('memory')).value.entries.length===1);
  assert.deepEqual(batches,mode==='new'?[['retry#0']]:[]);
});

test('retrying a restored failed input batch admits each unpublished bubble with its own evidence',async t=>{
  let failAnchor=true,speaking=false,release;
  const gate=new Promise(resolve=>{release=resolve;});t.after(release);
  const storage=domain(undefined,{beforePut(id,value){
    if (failAnchor && id==='personaChats' && value.rooms.some(room=>room.turns.some(turn=>turn.id==='ink'))) {
      failAnchor=false;throw Error('disk');
    }
  }});
  const f=fixture(t,{runtime,storage,script(){speaking=true;return (async function*(){await gate;yield* reply();})();}});
  await f.ready();await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale]);
  await roomSend(f,room,whale,'等一下','initial');await eventually(()=>speaking);
  await roomSend(f,room,whale,'我喜欢用褐色墨水','ink');
  await roomSend(f,room,whale,'我喜欢用方格纸','paper');
  const queued=(await roomState(f,room)).queuedInputs[0];
  assert.deepEqual(queued.parts.map(part=>part.id),['ink','paper']);
  release();await eventually(async()=>(await roomState(f,room)).queuedInputs[0]?.status==='failed');
  await f.dispose();

  const reopened=fixture(t,{runtime,storage,script(options){
    if (!memoryPrompt(options)) return reply();
    const {sources}=JSON.parse(options.messages[0].content[0].text);
    return jsonReply({entries:sources.map(proposal)});
  }});
  await reopened.ready();
  const ctx=(await reopened.request('chat-context',{action:'open',roomId:room.roomId,viewer:'reopened',sequence:1,sessionId:'work'})).value;
  const changed=await settings(reopened,room,{memoryCollect:true});assert.equal(changed.status,200);
  const retry=await reopened.request('chat',{action:'retry-input',roomId:room.roomId,contextKey:ctx.id+':'+ctx.revision,personaId:whale,requestId:'ink',epoch:changed.value.epoch});
  assert.equal(retry.status,200);await settledRoom(reopened,room);
  const entries=await eventually(async()=>{const {entries}= (await reopened.request('memory')).value;return entries.length===2 && entries;});
  assert.deepEqual(entries.map(e=>[e.evidence[0].eventId,e.evidence[0].quote]).sort(),[['ink#0','我喜欢用褐色墨水'],['ink#1','我喜欢用方格纸']]);
});
