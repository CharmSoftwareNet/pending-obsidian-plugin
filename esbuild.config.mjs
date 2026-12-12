import { build, context } from "esbuild";
import { readFileSync } from "node:fs";

// Obsidian installs main.js individually, so bundled libraries keep their notices there.
const licenses = [
  ["dompurify", "LICENSE"],
  ["entities", "LICENSE"],
  ["linkify-it", "LICENSE"],
  ["markdown-it", "LICENSE"],
  ["mdurl", "LICENSE"],
  ["punycode.js", "LICENSE-MIT.txt"],
  ["uc.micro", "LICENSE.txt"],
];
const notices = licenses.map(([name, file]) => {
  const license = readFileSync(new URL(`./node_modules/${name}/${file}`, import.meta.url), "utf8");
  return `${name}\n${license.trim()}`;
});
const pluginLicense = readFileSync(new URL("./LICENSE", import.meta.url), "utf8").trim();

const watch = process.argv.includes("--watch");
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "@codemirror/*"],
  format: "cjs",
  footer: { js: `/*! ${pluginLicense}\n*/\n/*! Bundled dependency licenses\n${notices.join("\n\n")}\n*/` },
  target: "es2020",
  sourcemap: watch ? "inline" : false,
  outfile: "main.js",
};

if (watch) {
  const buildContext = await context(options);
  await buildContext.watch();
} else {
  await build(options);
}
