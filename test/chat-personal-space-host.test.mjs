import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, whale, dragon, newRoom, roomState, roomSend, settledRoom, readChatInput, reply } from './helpers/persona-chat-host.mjs';

async function ok(response) {
  const {status, value} = await response;
  assert.equal(status, 200, value.error);
  return value;
}

async function ask(f, members, id, text, {read = true} = {}) {
  const binding = await newRoom(f, members, id, id);
  const context = await ok(f.request('chat-context', {...binding, action:'detach', sessionId:'work', revision:Number(binding.contextKey.split(':').at(-1))}));
  if (!read) {
    const {room, epoch} = await roomState(f, binding);
    await ok(f.request('chat-rooms', {action:'update', roomId:room.id, configRevision:room.configRevision, epoch, memoryRead:false}));
  }
  const start = f.calls.length;
  await ok(roomSend(f, {...binding, contextKey:context.id + ':' + context.revision}, members[0], text, id));
  const state = await settledRoom(f, binding);
  const calls = f.calls.slice(start);
  assert.ok(calls.length);
  return {state, calls, records:readChatInput(calls[0]).personalContext ?? []};
}

test('a drink preference survives a cold Host and follows its persona only in private chat; corrections and forgetting apply to new rooms', async t => {
  const first = fixture(t, {config:{memory:true}});
  await first.ready();
  const tea = '我平时喝柚子茶要三分糖、常温、不要薄荷。';
  const revised = '我平时喝柚子茶要无糖、常温、不要薄荷。';
  const question = '帮我按我平时的口味点杯柚子茶吧。';
  const {state} = await ask(first, [whale], 'tea-source', tea);
  const source = {room:state.room.id, generation:state.room.generation, scopeKey:state.scopeKey, messageId:'tea-source', part:0};
  const {entry} = await ok(first.request('chat/memory', {...source, kind:'user-preference', scope:'persona', personaId:whale}));
  assert.equal(entry.evidence[0].quote, tea);
  await first.dispose();

  const f = fixture(t, {storage:first.storage});
  await f.ready();
  const settings = await ok(f.request('memory'));
  const restored = settings.entries.find(e => e.id === entry.id);
  assert.equal(restored.sessionId, null);
  assert.equal(settings.roomNames[restored.evidence[0].sessionId], 'tea-source');
  const owner = await ask(f, [whale], 'later', question);
  assert.deepEqual(owner.records.map(e => [e.kind,e.content]), [['user-preference',tea]]);
  const ledger = await ok(f.request('chat-references?room='+encodeURIComponent(owner.state.room.id)));
  assert.ok(ledger.records.some(r=>r.memory.some(m=>m.available && m.evidence.includes(tea))));
  for (const [members, id, read] of [[[dragon],'other-persona',true], [[whale,dragon],'group-mention',true], [[whale],'read-disabled',false]]) {
    const check = await ask(f, members, id, question, {read});
    for (const call of check.calls) assert.ok(!JSON.stringify([call.system,call.messages]).includes('薄荷'), id);
  }
  assert.ok(!JSON.stringify(f.directors.map(call => [call.system,call.messages])).includes('薄荷'));
  const {entries} = await ok(f.request('chat/memory', {...source, action:'revise', id:entry.id, version:entry.version, content:revised, statement:'糖改成无糖，其他照旧。'}));
  const after = await ask(f, [whale], 'corrected', question);
  assert.deepEqual(after.records.map(e=>e.content), [revised]);
  await ok(f.request('chat/memory', {...source, action:'retract', id:entries[0].id, version:entries[0].version, statement:'忘掉我的饮料口味。'}));
  assert.deepEqual((await ask(f, [whale], 'forgotten', question)).records, []);
});

for (const change of ['expand', 'expire']) test(`a private reply cannot commit if its memory becomes unavailable during generation: ${change}`, async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const clock = Date.now;
  let offset = 0;
  t.mock.method(Date, 'now', () => clock() + offset);
  const fact = '我家的猫叫红豆。';
  const f = fixture(t, {config:{memory:true}, script:options => (async function* () {
    started.resolve(readChatInput(options).personalContext);
    await finish.promise;
    yield* reply(['你家的猫叫红豆。']);
  })()});
  await f.ready();
  const expiresAt = Date.now() + 86400000;
  await ok(f.request('memory', {action:'add', entry:{kind:'user-fact',scope:'persona',personaId:whale,content:fact,expiresAt}}));
  const binding = await newRoom(f,[whale],'私聊');
  await ok(roomSend(f,binding,whale,'我家的猫叫什么名字？'));
  try {
    assert.deepEqual((await started.promise).map(e=>e.content), [fact]);
    const {room, epoch} = await roomState(f, binding);
    await ok(f.request('chat-rooms',{action:'update',roomId:room.id,configRevision:room.configRevision,epoch,
      ...(change==='expand'?{memberIds:[whale,dragon]}:{name:'改了名的私聊'})}));
    assert.equal(f.calls[0].signal.aborted, change==='expand', 'only widening the audience should interrupt the stream');
    if(change==='expire') offset = 86400001;
  } finally { finish.resolve(); }
  const state = await settledRoom(f,binding);
  const turns = state.room.turns.filter(turn=>turn.phase!=='anchor');
  assert.ok(turns.some(turn=>turn.status==='cancelled'));
  assert.ok(turns.every(turn=>!turn.assistant.includes('你家的猫叫红豆。')));
});

test('all ten private background references survive restart and revoking the sixth cancels an in-flight reply', async t => {
  const first = fixture(t, {config:{memory:true}});
  await first.ready();
  for (let i=0; i<10; i++) {
    await ok(first.request('memory',{action:'add',entry:{kind:'user-fact',scope:'persona',personaId:whale,content:`条目${i}`}}));
  }
  const previous = await ask(first,[whale],'saved','早安');
  assert.equal(previous.records.length,10);
  const roomId = previous.state.room.id;
  await first.dispose();

  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const f = fixture(t, {storage:first.storage, script:options=>(async function*(){
    started.resolve(readChatInput(options).personalContext);
    await finish.promise;
    yield* reply(['过时的回复']);
  })()});
  await f.ready();
  await roomState(f,{roomId});
  const refs = async () => (await ok(f.request('chat-references?room='+encodeURIComponent(roomId)))).records[0].memory;
  const saved = await refs();
  assert.deepEqual(saved.map(e=>e.content),previous.records.map(e=>e.content));
  const used = (await ok(f.request('memory'))).usage.records.find(r=>r.sessionId===roomId);
  assert.deepEqual(used.selected.map(e=>e.id),saved.map(e=>e.id));
  const sixth = saved[5];
  const binding = await newRoom(f,[whale],'另一间私聊');
  await ok(roomSend(f,binding,whale,'还有呢？'));
  try {
    assert.ok((await started.promise).some(e=>e.content===sixth.content));
    const {result:op} = await ok(f.request('memory',{action:'propose',id:sixth.id,version:sixth.version,operation:'retract',statement:'请忘记这条'}));
    await ok(f.request('memory',{action:'confirm',id:op.id,version:op.version}));
  } finally { finish.resolve(); }
  const end = await settledRoom(f,binding);
  assert.ok(end.room.turns.some(t=>t.phase!=='anchor' && t.status==='cancelled'));
  assert.equal((await refs()).find(e=>e.id===sixth.id).status,'已撤销');
});
