# Deploying apollo-audit-logs

This job runs as an **Argo Workflows `CronWorkflow`**. These manifests assume the
Argo Workflows controller is **already installed** on your cluster — installing it
is out of scope here.

## 1. Build & push the image

```bash
# from repo root — commit pnpm-lock.yaml first (the Dockerfile uses --frozen-lockfile)
pnpm install
docker build -t medicaacr.azurecr.io/apollo-audit-logs:0.1.0 .
docker push medicaacr.azurecr.io/apollo-audit-logs:0.1.0
```

Pin a real, immutable tag and update the two `image:` lines in
[`argo/workflowtemplate.yaml`](./argo/workflowtemplate.yaml) — never `latest`.

## 2. Namespace, Entra identity, Secret

```bash
kubectl create namespace apollo-audit
```

### Azure Blob auth via Entra (compliant — no stored keys)

Blob access authenticates with **Entra ID**, not an account key. In-cluster this is
**AKS Workload Identity**; locally/CI it's an Entra **Service Principal**. Both go
through `DefaultAzureCredential`.

One-time setup (org side), then apply the federated ServiceAccount:

1. Create a user-assigned managed identity **or** an Entra app registration.
2. Grant it **Storage Blob Data Contributor** on the storage account/container.
3. Add a federated credential binding it to this ServiceAccount:
   - subject `system:serviceaccount:apollo-audit:apollo-audit`
   - issuer = the AKS cluster OIDC issuer URL
4. Put the identity's client-id in `argo/serviceaccount.yaml`, then:

```bash
kubectl apply -f argo/serviceaccount.yaml
```

The `azure.workload.identity/use: "true"` label (set on the SA and on the workflow
pods via `podMetadata`) makes the webhook inject the federated token env vars —
`DefaultAzureCredential` uses them, so **no Azure key lives in the Secret**.

> No Workload Identity on your cluster? Use a Service Principal instead: put
> `AZURE_CLIENT_ID` / `AZURE_TENANT_ID` / `AZURE_CLIENT_SECRET` in the Secret
> (see `secret.example.yaml`) and remove the `podMetadata` label + SA federation.

### The Secret (Apollo + Splunk + storage account name)

```bash
# Prefer generating this from External Secrets / Vault so credentials rotate.
cp argo/secret.example.yaml /tmp/apollo-audit-secrets.yaml   # edit in real values
kubectl apply -f /tmp/apollo-audit-secrets.yaml
```

If the ACR image needs auth, attach an `imagePullSecret` to the ServiceAccount.

## 3. Apply the workflow manifests

```bash
kubectl apply -f argo/serviceaccount.yaml   # if not already applied above
kubectl apply -f argo/workflowtemplate.yaml
kubectl apply -f argo/cronworkflow.yaml
```

## 4. Verify before trusting the schedule

Run the pipeline once, manually, and watch it:

```bash
argo submit --from workflowtemplate/apollo-audit -n apollo-audit --watch
argo logs @latest -n apollo-audit
```

Confirm:
- the **scrape** step logged in, downloaded the CSV, and printed `Uploaded audit CSV to blob: ...`
- the CSV exists in the Azure Blob container at `apollo-audit/YYYY/MM/DD/...`
- the **ship** step reported `Shipped N events ...`
- the rows are searchable in Splunk: `index=apollo_audit sourcetype=apollo:audit`

Only then rely on `apollo-audit-daily` firing on schedule.

## GitOps note

If you manage this via Argo **CD** (GitOps), drop these manifests into your apps
tree and point an `Application` at this `deploy/argo/` path — the same pattern the
org uses for its other apps. The `CronWorkflow` + `WorkflowTemplate` are plain
manifests, so they sync like anything else.

## Troubleshooting

- **Chromium crashes / `No usable sandbox`** — the launch already passes
  `--no-sandbox --disable-dev-shm-usage` (see `src/scrape/browser.ts`). If it still
  OOMs, raise the scrape step's memory limit in `workflowtemplate.yaml`.
- **Login fails / password field still visible** — almost always changed selectors
  or an MFA/SSO challenge. Re-run `playwright codegen`, and consider the
  `storageState` reuse hook.
- **Debugging a failed scrape** — the step writes a Playwright trace to
  `/tmp/apollo-audit-trace.zip` on failure; copy it out and open with
  `playwright show-trace`.
