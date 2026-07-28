import { spawn } from "node:child_process";

const child = spawn(
  process.execPath,
  ["--inspect=9229", "--import", "tsx", "src/cli.ts", "scrape", "--headed", "--slow-mo", "300"],
  {
    stdio: "inherit",
  },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});