import test from 'node:test';
import assert from 'node:assert/strict';
import { inbound, NOTICE_TYPES } from '../../src/qqadapter.js';
import { validateEvent } from '../../src/event.js';
import { INBOUND_ACTIONS, messageDedupeKey, noticeDedupeKey, selfLoopOf, noticeDecision, buildUtteranceEvent, buildNoticeEvent, ingestInbound } from '../../src/inboundflow.js';
const T = (text) => ({ type: 'text', data: { text } }), AT = (qq) => ({ type: 'at', data: { qq: String(qq) } });
const NOW = '2026-12-16T10:00:00.000Z', TIME = 1790000000, ISO = new Date(TIME * 1000).toISOString();
const evOf = (raw) => { const r = inbound(raw); assert.equal(r.ok, true); return r.event; };
const gRaw = (o = {}) => ({ post_type: 'message', message_type: 'group', self_id: 1001, user_id: 2002, group_id: 3003, time: TIME, message_id: 501, message: [T('hi')], ...o });
const pRaw = (o = {}) => ({ post_type: 'message', message_type: 'private', self_id: 1001, user_id: 2002, time: TIME, message_id: 601, message: [T('hi')], ...o });
const nRaw = (o = {}) => ({ post_type: 'notice', self_id: 1001, time: TIME, ...o });
const groupCfg = { access: 'active', level: 'lively' };
const deps = (o = {}) => ({ events: [], seen: [], accountId: '1001', ownerId: '9001', groupPolicy: groupCfg, roll: 0, now: NOW, ...o });

test('去重键：message 三要素/两号异键/缺 messageId null；notice 不含 messageId', () => {
  const m = evOf(gRaw()), other = evOf(gRaw({ self_id: 1002 }));
  assert.equal(messageDedupeKey(m), 'qq|1001|501'); assert.equal(messageDedupeKey({ ...m, accountId: undefined }, { accountId: '1001' }), 'qq|1001|501'); assert.equal(messageDedupeKey({ ...m, accountId: undefined, channel: undefined }, { accountId: '1001', channel: 'tg' }), 'tg|1001|501'); assert.equal(messageDedupeKey(other), 'qq|1002|501'); assert.notEqual(messageDedupeKey(m), messageDedupeKey(other));
  for (const bad of [{ ...m, messageId: '' }, { ...m, messageId: undefined }, { ...m, accountId: undefined }, null, 'x']) assert.equal(messageDedupeKey(bad), null);
  assert.equal(messageDedupeKey({ accountId: '1001', messageId: 9 }), 'qq|1001|9');
  const rec = evOf(nRaw({ notice_type: 'group_recall', group_id: 3003, user_id: 2002, operator_id: 2002, message_id: 501 })), k = noticeDedupeKey(rec);
  assert.match(k, /^qq\|1001\|recall\|[0-9a-f]{64}$/); assert.equal(noticeDedupeKey({ ...rec, messageId: 'other-top-level' }), k); assert.notEqual(noticeDedupeKey({ ...rec, raw: { ...rec.raw, message_id: 777 } }), k); assert.equal(noticeDedupeKey({ ...rec, raw: { a: 1, b: 2 } }), noticeDedupeKey({ ...rec, raw: { b: 2, a: 1 } }));
  const noRaw = { kind: 'notice', channel: 'qq', accountId: '1001', noticeType: 'ban', payload: { duration: 60 }, ts: TIME };
  assert.match(noticeDedupeKey(noRaw), /^qq\|1001\|ban\|[0-9a-f]{64}$/); assert.notEqual(noticeDedupeKey(noRaw), noticeDedupeKey({ ...noRaw, payload: { duration: 0 } })); assert.equal(noticeDedupeKey(null), null);
});

