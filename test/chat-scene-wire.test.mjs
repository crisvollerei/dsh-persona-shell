import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDirectorRequest,parseDirectorResponse} from '../lib/chat-director-wire.js';
import {directedOpinionHandback} from '../lib/chat-director.js';

const ref=id=>({roomId:'room',generation:0,kind:'user',messageId:id});
function options(topic='old-user'){
  return{message:'其他人的看法呢',members:[{id:'a',name:'甲'}],events:[{id:'current',author:{role:'user',name:'我'},messages:['其他人的看法呢']}],
    states:[{id:'a',level:0,normalRemaining:3,peerRemaining:1,normalReady:true,peerReady:false,pendingEventIds:['current'],normalPendingEventIds:['current']}],
    sources:[{id:'work',name:'已接入的工作会话'}],sourceIds:['work'],sceneCatalog:{
      options:[{key:'F',relation:'fresh',frame:{privateMemory:'DO_NOT_COPY'}},{key:'C1',relation:'continue',target:'t1'},{key:'P1',relation:'pause',target:'t1'},{key:'R1',relation:'resume',target:'t1'}],
      topics:[{id:'t1',ref:ref(topic),text:'先前的共同任务',parts:[{ref:ref(topic),text:'先前的共同任务'}],responses:[],omittedResponses:0}],current:null,omittedTopics:0,
    }};
}
const body=o=>JSON.parse(buildDirectorRequest(o).user);

test('a follow-up can yield the floor to the user or route an unfinished step with and without work sources',()=>{
  const base=options();
  const message='你们各给个名字，我来挑。';
  const user={id:'u',author:{role:'user'},messages:[message]};
  const first={id:'one',author:{role:'assistant',id:'a',name:'甲'},messages:['我取名「星河」。'],replyTo:{to:'user',eventId:'u',index:0}};
  const members=[...base.members,{id:'b',name:'乙'}];
  const states=[{...base.states[0],id:'b',pendingEventIds:['u','one'],normalPendingEventIds:['u','one']}];
  for(const sources of [[],base.sources]){
    const request=buildDirectorRequest({requestLocal:true,phase:'followup',message,events:[user,first],members,states,sources});
    if(sources.length){
      assert.match(request.system,/沉默、改题或角色自称已解决不代表用户回答/);
      assert.match(request.system,/不需要被催问。只有等某位冷却后还需要核对才用 IDLE/);
    }
    const payload=JSON.parse(request.user);
    assert.equal(payload.events.at(-1).messages[0],first.messages[0]);
    const second=request.choices.find(c=>c.id==='b'&&c.to==='user');
    assert.equal(request.parse(second.choiceId).next.id,'b');
    assert.equal(request.parse('WAIT').waitForUser,true);
  }
});

test('a compact scene choice binds the original actor and independent source selection without copying a frame',()=>{
  const o=options(),value=body(o),choice=value.choices[0].choiceId;
  const continued=parseDirectorResponse(`${choice} s1 C1`,o);
  assert.equal(continued.basis,'model');assert.equal(continued.next.id,'a');assert.equal(continued.sceneKey,'C1');
  assert.equal(continued.context.work,'required');assert.deepEqual(continued.context.sourceIds,['work']);
  const paused=parseDirectorResponse(`${choice} N P1`,o);
  assert.equal(paused.sceneKey,'P1');assert.equal(paused.context.work,'not-needed');assert.deepEqual(paused.context.sourceIds,[]);
  assert.doesNotMatch(JSON.stringify(value.sceneCatalog),/DO_NOT_COPY|"frame"/);
  assert.equal(parseDirectorResponse(`${choice} N`,o).sceneKey,undefined,'an old source-only answer does not invent a scene');
});

test('scene state cannot be forged, extended or replayed over a different public topic catalogue',()=>{
  const o=options(),choice=body(o).choices[0].choiceId;
  for(const wire of [`${choice} N C99`,`${choice} s2 C1`,`${choice} N C1 extra`,`${choice} N {"focus":"foreign"}`]){
    const result=parseDirectorResponse(wire,o);assert.equal(result.basis,'invalid',wire);assert.equal(result.next,null);
  }
  assert.equal(parseDirectorResponse(`${choice} N C1`,options('another-topic')).basis,'invalid','the action stamp also binds the projected scene evidence');
});

