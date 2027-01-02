// 사진에서 사각형 윤곽을 찾는다: 곧은 선을 찾고, 네 선이 차례로 만나는 모양을 고른다. 화면과 무관해서 node로 시험한다.
const FAINT = 2.5;  // 이보다 약한 밝기 변화는 테두리로 보지 않는다
const WIDE = 3;  // 선분으로 볼 수 있는 두께(흩어짐, px²)
const REACH = 2;  // 흐려서 끊긴 선을 제 길이의 몇 배까지 이어 볼지
const WEAK = .2, CLEAR = .8;  // 한 변은 흐려도 되지만 나머지 세 변은 뚜렷해야 한다
const LONG = 1000;  // 긴 변이 이보다 작은 사진을 넣어야 한다(속도)

const turn = (a, b) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };  // 방향 차이(0~90도)

function edges(px, w, h) {  // 색 채널마다 밝기 변화를 구해 가장 뚜렷한 것을 쓴다
  const mag = new Float32Array(w * h), dir = new Float32Array(w * h), c = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < c.length; i++) c[i] = px[4 * i + ch];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      b[i] = (4 * c[i] + 2 * (c[i - 1] + c[i + 1] + c[i - w] + c[i + w]) + c[i - w - 1] + c[i - w + 1] + c[i + w - 1] + c[i + w + 1]) / 16;
    }
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, p = b[i + w + 1] - b[i - w - 1], q = b[i - w + 1] - b[i + w - 1];
      const gx = (p + q + 2 * (b[i + 1] - b[i - 1])) / 8, gy = (p - q + 2 * (b[i + w] - b[i - w])) / 8, m = Math.hypot(gx, gy);
      if (m > mag[i]) { mag[i] = m; dir[i] = Math.atan2(gy, gx); }
    }
  }
  return { mag, dir };
}

function segments({ mag, dir }, w, h, least) {  // 방향이 같은 이웃 픽셀을 모아 선분으로 만들고, 휘거나 꺾인 덩어리는 나눈다
  const order = [], used = new Uint8Array(w * h), out = [];
  const fit = (part, depth) => {
    if (part.length < least) return;
    let m = 0, x = 0, y = 0, xx = 0, xy = 0, yy = 0;
    for (const i of part) { m += mag[i]; x += mag[i] * (i % w); y += mag[i] * Math.floor(i / w); }
    x /= m; y /= m;
    for (const i of part) { const a = i % w - x, b = Math.floor(i / w) - y; xx += mag[i] * a * a; xy += mag[i] * a * b; yy += mag[i] * b * b; }
    const t = Math.atan2(2 * xy, xx - yy) / 2, c = Math.cos(t), s = Math.sin(t);
    let lo = 0, hi = 0, off = 0;
    for (const i of part) { const a = i % w - x, b = Math.floor(i / w) - y, u = a * c + b * s; lo = Math.min(lo, u); hi = Math.max(hi, u); off += mag[i] * (b * c - a * s) ** 2; }
    if (hi - lo < least) return;
    if (off / m < WIDE) return out.push({ x, y, t, lo, hi });
    if (depth > 6) return;
    const left = [], right = [];
    for (const i of part) ((i % w - x) * c + (Math.floor(i / w) - y) * s < (lo + hi) / 2 ? left : right).push(i);
    fit(left, depth + 1); fit(right, depth + 1);
  };
  for (let i = 0; i < mag.length; i++) if (mag[i] > FAINT) order.push(i);
  order.sort((a, b) => mag[b] - mag[a]);
  for (const start of order) {
    if (used[start]) continue;
    const part = [start];
    let sx = Math.cos(dir[start]), sy = Math.sin(dir[start]);
    used[start] = 1;
    for (let k = 0; k < part.length; k++) for (const d of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
      const j = part[k] + d;
      if (used[j] || mag[j] <= FAINT) continue;
      const cx = Math.cos(dir[j]), cy = Math.sin(dir[j]);
      if (cx * sx + cy * sy < .92 * Math.hypot(sx, sy)) continue;
      used[j] = 1; part.push(j); sx += cx; sy += cy;
    }
    fit(part, 0);
  }
  return out;
}