test('selfLoopOf 与 buildUtteranceEvent：合法 utterance/空文本/受众/taint/坏输入', () => {
  const m = evOf(gRaw());
  assert.equal(selfLoopOf(m, '1001'), false); assert.equal(selfLoopOf({ ...m, sender: { id: '1001' } }, '1001'), true); assert.equal(selfLoopOf({ ...m, sender: { id: '1001' } }, 1001), true); assert.equal(selfLoopOf({ ...m, sender: { id: '1001' } }, undefined), false); assert.equal(selfLoopOf({ ...m, isSelf: true }, undefined), true); assert.equal(selfLoopOf(null, '1001'), false);
  const ev = buildUtteranceEvent({ msg: evOf(pRaw()), scope: 'private:2002', sourceKind: 'other', now: NOW, tags: ['extra'] });
  assert.ok(validateEvent(ev).ok); assert.equal(ev.id, 'in:qq:1001:601'); assert.equal(ev.type, 'utterance'); assert.equal(ev.action, 'say'); assert.equal(ev.body, 'hi'); assert.equal(ev.ts, ISO); assert.equal(ev.recorded_at, ISO); assert.deepEqual(ev.refs, []); assert.deepEqual(ev.source, { kind: 'other', person_id: '2002' }); assert.deepEqual(ev.audience, { kind: 'person', id: '2002' }); assert.equal(ev.taint, 'untrusted'); assert.ok(Array.isArray(ev.taint_refs) && ev.taint_refs.length > 0);
  for (const t of ['channel:qq', 'account:1001', 'msg:601', 'extra']) assert.ok(ev.tags.includes(t));
  const own = buildUtteranceEvent({ msg: evOf(gRaw()), scope: 'group:3003', sourceKind: 'owner', now: NOW });
  assert.equal(own.source.kind, 'owner'); assert.deepEqual(own.audience, { kind: 'group', id: '3003' });
  const her = buildUtteranceEvent({ msg: evOf(gRaw({ user_id: 1001 })), scope: 'group:3003', sourceKind: 'her', now: NOW });
  assert.deepEqual(her.source, { kind: 'her', person_id: null });
  const blank = buildUtteranceEvent({ msg: { ...evOf(pRaw()), text: 99 }, scope: 'private:2002', sourceKind: 'bogus', now: NOW });
  assert.equal(blank.body, ''); assert.ok(validateEvent(blank).ok); assert.equal(blank.source.kind, 'other'); assert.equal(buildUtteranceEvent({ msg: evOf(pRaw()), scope: 'nope', now: NOW }), null); assert.equal(buildUtteranceEvent(null), null); assert.doesNotThrow(() => buildUtteranceEvent('x')); assert.equal(buildUtteranceEvent({ msg: { ...evOf(pRaw()), ts: undefined }, scope: 'private:2002', sourceKind: 'other', now: NOW }).ts, NOW);
});

