import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, newRoom, roomSend, roomState, settledRoom, whale, dragon, reply, jsonReply } from './helpers/persona-chat-host.mjs';

async function ok(request) {
  const {status,value} = await request;
  assert.equal(status,200,value?.error);
  return value;
}

async function binding(f, room, personaId=whale) {
  const state = await roomState(f,room);
  return {room:room.roomId,personaId,generation:state.room.generation,configRevision:state.room.configRevision};
}
const read = (f,context) => f.request('chat/memory',{action:'space',...context});
const change = (f,context,operation,item,extra={}) => f.request('chat/memory',{action:'space-change',...context,
  operation,id:item.id,version:item.version,...extra});
const privateScope = {scope:'persona',personaId:whale};
function save(f,content,scope,action='add') {
  return ok(f.request('memory',{action,entry:{kind:'user-preference',content,...scope}}));
}

test('expanding a private room filters its panel, reply counts and historical references and rejects stale changes', async t => {
  const f = fixture(t,{config:{memory:true}});
  await f.ready();
  const room = await newRoom(f,[whale]);
  const solo = await binding(f,room);
  const {result:privateItem} = await save(f,'独处才能提的口味',privateScope);
  const {result:local} = await save(f,'本房间都知道的口味',{scope:'session',sessionId:room.roomId});
  const {result:shared} = await save(f,'所有人格都可以读的口味',{scope:'shared'});
  await save(f,'仅在其他人格面前提的口味',{scope:'persona',personaId:dragon});
  await save(f,'独处时待核对的口味',privateScope,'propose-add');
  const soloView = await ok(read(f,solo));
  assert.deepEqual(new Set(soloView.entries.map(e=>e.id)),new Set([privateItem.id,local.id,shared.id]));
  assert.equal(soloView.pending.length,1);
  const candidate = soloView.pending[0];
  await ok(roomSend(f,room,whale,'早安','before-join'));
  const before = await settledRoom(f,room);
  const attempt = before.room.turns.find(t=>t.messageId==='before-join' && t.phase!=='anchor').attemptId;
  const oldRefs = async () => (await ok(f.request('chat-references?room='+encodeURIComponent(room.roomId))))
    .records.find(r=>r.attemptId===attempt).memory;
  assert.equal(before.personalCounts[attempt],3);
  assert.deepEqual(new Set((await oldRefs()).map(e=>e.id)),new Set([privateItem.id,local.id,shared.id]));

  await ok(f.request('chat-rooms',{action:'update',roomId:room.roomId,epoch:before.epoch,
    configRevision:solo.configRevision,memberIds:[whale,dragon]}));
  assert.equal((await read(f,solo)).value.error,'memory-conflict');
  assert.equal((await change(f,solo,'adopt',candidate)).value.error,'memory-conflict');
  for (const member of [whale,dragon]) {
    const current = await binding(f,room,member);
    const view = await ok(read(f,current));
    assert.deepEqual(new Set(view.entries.map(e=>e.id)),new Set([local.id,shared.id]));
    assert.deepEqual(view.pending,[]);
    for (const [op,item] of [['adopt',candidate],['ignore',candidate],['retract',privateItem],['revise',privateItem]]) {
      const response = await change(f,current,op,item,{statement:'更正',content:'更正后的内容'});
      assert.equal(response.status,409);
      assert.deepEqual(response.value,{error:'memory-conflict'});
    }
  }
  const after = await roomState(f,room);
  assert.equal(after.personalCounts[attempt],2);
  const visible = await oldRefs();
  assert.deepEqual(new Set(visible.map(e=>e.id)),new Set([local.id,shared.id]));
  assert.ok(!JSON.stringify(visible).includes(privateItem.content));
  const {entries} = await ok(f.request('memory'));
  assert.equal(entries.find(e=>e.id===privateItem.id).status,'active');
  assert.equal(entries.find(e=>e.id===candidate.id).status,'candidate');
});