function join(list) {  // 무늬 때문에 끊긴 한 줄을 잇는다
  list.sort((a, b) => b.hi - b.lo - a.hi + a.lo);
  const out = [];
  for (const s of list) {
    const c = Math.cos(s.t), n = Math.sin(s.t), ends = [s.lo, s.hi].map(u => [s.x + u * c, s.y + u * n]);
    const host = out.find(l => {
      if (turn(l.t, s.t) > .06) return false;
      const lc = Math.cos(l.t), ls = Math.sin(l.t), uv = ends.map(([x, y]) => [(x - l.x) * lc + (y - l.y) * ls, (y - l.y) * lc - (x - l.x) * ls]);
      const a = Math.min(uv[0][0], uv[1][0]), b = Math.max(uv[0][0], uv[1][0]);
      if (uv.some(p => Math.abs(p[1]) > 2) || Math.max(a - l.hi, l.lo - b) > .25 * (l.hi - l.lo)) return false;
      l.lo = Math.min(l.lo, a); l.hi = Math.max(l.hi, b);
      return true;
    });
    if (!host) out.push({ ...s });
  }
  return out.sort((a, b) => b.hi - b.lo - a.hi + a.lo).slice(0, 350);
}

/** px: RGBA. 사각형 [[x, y] * 4]의 목록을 뚜렷한 순서로 돌려준다. */
export function findShapes(px, w, h, most = 500) {
  if (Math.max(w, h) > LONG) throw Error('too big');
  const e = edges(px, w, h), side = .022 * Math.max(w, h), lines = join(segments(e, w, h, side * .6));
  const meet = lines.map(() => []);
  lines.forEach((a, i) => lines.forEach((b, j) => {
    if (j <= i || turn(a.t, b.t) < .4) return;
    const ac = Math.cos(a.t), as = Math.sin(a.t), bc = Math.cos(b.t), bs = Math.sin(b.t), k = ac * bs - as * bc;
    const u = ((b.x - a.x) * bs - (b.y - a.y) * bc) / k, v = ((b.x - a.x) * as - (b.y - a.y) * ac) / k;
    const gap = (l, u) => Math.max(l.lo - u, u - l.hi, 0) < Math.max(8, REACH * (l.hi - l.lo));
    if (!gap(a, u) || !gap(b, v)) return;
    const p = [a.x + u * ac, a.y + u * as];
    if (p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) return;
    meet[i].push([j, p]); meet[j].push([i, p]);
  }));
  const support = (a, b) => {  // 변을 따라 실제 테두리가 이어지는 비율
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (a[1] - b[1]) / L, ny = (b[0] - a[0]) / L, n = Math.max(12, Math.round(L / 3)), want = Math.atan2(ny, nx);
    const band = Math.min(5, Math.max(2, Math.round(L * .012)));  // 지갑·가방처럼 옆이 살짝 부푼 물건도 잡히게, 긴 변일수록 조금 넓게 본다
    let hit = 0, sum = 0;
    for (let k = 0; k < n; k++) {
      const f = .08 + .84 * k / (n - 1), x = a[0] + f * (b[0] - a[0]), y = a[1] + f * (b[1] - a[1]);
      let top = 0;
      for (let o = -band; o <= band; o++) {
        const i = Math.round(y + o * ny) * w + Math.round(x + o * nx);
        if (e.mag[i] > top && turn(e.dir[i], want) < .4) top = e.mag[i];
      }
      if (top > 2) { hit++; sum += Math.min(top, 20); }
    }
    return [hit / n, sum / n / 20];
  };
  const memo = new Map(), found = [];
  const strength = (l, a, b) => {
    const key = [l, ...a, ...b].map(Math.round).join();
    if (!memo.has(key)) memo.set(key, support(a, b));
    return memo.get(key);
  };
  meet.forEach((list, i) => {
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      const [j, p] = list[x], [k, q] = list[y];
      if (j < i || k < i || Math.hypot(p[0] - q[0], p[1] - q[1]) < side) continue;
      const one = strength(i, p, q);
      if (one[0] < WEAK) continue;
      for (const [m, r] of meet[j]) {
        if (m <= i || m === k) continue;
        const last = meet[k].find(v => v[0] === m);
        if (!last) continue;
        const s = [p, r, last[1], q];
        const angle = s.map((c, n) => { const a = s[(n + 3) % 4], b = s[(n + 1) % 4]; return Math.sign((b[0] - c[0]) * (a[1] - c[1]) - (b[1] - c[1]) * (a[0] - c[0])); });
        if (angle.some(v => v !== angle[0]) || !angle[0]) continue;
        if (s.some((c, n) => Math.hypot(c[0] - s[(n + 1) % 4][0], c[1] - s[(n + 1) % 4][1]) < side)) continue;
        const all = [one, strength(j, p, r), strength(m, r, s[2]), strength(k, s[2], q)], [low, next] = all.map(v => v[0]).sort((a, b) => a - b);
        if (low < WEAK || next < CLEAR) continue;
        found.push({ s, score: all.reduce((t, v) => t + v[0], 0) / 4 + low + .5 * Math.min(...all.map(v => v[1])) });
      }
    }
  });
  // 비슷하게 뚜렷하면 큰 쪽을 먼저: 상자를 눌렀는데 상자에 인쇄된 그림이 잡히지 않게 한다
  for (const f of found) f.score += .1 * Math.log(size(f.s));
  found.sort((a, b) => b.score - a.score);
  const out = [];
  for (const { s } of found) {  // 거의 같은 사각형은 하나만 남긴다
    if (out.length === most) break;
    const near = Math.max(2, .025 * Math.hypot(s[0][0] - s[2][0], s[0][1] - s[2][1]));
    if (!out.some(o => s.every(p => o.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < near)))) out.push(s);
  }
  return out;
}

