// Приём заявок с сайта в Yandex Cloud Functions: проверяет заявку и отправляет письмо через SMTP Яндекса.
// Данные не покидают Россию: функция работает в Yandex Cloud, письмо уходит на Яндекс Почту.
// Если заданы MAX_TOKEN и MAX_CHAT_ID, заявка с метками дублируется ботом в группу MAX (тоже Россия).
// Переменные окружения: SMTP_USER (ящик-отправитель), SMTP_PASS (пароль приложения),
// MAIL_TO (куда слать заявки, по умолчанию SMTP_USER), ALLOWED_ORIGINS (адреса сайта через запятую),
// MAX_TOKEN (токен бота MAX), MAX_CHAT_ID (id группы, отрицательное число; если не задан, ищем в событиях бота),
// SMARTCAPTCHA_SERVER_KEY (ключ сервера Yandex SmartCaptcha; если не задан, капча не проверяется),
// BLOCKED_IPS (IP через запятую, заявки с них молча отсеиваются; добавляются к списку BLOCKED в коде).
const nodemailer = require("nodemailer");

const LABELS = {
  name: "Имя", contact: "Телефон или Telegram", request: "Что нужно", source: "Откуда заявка",
  plan: "Тариф", project: "Проект", extras: "Дополнительно", urgent: "Срочно", estimate: "Расчёт",
  page: "Страница", utm: "Метки UTM", ym_uid: "_ym_uid", referrer: "Пришёл с", ip: "IP",
  bot_note: "⚠ Похоже на бота", fill: "Время на сайте до заявки, с", behavior: "Поведение на сайте", captcha_note: "Капча",
  consent: "Согласие на обработку данных",
};
// Порядок блоков в сообщении MAX: контакты, ответы, источник
const ANSWERS = ["request", "plan", "project", "extras", "urgent", "estimate"];
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
const MAX_LEN = 500;

const allowed = () => (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);

function cors(origin) {
  const ok = allowed().includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed()[0] || "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const reply = (status, body, origin) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json", ...cors(origin) },
  body: JSON.stringify(body),
});

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Приводим значения к строкам: массивы через запятую, да/нет вместо true/false, без пустых полей
function rows(lead) {
  return Object.entries(lead)
    .filter(([key, v]) => key in LABELS && v != null && v !== "" && !(Array.isArray(v) && !v.length))
    .map(([key, v]) => {
      if (typeof v === "boolean") v = v ? "да" : "нет";
      if (Array.isArray(v)) v = v.join(", ");
      return [LABELS[key], String(v).slice(0, MAX_LEN)];
    });
}

// IP посетителя: Yandex Cloud Functions кладёт его в requestContext, запасной вариант — заголовок прокси
const clientIp = (event, headers) =>
  (event.requestContext && event.requestContext.identity && event.requestContext.identity.sourceIp) ||
  String(headers["X-Forwarded-For"] || headers["x-forwarded-for"] || "").split(",")[0].trim();

// Метки из строки вида ?utm_source=yandex&utm_term=...: известные UTM, остальные параметры — как есть
function utmRows(query) {
  let params;
  try { params = new URLSearchParams(String(query || "").slice(0, 2000)); } catch { return []; }
  const list = [];
  for (const [k, v] of params) if (v && list.length < 15) list.push([k.slice(0, 40), v.slice(0, MAX_LEN)]);
  return list.sort((a, b) => (UTM_KEYS.indexOf(a[0]) + 1 || 99) - (UTM_KEYS.indexOf(b[0]) + 1 || 99));
}

// Названия объявлений Директа по ID из utm_content
const ADS = {
  "1930696621141105603": "основное",
  "1930696621141105604": "«Где теряются сделки»",
  "1930696621141105605": "«Кейс Архангельск»",
};
const DEVICES = { desktop: "компьютер", mobile: "телефон", tablet: "планшет" };
const SOURCE_TYPES = { search: "Поиск", context: "РСЯ" };
const POSITION_TYPES = { premium: "над результатами", other: "под результатами" };

