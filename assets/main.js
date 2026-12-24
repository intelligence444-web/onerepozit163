// Главная ad-engine.ru: формы заявки, попап, мобильная кнопка, появление блоков
const CONFIG = {
  // Та же функция Yandex Cloud, что и у Land Engine (server/lead-mail): письмо уходит на Яндекс Почту.
  formEndpoint: "https://functions.yandexcloud.net/d4er6d31bf29uc92fked",
  // Номер счётчика Яндекс Метрики, для цели "lead_estate" при отправке формы.
  metrikaId: 99790839,
  // Своя страница благодарности, отдельно от Land Engine
  thanksUrl: "thanks-estate.html",
};

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- Формы заявки ---------- */

// Телефон из 11 цифр или ник в Telegram — как в формах Land Engine
const looksLikePhone = (v) => /^[\s(+]*\d/.test(v) || v.trim() === "+";
function contactError(v) {
  v = v.trim();
  if (!v) return "";
  if (looksLikePhone(v)) return v.replace(/\D/g, "").length === 11 ? null : "Номер неполный: нужно 10 цифр после +7";
  return /^(@|https?:\/\/t\.me\/|t\.me\/)?[a-zA-Z0-9_]{4,32}$/.test(v) ? null : "Ник в Telegram — латиница, цифры и «_», например @username";
}

// Маска телефона — как в формах Land Engine: цифры форматируем в +7 (900) 123-45-67, ник в Telegram не трогаем
function formatPhone(v) {
  let d = v.replace(/\D/g, "");
  if (v.trim().startsWith("+7")) {
    // «+7» — код страны, дальше номер. Набрали после «+7» ещё 8 или 7 по привычке — лишняя цифра в начале отбрасывается
    let rest = v.trim().slice(2).replace(/\D/g, "");
    if (rest.length > 10 && (rest[0] === "8" || rest[0] === "7")) rest = rest.slice(1);
    d = "7" + rest;
  }
  else if (d[0] === "8" || d[0] === "7") d = "7" + d.slice(1);
  else d = "7" + d;
  d = d.slice(0, 11);
  let out = "+7";
  if (d.length > 1) out += ` (${d.slice(1, 4)}`;
  if (d.length >= 4) out += ")";
  if (d.length > 4) out += ` ${d.slice(4, 7)}`;
  if (d.length > 7) out += `-${d.slice(7, 9)}`;
  if (d.length > 9) out += `-${d.slice(9, 11)}`;
  return out;
}
function phoneMask(input) {
  const onlyCode = () => input.value.replace(/\D/g, "") === "7" && input.value.trim().startsWith("+7");
  // Пустое поле при фокусе сразу получает «+7 », дальше человек набирает номер
  input.addEventListener("focus", () => {
    if (input.value.trim()) return;
    input.value = "+7 ";
    requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
  });
  input.addEventListener("input", (e) => {
    // Вместо номера начали писать ник в Telegram — убираем подставленный «+7»
    const nick = input.value.match(/^\+7[\s(]*([@a-zA-Z_].*)$/);
    if (nick) { input.value = nick[1]; return; }
    // При стирании не переформатируем, иначе скобки и дефисы не дают удалить цифру
    if (e.inputType && e.inputType.startsWith("delete")) return;
    if (looksLikePhone(input.value) && /\d/.test(input.value)) input.value = formatPhone(input.value);
  });
  input.addEventListener("blur", () => {
    if (onlyCode()) input.value = ""; // номер так и не начали — поле снова пустое
    else if (looksLikePhone(input.value) && input.value.replace(/\D/g, "").length > 1) input.value = formatPhone(input.value);
  });
}


function problem(input) {
  if (input.name === "contact") return contactError(input.value);
  if (input.type === "radio") return input.form.querySelector(`[name="${input.name}"]:checked`) ? null : ""; // группа: выбран любой вариант
  return (input.type === "checkbox" ? input.checked : input.value.trim() !== "") ? null : "";
}

/* ---------- Источник визита для заявки: UTM-метки, _ym_uid, откуда пришёл ---------- */

// Метки первого рекламного перехода храним в сессии, чтобы они не терялись при переходах по сайту
const firstVisit = (() => {
  const fresh = { utm: location.search, referrer: document.referrer };
  try {
    const saved = JSON.parse(sessionStorage.getItem("visit") || "null");
    if (saved && (saved.utm || !fresh.utm)) return saved;
    sessionStorage.setItem("visit", JSON.stringify(fresh));
  } catch {}
  return fresh;
})();

// Время открытия страницы: от него считаем, сколько секунд человек провёл на сайте до заявки
const PAGE_START = Date.now();
// Признаки живого человека (19.12.2026): функция ставит пометку «похоже на бота», если их нет. Только счётчики, без содержимого
const BEH = { k: 0, p: 0, m: 0, t: 0, s: 0 };
const isField = (e) => e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
document.addEventListener("keydown", (e) => { if (isField(e)) BEH.k++; }, true);
document.addEventListener("paste", (e) => { if (isField(e)) BEH.p++; }, true);
document.addEventListener("mousemove", () => { BEH.m++; }, { passive: true });
document.addEventListener("touchstart", () => { BEH.t++; }, { passive: true });
window.addEventListener("scroll", () => { BEH.s++; }, { passive: true });
const behavior = () => ({ ...BEH, wd: navigator.webdriver === true });

function visitSource() {
  const uid = document.cookie.match(/(?:^|;\s*)_ym_uid=([^;]+)/);
  return { utm: firstVisit.utm || location.search, ym_uid: uid ? uid[1] : "", referrer: firstVisit.referrer };
}

/* ---------- Яндекс SmartCaptcha, невидимая (15.12.2026) ----------
   Скрипт грузим и проверку запускаем, когда человек начал вводить имя или телефон: обычно токен готов к нажатию «Отправить»,
   и вкладка благодарности открывается как раньше. Задание показывается только подозрительным посетителям.
   Не загрузилась капча — отправляем "unavailable", функция пропустит заявку с пометкой «проверьте вручную». */
const CAPTCHA_KEY = "ysc1_ESP3yDpPwgCtwY2FdgschiSehl2vFcZRak9fDr6R0abb4f42";
const captchas = [];
let captchaFailed = false;
window.onSmartCaptchaReady = () => captchas.forEach((c) => c.init());
// Скрипт грузим не при открытии страницы, а при первом фокусе в поле контактов: страница открывается быстрее
let captchaLoading = false;
function loadCaptcha() {
  if (captchaLoading) return;
  captchaLoading = true;
  const s = document.createElement("script");
  s.src = "https://smartcaptcha.yandexcloud.net/captcha.js?render=onload&onload=onSmartCaptchaReady";
  s.defer = true;
  s.onerror = () => { captchaFailed = true; captchas.forEach((c) => c.settle("unavailable")); };
  document.head.append(s);
}

function captchaFor(form) {
  const box = document.createElement("div");
  box.className = "captcha-box";
  const note = document.createElement("p");
  note.className = "captcha-note";
  note.innerHTML = 'Форма защищена Yandex SmartCaptcha. <a href="https://yandex.ru/legal/smartcaptcha_notice/" target="_blank" rel="noopener">Условия обработки данных</a>';
  const status = form.querySelector(".form-status");
  if (status) status.before(note, box);
  else form.append(note, box);
  const c = { id: null, token: "", at: 0, running: false, wanted: false, hid: false, waiters: [] };
  const dlg = form.closest("dialog");
  const restore = () => { if (c.hid) { c.hid = false; if (dlg && !dlg.open) dlg.showModal(); } };
  c.settle = (v) => { c.running = false; c.waiters.splice(0).forEach((w) => w(v)); };
  c.init = () => {
    try {
      c.id = window.smartCaptcha.render(box, {
        sitekey: CAPTCHA_KEY, invisible: true, hideShield: true, hl: "ru",
        callback: (t) => { restore(); c.token = t; c.at = Date.now(); c.settle(t); },
      });
      // Задание капчи открывается под всплывающей формой (окно <dialog> всегда поверх страницы):
      // пока задание на экране, прячем форму, потом возвращаем с введёнными данными (19.12.2026)
      window.smartCaptcha.subscribe(c.id, "challenge-visible", () => { c.challenged = true; if (dlg && dlg.open) { dlg.close(); c.hid = true; } });
      window.smartCaptcha.subscribe(c.id, "challenge-hidden", () => { restore(); c.settle(null); });
      window.smartCaptcha.subscribe(c.id, "network-error", () => { restore(); c.settle("unavailable"); });
      if (c.wanted || c.waiters.length) c.start(); // человек уже в полях контактов, пока грузился скрипт
    } catch { c.id = null; }
  };
  if (window.smartCaptcha) c.init();
  captchas.push(c);
  const fresh = () => c.token && Date.now() - c.at < 4 * 60 * 1000;
  c.start = () => {
    if (!window.smartCaptcha) { c.wanted = true; loadCaptcha(); return; }
    if (c.id == null || c.running || fresh()) return;
    c.running = true;
    c.token = "";
    c.challenged = false;
    try { window.smartCaptcha.reset(c.id); window.smartCaptcha.execute(c.id); } catch { c.settle("unavailable"); }
  };
  // Готовый токен сразу (токен одноразовый) или "" — тогда ждём get()
  c.take = () => { if (captchaFailed) return "unavailable"; const t = fresh() ? c.token : ""; if (t) c.token = ""; return t; };
  // null — человек закрыл задание, "unavailable" — капча недоступна
  c.get = () => {
    if (captchaFailed || (window.smartCaptcha && c.id == null)) return Promise.resolve("unavailable");
    const t = c.take();
    if (t) return Promise.resolve(t);
    return new Promise((resolve) => {
      c.waiters.push(resolve);
      // Задание показали, но за минуту не решили — просим подтвердить ещё раз, а не пропускаем как «капча недоступна»
      setTimeout(() => { restore(); c.settle(c.challenged ? null : "unavailable"); }, 60 * 1000);
      c.start(); // скрипт ещё не загружен — загрузит, проверку запустит init
    });
  };
  // Запускаем на полях контактов, а не на вопросах квиза: задание, если появится, не прервёт квиз
  form.addEventListener("focusin", (e) => { if (e.target.name === "name" || e.target.name === "contact") c.start(); });
  return c;
}

function leadForm(form, getLead, onSent) {
  const required = [...form.querySelectorAll("[required]")];
  const fields = () => required.filter((i) => !i.disabled); // поля скрытого режима попапа выключены
  const status = form.querySelector(".form-status");
  const submitButton = () => [...form.querySelectorAll("[type=submit]")].find((b) => !b.hidden);
  phoneMask(form.elements.contact);
  const captcha = captchaFor(form);

  const mark = (input) => {
    const err = problem(input);
    const ok = err === null;
    const box = input.closest(".field");
    const errEl = box.querySelector(".field-err");
    if (!errEl.dataset.text) errEl.dataset.text = errEl.textContent;
    box.classList.toggle("has-error", !ok);
    input.setAttribute("aria-invalid", String(!ok));
    errEl.textContent = err || errEl.dataset.text;
    errEl.hidden = ok;
    return ok;
  };
  const setStatus = (text, kind) => {
    status.textContent = text;
    status.className = `form-status ${kind}`;
  };

  required.forEach((i) => {
    // у группы кнопок-вариантов required стоит на первой, а выбрать можно любую
    const targets = i.type === "radio" ? [...form.querySelectorAll(`[name="${i.name}"]`)] : [i];
    targets.forEach((t) => t.addEventListener(i.type === "checkbox" || i.type === "radio" ? "change" : "input", () => { if (problem(i) === null) mark(i); }));
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    status.textContent = "";
    if (form.elements.website.value) return; // скрытое поле заполнил бот

    const firstInvalid = fields().filter((i) => !mark(i))[0];
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    const lead = getLead();
    const payload = {
      name: form.elements.name.value.trim(),
      contact: form.elements.contact.value.trim(),
      ...lead.fields,
      page: location.href,
      ...visitSource(),
      consent: new Date().toISOString(), // когда человек отметил согласие на обработку данных
      beh: behavior(),
      fill: Math.round((Date.now() - PAGE_START) / 1000), // секунд на странице до отправки: функция отсеивает быстрее 3 с и без отметки (боты)
    };

    // Вкладку благодарности открываем сразу, пока идёт нажатие, иначе браузер заблокирует её как всплывающее окно
    // Токен капчи готов — вкладку благодарности открываем сразу (иначе браузер её заблокирует).
    // Не готов — ждём проверку, а благодарность откроется в этой же вкладке
    const ready = captcha.take();
    const tab = ready ? window.open("", "_blank") : null;
    const token = ready || (await captcha.get());
    if (token === null) {
      setStatus("Подтвердите, что вы не робот, и отправьте заявку ещё раз.", "err");
      return;
    }
    payload.captcha = token;
    const thanks = new URL(CONFIG.thanksUrl, location.href).href;
    const done = () => {
      try { localStorage.setItem("lead", JSON.stringify({ name: payload.name, summary: lead.summary })); } catch {}
      if (CONFIG.metrikaId && window.ym) window.ym(CONFIG.metrikaId, "reachGoal", "lead_estate");
      form.reset();
      setStatus("Заявка отправлена, спасибо! Свяжемся в течение часа в рабочее время.", "ok");
      if (onSent) onSent();
      if (tab) tab.location.href = thanks;
      else location.assign(thanks);
    };

    if (!CONFIG.formEndpoint) {
      done();
      return;
    }

    const button = submitButton();
    const buttonText = button.textContent;
    button.disabled = true;
    button.textContent = "Отправляю…";
    try {
      const response = await fetch(CONFIG.formEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(response.status);
      done();
    } catch {
      if (tab) tab.close();
      setStatus("Заявка не отправилась. Проверьте интернет и попробуйте ещё раз или напишите в Telegram.", "err");
    } finally {
      button.disabled = false;
      button.textContent = buttonText;
    }
  });
}

// Форма аудита внизу страницы: квиз из 5 вопросов, потом контакты
const auditForm = document.getElementById("audit-form");
const steps = [...auditForm.querySelectorAll(".quiz-step")];
const quizCount = auditForm.querySelector(".quiz-count");
const quizBar = document.getElementById("quiz-bar");
const quizBack = auditForm.querySelector(".quiz-back");
const QUESTIONS = steps.length - 1; // последний шаг — контакты
let step = 0;

function showStep(i, focus) {
  step = i;
  steps.forEach((el, n) => el.classList.toggle("is-active", n === i));
  const last = i === QUESTIONS;
  quizCount.innerHTML = last ? "Последний шаг" : `Вопрос <b>${i + 1}</b> из&nbsp;${QUESTIONS}`;
  quizBar.style.width = `${((i + 1) / (QUESTIONS + 1)) * 100}%`;
  quizBack.hidden = i === 0;
  if (focus) (steps[i].querySelector("input:checked, input:not(.hp)") || steps[i]).focus({ preventScroll: true });
}
showStep(0);

// Ответ на вопрос с одним вариантом сразу ведёт к следующему. Слушаем click, а не change:
// после «Назад» человек может снова нажать уже выбранный ответ
auditForm.querySelectorAll(".quiz-step input[type=radio]").forEach((input) => {
  input.addEventListener("click", () => setTimeout(() => showStep(Math.min(step + 1, QUESTIONS), true), reduceMotion ? 0 : 250));
});
auditForm.querySelector(".quiz-next").addEventListener("click", () => showStep(step + 1, true));
quizBack.addEventListener("click", () => showStep(Math.max(step - 1, 0), true));

const answer = (name) => (auditForm.querySelector(`[name=${name}]:checked`) || {}).value;
leadForm(auditForm, () => {
  const channels = [...auditForm.querySelectorAll("[name=channels]:checked")].map((i) => i.value);
  const quiz = [
    answer("role") && `кто вы: ${answer("role")}`,
    answer("leads") && `заявок в месяц: ${answer("leads")}`,
    answer("manager") && `менеджер по продажам: ${answer("manager")}`,
    answer("crm") && `CRM: ${answer("crm")}`,
    channels.length && `реклама сейчас: ${channels.join(", ")}`,
  ].filter(Boolean);
  return {
    summary: "бесплатный аудит рекламы",
    fields: { request: "Аудит рекламы", project: quiz.join("; ") || "без ответов на квиз", source: auditForm.dataset.source },
  };
});

/* ---------- Попап ---------- */

const modal = document.getElementById("lead-modal");
const modalForm = document.getElementById("modal-form");
const modalTitle = document.getElementById("modal-title");

// Режимы попапа: calc — встреча с расчётом стоимости лида, audit — бесплатный аудит рекламы
const MODES = {
  calc: { title: "Рассчитаем стоимость лида в\u00a0вашем городе", need: "Расчёт стоимости лида" },
  audit: { title: "Бесплатный аудит рекламы", need: "Аудит рекламы" },
};

leadForm(modalForm, () => {
  const mode = modal.dataset.mode;
  const need = MODES[mode].need;
  const city = modalForm.elements.city.value.trim();
  const role = (modalForm.querySelector("[name=role]:checked") || {}).value;
  return {
    summary: mode === "calc" ? `расчёт стоимости лида: ${city}` : need.toLowerCase(),
    fields: {
      request: need,
      project: mode === "calc" ? [`город: ${city}`, role && `кто вы: ${role}`].filter(Boolean).join("; ") : "",
      source: `Попап «${modal.dataset.source}»${modal.dataset.place ? ` · ${modal.dataset.place}` : ""}`,
    },
  };
}, () => modal.close());

function setMode(mode) {
  modal.dataset.mode = mode;
  modal.querySelectorAll("[data-for]").forEach((el) => {
    el.hidden = el.dataset.for !== mode;
    el.querySelectorAll("input").forEach((i) => { i.disabled = el.hidden; });
  });
  modalTitle.textContent = MODES[mode].title;
}

// Где стоит кнопка, открывшая попап (19.12.2026): номер по порядку на странице и блок — уходит в заявку, видно, какие кнопки работают
function placeOf(el) {
  const n = [...document.querySelectorAll("[data-modal]")].indexOf(el) + 1;
  const sec = el.closest("section");
  const h = sec && sec.querySelector("h2");
  const where = el.closest("header") ? "шапка"
    : el.closest(".mobile-cta") ? "нижняя панель на телефоне"
    : sec && sec.classList.contains("hero") ? "первый экран"
    : h ? `блок «${h.textContent.replace(/\s+/g, " ").trim().slice(0, 50)}»` : "";
  return [n > 0 && `кнопка №${n}`, where].filter(Boolean).join(", ");
}
document.querySelectorAll("[data-modal]").forEach((link) => {
  link.addEventListener("click", (e) => {
    if (!modal.showModal) return; // старый браузер: ссылка просто ведёт к форме аудита
    e.preventDefault();
    setMode(link.dataset.mode || "audit");
    modal.dataset.source = (link.querySelector(".lbl-full") || link).textContent.replace(/\s+/g, " ").trim(); // какая кнопка открыла попап — уходит в заявку
    modal.dataset.place = placeOf(link);
    modalForm.querySelector(".form-status").textContent = "";
    modal.showModal();
  });
});
modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => modal.close()));
modal.addEventListener("click", (e) => { if (e.target === modal) modal.close(); }); // клик по затемнению

/* ---------- Мобильная кнопка: как только главная кнопка первого экрана не видна, и не поверх формы ---------- */

const mobileCta = document.getElementById("mobile-cta");
if ("IntersectionObserver" in window) {
  const hero = document.querySelector(".hero-actions");
  const audit = document.getElementById("audit");
  const seen = new Map();
  const update = () => mobileCta.classList.toggle("show", !seen.get(hero) && !seen.get(audit));
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => seen.set(e.target, e.isIntersecting));
    update();
  });
  io.observe(hero);
  io.observe(audit);
}