test('a scene-aware stop may retain a grounded transition while a bare stop grants no relation',()=>{
  const o=options(),stopped=parseDirectorResponse('WAIT N P1',o);
  assert.equal(stopped.basis,'model');assert.equal(stopped.next,null);assert.equal(stopped.waitForUser,true);assert.equal(stopped.sceneKey,'P1');
  assert.equal(parseDirectorResponse('IDLE N F',o).waitForUser,false);
  assert.equal(parseDirectorResponse('WAIT',o).sceneKey,undefined);
  assert.equal(parseDirectorResponse('WAIT N P99',o).basis,'invalid');
});

test('an empty-room WAIT N pause grants no speaker, work or scene, including with attached work sources',()=>{
  const fresh={key:'F',relation:'fresh'};
  const empty={...options(),sources:[],sourceIds:[],requestLocal:true,sceneCatalog:{options:[fresh],topics:[],current:null,omittedTopics:0}};
  const request=buildDirectorRequest(empty);
  assert.match(request.system,/当前没有旧话题/);
  assert.doesNotMatch(request.system,/continue 接着对应旧话题/);
  for(const wire of ['WAIT N pause','WAIT  N  PAUSE','WAIT pause']) {
    const stop=request.parse(wire);
    assert.equal(stop.basis,'model',wire);assert.equal(stop.waitForUser,true);assert.equal(stop.next,null);
    assert.equal(stop.sceneKey,undefined);assert.equal(stop.context.work,'not-needed');assert.deepEqual(stop.context.sourceIds,[]);
  }
  const emptyWithWork=buildDirectorRequest({...empty,sources:options().sources,sourceIds:options().sourceIds});
  const workStop=emptyWithWork.parse('WAIT N pause');
  assert.equal(workStop.basis,'model');assert.equal(workStop.waitForUser,true);assert.equal(workStop.next,null);
  assert.equal(workStop.sceneKey,undefined);assert.equal(workStop.context.work,'not-needed');assert.deepEqual(workStop.context.sourceIds,[]);
  assert.equal(emptyWithWork.parse('WAIT pause').basis,'invalid','attached work sources still require explicit N');
  for(const wire of ['WAIT N P1','WAIT N resume','IDLE N pause','WAIT U pause','WAIT s1 pause','c1 N pause','WAIT N pause\nSCENE | 再等等']) {
    assert.equal(request.parse(wire).basis,'invalid',wire);
    assert.equal(emptyWithWork.parse(wire).basis,'invalid',wire);
  }
  const prior=options().sceneCatalog;
  assert.match(buildDirectorRequest({...empty,sceneCatalog:prior}).system,/continue 接着对应旧话题/);
  for(const variant of [
    {sceneCatalog:prior},
    {sceneCatalog:{...prior,options:[fresh]}},
    {sceneCatalog:{...empty.sceneCatalog,omittedTopics:1}},
    {sceneCatalog:{...empty.sceneCatalog,options:[{key:'K',relation:'fresh'}]}},
  ]) assert.equal(buildDirectorRequest({...empty,...variant}).parse('WAIT N pause').basis,'invalid');
  assert.equal(buildDirectorRequest({...empty,sceneCatalog:prior}).parse('WAIT N P1').sceneKey,'P1');
});

