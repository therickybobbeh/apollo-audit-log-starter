import { spawn } from "node:child_process";

const child = spawn(
  process.platform === "win32" ? "npm.cmd" : "npm",
  ["exec", "--", "vitest"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      PLAYWRIGHT_HEADLESS: "false",
      PLAYWRIGHT_SLOW_MO_MS: "300",
    },
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});