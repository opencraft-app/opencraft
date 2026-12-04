import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { build } from "esbuild";
import { packageBrowserRuntime } from "../../packaging/package-browser-runtime.mjs";

const image = process.argv[2];
if (!image || process.argv.length !== 3 || !/^[a-zA-Z0-9./:@_-]+$/u.test(image) || image.startsWith("-")) {
  throw new Error("Usage: node scripts/smoke/browser/pressure-reclaim-788.mjs <Linux OpenCraft image>");
}

async function docker(args, timeout = 120_000) {
  const child = spawn("docker", args, { stdio: "inherit" });
  const timer = setTimeout(() => child.kill(), timeout);
  try {
    const [code] = await once(child, "exit");
    if (code !== 0) throw new Error("Docker command failed: " + args[0]);
  } finally {
    clearTimeout(timer);
  }
}

const stage = await mkdtemp(join(tmpdir(), "oc-pressure-788-"));
const names = [];
try {
  await chmod(stage, 0o755);
  await packageBrowserRuntime(join(stage, "runtime", "browser"));
  await Promise.all(
    [
      ["scripts/smoke/browser/pressure-reclaim-workload.mjs", "workload.mjs"],
      ["apps/headless-server/src/remote-browser/state.worker.ts", "browser-state-worker.mjs"],
    ].map(([entry, output]) =>
      build({
        entryPoints: [entry],
        outfile: join(stage, output),
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node26",
        banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
      }),
    ),
  );
  for (const scenario of ["heavy", "file-cache"]) {
    const name = stage.split("/").at(-1) + "-" + scenario;
    names.push(name);
    await docker([
      "run",
      "--rm",
      "--name",
      name,
      "--network=none",
      "--memory=3g",
      "--memory-swap=3g",
      "--cpus=2",
      "--pids-limit=256",
      "--cgroupns=private",
      "--mount",
      "type=bind,source=" + stage + ",target=/fixture,readonly",
      "--env",
      "HOME=/tmp",
      "--entrypoint",
      "/opt/opencraft/bin/node",
      image,
      "/fixture/workload.mjs",
      scenario,
    ]);
    names.pop();
  }
} finally {
  await Promise.allSettled(names.map((name) => docker(["rm", "--force", name], 15_000)));
  await rm(stage, { recursive: true, force: true });
}