test('compact followup carries member identity, bounded recent history and optional cN | goal cues safely',()=>{
  const longIdentity='性格简述'.repeat(40);
  const members=[
    {id:'a',name:'大肥鱼',builtin:true},
    {id:'b',name:'小肥鱼',builtin:true},
    {id:'c',name:'路人丙',pack:{identity:longIdentity,voice:['直白']}},
  ];
  const u={id:'u1',author:{role:'user',name:'我'},messages:['你怎么看小肥鱼？'],recipients:[{id:'a',name:'大肥鱼'}]};
  const a={id:'a1',author:{role:'assistant',id:'a',name:'大肥鱼'},messages:['她嘴硬心软。'],replyTo:{to:'user',eventId:'u1',index:0}};
  const b={id:'b1',author:{role:'assistant',id:'b',name:'小肥鱼'},messages:['才不是呢！'],replyTo:{to:'user',eventId:'u1',index:0}};
  const history=[
    {messageId:'h1',user:'第一轮旧话',recipients:[],phase:'respond',recipientId:'a',speakerName:'大肥鱼',status:'ready',assistant:['旧答一']},
    {messageId:'h2',user:'第二轮旧话',recipients:[],phase:'respond',recipientId:'a',speakerName:'大肥鱼',status:'ready',assistant:['旧答二']},
    {messageId:'h3',user:'第三轮旧话',recipients:[],phase:'respond',recipientId:'b',speakerName:'小肥鱼',status:'ready',assistant:['旧答三']},
  ];
  const opts={
    requestLocal:true,phase:'followup',message:u.messages[0],recipients:[{id:'a',name:'大肥鱼'}],
    members,events:[u,a,b],history,
    states:[
      {id:'a',level:1,spokenCount:1,normalRemaining:2,peerRemaining:1,normalReady:false,peerReady:false,availability:'cooling',pendingEventIds:['b1'],normalPendingEventIds:['b1']},
      {id:'b',level:1,spokenCount:1,normalRemaining:2,peerRemaining:1,normalReady:false,peerReady:false,availability:'cooling',pendingEventIds:[],normalPendingEventIds:[]},
      {id:'c',level:0,spokenCount:0,normalRemaining:3,peerRemaining:1,normalReady:true,peerReady:false,availability:'ready',pendingEventIds:['u1','a1','b1'],normalPendingEventIds:['u1','a1','b1']},
    ],
  };
  const req=buildDirectorRequest(opts),payload=JSON.parse(req.user);
  assert.equal(payload.phase,'followup');
  assert.equal(payload.history.length,2,'compact followup keeps at most two recent prior groups');
  assert.deepEqual(payload.history.map(item=>item.user),['第二轮旧话','第三轮旧话']);
  const cCard=payload.members.find(m=>m.id==='c');
  assert.ok(cCard.identity && cCard.identity.length<=100,'compact followup preserves concise member identity');
  const userChoice=payload.choices.find(c=>c.id==='c'&&c.to==='user');
  const cued=req.parse(`${userChoice.choiceId} | 顺口夸一句小肥鱼`);
  assert.equal(cued.basis,'model');
  assert.equal(cued.next.id,'c');
  assert.equal(cued.next.goal,'顺口夸一句小肥鱼');
  assert.equal(cued.next.fromFollowupCue,true);
  assert.equal(cued.next.contribution,undefined);
  assert.equal(directedOpinionHandback(opts,cued.next),true,'compact goal cues still respect directedOpinionHandback');
  assert.equal(req.parse(userChoice.choiceId.toUpperCase()+'|直接接话').next.goal,'直接接话');
  assert.equal(req.parse(`${userChoice.choiceId} | 接话\r\n`).next.goal,'接话');
  assert.equal(req.parse(`${userChoice.choiceId} | 接话\t`).basis,'invalid');
  assert.equal(req.parse(userChoice.choiceId).basis,'model','bare choiceId stays valid');
  assert.equal(req.parse(userChoice.choiceId).next.fromFollowupCue,undefined);
  assert.equal(req.parse('WAIT').waitForUser,true);
  assert.equal(req.parse('IDLE').waitForUser,false);
  for(const bad of ['WAIT | 轮到用户','IDLE | 等冷却','c99 | 不存在',`${userChoice.choiceId} |   `,`${userChoice.choiceId} | 含\t制表`,`${userChoice.choiceId} | ${'字'.repeat(181)}`,`${userChoice.choiceId} | 第一行\n第二行`,`${userChoice.choiceId} | 点\nSCENE | 方向`])
    assert.equal(req.parse(bad).basis,'invalid',bad);
  const opening=buildDirectorRequest({...options(),requestLocal:true});
  assert.equal(opening.parse('c1 | 试图跳过work和scene').basis,'invalid','non-compact requests reject cN | goal');
  assert.equal(opening.parse(JSON.stringify({choiceId:'c1',goal:'开场的有界目标。'})).next.fromFollowupCue,undefined);
});

test('a source-free local stop can name an offered scene directly; a lone C1 still selects a speaker',()=>{
  const o={...options(),requestLocal:true,sources:[],sourceIds:[]};
  const prepared=buildDirectorRequest(o),withWork=buildDirectorRequest({...options(),requestLocal:true});
  for(const stop of ['WAIT','IDLE']) for(const key of ['F','C1','P1','R1']) {
    const wire=`${stop} ${key}`,result=prepared.parse(wire);
    assert.equal(result.basis,'model',wire);
    assert.deepEqual(result,prepared.parse(`${stop} N ${key}`));
    assert.equal(result.next,null);assert.equal(result.sceneKey,key);assert.deepEqual(result.context.sourceIds,[]);
    assert.equal(result.waitForUser,stop==='WAIT');
    assert.equal(withWork.parse(wire).basis,'invalid');
    assert.equal(parseDirectorResponse(wire,o).basis,'invalid');
  }
  assert.equal(prepared.parse('C1').next.id,'a');
  for(const wire of ['WAIT C2','WAIT c1','WAIT C1 extra','IDLE C1 R1','WAIT\nC1','WAIT s1','WAIT C1。'])
    assert.equal(prepared.parse(wire).basis,'invalid',wire);
});
