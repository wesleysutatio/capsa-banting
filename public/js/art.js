// Drawings: suits, court cards, batik pattern, animal avatars and icons. All plain SVG.
import { RANKS, SUITS } from '../shared/engine.js';

const SUIT_PATH = {
  S: 'M12 1C9 6 2 9.5 2 15a4.700 4.700 0 0 0 8.600 2.700L9 23h6l-1.600-5.300A4.700 4.700 0 0 0 22 15C22 9.500 15 6 12 1z',
  H: 'M12 22C5 16.500 1.500 12.500 1.500 8A5.600 5.600 0 0 1 12 5a5.600 5.600 0 0 1 10.500 3c0 4.500-3.500 8.500-10.500 14z',
  D: 'M12 1l8.500 11L12 23 3.500 12z',
  C: 'M12 1.500a5 5 0 0 0-4.300 7.600A5 5 0 1 0 10.500 17L9 23h6l-1.500-6a5 5 0 1 0 2.800-7.900A5 5 0 0 0 12 1.500z',
};
const SUIT_WORD = { D: 'Diamonds', C: 'Clubs', H: 'Hearts', S: 'Spades' };
export const suitSvg = (s) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${SUIT_PATH[s]}"/></svg>`;

const COURT = {
  J: '<path d="M5 21h14v-3H5zM6 16c-1-5-3-7-4-8 3-1 5 0 6.500 2C9 6 10 4 12 2c2 2 3 4 3.500 8C17 8 19 7 22 8c-1 1-3 3-4 8z"/><circle cx="2.600" cy="7" r="1.800"/><circle cx="21.400" cy="7" r="1.800"/><circle cx="12" cy="2.300" r="1.800"/>',
  Q: '<path d="M5 21h14v-3H5zM5.300 16L2 7l5.500 4L12 4l4.500 7L22 7l-3.300 9z"/><circle cx="2.300" cy="5.800" r="1.700"/><circle cx="12" cy="3" r="1.900"/><circle cx="21.700" cy="5.800" r="1.700"/>',
  K: '<path d="M4 21h16v-3H4zM5 16C1 12 1 7 5.500 7 8 7 10 8.500 11 11V6.500H8.500V4.500H11V2h2v2.500h2.500v2H13V11c1-2.500 3-4 5.500-4C23 7 23 12 19 16z"/>',
};

export const isRed = (c) => (c & 3) === 0 || (c & 3) === 2;
export const cardLabel = (c) => `${RANKS[c >> 2]} of ${SUIT_WORD[SUITS[c & 3]]}`;

export function cardEl(c) {
  const r = RANKS[c >> 2];
  const s = SUITS[c & 3];
  const d = document.createElement('div');
  d.className = `card${isRed(c) ? ' red' : ''}${r === '2' ? ' two' : ''}`;
  d.dataset.c = c;
  d.innerHTML = `<i class="crack"><svg viewBox="0 0 56 80" preserveAspectRatio="none"><path d="M38 0l-7 16 9 9-13 15 6 12-10 13 3 15M40 25l16 5M27 40L0 47"/></svg></i>
    <b class="ix">${r}${suitSvg(s)}</b><span class="pip">${COURT[r] ? `<svg viewBox="0 0 24 24"><g fill="currentColor">${COURT[r]}</g></svg>` : suitSvg(s)}</span>`;
  return d;
}

