import { config as loadDotenv } from "dotenv";
import { z } from "zod";

// Load .env for local runs. In the cluster the values come from the mounted
// K8s Secret as real environment variables, so a missing .env is fine.
loadDotenv();

const boolFromEnv = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

// --- Field groups, composed into per-command schemas below ---

const apolloShape = {
  apolloBaseUrl: z.string().url(),
  apolloUsername: z.string().min(1, "APOLLO_USERNAME is required"),
  apolloPassword: z.string().min(1, "APOLLO_PASSWORD is required"),
  apolloAuditPath: z.string().min(1).default("/org/audit-log"),
};

const splunkShape = {
  splunkHecUrl: z.string().url(),
  splunkHecToken: z.string().min(1, "SPLUNK_HEC_TOKEN is required"),
  splunkIndex: z.string().min(1).default("apollo_audit"),
  splunkSourcetype: z.string().min(1).default("apollo:audit"),
};

const azureShape = {
  // Preferred (Entra identity: Workload Identity / Service Principal). When set,
  // Blob access uses DefaultAzureCredential — no stored account key.
  azureStorageAccount: z.string().min(1).optional(),
  // Local-dev fallback only (shared account key). Not compliant for prod.
  azureStorageConnectionString: z.string().min(1).optional(),
  azureContainer: z.string().min(1).default("apollo-audit-logs"),
  azurePrefix: z.string().min(1).default("apollo-audit"),
};

/** Require at least one Azure Blob auth source; prefer identity in messaging. */
function requireBlobAuth<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.refine(
    (v) =>
      Boolean(
        (v as Record<string, unknown>).azureStorageAccount ||
          (v as Record<string, unknown>).azureStorageConnectionString,
      ),
    {
      message:
        "Set AZURE_STORAGE_ACCOUNT (Entra identity, preferred) or " +
        "AZURE_STORAGE_CONNECTION_STRING (local dev).",
      path: ["azureStorageAccount"],
    },
  );
}

const scrapeRuntimeShape = {
  downloadDir: z.string().min(1).default("./downloads"),
  headless: boolFromEnv.default("true"),
};

const shipRuntimeShape = {
  hecBatchSize: z.coerce.number().int().positive().default(500),
};

// `scrape` needs only Apollo + browser knobs so it can run before storage is wired.
const ScrapeConfigSchema = z.object({
  ...apolloShape,
  ...scrapeRuntimeShape,
});

// `archive` needs Azure Blob only; it is used after scrape when raw CSV hand-off is ready.
const ArchiveConfigSchema = requireBlobAuth(
  z.object({
    ...azureShape,
  }),
);

// `ship` needs Splunk + Azure; it never logs into Apollo.
const ShipConfigSchema = requireBlobAuth(
  z.object({
    ...splunkShape,
    ...azureShape,
    ...shipRuntimeShape,
  }),
);

export type ScrapeConfig = z.infer<typeof ScrapeConfigSchema>;
export type ArchiveConfig = z.infer<typeof ArchiveConfigSchema>;
export type ShipConfig = z.infer<typeof ShipConfigSchema>;

function rawEnv() {
  return {
    apolloBaseUrl: process.env.APOLLO_BASE_URL,
    apolloUsername: process.env.APOLLO_USERNAME,
    apolloPassword: process.env.APOLLO_PASSWORD,
    apolloAuditPath: process.env.APOLLO_AUDIT_PATH,
    splunkHecUrl: process.env.SPLUNK_HEC_URL,
    splunkHecToken: process.env.SPLUNK_HEC_TOKEN,
    splunkIndex: process.env.SPLUNK_INDEX,
    splunkSourcetype: process.env.SPLUNK_SOURCETYPE,
    azureStorageAccount: process.env.AZURE_STORAGE_ACCOUNT,
    azureStorageConnectionString: process.env.AZURE_STORAGE_CONNECTION_STRING,
    azureContainer: process.env.AZURE_CONTAINER,
    azurePrefix: process.env.AZURE_PREFIX,
    downloadDir: process.env.DOWNLOAD_DIR,
    headless: process.env.HEADLESS,
    hecBatchSize: process.env.HEC_BATCH_SIZE,
  };
}

/** Drop keys whose env var was unset/empty so zod `.default()` can apply. */
function definedOnly(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== ""),
  );
}

function formatIssues(err: z.ZodError): string {
  return err.issues
    .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
}

function parseOrThrow<S extends z.ZodTypeAny>(schema: S): z.infer<S> {
  const result = schema.safeParse(definedOnly(rawEnv()));
  if (!result.success) {
    throw new Error(
      `Invalid configuration — check your environment / .env:\n${formatIssues(result.error)}`,
    );
  }
  return result.data;
}

/** Validate only the fields the `scrape` command needs (Apollo + Azure). */
export function loadScrapeConfig(): ScrapeConfig {
  return parseOrThrow(ScrapeConfigSchema);
}

/** Validate only the fields the `archive` step needs (Azure Blob only). */
export function loadArchiveConfig(): ArchiveConfig {
  return parseOrThrow(ArchiveConfigSchema);
}

/** Validate only the fields the `ship` command needs (Splunk + Azure). */
export function loadShipConfig(): ShipConfig {
  return parseOrThrow(ShipConfigSchema);
}
