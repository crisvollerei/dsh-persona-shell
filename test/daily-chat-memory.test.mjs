import test from 'node:test';
import assert from 'node:assert/strict';
import { chatMemorySource, chatMemorySourceLabel } from '../lib/chat-memory.js';
import { createStructuredMemory } from '../lib/structured-memory.js';
import { exportAssets, planAssetImport } from '../lib/asset-backup.js';

const tea = '我的柚子茶要三分糖、常温、不要薄荷。';
const query = '我想点杯喝的，按我平时的口味，你会建议怎么点？';
const direct = {purpose:'chat', sessionId:'room:new', personaId:'p', audiencePersonaId:'p', text:query};
const group = {...direct, sessionId:'room:original', audiencePersonaId:null};
function roomWith(text, members = ['p']) {
  return {id:'room:original', name:'茶歇', generation:1, memberIds:members,
    turns:[{messageId:'m', phase:'anchor', memberIdsAtSend:[...members], user:text, at:100}]};
}
function source(room, change = {}) {
  return chatMemorySource(room, null, {room:room.id, messageId:'m', generation:1, part:0,
    kind:'user-preference', scope:'persona', personaId:'p', ...change});
}
function apply(memory, entry, operation, content) {
  const op = memory.mutate({action:'propose', id:entry.id, version:entry.version, operation, content, statement:'用户在设置中确认'});
  return memory.mutate({action:'confirm', id:op.id, version:op.version});
}

test('daily chats receive exact user preferences as background only for the authorized actor', () => {
  const m = createStructuredMemory(), room = roomWith(tea, ['p','q']);
  const personal = m.rememberChat(source(room));
  const local = m.rememberChat(source(room, {scope:'room'}));
  assert.equal(m.select(direct)[0].id, personal.id);
  assert.equal(chatMemorySourceLabel(personal), '用户聊天原话');
  for (const text of ['按我的口味推荐一部电影','电影里的奖杯是什么材质','看代码 `柚子茶`']) {
    assert.deepEqual(m.select({...direct,text}).map(e=>[e.id,e.basis]), [[personal.id,'background']]);
  }
  for (const ctx of [group, {...direct,audiencePersonaId:undefined}, {...direct,personaId:'q',audiencePersonaId:'q'},
    {...direct,purpose:'rewrite'}, {...direct,purpose:'work'}]) {
    assert.ok(!m.select(ctx).some(e => e.id === personal.id));
    assert.deepEqual(m.references([personal],ctx), []);
  }
  assert.deepEqual(m.select({...group,personaId:'q'}).map(e=>e.id), [local.id]);
  assert.deepEqual(m.references([local],direct), []);
  const request = {room:room.id,generation:1,part:0,scopeKey:null,messageId:'m'};
  const bookmarks = () => m.chatBookmarks(room,null,room.memberIds,request);
  assert.deepEqual(bookmarks().map(e=>[e.id,e.quote]), [[personal.id,tea],[local.id,tea]]);
  const {resultId} = apply(m, bookmarks()[0], 'revise', '我的柚子茶要无糖。');
  const corrected = bookmarks().find(e=>e.id===resultId);
  assert.equal(corrected.quote, tea);
  assert.deepEqual(m.references([corrected],group), []);
  assert.equal(m.select(direct)[0].id, corrected.id);
  assert.deepEqual(m.chatBookmarks(room,null,['q'],request).map(e=>e.id), [local.id]);
  apply(m, corrected, 'retract');
  assert.deepEqual(bookmarks().map(e=>e.id), [local.id]);
});

test('whole user evidence is required; settings and bubble sharing survive restart and import requires confirmation', () => {
  const m = createStructuredMemory(), room = roomWith(tea);
  assert.throws(()=>source(room, {end:4}), /chat-memory-source/);
  assert.throws(()=>source(room, {kind:'episode',scope:'shared'}), /invalid-memory-entry/);
  const cat = '我家的猫叫红豆。';
  const shared = m.rememberChat(source(room, {scope:'shared'}));
  const settings = m.mutate({action:'add',entry:{kind:'user-fact',scope:'shared',content:cat}});
  m.restore(m.snapshot());
  assert.deepEqual(m.select({...group,personaId:'q'}).map(e=>e.id), [shared.id,settings.id]);
  assert.deepEqual(m.select({...group,personaId:'q',text:'我家的猫叫什么名字？'}).map(e=>e.id), [settings.id,shared.id]);
  assert.deepEqual(m.references([shared,settings], {...group,personaId:undefined}), []);
  assert.deepEqual(m.references([shared,settings], {...group,purpose:'rewrite'}), []);
  assert.deepEqual(m.handoffChoices('work'), []);
  const file = exportAssets({presets:[],entries:m.snapshot().entries,rooms:[room]}, {type:'memory'});
  const destination = {presets:[],entries:[],rooms:[],limit:30};
  const {additions} = planAssetImport(file,destination);
  assert.deepEqual(additions.map(e=>e.status), ['candidate','candidate']);
  m.restore({version:1,entries:additions});
  assert.deepEqual(m.references(additions,group), []);
  for(const e of additions) apply(m,e,'accept');
  m.restore(m.snapshot());
  assert.equal(m.select(group)[0].evidence[0].quote,tea);
  file.memory.entries[0].evidence[0].complete = false;
  assert.throws(()=>planAssetImport(file,destination), /invalid-backup/);
});

