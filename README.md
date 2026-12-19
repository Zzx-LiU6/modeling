# Noema

**Personal Research Workspace · 个人研究工作台**

> Understanding is always a work in progress.
>
> 理解从来不是一个完成时。

[Try Noema online](https://noemary.pages.dev/)

Noema helps you collect what happened, trace what led to an interpretation, and revisit your understanding of a person as new evidence arrives.

Noema 是以人物研究为中心的个人研究工作台。你可以从一段原始材料、一个人物档案或一条研究开始。先保存发生过的事情，再记录观察、疑问和解释，并在新证据出现时回看和修订。

## What you can do

| Record | Purpose |
| --- | --- |
| **Person** | Keep a profile and review its linked materials, studies and accumulated observations. |
| **Material** | Keep original speech, actions or other source notes with dates, sources, tags and related people. Materials can be recorded before you know what they mean. |
| **Research** | Select a person and one or more materials, then write notes, add optional characteristics, or record theory-based evidence. |

Start in any of the three libraries. Add materials from a person profile or start a study from a material. Preview sources inside the editor, search across the workspace, and keep an unsaved draft while navigating. The **Data management** page offers backup import, export and recovery.

### Optional Jungian framework

Studies can stand on their own or record supporting and counterevidence for the eight Jungian cognitive functions. The V2.1 development branch adds a two-column model view on wider screens and an evidence distribution chart with count and weight views. The chart summarizes recorded evidence. It does not measure ability, predict personality type or provide a standardized test result.

## Data and privacy

Noema is local-first. The app keeps records in your browser's local storage for its website origin, with no app account or cloud sync. Writes use Web Locks, a baseline comparison and write verification. Imports are validated and previewed, and the original stored library is protected before replacement or migration.

Keep offline exports. Browser storage depends on the device, profile and site origin, and clearing site data can remove your library and local recovery copies. An exported backup can contain private research. Use a trusted device and store backups privately.

## Development

TypeScript, browser DOM APIs and CSS, built with Vite. Unit and storage tests use Node's test runner. Browser flows use Playwright with Chromium.

Use the development branch for Noema. The repository's default `main` branch is the legacy Cognitive Model site. Until V2.1 is pushed, a fresh clone obtains the published development-branch version.

```bash
git clone --branch feat/r3-workspace-layout --single-branch https://github.com/Zzx-LiU6/modeling.git
cd modeling
npm ci
npm run dev
npm run build
```

Open the URL printed by Vite. The production files are written to `dist/`.

```text
src/components/     Shared interface and model display
src/views/          Workspace, libraries, details and editors
src/core/           Storage, validation, migration, import/export and calculations
src/store.ts        Shared application state and write path
src/navigation.ts   Navigation authorization and session drafts
src/router.ts       Hash route parsing
src/styles/         Interface and responsive styling
tests/              Node tests and Playwright Chromium flows
```

The V2.1 acceptance run passed `npm run typecheck`, `npm run build`, `npm test` (30 tests), and `npm run test:e2e` (89 Chromium flows). Browser tests require Python, Playwright and Chromium.

## Status and limitations

The online address serves the V2.0 line. The V2.1 changes described here are development work and have not been deployed as part of this update. Manual excerpts have no exact source offsets, drafts stay in the current document session, and records are saved per browser origin. See [the changelog](CHANGELOG.md) and [maintenance notes](MAINTENANCE.md) for deployment boundaries and deferred work.

## Screenshots

Screenshots will be added after a verified capture. [Explore the deployed workspace](https://noemary.pages.dev/).

## License

All rights reserved.

This repository is publicly available for portfolio and demonstration purposes. No license is granted to reproduce, modify, distribute, or commercially use the project without prior permission, except as permitted by applicable law or platform terms.
