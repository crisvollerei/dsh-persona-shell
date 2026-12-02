import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, whale, dragon, newRoom, roomSend, settledRoom, readChatInput, reply, jsonReply} from './helpers/persona-chat-host.mjs';
import {candidateSources,verifiedCandidates,chatMemorySource,chatMemoryContext} from '../lib/chat-memory.js';
import {createChatTimeContext} from '../lib/chat-time.js';
import {exportAssets,planAssetImport} from '../lib/asset-backup.js';
import {createStructuredMemory} from '../lib/structured-memory.js';

async function setup(t) {
  const f=fixture(t); await f.ready(); await f.request('settings',{memory:true});
  const room=await newRoom(f,[whale,dragon]);
  const say=async(text,actor=whale,id=text)=>{
    const state=(await f.request('chat?room='+room.roomId)).value;
    if(state.room.targetPersonaId!==actor)assert.equal((await f.request('chat-rooms',{action:'update',roomId:room.roomId,
      configRevision:state.room.configRevision,epoch:state.epoch,targetPersonaIds:[actor]})).status,200);
    assert.equal((await roomSend(f,room,actor,text,id)).status,200);return settledRoom(f,room);
  };
  const text='以后叫我阿澄就好，别叫主人';
  const s=await say(text,whale,'message-one');
  const remember=(patch={})=>f.request('chat/memory',{room:room.roomId,messageId:'message-one',generation:s.room.generation,
    part:0,kind:'agreement',scope:'persona',personaId:whale,content:'叫我阿澄',...patch});
  return {f,room,s,say,remember,text};
}