// Метки Директа по-русски. Формат меток в кампании:
// utm_content = {группа}.{объявление}.{ключ}, utm_term = {площадка}.{устройство}.{регион}, block = {тип}.{место}.{позиция}.
// Что не подошло под формат, выводим как пришло. Возвращает строки «Реклама» и технические строки.
function adRows(query) {
  const params = utmRows(query);
  const get = (k) => (params.find(([key]) => key === k) || [])[1];
  const ad = [];
  const tech = [];
  const used = new Set(["etext"]); // etext в сообщение не выводим
  const raw = (k) => { const v = get(k); if (v) ad.push([k, v]); used.add(k); };

  if (get("utm_campaign")) { ad.push(["Кампания", get("utm_campaign")]); used.add("utm_campaign"); }

  const content = get("utm_content");
  const cm = content && content.match(/^(\d+)\.(\d+)\.([\s\S]+)$/);
  if (cm) {
    ad.push(["Ключ", cm[3] === "---autotargeting" ? "автотаргетинг" : cm[3]]);
    ad.push(["Объявление", ADS[cm[2]] ? `${cm[2]} — ${ADS[cm[2]]}` : cm[2]]);
    used.add("utm_content");
  } else raw("utm_content");

  const term = get("utm_term");
  const tm = term && term.match(/^(.*)\.(desktop|mobile|tablet)\.([\s\S]*)$/);
  let site = "";
  if (tm) {
    ad.push(["Устройство", DEVICES[tm[2]]]);
    if (tm[3] && tm[3] !== "none") ad.push(["Регион", tm[3]]);
    if (tm[1] && tm[1] !== "none") site = tm[1];
    used.add("utm_term");
  } else raw("utm_term");

  const block = get("block");
  const bm = block && block.match(/^([^.]+)\.([^.]+)\.(\d+)$/);
  if (bm) {
    const place = [SOURCE_TYPES[bm[1]] || bm[1]];
    if (bm[2] !== "none") place.push(POSITION_TYPES[bm[2]] || bm[2]);
    if (bm[3] !== "0") place.push(`позиция ${bm[3]}`);
    ad.push(["Место показа", place.join(", ")]);
    used.add("block");
  } else raw("block");

  if (site) ad.push(["Площадка", site]);
  for (const k of ["cr", "sl"]) raw(k);
  const src = [get("utm_source"), get("utm_medium")].filter(Boolean);
  if (src.length) ad.push(["Источник", src.join(" / ")]);
  used.add("utm_source"); used.add("utm_medium");

  // Остальные параметры (yclid и прочие) — в технический блок как есть
  for (const [k, v] of params) if (!used.has(k)) tech.push([k, v]);
  return { ad, tech };
}

