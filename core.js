// 측정 계산. 화면과 무관해서 node로 시험한다. 좌표는 사진 픽셀, 길이는 mm.
export const REFS = { card: [85.6, 53.98], a4: [297, 210], letter: [279.4, 215.9] };
const CLICK = 1;  // 손으로 점을 찍을 때의 흔들림(픽셀)

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const len = a => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = len(a); return a.map(v => v / n); };
const mul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const T = A => A[0].map((_, j) => A.map(r => r[j]));

function solve(A, b) {  // 가우스 소거
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function rotation(w) {  // 회전 벡터 -> 행렬
  const a = len(w);
  if (a < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = w.map(v => v / a), c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
          [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
          [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
}

// 사진 px -> 왜곡을 없앤 정규 좌표
export function normalize([x, y], cam) {
  const X = (x - cam.cx) / cam.f, Y = (y - cam.cy) / cam.f;
  let u = X, v = Y;
  for (let i = 0; i < 8; i++) {
    const r = u * u + v * v, d = 1 + r * (cam.k1 + r * cam.k2);
    u = X / d; v = Y / d;
  }
  return [u, v];
}

const project = (P, R, t) => {
  const p = R.map((r, i) => dot(r, P) + t[i]);
  return [p[0] / p[2], p[1] / p[2]];
};

function refine(ref, seen, R, t) {  // 재투영 오차를 줄인다(Levenberg-Marquardt)
  const res = (R, t) => ref.flatMap((p, i) => sub(project([...p, 0], R, t), seen[i]));
  let e = res(R, t), cost = dot(e, e), lam = 1e-4;
  const move = d => [mul(rotation(d.slice(0, 3)), R), t.map((v, i) => v + d[i + 3])];
  for (let it = 0; it < 25; it++) {
    const J = [0, 1, 2, 3, 4, 5].map(k => {
      const h = k < 3 ? 1e-6 : 1e-6 * len(t), d = [0, 0, 0, 0, 0, 0];
      d[k] = h;
      return res(...move(d)).map((v, i) => (v - e[i]) / h);
    });
    const A = J.map((a, i) => J.map((b, j) => dot(a, b) * (i === j ? 1 + lam : 1)));
    const step = solve(A, J.map(a => -dot(a, e)));
    if (!step) break;
    const [R2, t2] = move(step), e2 = res(R2, t2), c2 = dot(e2, e2);
    if (c2 < cost) {
      const done = cost - c2 < 1e-9 * cost;
      R = R2; t = t2; e = e2; cost = c2; lam /= 10;
      if (done) break;
    } else if ((lam *= 10) > 1e8) break;
  }
  return { R, t, cost };
}

function pose(ref, seen) {  // 네 점으로 기준의 위치와 기울기를 구한다
  const A = [], b = [], s = len(ref[0]);
  ref.forEach(([x, y], i) => {
    const [u, v] = seen[i]; x /= s; y /= s;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(u, v);
  });
  const h = solve(A, b);
  if (!h) return null;
  let a = [h[0] / s, h[3] / s, h[6] / s], c = [h[1] / s, h[4] / s, h[7] / s], t = [h[2], h[5], 1];
  const k = 2 / (len(a) + len(c));
  t = t.map(v => v * k);
  const x = unit(a), z = unit(cross(x, c)), R = T([x, cross(z, x), z]);
  // 평평한 물체는 기울기가 반대인 답도 비슷하게 맞을 수 있어 둘 다 풀고 더 잘 맞는 쪽을 쓴다
  const flip = mul(mul(rotation(unit(t).map(v => v * Math.PI)), R), [[-1, 0, 0], [0, -1, 0], [0, 0, 1]]);
  return [R, flip].map(r => refine(ref, seen, r, t)).filter(p => p.t[2] > 0).sort((p, q) => p.cost - q.cost)[0] || null;
}

function onPlane([u, v], { R, t }, lift) {  // 시선과 물체 면이 만나는 점. lift: 기준보다 카메라 쪽으로 높은 mm
  const n = R.map(r => r[2]), toCam = -Math.sign(dot(n, t));
  const o = t.map((v, i) => v + n[i] * toCam * lift), ray = [u, v, 1], down = dot(n, ray);
  const k = dot(n, o) / down;
  if (!(k > 0)) return null;  // 지평선 너머
  const p = ray.map((v, i) => v * k - o[i]);
  return [dot(R.map(r => r[0]), p), dot(R.map(r => r[1]), p)];
}

function sizes(p, open) {  // 변마다의 길이와, 맨 끝에 면적(open이면 이어진 길이의 합)
  const n = p.map((_, i) => p[(i + 1) % p.length]);
  if (open) { const s = p.slice(1).map((q, i) => len(sub(q, p[i]))); return [...s, s.reduce((a, b) => a + b)]; }
  return [...p.map((q, i) => len(sub(n[i], q))), Math.abs(p.reduce((s, q, i) => s + q[0] * n[i][1] - q[1] * n[i][0], 0)) / 2];
}

export function crosses(p) {  // 변끼리 엇갈리는지
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < p.length; i++) for (let j = i + 2; j < p.length; j++) {
    if ((j + 1) % p.length === i) continue;
    const [a, b, c, d] = [p[i], p[i + 1], p[j], p[(j + 1) % p.length]];
    if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
  }
  return false;
}

function randn(seed) {  // 결과가 매번 같도록 고정된 난수
  const u = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

const box = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];

/** 네 모서리가 기준의 비율·원근과 어긋난 정도(변 길이에 대한 비율). 0이면 꼭 맞는다. */
export function misfit(corners, [w, h], cam) {
  const seen = corners.map(q => normalize(q, cam)), fits = [box(w, h), box(h, w)].map(s => pose(s, seen)).filter(Boolean);
  return fits.length ? Math.sqrt(Math.min(...fits.map(f => f.cost)) / 2) * cam.f / len(sub(corners[1], corners[0])) : 1;
}

/** 기준을 어느 쪽에서 얼마나 기울여 찍었는지. long: 긴 쪽 방향(왼쪽·오른쪽)에서 찍었으면 true */
export function stance(corners, [w, h], cam) {
  const seen = corners.map(q => normalize(q, cam));
  const best = [box(w, h), box(h, w)].map((s, i) => [pose(s, seen), i]).filter(f => f[0]).sort((a, b) => a[0].cost - b[0].cost)[0];
  if (!best) throw Error('notRef');
  const [{ R, t }, turned] = best, [x, y, z] = [0, 1, 2].map(k => Math.abs(dot(R.map(r => r[k]), t)));
  return { tilt: Math.atan2(Math.hypot(x, y), z) * 180 / Math.PI, long: turned ? y > x : x > y };
}

/** 카드를 여러 방향에서 찍은 모서리들로 렌즈를 구한다. f는 센서 긴 쪽에 대한 비율, err는 그 오차 비율 */
export function calibrate(shots, ref, cam) {
  const long = sensor(2 * cam.cx + 1, 2 * cam.cy + 1);
  const sse = f => shots.reduce((s, c) => s + 2 * (misfit(c, ref, { ...cam, f: f * long, k1: 0, k2: 0 }) * len(sub(c[1], c[0]))) ** 2, 0);
  let f = 0, low = Infinity;
  for (const step of [.02, .002, .0002]) {
    const mid = f, [a, b] = mid ? [mid - 10 * step, mid + 10 * step] : [.4, 1.4];
    for (let g = a; g <= b; g += step) { const e = sse(g); if (e < low) { low = e; f = g; } }
  }
  const h = .01 * f, bend = (sse(f + h) + sse(f - h) - 2 * low) / h ** 2, noise = Math.max(.3, Math.sqrt(low / (2 * shots.length - 1)));
  const err = Math.hypot(noise * Math.sqrt(2 / Math.max(bend, 1e-9)) / f, .015);  // .015: 가까이 초점을 맞출 때의 화각 변화와 왜곡
  if (!(err < .04) || (cam.source === 'exif' && Math.abs(f * long / cam.f - 1) > .12)) throw Error('badTest');
  return { f, k1: 0, k2: 0, err };
}

/** corners: 기준의 네 모서리, points: 물체 꼭짓점(click: 그 흔들림 px), ref: 기준의 [긴 쪽, 짧은 쪽], grip: 기준 모서리의 흔들림 px, open: 둘러싸지 않고 이어진 길이만 잰다(점 2개부터). 실패하면 Error(message = 안내문 이름). */
export function measure({ corners, points, ref, cam, lift = 0, click = CLICK, open = false, grip = .3 }) {
  if (points.length < (open ? 2 : 3)) throw Error('needPoints');
  if (!open && crosses(points)) throw Error('crossed');
  const [w, h] = ref;
  const run = (c, p, cam, shapes) => {
    const seen = c.map(q => normalize(q, cam));
    const best = shapes.map(s => ({ s, ...pose(s, seen) })).filter(b => b.R).sort((a, b) => a.cost - b.cost)[0];
    if (!best) return null;
    const flat = p.map(q => onPlane(normalize(q, cam), best, lift));
    return flat.every(Boolean) ? { ...best, value: sizes(flat, open) } : null;
  };
  const got = run(corners, points, cam, [box(w, h), box(h, w)]);  // 기준을 가로로 놓았는지 세로로 놓았는지
  if (!got) throw Error('tooSteep');
  const residual = Math.sqrt(got.cost / 2) * cam.f;
  if (residual > Math.max(3, 0.02 * len(sub(corners[1], corners[0])))) throw Error('notRef');
  // 점과 화각을 흔들어 결과가 얼마나 변하는지로 오차를 추정한다
  const rnd = randn(1), noise = Math.max(residual, grip), runs = [];
  const shake = (p, s) => p.map(q => q.map(v => v + s * rnd()));
  for (let i = 0; i < 150; i++) {
    const r = run(shake(corners, noise), shake(points, click), { ...cam, f: cam.f * (1 + cam.err * rnd()) }, [got.s]);
    if (r) runs.push(r.value);
  }
  if (runs.length < 100) throw Error('tooSteep');
  const error = got.value.map((v, i) => runs.map(r => Math.abs(r[i] - v)).sort((a, b) => a - b)[Math.floor(runs.length * .95)]);
  const whole = got.value[got.value.length - 1], off = error[error.length - 1];
  return { sides: got.value.slice(0, -1), sideErrors: error.slice(0, -1), ...(open ? { total: whole, totalError: off } : { area: whole, areaError: off }) };
}

/** 대충 찍은 네 점 근처의 테두리를 찾아 직선끼리 만나는 점을 돌려준다. gray(x0, y0, w, h)는 흑백 조각을 준다. */
export function findRef(gray, rough, wide = 0) {  // wide: 처음 찾는 폭(변 길이 비율). 둥근 모서리 위를 누르면 변이 멀어 넓게 찾는다
  if (rough.length !== 4 || crosses(rough)) throw Error('badCorners');
  let q = rough;
  for (const ratio of wide > 0.035 ? [wide, 0.035, 0.02] : [0.035, 0.02]) {
    const next = i => q[(i + 1) % 4], L = q.map((p, i) => len(sub(next(i), p)));
    if (Math.min(...L) < 40) throw Error('refSmall');
    const reach = Math.max(4, ratio * Math.max(...L)), m = Math.ceil(reach) + 4;
    const x0 = Math.floor(Math.min(...q.map(p => p[0]))) - m, y0 = Math.floor(Math.min(...q.map(p => p[1]))) - m;
    const W = Math.ceil(Math.max(...q.map(p => p[0]))) + m - x0, H = Math.ceil(Math.max(...q.map(p => p[1]))) + m - y0;
    const g = blur(gray(x0, y0, W, H), W, H);
    const at = (x, y) => {
      x = Math.min(Math.max(x - x0, 0), W - 1.001); y = Math.min(Math.max(y - y0, 0), H - 1.001);
      const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = j * W + i;
      return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + W] * (1 - a) + g[k + W + 1] * a) * b;
    };
    const lines = q.map((a, i) => {
      const b = next(i), d = unit(sub(b, a)), n = [-d[1], d[0]], pts = [];
      for (let s = 0; s < 80; s++) {
        const f = 0.12 + 0.76 * s / 79, base = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
        const steps = [], val = [];
        for (let o = -reach; o <= reach + .01; o += .25) { steps.push(o); val.push(at(base[0] + o * n[0], base[1] + o * n[1])); }
        const slope = val.map((_, k) => Math.abs((val[Math.min(k + 1, val.length - 1)] - val[Math.max(k - 1, 0)]) / 2));
        const top = slope.indexOf(Math.max(...slope));
        if (slope[top] < .5) continue;
        let sw = 0, so = 0;  // 무게중심으로 픽셀보다 세밀하게
        slope.forEach((v, k) => { if (Math.abs(steps[k] - steps[top]) <= 2) { sw += v; so += v * steps[k]; } });
        pts.push([base[0] + so / sw * n[0], base[1] + so / sw * n[1]]);
      }
      let best = [];  // 무늬나 그림자에 걸린 점을 뺀다
      for (let i = 0; i < pts.length; i++) for (let j = i + 20; j < pts.length; j++) {
        const e = unit(sub(pts[j], pts[i]));
        const good = pts.filter(p => Math.abs((p[0] - pts[i][0]) * e[1] - (p[1] - pts[i][1]) * e[0]) < 1);
        if (good.length > best.length) best = good;
      }
      if (best.length < 48) throw Error('noEdge');
      const c = [0, 1].map(k => best.reduce((s, p) => s + p[k], 0) / best.length);
      let xx = 0, xy = 0, yy = 0;
      for (const p of best) { const [x, y] = sub(p, c); xx += x * x; xy += x * y; yy += y * y; }
      const th = Math.atan2(2 * xy, xx - yy) / 2;
      return cross([...c, 1], [c[0] + Math.cos(th), c[1] + Math.sin(th), 1]);
    });
    q = lines.map((l, i) => { const p = cross(lines[(i + 3) % 4], l); return [p[0] / p[2], p[1] / p[2]]; });
  }
  return q;
}

function blur(src, w, h) {
  const k = [.0545, .2442, .4026, .2442, .0545], pass = (a, step, n, count, stride) => {
    const out = new Float32Array(a.length);
    for (let r = 0; r < count; r++) for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += k[j + 2] * a[r * stride + Math.min(Math.max(i + j, 0), n - 1) * step];
      out[r * stride + i * step] = s;
    }
    return out;
  };
  return pass(pass(src, 1, w, h, w), w, h, w, 1);
}

