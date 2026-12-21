# 🐦 dsh-perch — Give DSH a person who grows from an event stream

<p align="center">
  <img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" />
  <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" />
  <img src="https://img.shields.io/badge/release-v1.0.0--rc.1-6a5acd" alt="release candidate" />
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" />
</p>

[简体中文](README.md) · **English**

## 🌌 Hero

**She is not an assistant or a role-play preset.** Her experiences are recorded in an append-only event ledger. Memory, relationships, and the star map are derived by replaying those events. Changing the model does not replace the person that has grown here.

<p align="center">
  <img src="docs/promo/screenshots/hero-home.webp" width="100%" alt="Perch home panel rendered with synthetic data" />
</p>

> This screenshot comes from the implemented UI at `cb77c7b3`. It shows the first-use empty state. Dates, counts, and events are synthetic.

## 🧭 Positioning

| What it gives you | How this release does it |
| --- | --- |
| One factual source | `events.jsonl` is append-only. Derived state can be rebuilt from events |
| Memory and relationships | Sourced derived records, relationship signals, and an authorized graph view |
| One workspace | Home, today, memory graph, star map, and settings in the DSH panel |
| Reviewable boundaries | Normalize inbound material, constrain writes by trust × zone, filter reads by audience / grants |

There is no personality settings menu. No sliders, affinity score, or persona prompt box. A message starts as something she heard. A judgment needs its source.

## 🖼 Images and captions

<p align="center">
  <img src="docs/promo/screenshots/hero-sky.webp" width="100%" alt="Star map view rendered with synthetic data" />
</p>

**The hero** shows the implemented home panel and the star-map entry point. The 3,680 events, 16 people, and 18 entities in this image are anonymous synthetic data for layout only.

![Event to derived memory flow](docs/promo/diagrams/growth.svg)

**How she grows** Events are appended first. Deterministic replay then derives memory, relationship signals, and the star map. The diagram is structural and contains no personal ledger material.

![Nine layers and permission boundary](docs/promo/diagrams/boundaries.svg)

**Nine layers and permission boundary** The image expands the relevant path. Unauthorized material is filtered before reads. Untrusted text cannot write directly to personality or rules.

## ⚡ Quick start

1. Prepare DSH `>=0.2.0-rc.1` and Node `>=22`.
2. Install `dsh-perch` into a DSH profile and restart the host.
3. Open the Perch panel and start from Today. The host and plugin create the data directory under their normal rules.

```bash
npm install dsh-perch
```

The default shape is a DSH session. QQ, Bilibili, Douyin, video, and voice are optional integrations whose availability depends on the host and local runtime assets. The package keeps all dependency fields empty.

Test baseline (measured on this Windows machine): `node --test` 3875 total / 3872 pass / 1 environment red (legacy qq-channel symlink EPERM, absent on Linux CI) / 2 skipped (4 more skipped where ffmpeg is absent); `node tools/test-rewrite.mjs` 2036 total / 2035 pass / 0 fail / 1 skipped.

## 🏗 Architecture and permissions

```mermaid
flowchart LR
  A[Events / channels / tools] --> B[Normalize inbound]
  B --> C[Write and access gates]
  C --> D[events.jsonl append-only]
  D --> E[Deterministic replay]
  E --> F[Memory / relationships / star map]
  F --> G[Authorized read-only view]
```

![Architecture and permission boundary](docs/promo/diagrams/boundaries.svg)

The ledger is the evidence layer. Memory is the replay result. Outbound text also passes an output check, and secrets are blocked from leaving. The tool surface cannot change its own rules or read outside the current grant.

## 🤝 Multi-model collaboration

![Multi-model collaboration and acceptance](docs/promo/diagrams/collaboration.svg)

This package records the real collaboration behind the promotion assets. Codex / astra 6.3 handled UI, visual work, and copy. The blueprint owner handled contract-setting, acceptance, and merge. S4 used independent tickets from gpt-6.3-astra and gemini-4-neon. The five-class migration gate applies only to the migration calibration on two anonymous copies, not to every UI change; regular changes pass the gate plus dual-model S4 review. The migration tool was exercised against two anonymous copies, with all five gate categories passing independently. This describes the delivery process. It does not claim broader host support or unfinished product capabilities.

## 🔁 Migration and upgrade

![Optional migration route](docs/promo/diagrams/migration.svg)

Migration is an optional upgrade route. It starts from a read-only copy and evaluates coverage, semantic hashes, provenance, retrieval, and continuity. A failed gate writes nothing. A new ledger is writable only after `verified` and a passed self-check. Once new events exist, the safe path is forward progress.

Read [`docs/迁移指南.md`](docs/迁移指南.md) and [`docs/迁移-切换手册-实例级状态机.md`](docs/迁移-切换手册-实例级状态机.md) before attempting a real migration. This package contains no real user data.

## 🚧 Known boundaries

- `1.0.0-rc.1` is a release candidate. Reset and complete deletion are not open yet.
- ASR currently exposes prepare, cancel, and status. The host has no uninstall interface and no voiceprint installation interface.
- Voice, video, external channels, and host capabilities depend on local conditions. Missing pieces degrade or show status.
- The baseline retains one Windows symbolic-link environment red. This branch adds no new failures. The result is not described as fully green.
- Star-map and graph views are subject to authorization, quotas, and host capabilities. All numbers in the promotion images are synthetic.

## 📦 Promotion assets and interactive source

- [Interactive HTML source](docs/promo/interactive-demo.html) switches between Home and Star map locally.
- [Long-form copy](docs/promo/promo-long.md) is for a product post or release note.
- [Short-form copy](docs/promo/promo-short.md) is for a feed, forum, or changelog summary.
- [Social card](docs/promo/social-card.svg) is for repository previews and sharing.
- [Archify diagrams](docs/promo/diagrams/) contain the source JSON, HTML, and SVG exports.

## 📚 Documentation

See [`docs/使用指南.md`](docs/使用指南.md), [`docs/INDEX.md`](docs/INDEX.md), and [`docs/迁移指南.md`](docs/迁移指南.md) for deeper details. Read [`AGENTS.md`](AGENTS.md) before contributing.

## 📄 License

MIT. Keep the license and copyright notice when redistributing.
