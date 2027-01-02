// 어디서 어떤 각도로 찍는지 보여 주는 그림. 실제 거리·각도로 계산해 그린다(단위 mm).
const rad = d => d * Math.PI / 180, dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };

function eye(from, to, f) {  // from에서 to를 바라볼 때 점이 보이는 자리
  const z = unit(to.map((v, i) => v - from[i])), x = unit(cross(z, [0, 0, 1])), y = cross(z, x);
  return { x, y, see: p => { const d = p.map((v, i) => v - from[i]), k = f / dot(d, z); return [dot(d, x) * k, dot(d, y) * k]; } };
}
const plate = (w, h, y = 0) => [[-w / 2, y - h / 2, 0], [w / 2, y - h / 2, 0], [w / 2, y + h / 2, 0], [-w / 2, y + h / 2, 0]];

const SPOTS = [0, -90, 90];  // 카드의 앞, 왼쪽, 오른쪽. 카드와 휴대폰은 잘 보이게 조금 크게 그린다

/** 카드를 가운데 두고 세 자리를 한 그림에 보여 준다. done: 찍은 장수(그 자리는 체크, 다음 자리는 강조). label: 거리 글자 */
export function guide(done, label, tilt = 45, distance = 300) {
  const view = eye([0, -200, 1150], [0, -10, 0], 760);
  const at = (r, deg, a) => [Math.sin(a) * Math.sin(rad(deg)) * r, -Math.cos(a) * Math.sin(rad(deg)) * r, Math.cos(rad(deg)) * r];
  const d = pts => 'M' + pts.map(p => view.see(p).map(v => v.toFixed(1)).join(' ')).join('L');
  const shape = (pts, cls) => `<path class="${cls}" d="${d(pts)}Z"/>`, line = (pts, cls, more = '') => `<path class="${cls}" d="${d(pts)}"${more}/>`;
  const word = ([x, y], s, cls = '', anchor = 'middle') => `<text class="${cls}" x="${x.toFixed(0)}" y="${y.toFixed(0)}" text-anchor="${anchor}">${s}</text>`;
  const foot = a => [Math.sin(a) * 212, -Math.cos(a) * 212, 0];  // 바닥에 비친 자리
  const walk = (a, b) => line(Array.from({ length: 19 }, (_, i) => { const t = rad(a + (b - a) * i / 18); return [Math.sin(t) * 212, -Math.cos(t) * 212, 0]; }), 'g-walk', ' marker-end="url(#g-tip)"');
  const phones = SPOTS.map((side, i) => {
    const a = rad(side), cam = at(distance, tilt, a), phone = eye(cam, [0, 0, 0], 1), state = i < done ? 'done' : i === done ? 'now' : 'next';
    const body = [[-42, -72], [42, -72], [42, 72], [-42, 72]].map(([u, v]) => cam.map((c, k) => c + phone.x[k] * u + phone.y[k] * v)), [x, y] = view.see(cam);
    return (i === done ? line([[0, 0, 0], cam], 'g-sight') : '') + shape(body, 'g-' + state) + word([x, y + 9], i < done ? '✓' : i + 1, 'g-num g-num-' + state);
  });
  const a = rad(SPOTS[Math.min(done, 2)]), M = view.see(at(distance * .54, tilt, a));
  return `<svg viewBox="-245 -180 490 385" aria-hidden="true">
<defs><marker id="g-tip" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path class="g-tip" d="M1 1L8 5L1 9"/></marker></defs>
${shape(plate(640, 560), 'g-floor')}${walk(-24, -64)}${walk(-117, -243)}
${shape(plate(128, 81), 'g-card')}${shape(plate(128, 15, 24), 'g-stripe')}
${phones.join('')}${done < 3 ? word([M[0] + (done ? 0 : 12), M[1] + (done ? -14 : 20)], `${tilt}° · ${label}`, '', done ? 'middle' : 'start') : ''}
</svg>`;
}
