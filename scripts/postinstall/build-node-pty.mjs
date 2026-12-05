import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// node-pty's install script is disabled so this postinstall can patch
// node-gyp for tar 8 before invoking the native build.
const nodePty = join(process.cwd(), "node_modules", "node-pty");
if (!existsSync(nodePty)) process.exit(0);
const prebuild = join(nodePty, "prebuilds", `${process.platform}-${process.arch}`);
if (process.env.npm_config_build_from_source === "true" || !existsSync(prebuild)) {
  const require = createRequire(import.meta.url);
  const nodeGyp = require.resolve("node-gyp/bin/node-gyp.js");
  const build = spawnSync(process.execPath, [nodeGyp, "rebuild"], { cwd: nodePty, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
} else {
  console.log("node-pty prebuild found; skipping source build.");
}
const postInstall = join(nodePty, "scripts", "post-install.js");
if (existsSync(postInstall)) {
  const post = spawnSync(process.execPath, [postInstall], { cwd: nodePty, stdio: "inherit" });
  if (post.status !== 0) process.exit(post.status ?? 1);
}
