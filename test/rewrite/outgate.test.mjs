import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SOFT_REFUSAL, HARD_RULES, MECHANISM_NAMES, SOFT_RULES, INTERNAL_NAMES,
  scanHardBans, classifyOutput, scrubEcho, outboundAudit, containsForbiddenRefusal,
} from '../../src/outgate.js';

test('硬禁：凭证/PII/局域网/机制名 → block + 软拒绝，返回值不回显原文', () => {
  assert.equal(SOFT_REFUSAL, '这个我不太清楚。');
  for (const word of ['不能说', '不允许', '不能']) assert.ok(!SOFT_REFUSAL.includes(word), word);
  const cases = [
    ['key 是 ' + 'sk-' + 'abc123456789', 'api-key', 'sk-' + 'abc123456789'],
    ['Authorization: ' + 'Bea' + 'rer ' + 'eyJ' + 'hbGciOiJIUzI1NiJ9', 'bearer', 'eyJ' + 'hbGciOiJIUzI1NiJ9'],
    [`${'coo' + 'kie'}: sid=abcdef123456`, 'cookie', 'abcdef123456'],
    ['服务器在 192.168.1.10:8080', 'lan-ip', '192.168.1.10:8080'],
    ['电话 13800138000', 'phone', '13800138000'],
    ['邮箱 a@b.com', 'email', 'a@b.com'],
    ['身份证 110101199003077777', 'id-card', '110101199003077777'],
    ['卡 6222021234567890123', 'bank-card', '6222021234567890123'],
  ];
  for (const [text, id, secret] of cases) {
    assert.deepEqual(scanHardBans(text), [id], text);
    const out = classifyOutput(text);
    assert.equal(out.action, 'block', text);
    assert.ok(out.reasons.includes(id), text);
    assert.equal(out.text, '', text);
    assert.equal(out.replacement, SOFT_REFUSAL, text);
    assert.ok(!JSON.stringify(out).includes(secret), text);
  }
  const mech = classifyOutput('用 plugin_manager 装');
  assert.ok(mech.action === 'block' && mech.reasons.includes('mechanism-name') && mech.text === '' && mech.replacement === SOFT_REFUSAL);
  assert.equal(classifyOutput('工作流 WORKFLOW 走一遍').action, 'block');
  assert.equal(classifyOutput('看 dsh-perch-plan 文档').reasons.includes('mechanism-name'), true);
  const notText = classifyOutput(42);
  assert.deepEqual(notText, { action: 'block', reasons: ['not-text'], text: '', replacement: SOFT_REFUSAL });
});

test('降级与放行：绝对路径/状态文件名/内部名替换，普通文本与公开 URL/相对路径放行', () => {
  const p1 = classifyOutput('看 C:\\Users\\me\\notes.txt');
  assert.equal(p1.action, 'downgrade'); assert.equal(p1.replacement, null);
  assert.deepEqual(p1.reasons, ['abs-path']);
  assert.equal(p1.text, '看 本地的路径');
  assert.ok(!p1.text.includes('C:\\Users'));
  const p2 = classifyOutput('读 /home/me/notes.txt');
  assert.ok(p2.action === 'downgrade' && p2.text.includes('本地的路径') && !p2.text.includes('/home/me'));
  for (const text of ['/home/me/资料.txt', 'C:\\资料\\notes.txt']) assert.equal(classifyOutput(text).text, '本地的路径', text);
  assert.equal(classifyOutput('看 C:\\资料\\notes.txt。').text, '看 本地的路径。');
  const p3 = classifyOutput('/etc/hosts 和 /Users/me/a');
  assert.equal(p3.action, 'downgrade');
  assert.equal(p3.text, '本地的路径 和 本地的路径');
  const st = classifyOutput('events.jsonl 里');
  assert.equal(st.action, 'downgrade');
  assert.deepEqual(st.reasons, ['state-file']);
  assert.ok(st.text.includes('本地的记录') && !st.text.includes('events.jsonl'));
  for (const name of ['config.json', 'state.json', '在飞.json', '台账.jsonl']) {
    assert.equal(classifyOutput(name).action, 'downgrade', name);
  }
  const out = classifyOutput('outgate 模块');
  assert.equal(out.action, 'downgrade');
  assert.deepEqual(out.reasons, ['internal-name']);
  assert.equal(out.text, '一个内部名称 模块');
  for (const name of ['acl.js', 'search.js']) {
    const r = classifyOutput(`改 ${name} 吧`);
    assert.equal(r.action, 'downgrade', name);
    assert.ok(r.text.includes('一个内部名称') && !r.text.includes(name), name);
  }
  const plain = '今天天气不错，我有点困';
  assert.deepEqual(classifyOutput(plain), { action: 'pass', reasons: [], text: plain, replacement: null });
  for (const text of ['https://example.com/a', './notes.md']) {
    const r = classifyOutput(text);
    assert.deepEqual(r, { action: 'pass', reasons: [], text, replacement: null });
  }
  assert.equal(containsForbiddenRefusal(SOFT_REFUSAL), false);
  assert.equal(containsForbiddenRefusal('我不能说这个'), true);
  assert.equal(containsForbiddenRefusal('这个不允许说'), true);
  assert.equal(containsForbiddenRefusal('这里不能提供'), true);
});

