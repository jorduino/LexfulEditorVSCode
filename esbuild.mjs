// Bundles src/ and its dependencies into the single file VS Code loads.
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

// VS Code's F5 waits for these two messages. See .vscode/tasks.json.
const announceBuilds = {
  name: "announce-builds",
  setup(build) {
    build.onStart(() => console.log("[watch] build started"));
    build.onEnd((result) => {
      for (const { text, location } of result.errors) {
        console.error(`ERROR ${location?.file}:${location?.line}:${location?.column}: ${text}`);
      }
      console.log("[watch] build finished");
    });
  },
};

const options = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"], // VS Code provides this one at runtime.
  sourcemap: !production,
  minify: production,
};

if (watch) {
  const context = await esbuild.context({ ...options, logLevel: "silent", plugins: [announceBuilds] });
  await context.watch();
} else {
  await esbuild.build({ ...options, logLevel: "info" });
}
