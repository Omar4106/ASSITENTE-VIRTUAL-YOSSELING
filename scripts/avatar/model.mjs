import * as T from "three";
import { blinkAt, speechMouth, armGesture } from "./natural-motion.mjs";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
const { PI, sin, cos, abs, exp, sqrt, min, max, pow } = Math,
  TAU = 2 * PI;
const smooth = (x) => ((x = min(1, max(0, x))), x * x * (3 - 2 * x));
const vec = (...p) => new T.Vector3(...p),
  C = (x) => new T.Color(x);
const makeMat = (color, roughness = 0.82, metalness = 0, extra = {}) =>
  new T.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    side: T.DoubleSide,
    ...extra,
  });
const linear = (a, b, t) => a + (b - a) * t;
function sample(rows, y) {
  let i = 0;
  while (i < rows.length - 2 && y > rows[i + 1][0]) i++;
  let a = rows[i],
    b = rows[i + 1],
    p = rows[max(i - 1, 0)],
    n = rows[min(i + 2, rows.length - 1)],
    h = b[0] - a[0],
    t = max(0, min(1, (y - a[0]) / h));
  return Array.from(
    { length: 5 },
    (_, j) =>
      linear(a[j] ?? 0, b[j] ?? 0, smooth(t)) +
      h *
        t *
        (1 - t) *
        (((1 - t) * ((b[j] ?? 0) - (p[j] ?? 0))) / (b[0] - p[0]) -
          (t * ((n[j] ?? 0) - (a[j] ?? 0))) / (n[0] - a[0])),
  );
}
function group(parent, name, x = 0, y = 0, z = 0) {
  let o = new T.Group();
  o.name = name;
  parent.add(o);
  o.position.set(x, y, z);
  return o;
}
function mesh(parent, g, m, x = 0, y = 0, z = 0) {
  let b = new T.Mesh(g, m);
  b.position.set(x, y, z);
  parent.add(b);
  return b;
}
function oval(p, m, x, y, z, w, h, d, N = 16) {
  let o = mesh(p, new T.SphereGeometry(1, N, max(8, (N / 2) | 0)), m, x, y, z);
  o.scale.set(w, h, d);
  return o;
}
function hoop(p, m, x, y, z, r, t) {
  return mesh(p, new T.TorusGeometry(r, t, 7, 36), m, x, y, z);
}
function line(p, m, points, r, n = 22) {
  return mesh(
    p,
    new T.TubeGeometry(
      new T.CatmullRomCurve3(points.map((a) => vec(...a))),
      n,
      r,
      6,
    ),
    m,
  );
}
function surface(p, m, n, l, fn, tint, flip = false, wrap = false) {
  let pos = [],
    idx = [],
    cols = [];
  for (let j = 0; j <= l; j++)
    for (let i = 0; i <= n; i++) {
      let u = i / n,
        v = j / l,
        a = fn(u, v),
        k = pos.length / 3;
      pos.push(...a);
      if (tint) cols.push(...tint(...a, u, v).toArray());
      if (i && j) idx.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
    }
  if (flip) idx.reverse();
  let g = new T.BufferGeometry();
  g.setIndex(idx);
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  if (tint) g.setAttribute("color", new T.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals();
  if (wrap)
    for (let j = 0; j <= l; j++) {
      let a = j * (n + 1),
        b = a + n,
        N = g.attributes.normal,
        s = vec()
          .fromBufferAttribute(N, a)
          .add(vec().fromBufferAttribute(N, b))
          .normalize();
      N.setXYZ(a, ...s.toArray());
      N.setXYZ(b, ...s.toArray());
    }
  return mesh(p, g, m);
}
function shell(p, m, rows, fn, n = 48, h = 38, col) {
  return surface(
    p,
    m,
    n,
    h,
    (u, v) => {
      let a = TAU * (u - 0.5),
        y = linear(rows[0][0], rows.at(-1)[0], v),
        [, w, d, z = 0, c = 0] = sample(rows, y);
      let point = [c + w * sin(a), y, z + d * cos(a)];
      return fn ? fn(point, a, v) : point;
    },
    col,
    false,
    true,
  );
}
function bake(p) {
  let byMat = new Map();
  for (let o of [...p.children])
    if (o.isMesh && !o.name) {
      let m = o.material;
      if (!byMat.has(m)) byMat.set(m, []);
      o.updateMatrix();
      let geo = o.geometry.clone().applyMatrix4(o.matrix);
      geo.deleteAttribute("uv");
      byMat.get(m).push(geo);
      p.remove(o);
      o.geometry.dispose();
    }
  for (let [mat, arr] of byMat) mesh(p, mergeGeometries(arr), mat);
}
const headRows = [
  [0, 0.018, 0.023, 0.242],
  [0.027, 0.121, 0.137, 0.183],
  [0.092, 0.236, 0.25, 0.111],
  [0.18, 0.32, 0.336, 0.04],
  [0.3, 0.388, 0.392, -0.004],
  [0.43, 0.432, 0.427, -0.024],
  [0.55, 0.449, 0.447, -0.036],
  [0.73, 0.447, 0.461, -0.045],
  [0.88, 0.402, 0.416, -0.061],
  [1.03, 0.258, 0.268, -0.077],
  [1.105, 0.005, 0.005, -0.07],
];
const gauss = (x, y, a, b, w, h) =>
  exp(-(((x - a) / w) ** 2 + ((y - b) / h) ** 2));
function nose(x, y) {
  x = abs(x);
  return (
    0.054 * gauss(x, y, 0, 0.43, 0.057, 0.146) +
    0.079 * gauss(x, y, 0, 0.339, 0.068, 0.055) +
    0.028 * gauss(x, y, 0.068, 0.317, 0.041, 0.032) +
    0.018 * gauss(x, y, 0.239, 0.364, 0.117, 0.085) -
    0.023 * gauss(x, y, 0.184, 0.51, 0.135, 0.076) +
    0.017 * gauss(x, y, 0, 0.195, 0.153, 0.066)
  );
}
function faceZ(x, y) {
  let [, w, d, z] = sample(headRows, y);
  return z + d * pow(max(0, 1 - (x / w) ** 2.35), 0.48) + nose(x, y);
}
function portrait(h, skin, gold, ink, highlight) {
  const painted = makeMat(0xffffff, 0.77, 0, { vertexColors: true });
  shell(
    h,
    painted,
    headRows,
    ([x, y, z], a) => {
      if (cos(a) > 0) z = faceZ(abs(x), y);
      return [x, y, z];
    },
    88,
    68,
    (x, y, z) => {
      let c = C(0xa55f44),
        u = abs(x);
      if (z < 0.1) return c;
      c.lerp(C(0xcc805c), 0.52 * gauss(u, y, 0, 0.467, 0.29, 0.39))
        .lerp(C(0xcb5552), 0.55 * gauss(u, y, 0.267, 0.371, 0.12, 0.063))
        .lerp(C(0x672e31), 0.53 * gauss(u, y, 0.202, 0.559, 0.15, 0.04))
        .lerp(C(0x713835), 0.53 * gauss(u, y, 0, 0.3, 0.115, 0.023))
        .lerp(C(0xf7b688), 0.35 * gauss(u, y, 0.018, 0.365, 0.025, 0.022))
        .lerp(C(0x6d352a), 0.55 * smooth((y - 0.69) / 0.245));
      return c;
    },
  );
  let lid = makeMat(0x602e2d),
    brow = makeMat(0x231620),
    liner = makeMat(0x180f1a),
    tear = makeMat(0xf4aa80);
  for (let s of [-1, 1]) {
    let ear = oval(h, skin, s * 0.421, 0.363, -0.015, 0.087, 0.124, 0.065);
    ear.rotation.z = -s * 0.24;
    oval(h, lid, s * 0.448, 0.363, 0.034, 0.045, 0.078, 0.018);
    oval(h, skin, s * 0.428, 0.337, 0.045, 0.033, 0.045, 0.021);
    oval(h, gold, s * 0.446, 0.273, 0.055, 0.022, 0.022, 0.022);
    let e = hoop(h, gold, s * 0.454, 0.179, 0.04, 0.089, 0.009);
    e.rotation.y = s * 0.77;
    e.scale.y = 1.15;
    oval(h, gold, s * 0.453, 0.074, 0.04, 0.014, 0.018, 0.014);
    let eye = group(h, "Ojo" + (s > 0 ? "I" : "D"), 0, 0.483, 0);
    let f = (x, y, z = 0) => [s * x, y - 0.483, faceZ(x, y) + z];
    const curve = (t) => max(0, sin(PI * t)) ** 0.73;
    const base = (t) => 0.467 + 0.025 * t;
    const top = (t) => base(t) + 0.068 * curve(t);
    const low = (t) => base(t) - 0.045 * curve(t);
    const X = (t) => 0.069 + 0.248 * t;
    const depth = (x, y) =>
      0.011 +
      0.021 *
        max(0, 1 - ((x - 0.193) / 0.127) ** 2 - ((y - 0.484) / 0.096) ** 2);
    surface(
      eye,
      painted,
      40,
      12,
      (t, v) => {
        let y = linear(low(t), top(t), v);
        return f(X(t), y, depth(X(t), y));
      },
      (x, y, z, u, v) =>
        C(0xfff5ec).lerp(C(0xb48c99), 0.68 * pow(v, 4) + 0.28 * (1 - curve(u))),
      s < 0,
    );
    const irisX = 0.185,
      irisY = 0.486;
    surface(
      eye,
      painted,
      42,
      20,
      (u, v) => {
        let x = irisX + 0.061 * (u * 2 - 1),
          t = (x - 0.069) / 0.248,
          dy = 0.061 * sqrt(max(0, 1 - (u * 2 - 1) ** 2)),
          y = linear(
            max(low(t) + 0.001, irisY - dy),
            min(top(t), irisY + dy),
            v,
          );
        return f(x, y, depth(x, y) + 0.002);
      },
      (x, y) => {
        let r = Math.hypot(
          (abs(x) - irisX) / 0.061,
          (y + 0.483 - irisY) / 0.061,
        );
        return C(0x301822)
          .lerp(C(0xb66a31), smooth((0.03 - y) * 12) * 0.94)
          .lerp(
            C(0x180e19),
            max(smooth((r - 0.8) / 0.15), 1 - smooth((r - 0.48) / 0.07)),
          );
      },
      s < 0,
    );
    for (let [dx, dy, r] of [
      [-0.021, 0.024, 0.014],
      [0.026, -0.017, 0.006],
      [-0.035, 0.009, 0.004],
    ]) {
      let x = irisX + s * dx,
        y = irisY + dy;
      oval(eye, highlight, ...f(x, y, depth(x, y) + 0.005), r, r, 0.005, 12);
    }
    const strip = (parent, m, fn, width, z, tend = 1) =>
      surface(
        parent,
        m,
        25,
        2,
        (u, v) => {
          let t = u * tend,
            [x, y] = fn(t);
          y += width(t, u) * v;
          let point = f(x, y, z);
          if (parent !== eye) point[1] += 0.483 - parent.position.y;
          return point;
        },
        null,
        s < 0,
      );
    strip(
      eye,
      liner,
      (t) => [
        X(t),
        t < 1 ? top(t) - 0.005 * curve(t) : base(1) + (t - 1) * 0.23,
      ],
      (t, u) =>
        0.002 +
        0.017 * sin(u * PI) ** 0.63 +
        0.013 * gauss(u, 0, 0.86, 0, 0.15, 1),
      0.03,
      1.124,
    );
    for (let i = 0; i < 3; i++)
      strip(
        eye,
        liner,
        (t) => [
          X(0.824 + i * 0.052) + t * 0.044,
          top(0.824 + i * 0.052) + t * (0.031 - i * 0.006),
        ],
        (t) => 0.014 * (1 - t),
        0.033,
      );
    strip(
      eye,
      lid,
      (t) => [X(t), low(t) - 0.004 * curve(t)],
      (t) => 0.006 * curve(t),
      0.017,
    );
    strip(
      eye,
      liner,
      (t) => [X(0.66 + 0.34 * t), low(0.66 + 0.34 * t)],
      (t) => 0.006 * t,
      0.019,
    );
    strip(
      eye,
      lid,
      (t) => [X(t), top(t) + 0.033 * curve(t) + 0.008],
      (t) => 0.005 * curve(t),
      0.009,
    );
    strip(
      eye,
      tear,
      (t) => [X(0.25 + t * 0.39), low(0.25 + t * 0.39) - 0.018],
      (t) => 0.004 * sin(PI * t),
      0.009,
    );
    let b = group(h, "Ceja" + (s > 0 ? "I" : "D"));
    strip(
      b,
      brow,
      (t) => [
        0.071 + 0.27 * t,
        0.601 +
          0.043 * sin(t * 2.95) -
          0.014 * t +
          0.003 * sin(t * PI * 3 - PI * 0.9),
      ],
      (t) => 0.033 * pow(sin(PI * t), 0.4) * (1.28 - 0.91 * t),
      0.016,
    );
    const nostril = oval(
      h,
      lid,
      0.059 * s,
      0.315,
      faceZ(0.059, 0.315) + 0.002,
      0.023,
      0.007,
      0.005,
      12,
    );
    nostril.rotation.y = s * 0.47;
    nostril.rotation.z = s * 0.22;
  }
  const mouth = group(h, "Sonrisa", 0, 0.19, 0);
  // Deformación del labio y de la cavidad, con dientes separados.
  function lip(name, m, fn) {
    let obj = surface(mouth, m, 46, 6, (u, v) => fn(u, v, 0));
    obj.name = name;
    const points = [];
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= 46; i++) points.push(...fn(i / 46, j / 6, 1));
    obj.geometry.morphAttributes.position = [
      new T.Float32BufferAttribute(points, 3),
    ];
    obj.updateMorphTargets();
    obj.morphTargetDictionary = { Hablar: 0 };
  }
  function pt(u, v, a, kind) {
    let t = u * 2 - 1,
      k = 1 - t * t,
      x = t * (0.156 - 0.036 * a),
      up = 0.196 + 0.032 * t * t + 0.005 * a,
      down = up - (0.039 + 0.055 * a) * k,
      y = 0,
      d = 0.018;
    if (kind === 0) y = linear(down, up, v);
    if (kind === 1) {
      y = linear(up - (0.03 + 0.003 * a) * k, up, v);
      d = 0.021;
    }
    if (kind === 2) {
      y = up + v * (0.031 + 0.01 * gauss(abs(t), 0, 0.27, 0, 0.16, 1)) * k;
      d += 0.006 + sin(v * PI) * 0.009;
    }
    if (kind === 3) {
      y = down - v * 0.035 * k;
      d += 0.005 + sin(v * PI) * 0.011;
    }
    if (kind === 4) {
      y = down - (0.013 + v * 0.004) * k;
      d = 0.036;
    }
    return [x, y - 0.19, faceZ(abs(x), y) + d * k + 0.005];
  }
  [0x4c1a26, 0xfff9f0, 0x803a43, 0xc76166, 0xffb199].forEach((c, i) =>
    lip(
      ["Boca", "Dientes", "LabioSuperior", "LabioInferior", "Brillo"][i],
      makeMat(c, 0.68),
      (u, v, a) => pt(i === 4 ? 0.35 + u * 0.29 : u, v, a, i),
    ),
  );
  oval(
    h,
    ink,
    0.209,
    0.238,
    faceZ(0.209, 0.238) + 0.002,
    0.006,
    0.006,
    0.004,
    8,
  );
  bake(h);
}
function afro(head) {
  let seed = 8822;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  const hair = group(head, "Afro"),
    m = makeMat(0xffffff, 0.99, 0, { vertexColors: true });
  function noise(x, y, z) {
    let w = 0,
      f = 9;
    for (let i = 0; i < 5; i++, f *= 2.1)
      w +=
        (sin(f * (x + z * 0.7) + 1) * sin(f * (y + 0.28 * z) + 3) +
          cos(f * (y + x * 0.7) + 1) * cos(f * (z + 0.46 * x) + 2)) *
        0.025 *
        pow(0.66, i);
    return w;
  }
  function cap(u, v) {
    let a = TAU * u,
      s = sin(PI * v),
      x = s * sin(a),
      y = -cos(PI * v),
      z = s * cos(a);
    let dent = smooth((z + 0.02) / 0.67) * smooth((0.36 - y) / 0.82),
      w = noise(x, y, z) + 0.045 * (rand() - 0.5);
    return [
      x * (0.812 + w) + 0.034 * y,
      y * (0.749 + w) + 0.852 + dent * 0.119,
      z * (0.735 + w) - 0.175 - dent * 0.317,
    ];
  }
  const shade = (x, y, z) =>
    C(0x0b0911)
      .lerp(
        C(0x2a2230),
        0.19 + 0.25 * y + 0.16 * sin(18 * x + 9 * y) * sin(z * 18 - 11 * y),
      )
      .multiplyScalar(0.6 + 0.86 * rand());
  surface(hair, m, 184, 116, cap, shade, false, true);
  // Geometría rizada en mechones, con volumen también de perfil.
  for (let i = 0; i < 720; i++) {
    let a = i * 0.61803398875,
      v = Math.acos(1 - (2 * (i + 0.5)) / 720) / PI,
      d = vec(...cap(a, v));
    const g = new T.IcosahedronGeometry(0.016 + rand() * 0.024, 0),
      pos = g.attributes.position;
    let c = [],
      tint = shade(...d.toArray()).multiplyScalar(0.65 + rand() * 0.68);
    for (let j = 0; j < pos.count; j++) c.push(...tint.toArray());
    g.setAttribute("color", new T.Float32BufferAttribute(c, 3));
    g.setIndex(Array.from({ length: pos.count }, (_, j) => j));
    let o = mesh(hair, g, m, ...d.toArray());
    o.rotation.set(rand() * 6, rand() * 6, rand() * 6);
    for (let j = 0; j < pos.count; j++) {
      let unit = vec().fromBufferAttribute(pos, j).normalize();
      g.attributes.normal.setXYZ(j, ...unit.toArray());
    }
  }
  bake(hair);
}
function arm(chest, s, skin, gold) {
  let name = s > 0 ? "I" : "D",
    arm = group(chest, "Brazo" + name, s * 0.53, 1.016, 0),
    fore = group(arm, "Codo" + name, 0, -0.812, 0),
    hand = group(fore, "Mano" + name, 0, -0.736, 0);
  shell(
    arm,
    skin,
    [
      [-0.912, 0.017, 0.02],
      [-0.884, 0.073, 0.079],
      [-0.818, 0.106, 0.119],
      [-0.64, 0.119, 0.127],
      [-0.36, 0.151, 0.151],
      [-0.09, 0.164, 0.18],
      [0.04, 0.147, 0.16],
      [0.121, 0.083, 0.089],
      [0.14, 0.004, 0.004],
    ],
    undefined,
    26,
    30,
  );
  shell(
    fore,
    skin,
    [
      [-0.785, 0.037, 0.041],
      [-0.727, 0.074, 0.076],
      [-0.578, 0.078, 0.089],
      [-0.24, 0.116, 0.125],
      [-0.1, 0.119, 0.128],
      [0.01, 0.105, 0.108],
      [0.081, 0.06, 0.06],
      [0.1, 0.015, 0.015],
    ],
    undefined,
    24,
    28,
  );
  for (let i = 0; i < (s > 0 ? 2 : 3); i++) {
    let band = hoop(
      fore,
      s > 0 ? makeMat(0xc32137) : gold,
      0,
      -0.638 - i * 0.029,
      0,
      0.089,
      0.009,
    );
    band.rotation.x = PI / 2 + i * 0.085;
    band.rotation.y = i * 0.1;
  }
  let palm = oval(hand, skin, 0, -0.106, 0, 0.108, 0.148, 0.055);
  palm.rotation.z = 0.04 * s;
  for (let i = 0; i < 4; i++) {
    let x = s * (i - 1.5) * 0.051,
      L = [0.163, 0.189, 0.176, 0.137][i];
    let f = group(hand, "Dedo" + name + i, x, -0.193 + abs(i - 1.4) * 0.008, 0);
    f.rotation.z = s * (i - 1.5) * 0.105;
    oval(f, skin, 0, -L * 0.46, 0.008, 0.024, L * 0.61, 0.026, 12);
    oval(f, makeMat(0xf5b0a3), 0, -L * 0.9, -0.014, 0.016, 0.022, 0.006, 10);
    if (i === 2 && s < 0)
      hoop(f, gold, 0, -0.059, 0.009, 0.026, 0.005).rotation.x = PI / 2;
  }
  let thumb = oval(hand, skin, -s * 0.097, -0.128, 0.019, 0.04, 0.108, 0.043);
  thumb.rotation.z = -s * 0.56;
  bake(arm);
  bake(fore);
  bake(hand);
  return { arm, fore, hand };
}
export function model() {
  const root = new T.Group();
  root.name = "Yosseling";
  const skin = makeMat(0xa55f44, 0.74),
    gold = makeMat(0xf7c16a, 0.32, 0.35),
    glint = makeMat(0xffe4a3, 0.37, 0.21),
    ink = makeMat(0x241621),
    shine = new T.MeshBasicMaterial({ color: 0xfffdf7 }),
    black = makeMat(0x202131, 0.73),
    seam = makeMat(0x343240),
    silk = makeMat(0x2b2a3a, 0.58),
    heel = makeMat(0x161420, 0.29);
  const chest = group(root, "Torso", 0, 3.58, 0),
    head = group(chest, "Cabeza", 0, 1.445, 0.046);
  portrait(head, skin, gold, ink, shine);
  afro(head);
  shell(chest, skin, [
    [0.55, 0.41, 0.24, 0.05],
    [0.8, 0.576, 0.273, 0.029],
    [1.006, 0.601, 0.218],
    [1.104, 0.521, 0.19],
    [1.163, 0.338, 0.165],
    [1.235, 0.187, 0.155],
    [1.42, 0.158, 0.151],
    [1.63, 0.19, 0.18],
    [1.69, 0.22, 0.19],
  ]);
  const top = [
    [0, 0.417, 0.284],
    [0.114, 0.428, 0.283],
    [0.334, 0.477, 0.3, 0.016],
    [0.57, 0.537, 0.354, 0.044],
    [0.755, 0.562, 0.337, 0.042],
    [0.96, 0.575, 0.261, 0.01],
    [1.106, 0.525, 0.211],
    [1.174, 0.335, 0.183],
    [1.21, 0.217, 0.165],
  ];
  function bodice(a, t) {
    let vneck = 0.676 + 0.502 * min(1, abs(sin(a)) / 0.685),
      y = t * (cos(a) > 0.0 ? vneck : 1.13),
      [, w, d, z = 0] = sample(top, y),
      fold =
        0.011 * (0.45 + 0.7 * (1 - t)) * cos(16 * a + y * 1.7) +
        0.006 * sin(23 * a + 1.4 * y);
    return [(w + fold) * sin(a), y, z + (d + fold) * cos(a)];
  }
  surface(
    chest,
    black,
    112,
    52,
    (u, v) => bodice((u - 0.5) * TAU, v),
    null,
    false,
    true,
  );
  for (let s of [-1, 1]) {
    line(
      chest,
      silk,
      Array.from({ length: 28 }, (_, i) => bodice(s * i * 0.029, 1)),
      0.017,
    );
    for (let k = 0; k < 2; k++)
      line(
        chest,
        silk,
        Array.from({ length: 22 }, (_, i) =>
          bodice(s * (0.756 + 0.073 * k - (i / 21) ** 1.26 * 0.46), 1 - i / 26),
        ),
        0.009,
      );
  }
  line(
    chest,
    gold,
    [
      [-0.19, 1.246, 0.058],
      [-0.183, 1.17, 0.128],
      [-0.14, 1.084, 0.192],
      [0, 0.94, 0.268],
      [0.14, 1.084, 0.192],
      [0.183, 1.17, 0.128],
      [0.19, 1.246, 0.058],
    ],
    0.0055,
  );
  let pendant = mesh(
    chest,
    new T.OctahedronGeometry(0.041),
    glint,
    0,
    0.899,
    0.29,
  );
  pendant.scale.set(0.72, 1.16, 0.42);
  shell(root, black, [
    [2.86, 0.105, 0.02],
    [2.94, 0.393, 0.137],
    [3.05, 0.54, 0.275],
    [3.2, 0.555, 0.328, -0.01],
    [3.37, 0.53, 0.32],
    [3.6, 0.432, 0.276],
    [3.68, 0.412, 0.25],
  ]);
  shell(
    root,
    gold,
    [
      [3.473, 0.474, 0.33],
      [3.515, 0.467, 0.321],
      [3.622, 0.459, 0.314],
      [3.666, 0.464, 0.318],
    ],
    undefined,
    60,
    8,
  );
  for (let s of [-1, 1]) {
    let cx = s * 0.098;
    for (let j = 0; j < 16; j++) {
      let a = (j * TAU) / 16;
      let petal = oval(
        root,
        j % 2 ? gold : glint,
        cx + 0.054 * sin(a),
        3.579 + 0.058 * cos(a),
        0.333,
        0.022,
        0.061,
        0.014,
        12,
      );
      petal.rotation.z = -a;
    }
    oval(root, gold, cx, 3.579, 0.347, 0.032, 0.032, 0.024, 16);
    let leg = group(
      root,
      "Pierna" + (s > 0 ? "I" : "D"),
      s * 0.267,
      0,
      s > 0 ? -0.062 : 0.062,
    );
    shell(
      leg,
      black,
      [
        [0.305, 0.251, 0.24, 0.014],
        [0.339, 0.252, 0.243, 0.01],
        [1.27, 0.232, 0.214, 0.032],
        [1.69, 0.223, 0.218, 0.054],
        [2.27, 0.254, 0.254, 0],
        [2.858, 0.285, 0.3, s * 0.062],
        [3.115, 0.285, 0.321, s * 0.062, -s * 0.008],
        [3.4, 0.253, 0.239, s * 0.062, -s * 0.04],
        [3.53, 0.188, 0.206, s * 0.09, -s * 0.054],
      ],
      ([x, y, z], a) => {
        let f = 0.011 * cos(7 * a + 0.49 * y) + 0.006 * sin(12 * a + 0.47 * y);
        return [
          x + f * sin(a),
          y + 0.025 * sin(3 * a) * max(0, 1 - y),
          z + f * cos(a),
        ];
      },
      50,
      54,
    );
    line(
      leg,
      seam,
      [
        [0.012, 0.348, 0.275],
        [0, 1.1, 0.268],
        [0, 1.72, 0.28],
        [0, 2.29, 0.266],
        [-s * 0.02, 2.74, 0.3 + s * 0.061],
      ],
      0.006,
    );
    oval(leg, skin, 0, 0.31, 0.02, 0.103, 0.23, 0.118);
    oval(leg, skin, 0, 0.169, 0.102, 0.128, 0.102, 0.23).rotation.x = 0.42;
    let shoe = oval(leg, heel, 0, 0.11, 0.159, 0.148, 0.094, 0.327);
    shoe.rotation.x = 0.188;
    oval(leg, heel, 0, 0.172, -0.03, 0.127, 0.113, 0.139);
    mesh(
      leg,
      new T.CylinderGeometry(0.044, 0.023, 0.15, 14),
      heel,
      0,
      0.075,
      -0.088,
    );
    bake(leg);
  }
  let arms = [arm(chest, -1, skin, gold), arm(chest, 1, skin, gold)];
  bake(root);
  bake(chest);
  let links = {};
  root.traverse((o) => {
    if (o.name) links[o.name] = o;
  });
  return { root, chest, head, arms, links };
}
// La vista interactiva y la exportación GLB comparten las mismas curvas.
export function pose(
  m,
  t,
  {
    wave = 0,
    talk = 0,
    listen = 0,
    think = 0,
    level = 0.65,
    lookX = 0,
    lookY = 0,
    nod = 0,
    smile = 0,
    present = 0,
    still = false,
  } = {},
) {
  const { head, chest, arms, links } = m;
  let breath = still ? 0 : sin(t * 2.3),
    sway = still ? 0 : sin(t * 1.32),
    beat = sin(t * 4.8),
    blink = blinkAt(t, still);
  chest.rotation.set(
    0.028 * listen - 0.025 * talk,
    0.034 * sway + 0.091 * wave + 0.055 * think,
    0.017 * sway - 0.033 * wave,
  );
  chest.scale.y = 1 + 0.004 * breath;
  head.rotation.set(
    0.095 * listen +
      0.092 * nod * beat +
      0.025 * talk * (0.35 + 0.65 * level) * sin(t * 5.4) -
      0.12 * think +
      0.015 * breath +
      0.135 * lookY,
    0.24 * lookX + 0.2 * think - 0.07 * wave + 0.032 * sway + 0.08 * present,
    0.075 * wave -
      0.106 * listen -
      0.077 * think +
      0.055 * smile -
      0.028 * sway,
    "YXZ",
  );
  links.Afro.rotation.z = 0.009 * breath + 0.016 * wave * beat;
  for (let side of ["D", "I"]) {
    links["Ojo" + side].scale.y =
      (1 - 0.94 * blink) * (1 - 0.125 * smile - 0.062 * wave);
    links["Ceja" + side].position.y =
      0.017 * listen +
      0.019 * wave +
      0.01 * talk * beat +
      (side === "I" ? 0.034 : -0.018) * think;
  }
  const open = speechMouth(t, talk, level);
  links.Sonrisa.scale.x = 1 + 0.097 * smile + 0.056 * wave;
  for (let lip of links.Sonrisa.children) lip.morphTargetInfluences[0] = open;
  for (let [i, { arm, fore, hand }] of arms.entries()) {
    let s = i ? 1 : -1,
      w = i ? 0 : wave,
      g = armGesture(t, i, talk, level, present, still) * (1 - w);
    arm.rotation.set(
      0.08 - 0.19 * w + 0.06 * g,
      0,
      s * (0.202 + 0.019 * sway * s + 0.755 * w + 0.22 * g),
      "ZXY",
    );
    fore.rotation.set(
      -0.268 - 0.08 * breath + 0.051 * w - 1.22 * g,
      0,
      s * (-0.21 + 2.25 * w + 0.05 * g),
      "ZXY",
    );
    hand.rotation.set(
      -0.06 + 0.116 * w + 0.27 * g,
      s * (1.03 * (1 - w) - 0.34 * g),
      s * (0.054 + sway * 0.03 + w * (0.178 + 0.37 * sin(t * 8)) - 0.39 * g),
      "ZXY",
    );
    for (let [j, f] of hand.children
      .filter((o) => o.name.startsWith("Dedo"))
      .entries()) {
      f.rotation.x = -(1 - w) * (0.19 + j * 0.066);
      f.rotation.z = s * (j - 1.5) * (0.048 + 0.126 * w);
    }
  }
}
