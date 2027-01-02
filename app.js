import { measure, misfit, stance, calibrate, findRef, readExif, camera, crosses, REFS } from './core.js';
import { findShapes, region as spread, inside, distinct, flaw, brightest } from './detect.js';
import { guide } from './guide.js';
import { text, LANGS, langOf } from './i18n.js';
import { length, area, REGIONS, LENGTHS, regionOf } from './units.js';

const $ = id => document.getElementById(id), view = $('view'), ctx = view.getContext('2d');
const store = { get() { try { return JSON.parse(localStorage.getItem('zerotape')) || {}; } catch { return {}; } },
  set(v) { try { localStorage.setItem('zerotape', JSON.stringify(v)); } catch { /* 저장이 막힌 환경에서는 이번만 적용 */ } } };
const saved = store.get(), cams = saved.cams || {}, prefer = navigator.languages || [navigator.language];
let lang = LANGS[saved.lang] ? saved.lang : langOf(prefer), region = REGIONS[saved.region] ? saved.region : regionOf(prefer);
let unit = LENGTHS.includes(saved.unit) ? saved.unit : REGIONS[region][0];
let auto = true, open = false, shapes = null, drawn = [], rank = 0, spot = null, tried = false, found = false, missing = false;  // open: 점 찍기에서 길이만 재는지. 자동 윤곽(사진 px), 미리 보여 줄 것, 같은 곳을 다시 누른 횟수, 카드를 저절로 찾아봤는지, 그렇게 찾은 카드인지, 못 찾았는지
let photo = null, corners = null, points = [], picked = -1, result = null, last = ['tapRef', false];
let held = null;  // snap이 옮기기 전과 뒤의 점. 점을 더 찍으면 네모가 아니므로 되돌린다
let virtual = false;  // 물체의 모서리가 변을 연장해 만나는 점인지(둥근 모서리)
let from = null, fresh = false, tapped = null;  // 끌고 있는 자리, 방금 찍은 점인지, 윤곽 고르기에서 누른 자리
let fell = false;  // 기준을 못 찾아 저절로 점 찍기로 넘어왔는지. 다음 사진은 다시 윤곽 고르기로 연다
let rough = false;  // 기준의 테두리가 안 보여 누른 자리를 그대로 모서리로 썼는지
let calm = 0;  // 이때까지의 터치는 무시한다. 급하게 두 번 눌러 다음 단계까지 눌리는 것을 막는다
let zoom = { k: 1, x: 0, y: 0 };  // 보이는 부분의 왼쪽 위(사진 px)와 배율

const t = k => text[lang][k];
const say = (key, bad) => { last = [key, bad]; $('say').textContent = key.split(' ').map(t).filter(Boolean).join(' ') || t('fail'); $('say').classList.toggle('bad', !!bad); };
const options = (el, list, value) => { el.replaceChildren(...list.map(([v, name]) => new Option(name, v))); el.value = value; };
const inputUnit = () => unit === 'ftin' ? 'in' : unit;
const toMm = id => $(id).valueAsNumber * { mm: 1, cm: 10, m: 1000, in: 25.4 }[inputUnit()];

function translate() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-t]').forEach(e => e.textContent = t(e.dataset.t));
  $('open').textContent = '🌐 ' + LANGS[lang]; $('open').setAttribute('aria-label', t('settings'));
  document.querySelectorAll('.u').forEach(e => e.textContent = `(${inputUnit()})`);
  view.setAttribute('aria-label', t('tapObj'));
  let names; try { names = new Intl.DisplayNames(lang, { type: 'region' }); } catch { names = { of: r => r }; }  // iOS 14.4 이하
  options($('lang'), Object.entries(LANGS), lang);
  options($('region'), Object.keys(REGIONS).map(r => [r, r === 'OTHER' ? t('other') : names.of(r)]), region);
  options($('unit'), LENGTHS.map(u => [u, u === 'ftin' ? 'ft + in' : u]), unit);
  say(...last);
  if (photo) { showCam(); show(); }
  if (!$('check').hidden) step();
}
function changeUnit(u) {  // 이미 넣은 값은 실제 길이를 유지한다
  const keep = ['cw', 'ch', 'lift'].map(id => [id, toMm(id)]);
  unit = u;
  for (const [id, mm] of keep) if (mm >= 0) $(id).value = +(mm / { mm: 1, cm: 10, m: 1000, in: 25.4 }[inputUnit()]).toFixed(4);
}
const dlg = $('settings'), modal = !!dlg.showModal;
$('open').onclick = () => modal ? dlg.showModal() : dlg.setAttribute('open', '');
if (!modal) dlg.querySelector('form').onsubmit = e => { e.preventDefault(); dlg.removeAttribute('open'); };
const opened = () => dlg.hasAttribute('open');
const shut = () => modal ? dlg.close() : dlg.removeAttribute('open');
$('lang').onchange = e => { lang = e.target.value; keep(); };
$('region').onchange = e => { region = e.target.value; changeUnit(REGIONS[region][0]); keep(); };
$('unit').onchange = e => { changeUnit(e.target.value); keep(); };
function keep() { store.set({ lang, region, unit, cams }); translate(); }