// Адрес страницы без параметров, якорь оставляем
function cleanPage(page) {
  const s = String(page || "");
  try {
    const u = new URL(s);
    return (u.host + u.pathname + u.hash).slice(0, 300);
  } catch {
    return s.split("?")[0].replace(/^https?:\/\//, "").slice(0, 300);
  }
}

// Текст сообщения для группы MAX в разметке HTML
function maxText(lead) {
  const line = (k, v) => `${esc(k)}: <b>${esc(v)}</b>`;
  const parts = [`<b>Заявка с сайта: ${esc(String(lead.source || "форма").slice(0, 120))}</b>`];
  if (lead.bot_note) parts.push(`⚠ <b>Похоже на бота</b>: ${esc(lead.bot_note)}. Проверьте перед звонком.`);
  parts.push(["<b>Контактные данные</b>", line("Имя", lead.name), line("Телефон", lead.contact)].join("\n"));
  const answers = rows(Object.fromEntries(ANSWERS.filter((k) => k in lead).map((k) => [k, lead[k]])))
    // Ответы квиза приходят одной строкой «город: Орёл; кто вы: Застройщик» — раскладываем по строкам
    .flatMap(([k, v]) => (k === LABELS.project ? v.split("; ").map((p) => {
      const m = p.match(/^([^:]{1,40}):\s*(.+)$/);
      return m ? [m[1][0].toUpperCase() + m[1].slice(1), m[2]] : [k, p];
    }) : [[k, v]]));
  if (answers.length) parts.push(["<b>Ответы</b>", ...answers.map(([k, v]) => line(k, v))].join("\n"));
  // Ошибка разбора меток не должна мешать заявке: тогда выводим метки как пришли
  let labels;
  try { labels = adRows(lead.utm); } catch { labels = { ad: utmRows(lead.utm), tech: [] }; }
  if (labels.ad.length) parts.push(["<b>Реклама</b>", ...labels.ad.map(([k, v]) => `${esc(k)}: ${esc(v)}`)].join("\n"));
  const tech = [
    lead.captcha_note && `⚠ Капча: ${esc(lead.captcha_note)}`,
    lead.ip && `IP: ${esc(lead.ip)}`,
    lead.fill != null && `Время на сайте до заявки: ${esc(String(lead.fill).slice(0, 10))} с`,
    lead.behavior && `Поведение: ${esc(lead.behavior)}`,
    ...labels.tech.map(([k, v]) => `${esc(k)}: ${esc(v)}`),
    lead.ym_uid && `_ym_uid: ${esc(String(lead.ym_uid).slice(0, 40))}`,
    lead.referrer && `Пришёл с: ${esc(String(lead.referrer).replace(/^https?:\/\//, "").slice(0, 300))}`,
    lead.page && `Страница: ${esc(cleanPage(lead.page))}`,
  ].filter(Boolean);
  parts.push([`<b>${labels.ad.length ? "Технические данные" : "Источник (без меток рекламы)"}</b>`, ...tech].join("\n"));
  return parts.join("\n\n").slice(0, 3900);
}

// Отправка в группу MAX через Bot API. fetch можно подменить в тестах
const MAX_API = "https://platform-api.max.ru";
let maxFetch = (...a) => fetch(...a);
let maxChat = null;

// Номер группы: из MAX_CHAT_ID, иначе ищем группу в последних событиях бота (сообщения в группе, добавление бота)
async function maxChatId() {
  if (process.env.MAX_CHAT_ID) return process.env.MAX_CHAT_ID;
  if (maxChat) return maxChat;
  const res = await maxFetch(`${MAX_API}/updates?limit=100&timeout=0`, { headers: { Authorization: process.env.MAX_TOKEN } });
  if (!res.ok) throw new Error(`max updates ${res.status} ${(await res.text()).slice(0, 200)}`);
  const found = ((await res.json()).updates || [])
    .map((u) => (u.message && u.message.recipient && u.message.recipient.chat_type === "chat" ? u.message.recipient.chat_id : u.update_type === "bot_added" && u.chat_id))
    .find((id) => id && Number(id) < 0);
  if (!found) throw new Error("группа не найдена: напишите в группу сообщение и повторите тест или задайте MAX_CHAT_ID");
  return (maxChat = String(found));
}

async function sendMax(lead) {
  const send = (query) => maxFetch(`${MAX_API}/messages?chat_id=${encodeURIComponent(chat)}${query}`, {
    method: "POST",
    headers: { Authorization: process.env.MAX_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ text: maxText(lead), format: "html" }),
  });
  const chat = await maxChatId();
  // Без карточки-превью ссылки; если MAX не примет параметр, шлём без него
  let res = await send("&disable_link_preview=true");
  if (res.status === 400) res = await send("");
  if (!res.ok) throw new Error(`max ${res.status} ${(await res.text()).slice(0, 200)}`);
}