let uid = 0;
export function kawung(color = '#fff', size = 40) {
  const id = `kw${uid++}`;
  const petals = [[10, 10, 45], [30, 10, -45], [10, 30, -45], [30, 30, 45]]
    .map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="12" ry="6.500" transform="rotate(${r} ${x} ${y})"/>`).join('');
  return `<svg class="kawung" width="100%" height="100%" aria-hidden="true"><pattern id="${id}" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="scale(${size / 40})"><g fill="none" stroke="${color}" stroke-width="1.800">${petals}</g><circle cx="20" cy="20" r="1.800" fill="${color}"/><circle r="1.800" fill="${color}"/></pattern><rect width="100%" height="100%" fill="url(#${id})"/></svg>`;
}

export const AVATARS = ['cat', 'bear', 'frog', 'fox', 'owl', 'panda', 'rabbit', 'tiger'];
const LOOK = { // fur, light, background
  cat: ['#e8a34c', '#fff1d8', '#6b3a52'], bear: ['#8d5d43', '#f0d2b4', '#2f6f78'], frog: ['#77b255', '#e9f5cf', '#d79a46'],
  fox: ['#d8603c', '#ffe9da', '#33507d'], owl: ['#6d7fb3', '#e8ecfa', '#a85a4a'], panda: ['#f5f1e8', '#2b2b2f', '#4f8f72'],
  rabbit: ['#d9cfe0', '#ffffff', '#b0567a'], tiger: ['#f09a37', '#fff4e2', '#2d5a4c'],
};
const point = (a) => `<path d="M12 28L13 9l13 9zM48 28L47 9l-13 9z" fill="${a}"/>`;
const round = (a, b) => `<circle cx="14" cy="18" r="8" fill="${a}"/><circle cx="46" cy="18" r="8" fill="${a}"/><circle cx="14" cy="18" r="4" fill="${b}"/><circle cx="46" cy="18" r="4" fill="${b}"/>`;
const EARS = {
  cat: point, tiger: round, bear: round,
  fox: (a) => `<path d="M10 30L11 6l16 13zM50 30L49 6 33 19z" fill="${a}"/>`,
  frog: (a) => `<circle cx="19" cy="18" r="9" fill="${a}"/><circle cx="41" cy="18" r="9" fill="${a}"/>`,
  owl: (a) => `<path d="M12 26L10 9l18 9zM48 26l2-17-18 9z" fill="${a}"/>`,
  panda: (a, b) => round(b, b),
  rabbit: (a) => `<ellipse cx="21" cy="12" rx="6" ry="13" fill="${a}"/><ellipse cx="39" cy="12" rx="6" ry="13" fill="${a}"/><ellipse cx="21" cy="13" rx="2.600" ry="8" fill="#e8a3b8"/><ellipse cx="39" cy="13" rx="2.600" ry="8" fill="#e8a3b8"/>`,
};
const MASK = {
  cat: (b) => `<ellipse cx="30" cy="41" rx="10" ry="7" fill="${b}"/><path d="M27 37h6l-3 3.500z" fill="#a84a4a"/><path d="M4 38l12 2M56 38l-12 2" stroke="#fff" stroke-width="1.300"/>`,
  tiger: (b) => `<ellipse cx="30" cy="42" rx="11" ry="8" fill="${b}"/><path d="M27 37h6l-3 3.500z" fill="#a84a4a"/><path d="M30 17v7M24 18l1.500 5M36 18l-1.500 5M10 33l7 1.500M10 39l7 .5M50 33l-7 1.500M50 39l-7 .5" stroke="#4a2a12" stroke-width="2.200" stroke-linecap="round"/>`,
  fox: (b) => `<path d="M12 36q18 4 18 18 0-14 18-18-2 18-18 20Q14 54 12 36z" fill="${b}"/><circle cx="30" cy="44" r="3" fill="#1c1a1a"/>`,
  bear: (b) => `<ellipse cx="30" cy="42" rx="10" ry="8" fill="${b}"/><ellipse cx="30" cy="38.500" rx="3.600" ry="2.600" fill="#1c1a1a"/>`,
  frog: () => '<path d="M17 37q13 11 26 0" fill="none" stroke="#2c5220" stroke-width="2.600" stroke-linecap="round"/>',
  owl: () => '<path d="M26 37h8l-4 7z" fill="#f4b860"/>',
  panda: (b) => `<ellipse cx="21" cy="32" rx="6" ry="7" transform="rotate(25 21 32)" fill="${b}"/><ellipse cx="39" cy="32" rx="6" ry="7" transform="rotate(-25 39 32)" fill="${b}"/><ellipse cx="30" cy="41" rx="3.400" ry="2.400" fill="${b}"/><path d="M25 45q5 4 10 0" fill="none" stroke="${b}" stroke-width="1.800" stroke-linecap="round"/>`,
  rabbit: (b) => `<ellipse cx="30" cy="42" rx="9" ry="7" fill="${b}"/><path d="M27.500 38h5L30 41z" fill="#d9718f"/><path d="M28 45h4v4h-4z" fill="#fff" stroke="#cbbfd2" stroke-width=".8"/>`,
};
const avatarCache = {};
export function avatar(kind) {
  const k = LOOK[kind] ? kind : 'cat';
  return (avatarCache[k] ||= (() => {
    const [a, b, bg] = LOOK[k];
    const [ey, ex] = k === 'frog' ? [18, [19, 41]] : [31, [22, 38]];
    const white = { owl: 8, frog: 5.500, panda: 2 }[k] || 0;
    const eyes = ex.map((x) => `<circle cx="${x}" cy="${ey}" r="${k === 'panda' ? 3.600 : white}" fill="#fff"/><circle cx="${x}" cy="${ey}" r="${k === 'panda' ? 1.900 : 3}" fill="#1c1a1a"/>`).join('');
    return `<svg viewBox="0 0 60 60" aria-hidden="true"><rect width="60" height="60" fill="${bg}"/>${EARS[k](a, b)}<ellipse cx="30" cy="35" rx="21" ry="19" fill="${a}"/>${MASK[k](b)}${eyes}</svg>`;
  })());
}

const ICONS = {
  rules: '<path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>',
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  sound: '<path d="M9 18V5l11-2v13"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="17.500" cy="16" r="2.500"/>',
  reset: '<path d="M4 5v6h6"/><path d="M5 11a8 8 0 1 1-.500 5"/>',
  fresh: '<rect x="3.500" y="6.500" width="10.500" height="14" rx="2.200"/><path d="M8 3.500h9.300a2.200 2.200 0 0 1 2.200 2.200V17"/><path d="M8.750 11v5M6.250 13.500h5"/>',
  back: '<path d="M15 4l-8 8 8 8"/>',
  exit: '<path d="M10 4H5v16h5M9 12h11M16 8l4 4-4 4"/>',
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  eye: '<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 4-7 8-7s8 2 8 7"/>',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;

export const LAMP = '<svg class="lamp" viewBox="0 0 230 100" aria-hidden="true"><path d="M115 0v30" stroke="#d9a25a" stroke-width="2.500"/><path d="M58 84Q62 30 115 28q53 2 57 56z" fill="#c98a3f"/><path d="M58 84Q62 30 115 28M172 84Q168 30 115 28M85 84Q88 36 115 28M145 84Q142 36 115 28M115 28v56M64 62h102M76 45h78" stroke="#7a4a1d" stroke-width="2" fill="none"/><ellipse cx="115" cy="84" rx="57" ry="9" fill="#ffe6ac"/></svg>';