test('source bookmarks survive restart, edit only one saved scope and track its replacement', async t => {
  const {f,room,s,remember} = await setup(t);
  const source = {room:room.roomId,messageId:'message-one',part:0,generation:s.room.generation,scopeKey:s.scopeKey};
  const {entry:personal} = (await remember()).value;
  const {entry:local} = (await remember({scope:'room',kind:'episode',content:'只在此房间的片段',start:0,end:3})).value;
  await f.dispose();
  const reopened = fixture(t,{storage:f.storage});await reopened.ready();
  const state = async () => (await reopened.request('chat?room='+room.roomId)).value;
  const act = (action, change={}) => reopened.request('chat/memory',{...source,action,...change});
  const records = async () => (await act('bookmarks')).value.entries;
  assert.deepEqual((await state()).bookmarkCounts,{'message-one':2});
  assert.deepEqual(await records(), [personal,local].map(({id,version,kind,scope,personaId,content,evidence},i)=>
    ({id,version,kind,scope,personaId,content,complete:i===0,quote:evidence[0].quote})));
  const change = {id:personal.id,version:personal.version,content:'叫我岚岚',statement:'我改了称呼'};
  const [a,b] = await Promise.all([act('revise',change),act('revise',change)]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const refs = await records(), corrected = refs.find(e=>e.scope==='persona');
  assert.equal(corrected.content,change.content);assert.notEqual(corrected.id,personal.id);
  assert.equal(refs.find(e=>e.id===local.id).complete,false);
  const removed = await act('retract',{id:corrected.id,version:corrected.version,statement:'不再使用这项称呼'});
  assert.equal(removed.status,200);assert.deepEqual(removed.value.entries.map(e=>e.id),[local.id]);
  assert.equal((await state()).bookmarkCounts['message-one'],1);
  const all = (await reopened.request('memory')).value;
  assert.equal(all.entries.find(e=>e.id===personal.id).status,'superseded');
  assert.equal(all.entries.find(e=>e.id===corrected.id).status,'retracted');
  assert.deepEqual(all.entries.find(e=>e.id===corrected.id).evidence,personal.evidence);
});

test('source bookmarks filter by real room, current scope, generation, visibility and current membership', async t => {
  const {f,room,s,remember} = await setup(t);
  const {entry} = (await remember()).value;
  const source = {room:room.roomId,messageId:'message-one',part:0,generation:s.room.generation,scopeKey:s.scopeKey};
  const act = change => f.request('chat/memory',{action:'bookmarks',...source,...change});
  const roomState = async () => (await f.request('chat?room='+room.roomId)).value;
  for (const change of [{part:1},{generation:s.room.generation+1},{scopeKey:null},{messageId:s.room.turns.at(-1).id}])
    assert.equal((await act(change)).value.error,'chat-memory-source');
  const other = await newRoom(f,[whale],'另一间房','other');
  await roomSend(f,other,whale,'以后叫我阿澄就好，别叫主人','message-one');
  const outside = await settledRoom(f,other);
  const otherSource = {room:other.roomId,scopeKey:outside.scopeKey,generation:outside.room.generation};
  assert.deepEqual((await act(otherSource)).value.entries,[]);
  assert.equal((await act({...otherSource,action:'retract',id:entry.id,version:entry.version,statement:'撤销'})).status,409);
  const exclude = await f.request('chat-references',{roomId:room.roomId,referenceRevision:s.room.referenceRevision??0,epoch:(await roomState()).epoch,
    ref:{kind:'user',roomId:room.roomId,generation:s.room.generation,messageId:'message-one'},excluded:true});
  assert.equal(exclude.status,200); assert.deepEqual((await roomState()).bookmarkCounts,{});
  assert.equal((await act({})).value.error,'chat-memory-source');
  assert.equal((await f.request('chat-references',{roomId:room.roomId,referenceRevision:exclude.value.referenceRevision,epoch:exclude.value.epoch,
    ref:exclude.value.excluded[0].ref,excluded:false})).status,200);
  const current = await roomState();
  assert.equal((await f.request('chat-rooms',{action:'update',roomId:room.roomId,epoch:current.epoch,configRevision:current.room.configRevision,
    memberIds:[dragon],targetPersonaIds:[dragon]})).status,200);
  assert.deepEqual((await act({})).value.entries,[]);
  await f.request('settings',{memory:false});
  assert.equal((await act({})).value.error,'memory-disabled');assert.deepEqual((await roomState()).bookmarkCounts,{});
});

test('a reused message id in a cleared room cannot claim an earlier bookmark even for the same text', async t => {
  const {f,room,s,say,remember,text} = await setup(t);
  const {entry}=(await remember()).value;
  assert.equal((await f.request('chat',{...room,action:'clear',personaId:whale,revision:s.room.revision,epoch:s.epoch})).status,200);
  const next=await say(text,whale,'message-one'); assert.notEqual(next.room.generation,s.room.generation);
  assert.deepEqual(next.bookmarkCounts,{});
  const source={room:room.roomId,messageId:'message-one',part:0,generation:next.room.generation,scopeKey:next.scopeKey};
  assert.deepEqual((await f.request('chat/memory',{...source,action:'bookmarks'})).value.entries,[]);
  assert.equal((await f.request('chat/memory',{...source,action:'retract',id:entry.id,version:entry.version,statement:'撤销'})).status,409);
  assert.equal((await f.request('memory')).value.entries.find(e=>e.id===entry.id).status,'active');
});

test('a fifth distinct source for the same saved memory leaves the four existing bookmarks intact', async t => {
  const {f,room,say,remember,text} = await setup(t);
  for (let i=0;i<5;i++) {
    const messageId = 'duplicate-'+i;
    await say(text,whale,messageId);
    const saved = await remember({messageId});
    if (i<4) assert.equal(saved.status,200);
    else assert.equal(saved.value.error,'chat-memory-evidence-limit');
  }
  const state = (await f.request('chat?room='+room.roomId)).value;
  assert.deepEqual(Object.keys(state.bookmarkCounts),['duplicate-0','duplicate-1','duplicate-2','duplicate-3']);
  const retry = await remember({messageId:'duplicate-0'});
  assert.equal(retry.status,200);assert.equal(retry.value.entry.evidence.length,4);
});

test('legacy evidence is matched to the original split bubble and dated source when available', () => {
  const owner=createStructuredMemory(), scopeKey='room:test:sources:0';
  const part={id:'second',text:'柚子茶三分糖',at:100};
  const room={id:'room:test',generation:2,memberIds:[whale],turns:[{messageId:'batch',scopeKey,
    userParts:[{id:'first',text:'周末一起喝茶。',at:99},part]}]};
  owner.rememberChat({entry:{scope:'persona',personaId:whale,kind:'agreement',content:part.text},
    evidence:{source:'message',sessionId:room.id,complete:true,eventId:'batch#1',quote:part.text,at:part.at}});
  const saved=owner.snapshot();owner.restore(saved);
  assert.equal(owner.chatBookmarks(room,scopeKey,[whale]).second,1);
  assert.equal(owner.chatBookmarks(room,scopeKey,[whale]).first,undefined);
  part.at++;assert.equal(owner.chatBookmarks(room,scopeKey,[whale]).second,undefined);
  delete saved.entries[0].evidence[0].at;owner.restore(saved);
  assert.equal(owner.chatBookmarks(room,scopeKey,[whale]).second,undefined);
  room.generation=0;assert.equal(owner.chatBookmarks(room,scopeKey,[whale]).second,1);
});

test('chat memory uses canonical complete evidence and only its authorized actor or room',async t=>{
  const {f,room,say,remember,text}=await setup(t);
  const {value:{entry}}=await remember({quote:'客户端伪造'});
  assert.equal(entry.origin,'chat');assert.equal(entry.evidence[0].quote,text);assert.equal(entry.evidence[0].complete,true);
  await say('还记得吗');assert.ok(readChatInput(f.calls.at(-1)).personalContext.some(x=>x.content===entry.content));
  await say('问问同伴',dragon);assert.ok(!readChatInput(f.calls.at(-1)).personalContext?.some(x=>x.content===entry.content));
  const shared=(await remember({scope:'room',kind:'episode',content:'房间里提到了称呼'})).value.entry;
  assert.equal(shared.sessionId,room.roomId);assert.equal(shared.expiresAt,null);
  await say('再问同伴称呼',dragon);assert.ok(readChatInput(f.calls.at(-1)).personalContext.some(x=>x.content===shared.content));
  const other=await newRoom(f,[dragon],'另外的房间','elsewhere');await roomSend(f,other,dragon);await settledRoom(f,other);
  assert.ok(!readChatInput(f.calls.at(-1)).personalContext?.length);
});

test('recalling a saved bubble in a new room identifies the user as its speaker until the wording changes', async t => {
  const { f, say, remember } = await setup(t);
  const text = '青梧是我的幻灯片书签，平时夹在绿色笔记本里。';
  await say('  ' + text + '  ', whale, 'bookmark');
  const saved = await remember({ messageId:'bookmark', kind:'episode', content:text });
  assert.equal(saved.status, 200);
  const other = await newRoom(f, [whale], '问书签', 'bookmark-room');
  for (const [id, expected] of [['original','用户聊天原话'], ['edited','整理记录']]) {
    await roomSend(f, other, whale, '青梧平时夹在哪里？', id);
    await settledRoom(f, other);
    const [record] = readChatInput(f.calls.at(-1)).personalContext;
    assert.equal(record.source, expected);
    assert.equal(record.content, id === 'original' ? text : '青梧书签夹在绿色笔记本中。');
    assert.ok(!Object.hasOwn(record, 'evidence'));
    if (id === 'original') {
      const { id, version } = saved.value.entry;
      const edit = await f.request('memory', { action:'update', id, version, pinned:false, content:'青梧书签夹在绿色笔记本中。' });
      assert.equal(edit.status, 200);
    }
  }
});

test('partial, assistant, stale, nonmember and disabled chat evidence',async t=>{
  const {f,room,s,say,remember}=await setup(t);
  const partial=(await remember({start:2,end:6})).value.entry;
  assert.equal(partial.evidence[0].complete,false);
  const restored=createStructuredMemory();restored.restore({version:1,entries:[partial]});
  assert.equal(restored.selection({personaId:whale,sessionId:room.roomId,purpose:'chat'}).omitted[0].reason,'not-expression');
  await say('检查片段');assert.ok(!readChatInput(f.calls.at(-1)).personalContext?.length);
  assert.equal((await remember({personaId:'absent'})).value.error,'chat-memory-member');
  assert.equal((await remember({messageId:s.room.turns.at(-1).id})).value.error,'chat-memory-source');
  const current=await settledRoom(f,room);await f.request('chat',{...room,action:'clear',personaId:whale,revision:current.room.revision,epoch:current.epoch});
  assert.equal((await remember()).value.error,'chat-memory-source');
  const count=(await f.request('memory')).value.entries.length;await f.request('settings',{memory:false});
  assert.equal((await remember()).value.error,'memory-disabled');assert.equal((await f.request('memory')).value.entries.length,count);
});

test('chat mutation routes reject non-object JSON before acting on room state', async t => {
  const f = fixture(t); await f.ready();
  for (const [path, error] of [['chat/memory','invalid-memory-entry'], ['chat-rooms','invalid-chat-room'], ['chat-references','invalid-chat-reference']]) {
    for (const body of [null, [], 'text', 1]) {
      const result = await f.request(path, body);
      assert.equal(result.status, 400, path);
      assert.equal(result.value.error, error, path);
    }
  }
});

test('remembering a saved bubble for a deleted persona rejects its archived room seat', async t => {
  const {f, room, s, remember} = await setup(t);
  const saved = await f.request('presets', {action:'save', name:'旧成员', pack:{identity:'旧成员'}});
  const id = saved.value.presets.find(p => p.name === '旧成员').id;
  const edited = await f.request('chat-rooms', {action:'update', roomId:room.roomId, epoch:s.epoch,
    configRevision:s.room.configRevision, memberIds:[whale, dragon, id]});
  assert.equal(edited.status, 200);
  assert.equal((await f.request('presets', {action:'delete', id})).status, 200);
  assert.ok((await f.request('chat?room='+room.roomId)).value.room.memberIds.includes(id));
  const before = (await f.request('memory')).value.entries;
  const result = await remember({personaId:id});
  assert.equal(result.status, 400);
  assert.equal(result.value.error, 'chat-memory-member');
  assert.deepEqual((await f.request('memory')).value.entries, before);
});

test('deleting a room retires its candidates without displacing another scope’s pending owner decisions',()=>{
  const m=createStructuredMemory();
  const room='room:to-delete';
  const active=m.mutate({action:'add',entry:{content:'本房间的约定',scope:'session',sessionId:room,kind:'agreement'}});
  const candidate=m.rememberChat({entry:{content:'曾一起吃过饭',scope:'session',sessionId:room,kind:'episode'},
    evidence:{eventId:'bubble',quote:'我们一起吃过饭',source:'message',sessionId:room,complete:true}},'candidate');
  const sibling=m.rememberChat({entry:{content:'约好下次一起吃饭',scope:'session',sessionId:room,kind:'agreement'},evidence:candidate.evidence[0]},'candidate');
  const elsewhere=m.mutate({action:'add',entry:{content:'其他房间约定',scope:'session',sessionId:'room:else',kind:'agreement'}});
  for(let i=0;i<80;i++)m.mutate({action:'propose',operation:'retract',id:elsewhere.id,version:elsewhere.version,statement:`待核对 ${i}`});
  const decisions=m.snapshot().operations;
  assert.equal(m.roomCount(room),3);m.retractRoom(room);
  const after=m.snapshot();assert.deepEqual(after.operations,decisions);
  for(const prior of [active,candidate,sibling]){
    const retired=after.entries.find(e=>e.id===prior.id);
    assert.equal(retired.status,'retracted');assert.equal(retired.version,prior.version+1);assert.deepEqual(retired.evidence,prior.evidence);
  }
  assert.equal(m.roomCount(room),0);assert.equal(m.versionStatus(elsewhere.id),'active');
});

test('room deletion retracts room records with audit and preserves actor records; selection bounds experiences',async t=>{
  const {f,say,room,remember}=await setup(t);
  const personal=(await remember()).value.entry;
  for(const c of ['甲','乙','丙'])await remember({scope:'room',kind:'episode',content:c.repeat(101)});
  const last=await say('回顾称呼，叫我什么');const items=readChatInput(f.calls.at(-1)).personalContext;
  assert.equal(items.length,4);assert.ok(items.some(x=>x.content===personal.content));assert.ok(items.reduce((n,x)=>n+x.content.length,0)<=600);
  assert.equal((await f.request('chat-rooms',{action:'delete',roomId:room.roomId,revision:last.room.revision,epoch:last.epoch,retractMemories:true})).status,200);
  const m=(await f.request('memory')).value;assert.equal(m.entries.filter(e=>e.status==='retracted').length,3);
  assert.equal(m.entries.find(e=>e.id===personal.id).status,'active');assert.equal(m.operations.filter(o=>o.kind==='retract'&&o.status==='applied').length,3);
});

test('settings cannot confirm a room memory after deletion; clear keeps active agreements',async t=>{
  const {f,room,s,remember}=await setup(t);const entry=(await remember({scope:'room'})).value.entry;
  const draft={kind:'episode',scope:'session',sessionId:room.roomId,content:'从设置页记录的经历'};
  const op=(await f.request('memory',{action:'propose-add',entry:draft})).value.result;
  await f.request('chat',{...room,action:'clear',personaId:whale,revision:s.room.revision,epoch:s.epoch});
  const current=await settledRoom(f,room);
  assert.equal((await f.request('memory')).value.entries.find(e=>e.id===entry.id).status,'active');
  await f.request('chat-rooms',{action:'delete',roomId:room.roomId,revision:current.room.revision,epoch:current.epoch,retractMemories:false});
  assert.equal((await f.request('memory',{action:'confirm',id:op.id,version:op.version})).value.error,'memory-room-missing');
  assert.equal((await f.request('memory',{action:'add',entry:draft})).value.error,'memory-room-missing');
});

test('the room deletion count includes pending room reviews after their target was already withdrawn',async t=>{
  const {f,room,remember}=await setup(t);
  const entry=(await remember({scope:'room'})).value.entry;
  const propose=async(operation,extra={})=>(await f.request('memory',{action:'propose',id:entry.id,version:entry.version,
    operation,statement:'更新房间记忆',...extra})).value.result;
  const pending=await propose('revise',{content:'修改后的房间记忆'});
  const retract=await propose('retract');
  assert.equal((await f.request('memory',{action:'confirm',id:retract.id,version:retract.version})).status,200);
  const state=await settledRoom(f,room);
  assert.equal(state.roomMemoryCount,1);
  assert.equal((await f.request('chat-rooms',{action:'delete',roomId:room.roomId,revision:state.room.revision,epoch:state.epoch,retractMemories:true})).status,200);
  assert.equal((await f.request('memory')).value.operations.find(o=>o.id===pending.id).status,'rejected');
});

test('chat selects experiences up to 600 chars independently of expression preferences',async t=>{
  const {f,say,remember}=await setup(t);
  await f.request('memory',{action:'add',entry:{kind:'preference',scope:'persona',personaId:whale,content:'请叫我阿澄'}});
  for(const c of ['甲','乙','丙','丁','戊'])await remember({scope:'room',kind:'episode',content:c.repeat(150)});
  await say('叫我什么');const input=readChatInput(f.calls.at(-1));assert.equal(input.personalContext.length,4);
  assert.equal(input.personalContext.reduce((count,x)=>count+x.content.length,0),600);assert.match(f.calls.at(-1).system,/请叫我阿澄/);
});

test('settings edits preserve the chat audience and original whole or partial evidence across reload', async t => {
  const {f, room, say, remember} = await setup(t);
  for (const partial of [false, true]) {
    const {value:{entry}} = await remember(partial ? {start:2, end:6, content:'片段约定'} : {});
    const content = entry.content + '（修订）';
    const edited = (await f.request('memory', {action:'update', id:entry.id, version:entry.version, content, pinned:true})).value.result;
    assert.equal(edited.origin, 'chat');
    assert.deepEqual(edited.evidence, entry.evidence);
    const op = (await f.request('memory', {action:'propose', operation:'revise', id:edited.id, version:edited.version,
      content:content+'。', statement:'修正标点'})).value.result;
    const applied = (await f.request('memory', {action:'confirm', id:op.id, version:op.version})).value.result;
    const saved = (await f.request('memory')).value.entries;
    const replacement = saved.find(e => e.id === applied.resultId);
    assert.deepEqual(replacement.evidence, entry.evidence);
    assert.equal(applied.evidence[0].source, 'settings');
    const memory = createStructuredMemory();
    for (const legacy of [false, true]) {
      memory.restore({version:1, entries:saved.map(e => legacy && e.id === replacement.id ? {...e, origin:'correction', evidence:op.evidence} : e)});
      const context = {personaId:whale, sessionId:room.roomId};
      assert.equal(memory.select({...context, purpose:'rewrite'}).length, 0);
      assert.deepEqual(memory.references([replacement], {...context, purpose:'rewrite'}), []);
      assert.equal(memory.select({...context, purpose:'chat'}).some(e => e.id === replacement.id), !partial);
    }
    await say('回看设置更正 ' + partial);
    assert.equal(readChatInput(f.calls.at(-1)).personalContext?.some(e => e.content === replacement.content) ?? false, !partial);
  }
});

test('identical settings and chat agreements keep independent evidence and lifetimes', () => {
  const entry = {kind:'agreement', scope:'persona', personaId:whale, content:'同一句约定'};
  const evidence = {source:'message', complete:false, quote:'约定', eventId:'m#0', sessionId:'room:test'};
  for (const chatFirst of [false, true]) {
    const memory = createStructuredMemory();
    const chat = () => memory.rememberChat({entry, evidence});
    const settings = () => memory.mutate({action:'add', entry});
    const [first, second] = chatFirst ? [chat(),settings()] : [settings(),chat()];
    assert.notEqual(first.id, second.id);
    assert.deepEqual(memory.select({personaId:whale, purpose:'rewrite'}).map(e=>e.origin), ['manual']);
    assert.deepEqual(memory.select({personaId:whale, purpose:'chat'}).map(e=>e.origin), ['manual']);
  }
});

test('manual room discovery uses whole owner quotes and leaves a rejected source out of later batches', async t => {
  let invalidate = true, batches = 0;
  const f = fixture(t, {script(options) {
    if (!options.system.includes('整理聊天室的用户原话')) return reply();
    const {sources} = JSON.parse(options.messages[0].content[0].text);
    assert.equal(sources.length, 1);
    batches++;
    return jsonReply({entries:[{eventId:sources[0].id, quote:invalidate?'同伴说的话':sources[0].text,
      scope:sources[0].scope, kind:'episode', content:'下周三面试'}]});
  }});
  await f.ready(); await f.request('settings',{memory:true});
  const room = await newRoom(f,[whale]);
  await roomSend(f,room,whale,'下周三要去面试','original');
  const view = await settledRoom(f,room);
  const discover = () => f.request('chat/memory',{action:'discover',room:room.roomId,generation:view.room.generation??0,
    referenceRevision:view.room.referenceRevision??0,scopeKey:view.scopeKey});
  assert.equal(batches,0);
  assert.equal((await discover()).value.error,'chat-memory-source');
  assert.equal((await f.request('memory')).value.entries.length,0);
  invalidate=false;
  assert.deepEqual((await discover()).value,{count:1});
  const [candidate]=(await f.request('memory')).value.entries;
  assert.equal(candidate.status,'candidate'); assert.equal(candidate.origin,'chat'); assert.equal(candidate.scope,'persona');
  assert.equal(candidate.evidence[0].quote,'下周三要去面试');assert.equal(candidate.evidence[0].complete,true);
  await f.request('memory',{action:'reject',id:candidate.id,version:candidate.version});
  assert.equal((await discover()).value.count,0);assert.equal(batches,2);
});

test('discovery excludes quotes, actors, questions and continuing scenes before inference', () => {
  const base={phase:'anchor',user:'周三有面试',recipients:[{id:whale}],scopeKey:'a'};
  const changes=[{}, {phase:'reply'}, {quote:{}}, {user:'会成功吗？'}, {scene:{relation:'continue'}}, {scopeKey:'b'}];
  const room={id:'room:a',memberIds:[whale],turns:changes.map((c,i)=>({...base,messageId:'m'+i,...c}))};
  const sources=candidateSources(room,'a',[]);
  assert.deepEqual(sources.map(s=>s.id),['m0#0']);
  for(const scope of ['room','shared'])assert.throws(()=>verifiedCandidates([{eventId:'m0#0',quote:base.user,scope,kind:'episode',content:base.user}],sources,room,'a'),/chat-memory-source/);
  room.excludedReferences=[{roomId:room.id,generation:0,kind:'user',messageId:'m0'}];
  assert.deepEqual(candidateSources(room,'a',[]),[]);
  assert.throws(()=>chatMemorySource(room,'a',{room:room.id,part:0,messageId:'m0',kind:'episode',scope:'room'}),/chat-memory-source/);
});

test('late bookmarks keep the spoken date of the exact user bubble through restart and asset import', () => {
  const at = date => Date.parse(date + 'T12:00:00Z');
  const userParts = [{id:'part1', text:'我出门了。', at:at('2026-07-31')},
    {id:'part2', text:'今天看见了翠鸟。', at:at('2026-08-01')}];
  const room = {id:'room:home', name:'家', memberIds:[whale], turns:[{messageId:'part1', scopeKey:'a',
    at:userParts[0].at, userParts, user:userParts.map(p=>p.text).join('\n')}]};
  const memory = createStructuredMemory({now:()=>at('2026-11-18')});
  const source = chatMemorySource(room, 'a', {room:room.id, messageId:'part1', part:1, scope:'room', kind:'episode', at:123});
  const entry = memory.rememberChat(source);
  const today = createChatTimeContext(null, at('2026-12-01'));
  const original = {kind:'episode', content:userParts[1].text, source:'用户聊天原话'};
  const expected = {...original, when:'2026 年 8 月', timeBasis:'发言时间'};
  assert.equal(entry.evidence[0].at, userParts[1].at);
  assert.equal(entry.createdAt, at('2026-11-18'));
  const restored = createStructuredMemory();
  restored.restore(memory.snapshot());
  const backup = exportAssets({entries:[entry], rooms:[room], presets:[]}, {type:'memory'});
  const imported = planAssetImport(backup, {entries:[], rooms:[room], presets:[], limit:30}).additions[0];
  for (const item of [entry, restored.snapshot().entries[0], imported]) assert.deepEqual(chatMemoryContext(item, today), expected);
  assert.equal(chatMemoryContext({...entry, occurredAt:at('2026-07-02')}, today).when, '2026 年 7 月');
  const other = {...entry.evidence[0], eventId:'other#0', at:at('2026-11-19')};
  assert.deepEqual(chatMemoryContext({...entry, evidence:[...entry.evidence, other]}, today), original);
  delete backup.memory.entries[0].evidence[0].at;
  assert.deepEqual(chatMemoryContext(planAssetImport(backup, {entries:[], rooms:[room], presets:[], limit:30}).additions[0], today), original);
  const renamed = memory.mutate({action:'update', id:entry.id, version:entry.version, content:'据说看见了翠鸟。', pinned:false});
  const reverted = memory.mutate({action:'update', id:renamed.id, version:renamed.version, content:entry.content, pinned:false});
  assert.equal(chatMemoryContext(reverted, today).source, '整理记录');
});

test('discovery never widens a departed or multi-recipient subset to the room',()=>{
  const memberIds=['a','b','c'];
  const targets=[['departed'],['a','b'],['a'],[],memberIds,['a','removed']];
  const room={id:'room:r',memberIds,turns:targets.map((ids,i)=>({phase:'anchor',user:'明天去看展览',messageId:'m'+i,
    recipients:ids.map(id=>({id})),scopeKey:'scope'}))};
  const read=available=>candidateSources(room,'scope',[],available).map(s=>[s.messageId,s.personaId]);
  assert.deepEqual(read(memberIds),[['m2','a'],['m3',null],['m4',null]]);
  assert.deepEqual(read(['b','c']),[['m3',null]]);
});

test('attached public reply resolves for owner review only and expires with its original room generation',async t=>{
  const {f,say,remember,room}=await setup(t);
  const entry=(await remember({includeReply:true})).value.entry;
  const read=async()=>(await f.request('memory')).value.entries.find(e=>e.id===entry.id);
  assert.ok((await read()).contextNote.text);assert.equal(entry.evidence.length,1);
  const used=await say('提到了什么约定');const body=readChatInput(f.calls.at(-1));assert.ok(body.personalContext.some(e=>e.content===entry.content));
  assert.ok(!JSON.stringify(body.personalContext).includes('contextRef'));
  await f.request('chat',{...room,action:'clear',personaId:whale,revision:used.room.revision,epoch:used.epoch});assert.equal((await read()).contextNote,undefined);
});

for(const action of ['disable','detach','clear'])test('ongoing candidate discovery rejects late output on '+action,async t=>{
  let entered,release,signal;const started=new Promise(r=>entered=r);
  const f=fixture(t,{script:opts=>!opts.system.includes('整理聊天室的用户原话')?reply():(async function*(){
    signal=opts.signal;entered();await new Promise(r=>release=r);yield*jsonReply({entries:[]});
  })()});await f.ready();await f.request('settings',{memory:true});const b=await newRoom(f,[whale]);
  await roomSend(f,b,whale,'下周三有面试','candidate-late');const state=await settledRoom(f,b);
  const outcome=f.request('chat/memory',{action:'discover',room:b.roomId,scopeKey:state.scopeKey,generation:state.room.generation??0,referenceRevision:state.room.referenceRevision??0});
  await started;
  if(action==='disable')await f.request('settings',{memory:false});
  else if(action==='detach')await f.request('chat-context',{action:'detach',...b,sessionId:'work',revision:Number(b.contextKey.split(':').at(-1))});
  else await f.request('chat',{...b,action:'clear',personaId:whale,revision:state.room.revision,epoch:state.epoch});
  const aborted=signal.aborted;release();assert.equal(aborted,true);assert.notEqual((await outcome).status,200);assert.equal((await f.request('memory')).value.entries.length,0);
});
