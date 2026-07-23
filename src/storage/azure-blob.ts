import { readFile } from "node:fs/promises";
import { DefaultAzureCredential } from "@azure/identity";
import {
  BlobServiceClient,
  type ContainerClient,
} from "@azure/storage-blob";

/**
 * How we authenticate to Azure Blob.
 *
 * - `identity` (preferred, Entra ID): no stored account key. `DefaultAzureCredential`
 *   transparently uses AKS **Workload Identity** in-cluster (federated token) and a
 *   **Service Principal** locally / in CI (`AZURE_CLIENT_ID` / `AZURE_TENANT_ID` /
 *   `AZURE_CLIENT_SECRET`), plus Managed Identity and `az login` as fallbacks. The
 *   identity needs the **Storage Blob Data Contributor** role on the account/container.
 * - `connectionString`: shared account key — convenient for local dev only, not
 *   compliant for production.
 */
export type BlobAuth =
  | { kind: "identity"; accountUrl: string }
  | { kind: "connectionString"; connectionString: string };

/**
 * Resolve Blob auth from config, preferring Entra identity. If a storage account
 * name is set we use identity (Workload Identity / Service Principal via
 * DefaultAzureCredential); otherwise we fall back to a connection string.
 */
export function buildBlobAuth(cfg: {
  azureStorageAccount?: string | undefined;
  azureStorageConnectionString?: string | undefined;
}): BlobAuth {
  if (cfg.azureStorageAccount) {
    return {
      kind: "identity",
      accountUrl: `https://${cfg.azureStorageAccount}.blob.core.windows.net`,
    };
  }
  if (cfg.azureStorageConnectionString) {
    return {
      kind: "connectionString",
      connectionString: cfg.azureStorageConnectionString,
    };
  }
  // Should be caught by config validation, but guard here too.
  throw new Error(
    "No Azure Blob auth configured: set AZURE_STORAGE_ACCOUNT (Entra identity, " +
      "preferred) or AZURE_STORAGE_CONNECTION_STRING (local dev).",
  );
}

/**
 * Thin wrapper over an Azure Blob container used to archive the raw audit CSV
 * and hand it off between the scrape and ship workflow steps.
 */
export class BlobArchive {
  private constructor(private readonly container: ContainerClient) {}

  static async create(opts: {
    auth: BlobAuth;
    container: string;
  }): Promise<BlobArchive> {
    const service =
      opts.auth.kind === "identity"
        ? new BlobServiceClient(opts.auth.accountUrl, new DefaultAzureCredential())
        : BlobServiceClient.fromConnectionString(opts.auth.connectionString);
    const container = service.getContainerClient(opts.container);
    await container.createIfNotExists();
    return new BlobArchive(container);
  }

  /** Upload a local file to `blobKey`. Returns the blob key. */
  async uploadFile(localPath: string, blobKey: string): Promise<string> {
    const data = await readFile(localPath);
    const blob = this.container.getBlockBlobClient(blobKey);
    await blob.uploadData(data, {
      blobHTTPHeaders: { blobContentType: "text/csv" },
    });
    return blobKey;
  }

  /** Download `blobKey` and return its contents as a UTF-8 string. */
  async downloadText(blobKey: string): Promise<string> {
    const blob = this.container.getBlockBlobClient(blobKey);
    const buf = await blob.downloadToBuffer();
    return buf.toString("utf-8");
  }
}