// Защита от ботов (14.12.2026). Сайт присылает fill — сколько секунд прошло от открытия страницы до заявки.
// Нет отметки — заявку прислали в обход сайта; меньше 3 секунд — форму заполнил бот.
// Номер: российский, 11 цифр, код 3xx, 4xx, 8xx или 9xx, не одна цифра подряд. С одного IP — не больше 3 заявок за 10 минут.
const MIN_FILL = 3;
// IP, с которых уже приходили левые заявки: 195.133.60.139 — «Анна» 14.12 и «Татьяна» 18.12.2026
const BLOCKED = ["195.133.60.139"];
const blocked = () => BLOCKED.concat((process.env.BLOCKED_IPS || "").split(",").map((s) => s.trim()).filter(Boolean));
const recent = new Map(); // IP → времена заявок; живёт, пока работает экземпляр функции
function spamReason(lead, ip, now = Date.now()) {
  if (lead.website) return "скрытое поле";
  if (ip && blocked().includes(ip)) return "IP в чёрном списке";
  const fill = Number(lead.fill);
  if (lead.fill == null || !Number.isFinite(fill)) return "без отметки времени";
  if (fill < MIN_FILL) return `заполнили за ${fill} с`;
  const contact = String(lead.contact || "");
  if (/^[\s(+]*\d/.test(contact)) {
    const d = contact.replace(/\D/g, "");
    if (d.length !== 11 || !/^[78][3489]/.test(d)) return "неверный номер";
    if (/(\d)\1{6}/.test(d.slice(1))) return "номер из одинаковых цифр";
  }
  if (ip) {
    const list = (recent.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
    list.push(now);
    recent.set(ip, list);
    if (recent.size > 5000) recent.clear();
    if (list.length > 3) return "больше 3 заявок с одного IP за 10 минут";
  }
  return null;
}

// Признаки бота по поведению (19.12.2026). Сайт присылает beh — счётчики: k — нажатий клавиш в полях,
// p — вставок, m — движений мыши, t — касаний, s — прокруток, wd — браузером управляет программа.
// Заявку не отсеиваем (живой человек может попасть под признак), а помечаем: решение — за тем, кто звонит.
const num = (v) => Math.max(0, Math.min(99999, Math.floor(Number(v)) || 0));
function botSigns(lead) {
  const b = lead.beh;
  if (!b || typeof b !== "object") return { note: "нет данных о поведении: заявку отправили в обход сайта или со старой версии страницы", behavior: "" };
  const [k, p, m, t, s] = ["k", "p", "m", "t", "s"].map((x) => num(b[x]));
  const signs = [];
  if (b.wd === true) signs.push("браузером управляет программа");
  if (m + t + s === 0) signs.push("ни движения мыши, ни касаний, ни прокрутки");
  // Без нажатий клавиш — не признак: браузер часто сам подставляет имя и телефон (автозаполнение). Видно в строке «Поведение»
  return { note: signs.join("; "), behavior: `клавиш ${k}, вставок ${p}, движений мыши ${m}, касаний ${t}, прокруток ${s}` };
}

// Yandex SmartCaptcha: "ok" — человек, "fail" — бот или поддельный токен,
// "unavailable" — у посетителя не загрузилась капча или сервис проверки не ответил (заявку пропускаем с пометкой)
let captchaFetch = (...a) => fetch(...a);
async function checkCaptcha(token, ip) {
  if (!process.env.SMARTCAPTCHA_SERVER_KEY) return "ok";
  if (!token) return "fail";
  if (token === "unavailable") return "unavailable";
  try {
    const res = await captchaFetch("https://smartcaptcha.yandexcloud.net/validate", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: process.env.SMARTCAPTCHA_SERVER_KEY, token: String(token).slice(0, 2000), ip: ip || "" }).toString(),
    });
    const data = await res.json();
    return data.status === "ok" ? "ok" : "fail";
  } catch {
    return "unavailable";
  }
}

// Транспорт можно подменить в тестах
let transport = null;
const getTransport = () => transport || (transport = nodemailer.createTransport({
  host: "smtp.yandex.ru",
  port: 465,
  secure: true,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
}));

