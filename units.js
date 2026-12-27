// 나라별 길이·면적 표시. 입력은 항상 mm, mm².
const TSUBO = 400 / 121 * 1e6;
export const AREAS = { m2: [1e6, 'm²'], ft2: [92903.04, 'ft²'], pyeong: [TSUBO, '평'], tsubo: [TSUBO, '坪'],
  jo: [1.62e6, '畳'],  // 일본 부동산 광고 기준: 1첩은 1.62m² 이상
  cm2: [100, 'cm²'], in2: [645.16, 'in²'] };
// [길이 단위, 함께 보여 줄 면적]
export const REGIONS = {
  US: ['ftin', 'ft2'], CA: ['cm', 'm2', 'ft2'], GB: ['cm', 'm2', 'ft2'], AU: ['mm', 'm2'], NZ: ['mm', 'm2'],
  KR: ['cm', 'm2', 'pyeong'], JP: ['cm', 'm2', 'tsubo', 'jo'], VN: ['cm', 'm2'],
  ES: ['cm', 'm2'], FR: ['cm', 'm2'], PT: ['cm', 'm2'], OTHER: ['cm', 'm2'] };
export const LENGTHS = ['mm', 'cm', 'm', 'in', 'ftin'];

const number = (v, digits, lang) => new Intl.NumberFormat(lang, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);

function inches(mm, feet) {  // 줄자처럼 1/16인치까지
  let n = Math.round(mm / 25.4 * 16);
  const ft = feet ? Math.floor(n / 192) : 0;
  n -= ft * 192;
  const whole = Math.floor(n / 16);
  let top = n % 16, bottom = 16;
  while (top && top % 2 === 0) { top /= 2; bottom /= 2; }
  const inch = [whole || !top ? whole : '', top ? `${top}/${bottom}` : ''].filter(v => v !== '').join(' ') + '″';
  return ft ? `${ft}′ ${inch}` : inch;
}

export function length(mm, unit, lang) {
  if (unit === 'in' || unit === 'ftin') return inches(mm, unit === 'ftin');
  const [size, digits] = { mm: [1, 0], cm: [10, 1], m: [1000, 3] }[unit];
  return `${number(mm / size, digits, lang)} ${unit}`;
}

export function area(mm2, unit, lang) {
  if (unit === 'm2' && mm2 < 1e5) unit = 'cm2';
  if (unit === 'ft2' && mm2 < 92903) unit = 'in2';
  const [size, name] = AREAS[unit], v = mm2 / size;
  return `${number(v, v < 10 ? 3 : v < 100 ? 2 : 1, lang)} ${name}`;
}

// 첫 언어만 본다. 둘째 언어인 영어 때문에 독일 사람에게 피트가 나오면 안 된다.
export function regionOf(langs) {
  for (const l of langs) {
    try { const r = new Intl.Locale(l).maximize().region; return REGIONS[r] ? r : 'OTHER'; } catch { /* 잘못된 언어 표기 */ }
  }
  return 'OTHER';
}
