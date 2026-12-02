import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryTerms, memoryRelevance, recallQuery } from '../lib/memory-recall.js';
import { relativeDay, createChatTimeContext } from '../lib/chat-time.js';
import {createStructuredMemory} from '../lib/structured-memory.js';

test('topic terms keep mixed-language words, remove technical spans and ignore stop words',()=>{
  for (const [input,expected] of [['团子喜欢 Rust 22',['团子','子喜','rust','22']],['今天 the `secret`',[]],['',[]]])
    assert.deepEqual([...memoryTerms(input)],expected);
  assert.ok(memoryRelevance({content:'之前在学 Rust',tags:[],evidence:[]},recallQuery('Rust 学得怎么样')).score>0);
});
test('chat recalls specific topics and ignores incidental two-character words',()=>{
  const memory=createStructuredMemory();
  const contents=['用户养了一只叫团子的猫','用户在准备驾照考试','用户不喜欢吃香菜','用户周末常去爬山','用户上个月和朋友一起去了海边','用户的工作是前端开发'];
  const tags=[['团子','猫'],['驾照']];
  contents.forEach((content,i)=>memory.mutate({action:'add',entry:{kind:'episode',scope:'persona',personaId:'a',content,tags:tags[i]}}));
  for(const [text,expected] of [
    ['团子今天把杯子打翻了',[contents[0]]],['周末去哪玩',[contents[3]]],['这个菜里有香菜吗',[contents[2]]],
    ['我喜欢这首歌',[]],['我们一起看电影吧',[]],['这个工作好难',[]],['今天好累',[]],
    ['开发者大会',[contents[5]]], // Weak but intentional: 开发 is a meaningful topic in both texts.
  ]) {
    const {entries} = memory.selection({purpose:'chat',personaId:'a',text});
    assert.equal(entries.length, contents.length);
    assert.deepEqual(entries.filter(e=>e.basis!=='background').map(e=>e.content),expected,text);
  }
});

test('pinned personal background precedes a related episode and standing chat agreements',()=>{
  const m=createStructuredMemory(), common={kind:'agreement',scope:'session',sessionId:'room:x'};
  for(const content of ['进门打招呼','结尾用短句']) m.rememberChat({entry:{...common,content},
    evidence:{eventId:content,quote:content,complete:true,source:'message',sessionId:common.sessionId}});
  const both=['咖啡拿铁','咖啡摩卡'].map(content=>m.mutate({action:'add',entry:{...common,kind:'episode',content}}));
  m.mutate({action:'pin',id:both[0].id,version:both[0].version,pinned:true});
  const select=text=>m.selection({purpose:'chat',sessionId:common.sessionId,personaId:'a',text});
  const related=select('咖啡');assert.equal(related.entries.length,4);
  assert.deepEqual(related.entries.slice(0,2).map(e=>e.id),both.map(e=>e.id));
  const other=select('今天好累');assert.deepEqual(other.entries.map(e=>e.kind),['episode','agreement','agreement','episode']);
  assert.equal(other.entries[0].basis,'pinned');
});
test('old relevant experience beats recent records and cannot cross persona or report boundaries',()=>{
  let at=100;const memory=createStructuredMemory({now:()=>at++});
  for(const content of ['团子打翻杯子','驾照考试','周末爬山','海边烟花','野外徒步','冬季滑雪'])memory.mutate({action:'add',entry:{kind:'episode',scope:'persona',personaId:'a',content}});
  const options={personaId:'a',text:'团子今天怎么样',purpose:'chat'};
  assert.equal(memory.select(options)[0].content,'团子打翻杯子');
  assert.equal(memory.select({...options,text:'书架'}).length,6);
  for(const patch of [{personaId:'b'}, {purpose:'rewrite'}])assert.deepEqual(memory.select({...options,...patch}),[]);
});
test('coarse time follows local civil dates across midnight, month and year',()=>{
  const time=createChatTimeContext({timeZone:'Asia/Hong_Kong'},Date.parse('2026-01-01T00:01:00+08:00'));
  for(const [date,label] of [['2025-12-31T23:59:00+08:00','昨天'],['2026-01-01T00:00:00+08:00','今天'],['2025-12-20','12 天前'],['2025-12-01','上个月'],['2025-09-01','2025 年 9 月'],['2026-01-02','最近']])assert.equal(relativeDay(Date.parse(date),time),label);
});