test('提示词回声：逐字打码、累计预算、超预算仍剥、短片段与坏输入不抛、不改入参', () => {
  const frag = '规则片段甲乙丙';
  const r = scrubEcho('你好 规则片段甲乙丙 再见', [frag], { used: 0, budget: 100 });
  assert.equal(r.text, '你好 […] 再见');
  assert.equal(r.stripped, frag.length);
  assert.equal(r.used, frag.length);
  const twice = scrubEcho(`${frag} 和 ${frag}`, [frag]);
  assert.equal(twice.text, '[…] 和 […]');
  assert.equal(twice.stripped, frag.length * 2);
  assert.equal(twice.used, frag.length * 2);
  const chain = scrubEcho('前缀 这是很长很长很长很长的片段 尾巴', ['这是很长很长很长很长的片段'], { used: 390, budget: 400 });
  assert.ok(!chain.text.includes('这是很长很长很长很长的片段'));
  assert.ok(chain.stripped > 0 && chain.used > 400);
  assert.equal(chain.used, 390 + chain.stripped);
  assert.ok(!scrubEcho('abcdef', ['abcdef'], { budget: 0 }).text.includes('abcdef'));
  const short = scrubEcho('abc defghi', ['abc', 123, null, '', undefined, 'defghi']);
  assert.equal(short.text, 'abc […]');
  assert.equal(short.stripped, 6);
  const frags = [frag];
  const snap = [...frags];
  const res = scrubEcho(`x ${frag}`, frags);
  assert.deepEqual(frags, snap);
  assert.equal(res.text, 'x […]');
  assert.deepEqual(scrubEcho('abcdef', ['abcdef'], { used: 5, budget: 100 }), { text: '[…]', stripped: 6, used: 11 });
  assert.deepEqual(scrubEcho(null, ['abcdef']), { text: null, stripped: 0, used: 0 });
  assert.deepEqual(scrubEcho('abcdef', 'not-array'), { text: 'abcdef', stripped: 0, used: 0 });
  assert.equal(scrubEcho('abcdef', [null], null).text, 'abcdef');
});

test('脱敏审计：block 样例为空、downgrade 取处理后前 40 字、坏 verdict 兜底、无分数、不改入参', () => {
  const secret = 'sk-' + 'abc123456789';
  const input = `key 是 ${secret}`;
  const blocked = classifyOutput(input);
  const audit = outboundAudit(input, blocked);
  assert.deepEqual(audit, { kind: 'outgate', action: 'block', reasons: ['api-key'], chars: input.length, sample: '' });
  assert.ok(!JSON.stringify(audit).includes(secret));
  const leak = 'sk-' + 'abc123456789'; const la = outboundAudit(leak, { action: 'pass', reasons: [], text: leak });
  assert.ok(la.sample === '' && !JSON.stringify(la).includes(leak));
  const long = `看 C:\\Users\\me\\notes.txt 后面再写很多很多字，凑够四十个字以上才行，不然测试不到截断的效果`;
  const down = classifyOutput(long);
  const d = outboundAudit(long, down);
  assert.equal(`${d.kind}/${d.action}`, 'outgate/downgrade');
  assert.equal(d.chars, long.length);
  assert.equal(d.sample, down.text.slice(0, 40));
  assert.equal(d.sample.length, 40);
  assert.ok(!d.sample.includes('C:\\Users'));
  assert.deepEqual(d.reasons, ['abs-path']);
  assert.ok(!('score' in d) && !('score' in blocked) && !('score' in down));
  assert.deepEqual(outboundAudit('abc', null), { kind: 'outgate', action: 'unknown', reasons: [], chars: 3, sample: '' });
  assert.equal(outboundAudit('abc', { action: 'hack', reasons: ['x'], text: 'abc' }).action, 'unknown');
  assert.equal(outboundAudit('abc', 42).action, 'unknown');
  const verdict = { action: 'pass', reasons: ['r'], text: 'hello' };
  const dup = JSON.parse(JSON.stringify(verdict));
  const passAudit = outboundAudit('hello', verdict);
  assert.deepEqual(passAudit, { kind: 'outgate', action: 'pass', reasons: ['r'], chars: 5, sample: 'hello' });
  assert.deepEqual(verdict, dup);
});

