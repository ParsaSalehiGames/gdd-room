![GDD Room Cover](docs/cover.jpg)

# GDD Room

Local-first game design workspace for indie developers and small teams. Open any game project folder (Godot, Unity, Unreal, or plain design docs) and keep your GDD, Kanban, balance sheets, dialogue graphs, concept art, SFX library, playtest logs, and Git sync directly in local Markdown and JSON files.

No external database. No vendor lock-in.

Built by **Parsa Salehi** — [parsasalehigames.ir](https://parsasalehigames.ir)

## Screenshots

| Overview & Project Doctor | Kanban Board (Weekly Sprint & Assignees) |
| --- | --- |
| ![GDD Room Overview](docs/screenshots/overview.png) | ![GDD Room Kanban Board](docs/screenshots/kanban.png) |

| Dialogue & Quest Graph | AI Hub (Roles, Pinned Models & Snapshots) |
| --- | --- |
| ![GDD Room Dialogue Graph](docs/screenshots/dialogue.png) | ![GDD Room AI Hub](docs/screenshots/ai-hub.png) |

## Features

- **Workspace & Docs**
  - Multi-project dashboard with engine auto-detection (`Godot`, `Unity`, `Unreal`, `Web/JS`)
  - Markdown GDD editor with live preview, formatting toolbar, and auto RTL/LTR support (Persian/Arabic/English)
  - Project Doctor health check card on Overview with direct links to fix missing items
  - Universal `Ctrl+Z` / `Ctrl+Y` undo/redo and `Ctrl+K` command palette
- **Production & Design Tools**
  - **Kanban Board** (`TASK_BOARD.md`): drag-and-drop cards, weekly sprint banner with progress bar, `@assignee` tags and filters
  - **Ideas Vault** (`IDEAS.md`): custom categories, drag-and-drop images, promote directly to Kanban
  - **Concept Art & Moodboard**: custom categories, drag-and-drop, `Ctrl+V` clipboard paste, reference image slots, soft-delete **Trash Bin** with `Undo` and restore
  - **Balance Sheet & Simulator** (`BALANCE.json`): CSV import/export, sorting, reordering, double-confirm delete, deterministic TTK/DPS/drop-rate calculator
  - **Dialogue Graph** (`DIALOGUE.json`): visual node graph, in-app test play, export to `JSON`, UTF-8 BOM localization `CSV`, and standalone offline `Playable HTML`
  - **Level Board & Team Notes** (`BOARD.json`): 2D spatial grid for rooms, multi-line color-coded notes with author/timestamp, drag & direct resize, pin & auto-arrange, comments/replies, filters, linked GDD docs/Kanban tasks, pinned concept art, and pinned **SFX** with inline Play/Stop
  - **SFX Browser**: recursive scan for `.wav`/`.ogg`/`.mp3`/`.flac`/`.m4a`, Web Audio waveform preview, drag-tagging, upload, copy `res://` path
  - **Playtest Tracker & Devlog** (`PLAYTEST.json`, `DEVLOG.md`): dev timer, bug tracker with screenshot paste, ship checklist, build history
- **AI Hub & Safety**
  - Supports **Gemini**, **OpenAI (ChatGPT)**, **Anthropic (Claude)**, **OpenRouter**, **Ollama (local)**, and any **Custom OpenAI-compatible API**
  - Role presets (`General`, `Game Designer`, `Code Reviewer`, `Lore Writer`, `Balance Critic`) with per-role pinned model routing and quick handoff buttons
  - Diff preview (`Approve` / `Reject` / `Apply All`) with automatic local **Snapshots & Rollback** in `.studiolite/snapshots/`
- **Git & Collaboration**
  - Built-in `init`, `remote`, `branch`, `pull`, `push`, `commit`, and AI/local commit message suggestions
  - Deletion/large-commit safety confirmation before `git commit` and dirty-tree warning before `pull` or branch switch
  - Optional multi-user team mode (`VPS_MODE=true`) with login, Personal/Team project visibility, **real-time WebSocket Presence** (online avatars, active members panel, viewing/editing indicators), **real-time Board Notes sync**, **Yjs CRDT collaborative Markdown editing** with live cursors, SSE fallback, and Docker/Caddy config — see [docs/REALTIME_COLLABORATION.md](docs/REALTIME_COLLABORATION.md)
- **Themes & Windows Shell**
  - 16 built-in themes (8 dark, 8 light), custom accent theme, font family/size picker
  - Optional native Windows launcher (`WinForms` + `WebView2`) with single-instance lock, system tray minimize, **Local / Remote Team VPS switcher** (in-app button, tray menu, or `--server=<url>`), and embedded web split pane

## Quick Start (Web / Local Server)

Requirements: **Node.js 20+**

```bash
git clone <your-repo-url>
cd gdd-room
npm install
cp .env.example .env
npm run build
npm start
```

Open `http://127.0.0.1:3001`.

For development (auto-reloads server and Vite client):

```bash
npm run dev
```

## Windows Desktop App (Optional)

Requirements: **.NET 10 SDK** on Windows + **WebView2 Runtime**.

```bash
npm run build:desktop
```

Output executable: `GDDRoomDesktop/GDDRoom.exe`

## How to Use & Add Games

### 1. Create a New Game Project
1. On the dashboard (**Your Game Studio**), click **New Game Project**.
2. Enter a **Game Title** and a **Local Folder Path** (for example `F:\Games\HollowSewer`). GDD Room creates the folder if it does not exist.
3. Choose an icon, **Engine / Category** (`Godot`, `Unity`, `Unreal`, `Web / JS`, `Tabletop / Board Game`, or `Concept / GDD Only`), visibility (`Personal` or `Team`), and an optional short pitch.
4. Click **Create Workspace**. Starter files (`PROJECT_STATE.md`, `GDD.md`, `TASK_BOARD.md`, `IDEAS.md`) are generated automatically.

### 2. Add an Existing Game Folder
1. On the dashboard, click **Open Folder**.
2. Paste the full path to your game folder (e.g. a Godot, Unity, Unreal, Web/JS, or plain docs directory).
3. Optionally set a **Display Name**, then click **Open Folder** — GDD Room detects the engine (`project.godot`, `ProjectSettings/ProjectVersion.txt`, `*.uproject`, or `package.json`), adds `.studiolite/` to `.gitignore` if Git is present, and leaves your existing engine files untouched.

> **Note:** Removing a project card on the dashboard only unregisters it from GDD Room. It never deletes your game folder on disk.

### 3. Daily Workflow
1. **Write & Structure:** Open **Docs** to edit `GDD.md` using built-in templates (`Core GDD`, `Mechanic Spec`, `Level Design Doc`, `Enemy / Boss Sheet`) with automatic incomplete-section and `TBD`/`TODO` checks.
2. **Trace Mechanics Across Modules:** Tag any feature with `#mechanic-name` or `[[Concept Name]]` in `GDD.md`, `IDEAS.md`, `TASK_BOARD.md`, `BALANCE.json`, `BOARD.json`, `PLAYTEST.json`, or `DEVLOG.md`. The **Design-to-Production Traceability** card on **Overview** links every reference in one place.
3. **Track Production:** Capture ideas in **Ideas Vault** and promote them to **Kanban**; balance stats in **Balance Sheet** with **Snapshot Baseline** diffs and out-of-range warnings; build and validate branching flows in **Dialogue Graph** (`Graph Valid` / `UNREACHABLE` / `UNLINKED`); link mechanics, SFX, and art to rooms in **Level Board**.
4. **Use AI Safely:** Open **Settings → AI Providers** to add an API key (or point to local **Ollama**). Attach files in **AI Hub** (token budget shows live as `~tok`), review proposed diffs, and approve edits with automatic snapshots and conflict protection (`409 Conflict` prompt if the file changed on disk).
5. **Sync & Shortcuts:** Use the **Git** view to commit, pull, and push. Press `Ctrl+K` for the command palette and `Ctrl+Z` / `Ctrl+Y` for undo/redo.

## Data Safety & Project Files

Everything lives as plain files inside each game folder:

| File / Folder | Purpose |
| --- | --- |
| `GDD.md`, `PROJECT_STATE.md` | Game design and status docs |
| `TASK_BOARD.md` | Kanban board |
| `IDEAS.md` | Idea vault |
| `BALANCE.json` | Balance tables |
| `DIALOGUE.json` | Dialogue node graphs |
| `BOARD.json` | 2D level sketchpad and pinned art/SFX |
| `PLAYTEST.json` | Playtest timer, bugs, builds, checklist |
| `DEVLOG.md` | Development log |
| `studio.meta.json` | Categories, cover image, task assignees, sprint config |
| `.studiolite/trash/` | Soft-deleted concept art (recoverable) |
| `.studiolite/snapshots/` | Pre-edit AI file backups (auto-capped at 30) |

All JSON and Markdown writes go through `atomicWriteFile` (temp file + rename) to avoid half-written files on crash.

> **Tip:** Add `.studiolite/` to your game repo's `.gitignore` so local trash and snapshots stay on disk without being pushed to GitHub. GDD Room does this automatically when opening or creating a Git project.

## Verification & Tests

Run API contract checks, isolated core regression tests, and the TypeScript/Vite build in one command:

```bash
npm run verify
```

This runs:
1. `scripts/verify-api.mjs` — syntax-checks every `server/*.mjs` file, matches every `src/api.ts` call to a real Express route in `server/index.mjs`, and verifies desktop `apiVersion` alignment
2. `scripts/test-core.mjs` — tests atomic writes, `.gitignore` guard, `TaskBoard`, `Ideas`, `BALANCE.json`, `DIALOGUE.json`, snapshots, asset trash, and traceability indexing in a temporary folder
3. `scripts/test-security.mjs` — runs 11 HTTP integration tests covering RBAC roles, admin-only `/api/env`, registration policy, password length, `409 Conflict` detection, VPS-blocked host routes, and path traversal checks
4. `tsc --noEmit && vite build`

## Optional VPS / Team Mode

See [VPS_DEPLOY_GUIDE.md](VPS_DEPLOY_GUIDE.md) along with [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), and [Caddyfile](Caddyfile).

When `VPS_MODE=true`, authentication is enforced, shell/launcher/shutdown endpoints return `403`, and project paths are restricted to `WORKSPACES_ROOT`.

## Security Notes

- Never commit `.env`, `studio.projects.json`, or `studio.users.json` (all excluded in `.gitignore`).
- On multi-user deployments, set a strong `SESSION_SECRET` and run behind HTTPS.

## License

[MIT](LICENSE) — © 2026 Parsa Salehi