/** JPEG의 촬영 정보에서 기종, 35mm 환산 초점거리, 디지털 확대 배율, 찍은 곳의 밝기(ev)를 읽는다. 없으면 {}. */
export function readExif(buf) {
  const d = new DataView(buf), out = {}, shot = {};
  try {
    let p = 2;
    if (d.getUint32(4) === 0x66747970) {  // HEIC('ftyp'): 'Exif\0\0' 바로 뒤에 II*나 MM*가 오는 곳을 찾는다
      for (p = 8; d.getUint32(p + 4) !== 0x45786966 || d.getUint16(p + 8) || ![0x49492A00, 0x4D4D002A].includes(d.getUint32(p + 10));) p++;
    } else {
      if (d.getUint16(0) !== 0xFFD8) return out;
      while (d.getUint16(p) !== 0xFFE1 || d.getUint32(p + 4) !== 0x45786966) {
        if (d.getUint8(p) !== 0xFF || d.getUint16(p) === 0xFFDA) return out;
        p += 2 + d.getUint16(p + 2);
      }
    }
    const base = p + 10, le = d.getUint16(base) === 0x4949;
    const u16 = o => d.getUint16(base + o, le), u32 = o => d.getUint32(base + o, le);
    const text = (o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = d.getUint8(base + o + i); if (!c) break; s += String.fromCharCode(c); } return s.trim(); };
    const read = o => {
      for (let i = 0, n = u16(o); i < n; i++) {
        const e = o + 2 + i * 12, tag = u16(e), count = u32(e + 4);
        if (tag === 0x110) out.model = text(count > 4 ? u32(e + 8) : e + 8, count);
        if (tag === 0xA405) out.f35 = u16(e + 8);
        if (tag === 0xA404) { const o = u32(e + 8), z = u32(o) / u32(o + 4); if (z > 0 && z < 1000) out.zoom = z; }
        if (tag === 0x829A || tag === 0x829D) { const o = u32(e + 8); shot[tag] = u32(o) / u32(o + 4); }  // 노출 시간, 조리개
        if (tag === 0x8827 || tag === 0x9209) shot[tag] = u16(e + 8);  // 감도, 플래시
        if (tag === 0x8769) read(u32(e + 8));
      }
    };
    read(u32(4));
    const ev = Math.log2(shot[0x829D] ** 2 / shot[0x829A] * 100 / shot[0x8827]);
    if (Number.isFinite(ev) && !(shot[0x9209] & 1)) out.ev = ev;  // 플래시가 터진 사진은 그곳의 밝기를 알 수 없다
  } catch (e) { if (!(e instanceof RangeError)) throw e; }  // 잘리거나 깨진 촬영 정보
  return out;
}

