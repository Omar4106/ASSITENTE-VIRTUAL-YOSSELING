import { model, pose } from "./model.mjs";
import {
  AnimationClip,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
  NumberKeyframeTrack,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { writeFile } from "node:fs/promises";
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((data) => {
      this.result = data;
      this.onloadend?.();
    });
  }
};
const m = model();
m.root.scale.setScalar(0.269);
const clips = [];
for (const [name, key, len] of [
  ["Reposo", "idle", 6],
  ["Saludar", "wave", 3],
  ["Escuchar", "listen", 4],
  ["Asentir", "nod", 3],
  ["Pensar", "think", 4],
  ["Hablar", "talk", 4],
  ["Sonreir", "smile", 3],
]) {
  const tracks = [],
    frames = new Map(),
    times = [];
  for (let i = 0; i <= len * 24; i++) {
    let t = i / 24;
    times.push(t);
    const amp = Math.min(1, t / 0.46, (len - t) / 0.46);
    pose(m, t, { [key]: amp, level: 0.72 });
    for (const o of Object.values(m.links)) {
      for (const [field, C] of [
        ["quaternion", QuaternionKeyframeTrack],
        ["scale", VectorKeyframeTrack],
        ["position", VectorKeyframeTrack],
        ["morphTargetInfluences", NumberKeyframeTrack],
      ]) {
        if (!o[field]) continue;
        const label = o.name + "." + field;
        if (!frames.has(label)) frames.set(label, { C, data: [] });
        frames.get(label).data.push(...(o[field].toArray?.() ?? o[field]));
      }
    }
  }
  for (const [label, { C, data }] of frames) {
    let n = data.length / times.length;
    if (!data.some((x, i) => Math.abs(x - data[i % n]) > 1e-6)) continue;
    for (let i = 0; i < n; i++) data[data.length - n + i] = data[i];
    tracks.push(new C(label, times, data));
  }
  clips.push(new AnimationClip(name, len, tracks));
}
pose(m, 0);
const result = await new GLTFExporter().parseAsync(m.root, {
  binary: true,
  animations: clips,
  trs: true,
});
await writeFile(process.argv[2] || "Yosseling.glb", Buffer.from(result));
console.log(
  "GLB",
  result.byteLength,
  clips.map((c) => [c.name, c.tracks.length]),
);
