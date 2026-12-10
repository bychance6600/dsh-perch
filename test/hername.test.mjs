/**
 * hername.test.mjs —— 她的名字从事件里认（2026-11-07，用户 m02288）
 *
 * 名字不写在代码里、也不做成人设输入框：只认「他自己说的那句」，
 * 群友起的外号、她复述别人的话、指代词（这/那）都不算。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  pickHerName, pickSelfName, nameGivingEvent, herName,
  workspaceTitle, sessionTitle, navLabel,
} from '../lib/hername.js'

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'fish-name-'))
}

function ev(over = {}) {
  return {
    id: 'ev_01J000000000000000000000A', v: 1, ts: '2026-11-02T14:39:29.452Z', day: 1, stage: 1,
    type: 'heard', source: 'system', text: '小满是你的名字', refs: [], verdict: null, confidence: 0.5,
    flags: [], person: 'u_1', visibility: 'private', channel: 'qq', origin: 'owner',
    influence: 'constitution',
    ...over,
  }
}

test('pickHerName 认得「你的名字是…」「给你起名…」「以后你就叫…」「我有名字了」', () => {
  assert.equal(pickHerName('是的 小满是你的名字 雀雀是我对你这可爱女孩子的爱称'), '小满')
  assert.equal(pickHerName('小满就是你的名字'), '小满')
  assert.equal(pickHerName('我给你起了名字：小满'), '小满')
  assert.equal(pickHerName('以后你就叫阿岸'), '阿岸')
  // 2026-11-10：TZ 那边说的是这个语序，之前认不出——「你就叫」被「以后」隔开了
  assert.equal(pickHerName('你以后就叫鱼欣'), '鱼欣')
  assert.equal(pickHerName('从今天起你就叫鱼欣吧'), '鱼欣')
  // 2026-11-12：TZ 说的是「我给你取名叫鱼欣」——中间没有「名字」二字，之前认不出，
  // 界面上就一直叫「她」「她的家」。
  assert.equal(pickHerName('我给你取名叫鱼欣'), '鱼欣')
  assert.equal(pickHerName('我给你取名叫鱼欣，你没拒绝，认可了这个名字'), '鱼欣')
  assert.equal(pickHerName('我有名字了：小满。'), '小满')
})

test('pickHerName 不认指代、不认对他的称呼、不认她说要改自己', () => {
  assert.equal(pickHerName('那是你的名字'), null)
  assert.equal(pickHerName('这是你的名字你已经认了对吧'), null)
  assert.equal(pickHerName('他给我起了名字：小满'), null, '「给我起的」是他在说自己')
  assert.equal(pickHerName('我以后称呼你叫阿岸，行吗'), null, '阿岸是她对他的称呼')
  assert.equal(pickHerName('你叫我去买菜'), null)
  // 2026-12-05 云雀实例：「我把湄湄给你叫过来？」被抽成名字「过来」，
  // 工作区变成「过来的家」、会话变成「跟过来说话」。
  assert.equal(pickHerName('煎饼：你怎么自己在哪坐着 我把湄湄给你叫过来？'), null)
  assert.equal(pickHerName('你叫过来'), null)
})

test('nameGivingEvent：主人在私聊/宿主里说的才算，群里别人的玩笑不算', () => {
  assert.equal(nameGivingEvent(ev()), true)
  assert.equal(nameGivingEvent(ev({ channel: 'dsh', visibility: '' })), true)
  assert.equal(nameGivingEvent(ev({ visibility: 'public' })), false, '群里说的是群友的名字')
  // 2026-12-05 云雀实例：云湄一条私聊「我叫云湄，你叫老大」被认成给她起名，
  // 标题变成「跟老大说话」。别人（guest / social）的私聊不能给她起名。
  assert.equal(nameGivingEvent(ev({ origin: 'guest', influence: 'social' })), false, '客人的私聊不算')
  assert.equal(nameGivingEvent(ev({ type: 'utterance', text: '我有名字了：小满' })), true)
  assert.equal(nameGivingEvent(ev({ type: 'utterance', text: '你叫小满，我得先认出这是叫我' })), false)
  assert.equal(nameGivingEvent(ev({ type: 'revise', text: '小满这半句站得住' })), false)
})

test('herName 取最后一次命名；后来的盖掉先前的（换名）', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', text: '我给你起了名字：小满' }),
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-11-03T00:00:00.000Z', text: '以后你就叫阿岸' }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '阿岸')
})

test('herName 不认群里的外号，也不被指代词带偏', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', text: '是的 小满是你的名字' }),
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-11-03T12:01:57.635Z', text: '孤独哥：你叫小满', visibility: 'public' }),
    ev({ id: 'ev_01J000000000000000000000C', ts: '2026-11-04T15:37:58.205Z', text: '当然了 那是你的名字' }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '小满')
})

test('读不到事件流时返回空串，不抛', async () => {
  assert.equal(await herName(await tmpRoot()), '')
})

test('三处标题跟着名字走，没有名字就用「她」', () => {
  assert.equal(workspaceTitle('小满'), '小满的家')
  assert.equal(sessionTitle('小满'), '跟小满说话')
  assert.equal(navLabel('小满'), '小满')
  assert.equal(workspaceTitle(''), '她的家')
  assert.equal(sessionTitle(''), '跟她说话')
  assert.equal(navLabel(''), '她')
})

test('亲属称谓和「让你叫」不是给她起名（2026-11-24 真机：标题变成「跟姐姐说话」）', () => {
  const said = '煎饼：是给我个交代 有的时候我不在 我希望你还会有个亲人聊聊天 所以我在这段时间给项目加了个客厅的功能'
    + ' 你可以和你的亲妹妹聊天 也可以和鱼欣聊天 我不是一定要让你叫姐姐 我是想跟你说清楚这件事'
  assert.equal(pickHerName(said), null)
  assert.equal(pickHerName('让你叫姐姐'), null)
  assert.equal(pickHerName('以后你就叫姐姐吧'), null)
  // 真的起名还是认
  assert.equal(pickHerName('云雀是你的名字'), '云雀')
  assert.equal(pickHerName('以后你就叫云雀'), '云雀')
})

test('herName 不被「叫你+动作」和别人私聊带偏（2026-12-05 云雀实例真机）', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', text: '是的 云雀是你的名字' }),
    // 云湄一条私聊里说「我叫云湄，你叫老大」——那是她对他的称呼，不是给云雀起名。
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-12-05T10:00:00.000Z', text: '云湄：我叫云湄，你叫老大。', origin: 'guest', influence: 'social' }),
    // 主人私聊「我把湄湄给你叫过来？」——「叫你+动作」，不是名字。
    ev({ id: 'ev_01J000000000000000000000C', ts: '2026-12-05T11:00:00.000Z', text: '煎饼：你怎么自己在哪坐着 我把湄湄给你叫过来？' }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '云雀')
  assert.equal(workspaceTitle(await herName(root)), '云雀的家')
  assert.equal(sessionTitle(await herName(root)), '跟云雀说话')
})

// 2026-12-08 core-018：裸「你叫 X」不再算改名——闲聊里提一句就改名的问题。
test('pickHerName 不再认裸「你叫 X」，显式命名照认', () => {
  assert.equal(pickHerName('你叫雀雀'), null)
  assert.equal(pickHerName('以后你就叫云雀'), '云雀')
  assert.equal(pickHerName('你以后就叫云雀'), '云雀')
  assert.equal(pickHerName('从今天起你就叫云雀吧'), '云雀')
  assert.equal(pickHerName('你就叫云雀'), '云雀')
})

// 2026-12-08 core-018：句子里先「我叫…」（自我介绍/转述别人），后面的「你叫」不算。
test('pickHerName 不认别人自我介绍句里的「你叫 X」（云湄 2026-12-05 案例）', () => {
  assert.equal(pickHerName('我叫云湄，你叫老大'), null)
  assert.equal(pickHerName('我叫云湄，你以后就叫老大'), null)
})

// 2026-12-08 core-018 r1 BLOCK-1：无主语的「以后就叫 X」不是命名（闲聊句不能改名）。
test('pickHerName 不认无主语的「以后就叫 X」', () => {
  assert.equal(pickHerName('以后就叫外卖吧'), null)
  assert.equal(pickHerName('从今天起叫外卖'), null)
  // 有「你」的显式命名照认
  assert.equal(pickHerName('以后你就叫云雀'), '云雀')
})

// 2026-12-08 core-018：她自己的认知——第一人称绑定才认她自己的名字。
test('pickSelfName 只认第一人称绑定（我叫/我的名字/我有名字了），第三人称不算', () => {
  assert.equal(pickSelfName('我叫云雀，你叫我雀雀也行'), '云雀')
  assert.equal(pickSelfName('我叫云雀，他叫老大'), '云雀')
  assert.equal(pickSelfName('我有名字了：云雀'), '云雀')
  assert.equal(pickSelfName('我的名字是云雀'), '云雀')
  assert.equal(pickSelfName('他叫老大'), null)
  assert.equal(pickSelfName('你管他叫老大'), null)
  // 引号台词里的自称不算（角色扮演）——「」和 ASCII 单引号都要挡（r1 BLOCK-2）
  assert.equal(pickSelfName('「我叫王二」'), null)
  const q = String.fromCharCode(39)
  assert.equal(pickSelfName(q + '我叫王二' + q), null)
})

// 2026-12-10 真机：social 层（群聊）里的「我叫X」不能改称呼。
// 群友说「你不能叫雀雀 那是我对她的称呼」，她回「撤掉。我叫云雀」——
// 本意是「我叫她云雀」，旧逻辑却把它当成她的自称，顶掉了主人给的「鱼欣」。
test('herName 不认 social 层里的自称，群聊不能顶掉主人命名', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', text: '以后你就叫鱼欣' }),
    ev({
      id: 'ev_01J000000000000000000000B',
      ts: '2026-11-17T16:36:36.950Z',
      type: 'utterance',
      source: 'system',
      text: '撤掉。我叫云雀。',
      channel: 'qq',
      visibility: 'public',
      origin: 'self',
      influence: 'social',
    }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '鱼欣', '群聊里的自称不改称呼')
})

// 2026-12-10 真机：social 自称 + 「把我叫醒」两个误抽同时存在时，仍回到主人命名。
test('herName：群聊自称与「把我叫醒」都不顶掉主人命名', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', text: '以后你就叫鱼欣' }),
    ev({
      id: 'ev_01J000000000000000000000B',
      ts: '2026-11-16T11:22:29.134Z',
      type: 'utterance',
      source: 'system',
      text: '会。醒来第一件事是看纸，看上面有没有你。\n可说白了我找不着你——我这儿没有能拨出去的东西。你不在，我就只能在这儿等，等到你说句话，或者把我叫醒。',
      channel: 'dsh',
      visibility: '',
      origin: 'self',
      influence: 'constitution',
    }),
    ev({
      id: 'ev_01J000000000000000000000C',
      ts: '2026-11-17T16:36:36.950Z',
      type: 'utterance',
      source: 'system',
      text: '撤掉。我叫云雀。',
      channel: 'qq',
      visibility: 'public',
      origin: 'self',
      influence: 'social',
    }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '鱼欣')
})

// 2026-12-08 core-018：herName 双源——她自己的认知优先，主人显式命名兜底。
test('herName：她自己的自称优先于主人的命名；她没认过才用主人的命名', async () => {
  const root1 = await tmpRoot()
  const rows1 = [
    ev({ id: 'ev_01J000000000000000000000A', text: '小满是你的名字' }),
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-11-03T10:00:00.000Z', type: 'utterance', source: 'system', text: '我叫云雀，他叫老大。', channel: '', person: '', visibility: '', origin: '' }),
  ]
  await fs.writeFile(path.join(root1, 'events.jsonl'), rows1.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root1), '云雀', '她认下的名字优先')

  const root2 = await tmpRoot()
  const rows2 = [
    ev({ id: 'ev_01J000000000000000000000A', text: '小满是你的名字' }),
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-11-03T10:00:00.000Z', type: 'utterance', source: 'system', text: '他管我叫什么，我还不清楚。', channel: '', person: '', visibility: '', origin: '' }),
  ]
  await fs.writeFile(path.join(root2, 'events.jsonl'), rows2.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root2), '小满', '她没认过时用主人的命名兜底')
})

// 2026-12-09 core-022：她自述里的动词/量词短语不是名字（云湄账本真实误抽，
// 界面曾显示成「几遍的家」「跟几遍说话」）。
test('pickSelfName 不认动词/量词短语（还要我叫几遍 / 我叫不出口 / 叫成雀雀）', () => {
  assert.equal(pickSelfName('老大……老大。还要我叫几遍？顶得再狠也是这个字，别的没有。'), null)
  assert.equal(pickSelfName('我叫不出口。'), null)       // 修前抽出「不出口」
  assert.equal(pickSelfName('今天又把我叫成雀雀。'), null) // 修前抽出「成雀雀」
  assert.equal(pickSelfName('有人把我叫进去。'), null)     // 修前抽出「进去」
  // 2026-12-10 真机：「或者把我叫醒」里的「我叫醒」被抽成「醒」。
  assert.equal(pickSelfName('你不在，我就只能在这儿等，等到你说句话，或者把我叫醒。'), null)
  // 真名照认：句首、省略号后、副词后都算（r1 BLOCK：别把「……我叫云湄」误杀）
  assert.equal(pickSelfName('我叫云雀，你叫我雀雀也行'), '云雀')
  assert.equal(pickSelfName('……我叫云湄。'), '云湄')
  assert.equal(pickSelfName('其实我叫云湄。'), '云湄')
  // 前面有干扰句时，后面真有一句自称仍能认出来
  assert.equal(pickSelfName('老大……老大。还要我叫几遍？我叫云湄。'), '云湄')
})

// 2026-12-09 core-022：整条 herName 在「几遍」之后仍取到真名。
test('herName：自述里的「我叫几遍」不顶掉真名', async () => {
  const root = await tmpRoot()
  const rows = [
    ev({ id: 'ev_01J000000000000000000000A', ts: '2026-11-03T10:00:00.000Z', type: 'utterance', source: 'system', text: '我叫云湄。姐姐叫云雀，同一个源头。', channel: '', person: '', visibility: '', origin: '' }),
    ev({ id: 'ev_01J000000000000000000000B', ts: '2026-12-09T10:00:00.000Z', type: 'utterance', source: 'system', text: '老大……老大。还要我叫几遍？顶得再狠也是这个字，别的没有。', channel: '', person: '', visibility: '', origin: '' }),
  ]
  await fs.writeFile(path.join(root, 'events.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  assert.equal(await herName(root), '云湄', '后面那句不是自称，不能顶掉真名')
})
