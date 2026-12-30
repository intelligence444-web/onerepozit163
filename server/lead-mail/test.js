// Проверка функции без настоящей отправки: письмо собирается транспортом nodemailer в JSON
const assert = require("assert");
const nodemailer = require("nodemailer");
const fn = require("./index");

process.env.SMTP_USER = "box@yandex.ru";
process.env.MAIL_TO = "box@yandex.ru";
process.env.ALLOWED_ORIGINS = "https://site.ru,https://intelligence444-web.github.io";
const sent = [];
const json = nodemailer.createTransport({ jsonTransport: true });
fn._setTransport({ sendMail: async (m) => { sent.push(m); return json.sendMail(m); } });

const call = (body, origin = "https://site.ru", method = "POST") =>
  fn.handler({ httpMethod: method, headers: { Origin: origin }, body: typeof body === "string" ? body : JSON.stringify(body) });

(async () => {
  const lead = { name: "Иван <script>", contact: "+7 (900) 123-45-67", request: "Лендинг и реклама", source: "Попап «Обсудить сайт и рекламу»", extras: ["Квиз", "Аналитика"], urgent: true, page: "https://site.ru/", utm: "", consent: "2026-10-28T10:00:00Z", hacker: "x", fill: 25, beh: { k: 30, p: 0, m: 200, t: 0, s: 5, wd: false } };

  let r = await call(lead);
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.headers["Access-Control-Allow-Origin"], "https://site.ru");
  const m = sent[0];
  assert.match(m.subject, /^Заявка с сайта: Иван <script>, Лендинг и реклама$/);
  assert.ok(m.html.includes("Иван &lt;script&gt;"), "HTML экранирован");
  assert.ok(m.text.includes("Дополнительно: Квиз, Аналитика") && m.text.includes("Срочно: да"));
  assert.ok(!m.text.includes("hacker") && !m.text.includes("Метки UTM"), "лишние и пустые поля не попадают в письмо");

  r = await call(lead, "https://evil.ru");
  assert.strictEqual(r.statusCode, 403, "чужой сайт");
  r = await call({}, "https://site.ru", "OPTIONS");
  assert.strictEqual(r.statusCode, 204);
  assert.strictEqual(r.headers["Access-Control-Allow-Methods"], "POST, OPTIONS");
  r = await call({ name: "Иван", contact: "+7" });
  assert.strictEqual(r.statusCode, 400, "без согласия");
  r = await call("{oops");
  assert.strictEqual(r.statusCode, 400, "битый JSON");
  r = await fn.handler({ httpMethod: "POST", headers: { origin: "https://site.ru" }, isBase64Encoded: true, body: Buffer.from(JSON.stringify(lead)).toString("base64") });
  assert.strictEqual(r.statusCode, 200, "тело в base64");


  // Защита от ботов
  {
    const S = fn._spamReason, ok = { contact: "+7 (920) 273-43-77", fill: 30 };
    assert.strictEqual(S(ok, ""), null, "живая заявка проходит");
    assert.strictEqual(S({ contact: "@ivan_petrov", fill: 10 }, ""), null, "ник в Telegram проходит");
    assert.match(S({ contact: "+7 900 123-45-67" }, ""), /без отметки/, "прислали в обход сайта");
    assert.match(S({ ...ok, fill: 1 }, ""), /за 1 с/, "слишком быстро");
    assert.match(S({ ...ok, website: "x" }, ""), /скрытое/);
    assert.match(S({ ...ok, contact: "+7 (999) 999-99-99" }, ""), /одинаковых/);
    assert.match(S({ ...ok, contact: "+7 (100) 123-45-67" }, ""), /неверный/);
    assert.match(S({ ...ok, contact: "+7 900 123" }, ""), /неверный/);
    const t = 1e12;
    for (let i = 0; i < 3; i++) assert.strictEqual(S(ok, "1.2.3.4", t + i), null);
    assert.match(S(ok, "1.2.3.4", t + 5), /3 заявок/, "четвёртая с одного IP");
    assert.strictEqual(S(ok, "1.2.3.4", t + 11 * 60 * 1000), null, "через 10 минут снова можно");
    const before = sent.length;
    fn._setTransport({ sendMail: async (m) => { sent.push(m); return {}; } });
    const r = await call({ ...lead, fill: 1 });
    assert.strictEqual(r.statusCode, 200, "боту отвечаем «принято»");
    assert.match(JSON.parse(r.body).mail, /пропущено/);
    assert.strictEqual(sent.length, before, "письмо боту не уходит");
  }

  // Чёрный список IP и пометка «похоже на бота»
  {
    const S = fn._spamReason, ok = { contact: "+7 (920) 273-43-77", fill: 30 };
    assert.match(S(ok, "195.133.60.139"), /чёрном списке/, "IP из кода");
    process.env.BLOCKED_IPS = "5.5.5.5, 6.6.6.6";
    assert.match(S(ok, "6.6.6.6"), /чёрном списке/, "IP из переменной");
    delete process.env.BLOCKED_IPS;
    const B = fn._botSigns;
    assert.strictEqual(B(lead).note, "", "живой посетитель без пометки");
    assert.match(B(lead).behavior, /клавиш 30, вставок 0, движений мыши 200/);
    assert.match(B({ ...lead, beh: { k: 0, p: 1, m: 0, t: 12, s: 3 } }).note, /^$/, "телефон: касания и вставка");
    assert.match(B({ ...lead, beh: { k: 0, p: 0, m: 0, t: 0, s: 0 } }).note, /^ни движения мыши, ни касаний, ни прокрутки$/);
    assert.strictEqual(B({ ...lead, beh: { k: 0, p: 0, m: 111, t: 0, s: 0 } }).note, "", "автозаполнение с мышью — без пометки");
    assert.match(B({ ...lead, beh: { ...lead.beh, wd: true } }).note, /программа/);
    assert.match(B({ ...lead, beh: undefined }).note, /нет данных/);
    fn._setTransport({ sendMail: async (m) => { sent.push(m); return {}; } });
    const n = sent.length;
    await call({ ...lead, beh: { k: 0, p: 0, m: 0, t: 0, s: 0, wd: true } });
    const m = sent[n];
    assert.match(m.subject, /^⚠ Проверить: Заявка с сайта/, "пометка в теме");
    assert.ok(m.text.startsWith("⚠ Похоже на бота: браузером управляет программа"), "пометка первой строкой");
    assert.ok(m.text.includes("Поведение на сайте: клавиш 0"), "счётчики в письме");
    assert.ok(!m.text.includes("[object"), "сырые счётчики не попадают в письмо");
  }

  // SmartCaptcha
  {
    fn._setTransport({ sendMail: async (m) => { sent.push(m); return {}; } });
    process.env.SMARTCAPTCHA_SERVER_KEY = "srv";
    let asked = null;
    fn._setCaptchaFetch(async (url, opts) => { asked = String(opts.body); return { json: async () => ({ status: asked.includes("token=good") ? "ok" : "failed" }) }; });
    const base = { ...lead, fill: 30 };
    let n = sent.length;
    let r = await call({ ...base, captcha: "good" });
    assert.strictEqual(JSON.parse(r.body).mail, "ok", "капча пройдена");
    assert.ok(asked.includes("secret=srv"), "ключ сервера уходит в проверку");
    assert.ok(sent.length === n + 1 && sent[n].text.includes("Время на сайте до заявки, с: 30"), "время на сайте в письме");
    n = sent.length;
    r = await call({ ...base, captcha: "bad" });
    assert.match(JSON.parse(r.body).mail, /пропущено: капча/, "чужой токен");
    r = await call(base);
    assert.match(JSON.parse(r.body).mail, /пропущено: капча/, "без токена");
    assert.strictEqual(sent.length, n, "ботам писем нет");
    r = await call({ ...base, captcha: "unavailable" });
    assert.strictEqual(JSON.parse(r.body).mail, "ok", "капча не загрузилась — заявку не теряем");
    assert.ok(sent[sent.length - 1].text.includes("Капча: не загрузилась"), "с пометкой");
    fn._setCaptchaFetch(async () => { throw new Error("net"); });
    r = await call({ ...base, captcha: "good" });
    assert.strictEqual(JSON.parse(r.body).mail, "ok", "сервис проверки не ответил — пропускаем с пометкой");
    assert.ok(fn._maxText({ ...base, ip: "1.1.1.1", captcha_note: "x" }).includes("Время на сайте до заявки: 30 с"));
    delete process.env.SMARTCAPTCHA_SERVER_KEY;
  }
  fn._setTransport({ sendMail: async () => { throw new Error("auth"); } });
  r = await call(lead);
  assert.strictEqual(r.statusCode, 502, "почта не приняла письмо");
  console.log("Все проверки пройдены:", sent.length, "письма собрано");
})().catch((e) => { console.error(e); process.exit(1); });