// 기준판으로 정밀하게 등록한 카메라. f는 센서 긴 쪽 길이에 대한 비율
export const CAMERAS = { 'Galaxy Z Fold6|23': { f: 0.67561, k1: 0.0813, k2: -0.3225, err: 0.004 } };

// 4:3 센서의 긴 쪽(px). 16:9는 위아래를, 정사각형은 양옆을 자른 것으로 본다
const sensor = (w, h) => Math.max(w, h, Math.min(w, h) * 4 / 3);

/** 사진 정보로 카메라를 정한다. mine: 사용자가 확인해 저장한 렌즈들. source: 'saved'(등록됨) | 'mine'(확인함) | 'exif'(촬영 정보로 추정) | 'zoom'(확대해서 찍음) | 'guess'(모름) */
export function camera({ model, f35, zoom = 1 }, w, h, mine = {}) {
  const long = Math.max(w, h), short = Math.min(w, h), full = sensor(w, h), key = model || f35 ? `${model}|${f35}` : `${long}x${short}`, mid = { cx: (w - 1) / 2, cy: (h - 1) / 2, key };
  const plain = (f35 || 26) / 43.267 * 1.25 * full;  // 35mm 환산값은 대각선 기준이고, 4:3의 대각선은 긴 쪽의 1.25배다
  // 확대한 만큼 환산값을 바꾸는 기종도 있고 그대로 두는 기종도 있어(애플은 바꾼다) 그 중간으로 보고 오차를 넓힌다
  if (zoom > 1.05 && !/^(iPhone|iPad)/.test(model)) return { ...mid, k1: 0, k2: 0, f: plain * Math.sqrt(zoom), err: Math.min(.3, .1 + Math.log(zoom) / 2), source: 'zoom' };
  const known = CAMERAS[key] || mine[key];
  if (known) return { ...mid, ...known, f: known.f * full, source: CAMERAS[key] ? 'saved' : 'mine' };
  return { ...mid, k1: 0, k2: 0, f: plain, err: f35 ? 0.025 : 0.1, source: f35 ? 'exif' : 'guess' };
}