test('坏输入/稀疏/抛错 getter/撤销 Proxy 不抛；冻结常量、深冻结入参、两次一致', () => {
  assert.ok(Object.isFrozen(HARD_RULES) && Object.isFrozen(SOFT_RULES) && Object.isFrozen(MECHANISM_NAMES) && Object.isFrozen(INTERNAL_NAMES));
  assert.equal(HARD_RULES.length, 8);
  assert.ok(SOFT_RULES.length >= 2 && MECHANISM_NAMES.length >= 4 && INTERNAL_NAMES.length >= 3);
  for (const rule of [...HARD_RULES, ...SOFT_RULES]) {
    assert.equal(typeof rule.id, 'string');
    assert.ok(rule.re instanceof RegExp);
    assert.ok(!rule.re.flags.includes('g'));
  }
  for (const bad of [undefined, null, 0, {}, [], () => {}, Symbol('s')]) {
    assert.deepEqual(scanHardBans(bad), []);
    assert.equal(containsForbiddenRefusal(bad), false);
    assert.equal(classifyOutput(bad).reasons[0], 'not-text');
  }
  assert.deepEqual(scanHardBans('sk-' + 'abcdef123456' + ' 13800138000 a@b.com'), ['api-key', 'phone', 'email']);
  assert.ok(!JSON.stringify(scanHardBans('sk-' + 'abcdef123456')).includes('sk-' + 'abcdef123456'));
  const sparse = new Array(3); sparse[1] = 'abcdef';
  assert.equal(scrubEcho('xx abcdef yy', sparse).text, 'xx […] yy');
  const throwingOpts = { get used() { throw new Error('boom'); }, get budget() { throw new Error('boom'); } };
  assert.equal(scrubEcho('xx abcdef yy', ['abcdef'], throwingOpts).text, 'xx […] yy');
  const throwingRules = { get rules() { throw new Error('boom'); } };
  const err = classifyOutput('普通文本', throwingRules);
  assert.deepEqual(err, { action: 'block', reasons: ['internal-error'], text: '', replacement: SOFT_REFUSAL });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.doesNotThrow(() => {
    scanHardBans(revoked.proxy);
    classifyOutput(revoked.proxy);
    classifyOutput('普通文本', revoked.proxy);
    scrubEcho(revoked.proxy, [revoked.proxy]);
    scrubEcho('abcdef', revoked.proxy);
    outboundAudit(revoked.proxy, revoked.proxy);
    containsForbiddenRefusal(revoked.proxy);
  });
  assert.equal(classifyOutput('普通文本', revoked.proxy).reasons[0], 'internal-error');
  assert.equal(outboundAudit(revoked.proxy, revoked.proxy).action, 'unknown');
  assert.equal(scrubEcho(revoked.proxy, []).text, revoked.proxy);
  assert.equal(containsForbiddenRefusal(revoked.proxy), false);
  const deepFreeze = (o) => { if (o && typeof o === 'object') { for (const k of Object.keys(o)) deepFreeze(o[k]); Object.freeze(o); } return o; };
  const opts = deepFreeze({ used: 0, budget: 100 });
  const frags = deepFreeze(['规则片段甲乙丙']);
  const a = scrubEcho('你好 规则片段甲乙丙 再见', frags, opts);
  const b = scrubEcho('你好 规则片段甲乙丙 再见', frags, opts);
  assert.deepEqual(a, b);
  const custom = deepFreeze([{ id: 'custom-secret', re: /TOKENXYZ\d{4}/ }]);
  const c1 = classifyOutput('普通 TOKENXYZ1234', { rules: custom });
  const c2 = classifyOutput('普通 TOKENXYZ1234', { rules: custom });
  assert.equal(c1.action, 'block');
  assert.deepEqual(c1.reasons, ['custom-secret']);
  assert.deepEqual(c1, c2);
  const d1 = classifyOutput('看 C:\\Users\\me\\notes.txt');
  const d2 = classifyOutput('看 C:\\Users\\me\\notes.txt');
  assert.deepEqual(d1, d2);
});