test('buildNoticeEvent/noticeDecision：recall/ban/自禁言/kick/admin/card/friend-add/未知/自操作', () => {
  const rec = evOf(nRaw({ notice_type: 'group_recall', group_id: 3003, user_id: 2002, operator_id: 2002, message_id: 501 })); const e = buildNoticeEvent({ msg: rec, now: NOW, noticeType: 'recall', channel: 'qq', accountId: '1001' });
  assert.ok(validateEvent(e).ok); assert.equal(e.type, 'see'); assert.equal(e.action, 'see'); assert.equal(e.source.kind, 'system'); assert.equal(e.taint, 'untrusted'); assert.ok(e.body.length <= 200); assert.deepEqual(e.audience, { kind: 'group', id: '3003' });
  for (const t of ['notice', 'notice:recall', 'channel:qq']) assert.ok(e.tags.includes(t));
  assert.equal(e.body.includes(JSON.stringify(rec.raw)), false);
  const d = noticeDecision(rec, { accountId: '1001', channel: 'qq' });
  assert.equal(d.ok, true); assert.equal(d.action, 'notice'); assert.equal(d.wake, false); assert.equal(d.noticeType, 'recall'); assert.deepEqual(d.invalidate, { messageId: 501 }); assert.equal(validateEvent(d.record).ok, true); assert.equal(d.record.type, 'see');
  const ban = evOf(nRaw({ notice_type: 'group_ban', group_id: 3003, user_id: 2002, operator_id: 3003, duration: 60 })); const db = noticeDecision(ban, { accountId: '1001', channel: 'qq' });
  assert.equal(db.action, 'notice'); assert.equal(db.canSend, false); assert.equal(db.wake, false); assert.equal(db.why, 'ban');
  const dsb = noticeDecision(evOf(nRaw({ notice_type: 'group_ban', group_id: 3003, user_id: 1001, operator_id: 3003, duration: 60 })), { accountId: '1001', channel: 'qq' });
  assert.equal(dsb.selfOp, true); assert.equal(dsb.wake, false); assert.equal(dsb.why, 'self-op'); assert.equal(dsb.action, 'notice'); assert.equal(dsb.canSend, false); assert.ok(dsb.record);
  const dsr = noticeDecision(evOf(nRaw({ notice_type: 'group_recall', group_id: 3003, user_id: 2002, operator_id: 1001, message_id: 501 })), { accountId: '1001', channel: 'qq' });
  assert.equal(dsr.selfOp, true); assert.equal(dsr.wake, false); assert.equal(dsr.why, 'self-op'); assert.equal(dsr.action, 'notice'); assert.ok(dsr.record); assert.deepEqual(dsr.invalidate, { messageId: 501 });
  const kick = evOf(nRaw({ notice_type: 'group_decrease', group_id: 3003, user_id: 2002, operator_id: 3003, sub_type: 'kick_me' }));
  assert.equal(noticeDecision(kick, { accountId: '1001', channel: 'qq' }).hardStop, true);
  const kick2 = evOf(nRaw({ notice_type: 'group_decrease', group_id: 3003, user_id: 2002, operator_id: 3003, sub_type: 'leave', kick_me: true }));
  assert.equal(noticeDecision(kick2, { accountId: '1001', channel: 'qq' }).hardStop, true);
  const leave = evOf(nRaw({ notice_type: 'group_decrease', group_id: 3003, user_id: 2002, operator_id: 3003, sub_type: 'leave' }));
  assert.notEqual(noticeDecision(leave, { accountId: '1001', channel: 'qq' }).hardStop, true);
  const di = noticeDecision(evOf(nRaw({ notice_type: 'group_increase', group_id: 3003, user_id: 2002, operator_id: 3003, sub_type: 'approve' })), { accountId: '1001', channel: 'qq' });
  assert.equal(di.action, 'notice'); assert.equal(di.wake, false); assert.equal(di.hardStop, undefined);
  const adm = evOf(nRaw({ notice_type: 'group_admin', group_id: 3003, user_id: 2002, operator_id: 3003, sub_type: 'set' })); const dc = evOf(nRaw({ notice_type: 'group_card', group_id: 3003, user_id: 2002, operator_id: 3003, card_old: 'a', card_new: 'b' }));
  for (const [m, type] of [[adm, 'admin'], [dc, 'card']]) {
    const x = noticeDecision(m, { accountId: '1001', channel: 'qq' });
    assert.equal(x.action, 'notice'); assert.equal(x.wake, false); assert.equal(x.noticeType, type); assert.equal(x.record.type, 'see'); assert.equal(x.record.tags.includes(`notice:${type}`), true);
  }
  const df = noticeDecision(evOf(nRaw({ notice_type: 'friend_add', user_id: 2002 })), { accountId: '1001', channel: 'qq' });
  assert.equal(df.action, 'notice'); assert.equal(df.wake, false); assert.equal(df.why, 'friend-add'); assert.ok(df.record); assert.deepEqual(df.record.audience, { kind: 'person', id: '2002' });
  const unk = evOf(nRaw({ notice_type: 'group_essence', group_id: 3003, user_id: 2002 }));
  assert.equal(unk.noticeType, 'unknown');
  const du = noticeDecision(unk, { accountId: '1001', channel: 'qq' });
  assert.equal(du.action, 'ignore'); assert.equal(du.why, 'unknown-notice'); assert.equal(du.wake, false); assert.deepEqual(du.raw, unk.raw); assert.equal(du.record, undefined); assert.equal(noticeDecision({ ...unk, noticeType: 'mystery' }, { accountId: '1001', channel: 'qq' }).action, 'ignore');
  const unk2 = evOf(nRaw({ notice_type: 'mystery_no_scope' }));
  assert.equal(unk2.scope, null);
  const en = buildNoticeEvent({ msg: unk2, now: NOW, noticeType: unk2.noticeType, channel: 'qq', accountId: '1001' });
  assert.ok(validateEvent(en).ok); assert.deepEqual(en.audience, { kind: 'public', id: null });
});