const size = q => Math.abs((q[2][0] - q[0][0]) * (q[3][1] - q[1][1]) - (q[2][1] - q[0][1]) * (q[3][0] - q[1][0]));  // 사각형 넓이의 2배

export function inside(q, [x, y]) {
  let c = false;
  q.forEach((a, i) => { const b = q[(i + 1) % q.length]; if (a[1] > y !== b[1] > y && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; });
  return c;
}

/** 화면에 미리 그려 둘 윤곽: 겹치는 후보는 앞선 하나만. */
export function distinct(shapes, most = 10) {
  const out = [];
  for (const s of shapes) {
    const middle = q => [0, 1].map(k => q.reduce((t, p) => t + p[k], 0) / 4);
    if (out.length < most && !out.some(o => inside(o, middle(s)) || inside(s, middle(o)))) out.push(s);
  }
  return out;
}

/** 누른 자리와 색이 비슷하게 이어진 영역을 찾아 그 둘레에 맞는 사각형을 돌려준다. 무늬 없는 바탕에 놓인 지갑·상자처럼
 *  테두리가 둥글거나 살짝 부풀어 곧은 선이 잘 안 잡히는 물건용. 못 찾으면 null. px: RGBA(긴 변 LONG 이하) */
export function region(px, w, h, [sx, sy]) {
  sx = Math.round(sx); sy = Math.round(sy);
  if (sx < 2 || sy < 2 || sx >= w - 2 || sy >= h - 2) return null;
  const n = w * h, Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
  for (let i = 0; i < n; i++) {  // 밝기보다 색을 더 본다: 가죽의 번들거림이나 그늘은 같은 물건으로
    const r = px[4 * i], g = px[4 * i + 1], b = px[4 * i + 2];
    Y[i] = .299 * r + .587 * g + .114 * b; U[i] = b - Y[i]; V[i] = r - Y[i];
  }
  const r = Math.min(6, sx, sy, w - 1 - sx, h - 1 - sy);  // 누른 곳 둘레의 가운데 색: 번들거리는 한 점에 끌려가지 않게
  const seed = [Y, U, V].map(c => { const v = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) v.push(c[(sy + dy) * w + sx + dx]); return v.sort((a, b) => a - b)[v.length >> 1]; });
  const far = i => Math.hypot(.3 * (Y[i] - seed[0]), U[i] - seed[1], V[i] - seed[2]);
  let best = null;
  for (const limit of [22, 32, 44]) {  // 좁게부터: 바탕으로 새어 나가기 직전까지 넓힌다
    const seen = new Uint8Array(n), stack = [sy * w + sx];
    seen[stack[0]] = 1;
    let count = 0, edge = 0;
    const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1), top = new Int32Array(w).fill(h), bottom = new Int32Array(w).fill(-1);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w;
      count++;
      if (x < left[y]) left[y] = x; if (x > right[y]) right[y] = x; if (y < top[x]) top[x] = y; if (y > bottom[x]) bottom[x] = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= n || seen[j] || Math.abs((j % w) - x) > 1) continue;
        seen[j] = 1;
        if (far(j) < limit) stack.push(j);
      }
    }
    if (edge > 0.02 * (w + h) || count > .6 * n) break;  // 바탕까지 번졌다
    if (count > .004 * n) best = { left, right, top, bottom, count };
  }
  if (!best) return null;
  const pts = [];
  for (let y = 0; y < h; y++) if (best.right[y] >= 0) pts.push([best.left[y], y], [best.right[y] + 1, y]);
  for (let x = 0; x < w; x++) if (best.bottom[x] >= 0) pts.push([x, best.top[x]], [x + 1, best.bottom[x] + 1]);
  const hull = convex(pts);
  if (hull.length < 4) return null;
  // 둘레를 가장 작게 감싸는 직사각형의 방향에서, 그 대각선 쪽으로 가장 먼 둘레 점 넷을 모서리 후보로 한다(문서 스캐너와 같은 방식)
  let rect = null;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of hull) { const u = p[0] * c + p[1] * s, v = p[1] * c - p[0] * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0);
    if (!rect || area < rect.area) rect = { area, c, s, u0, u1, v0, v1 };
  });
  const { c, s, u0, u1, v0, v1 } = rect, q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => {
    let top = -Infinity, at = null;
    for (const p of hull) { const u = ((p[0] * c + p[1] * s) - (u0 + u1) / 2) / (u1 - u0), v = ((p[1] * c - p[0] * s) - (v0 + v1) / 2) / (v1 - v0), k = su * u + sv * v; if (k > top) { top = k; at = p; } }
    return at;
  });
  // 네 변마다 가까운 둘레 점으로 직선을 다시 맞춰 만나는 점을 모서리로 한다(둥근 모서리는 바깥 꼭짓점으로)
  const mid = [0, 1].map(k => q.reduce((s, p) => s + p[k], 0) / 4), lines = q.map((a, i) => {
    const b = q[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const near = pts.filter(p => { const u = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1], v = (p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]; return u > .2 * L && u < .8 * L && Math.abs(v) < Math.max(3, .25 * L); });
    if (near.length < 6) return [a, d];
    const c = [0, 1].map(k => near.reduce((s, p) => s + p[k], 0) / near.length);
    let xx = 0, xy = 0, yy = 0;
    for (const p of near) { const x = p[0] - c[0], y = p[1] - c[1]; xx += x * x; xy += x * y; yy += y * y; }
    const t = Math.atan2(2 * xy, xx - yy) / 2, e = [Math.cos(t), Math.sin(t)];
    // 옆이 부푼 물건은 줄자를 대듯 가장 바깥에 닿는 선으로: 같은 방향으로 바깥쪽 둘레 점까지 민다
    let o = [-e[1], e[0]];
    if ((mid[0] - c[0]) * o[0] + (mid[1] - c[1]) * o[1] > 0) o = [-o[0], -o[1]];
    const push = Math.max(0, ...pts.filter(p => { const u = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]; return u > .1 * L && u < .9 * L; })
      .map(p => (p[0] - c[0]) * o[0] + (p[1] - c[1]) * o[1]).filter(v => v < .1 * L));
    return [[c[0] + push * o[0], c[1] + push * o[1]], e];
  });
  const out = lines.map((l, i) => {
    const [p, d] = lines[(i + 3) % 4], [r, e] = l, k = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(k) < 1e-6) return null;
    const s = ((r[0] - p[0]) * e[1] - (r[1] - p[1]) * e[0]) / k;
    return [p[0] + s * d[0], p[1] + s * d[1]];
  });
  if (out.some(p => !p || p[0] < -.05 * w || p[1] < -.05 * h || p[0] > 1.05 * w || p[1] > 1.05 * h)) return q;
  return out;
}