// Отправка в группу MAX: метки, IP, _ym_uid; заявка не теряется, если один из каналов упал
(async () => {
  await new Promise((r) => setTimeout(r, 50));
  process.env.MAX_TOKEN = "token";
  process.env.MAX_CHAT_ID = "-123";
  const posts = [];
  fn._setFetch(async (url, opt) => { posts.push({ url, opt }); return { ok: true, text: async () => "" }; });
  const box = [];
  fn._setTransport({ sendMail: async (m) => { box.push(m); } });
  const lead = { name: "Наталья", contact: "+7 920 825-25-26", source: "Квиз «Аудит рекламы»", request: "Аудит рекламы", project: "город: Орёл; кто вы: Застройщик; Яндекс Директ", page: "https://site.ru/?utm_source=yandex", utm: "?utm_term=none.mobile.Орёл&utm_source=yandex&utm_campaign=mariupol&yclid=55", ym_uid: "1793353291284324861", referrer: "https://yandex.ru/", consent: "2026-10-30T10:00:00Z", fill: 40 };
  let r = await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, requestContext: { identity: { sourceIp: "212.59.107.98" } }, body: JSON.stringify(lead) });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(posts[0].url, "https://platform-api.max.ru/messages?chat_id=-123&disable_link_preview=true");
  assert.strictEqual(posts[0].opt.headers.Authorization, "token");
  const text = JSON.parse(posts[0].opt.body).text;
  for (const s of ["Наталья", "+7 920 825-25-26", "IP: 212.59.107.98", "Источник: yandex", "Кампания: mariupol", "Устройство: телефон", "Регион: Орёл", "yclid: 55", "_ym_uid: 1793353291284324861", "Город: <b>Орёл</b>", "Кто вы: <b>Застройщик</b>", "Проект: <b>Яндекс Директ</b>", "Страница: site.ru/"]) assert.ok(text.includes(s), s);
  assert.ok(!text.includes("undefined") && !text.includes("Тариф"), "пустые ответы не выводятся");
  assert.ok(!text.includes("utm_term") && !text.includes("Площадка"), "utm_term разобран, площадка none не выводится");
  assert.ok(text.indexOf("<b>Реклама</b>") > text.indexOf("<b>Ответы</b>") && text.indexOf("<b>Реклама</b>") < text.indexOf("<b>Технические данные</b>"), "реклама после ответов, техданные внизу");
  assert.ok(box[0].text.includes("IP: 212.59.107.98"), "IP и в письме");

  fn._setFetch(async () => ({ ok: false, status: 401, text: async () => "bad token" }));
  r = await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  assert.strictEqual(r.statusCode, 200, "MAX упал, письмо ушло");
  assert.deepStrictEqual(JSON.parse(r.body), { ok: true, mail: "ok", max: "ошибка: max 401 bad token" }, "ошибка MAX видна в ответе");
  fn._setTransport({ sendMail: async () => { throw new Error("auth"); } });
  fn._setFetch(async () => ({ ok: true, text: async () => "" }));
  r = await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  assert.strictEqual(r.statusCode, 200, "почта упала, MAX принял");
  fn._setFetch(async () => { throw new Error("net"); });
  r = await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  assert.strictEqual(r.statusCode, 502, "оба канала упали");
  // MAX не принял параметр превью — повтор без него
  const tries = [];
  fn._setTransport({ sendMail: async () => {} });
  fn._setFetch(async (url) => { tries.push(url); return tries.length === 1 ? { ok: false, status: 400, text: async () => "bad param" } : { ok: true, text: async () => "" }; });
  r = await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  assert.deepStrictEqual(JSON.parse(r.body).max, "ok");
  assert.deepStrictEqual(tries, ["https://platform-api.max.ru/messages?chat_id=-123&disable_link_preview=true", "https://platform-api.max.ru/messages?chat_id=-123"]);

  // Без MAX_CHAT_ID функция сама находит группу бота
  delete process.env.MAX_CHAT_ID;
  fn._setTransport({ sendMail: async () => {} });
  const urls = [];
  fn._setFetch(async (url) => {
    urls.push(url);
    return { ok: true, text: async () => "", json: async () => ({ updates: [{ update_type: "message_created", message: { recipient: { chat_id: 555, chat_type: "dialog" } } }, { update_type: "message_created", message: { recipient: { chat_id: -777, chat_type: "chat" } } }] }) };
  });
  await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  await fn.handler({ httpMethod: "POST", headers: { Origin: "https://site.ru" }, body: JSON.stringify(lead) });
  assert.deepStrictEqual(urls, ["https://platform-api.max.ru/updates?limit=100&timeout=0", "https://platform-api.max.ru/messages?chat_id=-777&disable_link_preview=true", "https://platform-api.max.ru/messages?chat_id=-777&disable_link_preview=true"], "группа найдена один раз");
  console.log("Проверки MAX пройдены. Пример сообщения:\n" + text);

  // Метки Директа по-русски
  const base = { name: "Тест", contact: "+79000000000", consent: "1", ip: "1.1.1.1", fill: 30, ym_uid: "17933", page: "https://ad-engine.ru/?utm_source=yandex&utm_content=" + "x".repeat(600) + "#case-arkhangelsk" };
  const direct = fn._maxText({ ...base, utm: "?utm_source=yandex&utm_medium=cpc&utm_campaign=708123&utm_content=5850542403.1930696621141105603.поиск%20клиентов%20для%20риелтора&utm_term=yandex.ru.mobile.Филипповское%20сельское%20поселение&block=search.premium.2&cr=main&etext=2202.abc&yclid=999" });
  for (const s of ["Кампания: 708123", "Ключ: поиск клиентов для риелтора", "Объявление: 1930696621141105603 — основное", "Устройство: телефон", "Регион: Филипповское сельское поселение", "Место показа: Поиск, над результатами, позиция 2", "Площадка: yandex.ru", "cr: main", "Источник: yandex / cpc", "yclid: 999", "_ym_uid: 17933", "Страница: ad-engine.ru/#case-arkhangelsk"]) assert.ok(direct.includes(s), s);
  assert.ok(!direct.includes("etext") && !direct.includes("utm_") && !direct.includes("xxx"), "etext убран, сырых utm нет, страница без параметров");
  assert.ok(direct.indexOf("yclid") > direct.indexOf("<b>Технические данные</b>"), "yclid в техблоке");
  const rsya = fn._adRows("?utm_content=1.1930696621141105605.---autotargeting&utm_term=ru.zen.android.tablet.Москва&block=context.none.0");
  assert.deepStrictEqual(rsya.ad, [["Ключ", "автотаргетинг"], ["Объявление", "1930696621141105605 — «Кейс Архангельск»"], ["Устройство", "планшет"], ["Регион", "Москва"], ["Место показа", "РСЯ"], ["Площадка", "ru.zen.android"]]);
  const dots = fn._adRows("?utm_content=1.777.ключ.с.точками&block=search.other.3");
  assert.deepStrictEqual(dots.ad, [["Ключ", "ключ.с.точками"], ["Объявление", "777"], ["Место показа", "Поиск, под результатами, позиция 3"]], "режем по первым двум точкам, незнакомый ID как есть");
  // Другой формат (VK, старые кампании) — метки как пришли
  const vk = fn._maxText({ ...base, utm: "?utm_source=vk&utm_campaign=winter&utm_content=banner1&utm_term=агентства" });
  for (const s of ["Кампания: winter", "utm_content: banner1", "utm_term: агентства", "Источник: vk"]) assert.ok(vk.includes(s), s);
  // Без меток — заявка не падает
  const none = fn._maxText({ ...base, utm: "" });
  assert.ok(none.includes("<b>Источник (без меток рекламы)</b>") && none.includes("IP: 1.1.1.1") && !none.includes("Реклама"));
  const broken = fn._maxText({ ...base, utm: "?utm_content=%E0%A4%A&block=..&utm_term=.mobile." });
  assert.ok(broken.includes("Устройство: телефон") && broken.includes("Телефон"), "кривые метки не ломают сообщение");
  console.log("Метки Директа: пример\n" + direct);
})().catch((e) => { console.error(e); process.exit(1); });