// 안드로이드 웹 화면은 HEIC를 못 연다. 앱에서는 기기의 해독기(PhotoPlugin)로 JPEG를 만들어 쓴다
async function toJpeg(blob) {
  const cap = window.Capacitor;
  if (cap?.getPlatform?.() !== 'android') throw Error('badPhoto');
  const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
  return 'data:image/jpeg;base64,' + (await cap.nativePromise('Photo', 'toJpeg', { data })).data;
}
async function load(file) {
  // 안드로이드 태블릿에서 갤러리 사진 읽기가 한 번 실패한 적이 있어, 한 번에 다 읽고 실패하면 잠시 뒤 다시 읽는다
  const read = () => file.arrayBuffer(), buf = await read().catch(() => new Promise(r => setTimeout(r, 500)).then(read));
  const img = new Image(), src = document.createElement('canvas'), g = src.getContext('2d', { willReadFrequently: true });
  const show = u => new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(Error('badPhoto')); img.src = u; });
  const exif = readExif(buf), blob = new Blob([buf], { type: file.type }), url = URL.createObjectURL(blob);
  try {  // <img>는 1~2억 화소 사진을 브라우저가 줄여서 풀 수 있어 메모리가 적은 기기에서도 버틴다
    await show(url).catch(async e => show(await toJpeg(blob).catch(() => { throw e; })));
    // 3264px(800만 화소)면 카드 테두리를 픽셀보다 세밀하게 찾기에 넉넉하다. 더 크면 아이폰에서 메모리가 모자라 사진이 사라진다
    const { naturalWidth: w, naturalHeight: h } = img, k = Math.min(1, 3264 / Math.max(w, h));
    src.width = Math.round(w * k); src.height = Math.round(h * k);
    if (!src.width || !src.height) throw Error('badPhoto');  // 크기가 없는 그림이나 실처럼 가는 그림
    g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, src.width, src.height);
  } catch (err) { URL.revokeObjectURL(url); throw err; }
  // 원본 그림(img)은 남겨 둔다: iOS 사파리는 다른 앱을 다녀오거나 메모리가 모자라면 화면에 붙지 않은 캔버스를 비우는데, 그때 다시 그린다
  return { src, g, img, url, mark: g.getImageData(0, 0, 1, 1).data[3], cam: camera(exif, src.width, src.height, cams), ev: exif.ev };
}
const drop = p => { if (p) { p.small = null; p.src.width = p.src.height = 0; if (p.url) URL.revokeObjectURL(p.url); p.img.src = ''; } };  // 큰 사진의 메모리를 바로 돌려준다
function ready(p) {  // 비워진 사진 캔버스를 원본 그림에서 다시 만든다
  if (!p || !p.src.width) return p;
  let lost;
  try { lost = p.g.isContextLost?.() || (p.mark === 255 && p.g.getImageData(0, 0, 1, 1).data[3] !== 255); } catch { lost = true; }
  if (lost) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    c.width = p.src.width; c.height = p.src.height; g.imageSmoothingQuality = 'high'; g.drawImage(p.img, 0, 0, c.width, c.height);
    p.src.width = p.src.height = 0; p.src = c; p.g = g; paint(p);
  }
  return p;
}
function paint(p) {  // 사진을 p.gain배 밝게 한다. 색 닷지는 나눗셈이라 화소를 하나씩 읽지 않아도 된다
  if (!(p.gain > 1)) return;
  const v = Math.round(255 * (1 - 1 / p.gain));
  p.g.save(); p.g.globalCompositeOperation = 'color-dodge'; p.g.fillStyle = `rgb(${v},${v},${v})`; p.g.fillRect(0, 0, p.src.width, p.src.height); p.g.restore();
}
function retry(p) {  // 못 찾은 까닭을 적어 두고, 밝게 고친 사진을 더 작게 줄여(잡티가 준다) 다시 볼 준비를 한다. 사진마다 한 번
  const { px, w, h } = shrink(p), hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[Math.round(.299 * px[i] + .587 * px[i + 1] + .114 * px[i + 2])]++;
  p.why = flaw(px, w, h, p.ev) || 'unseen'; p.gain = Math.min(8, 200 / Math.max(1, brightest(hist, w * h)));
  ready(p); paint(p); p.small = null; p.long = 667;
}
const tiny = p => Math.max(p.src.width, p.src.height) < 2400;
let turn = 0;  // 사진을 여는 사이 다른 사진을 고르거나 나가면 앞의 것은 버린다
for (const id of ['shoot', 'pick', 'again', 'retake']) $(id).onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const now = ++turn;
  close(); page('work');
  let p;
  try { p = await load(file); } catch (err) { console.warn(String(err)); if (now === turn) say(err.message === 'badPhoto' ? 'badPhoto' : 'fail', true); return; }
  if (now !== turn) return drop(p);
  photo = p; tried = missing = false; showCam(); reset(); window.scrollTo(0, 0);
  if (fell) { fell = false; mode(true); } else if (auto) search();
};
function close() {  // 앞 사진의 치수나 높이가 새 사진에 남지 않게 모두 비운다
  drop(photo); photo = shapes = null; missing = false; $('lift').value = 0;
  view.width = view.height = 0; view.style.width = ''; $('cam').textContent = ''; reset();
}
function showCam() {
  $('cam').textContent = t({ saved: 'camSaved', mine: 'camMine', exif: 'camExif', zoom: 'camZoom', guess: 'camGuess' }[photo.cam.source])
    + (tiny(photo) ? ' ' + t('lowRes') : '');
}
function shrink(p) {  // 긴 변 1000px로 줄인 사진. 윤곽 찾기와 색 영역 찾기에 쓴다
  if (p.small) return p.small;
  const { src } = ready(p), { width: W, height: H } = src, k = Math.min(1, (p.long || 1000) / Math.max(W, H)), c = document.createElement('canvas');
  c.width = Math.floor(W * k); c.height = Math.floor(H * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  p.small = { px: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  c.width = c.height = 0;  // 아이폰은 캔버스 메모리 한도가 있어 쓴 캔버스는 바로 비운다
  return p.small;
}
function outlines(p) {  // 줄인 사진에서 찾아 원래 크기로 되돌린다
  const { width: W, height: H } = p.src, { px, w, h } = shrink(p);
  return findShapes(px, w, h).map(s => s.map(([x, y]) => [(x + .5) * W / w - .5, (y + .5) * H / h - .5]));
}
function search() {  // 화면에 안내를 먼저 그린 뒤 찾는다. 찾는 동안 잠깐 멈춘다
  const now = photo;
  requestAnimationFrame(() => setTimeout(() => {
    if (photo !== now || shapes) return;
    try { shapes = outlines(now); } catch (err) { console.error(err); shapes = []; }
    drawn = distinct(shapes);
    if (!corners && !tried) seek();
    draw(); update();
  }));
}
function seek() {  // 못 찾으면 밝게 고쳐 한 번 더 찾고, 그래도 없으면 모서리를 직접 누르게 한다
  findCard();
  if (missing && !photo.why) {
    retry(photo);
    try { shapes = outlines(photo); } catch (err) { console.error(err); shapes = []; }
    drawn = distinct(shapes); findCard();
  }
  if (missing) { fell = true; mode(false); } else if (fell) { fell = false; mode(true); }
}
function findCard() {  // 사진 속 윤곽 가운데 기준(카드 등)의 비율·원근에 맞는 것을 골라 바로 기준으로 쓴다
  tried = true;
  let ref;
  try { ref = refSize(); } catch { return; }
  let best = null;
  try { best = bestRef(photo, shapes, ref, 12, .01); } catch (err) { console.error(err); }
  if (best) { corners = best; found = true; missing = false; } else missing = true;
}
function mode(on) {
  auto = on; $('auto').setAttribute('aria-pressed', on); $('dots').setAttribute('aria-pressed', !on); $('kind').hidden = on;
  points = []; picked = -1; spot = null; virtual = false; held = null;
  if (photo && on && !shapes) search();
  draw(); update();
}
$('auto').onclick = () => { fell = false; mode(true); };
$('dots').onclick = () => { fell = false; mode(false); };
function kind(line) { open = line; $('line').setAttribute('aria-pressed', line); $('plane').setAttribute('aria-pressed', !line); draw(); update(); }  // 찍은 점은 그대로 둔다
$('line').onclick = () => kind(true);
$('plane').onclick = () => kind(false);
const lined = () => open && !auto;
const grayOf = p => (x, y, w, h) => {
  const d = ready(p).g.getImageData(x, y, w, h).data, out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = .299 * d[4 * i] + .587 * d[4 * i + 1] + .114 * d[4 * i + 2];
  return out;
};
// 후보 윤곽 가운데 기준의 비율에 가장 잘 맞는 것. 카드가 놓인 판이나 카드 속 무늬를 고르지 않게 한다
function bestRef(p, list, ref, most, limit) {
  const fit = c => misfit(c, ref, p.cam);
  let best = null;
  for (const [s] of list.map(s => [s, fit(s)]).sort((a, b) => a[1] - b[1]).slice(0, most)) try {
    const c = findRef(grayOf(p), s), f = fit(c);
    if (f < limit && (!best || f < best[1])) best = [c, f];
  } catch (err) { if (!text.en[err.message]) throw err; }
  return best && best[0];
}
function patch(p) {  // 누른 곳과 색이 이어진 영역에 맞춘 사각형(사진 px). 둥글거나 부푼 물건은 곧은 선보다 이쪽이 잘 맞는다
  const { width: W, height: H } = photo.src;
  try {
    const s = shrink(photo);
    let q = spread(s.px, s.w, s.h, [(p[0] + .5) * s.w / W, (p[1] + .5) * s.h / H]);
    if (!q) return null;
    q = q.map(([x, y]) => [x * W / s.w - .5, y * H / s.h - .5]);
    try {  // 변이 곧으면 원래 크기 사진에서 변을 다시 맞춰 연장선의 교점을 더 정확히 잡는다
      const f = findRef(grayOf(photo), q), L = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
      if (f.every((c, i) => Math.hypot(c[0] - q[i][0], c[1] - q[i][1]) < .05 * L)) q = f;
    } catch { /* 부푼 변은 색 영역의 바깥 접선을 그대로 쓴다 */ }
    return q;
  } catch (err) { console.error(err); return null; }
}
function choose(p) {  // 누른 곳을 둘러싼 윤곽을 고른다. 같은 곳을 다시 누르면 다음 후보
  if (!shapes) return;
  const own = patch(p), here = (own ? [own] : []).concat(shapes.filter(s => inside(s, p)));
  if (!corners) {
    let ref;
    try { ref = refSize(); } catch (err) { return say(err.message, true); }
    const best = bestRef(photo, here, ref, 6, .01);
    calm = performance.now() + 400;
    if (best) { corners = best; draw(); return update(); }
    return say(missing ? 'noRefFound' : 'noShape', true);
  }
  if (!here.length) return say('noShape', true);
  rank = spot && Math.hypot(p[0] - spot[0], p[1] - spot[1]) < 30 * scale() ? (rank + 1) % Math.min(here.length, 8) : 0;
  calm = performance.now() + 400;
  spot = p; points = here[rank].map(q => [...q]); picked = -1; virtual = here[rank] === own; draw(); update();
}
function reset() { from = tapped = null; found = rough = false; virtual = false; held = null; $('loupe').hidden = true; corners = null; points = []; picked = -1; result = null; spot = null; zoom = { k: 1, x: 0, y: 0 }; askRef(); draw(); show(); }
const small = () => $('ref').value === 'card';  // 화면에서 작게 보여 먼저 확대할 기준
function askRef() {
  if (!auto && missing && zoom.k === 1 && !points.length) return say(`${photo.why} byHand ${small() ? 'tapCard' : 'tapRef'}`, true);
  say(auto ? shapes ? missing ? 'noRefFound' : 'pickRef' : 'finding' : small() && zoom.k === 1 && !points.length ? 'tapCard' : 'tapRef');
}

const scale = () => photo.src.width / view.clientWidth / zoom.k;  // 화면 1px이 사진 몇 px인지
const at = (x, y) => { const r = view.getBoundingClientRect(), s = scale(); return [zoom.x + (x - r.left) * s, zoom.y + (y - r.top) * s]; };
function zoomTo(k, [px, py], x, y) {  // 사진의 점 p가 화면의 (x, y)에 오도록
  const { width: W, height: H } = photo.src, r = view.getBoundingClientRect(), fit = (v, max) => Math.min(Math.max(v, 0), max);
  zoom.k = fit(k, 16) < 1.02 ? 1 : fit(k, 16);
  zoom.x = fit(px - (x - r.left) * scale(), W - W / zoom.k); zoom.y = fit(py - (y - r.top) * scale(), H - H / zoom.k);
  draw();
}
function draw() {
  if (!photo || $('work').hidden) return;
  const { width: W, height: H } = photo.src, stage = $('stage'), css = Math.min(stage.clientWidth, parseFloat(getComputedStyle(stage).maxHeight) * W / H), dpr = Math.min(devicePixelRatio || 1, 3);
  view.style.width = css + 'px'; view.width = Math.round(css * dpr); view.height = Math.round(css * dpr * H / W);
  const s = scale(), f = view.width / W * zoom.k;
  ctx.setTransform(f, 0, 0, f, -zoom.x * f, -zoom.y * f);
  const path = (list, color, open) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2 * s; ctx.beginPath();
    list.forEach(p => ctx.lineTo(...p)); if (!open) ctx.closePath(); ctx.stroke();
  };
  ctx.drawImage(ready(photo).src, 0, 0);
  if (auto && !points.length) for (const q of drawn) { path(q, '#0009'); ctx.setLineDash([6 * s, 4 * s]); path(q, '#35d6ff'); ctx.setLineDash([]); }
  if (corners) path(corners, '#00c853');
  if (virtual && !lined() && points.length === 4) {  // 네 변을 앞뒤로 늘인 점선: 둥근 모서리 바깥의 만나는 점이 모서리임을 보여 준다
    ctx.setLineDash([5 * s, 4 * s]); ctx.lineWidth = 1.5 * s;
    points.forEach((a, i) => {
      const b = points[(i + 1) % 4], d = [b[0] - a[0], b[1] - a[1]];
      for (const c of ['#000a', '#fff']) { ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(a[0] - .15 * d[0], a[1] - .15 * d[1]); ctx.lineTo(b[0] + .15 * d[0], b[1] + .15 * d[1]); ctx.stroke(); ctx.lineDashOffset = 4.5 * s; }
      ctx.lineDashOffset = 0;
    });
    ctx.setLineDash([]);
  }
  const shown = shape();
  path(shown, '#ff3d2e', !!corners && lined());
  for (const [x, y] of points) for (const [r, c] of [[8, '#fff'], [6.5, '#ff3d2e']]) {
    ctx.strokeStyle = c; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.arc(x, y, r * s, 0, 7); ctx.stroke();
  }
  ctx.font = `700 ${15 * s}px system-ui, sans-serif`; ctx.lineWidth = 4 * s; ctx.strokeStyle = '#fff'; ctx.fillStyle = '#c22f1d'; ctx.lineJoin = 'round';
  shown.forEach(([x, y], i) => { ctx.strokeText(i + 1, x + 11 * s, y - 9 * s); ctx.fillText(i + 1, x + 11 * s, y - 9 * s); });  // 결과의 '1–2'가 어디인지 알게
}
function magnify([x, y], clientX) {
  const l = $('loupe'), c = l.getContext('2d'), n = 26;
  l.hidden = false;
  l.style.left = clientX > innerWidth / 2 ? '8px' : 'auto'; l.style.right = clientX > innerWidth / 2 ? 'auto' : '8px';
  c.imageSmoothingEnabled = false; c.fillStyle = '#888'; c.fillRect(0, 0, 260, 260);
  c.drawImage(ready(photo).src, x - n / 2, y - n / 2, n, n, 0, 0, 260, 260);
  c.strokeStyle = '#ff3d2e'; c.lineWidth = 2; c.beginPath(); c.moveTo(130, 0); c.lineTo(130, 260); c.moveTo(0, 130); c.lineTo(260, 130); c.stroke();
}

const fingers = new Map();
let beside = null;
view.onpointerdown = e => {
  if (e.isPrimary) { fingers.clear(); from = tapped = null; }  // 손을 뗀 신호를 못 받은 손가락이 남아 있지 않게
  if (!photo || e.timeStamp < calm || !e.isPrimary && !fingers.size) return;
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  view.setPointerCapture(e.pointerId);
  if (fingers.size > 1) {  // 두 손가락이면 방금 찍힌 점을 취소하고 확대로 바꾼다
    if (from && fresh) points.pop();
    from = tapped = beside = null; picked = -1; $('loupe').hidden = true; draw();
    return;
  }
  const s = scale(), p = at(e.clientX, e.clientY);
  picked = points.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 20 * s);
  fresh = picked < 0;
  beside = !fresh && !auto && corners && Math.hypot(points[picked][0] - p[0], points[picked][1] - p[1]) > 10 * s ? { p, x: e.clientX, y: e.clientY } : null;  // 점 바로 옆을 눌렀다
  if (fresh && auto) { tapped = [e.clientX, e.clientY]; return; }
  if (fresh) {
    if (!corners && points.length === 4) return;
    picked = points.push(p) - 1;
  }
  from = [e.clientX, e.clientY];
  draw(); magnify(points[picked], e.clientX);
};
view.onpointermove = e => {
  if (!photo || !fingers.has(e.pointerId)) return;
  if (fingers.size === 2) {
    const [a, b] = fingers.values(), mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const hold = at(...mid(a, b)), before = gap(a, b);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const [c, d] = fingers.values();
    zoomTo(zoom.k * gap(c, d) / Math.max(before, 1), hold, ...mid(c, d));
    return;
  }
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (!from || !points[picked]) return;  // 끄는 중에 다른 손가락으로 지운 점
  const d = [e.clientX - from[0], e.clientY - from[1]], g = scale() * (Math.hypot(...d) < 3 ? .2 : 1);  // 천천히 끌면 세밀하게
  points[picked] = [points[picked][0] + d[0] * g, points[picked][1] + d[1] * g];
  from = [e.clientX, e.clientY]; draw(); magnify(points[picked], e.clientX);
};
view.onpointerup = view.onpointercancel = e => {
  fingers.delete(e.pointerId);
  if (tapped) {
    const still = e.type === 'pointerup' && Math.hypot(e.clientX - tapped[0], e.clientY - tapped[1]) < 12;
    tapped = null;
    if (still) choose(at(e.clientX, e.clientY));
    return;
  }
  if (!from) return;
  from = null; $('loupe').hidden = true;
  if (beside && e.type === 'pointerup' && Math.hypot(e.clientX - beside.x, e.clientY - beside.y) < 3) { picked = points.push(beside.p) - 1; fresh = true; draw(); }  // 끌지 않았으면 가까운 새 모서리다
  beside = null;
  if (e.type === 'pointercancel' && fresh && points[picked]) { points.splice(picked, 1); picked = -1; draw(); return update(); }  // 전화나 화면 밀기로 끊긴 터치
  if (fresh) snap();
  if (fresh && held && points.length === 5) { points = points.map((p, i) => p === held.to[i] ? held.from[i] : p); held = null; virtual = false; draw(); }
  if (!corners && small() && zoom.k === 1 && points.length === 1) {  // 첫 터치는 카드 쪽으로 확대만 한다
    const p = points.pop(), r = view.getBoundingClientRect();
    zoomTo(Math.min(2, Math.max(photo.src.width, photo.src.height) / 1000), p, r.left + r.width / 2, r.top + r.height / 2);  // 너무 키우면 카드 모서리가 화면 밖으로 나간다
    calm = performance.now() + 400;
  }
  update();
};
view.addEventListener('wheel', e => { if (!photo) return; e.preventDefault(); zoomTo(zoom.k * Math.exp(-e.deltaY / 300), at(e.clientX, e.clientY), e.clientX, e.clientY); }, { passive: false });
view.onkeydown = e => {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d || !points[picked]) return;
  e.preventDefault(); points[picked] = points[picked].map((v, i) => v + d[i]); draw(); update();
};
$('undo').onclick = () => {
  if (auto && points.length) { points = []; spot = null; } else if (points.length) points.pop(); else if (corners) return reset();
  virtual = false; snap();
  picked = points.length - 1; draw(); update();
};
$('clear').onclick = () => { if (photo) reset(); };

