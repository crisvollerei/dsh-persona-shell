import test from 'node:test';
import assert from 'node:assert/strict';
import {createStructuredMemory} from '../lib/structured-memory.js';
import {chatMemoryContext} from '../lib/chat-memory.js';
import {createChatTimeContext} from '../lib/chat-time.js';

test('a corrected memory keeps distinct dates for the new wording and the old event across restart', () => {
  const july = Date.UTC(2026, 6, 8), november = Date.UTC(2026, 10, 18), december = Date.UTC(2026, 11, 1);
  let now = july;
  const memory = createStructuredMemory({now: () => now});
  const add = occurredAt => memory.mutate({action:'add', entry:{kind:'episode', scope:'persona', personaId:'p',
    content:'雨靴放进了' + (occurredAt ? '蓝' : '红') + '柜。', occurredAt}});
  const event = add(july), note = add();
  now = november;
  const proposal = memory.mutate({action:'propose', id:event.id, version:1, operation:'revise',
    statement:'收拾屋子换了地方。', content:'今天把雨靴放到了后门。'});
  const updated = memory.mutate({action:'update', id:note.id, version:1, pinned:false, content:'雨靴放进了绿柜。'});
  now = december;
  const {resultId} = memory.mutate({action:'confirm', id:proposal.id, version:proposal.version});
  memory.mutate({action:'pin', id:resultId, version:1, pinned:true});
  memory.mutate({action:'update', id:note.id, version:updated.version, content:updated.content, pinned:true});
  const snapshot = memory.snapshot();
  const context = createChatTimeContext(null, now);
  // Upgrading from a store which still has the confirmed correction in its ledger.
  delete snapshot.entries.find(e => e.id === resultId).wordingAt;
  memory.restore(snapshot);
  const read = id => chatMemoryContext(memory.snapshot().entries.find(e => e.id === id), context);
  assert.deepEqual(read(resultId), {kind:'episode', source:'整理记录', content:'今天把雨靴放到了后门。',
    when:'2026 年 11 月（13 天前）', timeBasis:'更正时间', previousEventWhen:'2026 年 7 月'});
  assert.equal(read(note.id).previousRecordWhen, '2026 年 7 月');
  assert.equal(read(note.id).when, '2026 年 11 月（13 天前）');
});

test('capacity preserves active, pinned and recent audit records and clears an expired session first',()=>{
  let at=10;const m=createStructuredMemory({now:()=>at});
  const add=(n,extra={})=>m.mutate({action:'add',entry:{content:'记录'+n,kind:'context',scope:'session',sessionId:'work',expiresAt:null,...extra}});
  const pinned=add(0,{expiresAt:11});m.mutate({action:'pin',id:pinned.id,version:1,pinned:true});
  const expired=add(1,{expiresAt:11});for(let i=2;i<200;i++)add(i);
  at=12;add('新');assert.ok(m.snapshot().entries.some(e=>e.id===pinned.id));assert.equal(m.snapshot().entries.some(e=>e.id===expired.id),false);
  assert.throws(()=>add(201),e=>e.message==='memory-capacity' && e.capacity.cleanable===0);
});
const agreement = {kind:'agreement',scope:'persona',personaId:'p1',content:'用户希望汇报先说结论再说细节'};
const roomQuote = (id, quote, complete=true) => ({eventId:id,quote,complete,source:'message',sessionId:'room:x'});

for (const scope of [{scope:'shared'}, {scope:'persona', personaId:'p1'}, {scope:'session', sessionId:'work'}]) {
  test(`expired ${scope.scope} entries allow the same text to be saved and reviewed again`, () => {
    let at = 10;
    const m = createStructuredMemory({now:() => at});
    const active = {kind:'preference', ...scope, content:'路线写明车程'};
    const candidate = {...active, content:'食谱标明火候'};
    const old = m.mutate({action:'add', entry:{...active, expiresAt:11}});
    const oldReview = m.mutate({action:'propose-add', entry:{...candidate, expiresAt:11}});
    at = 11;
    const fresh = m.mutate({action:'add', entry:{...active, expiresAt:20}});
    const freshReview = m.mutate({action:'propose-add', entry:{...candidate, expiresAt:20}});
    assert.notEqual(fresh.id, old.id);
    assert.notEqual(freshReview.targetId, oldReview.targetId);
    assert.throws(() => m.mutate({action:'confirm', ...oldReview}), /memory-conflict/);
    m.mutate({action:'confirm', ...freshReview});
    assert.deepEqual(new Set(m.select({...scope, personaId:'p1', sessionId:'work'}).map(e => e.id)), new Set([fresh.id, freshReview.targetId]));
    assert.equal(m.capacity().cleanable, 2);
    m.mutate({action:'cleanup', revision:m.revision()});
    assert.deepEqual(m.snapshot().entries.map(e => e.id), [fresh.id, freshReview.targetId]);
  });
}