test('crowded shared preferences recall an old address or topic when asked in a new room', () => {
  let time = 1;
  const memory = createStructuredMemory({now: () => time++});
  const contents = ['以后叫我岚荞。', '谈菜谱时写清火候。', '推荐电影时写上片长。', '报温度时用摄氏度。',
    '推荐歌曲时带上歌手。', '比较车票时写清是否直达。', '周末出游先列步行路线。'];
  for (const content of contents) memory.mutate({action: 'add', entry: {kind: 'preference', scope: 'shared', content}});
  const select = (text, purpose = 'chat') => memory.select({purpose, personaId: 'p', sessionId: 'room:new', text}).map(e => e.content);
  assert.equal(select('我以前让你怎么称呼我来着？')[0], contents[0]);
  assert.equal(select('菜谱有什么讲究来着？')[0], contents[1]);
  const latestFive = contents.slice(-5).reverse();
  assert.deepEqual(select('嗨'), latestFive);
  assert.deepEqual(select('怎么称呼我？', 'rewrite'), latestFive);
});

test('after a restart unrelated preferences leave space for the requested experience', () => {
  let time = 100;
  const seed = createStructuredMemory({now: () => time++});
  const content = '备用钥匙在蓝边饼干盒里。';
  const key = seed.rememberChat({entry: {kind:'episode', scope:'persona', personaId:'p', content},
    evidence: {eventId:'key#0', quote:content, complete:true, source:'message', sessionId:'room:home'}});
  for (const preference of ['电影要写片长', '歌单要写歌手', '食谱标火候', '标注车票价格', '路线写明车程', '书单带作者']) {
    seed.mutate({action:'add',entry:{kind:'preference',scope:'shared',content:preference}});
  }
  const memory = createStructuredMemory();
  memory.restore(seed.snapshot());
  const read = (text, personaId='p', purpose='chat') => memory.select({text,personaId,purpose,sessionId:'room:new'});
  const recalled = read('出门前从哪里拿备用钥匙？');
  assert.equal(recalled.length, 6);
  assert.ok(recalled.some(e => e.id === key.id));
  assert.equal(recalled.filter(e => e.kind === 'preference').length, 5);
  assert.ok(read('下雨了').some(e=>e.id===key.id && e.basis==='background'));
  for (const entries of [read('备用钥匙', 'other'), read('备用钥匙', 'p', 'rewrite')]) {
    assert.equal(entries.some(e => e.id === key.id), false);
  }
  for (const entry of read('下雨了')) memory.mutate({action:'pin',id:entry.id,version:entry.version,pinned:true});
  assert.ok(read('备用钥匙').every(e => e.pinned));
});

test('a matching experience fits the character budget even with long standing preferences', () => {
  let time = 100;
  const memory = createStructuredMemory({now: () => time++});
  const content = '读书会碰头地点是铜铃花窗。'.repeat(9);
  const meeting = memory.mutate({action:'add',entry:{kind:'episode',scope:'session',sessionId:'room:a',content}});
  for (const word of ['面包','歌单','车票']) {
    memory.mutate({action:'add',entry:{kind:'preference',scope:'shared',content:word.repeat(90)}});
  }
  const entries = memory.select({purpose:'chat',sessionId:'room:a',text:'读书会怎么走？'});
  assert.ok(entries.some(e => e.id === meeting.id));
  assert.equal(entries.length, 4);
  assert.ok(entries.filter(e=>e.kind==='preference').reduce((sum,e) => sum + e.content.length, 0) <= 600);
});

