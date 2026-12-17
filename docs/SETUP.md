# Developer setup

How to clone SA Copilot, run it on your machine and run its tests. For the desktop installer, see the [README](../README.md#install-the-desktop-app). For building installers, see [BUILD.md](BUILD.md).

## Tech stack

| Layer       | What we use                                                                                                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI          | React 19, TypeScript, Vite 8, Tailwind CSS v4, shadcn/ui, TanStack Query, React Router 7, Mermaid (diagrams)                                                                                                                       |
| API server  | Hono on Node.js 24. Node runs the `.ts` files directly, with no compile step.                                                                                                                                                      |
| Database    | PostgreSQL 16 (`pg` driver). `db/schema.sql` runs automatically on every start and is safe to run again.                                                                                                                           |
| AI          | Claude through `@anthropic-ai/sdk`. Calls go through [9router](https://www.npmjs.com/package/9router), a local AI router, by default. MCP (`@modelcontextprotocol/sdk`) connects knowledge sources such as Cekat Docs and Outline. |
| Validation  | Zod, with shared schemas in `shared/` that both the server and the UI use                                                                                                                                                          |
| Documents   | `docx` and `exceljs` for export. Python `markitdown` converts uploads to Markdown, and `python-pptx` builds the pitch deck.                                                                                                        |
| Desktop app | Electron, electron-builder and embedded-postgres                                                                                                                                                                                   |
| Tooling     | Vitest (tests), oxlint (lint), Prettier (format), GitHub Actions (CI)                                                                                                                                                              |

### Folder layout

```
src/          React UI: pages, editors, POC (agent + CRM), settings
server/       Hono API: routes, ai/ (chat, drafting, MCP), backup/, notion/, deck/
shared/       document types, JSON schemas and exporters used by both server and UI
electron/     desktop shell: starts the services (Postgres → 9router → server), config, IPC
scripts/      bundling, portable Python download, installer helpers
db/           schema.sql and the Supabase sync SQL
docs/         architecture, build, feature notes
```

## What to install

| Tool                                                                                | Version    | Required?                | Used for                                         |
| ----------------------------------------------------------------------------------- | ---------- | ------------------------ | ------------------------------------------------ |
| [Git](https://git-scm.com)                                                          | any recent | Yes                      | Cloning the repo                                 |
| [Node.js](https://nodejs.org)                                                       | **24**     | Yes                      | Server, UI build, 9router (`npx`)                |
| [PostgreSQL](https://www.postgresql.org/download/)                                  | 16         | Yes                      | App data                                         |
| [Python 3](https://www.python.org/downloads/) + `markitdown[all]` and `python-pptx` | 3.10+      | Optional                 | Converting uploads to Markdown; the pitch deck   |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/)                   | any recent | Optional                 | A throwaway PostgreSQL for the integration tests |
| An AI provider API key (for example Anthropic)                                      |            | Yes, for the AI features | You connect it inside 9router                    |

**Windows:** when installing PostgreSQL, keep pgAdmin and write down the `postgres` password. When installing Python, tick _Add python.exe to PATH_.

**macOS** (with [Homebrew](https://brew.sh)):

```bash
brew install git node@24 postgresql@16 python
brew link --overwrite node@24
brew services start postgresql@16   # starts now and on every login
```

## Steps: clone and run

### 1. Clone and install the packages

```bash
git clone https://github.com/ceguyyy/sa-copilot.git
cd sa-copilot
npm install
pip install "markitdown[all]" python-pptx   # optional; on macOS use pip3
```

### 2. Create `.env`

```bash
cp .env.example .env      # Windows PowerShell: copy .env.example .env
```

Fill in at least these values:

```
# Windows
DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/sa_copilot
# macOS (Homebrew): your Mac username, no password (run `whoami` to see it)
# DATABASE_URL=postgres://YOUR_MAC_USERNAME@localhost:5432/sa_copilot

9ROUTER_API_KEY=<key from the 9router dashboard, see step 3>
ANTHROPIC_BASE_URL=http://localhost:20128
```

You don't create the `sa_copilot` database yourself: the app creates it and its tables on the first start. Every other variable in `.env.example` is optional and has a comment explaining what it does. Never commit `.env`.

### 3. Start 9router and create an API key

```bash
npx 9router      # keep this terminal open: closing it stops the AI
```

1. Open http://localhost:20128.
2. Connect an AI provider. Use an API key from the provider, not a consumer chat subscription. Routing a subscription through 9router may break the provider's terms.
3. Create an **API key** and paste it into `.env` as `9ROUTER_API_KEY`.

### 4. Start SA Copilot

In a second terminal:

```bash
npm start        # type-checks, builds the UI, then runs the server
```

Open **http://localhost:3000** and create your account. The first account to sign in owns the local data.

### Every day after that

```bash
# terminal 1
npx 9router
# terminal 2
npm run serve    # reuses the last build; run `npm start` after a git pull
```

After `git pull`, run `npm install` once, then `npm start`.

## Development mode

Run these in two terminals, with 9router running too:

```bash
npm run dev:server   # API on :3000, restarts when server files change
npm run dev          # Vite on http://localhost:5173 with hot reload; it forwards /api to :3000
```

## Checks and tests

```bash
npm run lint         # oxlint
npm run typecheck    # tsc -b
npm test             # all Vitest tests
npm run format -- <files>   # Prettier
```

The tests are split into two Vitest projects:

- **unit:** every `*.test.ts` file. These run in parallel and need nothing installed.
- **integration:** the `server/**/*.integration.test.ts` files. These run against a real PostgreSQL, one file at a time, because they share a database and empty its tables. When `TEST_DATABASE_URL` is not set, they are skipped.

To run the integration tests locally, give them a throwaway database. Its name must end in `_test`:

```bash
docker run -d --rm --name sa-pg-test -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=sa_copilot_test -p 55432:5432 postgres:16

# bash / macOS
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/sa_copilot_test npm test
# Windows PowerShell
$env:TEST_DATABASE_URL='postgres://postgres:postgres@localhost:55432/sa_copilot_test'; npm test

docker stop sa-pg-test   # removes the container and its data
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck and all tests, integration tests included, on every push and pull request.

> **Windows:** run the tests from a folder path that starts with an uppercase drive letter (`C:\...`). When the terminal sits in `c:\...` (the VS Code terminal sometimes opens there), Vitest loads twice, and every test file fails with `Cannot read properties of undefined (reading 'config')`.

## Troubleshooting

| You see                                                  | Means                                          | Fix                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Failed to fetch** on the page                          | The SA Copilot server is not running           | Run `npm start` and keep the terminal open                                                                                               |
| _Cannot reach … is 9router running?_                     | 9router is not running                         | Run `npx 9router` in another terminal                                                                                                    |
| _9ROUTER_API_KEY is not set_ / _API key is invalid_      | The key is missing or wrong                    | Create a key in the 9router dashboard, put it in `.env` and restart the server. `.env` is only read when the server starts.              |
| _Missing DATABASE_URL_ / connection refused on port 5432 | PostgreSQL is not running, or the URL is wrong | Windows: start the _postgresql_ service. macOS: `brew services start postgresql@16`. Then check the user and password in `DATABASE_URL`. |
| Uploads are not converted / the pitch deck fails         | Python packages are missing                    | Run `pip install "markitdown[all]" python-pptx`, or set `MARKITDOWN_PYTHON`                                                              |
| Port 3000 is already in use                              | Another app is using it                        | Set `PORT=3001` in `.env`                                                                                                                |
