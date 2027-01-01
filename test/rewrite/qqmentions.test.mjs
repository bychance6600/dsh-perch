// QQ 群聊出站 @：@昵称/QQ号转 OneBot at 段；多气泡与纯 @ 气泡合并；不误伤未知名字/邮箱。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostSend } from "../../plugin/index.js";
import { mentionSegments } from "../../src/qqmentions.js";
import { openLedger } from "../../src/ledger.js";

const GROUP = "800000001", MEMBER = "900000002", SELF = "999";
const T = (text) => ({ type: "text", data: { text } });

test("mentionSegments：已知群成员名字/QQ号转 at；未知、歧义和邮箱保持文本", () => {
  const members = [{ id: MEMBER, names: ["群友", "小友"] }];
  assert.deepEqual(mentionSegments("@群友 在吗", members), [{ type: "at", data: { qq: MEMBER } }, T(" 在吗")]);
  assert.deepEqual(mentionSegments("@900000002 收到", members), [{ type: "at", data: { qq: MEMBER } }, T(" 收到")]);
  assert.deepEqual(mentionSegments("看看 @小友", members), [T("看看 "), { type: "at", data: { qq: MEMBER } }]);
  assert.deepEqual(mentionSegments("a@群友.com", members), [T("a@群友.com")]);
  assert.deepEqual(mentionSegments("@路人 在吗", members), [T("@路人 在吗")]);
  assert.deepEqual(mentionSegments("@同名", [{ id: "1", names: ["同名"] }, { id: "2", names: ["同名"] }]), [T("@同名")]);
});

test("hostSend：群里 @群友 生成 at 段，多气泡后续带正文，纯 @ 气泡并入相邻气泡", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "perch-qqmentions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  openLedger({ file }).append({ id: "in:qq:" + SELF + ":seed", turn_id: "inbound", type: "utterance", action: "say", ts: new Date().toISOString(), body: "我先说一句", tags: [], source: { kind: "other", person_id: MEMBER, nickname: "群友" }, audience: { kind: "group", id: GROUP } });
  const envs = [];
  const qqState = { accountId: SELF, client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: "sent", messageId: "m" + envs.length } }; } } };
  const cfg = { ledgerFile: file, ownerId: "9001", qqBubbleDelayMs: 0 };
  const r = await hostSend(qqState, cfg, { audience: { kind: "group", id: GROUP }, text: "@群友 第一句\n\n第二句" });
  assert.equal(r.status, "sent");
  assert.equal(envs.length, 2);
  assert.equal(envs[0].scope, "group:" + GROUP);
  assert.deepEqual(envs[0].segments[0], { type: "at", data: { qq: MEMBER } });
  assert.equal(envs[0].segments[1].data.text, " 第一句");
  assert.equal(envs[1].segments[0].data.text, "第二句");
  envs.length = 0;
  const r2 = await hostSend(qqState, cfg, { audience: { kind: "group", id: GROUP }, text: "@群友\n\n在吗" });
  assert.equal(r2.status, "sent");
  assert.equal(envs.length, 1, "纯 @ 气泡并入下一句，不因空正文被收侧丢弃");
  assert.deepEqual(envs[0].segments[0], { type: "at", data: { qq: MEMBER } });
  assert.equal(envs[0].segments[1].data.text, "在吗");
});
