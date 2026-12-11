import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "@codemirror/*"],
  format: "cjs",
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
