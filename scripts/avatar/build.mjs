import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const file = (s) => fileURLToPath(new URL(s, import.meta.url));
await build({
  entryPoints: [file("stage.mjs")],
  bundle: true,
  format: "iife",
  globalName: "Yosseling3D",
  minify: true,
  target: "es2020",
  outfile: file("../../public/yosseling-3d.js"),
});
await copyFile(
  file("node_modules/three/LICENSE"),
  file("../../public/yosseling-three-LICENSE.txt"),
);