for (const pressure of ['count', 'characters']) for (const protectedBy of ['pin','question']) {
  test(`background never displaces a standing preference under ${pressure} pressure with ${protectedBy}`, () => {
    let at = 100;
    const m = createStructuredMemory({now:() => at++});
    const add = (kind, scope, content) => m.mutate({action:'add', entry:{kind, scope, personaId:'p', content}});
    const text = '用中文告诉我我家猫叫什么名字';
    const instruction = protectedBy === 'pin' ? '车票写明价格' : '用中文回答';
    const shared = add('preference','shared', pressure === 'count' ? instruction : instruction.repeat(5));
    if (protectedBy === 'pin') m.mutate({action:'pin', id:shared.id, version:shared.version, pinned:true});
    const words = pressure === 'count' ? ['食谱','片长','歌单','路程'] : ['食谱','片长','歌单'];
    const persona = words.map(word => add('preference','persona', pressure === 'count' ? word : word.repeat(85)));
    const content = '我家的猫叫红豆。';
    const topic = add('user-fact','persona', pressure === 'count' ? content : content.repeat(10));
    const {entries} = m.selection({purpose:'chat', personaId:'p', audiencePersonaId:'p', text});
    assert.deepEqual(entries.map(e => e.id), [...persona.reverse().map(e => e.id), shared.id, topic.id]);
  });
}

test('a long episode can coexist with a full expression budget', () => {
  const m = createStructuredMemory();
  const context = {kind:'preference', scope:'persona', personaId:'p'};
  const prefs = ['歌单','食谱','路程'].map((word,i) => {
    const e = m.mutate({action:'add', entry:{...context, content:word.repeat(i === 2 ? 30 : 115)}});
    if (i < 2) m.mutate({action:'pin', id:e.id, version:e.version, pinned:true});
    return e;
  });
  const topic = m.mutate({action:'add', entry:{...context, kind:'episode', content:'铜铃花窗'.repeat(45)}});
  const result = m.selection({purpose:'chat', personaId:'p', text:'铜铃花窗'});
  assert.deepEqual(new Set(result.entries.map(e => e.id)), new Set([...prefs,topic].map(e => e.id)));
  assert.deepEqual(result.omitted,[]);
});

test('short English tags require whole tokens even next to Chinese words',()=>{
  const entry={content:'一次课外活动',tags:['AI','go','ui'],evidence:[]};
  assert.deepEqual(memoryRelevance(entry,recallQuery('again good build')),{score:0,tag:false});
  for(const text of ['我学AI','Go!','(UI)']) assert.equal(memoryRelevance(entry,recallQuery(text)).tag,true);
});

test('chat recalls an untagged pet name or meal in everyday phrasing', () => {
  const memory = createStructuredMemory();
  const cat = '我养了一只猫，叫红豆。';
  const breakfast = '我每天早餐都喝无糖豆浆。';
  for (const content of [cat, breakfast, '周末去买了新雨伞。']) {
    memory.rememberChat({entry: {kind: 'episode', scope: 'persona', personaId: 'p', content},
      evidence: {source: 'message', sessionId: 'room:home', eventId: content, quote: content, complete: true}});
  }
  const recall = (text, personaId = 'p') => memory.select({purpose:'chat', sessionId:'room:new', personaId,text})
    .filter(e=>e.basis==='relevant').map(e=>e.content);
  assert.deepEqual(recall('我家的猫叫什么名字？'), [cat]);
  assert.deepEqual(recall('早饭喝什么来着？'), [breakfast]);
  assert.deepEqual(recall('午饭吃点什么？'), []);
  assert.deepEqual(recall('熊猫爱吃什么？'), []);
  assert.deepEqual(recall('我家的猫叫什么名字？', 'other'), []);
});

