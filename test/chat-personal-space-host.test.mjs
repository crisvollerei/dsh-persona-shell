import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, whale, dragon, newRoom, roomState, roomSend, settledRoom, readChatInput } from './helpers/persona-chat-host.mjs';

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
