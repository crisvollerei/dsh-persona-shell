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
  if (change!=='dispose') assert.deepEqual((await f.request('memory')).value.entries,[]);
});

test('broadcast proposals remain room candidates and a mis-scoped proposal is consumed once even after restart', async t=>{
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
  const discover=await reopened.request('chat/memory',{action:'discover',room:room.roomId,generation:state.room.generation,scopeKey:state.scopeKey,referenceRevision:state.room.referenceRevision??0});
  assert.deepEqual(discover.value,{count:0});assert.equal(batches.length,2);
  assert.equal((await reopened.request('memory')).value.entries.length,1);
});