/* ---------- Этапы «Как работаем»: заполняются при прокрутке (как в Land Engine) ---------- */

const processSteps = [...document.getElementById("steps").children];

function updateSteps() {
  // Шаг заполняется, когда его кружок проходит линию на экране; линия для каждого следующего шага чуть выше,
  // поэтому в один ряд на компьютере шаги загораются по очереди, а не все сразу
  const vh = window.innerHeight;
  const n = processSteps.length;
  const tops = processSteps.map((li) => li.getBoundingClientRect().top); // сначала читаем, потом меняем классы
  processSteps.forEach((li, i) => li.classList.toggle("is-done", tops[i] < vh * (0.8 - 0.4 * i / n)));
}

let ticking = false;
window.addEventListener("scroll", () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { updateSteps(); ticking = false; });
}, { passive: true });
updateSteps();

/* ---------- Появление блоков ---------- */

if (!reduceMotion && "IntersectionObserver" in window) {
  const items = document.querySelectorAll(".channel, .included li, .funnel li, .clients li, .steps li");
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add("is-in");
      io.unobserve(e.target);
    });
  }, { rootMargin: "0px 0px -8% 0px" });
  items.forEach((el, i) => {
    el.classList.add("reveal");
    el.style.transitionDelay = `${(i % 3) * 80}ms`;
    io.observe(el);
  });
}

