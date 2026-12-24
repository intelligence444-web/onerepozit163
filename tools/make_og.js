// Картинки превью для соцсетей и мессенджеров (1200×630): assets/og-image.png и landengine/assets/og-image.png.
// Запуск из корня репозитория: node tools/make_og.js  (шрифт Onest берётся из landengine/assets/fonts)
// Тексты — в CARDS ниже. Цифры брать только подтверждённые (CLAUDE.md, «Подтверждённые факты»).
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const font = (f) => "data:font/woff2;base64," + fs.readFileSync(path.join(ROOT, "landengine/assets/fonts", f)).toString("base64");

const CARDS = [
  {
    out: "assets/og-image.png",
    sub: "в&nbsp;недвижимости", ls: ".297em",
    title: "Клиенты на&nbsp;квартиры<br>в&nbsp;новостройках",
    text: "Для застройщиков, агентств и&nbsp;риелторов: от&nbsp;30&nbsp;заявок в&nbsp;месяц,<br>цена заявки от&nbsp;<b>550&nbsp;₽</b>",
    chips: ["Яндекс Директ", "Авито Реклама", "VK Реклама"],
  },
  {
    out: "landengine/assets/og-image.png",
    sub: "лендинги и&nbsp;сайты", ls: ".198em",
    title: "Лендинг под&nbsp;ключ",
    text: "Готовый к&nbsp;заявкам. Запуск за&nbsp;7&nbsp;дней, <b>от&nbsp;25&nbsp;000&nbsp;₽</b>",
    chips: [],
  },
];

const html = (c) => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><style>
@font-face { font-family: Onest; font-weight: 300 700; src: url(${font("onest-cyrillic.woff2")}); unicode-range: U+0400-045F; }
@font-face { font-family: Onest; font-weight: 300 700; src: url(${font("onest-latin.woff2")}); unicode-range: U+0000-00FF, U+2000-206F; }
@font-face { font-family: Onest; font-weight: 300 700; src: url(${font("onest-ruble.woff2")}); unicode-range: U+20BD; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; font-family: Onest, sans-serif; color: #15171a; background: #fff; position: relative; }
body::before { content: ""; position: absolute; inset: -20% -10% -20% 45%; background:
  radial-gradient(40% 45% at 55% 30%, rgba(98, 230, 180, .28), transparent 70%),
  radial-gradient(35% 40% at 85% 65%, rgba(120, 220, 230, .22), transparent 70%),
  radial-gradient(30% 35% at 40% 80%, rgba(184, 134, 47, .10), transparent 70%); filter: blur(10px); }
.wrap { position: relative; display: flex; flex-direction: column; height: 100%; padding: 72px 84px; }
.logo { display: flex; align-items: center; gap: 16px; }
.logo svg { width: 54px; height: auto; overflow: visible; }
.wm { display: inline-flex; flex-direction: column; line-height: 1.05; }
.wm b { font-size: 30px; font-weight: 700; }
.wm small { margin-top: 5px; font-size: 21.2px; font-weight: 600; letter-spacing: ${c.ls}; margin-right: -${c.ls}; text-transform: uppercase; white-space: nowrap; color: #8f6416; }
h1 { margin-top: ${c.chips.length ? 52 : 120}px; font-size: ${c.chips.length ? 76 : 104}px; line-height: 1.04; letter-spacing: -0.03em; font-weight: 700; }
p { margin-top: 30px; font-size: 30px; line-height: 1.5; color: #5b616b; }
p b { color: #8f6416; font-weight: 700; }
.chips { display: flex; gap: 14px; margin-top: auto; }
.chips span { padding: 16px 24px; border: 1.5px solid #dde1e7; border-radius: 999px; background: #fff; font-size: 22px; font-weight: 600; }
</style></head><body><div class="wrap">
<div class="logo"><svg viewBox="0 0 69 64" fill="none" stroke-width="3.2"><polygon points="42,2 17,46 67,46" stroke="#a8f0d8"/><polygon points="27,11 3,54 51,54" stroke="#38936f"/><polygon points="42,21 20,61 64,61" stroke="#178e65"/></svg>
<span class="wm"><b>Рекламный движок</b><small>${c.sub}</small></span></div>
<h1>${c.title}</h1><p>${c.text}</p>
${c.chips.length ? `<div class="chips">${c.chips.map((t) => `<span>${t}</span>`).join("")}</div>` : ""}
</div></body></html>`;

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  for (const c of CARDS) {
    await p.setContent(html(c));
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(ROOT, c.out) });
    console.log("готово:", c.out);
  }
  await b.close();
})();
