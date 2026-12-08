import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// tar 8 changed extraction from a stream destination to an explicit input.
// node-gyp 12.4.0 still passes a stream destination because it depends on tar
// 7. node-pty's install script is disabled in allowScripts so this patch runs
// first, then build-node-pty.mjs invokes the patched node-gyp.
const require = createRequire(import.meta.url);
let packagePath;
try {
  packagePath = require.resolve("node-gyp/package.json");
} catch {
  process.exit(0);
}
if (JSON.parse(readFileSync(packagePath, "utf8")).version !== "12.4.0") {
  throw new Error("Review the node-gyp tar 8 extraction patch for this version.");
}
const tarVersion = JSON.parse(readFileSync(require.resolve("tar/package.json"), "utf8")).version;
if (!tarVersion.startsWith("8.")) {
  throw new Error(`Review the node-gyp tar 8 extraction patch for tar ${tarVersion}.`);
}
const sourcePath = join(dirname(packagePath), "lib", "install.js");
const source = readFileSync(sourcePath, "utf8");
const marker = "// OpenCraft: complete the checksum pipeline before tar 8 extracts";
if (source.includes(marker)) process.exit(0);
const before = `            await pipeline(
              res.body,
              // content checksum
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            )`;
const after = `            const checksum = new ShaSum((_, checksum) => {
              const filename = path.basename(release.tarballUrl).trim()
              contentShasums[filename] = checksum
              log.verbose('content checksum', filename, checksum)
            })
            ${marker}.
            // Tar can stop reading at the archive end, before the HTTP body ends.
            const downloadedArchive = path.join(tarExtractDir, 'node-headers.tar.gz')
            try {
              await pipeline(res.body, checksum, createWriteStream(downloadedArchive, { flags: 'wx' }))
              await tar.extract({
                file: downloadedArchive,
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            } finally {
              await fs.rm(downloadedArchive, { force: true })
            }`;
if (source.split(before).length !== 2) {
  throw new Error("Review the node-gyp tar 8 extraction patch for this source.");
}
writeFileSync(sourcePath, source.replace(before, after));
console.log("node-gyp tar 8 extraction compatibility patch ready.");
