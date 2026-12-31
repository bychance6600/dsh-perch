# 🐦 dsh-perch

**When you change the model, do you have to start meeting her again?**

<p align="center"><a href="https://github.com/bychance6600/dsh-perch"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="dsh-perch share card: switch models, she is still herself" /></a></p>

<p align="center"><img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" /> <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" /> <img src="https://img.shields.io/badge/release-v1.4.2-6a5acd" alt="release" /> <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></p>

<p align="center"><strong>Append-only ledger</strong>　·　<strong>Switch models, keep her</strong>　·　<strong>Auditable permissions and sources</strong></p>

<p align="center"><a href="README.md">简体中文</a>　·　<a href="https://github.com/bychance6600/dsh-perch">Open the repository</a>　·　<a href="https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html">Open the interactive tour</a></p>

```bash
npm install dsh-perch
```

Prepare DSH `>=0.2.0-rc.1` and Node `>=22`, install the plugin, and restart the host. The default path starts in a DSH session. QQ, browsing, Bilibili/Douyin login, and voice are optional entry points shaped by the host and local assets. The npm package includes `bin/` ffmpeg when present on the packaging machine; if it is missing, run `node tools/setup-ffmpeg.mjs <ffmpeg.zip>` in the repository, or use `install.ps1` to install into a DSH profile with optional ffmpeg (`-LocalPath` / `-FfmpegZip`).

## She is not a prompt

Many AI products hide “who she is” inside a prompt. dsh-perch keeps experience in a local append-only event stream. What she said, what she saw, and when she changed her mind retain their sources. The model can change. The room can change. What happened here remains.

This is not a chat transcript with a new label. Facts are append-only. Memory and relationships are rebuildable projections. There are no personality sliders, affinity scores, or “you are a gentle…” prompt boxes. Her shape can only grow from experience.

## See her growing

The star map carries the feeling of someone moving forward with a past. Dates, events, people, and entities in the images are anonymous synthetic data.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/star-map.webp" width="100%" alt="Star-map workspace rendered with synthetic data" /></p>

The next four views come from one synthetic tour. They show the density of pages that can be opened, inspected, and followed back to evidence.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/today.webp" width="49%" alt="Today page with timestamped events and evidence labels" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/entities.webp" width="49%" alt="Entities page with people, impressions, and self records" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/settings.webp" width="49%" alt="Settings page with environment controls and permission labels" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/home.webp" width="49%" alt="Perch home workspace under the night sky" /></p>

Want to click through it? [Open the online / local interactive tour](https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html). Its top bar switches between Home, Today, Entities, Settings, and Star map. Every record is synthetic.

## How she grows

She does not read the whole ledger every turn, and old things do not surface only because a keyword happened to match. A small change of mind is enough to show it: she first guesses that “the waterbirds cannot be seen after winter”; in the afternoon she sees them by the wooden bridge; in the evening she says “I changed my mind”. Those three events are not compressed into a tidy summary — they stay as events, and memory, relationship signals and the star map are replayed from them. You can follow a judgment back to its source and see which experience changed her words.

Each turn now carries a small **“important old words”** block: what she said in the last 14 days about relationships, promises, identity or boundaries — no keyword match required. The current topic also brings in her own words from the last 7 days plus matching judgments/self-statements. QQ wakes with up to 16 recent messages. When asked “do you remember / what happened before”, the prompt tells her to check `perch_recall` first (`kind=review` gives the read-only experience and relationship review) and answer from what she finds. Key old words no longer depend on a screenshot to be recognized.

![How she recalls the past: events to ledger, carried back each turn, looked up when asked](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/growth.svg)

Events enter `events.jsonl` first; the ledger is append-only. Derived results can be thrown away and recomputed — the ledger never becomes a second suspect source of truth; the important old words and the useful-right-now items are both a small slice of that ledger brought back before her each turn.

## Permission before polish

The memory graph and star map show only what the current grant can see. Writes are bounded by the source trust level and target zone. Untrusted text cannot directly change personality or rules, and outbound text goes through an output check.

![Nine layers and permission boundary](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/boundaries.svg)

Security is not a badge in the corner. It is the path from inbound material through ledger and projections to the view. The full boundary diagram appears once here. Its SVG and interactive source remain in `docs/promo/diagrams/`.

## How it was made