test('a new bubble can save the same expired fact indefinitely with its own evidence', () => {
  let at = 10;
  const m = createStructuredMemory({now:() => at});
  const content = '我家猫叫红豆。';
  const save = (eventId, expiresAt) => m.rememberChat({
    entry:{kind:'user-fact', scope:'persona', personaId:'p1', content, expiresAt},
    evidence:{...roomQuote(eventId,content), at},
  });
  const old = save('then#0', 11);
  at = 12;
  const fresh = save('now#0', null);
  m.restore(m.snapshot());
  const [selected] = m.select({purpose:'chat', sessionId:'room:new', personaId:'p1', audiencePersonaId:'p1', text:'我家猫叫什么'});
  assert.notEqual(selected.id, old.id);
  assert.equal(selected.id, fresh.id);
  assert.equal(selected.expiresAt, null);
  assert.deepEqual(selected.evidence.map(ref => ref.eventId), ['now#0']);
});

test('a merge using another bubble verbatim takes the speaking date from that bubble', () => {
  const now = Date.UTC(2026, 11, 1), memory = createStructuredMemory({now:()=>now});
  const save = (id, color, at) => {
    const content = `今天整理玄关时我把雨靴放在门边的${color}柜子里。`;
    return memory.rememberChat({entry:{...agreement,kind:'episode',content},evidence:{...roomQuote(id,content),at}});
  };
  const old = save('one','蓝',Date.UTC(2026, 6, 8));
  const newer = save('two','绿',Date.UTC(2026, 10, 18));
  const merged = memory.mutate({action:'merge', keep:old.id, refs:[old,newer], content:newer.content});
  const context = chatMemoryContext(merged, createChatTimeContext(null, now));
  assert.equal(context.timeBasis,'发言时间');
  assert.equal(context.when,'13 天前');
});

test('merge retains the chosen wording and its speaking date even when its evidence comes fifth', () => {
  const now = Date.UTC(2026, 11, 1), memory = createStructuredMemory({now:() => now});
  const entry = {...agreement, kind:'episode', content:'今天整理玄关时我把雨靴放在门边的蓝柜子里。'};
  let old;
  for (let i = 0; i < 4; i++) old = memory.rememberChat({entry, evidence:{...roomQuote('old' + i, entry.content), at:Date.UTC(2026, 6, 8)}});
  const desired = entry.content.replace('蓝','绿');
  const newer = memory.rememberChat({entry:{...entry, content:desired}, evidence:{...roomQuote('new',desired), at:Date.UTC(2026, 10, 18)}});
  const merged = memory.mutate({action:'merge', keep:old.id, refs:[old,newer], content:desired});
  memory.restore(memory.snapshot());
  const kept = memory.snapshot().entries.find(e => e.id === merged.id);
  assert.equal(kept.evidence.length, 4);
  assert.ok(kept.evidence.some(e => e.eventId === 'new'));
  assert.deepEqual(chatMemoryContext(kept, createChatTimeContext(null, now)), {
    kind:'episode', content:desired, source:'用户聊天原话', when:'13 天前', timeBasis:'发言时间',
  });
});

test('mixed chat and manual agreements have separate merge groups and a direct merge leaves both untouched',()=>{
  const m=createStructuredMemory();
  const a=m.mutate({action:'add',entry:agreement});
  const b=m.rememberChat({entry:{...agreement,content:agreement.content+'吧'},evidence:roomQuote('chat:1#0','汇报先说结论再说细节吧')});
  assert.deepEqual(m.capacity().similar,[]);
  const before=m.snapshot();
  for (const keep of [a,b]) assert.throws(()=>m.mutate({action:'merge',keep:keep.id,refs:[a,b],content:agreement.content}),/invalid-memory-merge/);
  assert.deepEqual(m.snapshot(),before);
  assert.deepEqual(m.select({personaId:'p1',sessionId:'w',purpose:'rewrite'}).map(e=>e.id),[a.id]);
});

