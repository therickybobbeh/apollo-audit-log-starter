import { spawn } from "node:child_process";

const child = spawn(
  process.platform === "win32" ? "npm.cmd" : "npm",
  ["exec", "--", "vitest", "run"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS: "--inspect=9229",
    },
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});