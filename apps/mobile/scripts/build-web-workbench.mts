import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPackagedWorkbench } from "@opencraft/packaged-workbench/build";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
await buildPackagedWorkbench({
  legacyExpoAppRoot: path.resolve(appRoot),
});
