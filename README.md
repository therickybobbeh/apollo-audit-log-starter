# apollo-audit-logs

Automated export of the **Apollo audit log** into **Splunk**.

Apollo's enterprise plan exposes **no API** for audit logs — the only export path
is the admin UI: log in, open the audit-log tab, click **"generate CSV for all
users,"** and download the file. This project automates that with Playwright,
archives the raw CSV to **Azure Blob**, and ships each row to **Splunk** over the
HTTP Event Collector (HEC).

It's a standalone Node/TypeScript job. It runs on a schedule as an **Argo
Workflows `CronWorkflow`** (manifests in [`deploy/argo/`](./deploy/argo)), but the
core logic is orchestrator-agnostic — you can run it locally or from any scheduler.

## Pipeline

```mermaid
flowchart LR
  A[Argo CronWorkflow runs daily] --> B[Scrape step starts]
  B --> C[Playwright logs into Apollo]
  C --> D[Open audit log page]
  D --> E[Generate CSV]
  E --> F[Download CSV locally]
  F --> G[Upload CSV to Azure Blob Storage]
  G --> H[Emit blob key for the ship step]
  H --> I[Ship step downloads archived CSV]
  I --> J[Parse rows and POST to Splunk HEC]
```

Azure Blob is both a durable archive of every raw export and the hand-off medium
between the two steps, so shipping can be retried without re-scraping.

| Path | What |
| --- | --- |
| `src/config.ts` | env → typed config (zod), validated per command |
| `src/scrape/` | Playwright: `browser`, `login-page`, `audit-page` (Page Objects) |
| `src/storage/azure-blob.ts` | upload/download the CSV to Azure Blob |
| `src/ship/splunk-hec.ts` | batch POST events to Splunk HEC |
| `src/models.ts` | pure helpers: blob key, CSV parse, HEC event shaping |
| `src/cli.ts` | `apollo-audit` CLI: `scrape` / `ship` / `run` |
| `deploy/argo/` | `WorkflowTemplate`, `CronWorkflow`, Entra-federated `ServiceAccount`, example `Secret` |
| `test/` | Vitest unit + a guarded browser download test |

## Local development

```bash
npm install
npm run browsers:install                # browser binary for scrape + browser test
cp .env.example .env                     # fill in creds (see below)

# If your network uses an intercepting proxy or custom CA, set NODE_EXTRA_CA_CERTS
# (or npm cafile) before running the browser install.

npm test                                 # unit tests (browser test auto-skips if no chromium)
npm run typecheck && npm run lint

# End-to-end against real Apollo + a throwaway blob container + test HEC:
npm run dev -- scrape --headed           # watch it log in and download
npm run dev -- scrape --headed --slow-mo 300   # same, but slower so you can follow it
npm run dev -- ship --blob-path <key> --dry-run
npm run dev -- run --headed --dry-run    # both steps in one process
```

### ⚠️ Selectors are placeholders

The Apollo login and audit-log selectors in `src/scrape/login-page.ts` and
`src/scrape/audit-page.ts` are **best-guess `TODO(selector)` placeholders**. Before
this works against production, confirm them interactively:

```bash
npm exec playwright codegen https://studio.apollographql.com
```

Update the locators and `APOLLO_AUDIT_PATH` to match the real DOM.

### Visual debugging

The browser flow already supports Playwright traces on failure, and the CLI can
run in a visible window. Use this to watch the login, page navigation, and CSV
download happen live:

```bash
npm run scrape:debug
```

If you want to stop on a specific step, set a breakpoint in VS Code in
[`src/scrape/login-page.ts`](src/scrape/login-page.ts) or
[`src/scrape/audit-page.ts`](src/scrape/audit-page.ts), then start the same
command from the terminal. The debugger will pause on your breakpoint while the
browser window stays open.

You can also run the plain headed version without the inspector when you just
want to watch it move:

```bash
npm run dev -- scrape --headed --slow-mo 300
```

### Visual Test Runs

`npm test` runs Vitest normally, so editor breakpoints will not pause unless the
test runner itself is started under a debugger. Use these commands instead:

```bash
npm run test:debug        # start Vitest paused so VS Code can attach
npm run test:watch        # rerun tests on file changes
npm run test:watch:headed # watch the browser-based tests in a visible window
```

The headed watch mode reads `PLAYWRIGHT_HEADLESS=false` and
`PLAYWRIGHT_SLOW_MO_MS=300`, so the browser-based tests visibly click through
their pages.

These scripts are Windows-safe because they do not rely on shell env prefixes.

In VS Code, open Run and Debug and pick one of the launch configs in
[`.vscode/launch.json`](.vscode/launch.json):

- `Debug tests` to stop on breakpoints inside Vitest tests
- `Debug scrape flow` to step through the Apollo login/download flow
- `Attach to Vitest` if you started `npm run test:debug` yourself and want to
  attach after the process is waiting

## Configuration

All config comes from environment variables (`.env` locally, a K8s `Secret` in the
cluster). See [`.env.example`](./.env.example) for the full list — Apollo login,
Splunk HEC (`SPLUNK_HEC_URL` / `SPLUNK_HEC_TOKEN` / index / sourcetype), and Azure
Blob (`AZURE_STORAGE_ACCOUNT` / container / prefix).

### Azure Blob auth (Entra — compliant)

Blob access authenticates with **Entra ID** via `DefaultAzureCredential`, so no
storage-account key is stored:

- **In-cluster:** AKS **Workload Identity** (federated ServiceAccount — see
  `deploy/argo/serviceaccount.yaml`).
- **Local / CI:** an Entra **Service Principal** (`AZURE_CLIENT_ID` /
  `AZURE_TENANT_ID` / `AZURE_CLIENT_SECRET`) or `az login`.

Set `AZURE_STORAGE_ACCOUNT` (the account name) to use identity auth. The identity
needs the **Storage Blob Data Contributor** role on the account/container. A
connection string (`AZURE_STORAGE_CONNECTION_STRING`) is still accepted as a
local-dev-only fallback but is not compliant for production.

## Deploy

See [`deploy/README.md`](./deploy/README.md) for building the image and applying
the Argo manifests. Note: this repo does **not** install the Argo Workflows
controller — it assumes one is already running on your cluster.

## Open items

- Real Apollo audit-log URL + selectors (via `playwright codegen`).
- Whether Apollo enforces MFA/bot-detection on the automation account — if so, use
  the `storageState` reuse hook in `src/scrape/browser.ts`.
- Splunk target index name.
- Fill in the Entra client-id + federated credential for the Workload Identity SA
  (`deploy/argo/serviceaccount.yaml`), and grant it Storage Blob Data Contributor.