test('an oolong order recalls the drink sense without matching a mishap', () => {
  const m = createStructuredMemory();
  const teaNote = m.mutate({action:'add',entry:{kind:'user-preference',scope:'shared',content:'我平时喝无糖乌龙'}});
  const mishap = m.mutate({action:'add',entry:{kind:'user-fact',scope:'shared',content:'演出时闹了个乌龙'}});
  for (const text of ['帮我点杯喝的','乌龙茶要什么甜度？']) assert.deepEqual(m.select({...direct,text}).map(e=>e.id),[teaNote.id,mishap.id]);
  assert.deepEqual(m.select({...direct,text:'闹了个乌龙'}).map(e=>e.id),[mishap.id,teaNote.id]);
});

test('correcting and forgetting invalidate old references and same-bubble candidates across scopes only', () => {
  const m = createStructuredMemory(), room = roomWith(tea);
  const privateCandidate = m.rememberChat(source(room), 'candidate');
  const elsewhere = {...room, id:'room:unrelated'};
  const unrelated = m.rememberChat(source(elsewhere,{content:'同一消息编号，另一房间的待确认偏好'}), 'candidate');
  const shared = m.rememberChat(source(room,{scope:'shared'}));
  const {resultId} = apply(m, shared, 'revise', '现在只喝无糖咖啡。');
  const edited = m.snapshot().entries.find(e=>e.id===resultId);
  assert.equal(m.versionStatus(privateCandidate.id), 'rejected');
  assert.equal(m.versionStatus(unrelated.id), 'candidate');
  assert.deepEqual(m.references([shared],group), []);
  assert.deepEqual(m.select({...group,text:'柚子茶'}).map(e=>[e.id,e.basis]), [[edited.id,'background']]);
  assert.equal(chatMemorySourceLabel(edited),'整理记录');
  assert.equal(m.select({...group,text:'咖啡'})[0].id,edited.id);
  apply(m,edited,'retract');
  assert.deepEqual(m.references([edited],group), []);
  for (const e of m.snapshot().entries.filter(e=>e.id!==unrelated.id)) m.mutate({action:'delete',id:e.id,version:e.version});
  m.restore(m.snapshot());
  assert.equal(m.chatSourceUsed(room.id,1,'m#0'),true);
  assert.equal(m.chatSourceUsed(room.id,2,'m#0'),false);
  assert.throws(()=>m.rememberChat(source(room),'candidate'),/chat-memory-source/);
  m.clear(); m.restore(m.snapshot());
  assert.equal(m.chatSourceUsed(room.id,1,'m#0'),true);
  assert.ok(!JSON.stringify(m.snapshot()).includes(tea));
});

test('legacy memories from a private room cannot follow their actor into a group through recall or bookmarks', () => {
  const m = createStructuredMemory(), room = roomWith(tea);
  room.memberIds.push('q');
  const old = m.rememberChat(source(room,{kind:'agreement'}));
  assert.equal(old.privateSource,true);
  assert.deepEqual(m.select(group),[]);
  assert.deepEqual(m.references([old], group),[]);
  assert.equal(m.select(direct)[0].id,old.id);
  assert.deepEqual(Object.keys(m.chatBookmarks(room,null,room.memberIds)),[]);
  const beforeAudienceTracking = m.snapshot(); delete beforeAudienceTracking.entries[0].privateSource;
  m.restore(beforeAudienceTracking);
  assert.deepEqual(m.select(group),[]);
  assert.deepEqual(m.references([old], group),[]);
});

