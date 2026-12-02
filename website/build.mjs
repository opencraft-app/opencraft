import { access, copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { messages, origin, pageKinds, parseChangelogMarkdown, render } from "./render.mjs";

const directory = new URL("./", import.meta.url);
const output = new URL("./dist/", directory);

await rm(output, { recursive: true, force: true });
await cp(new URL("./static/", directory), output, { recursive: true });
await access(new URL("agents.webp", output));
await copyFile(new URL("../apps/workbench-web/public/opencraft-icon.svg", directory), new URL("opencraft.svg", output));

const [changelogMarkdown, releaseSeedRaw] = await Promise.all([
  readFile(new URL("../CHANGELOG.md", directory), "utf8"),
  readFile(new URL("./release-seed.json", directory), "utf8"),
]);
const changelogEntries = parseChangelogMarkdown(changelogMarkdown);
const releaseArchive = JSON.parse(releaseSeedRaw);

const notices = await Promise.all(
  [
    ["Motion, Motion DOM and Motion Utils", "motion/LICENSE.md"],
    ["Framer Motion", "framer-motion/LICENSE.md"],
    ["Three.js", "three/LICENSE"],
  ].map(async ([name, file]) => name + "\n" + (await readFile(new URL("node_modules/" + file, directory), "utf8"))),
);

const locales = Object.entries(messages);
const sitemapPaths = [];

for (const [locale, copy] of locales) {
  for (const page of pageKinds) {
    const routePath = copy.routes[page];
    sitemapPaths.push(routePath);
    const targetDir = new URL("." + routePath, output);
    await mkdir(targetDir, { recursive: true });
    await writeFile(new URL("index.html", targetDir), render(locale, { page, changelogEntries, releaseArchive }));
  }
}

await Promise.all([
  writeFile(new URL("404.html", output), render("en", { notFound: true, releaseArchive })),
  writeFile(new URL("third-party-notices.txt", output), notices.join("\n\n")),
  writeFile(
    new URL("sitemap.xml", output),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPaths.map((routePath) => `  <url><loc>${origin + routePath}</loc></url>`).join("\n")}
</urlset>
`,
  ),
  build({
    absWorkingDir: fileURLToPath(directory),
    entryPoints: { site: "animate.mjs" },
    outdir: "dist",
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
  }),
]);
