# 🐦 dsh-perch

**When you change the model, do you have to start meeting her again?**

<p align="center"><a href="https://github.com/bychance6600/dsh-perch"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="dsh-perch share card: switch models, she is still herself" /></a></p>

<p align="center"><img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" /> <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" /> <img src="https://img.shields.io/badge/release-v1.4.2-6a5acd" alt="release" /> <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></p>

<p align="center"><strong>Append-only ledger</strong>　·　<strong>Switch models, keep her</strong>　·　<strong>Auditable permissions and sources</strong></p>

<p align="center"><a href="README.md">简体中文</a>　·　<a href="https://github.com/bychance6600/dsh-perch">Open the repository</a>　·　<a href="https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html">Open the interactive tour</a></p>

**dsh-perch is a zero-dependency plugin for DeepSeek Harness (DSH)**: there are no personality sliders, affinity scores, or persona prompts; her experiences live in a local append-only event stream, so the model or the room can change while what happened remains — who she is can only grow from experience. It is for people who want an AI that remembers what happened between them and can show its sources.

## Quick start

**Prerequisites**: DSH `>=0.2.0-rc.1` and Node `>=22`; npm package name `dsh-perch`. Data lives in `~/.dsh-perch` by default (Windows: `C:\Users\<you>\.dsh-perch`, override with `DSH_PERCH_HOME`), and the ledger is `<data dir>/ledger/events.jsonl`. The default entry point is a DSH session; QQ, browsing, Bilibili/Douyin login, and voice are optional entry points shaped by the host and local assets.

**Install** (pick one, then restart the host):

1. **Windows one-shot script**: run from the repository directory
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
   It finds your DSH profile (default `desktop`, or pass `-Profile`), installs the plugin into the profile with pnpm, and adds `"dsh-perch"` to `dsh.profile.bundles` in the profile's `package.json`. Optional flags: `-LocalPath <repo dir>` links a local checkout, `-FfmpegZip <ffmpeg.zip>` installs ffmpeg too, `-DryRun` only previews.
2. **Manual profile install**: go to the DSH profile directory (default `~/.dsh/profiles/desktop`), install the package, then add `"dsh-perch"` to the `dsh.profile.bundles` array in that directory's `package.json`:
   ```bash
   cd ~/.dsh/profiles/desktop
   pnpm add dsh-perch   # or with npm: npm install dsh-perch
   ```
3. **Restart DSH** (running package files are not hot-replaced). The first start creates her default home in the data directory; the entry page notes that no session is bound yet. Follow the host prompt into “跟她说话” or continue in a DSH session and say one sentence.

**ffmpeg (optional, only for “watching frames”)**: the npm package ships the `bin/` ffmpeg present on the packaging machine (1.4.2 includes `bin/win32-x64/ffmpeg.exe`). If it is missing, run `node tools/setup-ffmpeg.mjs <ffmpeg.zip>` in the repository or install directory, or use `install.ps1 -FfmpegZip <ffmpeg.zip>`. Without it the plugin still works; only frame viewing degrades.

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

Events enter `ledger/events.jsonl` first; the ledger is append-only. Derived results can be thrown away and recomputed — the ledger never becomes a second suspect source of truth; the important old words and the useful-right-now items are both a small slice of that ledger brought back before her each turn.

## Permission before polish

The memory graph and star map show only what the current grant can see. Writes are bounded by the source trust level and target zone. Untrusted text cannot directly change personality or rules, and outbound text goes through an output check.

![Nine layers and permission boundary](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/boundaries.svg)

Security is not a badge in the corner. It is the path from inbound material through ledger and projections to the view. The full boundary diagram appears once here. Its SVG and interactive source remain in `docs/promo/diagrams/`.

## Settings and defaults

Settings hold environment parameters only: **no personality, character, or affinity settings**; each switch changes where, when, and how often, not who she is. There are eight groups: Her day, Speech & groups, Browsing the world, QQ channel, Stickers, Data, Runtime assets, Other. Except for fixed / read-only items, click Save in the group after editing. Defaults follow `src/settingsschema.js`:

