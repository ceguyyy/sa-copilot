# SA Copilot

A presales Solution Architect workbench for Cekat AI. Upload the client's requirements, chat with Claude acting as your SA, and generate versioned deliverables:

**Requirement → Assessment → Knowledge → TOR → Timeline (your mandays) → SOW (Cekat / Meta CIF) → Onboarding Form → User Journey**, plus UML/flow diagrams, a pitch deck and a POC.

It runs on your own laptop: as a **desktop app** (Windows `.exe` / macOS `.dmg`, everything bundled), or from this repo in the browser.

## Install the desktop app

Download the installer for your OS (build it yourself with [docs/BUILD.md](docs/BUILD.md)):

| OS | File |
|---|---|
| Windows 10/11 x64 | `SA Copilot Setup <version>.exe` |
| macOS Apple Silicon | `SA Copilot-<version>-arm64.dmg` |
| macOS Intel | `SA Copilot-<version>-x64.dmg` |

The installers are unsigned for now:

- **Windows:** SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.
- **macOS:** macOS blocks it on first launch. See [Install on macOS, step by step](#install-on-macos-step-by-step).

Nothing else needs installing. The app bundles and starts on its own:

- PostgreSQL (embedded, on a free local port)
- 9router (the AI router; its dashboard opens from Settings → Connections)
- Python with markitdown and python-pptx (document conversion and the pitch deck)
- the Outline MCP server

**First start:** the Setup screen asks for a 9router API key. Click **Open 9router dashboard**, connect a provider, create a key, and paste it. Every other setting that used to live in `.env` is under **Settings → Connections** and can be changed at any time: AI endpoint and model, Outline, demo app, Notion, and folders. Keys are encrypted with the OS keychain (Windows DPAPI / macOS Keychain) and are never shown again after saving.

**Where data lives:** `%APPDATA%\SA Copilot` on Windows, `~/Library/Application Support/SA Copilot` on macOS. It holds the database, uploads, automatic backups and logs, and is kept across updates and uninstalls. Settings → Connections lists every folder with an **Open** button. Exported deliverables go to `Documents/SA Copilot` by default.

**Moving to another laptop:** Settings → Backup → **Download backup** creates one `.sacopilot` file with every project, document, POC, skill, format and uploaded file (keys are not included). On the new laptop, open Settings → Backup → **Restore**. The current data is backed up automatically before a restore.

### Install on macOS, step by step

1. **Find out which Mac you have.** Click  → **About This Mac**.
   - It shows **Chip: Apple M1/M2/M3/M4…** → you need `SA Copilot-<version>-arm64.dmg`.
   - It shows **Processor: … Intel …** → you need `SA Copilot-<version>-x64.dmg`.

   The wrong one either does not open or runs slowly.
2. **Get the `.dmg`.** Use the one you were given, or build it on a Mac with [docs/BUILD.md](docs/BUILD.md) (`npm run dist:mac` writes both into `release/`).
3. **Install.** Double-click the `.dmg`, drag **SA Copilot** onto the **Applications** folder in the window that opens, then eject the disk image (the ⏏ next to it in Finder's sidebar).
4. **Open it the first time.** The app is not signed by Apple yet, so macOS blocks the first launch:
   - Open **Applications** and double-click **SA Copilot**. macOS says it *"cannot be opened because Apple cannot check it for malicious software"* (or *"…could not verify…"*). Click **Done** / **OK**.
   - Open **System Settings → Privacy & Security**, scroll down to *"SA Copilot was blocked…"* and click **Open Anyway**. Enter your Mac password, then click **Open** once more.
   - On macOS 14 (Sonoma) or older you can instead right-click the app → **Open** → **Open**.

   This is only needed once; afterwards it opens normally from Launchpad, Spotlight or the Dock.
5. **If macOS says the app "is damaged and can't be opened"**, the download was quarantined. Open **Terminal** and run:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/SA Copilot.app"
   ```
   Then open the app again.
6. **First start.** A splash screen shows while the bundled PostgreSQL, 9router and Python start (the very first start takes up to a minute). Then the **Setup** screen asks for a 9router API key: click **Open 9router dashboard**, connect a provider (an API key from the provider is recommended; see *AI provider terms* under Notes & limits), create an API key, paste it and save. If macOS asks to allow incoming network connections, click **Allow**. Everything stays on `127.0.0.1`.

**Updating:** quit SA Copilot (⌘Q), install the new `.dmg` the same way and choose **Replace**. Your projects are kept.

**Uninstalling:** quit the app and drag **SA Copilot** from Applications to the Trash. Your data stays in `~/Library/Application Support/SA Copilot`. Delete that folder too (Finder → **Go → Go to Folder…**, paste the path) only if you want to remove every project. Download a backup first if you might need it.

Prefer to run it from source instead (e.g. to develop)? See [Run from the repo](#run-from-the-repo-windows-and-macos) below. It has its own macOS setup with Homebrew.

## Features

### Git updates

Installed Windows apps from **2.1.1** support updates from **Settings → Updates**: check the public GitHub release, download in the background, then restart to install. A local safety backup is required before services shut down. Install 2.1.1 once to enable this on older copies. See [Windows auto-update](docs/windows-auto-update.md).

For a source installation, open **Settings → Updates → Check Git updates**. It checks the upstream of the currently checked-out branch (for example `feat/local-windows-app`), shows the commit IDs and offers **Upgrade to latest commit**.

Upgrade saves a `.sacopilot` backup, performs a fast-forward Git update, runs `npm ci`, and builds the UI. Save your work and let active jobs finish first. Data changes are temporarily blocked during maintenance. When complete, stop the server and run `npm start` again so the new backend and database schema are loaded. Git credentials must already work on that computer. Local changes, untracked files, and local commits block upgrades; the app never discards them. If installation/build fails, fix the checkout and run `npm ci` and `npm start`; the Settings screen reports the failed stage and any saved backup.

Installed macOS apps and Windows copies predating the updater use the GitHub Releases link to install a new release; their data is preserved. Source upgrades do not update installed desktop binaries.

### Supabase cloud backup and sync between computers

Use your **existing Supabase project**, with a dedicated private `sa_copilot_sync` schema. This feature does not alter the healthcare demo tables. It retains the latest ten revisions. Each revision stores the database tables plus a SHA-256 list of the referenced upload files; the files themselves are stored once in `sa_copilot_sync.blobs`, so an upload only sends new or changed files and a download reuses matching local files. Every file is verified before a restore, older full snapshots still restore, and a compressed snapshot is limited to 100 MB. The app creates the blob table on the first upload when it is missing.

1. Run [db/supabase-sync.sql](db/supabase-sync.sql) in the Supabase SQL editor as the database owner.
2. In Supabase **Connect**, copy the **Session pooler** PostgreSQL URL, with the database password. This is separate from `DEMO_SUPABASE_URL` and its REST key. The connection uses TLS with certificate verification and the official Supabase root CA bundled with the app.
3. Source installs: add the following to `.env` on every computer, then restart the server:
   ```dotenv
   CLOUD_DATABASE_URL=postgresql://postgres.PROJECT_REF:PASSWORD@SESSION_POOLER_HOST:5432/postgres
   ```
   Desktop installs: use **Settings → Connections → Supabase cloud backup and sync**. The connection string is encrypted with the OS keychain. Use the same cloud database and login account on all computers. Workspace IDs are assigned from the account ID. Keep each computer's normal `DATABASE_URL` pointed at its local database.
4. Login or register first. On the first computer, open **Settings → Backup → Upload this computer to cloud**.
5. On the next computer, login with the same account and refresh cloud status, type `RESTORE`, and **Download cloud and replace local data**. A local safety backup is saved first.
6. Before switching computers, upload. On the next computer, download before editing, then upload your changes when done.

Sync is **manual snapshot transfer**, not live collaboration or automatic merging. If another computer has uploaded a newer revision, your upload is rejected. Download a local backup to preserve unsynced work before replacing local data. Application `.env`/desktop credentials remain on each device; exported deliverable folders and custom deck template files are not included. Changing the cloud connection starts a new device sync state. The cloud database must be provisioned and reachable before cloud operations can be used.

- **Projects:** one workspace per client deal, with a deliverables progress timeline.
- **Sources:** PDF, DOCX, PPTX, XLSX, CSV/TXT/MD, images, or pasted notes. markitdown converts files to compact Markdown, which saves AI tokens.
- **Knowledge:** project-level, plus a global knowledge base shared by every project. It includes the **Cekat n8n nodes** catalog (Cekat, Cekat Trigger, Cekat CRM), used when designing integrations.
- **Chat:** "Ask your SA" streams from Claude, grounded in the project's sources and documents. It can also consult Cekat Docs and the Outline wiki.
- **Cekat MCP:** Settings → AI tools (MCP) → **Add Cekat MCP** (`https://mcp.cekat.ai/mcp`) and log in with a Cekat account in the browser. The AI can then read that account's CRM, marketing, broadcast and automation data. The AI only gets read-only tools: a tool whose name says it writes (create, update, delete, send, …) is always left out, even if the server marks it read-only, and an unannotated tool must have a name that only reads. Writes to Cekat happen only when you confirm them (Create in Cekat, Build in Cekat). The login is stored in a private file on this computer (`data/mcp-oauth`), never in a backup or the cloud sync.
- **Deliverables:** structured documents with dedicated editors (tables, sections, Gantt, User Journey). **Draft with AI** accepts an additional prompt every time. Built-in and custom formats can be edited in Settings, with AI help.
- **POC:**
  - **POC Agent:** the AI agent setup and tools. API integrations go through Cekat n8n webhooks (`https://workflows.cekat.ai/webhook/…`); n8n then authenticates and calls the client's system. Each tool has an AI Input Schema.
  - **POC CRM:** CRM boards as an Excel-like table plus a kanban, generated with AI. Boards can be viewed as SVG, full screen, or opened in draw.io. Select/Dropdown values are sent to n8n as **zero-based** option numbers (first option = 0).
  - **n8n Workflow:** ONE gateway workflow per POC: one webhook, input validation, then **Switch Action** routes each API integration by its `"action"`. **1 use case = 1 cURL**, each with its own Copy button. Create it with **Generate with AI**, **Build from POC** (no AI, built from the API integrations), or **Import workflow** (an n8n export; its use cases are read from the Switch). **Export n8n** downloads the workflows exactly as they are in the tab.
  - Label names and label descriptions are limited to 3000 characters.
  - **POC Marketing:** coming soon.
- **Version history:** versions are immutable. Every save, AI revision or restore creates a new version, and any version can be diffed against the current one.
- **Skills library:** the instructions Claude follows per output type. They import and export as `SKILL.md`.
- **Export:**
  - per document: `.md`, `.docx`, `.xlsx` (timeline with Gantt bars), `.svg` for diagrams, and `.pptx` for the pitch deck;
  - per project: the whole project as one Markdown file, or **Send to Notion** (one page per project).

## Run from the repo (Windows and macOS)

Full developer guide (tech stack, what to install, tests): [docs/SETUP.md](docs/SETUP.md).

Running from the repo needs **three things running at the same time**:

| What | Where | Check it with |
|---|---|---|
| **PostgreSQL** | port 5432 | pgAdmin (Windows) / `brew services list` (macOS) |
| **9router** (the AI router: every AI call goes through it) | http://localhost:20128 | open http://localhost:20128 in the browser; it shows the dashboard |
| **SA Copilot server** | http://localhost:3000 | the terminal says `SA Copilot running at http://localhost:3000` |

If 9router is not running, every **Generate / Draft with AI / Chat** fails with *Cannot reach the AI endpoint … is 9router running?*. If the SA Copilot server is not running, the page shows **Failed to fetch**.

### One-time setup

**Windows**

1. Install [Node.js 24](https://nodejs.org), [PostgreSQL](https://www.postgresql.org/download/windows/) (with pgAdmin; remember the `postgres` password) and, optionally, [Python 3](https://www.python.org/downloads/) (tick *Add python.exe to PATH*).
2. In this folder:
   ```powershell
   npm install
   pip install "markitdown[all]" python-pptx   # optional: file conversion + pitch deck
   copy .env.example .env
   ```
3. Start 9router and create a key (next section), then fill in `.env`:
   ```
   DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/sa_copilot
   9ROUTER_API_KEY=<key from the 9router dashboard>
   ANTHROPIC_BASE_URL=http://localhost:20128
   ```

**macOS** (Apple Silicon or Intel, with [Homebrew](https://brew.sh))

1. Install the tools and start PostgreSQL in the background (it then also starts on every login):
   ```bash
   brew install node@24 postgresql@16 python
   brew link --overwrite node@24
   brew services start postgresql@16
   ```
2. In this folder:
   ```bash
   npm install
   pip3 install "markitdown[all]" python-pptx   # optional: file conversion + pitch deck
   cp .env.example .env
   ```
3. Start 9router and create a key (next section), then fill in `.env`. Homebrew's PostgreSQL uses your Mac username and no password (`whoami` prints it):
   ```
   DATABASE_URL=postgres://YOUR_MAC_USERNAME@localhost:5432/sa_copilot
   9ROUTER_API_KEY=<key from the 9router dashboard>
   ANTHROPIC_BASE_URL=http://localhost:20128
   ```
   On macOS the app calls `python3` by default; set `MARKITDOWN_PYTHON` only if markitdown is installed in another Python (e.g. a venv).

The `sa_copilot` database and its tables are created automatically on the first start.

### 9router (the AI router)

1. In a separate terminal: `npx 9router`. Keep this terminal open: closing it stops the AI.
2. Open http://localhost:20128 → connect a provider (an API key from the provider is recommended; see *AI provider terms* under Notes & limits) → create an **API key**.
3. Paste the key into `.env` as `9ROUTER_API_KEY=…` and restart the SA Copilot server. `.env` is read only when the server starts.

### Every day

Open **two terminals** in this folder (Windows: PowerShell; macOS: Terminal):

```bash
# terminal 1 — the AI router (leave it open)
npx 9router

# terminal 2 — SA Copilot
npm start          # builds the UI, then runs the server
```

Then open **http://localhost:3000**. PostgreSQL already runs as a service on both Windows and macOS. On Windows you can also double-click `SACopilot.bat` instead of `npm start`.

After `git pull`, run `npm install` once, then `npm start` (it rebuilds the UI). `npm run serve` skips the build and is faster when nothing changed.

### Troubleshooting

| You see | Means | Fix |
|---|---|---|
| **Failed to fetch** in the page | The SA Copilot server is not running | `npm start` in a terminal and keep it open |
| *Cannot reach … is 9router running?* | 9router is not running | `npx 9router` in another terminal |
| *9ROUTER_API_KEY is not set in .env* / *API key is invalid* | Key missing or wrong | Create a key in the 9router dashboard, put it in `.env`, restart the server |
| *Missing DATABASE_URL* / connection refused on 5432 | PostgreSQL is not running or the URL is wrong | Windows: start the *postgresql* service; macOS: `brew services start postgresql@16`. Check user/password in `DATABASE_URL` |
| Uploads are not converted / the pitch deck fails | Python packages missing | `pip install "markitdown[all]" python-pptx` (macOS: `pip3`), or set `MARKITDOWN_PYTHON` |
| Port 3000 already in use | Another app uses it | Set `PORT=3001` in `.env` and open http://localhost:3001 |

### Commands

| Command | What it does |
|---|---|
| `npm start` | Build the UI and run the server on http://localhost:3000 |
| `npm run serve` | Run the server with the last build |
| `npm run dev` + `npm run dev:server` | Vite on :5173 (proxies `/api`) + server with `--watch`, for development |
| `npm run desktop` | Build and run the Electron desktop app from the repo (`SA_COPILOT_DATA_DIR` = throwaway data folder) |
| `npm run dist:win` / `npm run dist:mac` | Build the installers into `release/`; see [docs/BUILD.md](docs/BUILD.md) |
| `npm test` | Vitest unit and integration tests (integration tests need `TEST_DATABASE_URL`; see [docs/SETUP.md](docs/SETUP.md#checks-and-tests)) |
| `npm run build` | Type-check everything + production UI build |

## Stack

React 19 + Vite + TypeScript + Tailwind v4 · TanStack Query · Hono server (runs `.ts` directly on Node 24) · PostgreSQL · Claude via `@anthropic-ai/sdk` (directly or through 9router) · MCP (Cekat Docs, Outline) · Electron + electron-builder + embedded-postgres for the desktop app.

```
src/          React UI: pages, editors, POC (agent + CRM), settings
server/       Hono API: routes, ai/ (chat, drafting, MCP), backup/, notion/, deck/
shared/       doc types, JSON schemas and exporters shared by server and UI
electron/     desktop shell: service startup (Postgres → 9router → server), config, IPC
scripts/      bundling, portable Python download, installer helpers
db/schema.sql schema, applied automatically on every start (idempotent)
```

## Notes & limits

- **One account per installation, local only:** every data API needs a signed-in session (since v2.0), and the local data belongs to the first account that signs in. The server only listens on `127.0.0.1`.
- **AI provider terms:** every AI call goes through the endpoint you configure (9router by default). Use an API key from the provider (e.g. an Anthropic API key) for work and team use. Routing a consumer chat subscription through 9router may break that provider's terms of service; check them before connecting one.
- **Long generations:** a SOW can take a couple of minutes. Lower the drafting effort if that is too slow.
- **Proxies and models:** drafting uses structured outputs and adaptive thinking. Models marked *(chat only)* can chat but cannot write documents.
- **Mandays:** these come from the Timeline's `SLA/Days` column. A SOW shows a "timeline outdated" banner when the timeline changes after its last version.
- **DOCX export:** the file follows each template's section structure, but not its exact Word styling or logo.

## Home / Pixel workspace

The Home sidebar entry (`/home`) displays a built-in pixel art workspace for SA Copilot AI jobs. Projects remains at `/`. No external office service is required.

Each character shows its task, project, model, and current stage. Hover or focus a character for live metadata; click to pin full details, including output characters, model calls, tools, effort, output limit, and attachments. Escape dismisses the tooltip. Activity refreshes every two seconds and can be filtered by status.

The server tracks SA Copilot jobs, including concurrent work, and keeps the latest 60 completed jobs in memory. History resets when the server restarts. Requests made directly to 9router by other applications are not included. Restart the backend after updating to enable the activity endpoint and metadata.

The optional legacy Claude Office launcher remains available through `npm run office:start`, but Home uses the built-in workspace.


### v2.0: accounts, backup and restore

The first time the app opens after installation, set up the cloud connection, then sign in or register (email and a password of at least 12 characters). Accounts live in the private `sa_copilot_sync` schema, with passwords hashed using scrypt. Run `db/supabase-sync.sql` in Supabase before using cloud backup. The connection still uses the PostgreSQL Session pooler with verified TLS.

The backup workspace is `account:<account UUID>`, set by the server from the signed-in session; `CLOUD_WORKSPACE` no longer decides v2 backups. A second computer must sign in with the same account. The start screen shows the backup status and offers a restore that needs the confirmation word RESTORE. A restore saves a local safety backup before replacing data; Continue keeps the local data without restoring.

Existing local data belongs to the first account that signs in, and that profile refuses other accounts so local data is never uploaded to a different account. Sign out is in Settings › Cloud; after the app or server restarts you sign in again. Every data API, local backup included, needs a signed-in session.

v1 backups in the shared workspace are kept and never claimed automatically. To move one, use the v1 `.sacopilot` file: sign in to the right account, restore it in Settings › Backup, then upload it in Settings › Cloud. Old data in Supabase is never changed automatically.

Sign-in happens when the app opens after installation. Sign-in, registration and cloud backup need an internet connection. Password reset uses a one-time recovery code; email verification is not available yet. Use a separate data profile when different accounts share a device.

### v2.0.1: password reset with a recovery code

When you register, save the recovery code that is shown once. An existing account that can still sign in can create a code in Settings › Cloud › Account recovery after entering its current password; a new code cancels the old one. On the sign-in screen choose **Forgot password?** and enter the email, the code and a new password (at least 12 characters). The code is deleted in the same transaction that changes the password. Only the SHA-256 digest of the random 256-bit code is stored; passwords keep using scrypt. The account ID and every backup stay the same. Existing sessions are checked against the cloud password hash and refused after a reset, on other computers too, so data access with a session needs the cloud connection for that check.

The `account_recovery` table is created automatically the first time a code is created or used. `db/supabase-sync.sql` is updated for manual provisioning as well.

If an older account has forgotten its password and has no code, an administrator who holds the owner's local data profile can run:

```powershell
npm run account:recovery -- owner-email@example.com
```

Run it from the repo with `.env` and `BACKUP_DIR` pointing at the owner's profile (`account-owner.json`). It only accepts the email and account ID that match the local profile. It is a local administrator tool, not a public endpoint, and cannot recover an account from a new device that has no owner profile. The code is printed to the terminal once; keep it private, then use **Forgot password?**. After the reset, sign in and create a new recovery code. Never commit or share recovery codes.

### Workspace review and continuity

- Home uses native React cards for the three projects with the latest audit activity. Continue working and Needs attention appear alongside each other below the compact cards.
- Search workspace with Ctrl/Cmd+K for projects, requirements/knowledge, questions and document contents. Source and question results open the matching item.
- Settings → Skills → Built-in skill updates shows each release and a preview. Save as a new non-default skill to preserve customizations, or explicitly replace a selected skill. Previous instructions are retained in Version history and can be loaded into the editor before saving.
- AI activity is persisted in PostgreSQL, including status, errors and document/version or enhancement batch references. Interrupted jobs are marked after restart. The activity list shows the latest 200 recorded tasks.
- Changes to sources and upstream assessment/TOR/timeline/user-journey versions mark dependent documents and demo scenarios for review. Review alerts are dependency warnings; Mark reviewed acknowledges the current change without claiming a consistency check passed.
- Newly generated document versions record their source/document context. Text sources have immutable snapshots; document references include version numbers. Sources & assumptions distinguishes inline citations from available context and warns about unmatched citation identifiers. Earlier/manual versions may not have evidence snapshots.
- Cloud backup uses a separate local change counter. Local changes since last backup remains visible even when cloud revisions match. Older device states report an unknown baseline until the next successful upload/download. Local restores mark the workspace as changed.

These additions are applied by the normal idempotent local database migration on server startup; `db/supabase-sync.sql` remains the private cloud snapshot schema.

### Archive and Trash

Use **Archive** on a project to hide it from the active pipeline indefinitely. Find it under **Projects › Archived projects**, where **Unarchive** returns it to the active list.

Deleting a project or source now moves it to **Trash** in the sidebar. Restore is available for 30 days. Project deletion retains its documents, POCs, version history, sources and uploaded files. Sources deleted individually remain in Trash when their project is restored; restore the project first to recover those sources. Previously archived projects remain archived after recovery.

Expired items are purged at startup and hourly while the server runs, or use **Delete permanently** after confirmation. Purging a project cascades its database records, then removes referenced source uploads and tracked app-generated export files. Only unreferenced files are removed; cleanup failures are queued for retry. Custom files in export folders, Notion pages, evidence snapshots, and existing local/cloud backups are retained. Backups include archived/trashed rows and their uploads; original recovery deadlines remain in effect after restore. The cleanup queue is device-local and cleared during backup restore.

### Import connections from ENV

In **Settings → Connections → Import from ENV**, choose a `.env` file or paste its contents, preview the recognized setting names, then **Apply to form** and **Save**. Imported credentials remain masked and are encrypted with the OS keychain on save. The import never edits the original file.

Supports AI endpoint/model/effort and API key, Outline, demo app/Supabase, Notion, cloud database URL, export folder, and deck template. `9ROUTER_API_KEY` takes priority over `ANTHROPIC_API_KEY` when non-empty. Missing settings and blank secrets preserve current values; blank non-secret settings reset to defaults. Other variables, including `DATABASE_URL`, `PORT`, internal data folders, and legacy `CLOUD_WORKSPACE`, are skipped. Comments, quoted values, `export` assignments, CRLF, and literal Windows paths are supported; shell commands and variable references are never evaluated.

Connections is available in both the desktop app and source/browser installs. Desktop saves use the OS keychain and restart the bundled server. In source/browser installs, Save writes a managed block to the server's `.env` file, preserving unrelated settings; credentials use the existing plaintext ENV format and are never returned to the browser. Restart the source server to apply changes. Variables supplied externally when launching Node can override values in `.env`.

### Inbox

Open **Home → Inbox** for AI working/completed/error notifications, latest consistency matches and mismatches, dependency reviews, open questions, revision drafts, QA reports, and project activity. Cloud backup and app update status are checked in the background every 30 seconds. Inbox refreshes every two seconds, with filters, unread counts, details, and links to related work. Home's Inbox button replaces its former Projects shortcut; Projects remains in the sidebar.

Read/unread state is saved in the database and included in backups. A working AI task becomes unread again when it completes or fails. Marking a notification read does not resolve its underlying question or review. Current attention findings are shown alongside the latest 200 AI jobs and 200 project updates; active jobs remain visible. Trashed projects are omitted and archived projects do not contribute attention findings. System notifications reflect current cloud/update status.