// Скриншоты кейсов открываются в попапе с крестиком
const shotModal = document.getElementById("shot-modal");
if (shotModal && shotModal.showModal) {
  const shotImg = shotModal.querySelector("img");
  document.querySelectorAll(".case-shot").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const img = link.querySelector("img");
      shotImg.src = link.href;
      shotImg.alt = img ? img.alt : "";
      shotModal.showModal();
    });
  });
  shotModal.querySelector("[data-close]").addEventListener("click", () => shotModal.close());
  shotModal.addEventListener("click", (e) => { if (e.target === shotModal) shotModal.close(); });
}

// Кейсы: сначала 3, остальные по кнопке
(() => {
  const cases = [...document.querySelectorAll("#cases .case")];
  const btn = document.querySelector(".case-toggle");
  if (!btn || cases.length <= 3) return;
  const extra = cases.slice(3);
  extra.forEach((c) => { c.hidden = true; });
  btn.textContent = `Показать ещё ${extra.length} ${extra.length === 1 ? "кейс" : extra.length < 5 ? "кейса" : "кейсов"}`;
  btn.hidden = false;
  const showAll = () => {
    extra.forEach((c) => { c.hidden = false; c.classList.add("is-in"); });
    btn.remove();
  };
  btn.addEventListener("click", () => {
    showAll();
    extra[0].scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // Ссылка из рекламы на скрытый кейс (#case-moskva и т. п.): раскрыть все и показать его
  const openHash = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const target = id && cases.find((c) => c.id === id);
    if (!target) return;
    if (target.hidden) showAll();
    target.classList.add("is-in");
    requestAnimationFrame(() => target.scrollIntoView({ block: "start", behavior: "instant" }));
  };
  openHash();
  addEventListener("hashchange", openHash);
})();

// Значок в шапке: при прокрутке три треугольника по кругу меняются местами
(() => {
  const tris = [...document.querySelectorAll(".logo-mark .tri")];
  if (!tris.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const R = 10;            // радиус круга в единицах значка
  const STEP = 600;        // столько пикселей прокрутки — один переход на соседнее место (120°)
  const base = tris.map((t) => +t.dataset.a * Math.PI / 180);
  let ticking = false;
  const draw = () => {
    ticking = false;
    const phi = (scrollY / STEP) * (2 * Math.PI / 3);
    tris.forEach((t, i) => {
      const a = base[i];
      const dx = R * (Math.cos(a + phi) - Math.cos(a));
      const dy = R * (Math.sin(a + phi) - Math.sin(a));
      t.setAttribute("transform", `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
    });
  };
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(draw); } }, { passive: true });
  draw();
})();

// Срок акции «Лендинг для ЖК в подарок»: всегда до последнего дня текущего месяца
(() => {
  const months = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const left = last - now.getDate(); // сколько дней после сегодняшнего
  const word = (n) => (n % 10 === 1 && n % 100 !== 11) ? "день" : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? "дня" : "дней";
  const tail = left === 0 ? "последний день" : `${left === 1 ? "остался" : "осталось"} ${left}\u00a0${word(left)}`;
  document.querySelectorAll("[data-deadline]").forEach((el) => {
    el.textContent = `До ${last}\u00a0${months[now.getMonth()]} · `;
    const b = document.createElement("b");
    b.textContent = tail;
    el.append(b);
  });
})();

// Клики по кнопкам связи → отдельные цели Метрики (click_telegram, click_max, click_max_bot).
// Один обработчик на document: новые кнопки тоже считаются. Переходу не мешает: без preventDefault, ошибки Метрики глушим.
(() => {
  const goalOf = (a) => {
    let u;
    try { u = new URL(a.href, location.href); } catch { return ""; }
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname.toLowerCase();
    if (host === "t.me" && path.replace(/\/$/, "") === "/a_pochivalov") return "click_telegram";
    if (host === "max.ru" && path.startsWith("/u/f9lhod")) return "click_max";
    if (host === "max.ru" && path.replace(/\/$/, "") === "/id633067457803_bot") return "click_max_bot";
    return "";
  };
  const track = (e) => {
    if (e.type === "auxclick" && e.button !== 1) return; // средняя кнопка — «открыть в новой вкладке»
    const a = e.target.closest && e.target.closest("a[href]");
    const goal = a && goalOf(a);
    if (!goal) return;
    try { if (typeof window.ym === "function") window.ym(99790839, "reachGoal", goal); } catch {}
  };
  document.addEventListener("click", track, true);
  document.addEventListener("auxclick", track, true);
})();