This was not a showcase page finished by one model. Codex / astra 6.3 handled UI, visual work, and copy. The blueprint owner handled contract-setting, acceptance, and merge. S4 used independent tickets from gpt-6.3-astra and gemini-4-neon. The migration tool's five gates are for migration calibration only, exercised against two anonymous copies and kept independent.

![Multi-model collaboration and acceptance](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/collaboration.svg)

The workflow has boundaries too. It describes how this delivery was checked. It does not claim broader host support or unfinished product capabilities.

## About migrating old data

Old 0.6.x data can be migrated from Settings → Data: first review the preview and local check; bad lines are listed one by one (line and reason) and are discarded only after you confirm. The old ledger stays read-only and untouched, while the new ledger is written separately to `<data dir>/ledger/events.jsonl`. Old system `meta` rows do not enter the new ledger; old derived views go into a read-only “legacy view” reference (marked possibly inaccurate, with original quotes and ids, visible only in owner conversations, and she can review it with `perch_recall` `kind=legacy`); old diary files become diary events by date and enabled old worldbook entries become knowledge events. Credentials are never copied in plaintext; old tokens are counted only and are not migrated (enter the QQ token again under Settings → QQ); old `channels.qq` bridge URL / owner / bot ids appear only as initial values in Settings until the QQ group is saved. You can roll back to the old ledger before any new event is written; once the new ledger has new events, it only rolls forward.

After migration, to have her re-judge the old judgments herself: follow the [User Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md) in her bound session (“跟她说话”), or click “开始自动续批” under Settings → Data → “旧判断复核”, which sends the standard prompt only to that bound session; she uses only `perch_recall(kind=legacy, category=judgment, offset, limit)` and `perch_remember(kind=judgment, ...)`. Only new `judgment` events she writes herself in the bound session (tagged `legacy-review:self` automatically by the tool) count toward review progress; a `judgment` citing an old-judgment source written from any other session is rejected.

