// Проверка логики index.html без браузера: достаём <script> и исполняем с mock DOM.
import { readFileSync } from "node:fs";
import path from "node:path";

const htmlPath = path.resolve(import.meta.dirname, "..", "index.html");
const html = readFileSync(htmlPath, "utf8");

const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) throw new Error("Не найден блок <script>");
const src = m[1];

/* ---------- mock DOM ---------- */
const handlers = {};
let dyn = 0;

function mkInput(name, value) {
  return { kind: "input", name, value, checked: false };
}
const formInputs = [
  mkInput("kal", "yes"), mkInput("kal", "no"), mkInput("kal", "move"),
  mkInput("attend", "yes"), mkInput("attend", "maybe"), mkInput("attend", "no"),
  mkInput("ng", "other"), mkInput("ng", "any")
];

function formQueryAll(sel) {
  const name = (sel.match(/\[name=([a-z]+)\]/) || [])[1];
  const value = (sel.match(/\[value=([a-z]+)\]/) || [])[1];
  const onlyChecked = sel.endsWith(":checked");
  return formInputs.filter(i =>
    (!name || i.name === name) && (!value || i.value === value) && (!onlyChecked || i.checked)
  );
}
function formQuery(sel) { return formQueryAll(sel)[0] || null; }

function makeEl(id) {
  return {
    id, hidden: false, value: "", textContent: "", innerHTML: "", href: "",
    style: {}, classList: { toggle() {}, add() {}, remove() {} },
    addEventListener(type, fn) { handlers[id + ":" + type] = fn; },
    focus() {}, select() {}, click() {}, reset() { this.value = ""; },
    querySelector: formQuery, querySelectorAll: formQueryAll
  };
}

const document = {
  title: "",
  getElementById(id) { if (!document._els.has(id)) document._els.set(id, makeEl(id)); return document._els.get(id); },
  _els: new Map(),
  querySelector() { return null; },
  querySelectorAll() { return []; },
  createElement(tag) { return makeEl("dyn_" + (++dyn)); },
  body: { appendChild() {}, removeChild() {} },
  execCommand() { return true; }
};

function el(id) { return document.getElementById(id); }

class LS {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}
const localStorage = new LS();
const sessionStorage = new LS();
const location = { hash: "#/", pathname: "/vstrecha/", search: "" };
const resetCalls = [];
const history = { replaceState(a, b, url) { resetCalls.push(url); location.hash = ""; } };
const window = { isSecureContext: false, addEventListener() {}, scrollTo() {} };
const navigator = {};

/* ---------- mock fetch: управляем поведением из теста ---------- */
const fetchHolder = { fn: async () => { throw new Error("fetch не задан"); } };
const fetchMock = (url, opts) => fetchHolder.fn(url, opts);

/* ---------- исполнение скрипта страницы ---------- */
const harness = { api: {} };
const run = new Function(
  "document", "window", "location", "localStorage", "sessionStorage", "navigator", "fetch", "history", "harness",
  src + "\n;harness.api={encodeAnswer,decodeAnswer,normalize,mergeRecords,parsePasted,csvCell,nameTokens,resultsList,renderResults,route,showThanks,sendToServer,loadFromServer,setDays,dayCounts,dayLabel,renderCal,startHashReset,CONFIG,form};"
);
run(document, window, location, localStorage, sessionStorage, navigator, fetchMock, history, harness);
const api = harness.api;

/* ---------- проверки ---------- */
let pass = 0, fail = 0;
function check(label, cond, extra) {
  if (cond) { pass++; console.log("PASS  " + label); }
  else { fail++; console.log("FAIL  " + label + (extra ? "  -> " + extra : "")); }
}

const { encodeAnswer, decodeAnswer, normalize, mergeRecords, parsePasted, csvCell, resultsList, renderResults, route, CONFIG } = api;

// В репозитории collectUrl уже заполнен; старые проверки идут в режиме «без сервера».
CONFIG.collectUrl = "";
CONFIG.readUrl = "";

// 1. Код ответа: кириллица, повторный разбор
const rec = normalize({
  id: "k1", ts: 1000, name: "Иван Петров", contact: "+7 900 111-22-33",
  kal: "no", city: "Санкт-Петербург", attend: "yes", ng: ["dec", "other", "bad"],
  ngDates: "5–7 января", guests: "1", comment: "«Нужен зал» и экран"
});
const code = encodeAnswer(rec);
const back = decodeAnswer(code);
check("код начинается с префикса", code.startsWith(CONFIG.codePrefix));
check("длина кода приемлема для чата", code.length < 500, "len=" + code.length);
check("декод вернул то же имя", back && back.name === "Иван Петров", back && back.name);
check("декод вернул город", back && back.city === "Санкт-Петербург");
check("декод вернул комментарий с кавычками", back && back.comment === "«Нужен зал» и экран");
check("невалидное значение ng отброшено", back && back.ng.join(",") === "other", back && back.ng.join(","));
check("старое dec превратилось в дни 30–31 дек", back && back.days.join(",") === "2026-12-30,2026-12-31", back && back.days.join(","));

