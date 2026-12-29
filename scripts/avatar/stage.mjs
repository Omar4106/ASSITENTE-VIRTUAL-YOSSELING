import * as T from "three";
import { model, pose } from "./model.mjs";
import { smoothAudioLevel } from "./natural-motion.mjs";
export function mount(canvas, initial = "portrait") {
  const r = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  const stage = new T.Scene(),
    cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 60),
    m = model();
  stage.add(m.root);
  stage.add(new T.HemisphereLight(0xfff2ed, 0xe4d1ff, 1.66));
  function light(col, intensity, x, y, z) {
    let d = new T.DirectionalLight(col, intensity);
    d.position.set(x, y, z);
    stage.add(d);
  }
  light(0xfff0dc, 2.03, 5, 7, 7);
  light(0xffe2c4, 3.24, -5, 6, -6);
  light(0xb5d8ff, 1.65, 4, 2, -5);
  light(0xffddd3, 0.44, -3, 1, 4);
  let w = 0,
    h = 0,
    frame,
    prev = 0,
    t = 0,
    started = -20,
    lastNod = -40,
    lastSmile = -45,
    lastPresent = -30,
    view = initial,
    yaw = 0,
    destYaw = 0,
    span = 0,
    center = 0,
    active = true;
  let values = {
      talk: 0,
      think: 0,
      listen: 0,
      level: 0,
      sceneFit: 0,
      lookX: 0,
      lookY: 0,
    },
    dst = { ...values };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const ob = new ResizeObserver(() => {
    w = 0;
  });
  ob.observe(canvas);
  const io = new IntersectionObserver((entries) => {
    active = entries[0].isIntersecting;
  });
  io.observe(canvas);
  const animate = (now) => {
    frame = requestAnimationFrame(animate);
    if (
      !active ||
      document.hidden ||
      now - prev < 1000 / (reduced.matches ? 16 : 30) - 1
    )
      return;
    const dt = Math.min(0.09, (now - prev) * 0.001);
    prev = now;
    t += dt;
    if (!w) {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (!w || !h) {
        w = 0;
        return;
      }
      r.setPixelRatio(Math.min(2, devicePixelRatio, 1050 / Math.max(w, h)));
      r.setSize(w, h, false);
    }
    let a = w / h,
      k = 1 - Math.exp(-dt * 9),
      full = view === "full",
      half = view === "half",
      v = full
        ? Math.max(7.28, 3.85 / a)
        : half
          ? Math.max(3.48, (dst.sceneFit ? 3.15 : 2.4) / a)
          : Math.max(2.38, (dst.sceneFit ? 2.4 : 1.99) / a);
    let c = full ? 3.37 : 6.8 - v * 0.5;
    span = span ? T.MathUtils.lerp(span, v, k) : v;
    center = center ? T.MathUtils.lerp(center, c, k) : c;
    cam.left = (-span * a) / 2;
    cam.right = -cam.left;
    cam.top = span / 2;
    cam.bottom = -cam.top;
    cam.position.set(0, center, 12);
    cam.updateProjectionMatrix();
    yaw = T.MathUtils.lerp(yaw, destYaw, k);
    m.root.rotation.y = yaw;
    for (let j in dst) values[j] = j === "level" ? smoothAudioLevel(values[j], dst[j], dt) : T.MathUtils.lerp(values[j], dst[j], k);
    const env = (start, len) =>
      Math.max(0, Math.min(1, (t - start) * 3, (start + len - t) * 3));
    pose(m, t, {
      ...values,
      wave: env(started, 2.5),
      nod: env(lastNod, 1.7),
      smile: env(lastSmile, 2.3),
      present: env(lastPresent, 3.8),
      still: reduced.matches,
    });
    r.render(stage, cam);
    if (!canvas.dataset.ready) canvas.dataset.ready = "true";
  };
  frame = requestAnimationFrame(animate);
  return {
    update(next) {
      for (const key of Object.keys(dst)) if (Number.isFinite(next[key])) dst[key] = next[key];
    },
    view(v) {
      view = v;
    },
    rotate(angle) {
      destYaw = angle;
    },
    gesture(name) {
      if (name === "wave") started = t;
      if (name === "nod") lastNod = t;
      if (name === "smile") lastSmile = t;
      if (name === "present") lastPresent = t;
    },
    dispose() {
      cancelAnimationFrame(frame);
      ob.disconnect();
      io.disconnect();
      m.root.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
      r.dispose();
      r.forceContextLoss();
    },
  };
}