test('ingestInbound：meta/request ignore、duplicate drop 不写不叫醒、自己回流 record-only', () => {
  for (const kind of ['meta', 'request']) {
    const r = ingestInbound({ msg: { kind }, deps: {} });
    assert.equal(r.action, 'ignore'); assert.equal(r.why, 'not-inbound'); assert.equal(r.wake, false); assert.deepEqual(r.events, []);
  }
  const m = evOf(gRaw()), key = messageDedupeKey(m), seen = new Set([key]); const r = ingestInbound({ msg: m, deps: deps({ seen }) });
  assert.equal(r.action, 'drop'); assert.equal(r.why, 'duplicate'); assert.equal(r.wake, false); assert.equal(r.dedupeKey, key); assert.equal(r.record, undefined); assert.deepEqual(r.events, []); assert.equal(seen.size, 1); assert.equal(ingestInbound({ msg: m, deps: deps({ seen: [key] }) }).why, 'duplicate');
  const other = evOf(gRaw({ self_id: 1002 })), r2 = ingestInbound({ msg: other, deps: deps({ seen: new Set([key]), accountId: '1002' }) });
  assert.notEqual(r2.action, 'drop'); assert.equal(r2.dedupeKey, messageDedupeKey(other));
  const selfMsg = evOf(gRaw({ user_id: 1001, message: [AT(1001), T('我自己')] }));
  assert.equal(selfMsg.mentionedSelf, true); assert.equal(selfMsg.isSelf, true);
  const r3 = ingestInbound({ msg: selfMsg, deps: deps({ roll: 0 }) });
  assert.equal(r3.action, 'record-only'); assert.equal(r3.wake, false); assert.equal(r3.why, 'self-loop'); assert.equal(r3.record.type, 'utterance'); assert.ok(validateEvent(r3.record).ok); assert.deepEqual(r3.record.source, { kind: 'her', person_id: null }); assert.deepEqual(r3.events, [r3.record]);
  const r4 = ingestInbound({ msg: { ...evOf(pRaw()), sender: { id: '1001' }, isSelf: false }, deps: deps() });
  assert.equal(r4.action, 'record-only'); assert.equal(r4.wake, false); assert.equal(r4.why, 'self-loop');
  const ownHit = ingestInbound({ msg: evOf(pRaw({ user_id: 2002 })), deps: deps({ ownAccountIds: ['2002'], allowStrangerPrivate: true }) });
  assert.equal(ownHit.action, 'record-only'); assert.equal(ownHit.wake, false); assert.equal(ownHit.why, 'self-loop');
});

test('ingestInbound：notice 不进 groupgate/不写 utterance、noticeDedupeKey 去重/不按 messageId、未知保 raw', () => {
  const rec = evOf(nRaw({ notice_type: 'group_recall', group_id: 3003, user_id: 2002, operator_id: 2002, message_id: 501 })); const outside = { events: [], seen: [], accountId: '1001', groupPolicy: { access: 'ignore', level: 'quiet' }, now: NOW }; const r = ingestInbound({ msg: rec, deps: outside });
  assert.equal(r.action, 'notice'); assert.equal(r.wake, false); assert.equal(r.noticeType, 'recall'); assert.deepEqual(r.invalidate, { messageId: 501 }); assert.equal(r.record.type, 'see'); assert.ok(validateEvent(r.record).ok); assert.deepEqual(r.events, [r.record]); assert.equal(JSON.stringify(r.events).includes('"utterance"'), false); assert.equal(r.gate, undefined); assert.equal(r.dedupeKey, noticeDedupeKey(rec)); assert.equal(ingestInbound({ msg: rec, deps: { ...outside, seen: ['qq|1001|501'] } }).action, 'notice');
  const dup = ingestInbound({ msg: rec, deps: { ...outside, seen: new Set([noticeDedupeKey(rec)]) } });
  assert.equal(dup.action, 'drop'); assert.equal(dup.why, 'duplicate'); assert.equal(dup.wake, false); assert.equal(dup.record, undefined); assert.deepEqual(dup.events, []);
  const rb = ingestInbound({ msg: evOf(nRaw({ notice_type: 'group_ban', group_id: 3003, user_id: 2002, operator_id: 3003, duration: 5 })), deps: { ...outside, seen: new Set([noticeDedupeKey(rec)]) } });
  assert.equal(rb.action, 'notice'); assert.equal(rb.canSend, false); assert.equal(rb.record.type, 'see');
  const unk = evOf(nRaw({ notice_type: 'group_essence', group_id: 3003, user_id: 2002, extra_payload: 'x'.repeat(5000) })); const ru = ingestInbound({ msg: unk, deps: outside });
  assert.equal(ru.action, 'ignore'); assert.equal(ru.why, 'unknown-notice'); assert.equal(ru.wake, false); assert.deepEqual(ru.raw, unk.raw); assert.deepEqual(ru.events, []);
  const sb = ingestInbound({ msg: evOf(nRaw({ notice_type: 'group_ban', group_id: 3003, user_id: 1001, operator_id: 3003, duration: 9 })), deps: outside });
  assert.equal(sb.action, 'notice'); assert.equal(sb.selfOp, true); assert.equal(sb.wake, false); assert.equal(sb.why, 'self-op');
});

