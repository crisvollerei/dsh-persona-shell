import test from 'node:test';
import assert from 'node:assert/strict';
import { directorHistory } from '../lib/chat-quote.js';
import { recentChatHistory } from '../lib/chat-prompt.js';
import { fixture, newRoom, roomSend, roomState, settledRoom, whale, reply, readChatInput } from './helpers/persona-chat-host.mjs';

const base = { roomId: 'history-room', generation: 2 };
const userRef = messageId => ({ ...base, kind: 'user', messageId });
const replyRef = index => ({ ...base, kind: 'assistant', turnId: 'res', attemptId: 'attempt', index });
const group = (messageId, user, extra = {}) => ({ messageId, user, phase: 'anchor', scopeKey: 'current', ...extra });
const wire = text => (async function* () { yield { type: 'text-delta', text }; yield { type: 'finish', reason: { kind: 'stop' } }; })();

test('director history filters each original part and resolves nested quotes at their original positions', () => {
  const source = group('head', 'visible start\nhidden part\nvisible end', { userParts: [
    { id: 'head', text: 'visible start' }, { id: 'middle', text: 'hidden part' }, { id: 'tail', text: 'visible end' }
  ] });
  const response = { ...source, userParts: undefined, id: 'res', attemptId: 'attempt', phase: 'primary', status: 'ready',
    recipientId: 'actor', speakerName: 'Actor', assistant: ['visible first', 'hidden reply', 'visible last'] };
  const nested = ref => group('quote', 'visible quoting message', { quote: { ref, author: { role: 'user' }, text: 'unverified cached quote' } });
  const room = { id: base.roomId, generation: base.generation, excludedReferences: [userRef('middle'), replyRef(1)],
    turns: [source, response, group('foreign-scope', 'hidden scope', { scopeKey: 'old' })] };
  for (const [ref, expected] of [
    [replyRef(2), 'visible last'], [userRef('tail'), 'visible end'], [replyRef(1), undefined], [userRef('middle'), undefined],
    [userRef('foreign-scope'), undefined], [{ ...replyRef(2), generation: 1 }, undefined],
    [{ ...replyRef(2), roomId: 'another-room' }, undefined], [{ ...replyRef(2), attemptId: 'previous-attempt' }, undefined]
  ]) {
    const history = directorHistory({ ...room, turns: [...room.turns, nested(ref)] }, 'current-message', 'current');
    const recent = recentChatHistory(history);
    assert.doesNotMatch(JSON.stringify(history), /hidden|unverified/);
    assert.equal(recent[0].user, 'visible start\nvisible end');
    assert.deepEqual(recent[0].assistant, ['visible first', 'visible last']);
    assert.equal(recent[1].quotedMessage?.text, expected);
  }
  const headHidden = directorHistory({ ...room, excludedReferences: [userRef('head')], turns: [
    group('earlier', 'quote only'), { ...source, quote: { ref: userRef('earlier') } }, response
  ] }, 'new', 'current');
  assert.equal(recentChatHistory(headHidden)[1].user, 'hidden part\nvisible end');
  assert.equal(recentChatHistory(headHidden)[1].quotedMessage, undefined);
});

test('a resumed scene omits parked history and nested quotations automatically pulled from it', () => {
  const room = { id: base.roomId, generation: base.generation, turns: [group('root', 'active topic'),
    group('parked', 'parked topic'), group('continued', 'active follow-up', { quote: { ref: userRef('parked') } })] };
  const scene = { relation: 'resume', focus: userRef('root'), trigger: userRef('new'), transition: { trigger: userRef('new'), reply: null },
    activeUserGroups: [[userRef('root')], [userRef('continued')]], relatedReplies: [] };
  const history = recentChatHistory(directorHistory(room, 'new', 'current', scene));
  assert.deepEqual(history.map(item => item.user), ['active topic', 'active follow-up']);
  assert.equal(history.at(-1).quotedMessage, undefined);
});

test('normal Host omits paused text in both opening and compact follow-up but permits a current manual quote', async t => {
  const hiddenUser = 'paused user sentence', hiddenReply = 'paused middle reply', retainedReply = 'visible neighbour';
  const f = fixture(t, { directorScript: request => {
    const body = readChatInput(request);
    return wire(body.events.some(e => e.author.role === 'assistant') ? 'WAIT' : body.choices[0].choiceId);
  }, script: request => reply(readChatInput(request).message === hiddenUser ? [hiddenReply, retainedReply] : ['ok']) });
  await f.ready();
  const room = await newRoom(f), revision = Number(room.contextKey.split(':').at(-1));
  const binding = await f.request('chat-context', { action: 'detach', ...room, sessionId: 'work', revision });
  assert.equal(binding.status, 200);
  room.contextKey = binding.value.id + ':' + binding.value.revision;
  assert.equal((await roomSend(f, room, whale, hiddenUser, 'first')).status, 200);
  let state = await settledRoom(f, room);
  const old = state.room.turns.find(turn => turn.status === 'ready' && turn.phase !== 'anchor');
  const ref = { roomId: room.roomId, generation: state.room.generation ?? 0, kind: 'user', messageId: old.messageId };
  const quoted = await f.request('chat', { action: 'send', ...room, personaId: whale, content: '将这句留作今天的讨论',
    requestId: 'quote', quote: ref, revision: state.room.revision, epoch: state.epoch });
  assert.equal(quoted.status, 200);
  state = await settledRoom(f, room);
  for (const source of [ref, { roomId: ref.roomId, generation: ref.generation, kind: 'assistant', turnId: old.id, attemptId: old.attemptId, index: 0 }]) {
    const ledger = (await f.request('chat-references?room=' + encodeURIComponent(room.roomId))).value;
    assert.equal((await f.request('chat-references', { roomId: room.roomId, ref: source, referenceRevision: ledger.referenceRevision,
      epoch: ledger.epoch, excluded: true })).status, 200);
  }
  assert.equal((await f.request('chat-rooms', { action: 'update', ...room, targetPersonaIds: [], configRevision: state.room.configRevision,
    epoch: state.epoch })).status, 200);
  const firstNew = f.directors.length;
  assert.equal((await roomSend(f, room, whale, '新话题', 'new-topic')).status, 200);
  state = await settledRoom(f, room);
  assert.equal(state.directorFailure, null);
  const requests = f.directors.slice(firstNew).map(request => JSON.parse(request.messages.at(-1).content[0].text));
  assert.deepEqual(requests.map(body => body.phase ?? 'opening'), ['opening', 'followup']);
  for (const body of requests) {
    assert.ok(!JSON.stringify(body).includes(hiddenUser));
    assert.ok(!JSON.stringify(body).includes(hiddenReply));
    assert.ok(JSON.stringify(body.history).includes(retainedReply));
    assert.ok(!body.history.some(item => item.quotedMessage));
  }
  const current = await roomState(f, room), last = f.directors.length;
  assert.equal((await f.request('chat', { action: 'send', ...room, personaId: whale, content: '只看我现在引用的这一句', requestId: 'manual',
    revision: current.room.revision, epoch: current.epoch, quote: ref })).status, 200);
  await settledRoom(f, room);
  assert.equal(readChatInput(f.directors[last]).quotedMessage?.text, hiddenUser);
});
