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
| **Observation** | Record a user-written observation, supported by one or more original materials or derived from other observations. Track missing basis, review flags and manual duplicate hints. |
| **Research** | Select a person and cite materials, observations, or both. Add notes, optional characteristics and manually recorded Jungian evidence. |

Find original materials and observation records under the two views in the Materials Library. Add materials from a person profile or start a study from a material. Preview sources inside the editor, search across the workspace, and keep an unsaved draft while navigating. The **Data management** page offers backup import, export and recovery.

### Optional Jungian framework

Studies can stand on their own or record supporting and counterevidence for the eight Jungian cognitive functions. The V2.1 development branch adds a two-column model view on wider screens and an evidence distribution chart with count and weight views. The chart summarizes recorded evidence. It does not measure ability, predict personality type or provide a standardized test result.

## Data and privacy

Noema is local-first. The app keeps records in your browser's local storage for its website origin, with no app account or cloud sync. Writes use Web Locks, a baseline comparison and write verification. Imports are validated and previewed, and the original stored library is protected before replacement or migration.

Keep offline exports. Browser storage depends on the device, profile and site origin, and clearing site data can remove your library and local recovery copies. An exported backup can contain private research. Use a trusted device and store backups privately.

## Development

TypeScript, browser DOM APIs and CSS, built with Vite. Unit and storage tests use Node's test runner. Browser flows use Playwright with Chromium.

V2.2 is a local candidate on `feat/v2.2-material-observation`, based on the archived development line. The checkout below shows the published base. To verify the V2.2 candidate, use the local feature checkout.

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

Run `npm run typecheck`, `npm run build` and `npm test`. Run `npm run test:e2e` and `python3 tests/batch1_flows.py` through `python3 tests/batch4_flows.py` serially. Browser tests require Python, Playwright and Chromium.

## Status and limitations

The V2.2 candidate awaits independent acceptance and release approval. The online address is a separate deployment. Its current SHA must be verified before release. V2.2 does not include Big Five scoring. Manual locations are user-written labels, and session drafts last for the current browser document.

The v8 archive uses a separate storage key. When opening a v7 library, export a copy, review the migration preview, and explicitly authorize the upgrade. Older clients may continue to write their own v7 library; those edits do not sync to v8. The in-app **使用指南** describes the workflows. See [CHANGELOG.md](CHANGELOG.md) and [MAINTENANCE.md](MAINTENANCE.md) for change and verification details.

## License

All rights reserved.

This repository is publicly available for portfolio and demonstration purposes. No license is granted to reproduce, modify, distribute, or commercially use the project without prior permission, except as permitted by applicable law or platform terms.
