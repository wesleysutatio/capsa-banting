// Draws the app icons. Needs Playwright: node scripts/make_icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cardEl, kawung } from '../public/js/art.js';

const { chromium } = createRequire(import.meta.url)('playwright');
void cardEl;
const spade = 'M12 1C9 6 2 9.500 2 15a4.700 4.700 0 0 0 8.600 2.700L9 23h6l-1.600-5.300A4.700 4.700 0 0 0 22 15C22 9.500 15 6 12 1z';
const b = await chromium.launch();
for (const size of [180, 192, 512]) {
  const p = await b.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: size / 512 });
  await p.setContent(`<style>*{margin:0}body{width:512px;height:512px;background:radial-gradient(circle at 50% 35%,#2f8264,#0f3f33 80%);position:relative;overflow:hidden}
    .k{position:absolute;inset:0;opacity:.13}.c{position:absolute;left:146px;top:101px;width:220px;height:310px;border-radius:28px;background:linear-gradient(160deg,#fffaf0,#f4e8d0);box-shadow:0 14px 34px #0008}
    .c.a{transform:rotate(-17deg) translate(-44px,6px);background:linear-gradient(150deg,#ffe9b0,#f0c267)}.c.b{transform:rotate(9deg) translate(16px,0)}.c svg{position:absolute;left:38px;top:80px;width:144px}</style>
    <div class="k">${kawung('#fff', 96)}</div><div class="c a"></div><div class="c b"><svg viewBox="0 0 24 24"><path fill="#1d2522" d="${spade}"/></svg></div>`);
  await p.screenshot({ path: fileURLToPath(new URL(`../public/icons/icon-${size}.png`, import.meta.url)) });
}
await b.close();