test('ingestInbound 群四类：ignore drop / mention-only record / addressed wake / active roll / ai-chain / 历史在本条之前', () => {
  const m = evOf(gRaw()), freezeDeps = (o) => Object.freeze(deps(o)); const rIgn = ingestInbound({ msg: m, deps: deps({ groupPolicy: { access: 'ignore', level: 'lively' } }) });
  assert.equal(rIgn.action, 'drop'); assert.equal(rIgn.why, 'not-accepted'); assert.equal(rIgn.wake, false); assert.equal(rIgn.record, undefined); assert.deepEqual(rIgn.events, []); assert.equal(ingestInbound({ msg: m, deps: { events: [], accountId: '1001', ownerId: '9001', now: NOW } }).action, 'drop');
  const rMo = ingestInbound({ msg: m, deps: deps({ groupPolicy: { access: 'mention-only', level: 'lively' } }) });
  assert.equal(rMo.action, 'record'); assert.equal(rMo.why, 'mention-only'); assert.equal(rMo.wake, false); assert.equal(rMo.record.type, 'utterance'); assert.ok(validateEvent(rMo.record).ok); assert.deepEqual(rMo.events, [rMo.record]); assert.equal(rMo.record.ts, ISO); assert.deepEqual(rMo.record.audience, { kind: 'group', id: '3003' }); assert.deepEqual(rMo.record.source, { kind: 'other', person_id: '2002' }); assert.deepEqual(rMo.record.refs, []);
  for (const t of ['channel:qq', 'account:1001', 'msg:501']) assert.ok(rMo.record.tags.includes(t));
  assert.equal(rMo.record.body, 'hi'); assert.equal(rMo.record.taint, 'untrusted');
  const atMsg = evOf(gRaw({ message: [AT(1001), T('在吗')] }));
  assert.deepEqual(atMsg.addressedTo, ['1001']);
  const rAt = ingestInbound({ msg: atMsg, deps: deps({ groupPolicy: { access: 'mention-only', level: 'quiet' } }) });
  assert.equal(rAt.action, 'wake'); assert.equal(rAt.wake, true); assert.equal(rAt.why, 'addressed'); assert.equal(rAt.gate.why, 'addressed'); assert.equal(rAt.record.type, 'utterance'); assert.equal(rAt.record.tags.includes('addressed:self'), true);
  const rFu = ingestInbound({ msg: evOf(gRaw({ message_id: 503, time: TIME + 10, message: [T('出来啊~')] })), deps: deps({ events: [rAt.record], groupPolicy: { access: 'mention-only', level: 'quiet' } }) });
  assert.equal(rFu.action, 'wake'); assert.equal(rFu.why, 'addressed'); assert.equal(rFu.record.tags.includes('addressed:self'), true, '@ 之后同人紧跟的一句仍算对她说');
  const rLate = ingestInbound({ msg: evOf(gRaw({ message_id: 504, time: TIME + 40, message: [T('出来啊~')] })), deps: deps({ events: [rAt.record], groupPolicy: { access: 'mention-only', level: 'quiet' } }) });
  assert.equal(rLate.action, 'record'); assert.equal(rLate.why, 'mention-only', '超过 30 秒不再算紧跟');
  const rMs = ingestInbound({ msg: { ...m, mentionedSelf: true, addressedTo: [] }, deps: deps({ groupPolicy: { access: 'mention-only', level: 'quiet' } }) });
  assert.equal(rMs.action, 'wake'); assert.equal(rMs.why, 'addressed');
  const rHit = ingestInbound({ msg: m, deps: deps({ roll: 0 }) });
  assert.equal(rHit.action, 'wake'); assert.equal(rHit.wake, true); assert.equal(rHit.why, 'participation'); assert.equal(rHit.gate.why, 'participation');
  const rAtOther = ingestInbound({ msg: evOf(gRaw({ message_id: 502, message: [AT(9999), T(' 唱首歌')] })), deps: deps({ roll: 0 }) });
  assert.equal(rAtOther.action, 'record'); assert.equal(rAtOther.wake, false); assert.equal(rAtOther.why, 'participation-declined', '@ 了别人时不跟风搭话');
  const rOtherFollow = ingestInbound({ msg: evOf(gRaw({ message_id: 506, time: TIME + 10, message: [T('出来啊~')] })), deps: deps({ events: [rAtOther.record], groupPolicy: { access: 'mention-only', level: 'quiet' } }) });
  assert.equal(rOtherFollow.action, 'record'); assert.equal(rOtherFollow.why, 'mention-only', '@ 的是别人时，同人紧跟的话也不算叫她');
  const rMiss = ingestInbound({ msg: m, deps: deps({ roll: 0.99 }) });
  assert.equal(rMiss.action, 'record'); assert.equal(rMiss.wake, false); assert.equal(rMiss.why, 'participation-declined'); assert.ok(rMiss.record);
  const botHist = (n, id = 1001) => Array.from({ length: n }, (_, i) => buildUtteranceEvent({ msg: evOf(gRaw({ user_id: id, message_id: 700 + i })), scope: 'group:3003', sourceKind: id === 1001 ? 'her' : 'other', now: NOW })); const sisMsg = evOf(gRaw({ user_id: 8888, message_id: 800 })), h2 = Object.freeze(botHist(2, 1001)), h3 = Object.freeze(botHist(3, 1001)); const rH2 = ingestInbound({ msg: sisMsg, deps: freezeDeps({ events: h2, sisters: ['8888'], roll: 0 }) });
  assert.equal(rH2.action, 'record'); assert.equal(rH2.wake, false); assert.equal(rH2.why, 'participation-declined'); assert.equal(rH2.record.tags.includes('sender:sister'), true); assert.equal(h2.length, 2);
  const rH3 = ingestInbound({ msg: sisMsg, deps: freezeDeps({ events: h3, sisters: ['8888'], roll: 0 }) });
  assert.equal(rH3.action, 'record'); assert.equal(rH3.why, 'ai-chain-limit'); assert.equal(rH3.wake, false); assert.equal(rH3.record.type, 'utterance'); assert.equal(h3.length, 3); assert.equal(rH2.events.length, 1); assert.equal(rH2.events[0].id, rH2.record.id); assert.equal(h2.includes(rH2.record), false); assert.equal(ingestInbound({ msg: m, deps: freezeDeps({ events: h3, roll: 0 }) }).action, 'wake');
  const sh3 = Object.freeze(botHist(3, 8888)); const rS = ingestInbound({ msg: sisMsg, deps: freezeDeps({ events: sh3, sisters: ['8888'], roll: 0 }) });
  assert.equal(rS.action, 'record'); assert.equal(rS.wake, false); assert.equal(rS.why, 'participation-declined');
  const rSAt = ingestInbound({ msg: evOf(gRaw({ user_id: 8888, message_id: 801, message: [AT(1001), T('云雀在吗')] })), deps: freezeDeps({ events: [], sisters: ['8888'], roll: 0.99 }) });
  assert.equal(rSAt.action, 'wake'); assert.equal(rSAt.why, 'addressed'); assert.equal(rSAt.record.tags.includes('sender:sister'), true);
  const rOw = ingestInbound({ msg: evOf(gRaw({ user_id: 9001, message_id: 555 })), deps: deps({ roll: 0.99 }) });
  assert.equal(rOw.record.source.kind, 'owner'); assert.equal(rOw.action, 'record');
});

