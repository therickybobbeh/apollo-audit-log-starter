import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const vitestEntryPoint = require.resolve("vitest/vitest.mjs");

const child = spawn(
  process.execPath,
  ["--inspect=9229", vitestEntryPoint, "run"],
  {
    stdio: "inherit",
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});