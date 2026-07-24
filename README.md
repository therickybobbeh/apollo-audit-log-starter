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

```
CronWorkflow (daily)
 ├─ scrape : Playwright → login → audit tab → generate CSV → download
 │           → upload to Azure Blob  apollo-audit/YYYY/MM/DD/audit-all-users-<ts>.csv
 │           → emit the blob key as the step output
 └─ ship   : download that CSV from Blob → parse rows → batch POST to Splunk HEC
```

Azure Blob is both a durable archive of every raw export and the hand-off medium
between the two steps, so shipping can be retried without re-scraping.

## Layout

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
pnpm install
pnpm exec playwright install chromium   # browser binary for scrape + browser test
cp .env.example .env                     # fill in creds (see below)

pnpm test                                # unit tests (browser test auto-skips if no chromium)
pnpm typecheck && pnpm lint

# End-to-end against real Apollo + a throwaway blob container + test HEC:
pnpm dev scrape --headed                 # watch it log in and download
pnpm dev scrape --headed --slow-mo 300   # same, but slower so you can follow it
pnpm dev ship --blob-path <key> --dry-run
pnpm dev run --headed --dry-run          # both steps in one process
```

### ⚠️ Selectors are placeholders

The Apollo login and audit-log selectors in `src/scrape/login-page.ts` and
`src/scrape/audit-page.ts` are **best-guess `TODO(selector)` placeholders**. Before
this works against production, confirm them interactively:

```bash
pnpm exec playwright codegen https://studio.apollographql.com
```

Update the locators and `APOLLO_AUDIT_PATH` to match the real DOM.

### Visual debugging

The browser flow already supports Playwright traces on failure, and the CLI can
run in a visible window:

```bash
npm run dev -- scrape --headed --slow-mo 300
```

That keeps the browser open enough to watch the login and download steps.
If you need to step through individual browser actions, use Playwright's
inspector via `PWDEBUG=1` with the same command.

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