test('general extraction cannot turn work text into a daily chat memory', () => {
  const m = createStructuredMemory();
  m.observe({sessionId:'work',personaId:'p',seq:1,text:tea});
  const batch = m.batch(), [{id, text}] = batch.sources;
  assert.throws(()=>m.commit(batch,[{kind:'user-preference',scope:'persona',content:tea,evidence:[{eventId:id,quote:text}]}]),/invalid-memory-proposal/);
  assert.throws(()=>m.mutate({action:'add',entry:{kind:'user-fact',scope:'session',sessionId:'work',content:tea}}),/invalid-memory-entry/);
  assert.deepEqual(m.snapshot().entries,[]);
});

test('capacity cleanup drops forgotten text and retains the receipt for its room generation', () => {
  let at = 1;
  const m = createStructuredMemory({now:()=>at}), room = roomWith(tea);
  const saved = m.rememberChat(source(room));
  apply(m,saved,'retract');
  at += 31 * 86400000;
  for (let i = 0; i < 200; i++) m.mutate({action:'add',entry:{kind:'context',scope:'persona',personaId:'q',content:'容量样本'+i}});
  assert.equal(m.versionStatus(saved.id),undefined);
  m.restore(m.snapshot());
  assert.throws(()=>m.rememberChat(source(room),'candidate'),/chat-memory-source/);
  const nextGeneration = {...room,generation:2};
  assert.equal(m.chatSourceUsed(nextGeneration.id,2,'m#0'),false);
});

test('daily merges keep complete source lines, scope, version and a distinct record of changed wording', () => {
  const m = createStructuredMemory(), room = roomWith(tea);
  const a = m.rememberChat(source(room));
  const next = {...room,turns:[...room.turns,{...room.turns[0],messageId:'second',user:tea+'谢谢。'}]};
  const b = m.rememberChat(source(next,{messageId:'second'}));
  const merged = m.mutate({action:'merge',refs:[a,b],keep:a.id,content:'柚子茶三分糖、常温，免薄荷。'});
  assert.deepEqual(merged.evidence.map(e=>e.quote),[tea,tea+'谢谢。']);
  assert.equal(chatMemorySourceLabel(merged),'整理记录');
  m.restore(m.snapshot());
  assert.deepEqual(m.references([a,b], direct),[]);
  assert.deepEqual(m.references([merged], group),[]);
  assert.deepEqual(m.references([merged], direct),[merged]);
});

test('pruning removed rooms and trimmed bubbles keeps forgotten sources that can still be discovered after restart', () => {
  const m = createStructuredMemory(), room = roomWith(tea), removed = {...room,id:'room:removed'};
  const baseline = m.rememberChat(source(room));
  m.rememberChat(source(removed));
  m.clear();
  const next = {...room,turns:[...room.turns,{...room.turns[0],messageId:'old'}]};
  m.rememberChat(source(next,{messageId:'old'}));
  m.clear();
  const trimmed = {...room,turns:[...room.turns,{...room.turns[0],messageId:'new'}]};
  m.rememberChat(source(trimmed,{messageId:'new'}));
  m.pruneChatSourceRooms([trimmed]);
  m.restore(m.snapshot());
  const id = baseline.evidence[0].eventId;
  assert.equal(m.chatSourceUsed(room.id,1,id),true);
  assert.equal(m.chatSourceUsed(room.id,1,'old#0'),false);
  assert.equal(m.chatSourceUsed(room.id,1,'new#0'),true);
  assert.equal(m.chatSourceUsed(removed.id,1,id),false);
  assert.throws(()=>m.rememberChat(source(room),'candidate'),/chat-memory-source/);
});

test('self-directed drink orders promote old preferences without expanding unrelated topics', () => {
  for (const content of ['我平时喝无糖乌龙','我平常点热拿铁，不放糖','我早餐想喝冰豆浆']) {
    let now=1000;
    const m=createStructuredMemory({now:()=>++now});
    const add=content=>m.mutate({action:'add',entry:{kind:'user-fact',scope:'shared',content}});
    const drink=add(content);
    for (let i=0;i<12;i++) add('猫咪的玩具编号是'+i);
    for (const text of ['我口渴了，照旧点吧','来杯老样子','平常来杯什么好','我想喝东西，按老规矩吧']) {
      const selected=m.select({...direct,text});
      assert.equal(selected.length,10);
      assert.equal(selected[0].id,drink.id,text);
    }
    for (const text of ['给同事来杯他喜欢的吧','你一紧张也会口渴吗','这次只给她买杯常温的','照旧给小陈点一杯','闹了个乌龙','帮我擦个奖杯']) {
      assert.equal(m.select({...direct,text}).some(i=>i.id===drink.id),false,text);
    }
    apply(m,drink,'retract');
    assert.ok(!m.select({...direct,text:'来杯老样子'}).some(i=>i.id===drink.id));
  }
});