// 2. Плохие данные
check("мусорный код -> null", decodeAnswer("VST1-%%%ne_kod") === null);
check("пустой код -> null", decodeAnswer("   ") === null);
check("JSON-ответ принимается напрямую", decodeAnswer('{"name":"Мария","contact":"@maria","kal":"yes","attend":"no","ng":["jan"]}') !== null);
check("анкета без имени отклоняется", normalize({ name: "", contact: "x" }) === null);
check("невалидный attend приводится к maybe", normalize({ name: "A", attend: "??" }).attend === "maybe");
check("невалидный guests приводится к unknown", normalize({ name: "A", guests: "5" }).guests === "unknown");

// 3. Дубли и обновление ответа (ключ по контакту)
const a1 = normalize({ name: "Иван Петров", contact: "+7 900 111-22-33", kal: "no", city: "СПб", attend: "maybe", ts: 100 });
const a2 = normalize({ name: "Иван Петров", contact: "+79001112233", kal: "no", city: "СПб", attend: "yes", ng: ["dec"], ts: 200 });
const merged = mergeRecords([a1], [a2]);
check("тот же человек не задваивается", merged.list.length === 1, "len=" + merged.list.length);
check("более поздний ответ перезаписал ранний", merged.list[0].attend === "yes" && merged.updated === 1);
const merged2 = mergeRecords(merged.list, [normalize({ name: "Мария", contact: "@maria", kal: "yes", attend: "yes", ts: 5 })]);
check("новый человек добавлен", merged2.added === 1 && merged2.list.length === 2);

// 4. Разбор вставленного текста
const pasted = code + "\n\n" + encodeAnswer(a2) + "\nмусорная-строка\n";
const parsed = parsePasted(pasted);
check("прочитаны оба кода", parsed.out.length === 2, "out=" + parsed.out.length);
check("мусорная строка посчитана", parsed.bad === 1, "bad=" + parsed.bad);

// 5. CSV
check("CSV-ячейка с ; и кавычками экранирована", csvCell('Придёт; "да"') === '"Придёт; ""да"""', csvCell('Придёт; "да"'));
check("обычная ячейка не меняется", csvCell("Иван") === "Иван");

// 6. Полный путь: отправка анкеты -> код -> сводка
el("name").value = "Оля Иванова";
el("contact").value = "@olya";
formInputs.find(i => i.name === "kal" && i.value === "yes").checked = true;
formInputs.find(i => i.name === "attend" && i.value === "yes").checked = true;
api.setDays(["2027-01-01", "2027-01-02"]);
handlers["form:submit"]({ preventDefault() {} });
const codeOut = el("codeOut").value;
check("после отправки показан код", codeOut.startsWith(CONFIG.codePrefix) && codeOut.length > 20);
check("открыт экран ответа", el("viewThanks").hidden === false && el("viewSurvey").hidden === true);
check("Telegram-ссылка содержит код", el("shareTg").href.includes(encodeURIComponent(codeOut)));
check("WhatsApp-ссылка содержит код", el("shareWa").href.includes(encodeURIComponent(codeOut)));
check("ошибка формы пуста", el("formErr").textContent === "", el("formErr").textContent);

el("paste").value = codeOut + "\n" + code + "\n" + encodeAnswer(normalize({ name: "Петр", contact: "@petr", kal: "no", city: "Рига", attend: "no", ts: 300 }));
handlers["addBtn:click"]({});
const list = resultsList();
check("в сводке 3 разных человека", list.length === 3, "len=" + list.length);

// 7. Сводка и группы
location.hash = "#/results";
route();
check("без пароля итоги закрыты", el("orgGate").hidden === false && el("orgContent").hidden === true);
el("orgPassInput").value = "неверный";
handlers["orgUnlockBtn:click"]();
check("неверный пароль не открывает итоги", el("orgContent").hidden === true && el("orgErr").textContent.includes("Неверный"), el("orgErr").textContent);
el("orgPassInput").value = CONFIG.orgPass;
handlers["orgUnlockBtn:click"]();
check("верный пароль открывает итоги", el("orgContent").hidden === false && el("orgGate").hidden === true);
check("таблица «В Калининграде» содержит Олю", el("tableKal").innerHTML.includes("Оля"));
check("таблица «Не в Калининграде» содержит Ригу", el("tableOut").innerHTML.includes("Рига"));
check("статистика отрисована", el("stats").innerHTML.includes("в Калининграде") && el("stats").innerHTML.includes("придут"));
check("НГ-таблица знает про январь 2027", el("tableNg").innerHTML.includes("Январь 2027"));
check("таблица по дням показывает 1 янв 27", el("tableDays").innerHTML.includes("1 янв 27"), el("tableDays").innerHTML.slice(0, 200));
check("отказ показан тегом", el("tableAttend").innerHTML.includes("Не придёт"));
check("счётчик «в Калининграде» = 1", /<b>1<\/b><span>в Калининграде/.test(el("stats").innerHTML), el("stats").innerHTML.slice(0, 200));

