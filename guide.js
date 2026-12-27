// 어디서 어떤 각도로 찍는지 보여 주는 그림. 실제 거리·각도로 계산해 그린다(단위 mm).
const rad = d => d * Math.PI / 180, dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };

function eye(from, to, f) {  // from에서 to를 바라볼 때 점이 보이는 자리
  const z = unit(to.map((v, i) => v - from[i])), x = unit(cross(z, [0, 0, 1])), y = cross(z, x);
  return { x, y, see: p => { const d = p.map((v, i) => v - from[i]), k = f / dot(d, z); return [dot(d, x) * k, dot(d, y) * k]; } };
}
const plate = (w, h, y = 0) => [[-w / 2, y - h / 2, 0], [w / 2, y - h / 2, 0], [w / 2, y + h / 2, 0], [-w / 2, y + h / 2, 0]];

/** side: 카드의 앞 0, 왼쪽 -90, 오른쪽 90. label: 거리 글자. 오른쪽 네모는 휴대폰 화면에 보일 모습 */
export function guide(side, label, tilt = 45, distance = 300) {
  const a = rad(side), at = (r, deg) => [Math.sin(a) * Math.sin(rad(deg)) * r, -Math.cos(a) * Math.sin(rad(deg)) * r, Math.cos(rad(deg)) * r];
  const cam = at(distance, tilt), phone = eye(cam, [0, 0, 0], 142), view = eye(side ? [330, -900, 620] : [900, -420, 560], [0, -20, 90], 620);
  const num = p => p.map(v => v.toFixed(1)).join(' '), d = (pts, see) => 'M' + pts.map(p => num(see(p))).join('L');
  const shape = (pts, see, cls) => `<path class="${cls}" d="${d(pts, see)}Z"/>`, line = (pts, cls) => `<path class="${cls}" d="${d(pts, view.see)}"/>`;
  const card = see => shape(plate(85.6, 54), see, 'g-card') + shape(plate(85.6, 10, 16), see, 'g-stripe');
  const body = [[-36, -76], [36, -76], [36, 76], [-36, 76]].map(([u, v]) => cam.map((c, i) => c + phone.x[i] * u + phone.y[i] * v));
  const O = view.see([0, 0, 0]), M = view.see(at(distance * .55, tilt)), out = Math.sign(M[0] - O[0]);  // 글자는 시선 바깥쪽과 호 위에
  const A = view.see(at(150, tilt * .45));
  const word = ([x, y], s, anchor) => `<text x="${x.toFixed(0)}" y="${y.toFixed(0)}" text-anchor="${anchor}">${s}</text>`;
  return `<svg viewBox="-180 -185 470 285" aria-hidden="true">
${shape(plate(420, 340), view.see, 'g-floor')}${card(view.see)}
${line([[0, 0, 0], [0, 0, 170]], 'g-dash')}${line(Array.from({ length: 13 }, (_, i) => at(110, tilt * i / 12)), 'g-dash')}
${shape(body, view.see, 'g-phone')}${line([[0, 0, 0], cam], 'g-sight')}
${word([A[0], A[1] - 6], tilt + '°', 'middle')}${word([M[0] + out * 14, M[1] + 22], label, out < 0 ? 'end' : 'start')}
<g transform="translate(238 -42)"><rect class="g-screen" x="-46" y="-92" width="92" height="184" rx="10"/>${card(phone.see)}</g>
</svg>`;
}
