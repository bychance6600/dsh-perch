# 🐦 dsh-perch

**When you change the model, do you have to start meeting her again?**

<p align="center"><a href="https://github.com/bychance6600/dsh-perch"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/social-card.webp" width="100%" alt="dsh-perch share card: switch models, she is still herself" /></a></p>

<p align="center"><img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" /> <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" /> <img src="https://img.shields.io/badge/release-v1.0.0-6a5acd" alt="release candidate" /> <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></p>

<p align="center"><strong>Append-only ledger</strong>　·　<strong>Switch models, keep her</strong>　·　<strong>Auditable permissions and sources</strong></p>

<p align="center"><a href="README.md">简体中文</a>　·　<a href="https://github.com/bychance6600/dsh-perch">Open the repository</a>　·　<a href="https://raw.githack.com/bychance6600/dsh-perch/rewrite/docs/promo/interactive-demo.html">Open the interactive tour</a></p>

```bash
npm install dsh-perch
```

Prepare DSH `>=0.2.0-rc.1` and Node `>=22`, install the plugin, and restart the host. The default path starts in a DSH session. QQ, browsing, and voice are optional entry points shaped by the host and local assets.

## She is not a prompt

Many AI products hide “who she is” inside a prompt. dsh-perch keeps experience in a local append-only event stream. What she said, what she saw, and when she changed her mind retain their sources. The model can change. The room can change. What happened here remains.

This is not a chat transcript with a new label. Facts are append-only. Memory and relationships are rebuildable projections. There are no personality sliders, affinity scores, or “you are a gentle…” prompt boxes. Her shape can only grow from experience.

## See her growing

The star map carries the feeling of someone moving forward with a past. Dates, events, people, and entities in the images are anonymous synthetic data.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/screenshots/star-map.webp" width="100%" alt="Star-map workspace rendered with synthetic data" /></p>

The next four views come from one synthetic tour. They show the density of pages that can be opened, inspected, and followed back to evidence.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/screenshots/today.webp" width="49%" alt="Today page with timestamped events and evidence labels" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/screenshots/entities.webp" width="49%" alt="Entities page with people, impressions, and self records" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/screenshots/settings.webp" width="49%" alt="Settings page with environment controls and permission labels" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/screenshots/home.webp" width="49%" alt="Perch home workspace under the night sky" /></p>

Want to click through it? [Open the online / local interactive tour](https://raw.githack.com/bychance6600/dsh-perch/rewrite/docs/promo/interactive-demo.html). Its top bar switches between Home, Today, Entities, Settings, and Star map. Every record is synthetic.

## How she grows

A small change of mind is enough to show the mechanism. She first records a guess that winter means no water birds. In the afternoon, she sees them by the footbridge. At night, she says, “I changed my mind.” Those events do not become one polished summary. They remain events. Memory, relationship signals, and the star map are replayed from them. You can follow a judgment back to its words and see what made it change.

![Event to derived memory](https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/diagrams/growth.svg)

The event stream is `events.jsonl`, append-only. Derived results can be discarded and rebuilt. The ledger is the evidence layer, not a second mutable story.

## Permission before polish

The memory graph and star map show only what the current grant can see. Writes are bounded by the source trust level and target zone. Untrusted text cannot directly change personality or rules, and outbound text goes through an output check.

![Nine layers and permission boundary](https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/diagrams/boundaries.svg)

Security is not a badge in the corner. It is the path from inbound material through ledger and projections to the view. The full boundary diagram appears once here. Its SVG and interactive source remain in `docs/promo/diagrams/`.

## How it was made

This was not a showcase page finished by one model. Codex / astra 6.3 handled UI, visual work, and copy. The blueprint owner handled contract-setting, acceptance, and merge. S4 used independent tickets from gpt-6.3-astra and gemini-4-neon. The migration tool's five gates are for migration calibration only, exercised against two anonymous copies and kept independent.

![Multi-model collaboration and acceptance](https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/diagrams/collaboration.svg)

The workflow has boundaries too. It describes how this delivery was checked. It does not claim broader host support or unfinished product capabilities.

## Optional migration upgrade

Start from a read-only copy. Check coverage, semantic hashes, provenance, retrieval, and continuity for migration calibration. A failed gate stops before writing the candidate ledger. A new ledger becomes writable only after self-check and `verified`. Once new events exist, the safe direction is forward.

![Optional migration route](https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/diagrams/migration.svg)

This is an optional upgrade route, not the default install step. Read [`https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移指南.md) and [`https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移-切换手册-实例级状态机.md`](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移-切换手册-实例级状态机.md) before starting.

## What 1.0.0 does not do yet

- `1.0.0` is the official release. Reset and complete deletion are not open yet; they will follow after the safety audit.
- ASR exposes prepare, cancel, and status only. The host has no uninstall interface and no voiceprint installation interface.
- Migration gates are for migration calibration only. They are not a daily quality score or a capability promise.
- The QQ channel currently records inbound events only: it does not wake the model or send QQ replies automatically. Cooldowns, daily group limits, quiet hours, and proactive-acquaintance settings are not connected yet, so changing them has no runtime effect.
- GitHub and QQ group links on the About & Feedback page come from the plugin links config (repo / githubIssue / qqGroup); unset links stay hidden, and the repository contains no personal token.
- The baseline is `node --test` 3886 total, 3883 pass, 1 Windows symbolic-link environment red, and 2 skipped. Release check says “no new failures”, not “fully green”.

## Promotion and sharing

This card is for GitHub Social Preview, the opening of an article, and a product intro.

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/social-card.webp" width="100%" alt="dsh-perch share card" /></p>

- [Long copy](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/promo/promo-long.md) is for a release note or product article.
- [Short copy](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/promo/promo-short.md) is for a feed, forum, or video description.
- [Interactive tour](https://raw.githack.com/bychance6600/dsh-perch/rewrite/docs/promo/interactive-demo.html) is for live demos and defaults to synthetic data.
- `docs/promo/platform/` keeps platform artwork for Bilibili, Zhihu, Xiaohongshu, and GitHub.
- `docs/promo/social-card.svg` and `social-card.png` are fallbacks where WebP is unavailable.

## Join the community

**perch community QQ group: 1063840839**. Scan the code or use the invite link to join the conversation.

<p align="center"><a href="https://qm.qq.com/q/6oaKwUtwis"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/rewrite/docs/promo/qq-group-1063840839.png" width="260" alt="perch community QQ group QR code" /></a></p>

Invite link: https://qm.qq.com/q/6oaKwUtwis

## Docs and license

See [`https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/使用指南.md`](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/使用指南.md), [`https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/INDEX.md`](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/INDEX.md), and [`https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/rewrite/docs/迁移指南.md). MIT. Keep the license and copyright notice when redistributing.

<p align="center"><em>Give her a room. Let experience do the talking.</em></p>