// 8. Сверка со списком класса
el("roster").value = "Оля Иванова\nПетр\nСоня Владимирова";
handlers["rosterBtn:click"]({});
check("не ответивший найден", el("rosterOut").innerHTML.includes("Соня Владимирова"));
check("недостающих ровно один", el("rosterOut").innerHTML.includes("Не ответили (1)"), el("rosterOut").innerHTML.slice(0, 200));

// 9. Повторный визит гостя: его ответ восстанавливается
localStorage.map.delete(CONFIG.resultsKey);
el("viewThanks").hidden = true;
el("viewSurvey").hidden = false;
location.hash = "#/";
route();
check("при повторном открытии показан прошлый ответ гостя", el("codeOut").value === codeOut);

// 10. Обязательные поля: без контакта анкета не отправляется
localStorage.map.clear();
el("viewThanks").hidden = true;
el("viewSurvey").hidden = false;
el("name").value = "Без контакта";
el("contact").value = "";
handlers["form:submit"]({ preventDefault() {} });
const mineAfterBlocked = JSON.parse(localStorage.getItem(CONFIG.myKey) || "[]");
check("без контакта отправка заблокирована",
  el("formErr").textContent.length > 0 && mineAfterBlocked.length === 0 && el("codeOut").value === codeOut,
  "err='" + el("formErr").textContent + "', сохранено записей: " + mineAfterBlocked.length);
el("city").value = "";
formInputs.find(i => i.name === "kal" && i.value === "no").checked = true;
el("contact").value = "@test";
handlers["form:submit"]({ preventDefault() {} });
check("город обязателен, выбран «другой город»", el("formErr").textContent.includes("каком городе"), el("formErr").textContent);
el("city").value = "Вильнюс";
handlers["form:submit"]({ preventDefault() {} });
check("после исправления код выдан", el("codeOut").value.startsWith(CONFIG.codePrefix) && el("formErr").textContent === "");
check("город попал в код", decodeAnswer(el("codeOut").value).city === "Вильнюс");

/* ================= НОВЫЕ ПРОВЕРКИ: автоприём через Apps Script ================= */

// 11. Отправка анкеты при включённом collectUrl: fetch вызван, блок кода скрыт.
localStorage.map.clear();
el("viewThanks").hidden = true;
el("viewSurvey").hidden = false;
CONFIG.collectUrl = "https://script.google.com/macros/s/TEST/exec";
CONFIG.readUrl = "";

const fetchCalls = [];
fetchHolder.fn = async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true }; };

el("name").value = "Тест Автоприём";
el("contact").value = "@auto";
formInputs.find(i => i.name === "kal" && i.value === "yes").checked = true;
formInputs.find(i => i.name === "attend" && i.value === "yes").checked = true;
api.setDays(["2026-12-31"]);

// Проходим полным путём: сабмит формы -> локальный резерв -> fetch -> экран «спасибо».
handlers["form:submit"]({ preventDefault() {} });
await new Promise(r => setTimeout(r, 0)); // даём async sendToServer завершиться

check("fetch вызван один раз", fetchCalls.length === 1, "вызовов: " + fetchCalls.length);
check("fetch отправил на collectUrl", fetchCalls[0] && fetchCalls[0].url === CONFIG.collectUrl);
check("метод POST и no-cors", fetchCalls[0].opts.method === "POST" && fetchCalls[0].opts.mode === "no-cors");
const sentBody = JSON.parse(fetchCalls[0].opts.body);
check("в теле лежит ответ анкеты", sentBody.type === "answer" && sentBody.rec.name === "Тест Автоприём");
check("блок кода скрыт в авторежиме", el("thanksCodeBlock").hidden === true);
check("показано сообщение «ответ отправлен»", el("thanksRemoteNote").hidden === false && el("thanksTitle").textContent.includes("отправлен"));
check("ответ сохранён локально как резерв", JSON.parse(localStorage.getItem(CONFIG.myKey) || "[]").length === 1);

// 12. Сбой сети при включённом collectUrl: код показан как резерв.
fetchHolder.fn = async () => { throw new Error("нет сети"); };
await api.sendToServer(normalize({ name: "Офлайн Тест", contact: "@off", kal: "no", city: "Кёнигсберг", attend: "maybe", ts: 600 }), false);
check("при сбое сети блок кода показан", el("thanksCodeBlock").hidden === false);
check("при сбое сети показано предупреждение", el("copyNote").textContent.length > 0);
CONFIG.collectUrl = "";
el("thanksCodeBlock").hidden = false;
el("thanksRemoteNote").hidden = true;
el("copyNote").textContent = "";