test('members adopt or ignore local candidates and can correct then forget an active entry', async t => {
  const f = fixture(t,{config:{memory:true}});
  await f.ready();
  const room = await newRoom(f,[whale,dragon]);
  const context = await binding(f,room);
  const scope = {scope:'session',sessionId:room.roomId};
  for (const text of ['以后桌上放绿茶','面包配牛奶']) await save(f,text,scope,'propose-add');
  const initial = await ok(read(f,context));
  assert.equal(initial.pending.length,2);
  const first = initial.pending.find(e=>e.content==='以后桌上放绿茶');
  const other = initial.pending.find(e=>e.content==='面包配牛奶');
  const adopted = await ok(change(f,context,'adopt',first));
  assert.deepEqual(adopted.pending.map(e=>e.id),[other.id]);
  const accepted = adopted.entries.find(e=>e.id===first.id);
  assert.ok(accepted);
  const ignored = await ok(change(f,context,'ignore',other));
  assert.deepEqual(ignored.pending,[]);
  const edited = await ok(change(f,context,'revise',accepted,{content:'以后桌上放红茶',statement:'下次换红茶'}));
  assert.deepEqual(edited.entries.map(e=>e.content),['以后桌上放红茶']);
  assert.equal((await change(f,context,'retract',accepted,{statement:'旧表单'})).status,409);
  const empty = await ok(change(f,context,'retract',edited.entries[0],{statement:'以后忘掉'}));
  assert.deepEqual(empty.entries,[]);
  const {entries,operations} = await ok(f.request('memory'));
  assert.equal(entries.find(e=>e.id===other.id).status,'rejected');
  assert.ok(!operations.some(o=>o.kind==='accept' && o.targetId===other.id && o.status==='pending'));
  assert.equal(entries.find(e=>e.id===accepted.id).supersededBy,edited.entries[0].id);
  assert.equal(entries.find(e=>e.id===edited.entries[0].id).status,'retracted');
});

for (const decision of ['adopt','ignore']) test('private model corrections show both versions and accept the owner decision: '+decision, async t => {
  const f=fixture(t,{config:{memory:true},script(options){
    if (!options.system.includes('整理聊天室的用户原话')) return reply();
    const {sources,targets}=JSON.parse(options.messages[0].content[0].text);
    const source=sources[0], target=targets[0];
    return jsonReply({entries:[{operation:'revise',target:{id:target.id,version:target.version},kind:target.kind,
      eventId:source.id,quote:source.text,content:'以后喝常温茶',scope:source.scope}]});
  }});
  await f.ready();
  const room=await newRoom(f,[whale]);
  const context=await binding(f,room);
  const {result:cold}=await save(f,'平时喝冰茶',privateScope);
  const statement='以后都改常温茶吧，冰的喝着不舒服。';
  await ok(roomSend(f,room,whale,statement));
  const state=await settledRoom(f,room);
  await ok(f.request('chat/memory',{action:'discover',room:room.roomId,generation:state.room.generation,
    scopeKey:state.scopeKey,referenceRevision:state.room.referenceRevision??0}));
  const view=await ok(read(f,context));
  assert.deepEqual(view.entries.map(e=>e.id),[cold.id]);
  assert.equal(view.pending.length,1);
  const correction=view.pending[0];
  assert.equal(correction.operation,'revise');
  assert.equal(correction.previous,cold.content);
  assert.equal(correction.content,'以后喝常温茶');
  assert.equal(correction.quote,statement);
  const group=await newRoom(f,[whale,dragon],'群聊','group');
  const groupContext=await binding(f,group);
  assert.deepEqual((await ok(read(f,groupContext))).pending,[]);
  assert.equal((await change(f,groupContext,decision,correction)).status,409);
  const result=await ok(change(f,context,decision,correction));
  assert.deepEqual(result.pending,[]);
  assert.deepEqual(result.entries.map(e=>e.content),[decision==='adopt'?correction.content:cold.content]);
});