module.exports.handler = async (event) => {
  const headers = event.headers || {};
  const origin = headers.Origin || headers.origin || "";
  if (event.httpMethod === "OPTIONS") return reply(204, {}, origin);
  if (event.httpMethod !== "POST") return reply(405, { ok: false, error: "method" }, origin);
  // Заявки принимаем только со своего сайта
  if (allowed().length && !allowed().includes(origin)) return reply(403, { ok: false, error: "origin" }, origin);

  let lead;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
    lead = JSON.parse(raw);
  } catch {
    return reply(400, { ok: false, error: "json" }, origin);
  }
  const name = String(lead.name || "").trim();
  const contact = String(lead.contact || "").trim();
  if (!name || !contact || name.length > 100 || contact.length > 100 || !lead.consent) {
    return reply(400, { ok: false, error: "fields" }, origin);
  }

  lead.ip = clientIp(event, headers);
  // Боту отвечаем «принято», чтобы он не подбирал обход, но никуда не отправляем
  const spam = spamReason(lead, lead.ip);
  if (spam) {
    console.warn("spam", spam, lead.ip);
    return reply(200, { ok: true, mail: `пропущено: ${spam}`, max: `пропущено: ${spam}` }, origin);
  }
  const captcha = await checkCaptcha(lead.captcha, lead.ip);
  if (captcha === "fail") {
    console.warn("spam", "капча", lead.ip);
    return reply(200, { ok: true, mail: "пропущено: капча", max: "пропущено: капча" }, origin);
  }
  if (captcha === "unavailable") lead.captcha_note = "не загрузилась у посетителя или не ответил сервис, проверьте заявку вручную";
  const bot = botSigns(lead);
  delete lead.beh;
  if (bot.behavior) lead.behavior = bot.behavior;
  if (bot.note) lead = { bot_note: bot.note, ...lead }; // пометка первой строкой письма
  const table = rows(lead);
  const about = lead.request || lead.estimate || lead.project || "заявка";
  const mail = getTransport().sendMail({
    from: `Заявки с сайта <${process.env.SMTP_USER}>`,
    to: process.env.MAIL_TO || process.env.SMTP_USER,
    subject: `${bot.note ? "⚠ Проверить: " : ""}Заявка с сайта: ${name.slice(0, 60)}, ${String(about).slice(0, 80)}`,
    text: table.map(([k, v]) => `${k}: ${v}`).join("\n"),
    html: `<table cellpadding="8" style="border-collapse:collapse;font:15px Arial,sans-serif">${table
      .map(([k, v]) => `<tr><td style="border:1px solid #ddd;color:#666">${esc(k)}</td><td style="border:1px solid #ddd"><b>${esc(v)}</b></td></tr>`)
      .join("")}</table>`,
  });
  const channels = [mail];
  if (process.env.MAX_TOKEN) channels.push(sendMax(lead));
  // Заявка принята, если дошла хотя бы в один канал; сбой второго видно в логах функции
  const results = await Promise.allSettled(channels);
  results.forEach((r, i) => r.status === "rejected" && console.error(i ? "max" : "smtp", r.reason && r.reason.message));
  // Состояние каналов в ответе: видно во вкладке «Тестирование», даже если логи недоступны
  const state = (r) => (r.status === "fulfilled" ? "ok" : `ошибка: ${String(r.reason && r.reason.message).slice(0, 200)}`);
  const status = { mail: state(results[0]), max: results[1] ? state(results[1]) : "выключено: нет MAX_TOKEN" };
  if (!results.some((r) => r.status === "fulfilled")) return reply(502, { ok: false, error: "send", ...status }, origin);
  return reply(200, { ok: true, ...status }, origin);
};

module.exports._setTransport = (t) => { transport = t; };
module.exports._setFetch = (f) => { maxFetch = f; };
module.exports._maxText = maxText;
module.exports._adRows = adRows;
module.exports._spamReason = spamReason;
module.exports._botSigns = botSigns;
module.exports._setCaptchaFetch = (f) => { captchaFetch = f; };