- **Her day**: waking hours 08:00–23:00, up to 4 wake-ups per day, at least 45 minutes between them, evening summary on; growth review and experience review default to `day` (at most 1 card per day, 2 items per card, 600 characters).
- **Speech & groups**: random group replies off by default (mention-only); unknown private chats off by default (ignored); proactively contacting acquaintances off; quiet hours 23:00–08:00; group whitelist empty (non-whitelisted groups are ignored even when the owner @-mentions her); “never proactively message strangers” and “at most one message per turn” are fixed on.
- **Browsing the world**: master browsing switch on by default, browsing hours 08:00–23:00, up to 6 batches per day, empty blacklist.
- **QQ channel**: QQ bridge disabled by default; it takes effect only after entering the bridge WS URL, token, and owner QQ number (bot QQ number optional) and saving; the token is stored encrypted and never echoed.
- **Other**: extra tool authorization is empty by default; dangerous tools are never allowed.

Safe by default: she only sees tools on the allowlist, and extra tools must be ticked by the owner; untrusted text cannot directly change personality or rules, outbound text passes an output check; after a reset old epochs are hidden by default; the repository contains no personal token. Full details: [User Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md).

## Data, backup and uninstall

- **Where data lives**: `~/.dsh-perch` by default (Windows: `C:\Users\<you>\.dsh-perch`); the ledger `<data dir>/ledger/events.jsonl` is append-only and all her experience is local; logs are in `<data dir>/logs/perch.log`.
- **Backup and moving machines**: Settings → Data → “现在备份” (Backup now) copies the current ledger into `backups/` under the data directory, keeping the latest 3 (tokens are not copied); you can also copy the whole `~/.dsh-perch`. To move machines, take the whole directory and reinstall the plugin with the steps above.
- **Reset and complete deletion**: Settings → Data. Both show a scope preview first and need a second confirmation (a reason for reset; type “完全删除” for deletion). After reset, old epochs are hidden by default; complete deletion leaves only the root-level `deletion-audit.json` and cannot be undone; if interrupted, restarting DSH resumes cleanup while wake and QQ stay held.
- **Rollback**: during old-data migration you can roll back to the old ledger before any new event is written; once new events exist it only rolls forward.
- **Uninstall**: back up first, then remove `dsh-perch` from the DSH profile (`pnpm remove dsh-perch` or `npm uninstall dsh-perch`, and delete `"dsh-perch"` from `dsh.profile.bundles`), then restart DSH; whether to keep `~/.dsh-perch` is up to you. Full steps: [Uninstall](https://github.com/bychance6600/dsh-perch/blob/main/docs/卸载.md).
- **Privacy**: zero third-party dependencies, data stays local; credentials are never copied in plaintext, and the repository ships no token.

## FAQ

- **She ignores me?** Check whether the Today page has new events, then the end of `<data dir>/logs/perch.log`. Common causes: no bound session, the agent is busy (QQ inbound messages queue until idle), or the host provides no message factory.
- **She doesn't remember what we said?** Check whether you just reset her (old epochs are hidden by default), then whether the record is in the current epoch and visible under permissions. Not finding it does not mean it was deleted.
- **She doesn't answer in a group even when @-mentioned?** Check whether the group is whitelisted, whether the bridge is connected (Settings → QQ channel shows status), and whether group rules allow it.
- **Reset or complete deletion fails?** Follow the page prompt; if deletion is interrupted, restarting DSH resumes cleanup while the service stays held. Do not hand-delete `deletion-audit.json` / `deletion-in-progress.json` to bypass recovery.
- **When reporting an issue, bring three things**: version (Settings → Other), `<data dir>/logs/perch.log`, and her exact words plus your previous message. More in the [User Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md), section 9.

## About migrating old data

Old 0.6.x data can be migrated from Settings → Data: first review the preview and local check; bad lines are listed one by one (line and reason) and are discarded only after you confirm. The old ledger stays read-only and untouched, while the new ledger is written separately to `<data dir>/ledger/events.jsonl`. Old system `meta` rows do not enter the new ledger; old derived views go into a read-only “legacy view” reference (marked possibly inaccurate, with original quotes and ids, visible only in owner conversations, and she can review it with `perch_recall` `kind=legacy`); old diary files become diary events by date and enabled old worldbook entries become knowledge events. Credentials are never copied in plaintext; old tokens are counted only and are not migrated (enter the QQ token again under Settings → QQ); old `channels.qq` bridge URL / owner / bot ids appear only as initial values in Settings until the QQ group is saved. You can roll back to the old ledger before any new event is written; once the new ledger has new events, it only rolls forward.

After migration, to have her re-judge the old judgments herself: follow the [User Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md) in her bound session (“跟她说话”), or click “开始自动续批” under Settings → Data → “旧判断复核”, which sends the standard prompt only to that bound session; she uses only `perch_recall(kind=legacy, category=judgment, offset, limit)` and `perch_remember(kind=judgment, ...)`. Only new `judgment` events she writes herself in the bound session (tagged `legacy-review:self` automatically by the tool) count toward review progress; a `judgment` citing an old-judgment source written from any other session is rejected.

You can also call the owner-only `/perch/api/migrate` endpoint directly (GET preview; POST `preview` / `migrate` / `rollback`). See [Migration Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md).

## Recovery preflight (offline, read-only)

The package root also exports `preflightRecovery` (same implementation as `src/recoverycheck.js`): `import { preflightRecovery } from 'dsh-perch'`. It reads only the explicit `currentFile` (the original `events.jsonl`) and `backupFile` (backup `events.jsonl`) you pass, with optional `expectedInstanceId` and `anchorFile`; it never searches for backups, writes or modifies any file, or performs a switch or rollback. The returned report contains only counts, sequence numbers, hashes, type statistics and refusal codes — never event text. `switchEligible` is advisory only; whether to actually switch or recover remains the owner's decision.

## How this delivery is checked

- The public repository keeps only what users and contributors need: the document map and more notes are in [docs/INDEX.md](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md), and the hard constraints for changing code are in [AGENTS.md](https://github.com/bychance6600/dsh-perch/blob/main/AGENTS.md).
- Before each release, run `node tools/release-check.mjs --strict --run-tests` in the repository (checks zero dependencies, published surface, version consistency, CHANGELOG, README test count, and runs the full test suite); per-release changes are in [CHANGELOG.md](https://github.com/bychance6600/dsh-perch/blob/main/CHANGELOG.md).
- Zero third-party dependencies, MIT; keep the license and copyright notice when redistributing.

## Limits and verification

- ASR exposes prepare, cancel, and status only; the host has no uninstall interface and there is no voiceprint installation interface yet.
- Real group chats and QQ pending-reply targets older than 5 minutes are covered by unit tests only, not long-term verified in a real group.
- Watching video / frames needs local ffmpeg; Douyin, Bilibili, and voice depend on host capabilities and local assets; on failure check Settings → Runtime assets and the log.
- One symlink-related test is skipped on Windows (1 skipped). Test baseline: full `node --test` 2676 total (2675 pass / 0 fail / 1 skipped); current `node tools/test-rewrite.mjs` 2675 total (2674 pass / 0 fail / 1 skipped).
- Current release `1.4.2` (2026-12-31): completes the P1–P5, X1 and X2 mental-layer work: plan/event continuity, current beliefs, affect and autonomous action, feedback growth and relationship repair, first-context cultural background, offline recovery preflight and evidence provenance. X3 album is deferred; `1.4.1` brought DSH 0.4.0-rc.1 workspace-environment compatibility, Bilibili/Douyin active-search fixes, and refreshed README and memory-recall diagram. Earlier releases and details: [CHANGELOG.md](https://github.com/bychance6600/dsh-perch/blob/main/CHANGELOG.md).
- The isolated walkthrough covers Windows only; real DSH host auto-install and macOS / Linux were not tested in this pass.

## Promotion and sharing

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

More in the [User Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md), [document map](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md), [Migration Guide](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md), and [Uninstall](https://github.com/bychance6600/dsh-perch/blob/main/docs/卸载.md); hard constraints for changing code are in [AGENTS.md](https://github.com/bychance6600/dsh-perch/blob/main/AGENTS.md). MIT. Keep the license and copyright notice when redistributing.

<p align="center"><em>Give her a room. Let experience do the talking.</em></p>