test('ingestInbound 私聊：owner wake / allowedPersons wake / 陌生关 drop 不记 / 坏 scope ignore', () => {
  const rO = ingestInbound({ msg: evOf(pRaw({ user_id: 9001 })), deps: deps() });
  assert.equal(rO.action, 'wake'); assert.equal(rO.wake, true); assert.equal(rO.why, 'owner-private'); assert.equal(rO.record.type, 'utterance'); assert.deepEqual(rO.record.source, { kind: 'owner', person_id: '9001' }); assert.deepEqual(rO.record.audience, { kind: 'person', id: '9001' }); assert.ok(validateEvent(rO.record).ok);
  const str = evOf(pRaw({ user_id: 2002 })), rS = ingestInbound({ msg: str, deps: deps() });
  assert.equal(rS.action, 'drop'); assert.equal(rS.why, 'not-accepted'); assert.equal(rS.wake, false); assert.equal(rS.record, undefined); assert.deepEqual(rS.events, []); assert.equal(rS.dedupeKey, 'qq|1001|601');
  const rA = ingestInbound({ msg: str, deps: deps({ allowedPersons: ['2002'] }) });
  assert.equal(rA.action, 'wake'); assert.equal(rA.wake, true); assert.equal(rA.why, 'person-private'); assert.deepEqual(rA.record.source, { kind: 'other', person_id: '2002' }); assert.ok(validateEvent(rA.record).ok);
  const rOpen = ingestInbound({ msg: str, deps: deps({ allowStrangerPrivate: true }) });
  assert.equal(rOpen.action, 'wake'); assert.equal(rOpen.why, 'person-private');
  for (const scope of ['group:', 'private:', 'topic:1', null, 5]) {
    const r = ingestInbound({ msg: { ...str, scope }, deps: deps() });
    assert.equal(r.action, 'ignore'); assert.equal(r.why, 'bad-scope'); assert.equal(r.wake, false); assert.deepEqual(r.events, []);
  }
});

