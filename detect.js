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
    let hit = 0, sum = 0;
    for (let k = 0; k < n; k++) {
      const f = .08 + .84 * k / (n - 1), x = a[0] + f * (b[0] - a[0]), y = a[1] + f * (b[1] - a[1]);
      let top = 0;
      for (let o = -2; o <= 2; o++) {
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
