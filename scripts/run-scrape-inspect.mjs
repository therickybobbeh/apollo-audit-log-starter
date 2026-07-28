import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tsxEntryPoint = require.resolve("tsx/dist/cli.mjs");

const child = spawn(
  process.execPath,
  ["--inspect=9229", tsxEntryPoint, "src/cli.ts", "scrape", "--headed", "--slow-mo", "300"],
  {
    stdio: "inherit",
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});