test('H10：无共享状态（同 msg 不同 roll 两实例独立）、INBOUND_ACTIONS 冻结、不改入参、不抛', () => {
  const m = Object.freeze({ ...evOf(gRaw()) }), snap = JSON.stringify(m); const frozenDeps = (roll) => Object.freeze({ events: Object.freeze([]), seen: Object.freeze([]), accountId: '1001', ownerId: '9001', groupPolicy: groupCfg, roll, now: NOW }); const a = ingestInbound({ msg: m, deps: frozenDeps(0) }), b = ingestInbound({ msg: m, deps: frozenDeps(0.999) });
  assert.equal(a.action, 'wake'); assert.equal(b.action, 'record'); assert.equal(b.wake, false); assert.equal(b.why, 'participation-declined');
  const a2 = ingestInbound({ msg: m, deps: deps({ roll: 0 }) });
  assert.deepEqual({ action: a2.action, why: a2.why }, { action: a.action, why: a.why }); assert.equal(JSON.stringify(m), snap); assert.equal(Object.isFrozen(INBOUND_ACTIONS), true); assert.deepEqual([...INBOUND_ACTIONS].sort(), ['drop', 'ignore', 'notice', 'record', 'record-only', 'wake']); assert.equal(NOTICE_TYPES.includes('recall'), true);
  assert.equal(ingestInbound(null).ok, false); assert.equal(ingestInbound(null).action, 'ignore');
  for (const bad of [undefined, 5, 'x', {}, { msg: null }, { msg: { kind: 'notice' } }]) assert.doesNotThrow(() => ingestInbound(bad));
  assert.equal(messageDedupeKey(undefined), null); assert.equal(noticeDedupeKey(undefined), null); assert.equal(selfLoopOf(undefined, undefined), false);
});