test('three default chat agreements can recall the oldest without changing their scope or pin priority', () => {
  let t = 1;
  const m = createStructuredMemory({now: () => t++});
  const entries = ['我养了一只猫，叫红豆。', '我每天早餐都喝无糖豆浆。', '备用钥匙放在绿色饼干盒。'].map(content =>
    m.rememberChat({entry: {scope: 'persona', personaId: 'p', kind: 'agreement', content},
      evidence: {source: 'message', complete: true, sessionId: 'room:home', eventId: content, quote: content}}));
  const chosen = () => m.select({purpose: 'chat', personaId: 'p', sessionId: 'room:new', text: '我家的猫叫什么名字？'}).map(e => e.id);
  assert.deepEqual(chosen(), [entries[0].id, entries[2].id, entries[1].id]);
  m.mutate({action: 'pin', id: entries[1].id, version: entries[1].version, pinned: true});
  assert.deepEqual(chosen(), [entries[1].id, entries[0].id, entries[2].id]);
});

test('a one-character pet tag matches a pet word, including nicknames, but not a different animal or code', () => {
  const entry = {content: '红豆睡着了。', tags: ['猫'], evidence: []};
  for (const text of ['猫咪呢？', '小猫睡醒了吗？']) assert.equal(memoryRelevance(entry, recallQuery(text)).tag, true);
  for (const text of ['熊猫吃竹子', '看看 `猫`']) assert.equal(memoryRelevance(entry, recallQuery(text)).score, 0);
  assert.equal(memoryRelevance({content: '青梧是我的幻灯片书签。', tags: [], evidence: []}, recallQuery('我的备用钥匙在哪来着？')).score, 0);
});

test('room agreements outrank identical-key persona agreements and keep their place in the total budget',()=>{
  const m=createStructuredMemory();
  const room=m.rememberChat({entry:{kind:'agreement',scope:'session',sessionId:'room:x',content:'约定先说结果',key:'rule'},
    evidence:{source:'message',complete:true,eventId:'q',sessionId:'room:x',quote:'先说结果'}});
  const other=m.mutate({action:'add',entry:{kind:'agreement',scope:'persona',personaId:'p',content:'另一个约定',key:'rule'}});
  for(let i=0;i<6;i++)m.mutate({action:'add',entry:{kind:'preference',scope:'shared',key:'key'+i,content:'偏好'+i}});
  const {entries,omitted}=m.selection({purpose:'chat',sessionId:'room:x',personaId:'p',text:'继续'});
  assert.equal(entries.length,6);assert.ok(entries.some(e=>e.id===room.id));assert.ok(omitted.some(e=>e.id===other.id&&e.reason==='overridden'));
});

test('chat fills independent expression and personal budgets, ordered by pin, relevance, stability and recency', () => {
  let at = 1;
  const memory = createStructuredMemory({now:()=>at++});
  const add = (kind,label,size) => memory.mutate({action:'add',entry:{kind,scope:'persona',personaId:'p',content:label.padEnd(size,'。')}});
  const instructions = Array.from({length:5},(_,i)=>add('preference','偏好'+i,120));
  const pinned = add('episode','靠窗',60);
  memory.mutate({action:'pin',id:pinned.id,version:pinned.version,pinned:true});
  const match = add('episode','青梧',60);
  const habit = add('user-preference','面包',60);
  const fact = add('user-fact','阿团',60);
  const others = Array.from({length:9},(_,i)=>add('episode','经历'+i,60));
  const ctx = {purpose:'chat',personaId:'p',sessionId:'room:new',audiencePersonaId:'p',text:'青梧'};
  const {entries,omitted} = memory.selection(ctx);
  assert.deepEqual(entries.slice(0,5).map(e=>e.id), instructions.reverse().map(e=>e.id));
  assert.deepEqual(entries.slice(5).map(e=>e.id), [pinned,match,fact,habit,...others.slice(-6).reverse()].map(e=>e.id));
  assert.deepEqual(entries.slice(5,9).map(e=>e.basis), ['pinned','relevant','background','background']);
  assert.ok(omitted.every(e=>e.reason==='limit'));
  assert.deepEqual(memory.references(entries,ctx).map(e=>e.id),entries.map(e=>e.id));
  assert.equal(memory.select({...ctx,purpose:'rewrite'}).length,5);
  assert.equal(memory.references(entries,{...ctx,purpose:'rewrite'}).length,5);
});