function convex(pts) {  // 볼록 껍질(반시계)
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length > 1 && turn(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length > 1 && turn(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/** 사진에서 기준을 못 찾은 까닭을 짐작한다: 'glare'(반사) | 'dark'(어두움) | 'blurry'(흔들림) | null. ev는 촬영 정보로 본 그곳의 밝기 */
export function flaw(px, w, h, ev = Infinity) {
  const g = new Float32Array(w * h), hist = new Uint32Array(256);
  let burnt = 0;
  for (let i = 0; i < g.length; i++) {
    const r = px[4 * i], a = px[4 * i + 1], b = px[4 * i + 2];
    g[i] = .299 * r + .587 * a + .114 * b; hist[Math.round(g[i])]++;
    if (Math.min(r, a, b) > 250) burnt++;
  }
  if (burnt > .0005 * g.length) return 'glare';
  const top = brightest(hist, g.length), contrast = top + brightest(hist.reverse(), g.length) - 255;
  if (ev < 4 || top < 90) return 'dark';  // EV 4는 약 40럭스: 밤에 작은 등 하나만 켠 방
  const wide = Math.max(width(g, 1, w, h), width(g, w, w, h));
  return wide > 2 || !wide && contrast > 60 ? 'blurry' : null;  // 밝고 어두운 곳은 있는데 뚜렷한 테두리가 하나도 없으면 심하게 흐린 사진
}
/** 밝은 쪽 0.5%의 밝기. 검은 책상에 놓인 흰 카드만 있어도 어두운 사진으로 보지 않는다 */
export function brightest(hist, n) { let top = 255; for (let s = 0; top > 0 && (s += hist[top]) < .005 * n;) top--; return top; }
/** 가장 뚜렷한 테두리들이 d 방향으로 얼마나 번졌는지. 또렷하면 1 안팎이다 */
function width(g, d, w, h) {
  const top = new Uint32Array(256), slope = i => Math.abs(g[i + d] - g[i - d]), list = [];
  for (let y = 9; y < h - 9; y++) for (let x = 9; x < w - 9; x++) top[Math.round(slope(y * w + x))]++;
  let high = 255; for (let s = 0; high > 0 && (s += top[high]) < .0002 * w * h;) high--;
  if (high < 12) return 0;  // 뚜렷한 테두리가 없다
  for (let y = 9; y < h - 9; y++) for (let x = 9; x < w - 9; x++) {
    const i = y * w + x, s = slope(i);
    if (s > .6 * high && s >= slope(i - d) && s >= slope(i + d)) list.push(Math.abs(g[i + 8 * d] - g[i - 8 * d]) / s);
  }
  return list.sort((a, b) => a - b)[list.length >> 1] || 0;
}