function snap() {  // 대충 찍은 네 점을 물체 테두리에 맞추고, 네 변을 연장해 만나는 점을 모서리로. 둥근 모서리도 바깥 꼭짓점으로 잡힌다
  if (auto || !corners || lined() || points.length !== 4) return;
  const order = shape(), L = order.reduce((t, p, i) => t + Math.hypot(p[0] - order[(i + 1) % 4][0], p[1] - order[(i + 1) % 4][1]), 0) / 4;
  const near = q => {  // 찍은 점마다 가장 가까운 모서리를 짝지어, 모두 가까우면 찍은 순서대로 돌려준다
    if (!q) return null;
    const out = points.map(p => q.reduce((b, c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < Math.hypot(b[0] - p[0], b[1] - p[1]) ? c : b));
    return new Set(out).size === 4 && out.every((c, i) => Math.hypot(c[0] - points[i][0], c[1] - points[i][1]) < .2 * L) ? out : null;
  };
  const middle = [0, 1].map(k => points.reduce((t, p) => t + p[k], 0) / 4);
  let q = null;
  try { q = near(findRef(grayOf(photo), order, .12)); } catch { /* 곧은 변이 뚜렷하지 않다 */ }  // 곧은 변: 픽셀보다 세밀하게 맞춘 선의 교점
  if (!q) q = near(patch(middle));  // 옆이 부푼 물체: 색 영역의 바깥 접선. 둘 다 못 찾으면 찍은 대로 둔다
  if (q) { const from = points; points = q.map(c => [...c]); held = { from, to: points.slice() }; picked = -1; virtual = true; draw(); }
}
// 점들을 가운데를 둘러 도는 순서로
const ring = ps => { const c = [0, 1].map(k => ps.reduce((s, p) => s + p[k], 0) / ps.length), a = p => Math.atan2(p[1] - c[1], p[0] - c[0]); return [...ps].sort((p, q) => a(p) - a(q)); };
const convex = q => q.every((a, i) => { const b = q[(i + 1) % q.length], c = q[(i + 2) % q.length]; return (b[0] - a[0]) * (c[1] - b[1]) > (b[1] - a[1]) * (c[0] - b[0]); });
// 면적을 잴 둘레. 순서가 엇갈리게 찍었어도 볼록한 모양이면 답이 하나라 바로잡는다. 오목하면 짐작하지 않고 'crossed'로 알린다. 찍은 점 자체는 그대로 둔다
function shape() {
  if (corners && lined() || points.length < 4 || !crosses(points)) return points;
  const q = ring(points);
  return convex(q) ? q : points;
}
function refSize() {
  if ($('ref').value !== 'custom') return REFS[$('ref').value];
  const a = [toMm('cw'), toMm('ch')];
  if (!a.every(v => v > 0 && v < 1e5)) throw Error('badSize');
  return a.sort((x, y) => y - x);
}
function update() {
  result = null;
  try {
    if (!photo) return;
    if (!corners) {
      if (points.length === 4) {
        if (crosses(points)) points = ring(points);
        try { corners = findRef(grayOf(photo), points); } catch (err) {  // 어둡거나 흐려 못 찾은 사진은 누른 자리를 쓰되, 기준의 모양과 맞을 때만
          if (!missing || err.message !== 'noEdge' || misfit(points, refSize(), photo.cam) > .03) throw err;
          corners = points; rough = true;
        }
        points = []; picked = -1; zoom = { k: 1, x: 0, y: 0 }; calm = performance.now() + 400; draw(); say(lined() ? 'tapLine' : 'tapObj');
      } else askRef();
    } else if (points.length < (lined() ? 2 : 3)) say(auto ? found && !points.length ? 'refFound' : 'pickObj' : lined() ? 'tapLine' : 'tapObj');
    else {
      const lift = toMm('lift') || 0;
      result = measure({ corners, points: shape(), ref: refSize(), cam: photo.cam, lift: Math.max(0, lift), open: lined(), grip: rough ? 2 : .3,
        click: auto ? Math.max(1, Math.max(photo.src.width, photo.src.height) / 1000) : 1 });  // 자동 윤곽은 줄인 사진에서 찾아 그만큼 덜 세밀하다
      const { sides, sideErrors, total, totalError, area, areaError } = result;  // 점이 많으면 짧은 변 하나가 아니라 전체로 판단한다
      const off = total ? totalError / total : sides.length > 4 ? areaError / area / 2 : Math.max(...sides.map((v, i) => sideErrors[i] / v)), bad = off > (auto ? .04 : .02);
      say(bad ? 'wide' : virtual && !lined() ? 'extended' : auto ? 'next' : 'adjust', bad);
    }
  } catch (err) {
    if (!text.en[err.message]) console.error(err);
    say(text.en[err.message] ? err.message : 'fail', true);
  } finally { show(); }
}
$('ref').onchange = () => {
  $('custom').hidden = $('ref').value !== 'custom';
  if ((found || missing && !corners) && photo && shapes) { corners = null; found = false; points = []; seek(); draw(); }  // 저절로 고른 기준은 바뀐 기준으로 다시 찾는다
  update();
};
$('cw').oninput = $('ch').oninput = $('lift').oninput = update;

function summary() {
  const { sides: s, sideErrors: e } = result, L = v => length(v, unit, lang);
  const sides = s.map((v, i) => [L(v), `± ${L(e[i])}`]), sum = s.reduce((a, b) => a + b);
  if (result.total) return { box: s.length > 1 ? `${t('total')} ${L(result.total)}` : L(s[0]), area: s.length > 1 ? `± ${L(result.totalError)}` : sides[0][1], sides: s.length > 1 ? sides : [] };
  const box = s.length === 4 ? `${L((s[0] + s[2]) / 2)} × ${L((s[1] + s[3]) / 2)}` : '';
  return { box, area: `${t('area')} ` + REGIONS[region].slice(1).map(u => area(result.area, u, lang).replaceAll(' ', '\u00a0')).join(' ≈ '), round: `${t('perimeter')} ${L(sum)}`, sides };
}
function show() {
  $('result').hidden = !result;
  if (!result) return;
  const r = summary();
  $('size').textContent = r.box; $('area').textContent = r.area; $('round').textContent = r.round || '';
  $('sides').replaceChildren(...r.sides.map(([v, e], i) => {
    const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
    a.textContent = `${i + 1}–${result.total ? i + 2 : (i + 1) % r.sides.length + 1}`; b.textContent = `${v} ${e}`; li.append(a, b); return li;
  }));
}
$('share').onclick = async () => {
  const r = summary(), msg = [r.box, r.box && !result.total ? '' : r.sides.map(s => s[0]).join(', '), result.total ? '' : r.area, 'Zerotape'].filter(Boolean).join('\n');
  try {
    if (window.Capacitor?.getPlatform?.() === 'android') await window.Capacitor.nativePromise('Photo', 'share', { text: msg });  // 안드로이드 웹 화면에는 공유 기능이 없다
    else if (navigator.share) await navigator.share({ text: msg }); else await navigator.clipboard.writeText(msg);
  } catch (e) { if (!['AbortError', 'InvalidStateError'].includes(e.name)) say('fail', true); }
};

// 카메라 확인: 그림대로 카드를 세 방향에서 찍으면 이 휴대폰의 렌즈 값을 구해 저장한다
const SIDES = ['front', 'left', 'right'];  // guide.js의 SPOTS와 같은 순서
let shots = [], testCam = null, note = null;  // note: [글 이름, 문제인지]
function step() {
  const done = shots.length === SIDES.length, key = SIDES[Math.min(shots.length, 2)];
  $('count').textContent = done ? '' : `${shots.length + 1}/${SIDES.length}`;
  $('checksay').textContent = done ? t('checkDone') : [note && t(note[0]), t(key)].filter(Boolean).join(' ');
  $('checksay').classList.toggle('bad', !!note?.[1]);
  $('guide').innerHTML = guide(shots.length, inputUnit() === 'in' ? '12 in' : '30 cm');
  $('snapsay').textContent = `${t('take')} ${shots.length + 1}/${SIDES.length}`;
  $('snap').hidden = $('tip').hidden = done;
}
function page(id) { for (const s of ['home', 'check', 'work']) $(s).hidden = s !== id; $('setup').hidden = id === 'check'; scrollTo(0, 0);
  if (id !== 'home' && !history.state) history.pushState(1, '');  // 뒤로 가기를 누르면 앱이 꺼지는 대신 앞 화면으로
}
// 안드로이드 앱(MainActivity)이 뒤로 가기 때 부른다. 돌아갈 화면이 없으면 false
window.back = () => {
  if (opened()) { shut(); return true; }
  if (!$('home').hidden) return false;
  history.back(); return true;
};
onpopstate = () => {
  if (opened()) { shut(); history.pushState(1, ''); return; }  // 설정 창만 닫고 재던 화면은 그대로 둔다
  turn++;
  if (photo && !$('check').hidden) { page('work'); draw(); } else { close(); page('home'); }
};
function begin() { shots = []; testCam = note = null; page('check'); step(); }
$('first').querySelector('button').onclick = $('recheck').onclick = begin;
$('leave').onclick = () => history.back();
$('test').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const now = ++turn;
  let p;
  $('test').disabled = true; $('checksay').textContent = t('finding'); $('checksay').classList.remove('bad');
  await new Promise(r => requestAnimationFrame(() => setTimeout(r)));  // 안내를 먼저 그린다
  try {
    p = await load(file).catch(err => { console.warn(String(err)); throw Error(err.message === 'badPhoto' ? 'badPhoto' : 'fail'); });
    if (now !== turn) return;
    if (tiny(p)) throw Error('lowRes');
    if (p.cam.source === 'zoom' || testCam && testCam.key !== p.cam.key) { shots = []; testCam = null; throw Error('mixLens'); }
    let c = bestRef(p, outlines(p), REFS.card, 12, .02);
    if (!c) { retry(p); c = bestRef(p, outlines(p), REFS.card, 12, .02); }
    if (!c) throw Error(p.why === 'unseen' ? 'noCard' : p.why);
    const { tilt, long } = stance(c, REFS.card, p.cam);
    if (tilt < 30 || tilt > 60) throw Error('badAngle');
    if (long !== shots.length > 0) throw Error('badSide');
    testCam = p.cam; shots.push(c.map(([x, y]) => [x - p.cam.cx, y - p.cam.cy])); note = ['good'];  // 가로·세로로 찍은 사진이 섞여도 되게 가운데 기준으로
    if (shots.length === SIDES.length) {
      const { cx, cy } = testCam, all = shots.map(s => s.map(([x, y]) => [x + cx, y + cy]));
      try { cams[testCam.key] = calibrate(all, REFS.card, testCam); } catch (err) { shots = []; testCam = null; throw err; }
      $('first').hidden = true; store.set({ lang, region, unit, cams });
    }
  } catch (err) { if (!text.en[err.message]) console.error(err); note = [text.en[err.message] ? err.message : 'fail', true]; }
  finally { drop(p); $('test').disabled = false; if (now === turn) step(); }
};
$('first').hidden = Object.keys(cams).length > 0;
addEventListener('resize', draw);
// 다른 앱(카메라, 사진, 메신저)을 다녀오면 사진을 다시 그린다
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
addEventListener('pageshow', draw);
view.addEventListener('contextrestored', draw);
for (const type of ['error', 'unhandledrejection']) addEventListener(type, () => say('fail', true));  // 예상 못 한 오류도 조용히 멈추지 않고 알린다
translate();