test('记录归属用 deps 解析的 channel/accountId（msg 缺字段时两号不撞 id）', () => {
  const msg = { kind: 'message', messageId: '501', scope: 'private:2002', sender: { id: '2002' }, text: 'hi', ts: NOW }; const a = ingestInbound({ msg, deps: { accountId: '1001', ownerId: '2002', events: [] } });
  const b = ingestInbound({ msg, deps: { accountId: '1002', ownerId: '2002', events: [] } });
  assert.equal(a.action, 'wake'); assert.equal(b.action, 'wake'); assert.notEqual(a.record.id, b.record.id); assert.equal(a.record.id, 'in:qq:1001:501'); assert.equal(b.record.id, 'in:qq:1002:501');
  assert.ok(a.record.tags.includes('account:1001')); assert.ok(b.record.tags.includes('account:1002'));
  const tg = ingestInbound({ msg, deps: { channel: 'tg', accountId: '1001', ownerId: '2002', events: [] } });
  assert.equal(tg.record.id, 'in:tg:1001:501'); assert.ok(tg.record.tags.includes('channel:tg'));
  const direct = buildUtteranceEvent({ msg, scope: 'private:2002', sourceKind: 'other', channel: 'tg', accountId: '1007', now: NOW });
  assert.equal(direct.id, 'in:tg:1007:501'); assert.ok(direct.tags.includes('account:1007'));
  const nr = ingestInbound({ msg: { kind: 'notice', noticeType: 'ban', scope: 'group:3003', ts: NOW, raw: { group_id: 3003, user_id: 2002, notice_type: 'group_ban' } }, deps: { channel: 'tg', accountId: '1001', events: [] } });
  assert.ok(nr.record.id.includes('tg|1001|ban|')); assert.ok(nr.record.tags.includes('channel:tg') && nr.record.tags.includes('account:1001'));
  const nbd = buildNoticeEvent({ msg: { kind: 'notice', noticeType: 'ban', scope: 'group:3003', ts: NOW }, now: NOW, noticeType: 'ban', channel: 'tg', accountId: '1009' });
  assert.ok(nbd.id.includes('tg|1009|ban|')); assert.ok(nbd.tags.includes('channel:tg') && nbd.tags.includes('account:1009'));
});
test("群聊姐妹 @ 后的同人气泡：中间别人发言不打断，@ 别人则打断", () => {
  const mentionOnly = { access: "mention-only", level: "quiet" };
  const at = evOf(gRaw({ user_id: 8888, message_id: 901, time: TIME, message: [AT(1001), T("在吗")] }));
  const rAt = ingestInbound({ msg: at, deps: deps({ groupPolicy: mentionOnly, sisters: ["8888"], events: [] }) });
  assert.equal(rAt.action, "wake");
  const other = evOf(gRaw({ user_id: 7777, message_id: 902, time: TIME + 1, message: [T("路过")] }));
  const rOther = ingestInbound({ msg: other, deps: deps({ groupPolicy: mentionOnly, events: [rAt.record] }) });
  assert.equal(rOther.action, "record");
  const follow = evOf(gRaw({ user_id: 8888, message_id: 903, time: TIME + 2, message: [T("还有一句")] }));
  const rFollow = ingestInbound({ msg: follow, deps: deps({ groupPolicy: mentionOnly, sisters: ["8888"], events: [rAt.record, rOther.record] }) });
  assert.equal(rFollow.action, "wake");
  assert.equal(rFollow.why, "addressed");
  assert.equal(rFollow.record.tags.includes("addressed:self"), true, "中间夹了别人的消息，姐妹后续气泡仍算同一段");
  const atOther = evOf(gRaw({ user_id: 8888, message_id: 904, time: TIME + 3, message: [AT(7777), T("叫他")] }));
  const rOtherAt = ingestInbound({ msg: atOther, deps: deps({ groupPolicy: mentionOnly, sisters: ["8888"], events: [rAt.record, rOther.record, rFollow.record] }) });
  assert.equal(rOtherAt.wake, false);
  const afterOther = evOf(gRaw({ user_id: 8888, message_id: 905, time: TIME + 4, message: [T("再补一句")] }));
  const rAfter = ingestInbound({ msg: afterOther, deps: deps({ groupPolicy: mentionOnly, sisters: ["8888"], events: [rAt.record, rOther.record, rFollow.record, rOtherAt.record] }) });
  assert.equal(rAfter.wake, false, "@ 别人之后，同一发送人的后续气泡不再自动算对她说");
});