test('merging chat agreements keeps complete room evidence even when partial quotes fill the evidence budget',()=>{
  const m=createStructuredMemory();let a;
  for (let i=0;i<4;i++) a=m.rememberChat({entry:agreement,evidence:roomQuote('fragment'+i,'先说结论',false)});
  const full=roomQuote('chat:1#0','汇报先说结论再说细节吧');
  const b=m.rememberChat({entry:{...agreement,content:agreement.content+'吧'},evidence:full});
  const [refs]=m.capacity().similar;
  const merged=m.mutate({action:'merge',keep:a.id,refs,content:agreement.content});
  assert.equal(merged.origin,'chat');assert.equal(merged.evidence.length,4);assert.deepEqual(merged.evidence[0],full);
  assert.equal(m.versionStatus(b.id),'superseded');
  assert.deepEqual(m.select({purpose:'chat',personaId:'p1'}).map(e=>e.id),[a.id]);
  assert.deepEqual(m.select({purpose:'rewrite',personaId:'p1'}),[]);
});

test('manual merges preserve report access, require current versions and cannot cross persona scopes',()=>{
  const m=createStructuredMemory();
  const add=entry=>m.mutate({action:'add',entry});
  const a=add(agreement), b=add({...agreement,content:agreement.content+'吧'}), other=add({...agreement,personaId:'p2'});
  const merge=refs=>m.mutate({action:'merge',keep:a.id,refs,content:'用户希望汇报先说结论'});
  assert.throws(()=>merge([a,other]),/memory-conflict/);
  const merged=merge([a,b]);assert.equal(merged.origin,a.origin);
  assert.deepEqual(m.select({purpose:'rewrite',personaId:'p1'}),[merged]);
  assert.equal(m.versionStatus(b.id),'superseded');assert.throws(()=>merge([a,b]),/memory-conflict/);
});

test('a single extra modifier still permits a near-duplicate suggestion',()=>{
  const m=createStructuredMemory();
  const refs=['用户喜欢喝咖啡','用户很喜欢喝咖啡'].map(content=>{
    const {id,version}=m.mutate({action:'add',entry:{...agreement,kind:'episode',content}});return {id,version};
  });
  assert.deepEqual(m.capacity().similar,[refs]);
});
test('room quote evidence cannot be moved by edits or restored with a mismatched scope',()=>{
  const m=createStructuredMemory();
  const evidence={sessionId:'room:one',source:'message',complete:true,eventId:'original#0',quote:'先说重点'};
  const entry=m.rememberChat({entry:{scope:'session',sessionId:'room:one',kind:'agreement',content:evidence.quote},evidence});
  for (const scope of [{scope:'session',sessionId:'room:two'},{scope:'persona',personaId:'other'}]) {
    assert.throws(()=>m.mutate({action:'update',id:entry.id,version:entry.version,...scope,content:'新措辞',pinned:false}),/invalid-memory-scope/);
    assert.deepEqual(m.snapshot().entries,[entry]);
  }
  for (const refs of [[evidence],[{...evidence,sessionId:'room:two'},evidence]]) {
    const bad={...entry,sessionId:'room:two',evidence:refs};
    m.restore({version:1,entries:[bad]});
    assert.equal(m.snapshot().entries[0].status,'rejected');
    assert.deepEqual(m.select({purpose:'chat',sessionId:'room:two'}),[]);
    assert.deepEqual(m.references([bad],{purpose:'chat',sessionId:'room:two'}),[]);
  }
});

test('duplicate observations and manual merges keep complete evidence before filling four slots with fragments',()=>{
  const m=createStructuredMemory();
  const complete=roomQuote('full','真正完整的原话');
  m.rememberChat({entry:agreement,evidence:complete});
  for(let i=0;i<5;i++)m.rememberChat({entry:agreement,evidence:roomQuote('partial'+i,'片段',false)});
  assert.deepEqual(m.select({purpose:'chat',personaId:'p1'})[0].evidence[0],complete);
  const a=m.mutate({action:'add',entry:{...agreement,kind:'episode'}});
  const b=m.mutate({action:'add',entry:{...agreement,kind:'episode',content:agreement.content+'呢'}});
  const fragments=Array.from({length:4},(_,i)=>({eventId:'s'+i,quote:'部分',source:'settings',complete:false}));
  m.restore({version:1,entries:[{...a,evidence:fragments},b]});
  const merged=m.mutate({action:'merge',refs:[a,b],keep:a.id,content:a.content});
  assert.equal(merged.evidence.length,4);assert.deepEqual(merged.evidence[0],b.evidence[0]);
  assert.deepEqual(m.references([merged],{purpose:'chat',personaId:'p1'}),[merged]);
});
