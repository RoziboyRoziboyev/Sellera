/** Production build va server, faqat sinov qiymatlari bilan (`isolatedEnv`). */
import { spawn, spawnSync } from "node:child_process";
import { APP_PORT, appEnv, HOST, isolatedEnv } from "./env";

const env = isolatedEnv(appEnv) as NodeJS.ProcessEnv;
const next = "node_modules/next/dist/bin/next";

const build = spawnSync(process.execPath, [next, "build"], { env, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const app = spawn(
  process.execPath,
  ["--require", "./tests/integration/redirect-external.cjs", next, "start", "--hostname", HOST, "--port", String(APP_PORT)],
  { env, stdio: "inherit" },
);
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => app.kill(signal));
app.on("exit", (code) => process.exit(code ?? 0));