You can also call the owner-only `/perch/api/migrate` endpoint directly (GET preview; POST `preview` / `migrate` / `rollback`). See [`docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md).

## Recovery preflight (offline, read-only)

The package root also exports `preflightRecovery` (same implementation as `src/recoverycheck.js`): `import { preflightRecovery } from 'dsh-perch'`. It reads only the explicit `currentFile` (the original `events.jsonl`) and `backupFile` (backup `events.jsonl`) you pass, with optional `expectedInstanceId` and `anchorFile`; it never searches for backups, writes or modifies any file, or performs a switch or rollback. The returned report contains only counts, sequence numbers, hashes, type statistics and refusal codes — never event text. `switchEligible` is advisory only; whether to actually switch or recover remains the owner's decision.

## Recent updates and limits

- **Memory recall M1–M3 and a 16-message QQ carry-over (1.4.0)**: each turn carries a standing “important old words” block; her own words from the last 7 days join “useful right now”; memory questions tell her to check `perch_recall` first and answer from what she finds; QQ carry-over grows from 4 to 16 messages. See “How she grows” above.
- **Growth loop C: experience integration and relationship (1.4.0 · T-106)**: adds the read-only derivation module `src/integration.js` and a separate prompt section `perch:integration` (order 134, titled "经验与关系回看", with its own character/item limits and off switch; on by default, zero extra model calls, no new storage or ledger format): derives same-topic clusters of current judgments and judgments revised more than once (material + open question, no conclusion, no scores), aggregates per `personId` her impressions/revisions, relation signals and judgments/refusals/revisions involving that person (impressions live inside relationship, revisions stay traceable), and shows still-held refusals as the minimal unsettled clue (original text and time only; no guessing reactions or concessions). Defaults: at most 1 card per day, 2 items per card, 600-character budget, 3-day per-candidate cooldown, at most 2 offers per candidate; 7 new settings in the `day` group take effect, a read-only "今日经验回看成本" row appears in Settings, and `/perch/api/settings` returns `integrationCost`. Offer state reuses `growth-review-offer` (key prefix `integration:`) and does not consume B's daily limit, cooldown or cost. It runs on the shared incremental index: on an isolated 12k copy a warm 15-section pass is ≈1.5ms and the first pass after one append is ≈2.7ms with zero full-ledger reads; on a synthetic 61,850-event ledger (5×) warm ≈1.1ms (0.73×) and append first pass ≈2.4ms (0.89×); on the open-gate path (assemble, no offer write) 12k warm ≈1.3ms / append ≈1.9ms and 5× warm ≈1.2ms (0.92×) / append ≈2.4ms (1.26×); on the turn-mode gate path (old offer, her append keeps the turn gate closed) 12k append ≈1.8ms and 5× ≈1.8ms (1.00×) without rescanning the ledger. See [`docs/成长闭环-C-说明.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/成长闭环-C-说明.md).
- **Per-turn growth checks and all 14 L2 sections no longer slow down as the ledger grows (1.4.0 · T-105)**: `perch:growth`, `perch:growth-nudge` and `perch:growth-relevant` share one derived index that is validated against the ledger tail and absorbs appended events by reading only the new bytes; the other 11 sections share that same ledger view (no per-section full read + `filterVisible`), the nine time-independent sections reuse cached output until an appended event may affect them, `material`/`will` read through the index (O(1)/O(will)), and `perch:affect` also appends incrementally. Wording, thresholds, the 600-character budget and offer write timing are unchanged. On an isolated 12k-event copy, a warm 14-section pass went from 7.70s to **≈1.1–1.3ms** and the three growth sections from 7.59s to ≈0.3–0.4ms; the first pass after appending one event is **≈2.9ms with zero full-ledger reads**; a synthetic 61,565-event ledger is **≈1.0–1.1ms warm (≈0.9× of 1×, ≤1.5×)** and ≈1.9–2.0ms after one append (≈0.7×). Budgets, invalidation matrix and how to rerun: [`docs/成长检查性能-说明.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/成长检查性能-说明.md).
- **T-105 v2: every conversation read path stops re-reading the whole ledger**: beyond the 14 v1 sections, `perch:continuity`, `perch_recall`, `perch_diary`/taint writes, reflect, toolsay, roomlate, roomwire, lookintake, outbound audit and wake runtime now use the shared ledger read view `src/ledgerread.js` (version-checked; warm hits; append reads only new bytes; mismatch falls back to the original full readEvents semantics; returns a shallow copy). Tools still search linearly (recall warm ~88ms at 12k -> ~431ms at 61k); v2 promises no whole-ledger re-read, not a 1.5x search ratio.

- `1.4.2` completes the P1–P5, X1 and X2 mental-layer work: plan/event continuity, current beliefs, affect and autonomous action, feedback growth and relationship repair, first-context cultural background, offline recovery preflight and evidence provenance. X3 album is deferred. Full suite 2672 tests: 2671 pass, 1 skipped; strict release check PASS 27.
- `1.4.1` adds DSH 0.4.0-rc.1 workspace-environment compatibility (no more false session rotation on startup), fixes Bilibili/Douyin active search, and refreshes the README and the new memory-recall diagram.
- `1.4.0` collects the D follow-up fixes and memory recall: reworked topic clustering, `perch_recall kind=review`, evidence/review hints, owner visibility of their own private-chat words, memory recall M1–M3, and a 16-message QQ carry-over.
- `1.3.0` collects the growth loop and presentation: `perch_remember` adds action/outcome/revision kinds, new prompt sections for growth, self, growth nudges and "useful right now", reminders when taught things were not recorded, and better surfacing of accepted judgments, self-descriptions and refusals; stickers are managed by her (inbound images are no longer auto-added, and `perch_sticker` can collect and truly remove them); `perch_watch` supports local videos, coarse first-pass viewing and detailed time-range viewing. `1.2.7` fixes `perch_*` tools disappearing after upgrading to 1.2.6; adds an extra-tool authorization list under Settings → Other (search, pagination, manual entry, effective on save) and turns the Settings → Stickers list into search with 8 per page; fixes QQ stickers being sent as a plain-text path (restores the legacy `[表情]media/...` line as an image segment) and `perch_sticker` in the owner's private chat not recognizing stickers collected from that chat. `1.2.6` collects group-chat safeguards (no bot-to-bot chit-chat, stop auto-replies after a mute/block, and no endless retries on platform blocks), a new "random group replies" switch (off by default: mention-only) with per-group participation dropdowns, fixes to how impressions of people are written, revised, stored and shown (including prompt context and `perch_recall`), and a fix for all `perch_*` tools disappearing from the new session after a room rotation. `1.2.5` collects the QQ private-chat relaxation (no cross-audience privacy interception for owner↔her and sister 1:1 chats, while group and acquaintance/stranger private chats keep the original checks), wider inbound bubble merging (including while she is busy), sticker sending fixes (including legacy sticker library rebuild), and continuity packets that carry both the owner's words and the recent conversation topic across a room rotation. `1.2.4` adds QQ bubble splitting: plain-text replies are split on blank lines into multiple messages sent in order with an ~0.8s pause, single newlines inside a paragraph are kept, messages with images stay as one message, and the ledger still records one expression. `1.2.3` fixes path derivation when a real DSH profile only sets `root`: the Settings → Data migration status, legacy-judgment review button, and `perch_recall` work again, and lifecycle entry points fall back to `root` when locating the data root; it also refreshes the marketplace gallery and promo header. The focused fixes from `1.2.2`, the `1.2.1` QQ wake context, and the `1.2.0` video/image/Douyin/QQ drawing features remain.
- `1.2.2` is a focused fix release: `perch_*` tools are restricted to her bound session; QQ group participation, owner activity window, private-chat routing, identity checks, retry behavior, and auto-reply delivery records; persisted world-look state and Bilibili login cookies; overnight/all-day waking windows taking effect immediately; consistent settings defaults with fixed/read-only items really consumed at runtime, plus settings save accepting host-preparsed request bodies; ledger-level per-event-id dedupe for QQ inbound and DSH capture; feedback link/API cleanup, dev-only module isolation, and documentation alignment. The `1.2.1` QQ wake context and `1.2.0` video/image/Douyin/QQ drawing features remain.
- Settings → Data now opens “Reset her” and “Complete deletion”: review the scope preview first, enter a reason for reset, type “完全删除” for deletion, and confirm with a second click; execution is polled. After reset, old epochs are hidden by default (owner endpoints can request `includeHistory`); after complete deletion only the root-level `deletion-audit.json` remains, interrupted deletion keeps a recovery marker and resumes on restart while wake and QQ stay held.
- ASR exposes prepare, cancel, and status only. The host has no uninstall interface and no voiceprint installation interface.
- Waking hours: the window supports overnight spans (for example 22:00–08:00) and equal start/end (treated as all day); saved changes take effect immediately for scheduling and waking rather than waiting for the next day.
- Browsing the world: seen items are stored in `look-state.json` at the data root (most recent 500), so neither `perch_look` nor automatic world collection repeats the same item after a restart; world settings are also read from `config.json` under `root` / the `ledgerFile` directory, so the whole group no longer silently falls back when `settingsRoot` is omitted.
- Sticky notes: the read state behind “读过了” is stored in `notes-read.json` at the data root and survives closing the page or a restart; it writes nothing to the ledger and never deletes notes, and the page copy now says so.
- API cleanup: the old `/perch/api/lifecycle` endpoint now truthfully reports only backup as available (reset/delete live under the newer `/perch/api/lifecycle/{reset,delete}/prepare`, execute, and status routes); `/perch/api/migrate` drops the unused `apply` alias while keeping the documented preview, migrate, and rollback actions.
- Dev-only code isolation: 20 modules used only for migration verification, statistics, and test fixtures during development moved from `src/` to `tools/offline/`; repository scripts and tests keep using them, but they are no longer shipped in the npm package.
- Tool surface cleanup: the reserved `schedule_*` host-tool channel (off by default with no settings entry) has been removed from the allowlist/tool surface; internal wake scheduling is unaffected.
- Settings consistency: the owner cooldown default is unified at 30 minutes across settings and runtime fallback; fixed/read-only items (never proactively message strangers, short-video threshold, sticker library limit/idle days, update mode) are now consumed from settings instead of separate hardcoded constants, with drift-guard tests.
- Feedback links: when only `links.githubIssue` is configured, the generated new-issue URL now targets that repository (owner/repo parsed from it) instead of losing to the default `links.repo`; invalid issue links fall back to `links.repo`.
- Inbound idempotency: QQ inbound messages and DSH session capture now write once per event id at the ledger layer (sharing the cross-process append lock and incrementally checking existing ids); duplicate deliveries, restart replays, or multiple processes receiving the same message record only one event, without duplicate wake-ups or migration-count bumps.
- Settings save: `/perch/api/settings` now shares the body-reading logic used by other POST routes, accepting host-preparsed object bodies as well as strings, buffers, and readable streams; object bodies are subject to the same 64KB limit and validation.
- QQ channel: after an inbound message is recorded it wakes her, resuming her bound session through the host first if it is not live after a restart; while she is busy messages queue until idle, multiple visible messages in one turn are merged and sent back to the same QQ target through the outbound gate; plain text is split on blank lines into separate bubbles sent in order with an ~0.8s pause, messages with images stay as one message, the whole text passes the privacy/outbound gate once (cross-audience leak detection is exempt only for the owner's private chat and private chats with sisters listed in settings; acquaintances, strangers, and group chats are still checked, while hard secret blocking, redaction, and prompt-echo scrubbing still apply everywhere), and the ledger still records it as one expression; on the receiving side, consecutive plain-text messages from the same sender within 2.5 seconds (such as split bubbles) are merged into one wake; when she is busy and the previous wake is still queued, messages from the same sender within 10 seconds also join it, while messages from different senders or with images are not merged. If nothing was sent yet a failure is requeued with retry; if a bubble fails halfway the remaining bubbles stop and the whole reply is not resent; a silent fallback sends if the turn end never arrives. Pending reply targets stay valid for 5 minutes within the current process; the on-disk file is only a diagnostic snapshot and unfinished replies are not auto-resent after a restart. Without a bound session, host message factory, or after timeout, the message is recorded only. Group chats still follow group rules for whether to wake her (mention-only by default); real group-chat tests and the over-5-minute expiry path remain unit-tested only. Private chats are routed by person: the owner always gets a reply and ledger record; listed acquaintances and sisters get automatic replies only during her waking window, and at quiet hours the message is recorded only, with sisters paused after about 5 rounds (10 bot messages) for 30 minutes; semi-acquaintances with ledger history but not on a list get low-frequency replies only while she is awake (at most once per person per 10 minutes and 20 per day); completely unknown private chats are ignored by default (an explicit setting can opt in). Non-whitelisted groups are ignored even when the owner @-mentions her, and automatic replies also write delivery journal entries (speech-intent / delivery-attempt / delivery-result). When `expectedAccountId` or the bot QQ id is configured, inbound messages/notices from a wrongly connected account are dropped, and automatic sends are refused while identity is unconfirmed/mismatched or when the envelope account id disagrees.
- The About & Feedback page shows the project repository, GitHub issue, QQ group, and GitHub star entries by default; the plugin `links` config (repo / githubIssue / qqGroup) can override them. The repository contains no personal token.
- Test baseline: last full `node --test` 2672 total (2671 pass / 0 fail / 1 skipped); current `node tools/test-rewrite.mjs` 2671 (2670 pass / 0 fail / 1 skipped).

## Promotion and sharing

This card is for GitHub Social Preview, the opening of an article, and a product intro.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="dsh-perch share card" /></p>

- [Long copy](https://github.com/bychance6600/dsh-perch/blob/main/docs/promo/promo-long.md) is for a release note or product article.
- [Short copy](https://github.com/bychance6600/dsh-perch/blob/main/docs/promo/promo-short.md) is for a feed, forum, or video description.
- [Interactive tour](https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html) is for live demos and defaults to synthetic data.
- `docs/promo/platform/` keeps platform artwork for Bilibili, Zhihu, Xiaohongshu, and GitHub.
- `docs/promo/social-card.svg` and `social-card.png` are fallbacks where WebP is unavailable.

## Join the community

**perch community QQ group: 1063840839**. Scan the code or use the invite link to join the conversation.

<p align="center"><a href="https://qm.qq.com/q/6oaKwUtwis"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/qq-group-1063840839.png" width="260" alt="perch community QQ group QR code" /></a></p>

Invite link: https://qm.qq.com/q/6oaKwUtwis

## Docs and license

See [`https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md), [`https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md), and [`https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md). MIT. Keep the license and copyright notice when redistributing.

<p align="center"><em>Give her a room. Let experience do the talking.</em></p>


> Visibility note: the owner can see their own messages from private/group chats in the owner DSH (D-2026-12-26-026); other people's messages still follow audience scopes.


> Memory-question note: when the owner's recent message asks “do you remember / what happened before”, `growth-relevant` appends a hint to check `perch_recall` first; if there are no related entries it emits `## 从前的事` plus that hint (T-112).


> Memory recall M2+M3: her own utterances from the last 7 days (≥2h old, synonym-normalized, recency-weighted) join `growth-relevant`; a standing “要紧旧话” block carries relationship/commitment/identity memories every turn (T-113).
