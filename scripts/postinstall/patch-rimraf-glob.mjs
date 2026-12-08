import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// glob 14 removed the callable CommonJS default and the callback API that
// rimraf 2.6.3 (reached through electron-winstaller -> temp 0.9.4) still uses.
// The 7.x line has no patch for GHSA-c6wh-w8c3-cv3g, so the root override
// selects the fixed 14.0.6 line and this version-guarded patch adapts the one
// caller instead of leaving the vulnerable copy installed.
const require = createRequire(import.meta.url);
let packagePath;
try {
  packagePath = require.resolve("rimraf/package.json");
} catch {
  process.exit(0);
}
if (JSON.parse(readFileSync(packagePath, "utf8")).version !== "2.6.3") {
  throw new Error("Review the rimraf glob 14 compatibility patch for this version.");
}
let globVersion;
try {
  globVersion = JSON.parse(readFileSync(require.resolve("glob/package.json"), "utf8")).version;
} catch {
  process.exit(0);
}
if (Number(globVersion.split(".")[0]) < 14) process.exit(0);
const sourcePath = join(dirname(packagePath), "rimraf.js");
const source = readFileSync(sourcePath, "utf8");
const marker = "// OpenCraft: glob 14 callable/callback compatibility";
if (source.includes(marker)) process.exit(0);
const before = `var glob = require("glob")`;
const after = `var globModule = require("glob")
${marker}
var glob = typeof globModule === "function" ? globModule : globModule.glob
glob.sync = glob.sync || globModule.globSync || globModule.sync
glob.hasMagic = glob.hasMagic || globModule.hasMagic
function globPaths(p, options, cb) {
  if (typeof globModule !== "function" && typeof globModule.glob === "function") {
    return globModule.glob(p, options).then(function (results) { cb(null, results) }, cb)
  }
  return glob(p, options, cb)
}`;
if (source.split(before).length !== 2) {
  throw new Error("Review the rimraf glob 14 compatibility patch for this source.");
}
const callBefore = `    glob(p, options.glob, afterGlob)`;
const callAfter = `    globPaths(p, options.glob, afterGlob)`;
if (source.split(callBefore).length !== 2) {
  throw new Error("Review the rimraf glob 14 compatibility patch for this call.");
}
writeFileSync(sourcePath, source.replace(before, after).replace(callBefore, callAfter));
console.log("rimraf glob 14 compatibility patch ready.");
