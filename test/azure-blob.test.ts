import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// --- Mock the Azure SDKs before importing the module under test ---
const createIfNotExists = vi.fn(async () => ({}));
const uploadData = vi.fn(async () => ({}));
const downloadToBuffer = vi.fn(async () => Buffer.from("actor,action\nalice,login\n"));
const getBlockBlobClient = vi.fn(() => ({ uploadData, downloadToBuffer }));
const getContainerClient = vi.fn(() => ({ createIfNotExists, getBlockBlobClient }));
const fromConnectionString = vi.fn(() => ({ getContainerClient }));
const ctorCalls: Array<{ url: string; credential: unknown }> = [];

class MockBlobServiceClient {
  static fromConnectionString = fromConnectionString;
  getContainerClient = getContainerClient;
  constructor(url: string, credential: unknown) {
    ctorCalls.push({ url, credential });
  }
}

const DefaultAzureCredential = vi.fn(() => ({ __kind: "default-azure-credential" }));

vi.mock("@azure/storage-blob", () => ({
  BlobServiceClient: MockBlobServiceClient,
}));
vi.mock("@azure/identity", () => ({ DefaultAzureCredential }));

// Imported after the mocks are registered.
const { BlobArchive, buildBlobAuth } = await import("../src/storage/azure-blob.js");

beforeEach(() => {
  vi.clearAllMocks();
  ctorCalls.length = 0;
});

describe("buildBlobAuth", () => {
  it("prefers Entra identity when a storage account is set", () => {
    const auth = buildBlobAuth({
      azureStorageAccount: "medicastore",
      azureStorageConnectionString: "conn", // present but ignored
    });
    expect(auth).toEqual({
      kind: "identity",
      accountUrl: "https://medicastore.blob.core.windows.net",
    });
  });

  it("falls back to a connection string when no account is set", () => {
    const auth = buildBlobAuth({ azureStorageConnectionString: "conn" });
    expect(auth).toEqual({ kind: "connectionString", connectionString: "conn" });
  });

  it("throws when neither is configured", () => {
    expect(() => buildBlobAuth({})).toThrow(/AZURE_STORAGE_ACCOUNT/);
  });
});

describe("BlobArchive (identity / Entra)", () => {
  it("constructs the client with the account URL and DefaultAzureCredential", async () => {
    await BlobArchive.create({
      auth: {
        kind: "identity",
        accountUrl: "https://medicastore.blob.core.windows.net",
      },
      container: "c",
    });
    expect(DefaultAzureCredential).toHaveBeenCalledOnce();
    expect(fromConnectionString).not.toHaveBeenCalled();
    expect(ctorCalls).toHaveLength(1);
    expect(ctorCalls[0]!.url).toBe("https://medicastore.blob.core.windows.net");
    expect(ctorCalls[0]!.credential).toEqual({ __kind: "default-azure-credential" });
    expect(createIfNotExists).toHaveBeenCalledOnce();
  });
});

describe("BlobArchive (connection string)", () => {
  it("creates the container if missing on construction", async () => {
    await BlobArchive.create({
      auth: { kind: "connectionString", connectionString: "conn" },
      container: "c",
    });
    expect(fromConnectionString).toHaveBeenCalledWith("conn");
    expect(getContainerClient).toHaveBeenCalledWith("c");
    expect(createIfNotExists).toHaveBeenCalledOnce();
  });

  it("uploads a local file to the given blob key as text/csv", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "blobtest-"));
    const file = path.join(dir, "audit.csv");
    await writeFile(file, "actor,action\nalice,login\n");

    const archive = await BlobArchive.create({
      auth: { kind: "connectionString", connectionString: "conn" },
      container: "c",
    });
    const key = await archive.uploadFile(file, "apollo-audit/2026/07/23/x.csv");

    expect(key).toBe("apollo-audit/2026/07/23/x.csv");
    expect(getBlockBlobClient).toHaveBeenCalledWith("apollo-audit/2026/07/23/x.csv");
    expect(uploadData).toHaveBeenCalledOnce();
    const [, options] = uploadData.mock.calls[0]!;
    expect(options).toMatchObject({
      blobHTTPHeaders: { blobContentType: "text/csv" },
    });
  });

  it("downloads blob contents as a UTF-8 string", async () => {
    const archive = await BlobArchive.create({
      auth: { kind: "connectionString", connectionString: "conn" },
      container: "c",
    });
    const text = await archive.downloadText("some/key.csv");
    expect(getBlockBlobClient).toHaveBeenCalledWith("some/key.csv");
    expect(text).toBe("actor,action\nalice,login\n");
  });
});
