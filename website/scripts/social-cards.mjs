// Rebuilds public/social/<language>.png, the 1200 × 627 card that LinkedIn and others show for a link to the site.
//   pnpm build && node scripts/social-cards.mjs       (needs Playwright's Chromium, from apps/demo)
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const website = join(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = createRequire(join(website, "../apps/demo/package.json"))("@playwright/test");
const pixels = JSON.parse(readFileSync(join(website, "src/assets/spot/pixels.json"), "utf8"));
const font = pathToFileURL(
  join(
    website,
    "node_modules/@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2",
  ),
).href;

const cards = {
  en: [
    "Which one is the bug?",
    "A coffee costs one euro more",
    "The title moved, and nobody can see it",
    "Visual testing for Playwright and Cypress",
  ],
  es: [
    "¿Cuál de los dos es un fallo?",
    "Un café cuesta un euro más",
    "El título se movió y nadie puede verlo",
    "Tests visuales para Playwright y Cypress",
  ],
  fr: [
    "Lequel des deux est un bug ?",
    "Un café coûte un euro de plus",
    "Le titre a bougé et personne ne le voit",
    "Tests visuels pour Playwright et Cypress",
  ],
};
const eye =
  "M4 60 C 34 14, 96 2, 146 30 C 170 44, 184 58, 190 70 C 158 104, 98 118, 52 98 C 28 88, 12 74, 4 60 Z";
const half = (id, color, count, text) => `
  <div class="half" style="--c:${color}">
    <svg viewBox="0 0 194 122"><clipPath id="${id}"><path d="${eye}"/></clipPath><g ${id === "b" ? 'transform="translate(194 0) scale(-1 1)"' : ""}><path d="${eye}" fill="#1d4048"/><g clip-path="url(#${id})"><ellipse cx="100" cy="58" rx="40" ry="50" fill="#06100f"/><ellipse class="shine" cx="100" cy="58" rx="32" ry="42" fill="${color}"/></g></g></svg>
    <p><b>${count}</b> px</p><p class="what">${text}</p>
  </div>`;

mkdirSync(join(website, "public/social"), { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 627 } });
await page.goto(pathToFileURL(join(website, "package.json")).href);
for (const [language, [title, price, nudge, tagline]] of Object.entries(cards)) {
  await page.setContent(`<!doctype html><html lang="${language}"><meta charset="utf-8"><style>
    @font-face{font-family:A;src:url("${font}");font-weight:200 800}
    *{margin:0;box-sizing:border-box} body{width:1200px;height:627px;padding:46px 64px 40px;display:grid;grid-template-rows:auto 1fr auto;background:#0b181a;color:#fbf2e2;font-family:A}
    h1{font-size:70px;line-height:1;letter-spacing:-.028em;font-weight:760}
    .halves{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center} .half{display:grid;grid-template-columns:240px 1fr;column-gap:26px;align-items:center}
    svg{grid-row:span 2;width:240px;overflow:visible} .shine{filter:drop-shadow(0 0 18px var(--c))} p{align-self:end;font-size:40px;color:var(--c)} b{font-size:84px;line-height:.95;letter-spacing:-.03em} .what{align-self:start;margin-top:8px;font-size:27px;line-height:1.25;color:#cdd6d0}
    footer{display:flex;justify-content:space-between;align-items:baseline;padding-top:20px;border-top:2px solid #223c41;font-size:28px;color:#cdd6d0} footer b{font-size:38px;color:#ffcf5a;letter-spacing:-.02em}
  </style><h1>${title}</h1><div class="halves">${half("a", "#ffcf5a", pixels.price, price)}${half("b", "#58dcc4", pixels.nudge, nudge)}</div><footer><b>eyeshine</b><span>${tagline}</span></footer></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(website, "public/social", `${language}.png`) });
}
await browser.close();
