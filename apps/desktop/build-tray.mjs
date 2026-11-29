import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import {
  computeInputFingerprint,
  isBuildStampCurrent,
  writeBuildStamp,
} from "../../scripts/packaging/build-input-stamp.mjs";

const scriptFile = fileURLToPath(import.meta.url);
const root = dirname(scriptFile);
const templateSvgPath = join(root, "assets/trayTemplate.svg");
const iconSvgPath = join(root, "assets/trayIcon.svg");
const outDir = join(root, "build/tray");
const stampPath = join(outDir, ".tray.stamp.json");
const outputs = [
  join(outDir, "trayTemplate.png"),
  join(outDir, "trayTemplate@2x.png"),
  join(outDir, "trayIcon.png"),
  join(outDir, "trayIcon@2x.png"),
];

const fingerprint = await computeInputFingerprint({
  files: [scriptFile, templateSvgPath, iconSvgPath],
});

if (await isBuildStampCurrent({ stampPath, fingerprint, requiredOutputs: outputs })) {
  console.log("Desktop tray icons up to date (cached input fingerprint)");
} else {
  const templateSvg = await readFile(templateSvgPath);
  const iconSvg = await readFile(iconSvgPath);
  await mkdir(outDir, { recursive: true });

  for (const scale of [1, 2]) {
    const templatePng = new Resvg(templateSvg, { fitTo: { mode: "width", value: 18 * scale } }).render().asPng();
    await writeFile(join(outDir, `trayTemplate${scale === 2 ? "@2x" : ""}.png`), templatePng);

    const iconPng = new Resvg(iconSvg, { fitTo: { mode: "width", value: 16 * scale } }).render().asPng();
    await writeFile(join(outDir, `trayIcon${scale === 2 ? "@2x" : ""}.png`), iconPng);
  }
  await writeBuildStamp({ stampPath, fingerprint });
}