// 13. loadFromServer: чтение таблицы и слияние с локальным списком.
CONFIG.readUrl = "https://script.google.com/macros/s/TEST/exec";
localStorage.map.delete(CONFIG.resultsKey);
writeLS2(CONFIG.resultsKey, [normalize({ name: "Старый Локальный", contact: "@old", kal: "yes", attend: "yes", ts: 10 })]);
fetchHolder.fn = async () => ({
  ok: true,
  json: async () => ({
    ok: true,
    recs: [
      { name: "Из Таблицы", contact: "@tbl", kal: "yes", attend: "yes", ng: ["jan"], ts: 700 },
      { name: "Старый Локальный", contact: "@old", kal: "yes", attend: "no", ts: 800 }
    ]
  })
});
const loadRes = await api.loadFromServer();
check("загрузка из таблицы успешна", loadRes.ok === true, JSON.stringify(loadRes));
const afterLoad = resultsList();
check("после загрузки 2 человека", afterLoad.length === 2, "len=" + afterLoad.length);
check("из таблицы добавился новый", afterLoad.some(r => r.name === "Из Таблицы"));
check("локальный человек обновлён таблицей", afterLoad.find(r => r.contact === "@old").attend === "no");

// 14. Ошибка чтения таблицы.
fetchHolder.fn = async () => ({ ok: false, status: 500 });
const badRes = await api.loadFromServer();
check("ошибка чтения обработана", badRes.ok === false && badRes.empty === false);

// 15. readUrl пуст: loadFromServer возвращает empty, ничего не ломает.
CONFIG.readUrl = "";
const emptyRes = await api.loadFromServer();
check("пустой readUrl -> empty", emptyRes.ok === false && emptyRes.empty === true);

/* ================= НОВЫЕ ПРОВЕРКИ: календарь дней ================= */

// 16. Календарь: 62 дня (31 дек + 31 янв), подписи, сортировка по популярности.
api.renderCal();
const calHtml = el("calWrap").innerHTML;
const dayCells = (calHtml.match(/data-day="/g) || []).length;
check("календарь нарисовал 62 дня", dayCells === 62, "ячеек: " + dayCells);
check("календарь знает оба месяца", calHtml.includes("Декабрь 2026") && calHtml.includes("Январь 2027"));
check("dayLabel форматирует как в приложении", api.dayLabel("2027-01-01") === "1 янв 27", api.dayLabel("2027-01-01"));
check("dayLabel декабря без года", api.dayLabel("2026-12-30") === "30 дек", api.dayLabel("2026-12-30"));

const calList = [
  normalize({ name: "А", contact: "@a", days: ["2026-12-31"], attend: "yes" }),
  normalize({ name: "Б", contact: "@b", days: ["2026-12-31", "2027-01-01"], attend: "yes" }),
  normalize({ name: "В", contact: "@v", days: ["2027-01-02"], attend: "yes" })
];
const dc = api.dayCounts(calList);
check("dayCounts сортирует по убыванию", dc[0][0] === "2026-12-31" && dc[0][1].length === 2, JSON.stringify(dc.map(x => [x[0], x[1].length])));

// 17. Старые ответы jan -> 1–3 января (совместимость с уже отправленными кодами).
const legacy = normalize({ name: "Легаси", contact: "@leg", ng: ["jan"], attend: "maybe" });
check("старый jan -> 3 дня января", legacy.days.join(",") === "2027-01-01,2027-01-02,2027-01-03", legacy.days.join(","));
check("старый dec+any -> дни и метка any", (() => {
  const r = normalize({ name: "X", contact: "@x", ng: ["dec", "any"] });
  return r.days.length === 2 && r.ng.join(",") === "any";
})());

// 18. Старт по ссылке: всегда анкета, даже если в адресе остался #/results.
localStorage.map.delete(CONFIG.myKey);
localStorage.map.delete(CONFIG.resultsKey);
el("viewThanks").hidden = true;
location.hash = "#/results";
api.startHashReset();
check("при старте с #/results хэш сброшен", location.hash === "" && resetCalls.length === 1,
  "hash='" + location.hash + "', вызовов replaceState: " + resetCalls.length);
route();
check("после сброса открыта анкета, а не вкладка организатора",
  el("viewSurvey").hidden === false && el("viewResults").hidden === true);
location.hash = "#/results";
route();
check("в сессии «Итоги» по-прежнему открываются по клику", el("viewResults").hidden === false);

console.log("\nИтог: " + pass + " пройдено, " + fail + " провалено.");
process.exit(fail ? 1 : 0);

function writeLS2(key, value){
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}
