// Сервер «ИИгр онлайн»: живой чат и обсуждения для публичного сайта.
// Данные — в Yandex Database (Россия). Секретов в коде нет: доступ к базе даёт роль робота функции.
"use strict";
const { Driver, TokenAuthService, TypedValues, TypedData, TableDescription, Column, Types } = require("ydb-sdk");
const crypto = require("crypto"), zlib = require("zlib");
const dns = require("dns").promises, net = require("net");

const ORIGINS = (process.env.ALLOW_ORIGIN || "https://dsaskarov.github.io").split(",");
const ROOMS = { test: 200, live: 500, "talk-site": 1000, "talk-industry": 1000, "talk-wishes": 1000 };
const BAD = /(ху[йяеёи]|пизд|бля|[её]б[аоуи]н|муда[кч]|пидо|гандон|шлюх|сука|казино|ставк|букмекер|водк|пиво|алкогол|viagra|casino)/i;
const LINK = /(https?:\/\/|www\.|t\.me\/|\.(ru|com|net|org|рф|io|me)\b)/i;
// Игры с рейтингом: допустимые результаты и минимальное время игры (защита от явной подделки)
const GAMES = {
  test:  { min: 1,  max: 1000, asc: false, minMs: v => 0 },            // проверочная, на сайте не показывается
  bugs:  { min: 1,  max: 600,  asc: false, minMs: v => 25000 },          // «Лови баги»: очки за 30 секунд (с сериями ×3)
  post:  { min: 1,  max: 1000, asc: false, minMs: v => v * 600 },        // «Звёздный почтальон»: доставлено писем
  react: { min: 90, max: 3000, asc: true,  minMs: v => 5 * (v + 1000) }, // «Быстрее нейросети»: среднее время реакции, мс
  cat:   { min: 1,  max: 400,  asc: false, minMs: v => Math.min(110000, v * 350) }, // «Кот на орбите»: рыба за 3 орбиты
  words: { min: 1,  max: 3000, asc: false, minMs: v => Math.min(900000, v * 100) },  // «Ферма слов»: очки за сезон
  hex:   { min: 1,  max: 200000, asc: false, minMs: v => Math.min(1800000, v * 30) },  // «Пульсар»: десятые секунды × множитель уровня (до ×3)
  hexd:  { min: 1,  max: 100000, asc: false, minMs: v => Math.min(1800000, v * 95) },  // «Пульсар»: испытание дня, десятые секунды
  life:  { min: 1,  max: 100000, asc: false, minMs: v => Math.min(1200000, v * 20) },  // «Жизнь с нуля»: капитал / 100
  gai:   { min: 1,  max: 1000,   asc: false, minMs: v => 30000 },                       // «Жезл»: очки за смену
  gaim:  { min: 1,  max: 50000000, asc: false, minMs: v => 30000 },                     // «Жезл»: заработано премий за карьеру, ₽
  gaix:  { min: 1,  max: 1000000, asc: false, minMs: v => 30000 },                      // «Жезл»: опыт карьеры
  conq:  { min: 3,  max: 500,    asc: true,  minMs: v => v * 2500 }                     // «Континенты»: ходов до победы
};
const RESV = /команд|✓|dsaskarov|адм[иi]н|admin|модер|moder|иигр|iigr|поддержк|support|claude|anthropic|официал|official/i;

const FOLDER_ID = "b1g52stf4nhegsql0vgk", TR_DAY_CAP = 600000, TR_LANGS = ["en", "uk", "be", "kk", "uz", "hy", "az", "ka", "de", "fr", "es", "it", "pt", "pl", "tr", "zh", "ja", "ko", "hi"];
let driver = null, token = "", salt = "", ready = null;
const auth = { getAuthMetadata: async () => new TokenAuthService(token).getAuthMetadata() };

async function db(ctx) {
  token = (ctx && ctx.token && ctx.token.access_token) || token;
  if (!driver) {
    const cs = String(process.env.YDB_CS || ""), m = cs.match(/^(grpcs?:\/\/[^/?]+)\/?\?database=(.+)$/);
    driver = m ? new Driver({ endpoint: m[1], database: decodeURIComponent(m[2]), authService: auth }) : new Driver({ connectionString: cs, authService: auth });
    ready = (async () => {
      if (!(await driver.ready(8000))) throw new Error("db timeout");
      await driver.tableClient.withSession(async s => {
        const ensure = async (name, desc) => { try { await s.describeTable(name) } catch (_) { await s.createTable(name, desc) } };
        await ensure("msgs", new TableDescription()
          .withColumn(new Column("room", Types.optional(Types.UTF8))).withColumn(new Column("ts", Types.optional(Types.UINT64)))
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("n", Types.optional(Types.UTF8)))
          .withColumn(new Column("t", Types.optional(Types.UTF8))).withColumn(new Column("ip", Types.optional(Types.UTF8)))
          .withPrimaryKeys("room", "ts", "id"));
        await ensure("rl", new TableDescription()
          .withColumn(new Column("ip", Types.optional(Types.UTF8))).withColumn(new Column("ts", Types.optional(Types.UINT64)))
          .withColumn(new Column("cnt", Types.optional(Types.UINT64))).withPrimaryKeys("ip"));
        await ensure("scores", new TableDescription()
          .withColumn(new Column("game", Types.optional(Types.UTF8))).withColumn(new Column("nk", Types.optional(Types.UTF8)))
          .withColumn(new Column("n", Types.optional(Types.UTF8))).withColumn(new Column("v", Types.optional(Types.UINT64)))
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("game", "nk"));
        await ensure("orders", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("prod", Types.optional(Types.UTF8)))
          .withColumn(new Column("pid", Types.optional(Types.UTF8))).withColumn(new Column("st", Types.optional(Types.UTF8)))
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("id"));
        await ensure("receipts", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("rc", Types.optional(Types.UTF8)))
          .withColumn(new Column("st", Types.optional(Types.UTF8))).withColumn(new Column("err", Types.optional(Types.UTF8)))
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("id"));
        await ensure("team", new TableDescription()
          .withColumn(new Column("name", Types.optional(Types.UTF8))).withColumn(new Column("h", Types.optional(Types.UTF8)))
          .withColumn(new Column("role", Types.optional(Types.UTF8))).withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("name"));
        await ensure("modlog", new TableDescription()
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withColumn(new Column("id", Types.optional(Types.UTF8)))
          .withColumn(new Column("who", Types.optional(Types.UTF8))).withColumn(new Column("act", Types.optional(Types.UTF8)))
          .withColumn(new Column("what", Types.optional(Types.UTF8))).withPrimaryKeys("ts", "id"));
        await ensure("bans", new TableDescription()
          .withColumn(new Column("ip", Types.optional(Types.UTF8))).withColumn(new Column("until", Types.optional(Types.UINT64)))
          .withColumn(new Column("by", Types.optional(Types.UTF8))).withPrimaryKeys("ip"));
        await ensure("tg", new TableDescription()
          .withColumn(new Column("chat", Types.optional(Types.UTF8))).withColumn(new Column("name", Types.optional(Types.UTF8)))
          .withColumn(new Column("role", Types.optional(Types.UTF8))).withColumn(new Column("cats", Types.optional(Types.UTF8)))
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("chat"));
        await ensure("tglink", new TableDescription()
          .withColumn(new Column("code", Types.optional(Types.UTF8))).withColumn(new Column("name", Types.optional(Types.UTF8)))
          .withColumn(new Column("role", Types.optional(Types.UTF8))).withColumn(new Column("exp", Types.optional(Types.UINT64))).withPrimaryKeys("code"));
        await ensure("tgout", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("m", Types.optional(Types.UTF8)))
          .withColumn(new Column("b", Types.optional(Types.UTF8))).withPrimaryKeys("id"));
        await ensure("inbox", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("kind", Types.optional(Types.UTF8)))
          .withColumn(new Column("subj", Types.optional(Types.UTF8))).withColumn(new Column("text", Types.optional(Types.UTF8)))
          .withColumn(new Column("contact", Types.optional(Types.UTF8))).withColumn(new Column("st", Types.optional(Types.UTF8)))
          .withColumn(new Column("who", Types.optional(Types.UTF8))).withColumn(new Column("note", Types.optional(Types.UTF8)))
          .withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("id"));
        await ensure("statsub", new TableDescription()
          .withColumn(new Column("name", Types.optional(Types.UTF8))).withColumn(new Column("parts", Types.optional(Types.UTF8))).withPrimaryKeys("name"));
        await ensure("hits", new TableDescription()
          .withColumn(new Column("day", Types.optional(Types.UTF8))).withColumn(new Column("dev", Types.optional(Types.UTF8)))
          .withColumn(new Column("views", Types.optional(Types.UINT64))).withColumn(new Column("isnew", Types.optional(Types.UINT64))).withPrimaryKeys("day", "dev"));
        await ensure("devs", new TableDescription()
          .withColumn(new Column("dev", Types.optional(Types.UTF8))).withColumn(new Column("first", Types.optional(Types.UTF8))).withPrimaryKeys("dev"));
        await ensure("replies", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("ts", Types.optional(Types.UINT64)))
          .withColumn(new Column("by", Types.optional(Types.UTF8))).withColumn(new Column("text", Types.optional(Types.UTF8))).withPrimaryKeys("id", "ts"));
        await ensure("prio", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("p", Types.optional(Types.UINT64))).withPrimaryKeys("id"));
        await ensure("checks", new TableDescription()
          .withColumn(new Column("id", Types.optional(Types.UTF8))).withColumn(new Column("verdict", Types.optional(Types.UTF8)))
          .withColumn(new Column("res", Types.optional(Types.UTF8))).withColumn(new Column("ts", Types.optional(Types.UINT64))).withPrimaryKeys("id"));
        // Аккаунты авторов: вход через Telegram-бота, без паролей
        const T = (name, cols, keys) => ensure(name, cols.reduce((d, [c, t]) => d.withColumn(new Column(c, Types.optional(t))), new TableDescription()).withPrimaryKeys(...keys));
        await T("users", [["uid", Types.UTF8], ["chat", Types.UTF8], ["nick", Types.UTF8], ["ts", Types.UINT64]], ["uid"]);
        await T("ulogin", [["code", Types.UTF8], ["ph", Types.UTF8], ["st", Types.UTF8], ["uid", Types.UTF8], ["exp", Types.UINT64]], ["code"]);
        await T("usess", [["h", Types.UTF8], ["uid", Types.UTF8], ["exp", Types.UINT64]], ["h"]);
        await T("own", [["id", Types.UTF8], ["uid", Types.UTF8], ["pid", Types.UTF8], ["title", Types.UTF8], ["ts", Types.UINT64]], ["id"]);
        await T("uauth", [["k", Types.UTF8], ["uid", Types.UTF8], ["ts", Types.UINT64]], ["k"]);
        await T("ucode", [["k", Types.UTF8], ["h", Types.UTF8], ["exp", Types.UINT64], ["n", Types.UINT64], ["uid", Types.UTF8]], ["k"]);
        await T("uprof", [["uid", Types.UTF8], ["j", Types.UTF8]], ["uid"]);
        await T("msess", [["h", Types.UTF8], ["name", Types.UTF8], ["role", Types.UTF8], ["exp", Types.UINT64]], ["h"]);
        await T("hstat", [["day", Types.UTF8], ["k", Types.UTF8], ["cnt", Types.UINT64]], ["day", "k"]);
        await T("teamacc", [["uid", Types.UTF8], ["name", Types.UTF8], ["role", Types.UTF8], ["ts", Types.UINT64]], ["uid"]);
        await T("mgames", [["uid", Types.UTF8], ["gid", Types.UTF8], ["j", Types.UTF8], ["ts", Types.UINT64]], ["uid", "gid"]);
        await T("pv", [["pid", Types.UTF8], ["day", Types.UTF8], ["dev", Types.UTF8], ["v", Types.UINT64]], ["pid", "day", "dev"]);
        await T("rate", [["pid", Types.UTF8], ["k", Types.UTF8], ["s", Types.UINT32], ["ts", Types.UINT64]], ["pid", "k"]);
        await T("trc", [["k", Types.UTF8], ["v", Types.UTF8], ["ts", Types.UINT64]], ["k"]);
        await T("mgon", [["d", Types.UTF8], ["ts", Types.UINT64]], ["d"]);
        await T("purch", [["uid", Types.UTF8], ["id", Types.UTF8], ["prod", Types.UTF8], ["ts", Types.UINT64]], ["uid", "id"]);
        await T("dlscan", [["h", Types.UTF8], ["url", Types.UTF8], ["st", Types.UTF8], ["why", Types.UTF8], ["au", Types.UTF8], ["pid", Types.UTF8], ["ts", Types.UINT64]], ["h"]);
        await ensure("cfg", new TableDescription()
          .withColumn(new Column("k", Types.optional(Types.UTF8))).withColumn(new Column("v", Types.optional(Types.UTF8)))
          .withPrimaryKeys("k"));
      });
      salt = await q(`DECLARE $k AS Utf8; SELECT v FROM cfg WHERE k=$k;`, { $k: TypedValues.utf8("salt") }).then(r => r[0] && r[0].v);
      if (!salt) { salt = crypto.randomBytes(24).toString("hex"); await q(`DECLARE $k AS Utf8; DECLARE $v AS Utf8; UPSERT INTO cfg (k,v) VALUES ($k,$v);`, { $k: TypedValues.utf8("salt"), $v: TypedValues.utf8(salt) }) }
    })().catch(e => { driver = null; throw e });
  }
  await ready;
}
async function q(text, params) {
  return driver.tableClient.withSessionRetry(async s => {
    const r = await s.executeQuery(text, params);
    return r.resultSets && r.resultSets[0] ? TypedData.createNativeObjects(r.resultSets[0]) : [];
  });
}
const num = x => x && typeof x === "object" && x.toNumber ? x.toNumber() : Number(x || 0);

function reply(code, obj, origin) {
  const h = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin" };
  if (ORIGINS.includes(origin)) { h["Access-Control-Allow-Origin"] = origin; h["Access-Control-Allow-Methods"] = "GET,POST,OPTIONS"; h["Access-Control-Allow-Headers"] = "Content-Type"; h["Access-Control-Max-Age"] = "600" }
  return { statusCode: code, headers: h, body: obj === null ? "" : JSON.stringify(obj) };
}
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "").trim().slice(0, n);

// Ник: команда сайта (вошла в панель модерации) может писать под служебным ником с отметкой «✓ команда»; остальным — понятная ошибка вместо тихой замены
async function nickFor(b, ip) { const raw = clean(b.n, 30).replace(/^@/, "");
  if (b.k) { const me = await modAuth(b.k, ip); if (me && !me.blocked) { const base = (raw && !BAD.test(raw) && !LINK.test(raw) ? raw : me.name).replace(/\s*✓.*$/, "").slice(0, 20); return { n: base + " ✓ команда", team: me.name } } }
  if (raw && b.token && RESV.test(raw)) { const u = await userOf(b.token).catch(() => null); if (u && String(u.nick || "").toLowerCase() === raw.toLowerCase()) return { n: u.nick } }
  if (raw && (RESV.test(raw) || BAD.test(raw) || LINK.test(raw))) return { err: "Ник «" + raw + "» нельзя использовать: он похож на ник команды сайта, содержит ссылку или запрещённое слово. Выберите другой." };
  return { n: nickOf(b) } }
const nickOf = b => { const n = clean(b.n, 30).replace(/^@/, ""); return !n || RESV.test(n) || BAD.test(n) || LINK.test(n) ? "Аноним #" + clean(b.aid, 6).replace(/[^0-9A-Z]/g, "").slice(0, 6) : n };
const ipOf = (event, hd) => { const raw = rawIp(event, hd);
  return crypto.createHash("sha256").update(salt + raw).digest("hex").slice(0, 32) };
async function limit(ip, now, gap, perHour) {
  const lim = await q(`DECLARE $ip AS Utf8; SELECT ts, cnt FROM rl WHERE ip=$ip;`, { $ip: TypedValues.utf8(ip) });
  const last = lim[0] ? num(lim[0].ts) : 0, cnt = lim[0] && now - last < 3600e3 ? num(lim[0].cnt) : 0;
  if (now - last < gap) return { err: `Не так быстро: не чаще раза в ${Math.round(gap / 1000)} секунд.` };
  if (cnt >= perHour) return { err: `Лимит: ${perHour} в час. Отдохните немного.` };
  return { cnt };
}
// Проверка «не робот» (Yandex SmartCaptcha): после успешной проверки выдаём пропуск на 12 часов, привязанный к адресу
const env = k => { const v = process.env[k] || ""; return v === "-" ? "" : v };
const CAP_SECRET = env("CAPTCHA_SECRET"), CAP_KEY = env("CAPTCHA_SITEKEY");
const sign = (ip, exp) => crypto.createHmac("sha256", salt).update(ip + "|" + exp).digest("base64url").slice(0, 32);
// Пропуск: 20 минут — с любого адреса (если сменилась сеть), 12 часов — с того же адреса
const passOk = (p, ip) => { if (!CAP_SECRET) return true; const m = /^(\d{13})\.([\w-]{32})(?:\.(\d{13})\.([\w-]{32}))?$/.exec(String(p || "")); if (!m) return false;
  const now = Date.now(), ok = (a, b) => crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (m[3] && Number(m[3]) > now && Number(m[3]) <= now + 21 * 60e3 && ok(sign("any", Number(m[3])), m[4])) return true;
  const exp = Number(m[1]); return exp > now && ok(sign(ip, exp), m[2]) };
async function captchaOk(token, ipRaw) {
  try { const r = await fetch("https://smartcaptcha.cloud.yandex.ru/validate", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: CAP_SECRET, token: String(token || ""), ip: ipRaw }) });
    if (!r.ok) return true; const j = await r.json(); return j.status === "ok" } catch (_) { return true } }
const rawIp = (event, hd) => (event.requestContext && event.requestContext.identity && event.requestContext.identity.sourceIp) || String(hd["X-Forwarded-For"] || hd["x-forwarded-for"] || "").split(",")[0] || "0";
// Оплата через ЮKassa (API). Цены — только на сервере, клиенту не доверяем. Ключ — в переменной окружения из GitHub Secrets.
const SITE = "https://dsaskarov.github.io";
const PRODUCTS = {
  "voice-life": {price:"1000.00",game:"ozvuchka",title:"Дикторская озвучка — бессрочный доступ"},
  "post-full":  { price: "49.00", game: "pochtalyon", title: "Полная версия игры «Звёздный почтальон»" },
  "react-full": { price: "1.00",  game: "bystree",    title: "Полная версия игры «Быстрее нейросети»" }
};
const YK_SHOP = env("YK_SHOP"), YK_SECRET = env("YK_SECRET");
const yk = async (path, opt = {}) => {
  const r = await fetch("https://api.yookassa.ru/v3/" + path, Object.assign({}, opt, { headers: Object.assign({
    Authorization: "Basic " + Buffer.from(YK_SHOP + ":" + YK_SECRET).toString("base64"), "Content-Type": "application/json" }, opt.headers || {}) }));
  const j = await r.json().catch(() => ({})); if (!r.ok) console.error("yookassa", r.status, j && (j.code + " " + j.description)); return r.ok ? j : null };
const licOf = (id, prod) => crypto.createHmac("sha256", salt).update("lic|" + id + "|" + prod).digest("base64url").slice(0, 32);
const ORDER_ID = /^[0-9a-f]{24}$/;
async function getOrder(id) { const r = await q(`DECLARE $id AS Utf8; SELECT prod, pid, st FROM orders WHERE id=$id;`, { $id: TypedValues.utf8(id) }); return r[0] || null }
async function setSt(id, st) { await q(`DECLARE $id AS Utf8; DECLARE $st AS Utf8; UPDATE orders SET st=$st WHERE id=$id;`, { $id: TypedValues.utf8(id), $st: TypedValues.utf8(st) }) }
// Статус берём только из ЮKassa по id платежа — так поддельное уведомление ничего не даст
async function syncOrder(id, o) {
  if (!o || !o.pid || o.st === "succeeded" || o.st === "canceled" || !YK_SECRET) return o;
  const p = await yk("payments/" + encodeURIComponent(o.pid)); if (!p || !p.metadata || p.metadata.order !== id) return o;
  if(o.prod===VOICE && (o.st!=="pending" || !validVoicePayment(p,id) || p.id!==o.pid || (p.status==="succeeded" && (!p.paid || Number(p.refunded_amount?.value||0)>0))))return o;
  const P = PRODUCTS[o.prod]; if (p.status === "succeeded" && !(p.amount && p.amount.value === P.price && p.amount.currency === "RUB")) return o;
  const fresh = p.status !== o.st && p.status === "succeeded";
  if (p.status !== o.st && (p.status === "succeeded" || p.status === "canceled")) { await setSt(id, p.status); o.st = p.status }
  if (o.st === "succeeded") o.rc = await npdReceipt(id, o.prod, Date.parse(p.captured_at || p.created_at) || 0);
  if (fresh) await notify("buy", "Покупка: " + esc(P.title) + " — <b>" + P.price.replace(".00", "") + " ₽</b>. Чек: " + (o.rc ? "пробит ✅" : "не пробит, досылка завтра в 9:17"));
  return o }
// Чеки самозанятого в «Мой налог» (lknpd.nalog.ru). Официального API для своих сайтов нет — используем тот же API, что и веб-кабинет.
// Пароль — только в GitHub Secrets. Ошибка чека не ломает покупку: продажа остаётся в списке и пробивается повторно.
const NPD_INN = env("NPD_INN"), NPD_PASS = env("NPD_PASSWORD"), NPD = "https://lknpd.nalog.ru/api/v1";
const NPD_DEV = crypto.createHash("sha256").update("iigry-" + NPD_INN).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, "$1-$2-$3-$4-$5");
const devInfo = () => ({ sourceDeviceId: NPD_DEV, sourceType: "WEB", appVersion: "1.0.0", metaDetails: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" } });
let npdTok = "", npdExp = 0;
const cfgGet = async k => { const r = await q(`DECLARE $k AS Utf8; SELECT v FROM cfg WHERE k=$k;`, { $k: TypedValues.utf8(k) }); return r[0] ? r[0].v : "" };
const cfgSet = (k, v) => q(`DECLARE $k AS Utf8; DECLARE $v AS Utf8; UPSERT INTO cfg (k,v) VALUES ($k,$v);`, { $k: TypedValues.utf8(k), $v: TypedValues.utf8(v) });
async function npdFetch(path, body, tok) {
  const r = await fetch(NPD + path, { method: "POST", headers: Object.assign({ "Content-Type": "application/json", Accept: "application/json, text/plain, */*" }, tok ? { Authorization: "Bearer " + tok } : {}),
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j } }
async function npdToken() {
  if (npdTok && Date.now() < npdExp - 60e3) return npdTok;
  const rt = await cfgGet("npd_rt");
  if (rt) { const r = await npdFetch("/auth/token", { deviceInfo: devInfo(), refreshToken: rt });
    if (r.ok && r.j.token) { npdTok = r.j.token; npdExp = Date.parse(r.j.tokenExpireIn) || Date.now() + 600e3; if (r.j.refreshToken && r.j.refreshToken !== rt) await cfgSet("npd_rt", r.j.refreshToken); return npdTok } }
  if (!NPD_INN || !NPD_PASS) throw new Error("нет данных для входа в «Мой налог»");
  const r = await npdFetch("/auth/lkfl", { username: NPD_INN, password: NPD_PASS, deviceInfo: devInfo() });
  if (!r.ok || !r.j.token) throw new Error("вход в «Мой налог»: " + r.status + " " + String(r.j.message || r.j.code || "").slice(0, 120));
  npdTok = r.j.token; npdExp = Date.parse(r.j.tokenExpireIn) || Date.now() + 600e3; if (r.j.refreshToken) await cfgSet("npd_rt", r.j.refreshToken); return npdTok }
const mskIso = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 19) + "+03:00";
const rcUrl = rc => NPD_INN && rc ? NPD + "/receipt/" + NPD_INN + "/" + encodeURIComponent(rc) + "/print" : "";
async function getRc(id) { const r = await q(`DECLARE $id AS Utf8; SELECT rc, st FROM receipts WHERE id=$id;`, { $id: TypedValues.utf8(id) }); return r[0] || null }
const putRc = (id, rc, st, err) => q(`DECLARE $id AS Utf8; DECLARE $rc AS Utf8; DECLARE $st AS Utf8; DECLARE $e AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO receipts (id, rc, st, err, ts) VALUES ($id, $rc, $st, $e, $ts);`,
  { $id: TypedValues.utf8(id), $rc: TypedValues.utf8(rc || ""), $st: TypedValues.utf8(st), $e: TypedValues.utf8(String(err || "").slice(0, 300)), $ts: TypedValues.uint64(Date.now()) });
// Пробить чек по оплаченному заказу (один раз; повторный вызов безопасен)
async function npdReceipt(id, prod, paidAt) {
  if (!NPD_INN || !NPD_PASS) return "";
  const old = await getRc(id); if (old && old.rc) return old.rc;
  const P = PRODUCTS[prod]; if (!P) return "";
  try { const tok = await npdToken(), now = Date.now();
    const r = await npdFetch("/income", { paymentType: "CASH", ignoreMaxTotalIncomeRestriction: false,
      client: { contactPhone: null, displayName: null, incomeType: "FROM_INDIVIDUAL", inn: null },
      requestTime: mskIso(now), operationTime: mskIso(paidAt || now), services: [{ name: P.title, amount: Number(P.price), quantity: 1 }], totalAmount: P.price }, tok);
    if (r.status === 401) { npdTok = ""; await cfgSet("npd_rt", "") }
    if (!r.j.approvedReceiptUuid) throw new Error("чек: " + r.status + " " + String(r.j.message || r.j.code || "").slice(0, 150));
    await putRc(id, r.j.approvedReceiptUuid, "ok", ""); return r.j.approvedReceiptUuid }
  catch (e) { console.error("npd", e && e.message); await putRc(id, "", "fail", e && e.message); await notify("err", "Чек не пробился (заказ " + id.slice(0, 8) + "): " + esc(e && e.message)); return "" } }
async function npdCancel(id) {
  const old = await getRc(id); if (!old || !old.rc || old.st === "canceled") return;
  try { const tok = await npdToken(), now = mskIso(Date.now());
    const r = await npdFetch("/cancel", { operationTime: now, requestTime: now, comment: "Возврат средств", receiptUuid: old.rc, partnerCode: null }, tok);
    if (!r.ok) throw new Error("аннулирование: " + r.status); await putRc(id, old.rc, "canceled", "") } catch (e) { console.error("npd cancel", e && e.message) } }
// Модерация: главный ключ админа — в GitHub Secrets (ADMIN_KEY); коды модераторов выдаёт админ, на сервере хранится только их отпечаток
const ADMIN_KEY = env("ADMIN_KEY");
// Уровни доступа команды: кто за что отвечает
// q:* — очереди заявок (публикации, жалобы, предложения, резюме); contacts — видеть контакты заявителей (персональные данные)
const ROLES = {
  chat:      { t: "Модератор чата",           p: ["del", "ban"], ban: 7 },
  games:     { t: "Модератор рейтингов",      p: ["score"], ban: 0 },
  pub:       { t: "Модератор публикаций",     p: ["q:publish"], ban: 0 },
  rep:       { t: "Модератор жалоб",          p: ["q:complaint"], ban: 0 },
  idea:      { t: "Модератор предложений",    p: ["q:idea"], ban: 0 },
  community: { t: "Старший модератор сообщества", p: ["del", "ban", "score", "unban", "mods"], ban: 30 },
  content:   { t: "Старший модератор контента",   p: ["q:publish", "q:complaint", "q:idea", "mods"], ban: 0 },
  senior:    { t: "Главный модератор",        p: ["del", "ban", "score", "unban", "q:publish", "q:complaint", "q:idea", "mods"], ban: 30 },
  admin:     { t: "Админ",                    p: ["del", "ban", "score", "unban", "q:publish", "q:complaint", "q:idea", "q:resume", "contacts", "mods", "team"], ban: 30 }
};
const KINDS = { publish: "Заявки на публикацию", complaint: "Жалобы", idea: "Предложения и обращения", resume: "Резюме в команду", call: "Вызов команды в чате" };
const KPERM = { publish: "q:publish", complaint: "q:complaint", idea: "q:idea", resume: "q:resume", call: "del" };
// Приоритеты: 1 — критично (деньги, мошенничество, угрозы), 2 — важно (зовут команду, жалобы, спам и оскорбления), 3 — обычно
const PRIO = { 1: "🔴 Критично", 2: "🟠 Важно", 3: "🟡 Обычно" };
const P1 = /(мошенн|обман|угрож|верните деньги|не пришл|списал|не работает оплат|возврат денег|суд\b|полици|шантаж)/i;
const P2 = /(@?модер|@?админ|позовите|помогите|спам|оскорбл|мат\b|травл|ругают|взлом)/i;
const CALL = new RegExp(P1.source + "|" + P2.source, "i");
const prioOf = (kind, text) => P1.test(text) ? 1 : (kind === "call" || kind === "complaint") ? 2 : 3;
const LINK_MOD = id => "https://dsaskarov.github.io/mod.html#i=" + encodeURIComponent(id);
const QST = { new: "Новая", work: "В работе", ok: "Принято", no: "Отклонено" };
const kh = k => crypto.createHash("sha256").update(salt + "|mod|" + k).digest("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Вход в модерацию: постоянный ключ вводится один раз и меняется на временный пропуск (12 часов) — в браузере ключ не хранится
async function modAuth(k, ip) {
  k = String(k || "");
  if (/^ms\.[A-Za-z0-9_-]{43}$/.test(k)) { const r = (await q(`DECLARE $h AS Utf8; SELECT name, role, exp FROM msess WHERE h=$h;`, { $h: TypedValues.utf8(Hs("m|" + k)) }))[0];
    return r && num(r.exp) > Date.now() && (r.role === "admin" || ROLES[r.role]) ? { role: r.role, name: r.name, tok: k } : null }
  if (k.length < 16 || k.length > 200) return null;
  const fail = await q(`DECLARE $ip AS Utf8; SELECT ts, cnt FROM rl WHERE ip=$ip;`, { $ip: TypedValues.utf8("mf:" + ip) });
  if (fail[0] && Date.now() - num(fail[0].ts) < 3600e3 && num(fail[0].cnt) >= 10) return { blocked: true };
  if (ADMIN_KEY && same(k, ADMIN_KEY)) return { role: "admin", name: "Админ" };
  const h = kh(k), rows = await q(`DECLARE $h AS Utf8; SELECT name, role FROM team WHERE h=$h;`, { $h: TypedValues.utf8(h) });
  if (rows[0] && ROLES[rows[0].role]) return { role: rows[0].role, name: rows[0].name };
  const c = fail[0] && Date.now() - num(fail[0].ts) < 3600e3 ? num(fail[0].cnt) : 0;
  await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: TypedValues.utf8("mf:" + ip), $ts: TypedValues.uint64(Date.now()), $c: TypedValues.uint64(c + 1) });
  return null }
async function sendStats(chat, me) {
  const { P, adminP, head, tail } = await statsBuild();
  if (me.role === "admin") { const e = Date.now() + 15 * 60e3, url = "https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=export&e=" + e + "&t=" + expTok(e);
    return tgApi("sendMessage", { chat_id: chat, parse_mode: "HTML", disable_web_page_preview: true, text: "📊 " + head + Object.values(adminP).join("\n") + tail,
      reply_markup: { inline_keyboard: [[{ text: "🔄 Обновить", callback_data: "s:now" }, { text: "📥 Скачать таблицу (CSV)", url }], [{ text: "Панель админа →", url: "https://dsaskarov.github.io/mod.html" }]] } }) }
  const sb = (await q(`DECLARE $n AS Utf8; SELECT parts FROM statsub WHERE name=$n;`, { $n: TypedValues.utf8(me.name) }))[0], parts = String(sb && sb.parts || "").split(",").filter(k => P[k]);
  return tgApi("sendMessage", { chat_id: chat, parse_mode: "HTML", text: parts.length ? "📊 " + head + parts.map(k => P[k]).join("\n") + tail : "Админ пока не открыл вам статистику.",
    reply_markup: parts.length ? { inline_keyboard: [[{ text: "🔄 Обновить", callback_data: "s:now" }]] } : undefined }) }
async function sendMy(chat) { const u = await userByChat(chat), kb = { inline_keyboard: [[{ text: "🔄 Обновить", callback_data: "my" }, { text: "Кабинет →", url: "https://dsaskarov.github.io/kabinet.html" }]] };
  if (!u) return tgApi("sendMessage", { chat_id: chat, text: "Вы ещё не входили на сайт. Нажмите «Войти» на dsaskarov.github.io — и здесь появится статистика ваших проектов." });
  const ps = await myProjects(u.uid, await isAdminChat(chat)), L = ps.map(p => "• <b>" + esc(p.title) + "</b> — " + esc(p.st || "на проверке") + (p.check === "bad" ? " ⚠️" : "") +
    (p.stat ? "\n   за 7 дней: " + p.stat.days.slice(-7).reduce((a, x) => a + x.u, 0) + " игроков, " + p.stat.days.slice(-7).reduce((a, x) => a + x.v, 0) + " запусков · сегодня " + p.stat.days[13].u : "\n   статистика появится после публикации"));
  return tgApi("sendMessage", { chat_id: chat, parse_mode: "HTML", disable_web_page_preview: true, text: "📊 <b>Мои проекты</b> (" + esc(u.nick) + ")\n\n" + (L.length ? L.join("\n") : "Пока нет проектов. Опубликовать: dsaskarov.github.io/kak-opublikovat.html"), reply_markup: kb }) }
async function tgUpdate(u) {
      if (u.callback_query && /^U[BA]:[0-9a-f]{32}$/.test(String(u.callback_query.data || ""))) { const cq = u.callback_query, chat = String(cq.message && cq.message.chat && cq.message.chat.id || ""), [k, h] = cq.data.split(":");
        let t = "Нет доступа.";
        if (await isAdminChat(chat)) { const row = (await q(`DECLARE $h AS Utf8; SELECT au, url FROM dlscan WHERE h=$h;`, { $h: u8(h) }))[0];
          if (!row) t = "Запись не найдена.";
          else if (k === "UA") { await q(`DECLARE $h AS Utf8; DECLARE $s AS Utf8; UPDATE dlscan SET st=$s WHERE h=$h;`, { $h: u8(h), $s: u8("ok") }); t = "✅ Ссылка разрешена вручную — скачивание снова работает." }
          else { const usr = (await q(`SELECT uid, nick FROM users;`)).find(x => String(x.nick || "").toLowerCase() === String(row.au || "").toLowerCase());
            if (!usr) t = "Аккаунт автора «" + esc(row.au || "—") + "» не найден — забаньте вручную в панели.";
            else { await cfgSet("ban:" + usr.uid, "1"); await q(`DECLARE $u AS Utf8; DELETE FROM usess WHERE uid=$u;`, { $u: u8(usr.uid) }).catch(() => {}); t = "🚫 Автор «" + esc(usr.nick) + "» заблокирован: вход и публикация закрыты." } } }
        await tgApi("answerCallbackQuery", { callback_query_id: cq.id, text: t.replace(/<[^>]+>/g, "").slice(0, 190) }); await tgApi("sendMessage", { chat_id: chat, text: t, parse_mode: "HTML" }); return }
      if (u.callback_query && String(u.callback_query.data || "") === "s:now") { const cq = u.callback_query, chat = String(cq.message && cq.message.chat && cq.message.chat.id || "");
        const me = (await q(`DECLARE $c AS Utf8; SELECT name, role FROM tg WHERE chat=$c;`, { $c: TypedValues.utf8(chat) }))[0]; if (me) await sendStats(chat, me);
        await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return }
      if (u.callback_query && /^[LN]:[0-9a-f]{24}$/.test(String(u.callback_query.data || ""))) { const cq = u.callback_query, chat = String(cq.message && cq.message.chat && cq.message.chat.id || ""), [k, code] = cq.data.split(":");
        const l = (await q(`DECLARE $c AS Utf8; SELECT st, exp, uid, ph FROM ulogin WHERE code=$c;`, { $c: u8(code) }))[0]; let t;
        if (l && String(l.ph).startsWith("hz1:") && (!chat || cq.message.chat.type !== "private" || !cq.from || String(cq.from.id) !== chat)) { await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return }
        if (!chat || !l || l.st !== "wait" || num(l.exp) < Date.now()) t = "Ссылка для входа устарела. Нажмите «Войти» на сайте ещё раз.";
        else if (k === "N") { await q(`DECLARE $c AS Utf8; DECLARE $s AS Utf8; UPDATE ulogin SET st=$s WHERE code=$c;`, { $c: u8(code), $s: u8("no") }); t = "Вход отменён. Если вы не нажимали «Войти» — кто-то прислал вам чужую ссылку, просто не переходите по таким." }
        else if (l.uid) { const other = await userByChat(chat);
          if (other && other.uid !== l.uid) { await q(`DECLARE $c AS Utf8; DECLARE $s AS Utf8; UPDATE ulogin SET st=$s WHERE code=$c;`, { $c: u8(code), $s: u8("no") }); t = "Этот Telegram уже привязан к другому аккаунту сайта («" + esc(other.nick) + "»). Сначала отвяжите его там в кабинете." }
          else { await q(`DECLARE $u AS Utf8; DECLARE $c AS Utf8; UPDATE users SET chat=$c WHERE uid=$u;`, { $u: u8(l.uid), $c: u8(chat) });
            await q(`DECLARE $c AS Utf8; DECLARE $s AS Utf8; UPDATE ulogin SET st=$s WHERE code=$c;`, { $c: u8(code), $s: u8("ok") }); t = "✅ Telegram привязан к вашему аккаунту. Теперь сюда будут приходить ответы модераторов, а в кабинете можно привязать телефон (/phone)." } }
        else { let me = await userByChat(chat); if (!me) { me = { uid: crypto.randomBytes(8).toString("hex"), nick: "Автор-" + crypto.randomBytes(2).toString("hex").toUpperCase() };
            await q(`DECLARE $u AS Utf8; DECLARE $c AS Utf8; DECLARE $n AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO users (uid, chat, nick, ts) VALUES ($u, $c, $n, $ts);`, { $u: u8(me.uid), $c: u8(chat), $n: u8(me.nick), $ts: u64(Date.now()) }) }
          await q(`DECLARE $c AS Utf8; DECLARE $s AS Utf8; DECLARE $u AS Utf8; UPDATE ulogin SET st=$s, uid=$u WHERE code=$c;`, { $c: u8(code), $s: u8("ok"), $u: u8(me.uid) });
          t = "✅ Готово! Вернитесь на сайт — вход выполнится сам.\n\nВаш ник: <b>" + esc(me.nick) + "</b>" + (/^Автор-/.test(me.nick) ? " (временный — выберите свой в кабинете)" : "") + "\nСтатистика ваших проектов — команда /my." }
        await tgApi("editMessageText", { chat_id: chat, message_id: cq.message.message_id, text: t, parse_mode: "HTML" }); await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return }
      if (u.callback_query && String(u.callback_query.data || "") === "my") { const cq = u.callback_query, chat = String(cq.message && cq.message.chat && cq.message.chat.id || ""); await sendMy(chat); await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return }
      if (u.callback_query) { const cq = u.callback_query, chat = String(cq.message && cq.message.chat && cq.message.chat.id || ""), c = String(cq.data || "").slice(2);
        const r = await q(`DECLARE $c AS Utf8; SELECT role, cats FROM tg WHERE chat=$c;`, { $c: TypedValues.utf8(chat) });
        if (r[0] && CATS[c] && CAT_ROLES[c].includes(r[0].role)) { let on = String(r[0].cats || "").split(",").filter(Boolean); on = on.includes(c) ? on.filter(x => x !== c) : on.concat(c);
          await q(`DECLARE $c AS Utf8; DECLARE $k AS Utf8; UPDATE tg SET cats=$k WHERE chat=$c;`, { $c: TypedValues.utf8(chat), $k: TypedValues.utf8(on.join(",")) });
          await tgApi("editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: catsKb(r[0].role, on.join(",")) }) }
        await tgApi("answerCallbackQuery", { callback_query_id: cq.id }); return }
      const m = u.message; if (!m || !m.chat || m.chat.type !== "private") return;
      const chat = String(m.chat.id), txt = String(m.text || "").trim();
      const me = (await q(`DECLARE $c AS Utf8; SELECT name, role, cats FROM tg WHERE chat=$c;`, { $c: TypedValues.utf8(chat) }))[0];
      const say = (text, kb) => tgApi("sendMessage", Object.assign({ chat_id: chat, text, parse_mode: "HTML" }, kb ? { reply_markup: kb } : {}));
      if (m.contact) { const uu = await userByChat(chat), kb = { remove_keyboard: true };
        if (!uu) { await say("Сначала войдите на сайт через Telegram — тогда номер можно будет привязать.", kb); return }
        if (!m.from || String(m.contact.user_id || "") !== String(m.from.id)) { await say("Можно привязать только свой номер — нажмите кнопку «📱 Поделиться моим номером».", kb); return }
        const ph = normPhone(m.contact.phone_number); if (!ph) { await say("Номер не распознан.", kb); return }
        const au = await authOf("p:" + ph); if (au && au.uid !== uu.uid) { await say("Этот номер уже привязан к другому аккаунту сайта.", kb); return }
        await q(`DECLARE $k AS Utf8; DECLARE $u AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO uauth (k, uid, ts) VALUES ($k, $u, $ts);`, { $k: u8("p:" + ph), $u: u8(uu.uid), $ts: u64(Date.now()) });
        await say("✅ Номер привязан. Теперь на сайте можно входить и по номеру телефона — код будет приходить сюда, бесплатно. В открытом профиле номер не показывается, пока вы сами не включите это в кабинете.", kb); return }
      if (/^\/(phone|телефон)|^\/start phone$/i.test(txt)) { if (!(await userByChat(chat))) { await say("Сначала войдите на сайт через Telegram (кнопка «Войти» на dsaskarov.github.io)."); return }
        await say("Чтобы входить на сайт по номеру телефона, нажмите кнопку ниже — Telegram передаст ваш номер (только ваш, чужой нельзя).", { keyboard: [[{ text: "📱 Поделиться моим номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true }); return }
      const sm = /^\/start\s+in_([0-9a-f]{24})$/.exec(txt);
      if (sm) { const l = (await q(`DECLARE $c AS Utf8; SELECT st, exp, ph FROM ulogin WHERE code=$c;`, { $c: u8(sm[1]) }))[0];
        if (!l || l.st !== "wait" || num(l.exp) < Date.now()) { await say("Ссылка для входа устарела — нажмите «Войти» на сайте ещё раз."); return }
        const hz = String(l.ph).startsWith("hz1:");
        if (hz && (!u.message || u.message.chat.type !== "private")) return;
        await say("🔐 <b>Вход на сайт " + (hz ? "«Горизонт» (minecraft.dsaproject.com)" : "dsaskarov.github.io") + "</b>\n\nПодтвердите, если это вы только что нажали «Войти через Telegram». Если нет — нажмите «Это не я»: значит, кто-то прислал вам чужую ссылку.",
          { inline_keyboard: [[{ text: "✅ Да, это я", callback_data: "L:" + sm[1] }, { text: "✖️ Это не я", callback_data: "N:" + sm[1] }]] }); return }
      if (/^\/(my|мои)/i.test(txt)) { await sendMy(chat); return }
      const lm = /^\/link\s+(\d{6})$/.exec(txt) || (/^\d{6}$/.test(txt) ? [0, txt] : null);
      if (lm) { const l = (await q(`DECLARE $c AS Utf8; SELECT name, role, exp FROM tglink WHERE code=$c;`, { $c: TypedValues.utf8(lm[1]) }))[0];
        if (!l || num(l.exp) < Date.now()) { await say("Код не подошёл или устарел. Получите новый на странице модерации."); return }
        await q(`DECLARE $c AS Utf8; DELETE FROM tglink WHERE code=$c;`, { $c: TypedValues.utf8(lm[1]) });
        await q(`DECLARE $c AS Utf8; DECLARE $n AS Utf8; DECLARE $r AS Utf8; DECLARE $k AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO tg (chat, name, role, cats, ts) VALUES ($c, $n, $r, $k, $ts);`,
          { $c: TypedValues.utf8(chat), $n: TypedValues.utf8(l.name), $r: TypedValues.utf8(l.role), $k: TypedValues.utf8(DEF_CATS[l.role] || ""), $ts: TypedValues.uint64(Date.now()) });
        await say("Готово, <b>" + esc(l.name) + "</b>! Бот подключён. Выберите, о чём присылать уведомления:", catsKb(l.role, DEF_CATS[l.role]));
        await mlog(l.name, "подключил Telegram", "уведомления"); return }
      if (me && me.role === "admin" && /^\/visits/.test(txt)) { const off = (await cfgGet("visits_off")) === "1"; await cfgSet("visits_off", off ? "0" : "1");
        await say(off ? "👀 Сообщения о каждом заходе снова включены (до 27.11.2026). Выключить — /visits." : "🔕 Сообщения о каждом заходе выключены. Включить снова — /visits."); return }
      if (me && /^\/(stats|статистика)/.test(txt)) { await sendStats(chat, me); return }
      if (me && /^\/(settings|настройки)/.test(txt)) { await say("О чём присылать уведомления:", catsKb(me.role, me.cats)); return }
      if (me && /^\/stop/.test(txt)) { await q(`DECLARE $c AS Utf8; DELETE FROM tg WHERE chat=$c;`, { $c: TypedValues.utf8(chat) }); await say("Уведомления отключены. Подключиться снова можно кодом со страницы модерации."); return }
      await say(me ? "Команды: /my — мои проекты, /phone — привязать телефон, /stats — статистика сайта, /settings — выбрать уведомления, /stop — отключить." : "Привет! Это бот площадки «ИИгры онлайн» — dsaskarov.github.io\n\n🎮 Авторам: войдите на сайт через «Войти» — сюда будут приходить ответы модераторов и статистика ваших проектов (команда /my).\n\nЕсли вы в команде сайта: откройте страницу модерации, нажмите «Подключить Telegram» и пришлите сюда шестизначный код.");
}
// Telegram-бот: уведомления команде по категориям. Токен — в GitHub Secrets (TG_BOT_TOKEN).
const TG = env("TG_BOT_TOKEN"), TG_SECRET = TG ? crypto.createHash("sha256").update(TG + "|iigry-tg").digest("hex").slice(0, 48) : "";
const CATS = { buy: "💰 Покупки и чеки", err: "⚠️ Ошибки и сбои", mod: "🛡 Действия команды", chat: "💬 Новые сообщения в чате", ban: "🚫 Баны",
  pub: "🎮 Заявки на публикацию", rep: "🚩 Жалобы", idea: "💡 Предложения и обращения", job: "📄 Резюме в команду", stat: "📊 Сводка утром и вечером", imp: "🟠 Важное: зовут команду, жалобы (критичное приходит всегда)" };
const CAT_PERM = { imp: "del|q:complaint", stat: "team", buy: "team", err: "team", mod: "mods", chat: "del", ban: "ban", pub: "q:publish", rep: "q:complaint", idea: "q:idea", job: "q:resume" };
const CAT_ROLES = Object.fromEntries(Object.entries(CAT_PERM).map(([c, p]) => [c, Object.keys(ROLES).filter(r => p.split("|").some(x => ROLES[r].p.includes(x)))]));
const DEF_CATS = Object.fromEntries(Object.keys(ROLES).map(r => [r, Object.keys(CATS).filter(c => c !== "chat" && CAT_ROLES[c].includes(r)).join(",")]));
// Telegram недоступен из российских дата-центров напрямую, поэтому сообщения кладём в очередь,
// а пересылает их «ретранслятор» на GitHub Actions (он же забирает новые сообщения боту)
let tgSeq = 0;
async function tgApi(m, body) { if (!TG) return null;
  await q(`DECLARE $id AS Utf8; DECLARE $m AS Utf8; DECLARE $b AS Utf8; UPSERT INTO tgout (id, m, b) VALUES ($id, $m, $b);`,
    { $id: TypedValues.utf8(String(Date.now()).padStart(15, "0") + "-" + String(tgSeq++).padStart(4, "0") + crypto.randomBytes(2).toString("hex")), $m: TypedValues.utf8(m), $b: TypedValues.utf8(JSON.stringify(body)) });
  return { ok: true } }
async function tgDirect(m, body) { if (!TG) return null; try { const r = await fetch("https://api.telegram.org/bot" + TG + "/" + m, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) }); return await r.json() } catch (e) { console.error("tg", e && e.message); return null } }
const esc = t => String(t).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
// Срочное (жалобы, вызов команды в чате): приходит всем, кто может ответить, независимо от настроек категорий
// Критичное приходит всем, кто может ответить, всегда; важное — тем, у кого включено «Важное»; обычное — по категориям
const setPrio = (id, p) => q(`DECLARE $id AS Utf8; DECLARE $p AS Uint64; UPSERT INTO prio (id, p) VALUES ($id, $p);`, { $id: TypedValues.utf8(id), $p: TypedValues.uint64(p) });
async function notifyPrio(kind, p, text, id, cat) {
  await setPrio(id, p); if (!TG) return;
  if (p === 3) return notify(cat, text, id);
  try { const perm = KPERM[kind], rows = await q(`SELECT chat, role, cats FROM tg;`);
    await Promise.all(rows.filter(r => ROLES[r.role] && ROLES[r.role].p.includes(perm) && (p === 1 || String(r.cats || "").split(",").includes("imp"))).map(r => tgApi("sendMessage", { chat_id: r.chat, parse_mode: "HTML", disable_web_page_preview: true,
      text: (p === 1 ? "🔴 <b>КРИТИЧНО" : "🟠 <b>ВАЖНО") + " · " + esc(KINDS[kind]) + "</b>\n" + text, reply_markup: { inline_keyboard: [[{ text: "Ответить →", url: LINK_MOD(id) }]] } }))) } catch (e) { console.error("prio", e && e.message) } }
// except — имя члена команды, которому не присылаем его собственные действия
async function notify(cat, text, id, except) {
  if (!TG) return; try { const rows = await q(`SELECT chat, role, cats, name FROM tg;`);
    await Promise.all(rows.filter(r => String(r.cats || "").split(",").includes(cat) && (CAT_ROLES[cat] || []).includes(r.role) && !(except && r.name === except))
      .map(r => tgApi("sendMessage", Object.assign({ chat_id: r.chat, text: CATS[cat].split(" ")[0] + " " + text, parse_mode: "HTML", disable_web_page_preview: true },
        id ? { reply_markup: { inline_keyboard: [[{ text: "Открыть и ответить →", url: LINK_MOD(id) }]] } } : {})))) } catch (e) { console.error("notify", e && e.message) } }
function catsKb(role, cats) { const on = String(cats || "").split(",");
  return { inline_keyboard: Object.keys(CATS).filter(c => CAT_ROLES[c].includes(role)).map(c => [{ text: (on.includes(c) ? "✅ " : "⬜️ ") + CATS[c].replace(/^\S+ /, ""), callback_data: "t:" + c }]) } }
const mlog = (who, act, what) => notify(/^бан/.test(act) ? "ban" : "mod", "<b>" + esc(who) + "</b>: " + esc(act) + " — " + esc(String(what).slice(0, 200)), null, String(who).replace(/\s*\([^()]*\)$/, "")).then(() => q(`DECLARE $ts AS Uint64; DECLARE $id AS Utf8; DECLARE $w AS Utf8; DECLARE $a AS Utf8; DECLARE $x AS Utf8; UPSERT INTO modlog (ts, id, who, act, what) VALUES ($ts, $id, $w, $a, $x);`,
  { $ts: TypedValues.uint64(Date.now()), $id: TypedValues.utf8(crypto.randomBytes(4).toString("hex")), $w: TypedValues.utf8(who), $a: TypedValues.utf8(act), $x: TypedValues.utf8(String(what).slice(0, 300)) }));
async function traffic(days) { const out = []; for (let i = days - 1; i >= 0; i--) { const day = new Date(Date.now() + 3 * 3600e3 - i * 864e5).toISOString().slice(0, 10);
    const r = await q(`DECLARE $d AS Utf8; SELECT COUNT(*) AS u, SUM(views) AS v, SUM(isnew) AS n FROM hits WHERE day=$d;`, { $d: TypedValues.utf8(day) });
    out.push({ day, uniq: num(r[0] && r[0].u), views: num(r[0] && r[0].v), fresh: num(r[0] && r[0].n) }) } return out }
// Сводка: общие данные для бота, сайта и выгрузки
async function statsBuild() {
    const now = Date.now(), d1 = now - 864e5, h12 = now - 12 * 3600e3;
    const ord = await q(`SELECT o.prod AS prod, o.st AS st, o.ts AS ts, r.st AS rst FROM orders AS o LEFT JOIN receipts AS r ON o.id = r.id;`);
    const paid = ord.filter(o => o.st === "succeeded"), sum = a => a.reduce((x, o) => x + Number((PRODUCTS[o.prod] || {}).price || 0), 0);
    const pd = paid.filter(o => num(o.ts) > d1), noRc = paid.filter(o => o.rst !== "ok").length;
    const msgs = await q(`DECLARE $t AS Uint64; SELECT room FROM msgs WHERE ts > $t;`, { $t: TypedValues.uint64(h12) });
    const inb = await q(`SELECT kind, st FROM inbox;`), nw = {}; inb.filter(x => x.st === "new").forEach(x => nw[x.kind] = (nw[x.kind] || 0) + 1);
    const sc = await q(`DECLARE $t AS Uint64; SELECT game FROM scores WHERE ts > $t;`, { $t: TypedValues.uint64(d1) });
    const bans = await q(`DECLARE $t AS Uint64; SELECT ip FROM bans WHERE until > $t;`, { $t: TypedValues.uint64(now) });
    const team = await q(`SELECT name FROM team;`);
    const h = new Date(now + 3 * 3600e3).getUTCHours(), hi = h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер";
    const P = {
      sales: "💰 Продажи за сутки: <b>" + pd.length + "</b> на " + sum(pd) + " ₽ · всего: " + paid.length + " на " + sum(paid) + " ₽",
      rc: "🧾 Чеки: " + (noRc ? "⚠️ не пробито " + noRc : "все пробиты ✅"),
      chat: "💬 Сообщений в чате и обсуждениях за 12 ч: " + msgs.length,
      scores: "🏆 Новых рекордов за сутки: " + sc.length,
      inbox: "📥 Новые заявки: " + (Object.keys(nw).length ? Object.entries(nw).filter(([k]) => k !== "resume").map(([k, n]) => KINDS[k].toLowerCase() + " — " + n).join(", ") || "нет" : "нет"),
      bans: "🚫 Активных банов: " + bans.length + " · 👥 в команде: " + team.length };
    const tr = await traffic(2), td = tr[1], yd = tr[0];
    const P2 = Object.assign({ visits: "👀 Посетители сегодня: <b>" + td.uniq + "</b> уникальных (новых " + td.fresh + ") · " + td.views + " просмотров · вчера: " + yd.uniq + " / " + yd.views }, P); Object.keys(P).forEach(k => delete P[k]); Object.assign(P, P2);
    const head = "<b>" + hi + "! Сводка «ИИгр онлайн»</b>\n\n", tail = "\n\nПодробности: dsaskarov.github.io/mod.html";
    const adminP = Object.assign({}, P, { inbox: "📥 Новые заявки: " + (Object.keys(nw).length ? Object.entries(nw).map(([k, n]) => KINDS[k].toLowerCase() + " — " + n).join(", ") : "нет") });
    return { P, adminP, head, tail };
}
async function exportCsv() {
  const tr = await traffic(31), rows = [["Дата", "Уникальные посетители", "Новые устройства", "Просмотры", "Продажи, шт", "Выручка, ₽", "Сообщения", "Рекорды", "Заявки"]];
  const ord = await q(`SELECT o.prod AS prod, o.st AS st, o.ts AS ts, r.st AS rst FROM orders AS o LEFT JOIN receipts AS r ON o.id = r.id;`);
  const msgs = await q(`DECLARE $t AS Uint64; SELECT ts FROM msgs WHERE ts > $t;`, { $t: TypedValues.uint64(Date.now() - 32 * 864e5) });
  const sc = await q(`SELECT ts FROM scores;`), inb = await q(`SELECT ts FROM inbox;`);
  const dayOf = t => new Date(num(t) + 3 * 3600e3).toISOString().slice(0, 10), cnt = (a, d) => a.filter(x => dayOf(x.ts) === d).length;
  for (const t of tr) { const pd = ord.filter(o => o.st === "succeeded" && dayOf(o.ts) === t.day);
    rows.push([t.day, t.uniq, t.fresh, t.views, pd.length, pd.reduce((x, o) => x + Number((PRODUCTS[o.prod] || {}).price || 0), 0), cnt(msgs, t.day), cnt(sc, t.day), cnt(inb, t.day)]) }
  rows.push([]); rows.push(["Продажи (все)", "Товар", "Сумма, ₽", "Статус", "Чек"]);
  ord.sort((a, b) => num(a.ts) - num(b.ts)).forEach(o => rows.push([new Date(num(o.ts) + 3 * 3600e3).toISOString().slice(0, 16).replace("T", " "), (PRODUCTS[o.prod] || {}).title || o.prod, (PRODUCTS[o.prod] || {}).price || "", o.st, o.rst === "ok" ? "пробит" : o.st === "succeeded" ? "нет" : ""]));
  return "\ufeff" + rows.map(r => r.map(c => { const v = String(c == null ? "" : c); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v }).join(";")).join("\r\n") }
// Ссылка на выгрузку для бота: подписанная, действует 15 минут
const expTok = exp => crypto.createHmac("sha256", salt).update("export|" + exp).digest("base64url").slice(0, 32);
// Временная функция по просьбе Дмитрия: короткое сообщение админу в бот о каждом заходе на сайт.
// Сама выключается 27.11.2026 (через месяц); раньше — командой /visits в боте.
const VISITS_UNTIL = Date.parse("2026-11-27T00:00:00+03:00");
const PAGES = { "/": "главная", "/index.html": "главная", "/kabinet.html": "кабинет", "/kak-opublikovat.html": "публикация проекта", "/otvet.html": "ответы на обращения", "/avtor.html": "профиль автора", "/mod.html": "модерация" };
async function visitPing(b, ua, isnew, views) { try { if (Date.now() > VISITS_UNTIL || (await cfgGet("visits_off")) === "1") return;
    const path = String(b.p || "/").slice(0, 80), gm = /^\/games\/([a-z0-9-]+)\.html$/.exec(path), page = gm ? "игра «" + gm[1] + "»" : PAGES[path] || path;
    let from = ""; try { const h = new URL(String(b.r || "")).hostname; if (h && !/dsaskarov\.github\.io$/.test(h)) from = " · откуда: " + h.replace(/^www\./, "") } catch (_) {}
    const dev = /iPhone|Android.+Mobile|Mobile/i.test(ua) ? "📱" : /iPad|Tablet|Android/i.test(ua) ? "📲" : "💻";
    const who = isnew ? "🆕 новый посетитель" : views > 1 ? "🔁 снова (" + views + "-й просмотр за день)" : "↩️ вернулся";
    const adm = await q(`SELECT chat, role FROM tg;`);
    await Promise.all(adm.filter(r => r.role === "admin").map(r => tgApi("sendMessage", { chat_id: r.chat, disable_notification: !isnew, text: "👀 " + dev + " " + page + " · " + who + from }))) } catch (e) { console.error("visit", e && e.message) } }
// --- Аккаунты ---
const u8 = v => TypedValues.utf8(String(v)), u64 = v => TypedValues.uint64(v);
const Hs = s => crypto.createHash("sha256").update(salt + "|acc|" + s).digest("hex");
const dayNow = (o = 0) => new Date(Date.now() + 3 * 3600e3 - o * 864e5).toISOString().slice(0, 10);

// Проверка ссылок на скачивание: VirusTotal (70+ антивирусов, нужен ключ) и база вредоносных ссылок URLhaus
const VT_ENV = env("VT_API_KEY");
async function vtKey() { if (VT_ENV) return VT_ENV; try { return smtpDec(await cfgGet("vt_enc")) } catch (_) { return "" } }
async function scanUrl(url) { const why = []; let bad = false, checked = 0, pending = false; const to = () => AbortSignal.timeout(6000);
  const k = await vtKey();
  if (k) try { const id = Buffer.from(url).toString("base64url"), r = await fetch("https://www.virustotal.com/api/v3/urls/" + id, { headers: { "x-apikey": k }, signal: to() });
    if (r.status === 404) { await fetch("https://www.virustotal.com/api/v3/urls", { method: "POST", headers: { "x-apikey": k, "Content-Type": "application/x-www-form-urlencoded" }, body: "url=" + encodeURIComponent(url), signal: to() }); pending = true }
    else if (r.ok) { const j = await r.json(), st = (j.data && j.data.attributes && j.data.attributes.last_analysis_stats) || {}, m = (st.malicious || 0) + (st.suspicious || 0); checked++;
      if (m > 0) { bad = true; why.push("VirusTotal: угрозу нашли " + m + " из " + (m + (st.harmless || 0) + (st.undetected || 0)) + " антивирусов") } } } catch (_) {}
  try { const r = await fetch("https://urlhaus-api.abuse.ch/v1/url/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "url=" + encodeURIComponent(url), signal: to() });
    if (r.ok) { const j = await r.json(); if (j.query_status === "ok") { bad = true; why.push("URLhaus: ссылка в базе вредоносных") } else if (j.query_status === "no_results") checked++ } } catch (_) {}
  return { st: bad ? "bad" : pending ? "pending" : checked ? "clean" : "unknown", why: why.join("; ") } }
async function adminChats() { return (await q(`SELECT chat, role FROM tg;`)).filter(r => r.role === "admin").map(r => r.chat) }
async function isBanned(uid) { return (await cfgGet("ban:" + uid)) === "1" }
async function userOf(tok) { tok = String(tok || ""); if (!/^[A-Za-z0-9_-]{43}$/.test(tok)) return null;
  const s = (await q(`DECLARE $h AS Utf8; SELECT uid, exp FROM usess WHERE h=$h;`, { $h: u8(Hs("s|" + tok)) }))[0]; if (!s || num(s.exp) < Date.now()) return null;
  if (await isBanned(s.uid)) return null;
  return (await q(`DECLARE $u AS Utf8; SELECT uid, chat, nick, ts FROM users WHERE uid=$u;`, { $u: u8(s.uid) }))[0] || null }
async function userByChat(chat) { return (await q(`DECLARE $c AS Utf8; SELECT uid, chat, nick, ts FROM users WHERE chat=$c;`, { $c: u8(chat) }))[0] || null }
async function pstat(pid, days) { const out = []; let u = 0, v = 0;
  const r = await q(`DECLARE $p AS Utf8; DECLARE $d AS Utf8; SELECT day, COUNT(*) AS u, SUM(v) AS v FROM pv WHERE pid=$p AND day >= $d GROUP BY day;`, { $p: u8(pid), $d: u8(dayNow(days - 1)) });
  const by = Object.fromEntries(r.map(x => [x.day, x])); for (let i = days - 1; i >= 0; i--) { const d = dayNow(i), x = by[d]; out.push({ day: d, u: num(x && x.u), v: num(x && x.v) }) }
  out.forEach(x => { u += x.u; v += x.v }); return { days: out, u, v } }
async function myProjects(uid, site) {
  const own = await q(`DECLARE $u AS Utf8; SELECT id, pid, title, ts FROM own WHERE uid=$u;`, { $u: u8(uid) }), res = [];
  for (const o of own.sort((a, b) => num(b.ts) - num(a.ts)).slice(0, 50)) {
    const i = (await q(`DECLARE $id AS Utf8; SELECT st FROM inbox WHERE id=$id;`, { $id: u8(o.id) }))[0], c = (await q(`DECLARE $id AS Utf8; SELECT verdict FROM checks WHERE id=$id;`, { $id: u8(o.id) }))[0];
    res.push({ id: o.id, title: String(o.title || "").replace(/^Новый проект: /, ""), pid: o.pid || "", st: i ? QST[i.st] || i.st : "", check: c ? c.verdict : "", ts: num(o.ts), stat: o.pid ? await pstat(o.pid, 14) : null }) }
  if (site) for (const g of ["lovi-bagi", "pochtalyon", "bystree", "kot-na-orbite", "ferma-slov", "origami", "menu"]) res.push({ id: "g:" + g, title: "Игра сайта: " + ({ "lovi-bagi": "Лови баги", pochtalyon: "Звёздный почтальон", bystree: "Быстрее нейросети", "kot-na-orbite": "Кот на орбите", "ferma-slov": "Ферма слов", origami: "Оригами", menu: "Меню" }[g] || g), pid: "g:" + g, st: "опубликовано", check: "ok", stat: await pstat("g:" + g, 14) });
  return res }
// Команда по аккаунту сайта: привязка кодом в панели модерации или автоматически — по Telegram, подключённому к боту команды
async function teamOfUser(u) { if (!u) return null;
  const t = (await q(`DECLARE $u AS Utf8; SELECT name, role FROM teamacc WHERE uid=$u;`, { $u: u8(u.uid) }))[0];
  const alive = async x => x && ROLES[x.role] && (x.role === "admin" || (await q(`DECLARE $n AS Utf8; SELECT role FROM team WHERE name=$n;`, { $n: u8(x.name) })).some(r => r.role === x.role));
  if (await alive(t)) return { name: t.name, role: t.role, acc: u.uid };
  if (u.chat) { const g = (await q(`DECLARE $c AS Utf8; SELECT name, role FROM tg WHERE chat=$c;`, { $c: u8(u.chat) }))[0]; if (await alive(g)) { if (!t) await q(`DECLARE $u AS Utf8; DECLARE $n AS Utf8; DECLARE $r AS Utf8; DECLARE $t AS Uint64; UPSERT INTO teamacc (uid,name,role,ts) VALUES ($u,$n,$r,$t);`, { $u: u8(u.uid), $n: u8(g.name), $r: u8(g.role), $t: TypedValues.uint64(Date.now()) }).catch(() => {}); return { name: g.name, role: g.role, acc: u.uid } } }
  return null }
async function isAdminChat(chat) { const r = (await q(`DECLARE $c AS Utf8; SELECT role FROM tg WHERE chat=$c;`, { $c: u8(chat) }))[0]; return !!(r && r.role === "admin") }
async function tellAuthor(id, text) { try { const o = (await q(`DECLARE $id AS Utf8; SELECT uid, title FROM own WHERE id=$id;`, { $id: u8(id) }))[0]; if (!o) return;
  const u = (await q(`DECLARE $u AS Utf8; SELECT chat FROM users WHERE uid=$u;`, { $u: u8(o.uid) }))[0]; if (!u) return;
  if (!u.chat) { const em = (await authsOf(o.uid)).find(k => k.startsWith("e:")); if (em) await sendMail(em.slice(2), "«ИИгры онлайн»: новости по проекту", "Проект «" + String(o.title || "").replace(/^Новый проект: /, "") + "»\n" + text.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") + "\n\nКабинет: https://dsaskarov.github.io/kabinet.html"); return }
  await tgApi("sendMessage", { chat_id: u.chat, parse_mode: "HTML", disable_web_page_preview: true, text: "🎮 <b>" + esc(String(o.title || "").replace(/^Новый проект: /, "")) + "</b>\n" + text,
    reply_markup: { inline_keyboard: [[{ text: "Мой кабинет →", url: "https://dsaskarov.github.io/kabinet.html" }]] } }) } catch (e) { console.error("author", e && e.message) } }
async function countPv(dev, pid) { const day = dayNow();
  const cur = (await q(`DECLARE $p AS Utf8; DECLARE $d AS Utf8; DECLARE $v AS Utf8; SELECT v FROM pv WHERE pid=$p AND day=$d AND dev=$v;`, { $p: u8(pid), $d: u8(day), $v: u8(dev) }))[0];
  if (cur && num(cur.v) >= 50) return;
  await q(`DECLARE $p AS Utf8; DECLARE $d AS Utf8; DECLARE $v AS Utf8; DECLARE $n AS Uint64; UPSERT INTO pv (pid, day, dev, v) VALUES ($p, $d, $v, $n);`, { $p: u8(pid), $d: u8(day), $v: u8(dev), $n: u64(cur ? num(cur.v) + 1 : 1) }) }
async function nickFree(nick, uid) { const l = nick.toLowerCase(); return !(await q(`SELECT uid, nick FROM users;`)).some(x => x.uid !== uid && String(x.nick || "").toLowerCase() === l) }
const nickBad = n => n.length < 2 || n.length > 30 || RESV.test(n) || BAD.test(n) || LINK.test(n) || /^Автор-/i.test(n);
// --- Вход по почте и телефону, привязка способов входа, профиль ---
const SMTP_PASS = env("SMTP_PASS"), SMTP_USER = env("SMTP_USER") || "askarov.dmitry@yandex.ru";
const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-zа-я]{2,24}$/i;
const normEmail = e => clean(e, 254).toLowerCase(), normPhone = p => { let d = String(p || "").replace(/\D/g, ""); if (d.length === 11 && d[0] === "8") d = "7" + d.slice(1); if (d.length === 10 && d[0] === "9") d = "7" + d; return /^\d{10,15}$/.test(d) ? "+" + d : "" };
const mask = k => k.startsWith("g:") ? "Google" : k.startsWith("e:") ? k.slice(2).replace(/^(.{2}).*(@.*)$/, "$1…$2") : k.startsWith("p:") ? k.slice(2).replace(/^(\+\d{2}).*(\d{2})$/, "$1 … $2") : "Telegram";
let mailer = null, gstatCache = null;
// Пароль почты: из секрета GitHub или (если его нет) из админ-кабинета — хранится в базе зашифрованным AES-256-GCM
const smtpKey = () => crypto.createHash("sha256").update((env("TG_BOT_TOKEN") || env("YK_SECRET")) + "|" + salt + "|smtp-key").digest();
// Проверка OIDC-токена GitHub Actions (подпись RS256 по ключам GitHub, репозиторий, ветка и workflow)
let ghJwks = null;
async function ghOidc(jwt) { try { const [h, p, sg] = jwt.split("."); if (!sg) return null;
  const hd = JSON.parse(Buffer.from(h, "base64url")), c = JSON.parse(Buffer.from(p, "base64url")), now = Date.now() / 1000;
  if (hd.alg !== "RS256" || c.iss !== "https://token.actions.githubusercontent.com" || c.aud !== "iigry-sign" || c.exp < now || c.nbf > now + 60) return null;
  if (c.repository !== "DSAskarov/DSAskarov.github.io" || c.ref !== "refs/heads/main" || !String(c.job_workflow_ref || c.workflow_ref || "").startsWith("DSAskarov/DSAskarov.github.io/.github/workflows/apps.yml@")) return null;
  if (!ghJwks || ghJwks.t < Date.now()) { const r = await fetch("https://token.actions.githubusercontent.com/.well-known/jwks", { signal: AbortSignal.timeout(8000) }); ghJwks = { v: (await r.json()).keys || [], t: Date.now() + 3600e3 } }
  const jwk = ghJwks.v.find(k => k.kid === hd.kid); if (!jwk) return null;
  const ok = crypto.verify("RSA-SHA256", Buffer.from(h + "." + p), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sg, "base64url"));
  return ok ? c : null } catch (_) { return null } }
const smtpEnc = v => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", smtpKey(), iv), d = Buffer.concat([c.update(v, "utf8"), c.final()]); return [iv, c.getAuthTag(), d].map(x => x.toString("base64")).join(".") };
const smtpDec = s => { try { const [iv, tag, d] = String(s).split(".").map(x => Buffer.from(x, "base64")); const c = crypto.createDecipheriv("aes-256-gcm", smtpKey(), iv); c.setAuthTag(tag); return Buffer.concat([c.update(d), c.final()]).toString("utf8") } catch (_) { return "" } };
let smtpCache = null;
async function smtpPass() { if (SMTP_PASS) return SMTP_PASS; if (smtpCache && smtpCache.t > Date.now()) return smtpCache.v;
  let v = ""; try { v = smtpDec(await cfgGet("smtp_enc")) } catch (_) {} smtpCache = { v, t: Date.now() + 60e3 }; return v }
const mkMailer = pass => require("nodemailer").createTransport({ host: "smtp.yandex.ru", port: 465, secure: true, auth: { user: SMTP_USER, pass } });
let mailerPass = "";
async function sendMail(to, subj, text) { const pass = await smtpPass(); if (!pass) return false;
  try { if (!mailer || mailerPass !== pass) { mailer = mkMailer(pass); mailerPass = pass }
    await mailer.sendMail({ from: "«ИИгры онлайн» <" + SMTP_USER + ">", to, subject: subj, text: text + "\n\n— «ИИгры онлайн», https://dsaskarov.github.io\nЕсли вы ничего не запрашивали, просто удалите это письмо." }); return true } catch (e) { console.error("mail", e && e.message); return false } }
// Google Identity Services. Only the issuer's stable subject identifies a Google account.
const GOOGLE_WEB_ID = /^[0-9]{4,32}-[a-zA-Z0-9_-]{10,160}\.apps\.googleusercontent\.com$/;
let googleVerifier;
function googleNonce(clientId, origin, mode, token, challenge) {
  return crypto.createHmac("sha256", salt).update(JSON.stringify(["gis1",clientId,origin,mode,token,challenge])).digest("base64url");
}
async function googleAccount(b, origin, ip) {
  const err = (code,error) => reply(code,{error},origin);
  const clientId = await cfgGet("google_client_id");
  if (b.step === "config") return reply(200,{enabled:GOOGLE_WEB_ID.test(clientId)},origin);
  if (!GOOGLE_WEB_ID.test(clientId)) return err(503,"Вход через Google пока недоступен.");
  if (!["login","link"].includes(b.mode)) return err(400,"Выберите способ входа.");
  const linking = b.mode === "link", token = linking ? String(b.token || "") : "";
  const current = linking ? await userOf(token) : null;
  if (linking && !current) return err(401,"Войдите в профиль заново.");
  const now=Date.now();
  if (b.step === "start") {
    const challenge = now + "." + crypto.randomBytes(24).toString("base64url");
    return reply(200,{clientId,challenge,nonce:googleNonce(clientId,origin,b.mode,token,challenge)},origin);
  }
  const ch=String(b.challenge||""), since=Number(ch.split(".")[0]);
  if (b.step !== "finish" || !/^\d{13}\.[\w-]{32}$/.test(ch) || since>now || now-since>300000 ||
      typeof b.credential!=="string" || !b.credential || b.credential.length>10000)
    return err(400,"Запрос устарел. Повторите вход.");
  const key="G:"+ip, lim=await limit(key,now,1000,60);
  if(lim.err)return err(429,lim.err);
  await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip,ts,cnt) VALUES ($ip,$ts,$c);`,
    {$ip:u8(key),$ts:u64(now),$c:u64(lim.cnt+1)});
  let payload;
  try {
    googleVerifier ||= new (require("google-auth-library").OAuth2Client)();
    const ticket=await googleVerifier.verifyIdToken({idToken:b.credential,audience:clientId});
    payload=ticket.getPayload();
    if (!payload || payload.aud!==clientId || !["accounts.google.com","https://accounts.google.com"].includes(payload.iss)
       || !Number.isSafeInteger(payload.exp) || payload.exp*1000<=Date.now()
       || typeof payload.sub!=="string" || !/^[a-zA-Z0-9._-]{1,255}$/.test(payload.sub)
       || payload.nonce!==googleNonce(clientId,origin,b.mode,token,ch)) throw Error();
  } catch (_) { return err(401,"Google не подтвердил вход. Повторите попытку."); }
  // Unique insert consumes each challenge once, including under concurrent submissions.
  try {
    await q(`DECLARE $c AS Utf8; DECLARE $e AS Uint64;
      INSERT INTO ulogin (code,ph,st,uid,exp) VALUES ($c,""u,"google-used"u,""u,$e);`,
      {$c:u8("gis:"+payload.nonce),$e:u64(since+300000)});
  } catch (_) {return err(409,"Запрос уже обработан или недоступен. Повторите вход.");}
  const k="g:"+payload.sub, known=await authOf(k);
  if (known && linking && known.uid!==current.uid) return err(409,"Этот аккаунт Google уже привязан к другому профилю.");
  let uid=known?.uid || current?.uid;
  if (!known) {
    if (linking && (await authsOf(uid)).some(v=>v.startsWith("g:"))) return err(409,"В профиле уже есть Google.");
    if (!linking && payload.email_verified===true && payload.email && await authOf("e:"+normEmail(payload.email)))
      return err(409,"Сначала войдите привычным способом и привяжите Google в разделе «Вход».");
    // Atomic inserts, never replace an existing binding, never store the email, token or avatar.
    const add=!linking;
    if(add) uid=crypto.randomBytes(8).toString("hex");
    const params={$k:u8(k),$u:u8(uid),$ts:u64(now)};
    if(add)params.$n=u8("Автор-"+crypto.randomBytes(2).toString("hex").toUpperCase());
    try {
      await q(`DECLARE $k AS Utf8; DECLARE $u AS Utf8; DECLARE $ts AS Uint64;
        ${add ? 'DECLARE $n AS Utf8; INSERT INTO users (uid,chat,nick,ts) VALUES ($u,""u,$n,$ts);' : ''}
        INSERT INTO uauth (k,uid,ts) VALUES ($k,$u,$ts);`, params);
    } catch (_) {return err(409,"Не удалось сохранить привязку. Повторите вход.");}
  }
  if(linking)return reply(200,{ok:true},origin);
  if(await isBanned(uid))return err(403,"Вход ограничен.");
  return reply(200,{st:"ok",token:await newSession(uid)},origin);
}
// Локальный адаптер для двух запросов сервиса «Горизонт». Использует существующее
// подтверждение у бота. Код для «Горизонта» нельзя обменять на полную сессию ИИгр.
async function horizonAccount(a, event, hd, origin) {
  const send = (status, data) => reply(status, data, origin);
  const now = Date.now();
  if (a === "hzlogin") {
    const key = "hz:" + ipOf(event, hd);
    const lim = await limit(key, now, 1000, 120);
    if (lim.err) return send(429, { error: lim.err });
    await q("DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);",
      { $ip: u8(key), $ts: u64(now), $c: u64(lim.cnt + 1) });
    const code = crypto.randomBytes(12).toString("hex");
    const poll = crypto.randomBytes(24).toString("base64url");
    await q("DECLARE $c AS Utf8; DECLARE $p AS Utf8; DECLARE $s AS Utf8; DECLARE $u AS Utf8; DECLARE $e AS Uint64; INSERT INTO ulogin (code, ph, st, uid, exp) VALUES ($c, $p, $s, $u, $e);",
      { $c: u8(code), $p: u8("hz1:" + Hs("hz:poll:" + poll)), $s: u8("wait"), $u: u8(""), $e: u64(now + 600000) });
    return send(200, { code, poll, link: "https://t.me/iigry_bot?start=in_" + code });
  }
  const { code, poll } = parse(event) || {};
  if (typeof code !== "string" || typeof poll !== "string" ||
      !/^[0-9a-f]{24}$/.test(code) || !/^[A-Za-z0-9_-]{32}$/.test(poll)) {
    return send(400, { error: "Неверный формат подтверждения" });
  }
  const params = { $c: u8(code), $p: u8("hz1:" + Hs("hz:poll:" + poll)) };
  const filter = "DECLARE $c AS Utf8; DECLARE $p AS Utf8; ";
  const [entry] = await q(filter + "SELECT st, exp FROM ulogin WHERE code=$c AND ph=$p;", params);
  if (!entry || num(entry.exp) <= now) return send(200, { st: "gone" });
  if (entry.st === "wait") return send(200, { st: "wait" });
  // Одна транзакция чтения и удаления. При конкурирующих запросах только
  // один получит строку с подтверждённым входом.
  const [login] = await q(filter + "SELECT st, uid, exp FROM ulogin WHERE code=$c AND ph=$p; DELETE FROM ulogin WHERE code=$c AND ph=$p;", params);
  if (!login || num(login.exp) <= Date.now()) return send(200, { st: "gone" });
  if (login.st !== "ok" || !login.uid || await isBanned(login.uid)) return send(200, { st: "no" });
  const [u] = await q("DECLARE $u AS Utf8; SELECT uid, chat, nick FROM users WHERE uid=$u;", { $u: u8(login.uid) });
  if (!u || !u.chat || !u.nick) return send(200, { st: "no" });
  const tm = await teamOfUser(u);
  const owner = !!(tm && tm.role === "admin" && /^DSAskarov$/i.test(u.nick));
  return send(200, { st: "ok", user: { horizonId: Hs("hz:user:v1:" + u.uid), nick: u.nick, named: !/^Автор-/.test(u.nick) }, owner });
}

async function authOf(k) { return (await q(`DECLARE $k AS Utf8; SELECT uid FROM uauth WHERE k=$k;`, { $k: u8(k) }))[0] || null }
async function authsOf(uid) { const r = await q(`SELECT k, uid FROM uauth;`); return r.filter(x => x.uid === uid).map(x => x.k) }
async function newUser(chat) { const u = { uid: crypto.randomBytes(8).toString("hex"), chat: chat || "", nick: "Автор-" + crypto.randomBytes(2).toString("hex").toUpperCase(), ts: Date.now() };
  await q(`DECLARE $u AS Utf8; DECLARE $c AS Utf8; DECLARE $n AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO users (uid, chat, nick, ts) VALUES ($u, $c, $n, $ts);`, { $u: u8(u.uid), $c: u8(u.chat), $n: u8(u.nick), $ts: u64(u.ts) }); return u }
async function newSession(uid) { const tok = crypto.randomBytes(32).toString("base64url");
  await q(`DECLARE $h AS Utf8; DECLARE $u AS Utf8; DECLARE $e AS Uint64; UPSERT INTO usess (h, uid, exp) VALUES ($h, $u, $e);`, { $h: u8(Hs("s|" + tok)), $u: u8(uid), $e: u64(Date.now() + 30 * 864e5) }); return tok }
// Одноразовый код: 6 цифр, 10 минут, не больше 5 попыток; храним только отпечаток
async function codeMake(k, uid) { const old = (await q(`DECLARE $k AS Utf8; SELECT exp FROM ucode WHERE k=$k;`, { $k: u8(k) }))[0];
  if (old && num(old.exp) - 9 * 60e3 > Date.now()) return { err: "Код уже отправлен — новый можно запросить через минуту." };
  const c = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await q(`DECLARE $k AS Utf8; DECLARE $h AS Utf8; DECLARE $e AS Uint64; DECLARE $u AS Utf8; UPSERT INTO ucode (k, h, exp, n, uid) VALUES ($k, $h, $e, 0u, $u);`, { $k: u8(k), $h: u8(Hs("c|" + k + "|" + c)), $e: u64(Date.now() + 10 * 60e3), $u: u8(uid || "") }); return { code: c } }
async function codeCheck(k, c) { const r = (await q(`DECLARE $k AS Utf8; SELECT h, exp, n, uid FROM ucode WHERE k=$k;`, { $k: u8(k) }))[0];
  if (!r || num(r.exp) < Date.now()) return { err: "Код устарел — запросите новый." };
  if (num(r.n) >= 5) return { err: "Слишком много попыток — запросите новый код." };
  if (!/^\d{6}$/.test(String(c || "")) || !same(r.h, Hs("c|" + k + "|" + c))) { await q(`DECLARE $k AS Utf8; UPDATE ucode SET n = n + 1u WHERE k=$k;`, { $k: u8(k) }); return { err: "Неверный код." } }
  await q(`DECLARE $k AS Utf8; DELETE FROM ucode WHERE k=$k;`, { $k: u8(k) }); return { ok: true, uid: r.uid } }
const AV = ["🎮", "🦊", "🐱", "🐼", "🦉", "🐉", "👾", "🤖", "🚀", "🌟", "🎧", "🧩"];
const ROLE = { player: "Игрок", author: "Автор", both: "Игрок и автор" };
// Only accept the bounded baseline JPEG produced by the profile cropper.
// Check dimensions, segments and end marker without native image dependencies.
function validAvatarJPEG(src) {
  const prefix = "data:image/jpeg;base64,";
  if (typeof src !== "string" || !src.startsWith(prefix) || src.length > prefix.length + 65536) return false;
  const data = src.slice(prefix.length), bytes = Buffer.from(data, "base64");
  if (bytes.length < 128 || bytes.toString("base64") !== data || bytes.readUInt16BE(0) !== 0xffd8) return false;
  let frame = false, qtable = false, huffman = false;
  for (let pos = 2; pos + 4 <= bytes.length;) {
    if (bytes[pos++] !== 0xff) return false;
    const tag = bytes[pos++], len = bytes.readUInt16BE(pos);
    if (len < 2 || pos + len > bytes.length) return false;
    if (tag === 0xe0) {
      if (len !== 16 || bytes.toString("latin1", pos + 2, pos + 7) !== "JFIF\0") return false;
    } else if (tag === 0xdb) qtable = true;
    else if (tag === 0xc4) huffman = true;
    else if (tag === 0xc0) {
      if (frame || len !== 17 || bytes[pos + 2] !== 8 || bytes[pos + 7] !== 3 ||
          bytes.readUInt16BE(pos + 3) !== 192 || bytes.readUInt16BE(pos + 5) !== 192) return false;
      frame = true;
    } else if (tag === 0xda) {
      if (!frame || !qtable || !huffman || len !== 12 || bytes[pos + 2] !== 3) return false;
      const start = pos + len;
      for (let i = start; i < bytes.length - 1; i++) {
        if (bytes[i] !== 0xff) continue;
        const next = bytes[++i];
        if (next === 0x00) continue;
        return next === 0xd9 && i === bytes.length - 1 && i > start + 1;
      }
      return false;
    } else return false;
    pos += len;
  }
  return false;
}
function profClean(b) { const o = {}, c = b.c || {}, sh = b.show || {}, t = (v, n) => { const x = clean(v, n); return BAD.test(x) ? "" : x };
  if (validAvatarJPEG(b.avatar)) o.avatar = b.avatar;
  o.av = AV.includes(b.av) ? b.av : AV[0]; o.bg = Math.min(5, Math.max(0, Math.round(Number(b.bg)) || 0));
  o.about = t(b.about, 500); o.city = t(b.city, 60); o.hob = t(b.hob, 200); o.genres = t(b.genres, 200); o.role = ROLE[b.role] ? b.role : "";
  const age = Math.round(Number(b.age)); o.age = age >= 6 && age <= 120 ? age : "";
  const link = clean(b.link, 200); o.link = /^https:\/\/[^\s<>"']+$/i.test(link) ? link : "";
  o.c = { phone: /^\+?[\d\s()-]{7,20}$/.test(clean(c.phone, 20)) ? clean(c.phone, 20) : "", email: EMAIL_RE.test(clean(c.email, 254)) ? clean(c.email, 254) : "",
    tg: /^@?\w{4,32}$/.test(clean(c.tg, 33)) ? "@" + clean(c.tg, 33).replace(/^@/, "") : "", vk: /^(https:\/\/vk\.com\/)?[\w.]{2,50}$/.test(clean(c.vk, 70)) ? clean(c.vk, 70).replace(/^https:\/\/vk\.com\//, "") : "",
    other: /^https:\/\/[^\s<>"']+$/i.test(clean(c.other, 200)) ? clean(c.other, 200) : "" };
  o.show = {}; ["age", "city", "phone", "email", "tg", "vk", "other"].forEach(k => o.show[k] = !!sh[k]); return o }
async function profOf(uid) { const r = (await q(`DECLARE $u AS Utf8; SELECT j FROM uprof WHERE uid=$u;`, { $u: u8(uid) }))[0]; try { return r ? JSON.parse(r.j) : null } catch (_) { return null } }
const NEED = { error: "Подтвердите, что вы не робот.", need: "captcha" };
const parse = event => { try { return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString() : event.body || "{}") || {} } catch (_) { return null } };

// Author pilot. All decisions use account IDs. Only the server can assign badges.
const studioKey="dsa:creators:1";
function authorCheck(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{authorStatus:status})}
const isPid=v=>typeof v==="string"&&/^[a-zA-Z0-9:_-]{1,40}$/.test(v);
function studioMonths(t,n){
 const d=new Date(t+10800000),day=d.getUTCDate();
 d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+n);
 d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));
 return d.getTime()-10800000;
}
async function studioRead(){
 const raw=await cfgGet(studioKey);
 return {raw,s:raw?JSON.parse(raw):{version:0,founders:[],reserved:[],grants:[],claims:[],teams:[],contracts:[],history:[]}}
}
async function studioCommit(raw,s){
 s.version++;s.revision=crypto.randomBytes(12).toString("hex");
 const data=JSON.stringify(s);
 authorCheck(Buffer.byteLength(data)<750000,"Лимит пилота. Обратитесь к администратору.",503);
 const p={$k:u8(studioKey),$v:u8(data)};
 try{
  if(raw)await q("DECLARE $k AS Utf8; DECLARE $v AS Utf8; DECLARE $old AS Utf8; UPDATE cfg SET v=$v WHERE k=$k AND v=$old;",{...p,$old:u8(raw)});
  else await q("DECLARE $k AS Utf8; DECLARE $v AS Utf8; INSERT INTO cfg (k,v) VALUES ($k,$v);",p)
 }catch(e){if(await cfgGet(studioKey)===raw)throw e}
 authorCheck(await cfgGet(studioKey)===data,"Данные обновились. Обновите список перед продолжением.",409)
}
function studioURL(kind,value){
 if(kind==="work"){
  const link=typeof value==="string"?value.trim():"";let release;
  try{release=new URL(link)}catch(_){}
  authorCheck(link.length<=350&&/^https:\/\//i.test(link)&&release&&release.protocol==="https:"&&release.hostname&&!release.username&&!release.password,
   "Укажите публичную HTTPS-ссылку на релиз без логина и пароля.");
  return release.href
 }
 const v=clean(value,350);let url;
 try{url=new URL(v)}catch(_){}
 authorCheck(url&&url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&url.pathname!=="/","Нужна публичная HTTPS-ссылка без параметров и паролей.");
 const host=url.hostname.replace(/^www\./,"");
 if(kind==="channel")authorCheck(["t.me","youtube.com","vk.com","vk.ru","rutube.ru","github.com"].includes(host),"Укажите канал Telegram, VK, YouTube, Rutube или профиль GitHub.");
 if(kind==="support")authorCheck(["boosty.to","ko-fi.com"].includes(host)&&/^\/[\w.-]+\/?$/.test(url.pathname),"Укажите публичный профиль Boosty или Ko-fi.");
 url.hostname=host;return url.href.replace(/\/$/,"")
}
function studioModel(s,users,now){
 const byId=new Map(users.map(x=>[x.uid,x.nick])),nick=id=>byId.get(id)||"Удалённый аккаунт";
 function find(n){
  const found=users.filter(x=>String(x.nick||"").toLowerCase()===clean(n,30).replace(/^@/,"").toLowerCase()&&!/^Автор-/i.test(x.nick));
  authorCheck(found.length===1,"Проверьте ник участника. Нужен активный профиль с постоянным ником.");return found[0].uid
 }
 const founder=id=>s.founders.find(x=>x.uid===id);
 const works=id=>s.claims.filter(c=>c.kind==="work"&&c.uid===id&&verified(c));
 const verified=c=>c.status==="verified"&&byId.has(c.uid)&&(!c.expires||c.expires>now);
 const active=id=>Math.max(founder(id)?.until||0,s.grants.find(g=>g.uid===id)?.until||0);
 const primary=c=>c.kind==="work"&&(c.role==="Автор"||c.role==="Доработка");
 // Only a moderator can establish an edge. Pin the actual proof, not a mutable nickname.
 // Walking an edge fails closed when the owner, the proof or the review changes.
 function lineage(pid,child=""){
  const chain=[],seen=new Set(child?[child]:[]);
  let expected=null;
  while(isPid(pid)&&!seen.has(pid)){
   seen.add(pid);
   const claims=s.claims.filter(c=>c.kind==="work"&&c.pid===pid);
   if(claims.some(c=>c.status==="disputed"))return null;
   const authors=claims.filter(c=>primary(c)&&verified(c));
   if(authors.length!==1)return null;
   const author=authors[0];
   if(expected&&expected!==author.id)return null;
   chain.push(author);
   if(author.role==="Автор")return chain;
   if(!author.parentProof)return null;
   expected=author.parentProof;pid=author.parent
  }
  return null
 }
 const projectBlocked=pid=>!lineage(pid);
 const roles=(id,pid)=>works(id).filter(c=>c.pid===pid);
 function enroll(id,manual=false){
  if(founder(id))return;
  const slot=s.reserved.includes(id);
  if(!slot&&s.founders.length+s.reserved.length>=10){authorCheck(!manual,"Все десять мест уже распределены.");return}
  if(works(id).length){
   s.reserved=s.reserved.filter(x=>x!==id);s.founders.push({uid:id,number:s.founders.length+1,until:studioMonths(now,6)})
  }else if(manual&&!slot)s.reserved.push(id)
 }
 function summary(id,pid){
  const linked=s.claims.filter(c=>c.uid===id&&verified(c)), projects=works(id);
  const channel=linked.find(c=>c.kind==="channel"),support=linked.find(c=>c.kind==="support");
  const blocked=pid?!projects.some(c=>c.pid===pid)||projectBlocked(pid):!projects.some(p=>!projectBlocked(p.pid));
  return {nick:nick(id),number:founder(id)?.number,until:active(id),channel:channel?.url,fee:active(id)>now?0:1,
   support:!blocked&&projects.length&&active(id)>now?support?.url:undefined,blocked,teams:s.teams.filter(t=>t.members.includes(id)).map(t=>({name:t.name,members:t.members.filter(i=>byId.has(i)).map(nick)})),
   projects:projects.map(c=>({pid:c.pid,role:c.role,parent:c.parent||undefined,blocked:projectBlocked(c.pid)}))}
 }
 function audit(action,id){s.history.push({action,id,ts:now});s.history=s.history.slice(-100)}
 // Combine repeated contributors by account, including a creator who revises their own work.
 function validDeal(d){
  const chain=lineage(d.pid);
  if(!chain||chain[0].uid!==d.owner||chain.length!==d.chain?.length||chain.some((c,i)=>d.chain[i]!==c.id))return false;
  const versions=new Set(chain.map(c=>c.pid));
  return d.parts.every(p=>versions.has(p.pid)&&s.claims.some(c=>c.kind==="work"&&c.id===p.proof&&verified(c)&&c.uid===p.uid&&c.pid===p.pid))
 }
 const terms=d=>({id:d.id,pid:d.pid,net:d.net,total:d.total,platform:d.platform,creator:nick(d.owner),status:!validDeal(d)?"blocked":d.status,parts:d.parts.map(p=>({nick:nick(p.uid),pid:p.pid,amount:p.amount,percent:p.percent,agreed:d.yes.includes(p.uid)}))});
 function read(id,admin){
  if(admin)return {version:s.version,founders:s.founders.map(f=>({nick:nick(f.uid),number:f.number,until:f.until})),reserved:s.reserved.map(nick),
   claims:s.claims.map(({uid,...c})=>({...c,nick:nick(uid)})),grants:s.grants.map(g=>({nick:nick(g.uid),until:g.until}))};
  const info=summary(id);
  for(const proj of info.projects){
   if(proj.role!=="Доработка"||proj.blocked)continue;
   const chain=lineage(proj.pid),root=chain.at(-1),seen=new Set([id]),others=[];
   for(const c of chain.slice(1).reverse()){
    if(seen.has(c.uid))continue;
    seen.add(c.uid);others.push(c)
   }
   const count=others.filter(c=>c!==root).length;
   proj.suggestions=others.map((c,i)=>({nick:nick(c.uid),pid:c.pid,
     percent:c===root?10:Math.max(1,Math.floor(10/count)+Number(i-Number(root.uid!==id)<10%count))}))
  }
  return {version:s.version,...info,reserved:s.reserved.includes(id),
   claims:s.claims.filter(c=>c.uid===id).map(({uid,...c})=>c),
   studios:s.teams.filter(t=>t.members.includes(id)||t.invites.includes(id)).map(t=>({id:t.id,name:t.name,owner:t.owner===id,invited:t.invites.includes(id),members:t.members.map(nick),waiting:t.owner===id?t.invites.map(nick):[]})),
   deals:s.contracts.filter(d=>d.parts.some(p=>p.uid===id)).map(d=>({...terms(d),voted:d.yes.includes(id)}))}
 }
 function act(b,id,admin){
  const action=b.action,uid=()=>crypto.randomBytes(10).toString("hex");
  authorCheck(b.version===s.version,"Список изменился. Обновите данные.",409);
  if(admin){
   if(action==="review"){
    const c=s.claims.find(x=>x.id===b.id);authorCheck(c&&byId.has(c.uid),"Заявка не найдена.");
    authorCheck(["verified","disputed","rejected"].includes(b.status),"Неизвестный статус.");
    if(b.status==="verified"){
     authorCheck(!c.expires||c.expires>now,"Срок кода истёк. Нужна новая заявка.");
     if(c.kind!=="work")authorCheck(!s.claims.some(x=>x.uid!==c.uid&&x.kind===c.kind&&x.url.toLowerCase()===c.url.toLowerCase()&&verified(x)),"Эта ссылка уже закреплена за другим профилем.");
     else {
      authorCheck(!s.claims.some(x=>x!==c&&x.kind==="work"&&x.pid===c.pid&&x.status==="disputed"),"Сначала разрешите спор по проекту.");
      if(primary(c)){
       authorCheck(!s.claims.some(x=>x!==c&&primary(x)&&x.pid===c.pid&&verified(x)),"У проекта уже есть основной автор. Проверьте роль участника.");
       if(c.role==="Доработка"){
        const ancestors=lineage(c.parent,c.pid);
        authorCheck(ancestors,"Нужна подтверждённая основа без споров или циклов. Проверьте предыдущие версии.");
        c.parentProof=ancestors[0].id
       }
      }
     }
     c.expires=c.kind==="work"?0:now+90*86400000
    }
    c.status=b.status;c.reason=clean(b.reason,240);c.updated=now;
    if(c.kind==="work"&&c.status==="verified")enroll(c.uid);
    audit(action+":"+c.status,c.id);return
   }
   const target=find(b.nick);
   if(action==="unreserve"){s.reserved=s.reserved.filter(x=>x!==target);audit(action,target);return}
   authorCheck(action==="benefit"&&Number.isInteger(b.months)&&b.months>=0&&b.months<=36,"Длительность от 0 до 36 месяцев.");
   if(b.founder===true)enroll(target,true);
   s.grants=s.grants.filter(g=>g.uid!==target);if(b.months)s.grants.push({uid:target,until:studioMonths(now,b.months)});
   audit(action+":"+b.months,target);return
  }
  authorCheck(id&&byId.has(id)&&!/^Автор-/.test(nick(id)),"Выберите постоянный ник в профиле.");
  if(action==="claim"){
   const kind=b.kind,work=kind==="work";authorCheck(["work","channel","support"].includes(kind),"Тип проверки не выбран.");
   const url=studioURL(kind,b.url),pid=work?b.pid:"",role=work?b.role:"",note=clean(b.note,400);
   authorCheck(!work||(isPid(pid)&&["Автор","Доработка","Соавтор","Перевод","Графика","Звук"].includes(role)&&note.length>=8),"Укажите ID работы, роль и основание прав.");
   const parent=role==="Доработка"?b.parent:"";
   if(role==="Доработка"){
    authorCheck(isPid(parent)&&parent!==pid,"Укажите ID предыдущей версии, отличный от ID доработки.");
    // Parent releases may still be under review. Approval always requires a complete lineage.
    const known=lineage(parent);
    authorCheck(!known||!known.some(c=>c.pid===pid),"Версия не может быть основана на собственной доработке.")
   }
   const old=s.claims.find(c=>c.uid===id&&c.kind===kind&&c.pid===pid);
   authorCheck(!old||old.status!=="disputed","Сначала решите спор с модератором.");
   authorCheck(!old||!work||old.status!=="verified","Изменение подтверждённой роли возможно через модератора.");
   authorCheck(old||s.claims.filter(c=>c.uid===id).length<35,"Лимит заявок на аккаунт.");
   if(old)s.claims=s.claims.filter(c=>c!==old);
   s.claims.push({id:uid(),kind,url,pid,role,parent,note,uid:id,status:"pending",updated:now,code:work?"":"DSA-"+crypto.randomBytes(7).toString("hex"),expires:work?0:now+7*86400000});return
  }
  if(action==="remove"){
   const c=s.claims.find(c=>c.uid===id&&c.id===b.id);
   authorCheck(c&&c.status!=="disputed"&&(c.kind!=="work"||c.status!=="verified"),"Обратитесь к модератору.");
   s.claims=s.claims.filter(x=>x!==c);return
  }
  if(action==="create"){
   const name=clean(b.name,48);authorCheck(name.length>=2&&!BAD.test(name)&&!RESV.test(name)&&!LINK.test(name),"Укажите подходящее название студии.");
   authorCheck(!s.teams.some(t=>t.owner===id||t.name.toLowerCase()===name.toLowerCase()),"Вы уже создали студию или это имя занято.");
   s.teams.push({name,id:uid(),owner:id,members:[id],invites:[]});return
  }
  if(["invite","join","decline","leave","kick","disband"].includes(action)){
   const t=s.teams.find(x=>x.id===b.id);authorCheck(t,"Студия не найдена.");
   if(action==="join"||action==="decline"){
    authorCheck(t.invites.includes(id),"Приглашение недействительно.");
    t.invites=t.invites.filter(x=>x!==id);if(action==="join")t.members.push(id);return
   }
   if(action==="leave"){authorCheck(t.owner!==id&&t.members.includes(id),"Только для участника.");t.members=t.members.filter(x=>x!==id);return}
   authorCheck(t.owner===id,"Только для создателя студии.",403);
   if(action==="disband"){s.teams=s.teams.filter(x=>x!==t);return}
   const target=find(b.nick);authorCheck(target!==id,"Укажите другого участника.");
   if(action==="kick"){t.members=t.members.filter(x=>x!==target);t.invites=t.invites.filter(x=>x!==target);return}
   authorCheck(t.members.length+t.invites.length<20&&!t.members.includes(target)&&!t.invites.includes(target),"Участник уже приглашён или студия заполнена.");
   t.invites.push(target);return
  }
  if(action==="propose"){
   const chain=lineage(b.pid);
   authorCheck(chain&&chain[0].uid===id,"Сначала подтвердите авторство продаваемой версии и всей цепочки.");
   const own=chain[0],root=chain.at(-1),versions=new Set(chain.map(c=>c.pid));
   const mandatory=new Set(chain.slice(1).map(c=>c.uid));mandatory.delete(id);
   authorCheck(Number.isInteger(b.net)&&b.net>=100&&b.net<=10000000&&Array.isArray(b.parts)&&b.parts.length<=24,"Проверьте желаемый доход и участников.");
   const participants=new Set([id]);let sum=0;
   const parts=b.parts.map(x=>{
    const member=find(x?.nick);const proof=roles(member,x.pid)[0];
    authorCheck(proof&&versions.has(x.pid)&&!participants.has(member),"Укажите каждого участника один раз и только с подтверждённой работой в этой цепочке.");
    if(mandatory.has(member))authorCheck(chain.some(c=>c.id===proof.id),"Укажите ID версии, где участник — основной автор.");
    participants.add(member);
    authorCheck(Number.isInteger(x.percent)&&x.percent>=1&&x.percent<=80,"Укажите целые проценты.");sum+=x.percent;
    return {uid:member,proof:proof.id,pid:x.pid,percent:x.percent}
   });
   authorCheck(root.uid===id||parts.some(x=>x.uid===root.uid&&x.percent>=10),"Добавьте автора оригинала с долей от 10%.");
   authorCheck([...mandatory].every(member=>participants.has(member)),"Добавьте всех авторов промежуточных версий. Для повторяющихся имён укажите общую долю.");
   authorCheck(sum<=80,"Автору новой версии должно остаться не менее 10%.");
   const total=Math.round(b.net*100/(90-sum)),platform=Math.round(total/10);
   let left=total-platform-b.net;
   parts.forEach((x,i)=>{x.amount=i===parts.length-1?left:Math.round(total*x.percent/100);left-=x.amount;authorCheck(x.amount>0,"Сумма слишком мала для этих долей.")});
   authorCheck(!left&&total<=10000000,"Цена выше лимита или не делится. Проверьте сумму.");
   parts.push({uid:id,pid:b.pid,proof:own.id,percent:90-sum,amount:b.net});
   s.contracts=s.contracts.filter(d=>d.owner!==id||d.pid!==b.pid||d.status==="agreed");
   s.contracts.push({id:uid(),owner:id,pid:b.pid,chain:chain.map(c=>c.id),net:b.net,total,platform,parts,yes:[id],status:parts.length===1?"agreed":"pending"});
   if(parts.length===1)s.contracts=s.contracts.filter(d=>d===s.contracts.at(-1)||d.pid!==b.pid||d.owner!==id);
   return
  }
  const d=s.contracts.find(d=>d.id===b.id);
  authorCheck(d&&d.status==="pending"&&validDeal(d)&&d.parts.some(p=>p.uid===id)&&!d.yes.includes(id)&&["agree","refuse"].includes(action),"Предложение недоступно.");
  if(action==="refuse"){d.status="refused";return}
  d.yes.push(id);
  if(d.parts.every(p=>d.yes.includes(p.uid))){
   d.status="agreed";s.contracts=s.contracts.filter(x=>x===d||x.pid!==d.pid||x.owner!==d.owner)
  }
 }
 const price=pid=>s.contracts.find(d=>d.pid===pid&&d.status==="agreed"&&validDeal(d))?.total;
 return {act,read,summary,find,verified,price}
}
async function studioAPI(b,u,admin,origin,publicRead=false){
 try{
  const {s,raw}=await studioRead();
  if(publicRead&&!s.claims.length)return reply(200,{items:[]},origin);
  const users=await q("SELECT uid, nick FROM users;");
  const model=studioModel(s,users,Date.now());
  if(publicRead){
   if(b.nick){const id=model.find(b.nick);return reply(200,{items:[model.summary(id)]},origin)}
   authorCheck(isPid(b.pid),"Укажите проект.");
   const items=s.claims.filter(c=>c.kind==="work"&&c.pid===b.pid&&model.verified(c)).map(c=>({...model.summary(c.uid,b.pid),role:c.role,parent:c.parent||undefined}));
   if(items.length)items[0].quote=model.price(b.pid);
   return reply(200,{items},origin)
  }
  if(b.action==="list"){
   const data=model.read(u?.uid,admin);
   if(admin&&data.claims.length){
    const google=new Set((await q("SELECT uid FROM uauth WHERE k LIKE 'g:%'u;")).map(x=>x.uid));
    const links=new Set(s.claims.filter(c=>google.has(c.uid)).map(c=>c.id));
    data.claims.forEach(c=>{c.googleLinked=links.has(c.id)})
   }
   return reply(200,data,origin)
  }
  model.act(b,u?.uid,admin);await studioCommit(raw,s);
  return reply(200,{ok:true},origin)
 }catch(e){if(e.authorStatus)return reply(e.authorStatus,{error:e.message},origin);throw e}
}


// A project code can be public. The inbox ticket number must remain private.
const studioCode=id=>"new-"+crypto.createHash("sha256").update("project:"+id).digest("hex").slice(0,20);
function studioSubmission(b,id,acc,s,now){
 authorCheck(typeof b.license==="string"&&b.license.trim().length>=10&&b.license.length<=240,
  "Укажите ссылку на релиз и основание прав в обновлённой форме публикации.");
 const pid=studioCode(id);
 studioModel(s,[acc],now).act({version:s.version,action:"claim",kind:"work",pid,url:b.proof,note:b.license,role:b.parent?"Доработка":"Автор",parent:b.parent},acc.uid,false);
 return pid
}
function studioMatch(s,id,o){
 return o&&s.claims.find(c=>c.kind==="work"&&c.uid===o.uid&&c.status==="verified"&&
   ["Автор","Доработка"].includes(c.role)&&(c.pid===(o.pid||studioCode(id))||c.publication===studioCode(id)))
}
async function studioReviewOK(id){
 const o=(await q("DECLARE $id AS Utf8; SELECT uid,pid FROM own WHERE id=$id;",{$id:u8(id)}))[0];
 const {s}=await studioRead(),c=studioMatch(s,id,o);
 return c&&studioModel(s,await q("SELECT uid, nick FROM users;"),Date.now()).summary(c.uid,c.pid).blocked===false
}
async function studioAttach(id,o,pid){
 const {raw,s}=await studioRead(),c=studioMatch(s,id,o);
 authorCheck(c&&!studioModel(s,await q("SELECT uid, nick FROM users;"),Date.now()).summary(c.uid,c.pid).blocked,
   "Сначала подтвердите работу в разделе авторов и разрешите споры.",409);
 if(c.pid===pid)return;
 moveClaim(s,id,o,c,pid);
 await studioCommit(raw,s)
}
function moveClaim(s,id,o,c,pid){
 authorCheck(!o.pid&&c.pid===studioCode(id)&&!pid.startsWith("new-"),"Уже привязанная работа требует отдельной проверки.",409);
 authorCheck(!s.claims.some(x=>x.pid===pid||x.parent===pid&&x.status==="verified"),"Этот ID уже занят. Проверьте проект.",409);
 const old=c.pid;
 for(const x of s.claims){
  if(x.pid===old){x.pid=pid;x.publication=old}
  if(x.parent===old)x.parent=pid
 }
 for(const d of s.contracts){
  if(d.pid===old)d.pid=pid;
  for(const x of d.parts)if(x.pid===old)x.pid=pid
 }
}
async function studioForget(id){
 const {raw,s}=await studioRead();
 if(!raw)return;
 const before=JSON.stringify(s);
 s.claims=s.claims.filter(c=>c.uid!==id);
 s.contracts=s.contracts.filter(d=>!d.parts.some(p=>p.uid===id));
 s.teams=s.teams.filter(t=>t.owner!==id);
 for(const t of s.teams){
  t.members=t.members.filter(x=>x!==id);t.invites=t.invites.filter(x=>x!==id)
 }
 s.grants=s.grants.filter(g=>g.uid!==id);s.reserved=s.reserved.filter(x=>x!==id);
 s.history=s.history.filter(x=>x.id!==id);
 for(const f of s.founders)if(f.uid===id)f.uid=null;
 if(before!==JSON.stringify(s))await studioCommit(raw,s)
}


// Append-only revisions, each INSERT requires the next unused key.
const newsPrefix="dsa:news:v1:";
const newsKey=n=>newsPrefix+String(n).padStart(12,"0");
async function newsFeed(){
 const rows=await q("DECLARE $lo AS Utf8; DECLARE $hi AS Utf8; SELECT v FROM cfg WHERE k >= $lo AND k < $hi ORDER BY k DESC LIMIT 1;",{$lo:TypedValues.utf8(newsKey(0)),$hi:TypedValues.utf8(newsPrefix+"A")});
 return rows.length?JSON.parse(rows[0].v):{version:0,items:[]}
}
function sanitizePost(input){
 const text=(s,n)=>{if(typeof s!=="string"||!s.trim()||s.length>n||!clean(s,n))throw Error("text");return clean(s,n)};
 const pick=(v,a)=>{if(!a.includes(v))throw Error("choice");return v};
 const post={id:text(input.id,48),t:text(input.t,140),x:text(input.x,12000),cat:pick(input.cat,["site","authors","games","events"]),imp:!!input.imp,theme:pick(input.theme,["night","sky","forest","sunset"]),layers:[]};
 if(!/^(?:n00[1-5]|post-[a-f0-9]{24})$/.test(post.id)||!Array.isArray(input.layers)||input.layers.length>12)throw Error("id");
 for(const obj of input.layers){
  const kind=pick(obj.kind,["text","tag","link","break"]),label=text(obj.label,kind==="text"?240:55);
  const layer={kind,label,target:pick(obj.target,["minecraft","portal","catalog","games","authors","news","voice"]),color:pick(obj.color,["amber","white","mint","red"]),size:pick(obj.size,[14,18,24,32,42])};
  for(const device of ["phone","tablet","desktop"]){
   const {x,y,w,h}=obj[device];
   if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<12||h<8||x+w>100.01||y+h>100.01)throw Error("geometry");
   layer[device]={x,y,w,h}
  }
  post.layers.push(layer)
 }
 return post
}
async function publishArticle(b,me,origin){
 if(me.role!=="admin")return reply(403,{error:"Только для администратора."},origin);
 const feed=await newsFeed(),conflict=()=>reply(409,{error:"Лента изменилась. Сохраните черновик и загрузите свежую версию."},origin);
 if(b.version!==feed.version)return conflict();
 let post;try{post=sanitizePost(b.post)}catch{return reply(400,{error:"Проверьте заголовок, текст, размеры и подписи."},origin)}
 const previous=feed.items.find(n=>n.id===post.id);
 post.ts=previous?.ts||Date.now();post.a="dsaskarov";post.updated=Date.now();
 const next={version:feed.version+1,items:[post,...feed.items.filter(n=>n.id!==post.id)]};
 const data=JSON.stringify(next),key=newsKey(next.version);
 if(Buffer.byteLength(data)>650000)return reply(413,{error:"Лента заполнена. Нужен архив."},origin);
 try{await q("DECLARE $k AS Utf8; DECLARE $v AS Utf8; INSERT INTO cfg (k,v) VALUES ($k,$v);",{$k:TypedValues.utf8(key),$v:TypedValues.utf8(data)})}
 catch(e){if(await cfgGet(key)!==data){if((await newsFeed()).version!==feed.version)return conflict();throw e}}
 if(await cfgGet(key)!==data)return reply(503,{error:"Не удалось подтвердить запись. Обновите список."},origin);
 return reply(200,next,origin)
}

const VOICE="voice-life",voicePrice=PRODUCTS[VOICE].price;
function voiceURL(raw){
 try{const u=new URL(raw);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&/(^|\.)(yookassa|yoomoney)\.ru$/.test(u.hostname)?u.href:null}catch{return null}
}
function validVoicePayment(p,id){
 return !!p && p.metadata?.prod===VOICE && p.metadata?.order===id && p.amount?.value===voicePrice && p.amount?.currency==="RUB" && !p.test
}
async function voiceAccess(b,u,origin,ip){
 const send=(n,o)=>reply(n,o,origin);
 const off=()=>send(503,{error:"Оплата временно недоступна. Проверьте покупки позже."});
 const ready=!!(YK_SECRET&&YK_SHOP);
 const paid=()=>send(200,{access:true,prod:VOICE,price:voicePrice,lifetime:true,
   profile:{revision:"8d2c956a41f53fda9e69322732b123196795ab29",voices:["denis","dmitri"],length:1.04,noise:0.46,width:0.32}});
 const rows=await q("DECLARE $u AS Utf8; DECLARE $p AS Utf8; SELECT id FROM purch WHERE uid=$u AND prod=$p;",{$u:u8(u.uid),$p:u8(VOICE)});
 let pending=null;
 for(const row of rows){
  const o=await getOrder(row.id);
  if(!o||o.prod!==VOICE)return off();
  if(o.st==="succeeded")return paid();
  if(o.st==="pending")pending={o,id:row.id}
 }
 if(!ready)return off();
 if(pending){
  const {id,o}=pending;
  const p=await yk("payments/"+encodeURIComponent(o.pid));
  if(!validVoicePayment(p,id)||p.id!==o.pid)return off();
  if(p.status==="succeeded"||p.status==="canceled"){
   const current=await syncOrder(id,o);
   if(current.st==="succeeded")return paid();
   if(current.st!=="canceled")return off();
   return send(200,{access:false,price:voicePrice,canceled:true})
  }
  return send(200,{access:false,pending:true,url:voiceURL(p.confirmation?.confirmation_url||await cfgGet("voice:url:"+id)),price:voicePrice})
 }
 if(b.op==="voiceStatus")return send(200,{access:false,price:voicePrice});
 if(b.accept!==voicePrice||b.prod!==VOICE)return send(400,{error:"Подтвердите стоимость."});
 const now=Date.now(),key="voice:"+ip,lim=await limit(key,now,4000,15);
 if(lim.err)return send(429,{error:lim.err});
 const id=Hs("voice-order:"+u.uid+"|"+rows.map(x=>x.id).sort().join(",")).slice(0,24);
 const p=await yk("payments",{method:"POST",headers:{"Idempotence-Key":id},body:JSON.stringify({
  amount:{value:voicePrice,currency:"RUB"},capture:true,description:PRODUCTS[VOICE].title,
  confirmation:{type:"redirect",return_url:SITE+"/ozvuchka.html?voice=return#pro"},metadata:{prod:VOICE,order:id}})});
 const url=voiceURL(p?.confirmation?.confirmation_url);
 if(!validVoicePayment(p,id)||!p.id||p.status!=="pending"||!url)return off();
 try{
  await q(`DECLARE $u AS Utf8; DECLARE $id AS Utf8; DECLARE $p AS Utf8; DECLARE $pid AS Utf8; DECLARE $st AS Utf8;
   DECLARE $ts AS Uint64; DECLARE $ip AS Utf8; DECLARE $c AS Uint64; DECLARE $k AS Utf8; DECLARE $v AS Utf8;
   INSERT INTO orders (id,prod,pid,st,ts) VALUES ($id,$p,$pid,$st,$ts);
   INSERT INTO purch (uid,id,prod,ts) VALUES ($u,$id,$p,$ts);
   UPSERT INTO cfg (k,v) VALUES ($k,$v);
   UPSERT INTO rl (ip,ts,cnt) VALUES ($ip,$ts,$c);`,
   {$u:u8(u.uid),$id:u8(id),$p:u8(VOICE),$pid:u8(p.id),$st:u8("pending"),$ts:u64(now),$ip:u8(key),$c:u64(lim.cnt+1),$k:u8("voice:url:"+id),$v:u8(url)})
 }catch{return send(409,{error:"Обновите статус покупки перед повтором."})}
 return send(200,{access:false,pending:true,created:true,url,price:voicePrice})
}

// Publishing pilot. Only verified releases have a public download route.
const partBytes=393216,maxPackage=16*1024*1024,capacity=128*1024*1024,bookKey="dsa:packages:1",dayMs=86400000;
const shaOf=data=>crypto.createHash("sha256").update(data).digest("hex");
const noPublicFile="Эта версия недоступна для скачивания.";
async function responseOf(origin,operation){
 try{return reply(200,await operation(),origin)}
 catch(e){return reply(e.authorStatus||503,{error:e.authorStatus?e.message:"Не удалось завершить операцию. Обновите данные и повторите позже."},origin)}
}
// Keep package storage independent of cold starts and of ordinary sign-in.
let partsReady;
async function prepareParts(){
 if(!partsReady)partsReady=driver.tableClient.withSession(async session=>{
  const table="projectparts";
  try{await session.describeTable(table)}catch{
   const schema=new TableDescription().withColumn(new Column("id",Types.optional(Types.UTF8)))
    .withColumn(new Column("part",Types.optional(Types.UINT64)))
    .withColumn(new Column("digest",Types.optional(Types.UTF8)))
    .withColumn(new Column("payload",Types.optional(Types.UTF8))).withPrimaryKeys("id","part");
   try{await session.createTable(table,schema)}catch{await session.describeTable(table)}
  }
 }).catch(e=>{partsReady=null;throw e});
 return partsReady
}
async function bookRead(){
 const raw=await cfgGet(bookKey),all=raw?JSON.parse(raw):[];
 if(!Array.isArray(all))throw Error("Invalid inventory");
 return {raw,all}
}
async function bookWrite(book){
 const data=JSON.stringify(book.all),p={$key:u8(bookKey),$data:u8(data)};
 const head="DECLARE $key AS Utf8; DECLARE $data AS Utf8; ";
 if(book.raw&&book.protect){
  await q(head+'DECLARE $old AS Utf8; DECLARE $sk AS Utf8; DECLARE $studio AS Utf8; UPDATE cfg SET v=$data WHERE k=$key AND v=$old AND $sk IN (SELECT k FROM cfg WHERE k=$sk AND v=$studio);',
   {...p,$old:u8(book.raw),$sk:u8(studioKey),$studio:u8(book.protect)});
  delete book.protect
 }else if(book.raw)await q(head+"DECLARE $old AS Utf8; UPDATE cfg SET v=$data WHERE k=$key AND v=$old;",{...p,$old:u8(book.raw)});
 else try{await q(head+"INSERT INTO cfg (k,v) VALUES ($key,$data);",p)}catch{ /* verify concurrent insert */ }
 authorCheck((await cfgGet(bookKey))===data,"Список файлов изменился. Повторите операцию.",409);
 book.raw=data
}
const inventorySize=book=>book.all.reduce((sum,p)=>sum+p.size,0);
const fileInfo=({ext,sha256,size})=>({ext,sha256,size});
const uploadMatch=(p,x)=>!!(x&&p&&x.id===p.id&&x.sha256===p.sha256&&x.size===p.size);
async function listParts(p){
 return (await q("DECLARE $id AS Utf8; SELECT part FROM projectparts WHERE id=$id;",{$id:u8(p.id)})).map(r=>num(r.part))
}
async function readPart(p,part){
 authorCheck(p&&Number.isSafeInteger(part)&&part>=0&&part<p.parts,"Неизвестная часть файла.",400);
 const row=(await q("DECLARE $id AS Utf8; DECLARE $part AS Uint64; SELECT payload,digest FROM projectparts WHERE id=$id AND part=$part;",{$id:u8(p.id),$part:u64(part)}))[0];
 authorCheck(row&&shaOf(row.payload)===row.digest&&Buffer.byteLength(row.payload,"base64")===Math.min(partBytes,p.size-part*partBytes),"Не удалось проверить сохранённую часть файла.",503);
 return {data:row.payload}
}
async function removeExpired(book,now,dismissed=new Set()){
 // Mark first. Parts require the same inventory revision to prevent late writes.
 let expired=book.all.filter(p=>p.deleting||(!p.ticket&&p.expiresAt<=now)||dismissed.has(p.ticket)).slice(0,4);
 if(!expired.length)return;
 for(const p of expired)p.deleting=true;
 await bookWrite(book);
 for(const p of expired)await q("DECLARE $id AS Utf8; DELETE FROM projectparts WHERE id=$id;",{$id:u8(p.id)});
 book.all=book.all.filter(p=>!expired.includes(p));await bookWrite(book)
}
async function packageAction(b,u){
 authorCheck(!/^Автор-/.test(u.nick),"Сначала сохраните постоянный ник в кабинете.",403);
 const now=Date.now(),book=await bookRead();
 if(b.step==="begin"){
  const {size,sha256,ext}=b;
  authorCheck(["zip","apk","exe"].includes(ext)&&Number.isSafeInteger(size)&&size>0&&size<=maxPackage&&typeof sha256==="string"&&/^[a-f0-9]{64}$/.test(sha256),"Выберите ZIP, APK или EXE до 16 МиБ.");
  await prepareParts();await removeExpired(book,now);
  let p=book.all.find(x=>x.uid===u.uid&&x.sha256===sha256&&x.ext===ext&&x.size===size&&!x.ticket&&!x.deleting&&x.expiresAt>now);
  if(!p){
   const active=book.all.filter(x=>x.uid===u.uid);
   authorCheck(active.filter(x=>x.created>now-dayMs).length<3&&active.filter(x=>!x.ticket).length<2,"Лимит загрузок на сегодня исчерпан. Используйте публичную ссылку.",429);
   authorCheck(inventorySize(book)+size<=capacity&&book.all.length<300,"Хранилище заполнено. Пока можно подать публичную ссылку.",409);
   p={id:crypto.randomBytes(16).toString("hex"),uid:u.uid,ext,size,sha256,created:now,expiresAt:now+dayMs,ready:false,parts:Math.ceil(size/partBytes)};
   book.all.push(p);await bookWrite(book)
  }
  return {ok:true,id:p.id,partSize:partBytes,parts:p.parts,ready:p.ready,expiresAt:p.expiresAt,received:await listParts(p)}
 }
 const p=book.all.find(x=>x.id===b.id&&x.uid===u.uid&&!x.ticket&&!x.deleting&&x.expiresAt>now);
 authorCheck(p,"Загрузка недоступна. Выберите файл заново.",410);
 if(b.step==="finish"){
  const parts=new Set(await listParts(p));
  authorCheck(parts.size===p.parts&&Array.from({length:p.parts},(_,i)=>parts.has(i)).every(Boolean),"Загрузите все части файла.",409);
  if(!p.ready){p.ready=true;await bookWrite(book)}
  return {ok:true,ready:true}
 }
 const {part,data}=b;
 authorCheck(b.step==="part"&&!p.ready&&Number.isSafeInteger(part)&&part>=0&&part<p.parts,"Некорректная часть файла.",409);
 const length=Math.min(partBytes,p.size-part*partBytes);
 authorCheck(typeof data==="string"&&data.length===4*Math.ceil(length/3),"Проверьте размер части файла.");
 const buf=Buffer.from(data,"base64");
 authorCheck(buf.length===length&&buf.toString("base64")===data,"Повреждённые данные.");
 if(part===0)authorCheck(p.ext==="exe"?buf[0]===77&&buf[1]===90:buf.readUInt8(0)===80&&buf[1]===75&&[3,5,7].includes(buf[2])&&buf[3]===buf[2]+1,"Содержимое не совпадает с расширением.");
 const digest=shaOf(data),params={$id:u8(p.id),$part:u64(part)};
 // First write wins. A retry is only accepted for exactly the same bytes.
 try{await q(`DECLARE $id AS Utf8; DECLARE $part AS Uint64; DECLARE $hash AS Utf8; DECLARE $data AS Utf8;
 DECLARE $key AS Utf8; DECLARE $old AS Utf8;
 INSERT INTO projectparts (id,part,digest,payload)
 SELECT $id AS id,$part AS part,$hash AS digest,$data AS payload FROM cfg WHERE k=$key AND v=$old;`,
 {...params,$hash:u8(digest),$data:u8(data),$key:u8(bookKey),$old:u8(book.raw)})}catch{/* resolve ambiguous timeouts by reading back */}
 const row=(await q("DECLARE $id AS Utf8; DECLARE $part AS Uint64; SELECT digest FROM projectparts WHERE id=$id AND part=$part;",params))[0];
 authorCheck(row?.digest===digest,"Часть не подтверждена. Повторите загрузку.",409);
 return {ok:true}
}
async function attachPackage(b,u,ticket,text){
 authorCheck(u&&singleLine(text,"Цена")==="Бесплатно"&&!/^Полная версия:/m.test(text),"Файл можно приложить только к бесплатной заявке без ссылки на полную версию.");
 const book=await bookRead(),p=book.all.find(x=>x.id===b.uploadId&&x.uid===u.uid&&x.ready&&!x.deleting&&!x.ticket&&x.expiresAt>Date.now());
 authorCheck(p,"Файл уже отправлен или срок хранения истёк. Проверьте раздел «Мои проекты».",409);
 p.ticket=ticket;return {p,book}
}
async function submitPackage(item,values){
 // The ticket, ownership and one-time reservation are committed together.
 const {book,p}=item,next=JSON.stringify(book.all);
 await q(`DECLARE $id AS Utf8; DECLARE $s AS Utf8; DECLARE $t AS Utf8; DECLARE $c AS Utf8; DECLARE $ts AS Uint64; DECLARE $u AS Utf8;
 DECLARE $key AS Utf8; DECLARE $raw AS Utf8; DECLARE $val AS Utf8;
 $gate = (SELECT k FROM cfg WHERE k=$key AND v=$raw);
 UPDATE cfg ON SELECT k,$val AS v FROM $gate;
 INSERT INTO inbox (id,kind,subj,text,contact,st,who,note,ts)
 SELECT $id AS id,"publish"u AS kind,$s AS subj,$t AS text,$c AS contact,"new"u AS st,""u AS who,""u AS note,$ts AS ts FROM $gate;
 INSERT INTO own (id,uid,pid,title,ts) SELECT $id AS id,$u AS uid,""u AS pid,$s AS title,$ts AS ts FROM $gate;`,
 {...values,$id:u8(p.ticket),$key:u8(bookKey),$raw:u8(book.raw),$val:u8(next)});
 authorCheck((await bookRead()).all.some(x=>x.id===p.id&&x.ticket===p.ticket),"Загрузка изменилась, проверьте свои заявки.",409)
}
async function queueUploads(rows){
 const book=await bookRead();
 const now=Date.now(),dismissed=new Set();
 const old=book.all.filter(p=>p.ticket&&p.created<now-7*dayMs);
 if(old.length){
  const declined=await q('SELECT i.id AS id FROM inbox AS i INNER JOIN own AS o ON i.id=o.id WHERE i.kind="publish"u AND i.st="no"u AND o.pid=""u LIMIT 1000;');
  const state=await studioRead();book.protect=state.raw;
  const published=new Set((state.s.releases||[]).map(r=>r.ticket));
  for(const p of old)if(!published.has(p.ticket)&&declined.some(r=>r.id===p.ticket))dismissed.add(p.ticket)
 }
 await removeExpired(book,now,dismissed);
 const items=[];
 for(const x of rows){
  const p=book.all.find(f=>f.ticket===x.id);
  if(p&&(p.deleting||p.retryAfter>Date.now()))continue;
  const urls=[...new Set((String(x.text).match(/https:\/\/[^\s"'<>]+/g)||[]))].slice(0,5);
  items.push({id:x.id,subj:x.subj,urls,...(p?{upload:{...fileInfo(p),id:p.id,parts:p.parts}}:{})});
  if(items.length>=10)break
 }
 return {items}
}
async function forScanner(b){
 const p=(await bookRead()).all.find(x=>x.ticket&&x.ticket===b.id&&x.id===b.upload&&x.ready&&!x.deleting);
 authorCheck(p,"Файл недоступен.",404);
 return readPart(p,b.part)
}
async function parseScan(b,id){
 const book=await bookRead(),p=book.all.find(x=>x.ticket===id),v=b.upload;
 const result={lines:Array.isArray(b.res?.lines)?b.res.lines.slice(0,25).map(x=>String(x).slice(0,220)):[],run:String(b.res?.run||"").slice(0,300)};
 let verdict=["ok","warn","bad"].includes(b.verdict)?b.verdict:"warn";
 if(p||v){
  authorCheck(p&&!p.deleting&&p.ready&&uploadMatch(p,v)&&["clean","error","bad"].includes(v.scan),"Файл и проверка не совпадают.",409);
  if(v.scan==="error"&&verdict!=="bad"){
   p.failures=(p.failures||0)+1;p.retryAfter=Date.now()+Math.min(6*3600e3,p.failures*1200e3);
   await bookWrite(book);return null
  }
  result.lines.unshift("SHA-256 · "+p.sha256);
  result.upload={id:p.id,size:p.size,sha256:p.sha256,scan:v.scan};
  verdict=v.scan==="bad"||verdict==="bad"?"bad":"warn"
 }
 return {verdict,res:JSON.stringify(result)}
}

// Release catalogue. The shared validator deliberately rejects extra fields.
const releaseBase=[{"id": "p01", "t": "Кот на орбите", "c": "game", "p": 0, "a": "pixel_ira"}, {"id": "p05", "t": "Ферма слов", "c": "game", "p": 0, "a": "tanya_words"}, {"id": "p08", "t": "Оригами-блоки", "c": "game", "p": 0, "a": "origami_bot"}, {"id": "p09", "t": "Меню за минуту", "c": "app", "p": 0, "a": "cafe_lena"}, {"id": "p13", "t": "Лови баги", "c": "game", "p": 0, "a": "dsaskarov"}, {"id": "p14", "t": "Звёздный почтальон", "c": "game", "p": 49, "a": "dsaskarov"}, {"id": "p15", "t": "Быстрее нейросети", "c": "game", "p": 1, "a": "dsaskarov"}, {"id": "p17", "t": "Озвучка и расшифровка", "c": "app", "p": 0, "a": "dsaskarov"}, {"id": "p18", "t": "Пульсар", "c": "game", "p": 0, "a": "dsaskarov"}, {"id": "p19", "t": "Жизнь с нуля", "c": "game", "p": 0, "a": "dsaskarov"}, {"id": "p20", "t": "Жезл: смена инспектора", "c": "game", "p": 0, "a": "dsaskarov"}, {"id": "p21", "t": "Континенты", "c": "game", "p": 0, "a": "dsaskarov"}];
const validateCards=(()=>{
const keys=["id","a","c","t","d","g","demoUrl","dlUrl","par","chg"];
const bad=/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/;
function requireOK(ok,msg){if(!ok)throw Error(msg)}
function publicLink(value){
 if(typeof value!=="string"||!/^https:\/\/[^\s"'<>\\`]+$/i.test(value)||value.length>300)return false;
 try{
  const u=new URL(value);
  if(u.username||u.password||u.port||!u.hostname.includes(".")||/(\.local|\.localhost|\.[0-9]+)\.?$/i.test(u.hostname))return false;
  if(/\/otvet\.html$/i.test(u.pathname)||/\/mod\.html$/i.test(u.pathname))return false;
  for(const key of u.searchParams.keys())if(/token|signature|secret|password|api[-_]?key|session|auth|ticket|^code$|^key$/i.test(key))return false;
  return !/(token|password|secret|ticket|signature|session)=/i.test(decodeURIComponent(u.hash))
 }catch{return false}
}
function check(data,base=[]){
 requireOK(data?.version===1&&Array.isArray(data.projects)&&data.projects.length<=1000&&Object.keys(data).length===2,"Неверный формат community.json. Проверьте версию и список проектов.");
 const catalog=new Map(base.map(g=>[g.id,g])),titles=new Set(base.map(g=>g.t.toLowerCase()));
 return data.projects.map((p,n)=>{
  const requireField=(ok,msg)=>requireOK(ok,"Карточка "+(n+1)+". "+msg);
  requireField(p&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k)&&typeof p[k]==="string"&&p[k]===p[k].trim()&&!bad.test(p[k])),"Допустимы только публичные поля. Уберите переносы строк, угловые скобки и лишние пробелы.");
  requireField(/^c-[a-z0-9][a-z0-9_-]{0,37}$/.test(p.id)&&!catalog.has(p.id),"Нужен уникальный ID c-… до 40 знаков. Используйте строчные латинские буквы и цифры, дефис или подчёркивание.");
  requireField(["app","game","mod","server"].includes(p.c),"Неизвестный тип проекта.");
  requireField(p.t.length>=3&&p.t.length<=80&&!titles.has(p.t.toLowerCase()),"Выберите уникальное название длиной 3–80 знаков.");
  requireField(p.d.length>=20&&p.d.length<=400&&p.g.length<=60&&(!["mod","server"].includes(p.c)||p.g.length>=2),"Проверьте описание (20–400 знаков) и жанр или название игры.");
  requireField(p.a.length>=2&&p.a.length<=30&&!/^Автор-/i.test(p.a),"Проверьте ник автора.");
  requireField(![p.t,p.d,p.a,p.g,p.chg].some(v=>/https?:|www\.|[\w.+-]+@[\w.-]+\.|(?:^|\s)new-[\da-f]{20}/i.test(v)),"Не добавляйте контакты, коды и ссылки в описание, название или ник.");
  requireField(publicLink(p.demoUrl)&&(!p.dlUrl||publicLink(p.dlUrl)),"Нужна публичная HTTPS-ссылка до 300 знаков без пароля и временного доступа.");
  const parent=catalog.get(p.par);
  requireField(p.par?parent&&!parent.p&&!parent.soon&&p.chg.length>=5&&p.chg.length<=140:!p.chg,"Основа должна быть опубликована раньше и доступна бесплатно. Укажите изменения только для доработки.");
  let node=parent,depth=0;
  while(node){requireField(++depth<=12,"Слишком длинная цепочка версий.");node=catalog.get(node.par)}
  catalog.set(p.id,p);titles.add(p.t.toLowerCase());
  return {...p,p:0,demo:true,dl:!!p.dlUrl,community:true,order:1000+n,cv:(n+8)%24}
 })
}

return check
})();
function singleLine(text,k){
 const lines=text.split("\n").filter(x=>x.startsWith(k+":"));
 return lines.length===1?lines[0].slice(k.length+1).trim():""
}
async function liveReleases(s,users){
 const out=new Map();
 if(!s.releases?.length)return out;
 const model=studioModel(s,users||await q("SELECT uid, nick FROM users;"),Date.now());
 for(const r of s.releases){
  const pid=r.card.id,par=r.card.par;
  if(r.hidden||par&&!out.has(par)&&!releaseBase.some(p=>p.id===par))continue;
  const proof=s.claims.find(c=>c.id===r.proof&&c.uid===r.uid&&c.pid===pid&&c.kind==="work");
  if(proof&&model.verified(proof)&&!model.summary(r.uid,pid).blocked)out.set(pid,r)
 }
 return out
}
async function publicCatalogue(){
 const live=await liveReleases((await studioRead()).s);
 return {version:1,projects:Array.from(live.values(),r=>r.card)}
}
async function publicFile(b){
 authorCheck(typeof b.pid==="string"&&/^c-[a-z0-9][a-z0-9_-]{0,37}$/.test(b.pid),noPublicFile,404);
 const r=(await liveReleases((await studioRead()).s)).get(b.pid),p=r?.file;
 authorCheck(p,noPublicFile,404);
 if(!Object.hasOwn(b,"part"))return {ok:true,title:r.card.t,...fileInfo(p),parts:p.parts};
 authorCheck(b.sha256===p.sha256,noPublicFile,404);
 return readPart(p,b.part)
}
const releaseConflict="Заявка или каталог изменились. Обновите список и повторите проверку.";
async function evidence(id,book){
 const params={$id:u8(id)};
 const [ticket,owner,report]=await Promise.all([
  q("DECLARE $id AS Utf8; SELECT kind,st,text,contact FROM inbox WHERE id=$id;",params),
  q("DECLARE $id AS Utf8; SELECT uid,pid FROM own WHERE id=$id;",params),
  q("DECLARE $id AS Utf8; SELECT verdict,res,ts FROM checks WHERE id=$id;",params)
 ].map(async rows=>(await rows)[0]));
 authorCheck(ticket?.kind==="publish"&&owner?.uid,"У заявки нет подтверждённого аккаунта.",409);
 authorCheck(["ok","warn"].includes(report?.verdict),"Нужен завершённый отчёт без запрета на публикацию.",409);
 const file=book.all.find(f=>f.ticket===id),scan=JSON.parse(report.res).upload;
 if(file||scan||ticket.text.endsWith("\n[Файл на проверке]")){
  authorCheck(file?.ready&&!file.deleting&&file.uid===owner.uid&&uploadMatch(file,scan)&&scan.scan==="clean","Нет положительного заключения для этой версии файла.",409)
 }
 return {ticket,owner,report,file}
}
function verifyCard(b,ctx,proof,nick,past){
 const {ticket,owner,file}=ctx,text=ticket.text,p=b.card,cat=singleLine(text,"Категория");
 const type={app:"ПрИИложение",game:"ИИгра",mod:"МодИИфикация",server:"Онлайн-сервер или сборка"}[p?.c];
 authorCheck(typeof type==="string"&&(cat===type||cat.startsWith(type+" для «"))&&singleLine(text,"Цена")==="Бесплатно","Проверьте тип проекта и цену. Доступен только бесплатный выпуск.");
 authorCheck(p.a===nick&&p.par===(proof.parent||"")&&p.demoUrl===singleLine(text,"Демо"),"Проверьте ник, основу и демо.");
 authorCheck(!p.dlUrl||!file&&p.dlUrl===singleLine(text,"Полная версия"),"Проверьте ссылку на полную версию.");
 const card=file?{...p,dlUrl:"https://dsaskarov.github.io/download.html#"+p.id}:p;
 const serialized=JSON.stringify(card);
 authorCheck(![b.ticket,ticket.contact,proof.pid,owner.uid,file?.id].some(x=>x&&x.length>4&&serialized.includes(x)),"Не добавляйте служебные данные в карточку.");
 try{validateCards({version:1,projects:[...past.map(r=>r.card),card]},releaseBase)}catch(e){authorCheck(false,e.message)}
 return card
}
function releaseEvent(s,action,pid,who){
 s.releaseEvents=[...(s.releaseEvents||[]),{action,pid,who,ts:Date.now()}].slice(-60)
}
// A stale queue tab must never reopen a ticket after publication.
async function reviewWrite(id,st,who,patch){
 const p={$id:u8(id),$st:u8(st),$who:u8(who)},respond=patch.text!==undefined;
 let sql="DECLARE $id AS Utf8; DECLARE $st AS Utf8; DECLARE $who AS Utf8; ";
 if(respond){
  sql+="DECLARE $ts AS Uint64; DECLARE $by AS Utf8; DECLARE $text AS Utf8; ";
  Object.assign(p,{$ts:u64(patch.now),$by:u8(patch.by),$text:u8(patch.text)})
 }else{sql+="DECLARE $note AS Utf8; ";p.$note=u8(patch.note)}
 sql+=`$gate = (SELECT id FROM inbox WHERE id=$id AND kind="publish"u AND (st!="ok"u OR $st="ok"u));
 UPDATE inbox ON SELECT id,$st AS st,$who AS who`+(respond?"":",$note AS note")+" FROM $gate;";
 if(respond)sql+=" UPSERT INTO replies (id,ts,by,text) SELECT id,$ts AS ts,$by AS by,$text AS text FROM $gate;";
 await q(sql,p);
 const row=(await q("DECLARE $id AS Utf8; SELECT st,who FROM inbox WHERE id=$id;",{$id:u8(id)}))[0];
 return row?.st===st&&row.who===who
}
async function commitRelease(raw,s,r,report,who,inventory){
 s.version++;s.revision=crypto.randomBytes(12).toString("hex");
 const data=JSON.stringify(s);
 authorCheck(Buffer.byteLength(data)<750000,"Лимит каталога. Обратитесь к администратору.",503);
 // One serializable YDB transaction. If a reviewer raced us, all three writes are empty.
 const sql=`DECLARE $sk AS Utf8; DECLARE $old AS Utf8; DECLARE $next AS Utf8;
 DECLARE $id AS Utf8; DECLARE $uid AS Utf8; DECLARE $pid AS Utf8; DECLARE $who AS Utf8;
 DECLARE $verdict AS Utf8; DECLARE $ts AS Uint64; DECLARE $res AS Utf8;
 ${r.file?'DECLARE $bk AS Utf8; DECLARE $inv AS Utf8;':""}
 $gate = (SELECT k FROM cfg WHERE k=$sk AND v=$old
  ${r.file?'AND $bk IN (SELECT k FROM cfg WHERE k=$bk AND v=$inv)':""}
  AND $id IN (SELECT id FROM inbox WHERE id=$id AND kind="publish"u AND st="work"u)
  AND $id IN (SELECT id FROM own WHERE id=$id AND uid=$uid AND pid=""u)
  AND $id IN (SELECT id FROM checks WHERE id=$id AND verdict=$verdict AND ts=$ts AND res=$res));
 UPDATE cfg ON SELECT k,$next AS v FROM $gate;
 UPDATE own ON SELECT $id AS id,$pid AS pid FROM $gate;
 UPDATE inbox ON SELECT $id AS id,"ok"u AS st,$who AS who FROM $gate;`;
 const params={$sk:u8(studioKey),$old:u8(raw),$next:u8(data),$id:u8(r.ticket),$uid:u8(r.uid),$pid:u8(r.card.id),
  $who:u8(who),$verdict:u8(report.verdict),$ts:u64(num(report.ts)),$res:u8(report.res)};
 if(r.file){params.$bk=u8(bookKey);params.$inv=u8(inventory)}
 let failure;
 try{await q(sql,params)}catch(e){failure=e}
 const current=await studioRead();
 if(current.s.releases?.some(x=>x.ticket===r.ticket&&x.stamp===r.stamp))return;
 if(failure&&current.raw===raw)throw failure;
 authorCheck(false,releaseConflict,409)
}
async function catalogue(b,who){
 const {raw,s}=await studioRead(),past=s.releases||[],action=b.action;
 const book=await bookRead();
 if(action==="list"){
  const live=await liveReleases(s);
  return {ok:true,version:s.version,used:inventorySize(book),capacity,items:past.map(r=>({pid:r.card.id,title:r.card.t,hidden:r.hidden,active:live.has(r.card.id)}))}
 }
 if(action==="hide"||action==="restore"){
  const r=past.find(x=>x.card.id===b.pid);
  authorCheck(b.reviewed===true&&b.version===s.version&&r&&r.hidden===(action==="restore"),releaseConflict,409);
  r.hidden=action==="hide";
  if(!r.hidden){
   const {ticket,owner,file}=await evidence(r.ticket,book);
   authorCheck(ticket.st==="ok"&&owner.pid===b.pid&&owner.uid===r.uid&&(r.file?uploadMatch(file,r.file):!file)&&(await liveReleases(s)).has(b.pid),"Сначала проверьте заявку, права и доступность основы.",409)
  }
  releaseEvent(s,action,b.pid,who);await studioCommit(raw,s);
  return {ok:true}
 }
 authorCheck(["preview","publish","inspect"].includes(action)&&typeof b.ticket==="string"&&/^[a-z0-9]{6,40}$/i.test(b.ticket),"Проверьте действие и заявку.");
 const id=b.ticket,old=past.find(x=>x.ticket===id);
 if(old){
  authorCheck(action==="publish"&&old.stamp===b.stamp&&b.card?.id===old.card.id,releaseConflict,409);
  return {ok:true,pid:old.card.id}
 }
 const ctx=await evidence(id,book),{ticket,owner,file,report}=ctx;
 authorCheck(ticket.st==="work"&&!owner.pid,releaseConflict,409);
 if(action==="inspect"){
  authorCheck(file&&file.sha256===b.sha256,"Вложение недоступно.",404);
  return readPart(file,b.part)
 }
 authorCheck(b.reviewed===true&&(!file||b.checkedSha===file.sha256),"Подтвердите ручную проверку именно этой версии.");
 const proof=studioMatch(s,id,owner),users=await q("SELECT uid, nick FROM users;");
 authorCheck(proof&&!studioModel(s,users,Date.now()).summary(proof.uid,proof.pid).blocked,"Подтвердите права на работу и разрешите споры.",409);
 const card=verifyCard(b,ctx,proof,users.find(x=>x.uid===owner.uid)?.nick,past);
 const stamp=shaOf(JSON.stringify([raw,id,owner.uid,report.res,num(report.ts),report.verdict,card,file?.id]));
 moveClaim(s,id,owner,proof,card.id);
 const r={ticket:id,uid:owner.uid,proof:proof.id,card,stamp,hidden:false,file:file?{...fileInfo(file),id:file.id,parts:file.parts}:null};
 s.releases=[...past,r];
 authorCheck((await liveReleases(s,users)).has(card.id),"Проверьте выпуск основы и права участников.",409);
 if(action==="preview")return {ok:true,stamp,card,verdict:report.verdict,...(file?{upload:fileInfo(file)}:{})};
 authorCheck(stamp===b.stamp,releaseConflict,409);
 releaseEvent(s,action,card.id,who);
 await commitRelease(raw,s,r,report,who,book.raw);
 return {ok:true,pid:card.id}
}

exports.handler = async (event, ctx) => {
  const hd = event.headers || {}, origin = hd.Origin || hd.origin || "";
  const method = event.httpMethod || "GET", qs = event.queryStringParameters || {}, a = qs.a || "";
  if (method === "OPTIONS") return reply(204, null, origin);
  // Ежедневная досылка чеков (вызывает GitHub Actions; ключ выводится из пароля и известен только серверу и GitHub)
  if (a === "npdsync" && method === "POST") {
    const key = NPD_PASS ? crypto.createHash("sha256").update(NPD_PASS + "|iigry-cron").digest("hex") : "";
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!key || got.length !== key.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key))) return { statusCode: 403, body: "no" };
    await db(ctx); const rows = await q(`SELECT o.id AS id, o.prod AS prod, o.pid AS pid, o.ts AS ts, r.rc AS rc FROM orders AS o LEFT JOIN receipts AS r ON o.id = r.id WHERE o.st = "succeeded";`);
    let made = 0, fail = 0;
    for (const r of rows) { if (r.rc) continue; const p = YK_SECRET && await yk("payments/" + encodeURIComponent(r.pid));
      const rc = await npdReceipt(r.id, r.prod, p ? Date.parse(p.captured_at || p.created_at) : num(r.ts)); rc ? made++ : fail++ }
    return { statusCode: fail ? 500 : 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checked: rows.length, made, fail }) };
  }
  // Диагностика связи сервера с Telegram (ключ выводится из токена бота)
  if (a === "tgdiag" && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    const t0 = Date.now(), r = await tgDirect("getMe", {});
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: !!(r && r.ok), ms: Date.now() - t0, err: r ? r.description || null : "нет связи" }) };
  }
  // Сводка для бота (утром и вечером по расписанию GitHub Actions)
  if (a === "stats" && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    await db(ctx); const { P, adminP, head, tail } = await statsBuild();
    await notify("stat", head + Object.values(adminP).join("\n") + tail);
    // Части сводки для модераторов — по выбору админа
    const subs = await q(`SELECT name, parts FROM statsub;`);
    if (subs.length) { const chats = await q(`SELECT chat, name, role FROM tg;`);
      for (const sb of subs) { const parts = String(sb.parts || "").split(",").filter(k => P[k]); if (!parts.length) continue;
        for (const c of chats.filter(c => c.name === sb.name && c.role !== "admin"))
          await tgApi("sendMessage", { chat_id: c.chat, text: "📊 " + head + parts.map(k => P[k]).join("\n") + tail, parse_mode: "HTML", disable_web_page_preview: true }) } }
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true }) };
  }
  // Пример уведомлений всех уровней — только админу (запускается вручную из GitHub)
  if (a === "tgdemo" && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    await db(ctx);
    if (!(await cfgGet("mig_imp"))) { for (const r of await q(`SELECT chat, cats FROM tg;`)) { const c = String(r.cats || "").split(",").filter(Boolean); if (!c.includes("imp")) await q(`DECLARE $c AS Utf8; DECLARE $k AS Utf8; UPDATE tg SET cats=$k WHERE chat=$c;`, { $c: TypedValues.utf8(r.chat), $k: TypedValues.utf8(c.concat("imp").join(",")) }) } await cfgSet("mig_imp", "1") }
    const adm = await q(`SELECT chat FROM tg WHERE role = "admin";`), L = "https://dsaskarov.github.io/mod.html";
    const ex = [["🔴 <b>КРИТИЧНО · Жалобы</b> (пример)\nОплата не прошла — «списали 49 ₽, а полная версия не открылась, верните деньги»", "Ответить →"],
      ["🟠 <b>ВАЖНО · Вызов команды в чате</b> (пример)\n<b>Вася</b> в «Живой чат»: позовите модератора, тут спамят", "Ответить →"],
      ["🎮 <b>Заявки на публикацию</b> (пример, обычный приоритет)\n«Кот на орбите: Венера» — доработка с новыми уровнями", "Открыть и ответить →"]];
    for (const r of adm) for (const [t, b] of ex) await tgApi("sendMessage", { chat_id: r.chat, text: t, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: b, url: L }]] } });
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, to: adm.length }) };
  }
  // Выгрузка статистики CSV по подписанной ссылке из бота (действует 15 минут)
  if (a === "export" && method === "GET") {
    const e = Number(qs.e) || 0, t = String(qs.t || ""); await db(ctx);
    if (!(e > Date.now()) || e > Date.now() + 16 * 60e3 || t.length !== 32 || !same(t, expTok(e))) return { statusCode: 403, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Ссылка устарела — запросите новую в боте командой /stats" };
    return { statusCode: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"iigry-stat-" + new Date().toISOString().slice(0, 10) + ".csv\"", "Cache-Control": "no-store" }, body: await exportCsv() };
  }
  // Подтверждённые разрешения правообладателей (публично: компания, домен и дата — без адреса почты)
  if (a === "rights" && method === "GET") { let m = {}; try { m = JSON.parse(await cfgGet("rights") || "{}") } catch (_) {}
    const out = {}; for (const [k, v] of Object.entries(m)) out[k] = { c: v.c, d: v.d, ts: v.ts }; return reply(200, { items: out }, origin) }
  // Ключ подписи APK для сборки на GitHub: выдаётся только workflow apps.yml из ветки main этого репозитория (проверка OIDC-токена GitHub)
  if (a === "signkey" && method === "POST") { const b = parse(event) || {}, claims = await ghOidc(String(b.jwt || ""));
    if (!claims) return { statusCode: 403, body: "no" };
    await db(ctx);
    let k = null; try { k = JSON.parse(smtpDec(await cfgGet("sign_enc")) || "null") } catch (_) {}
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(k ? { p12: k.p12, pw: k.pw, alias: k.alias } : { none: true }) } }
  // Ночная резервная копия базы на Яндекс Диск (вызывает GitHub Actions по ключу; токен Диска хранится зашифрованным)
  if (a === "backup" && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    await db(ctx); const b = parse(event) || {};
    if (b.done) { await cfgSet("backup_last", JSON.stringify({ ts: Date.now(), ok: !!b.ok, size: Number(b.size) || 0 })); return { statusCode: 200, body: "{}" } }
    const SKIP = new Set(["usess", "msess", "ucode", "rl", "hits"]), out = {}, cut = [];
    for (const t of ["users", "uauth", "uprof", "ulogin", "team", "teamacc", "own", "orders", "purch", "receipts", "scores", "rate", "inbox", "msgs", "replies", "mgames", "tg", "tglink", "tgout", "statsub", "bans", "prio", "devs", "dlscan", "modlog", "mgon", "pv", "hstat", "cfg", "checks"]) {
      if (SKIP.has(t)) continue; try { const r = await q(`SELECT * FROM ${t};`); out[t] = r; if (r.length >= 1000) cut.push(t) } catch (_) {} }
    const json = JSON.stringify({ v: 1, ts: Date.now(), cut, tables: out }, (k, v) => v && typeof v === "object" && "low" in v && "high" in v ? String(v) : v);
    let tok = ""; try { tok = smtpDec(await cfgGet("ydisk_enc")) } catch (_) {}
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: tok, gz: zlib.gzipSync(json).toString("base64"), cut }) };
  }
  // Режим технических работ: включается автоматически перед обновлением сайта и выключается после
  if (a === "maint" && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    await db(ctx); const b = parse(event) || {}, on = !!b.on, min = Math.min(240, Math.max(1, Math.round(Number(b.min)) || 10));
    await cfgSet("maint", JSON.stringify(on ? { on: true, until: Date.now() + min * 60e3, text: clean(b.text, 200) } : { on: false }));
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, on }) };
  }
  // Автопроверка заявок на публикацию (GitHub Actions): выдаёт непроверенные заявки и принимает результаты
  if ((a === "checkq" || a === "checkres" || a === "checkfile") && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !/^[0-9a-f]{48}$/.test(got) || !same(got,TG_SECRET)) return {statusCode:403,body:"no"};
    await db(ctx);
    if(a==="checkfile")return responseOf("",()=>forScanner(parse(event)||{}));
    if(a==="checkq"){
      const r=await q(`SELECT i.id AS id, i.subj AS subj, i.text AS text, i.ts AS ts FROM inbox AS i LEFT JOIN checks AS c ON i.id = c.id WHERE i.kind = "publish" AND c.id IS NULL AND (i.st = "new" OR i.st = "work") ORDER BY ts LIMIT 42;`);
      return responseOf("",()=>queueUploads(r))
    }
    const b=parse(event)||{},id=clean(b.id,40);
    const it=(await q(`DECLARE $id AS Utf8; SELECT subj,kind,st FROM inbox WHERE id=$id;`,{$id:u8(id)}))[0];
    if(it?.kind!=="publish"||!["new","work"].includes(it.st)||(await q("DECLARE $id AS Utf8; SELECT id FROM checks WHERE id=$id;",{$id:u8(id)})).length)return reply(200,{ok:true,skipped:true},"");
    let checked;
    try{checked=await parseScan(b,id)}catch(e){return reply(e.authorStatus||503,{error:"Отчёт не принят."},"")}
    if(!checked)return reply(200,{ok:true,retry:true},"");
    const {verdict,res}=checked;
    await q(`DECLARE $id AS Utf8; DECLARE $v AS Utf8; DECLARE $r AS Utf8; DECLARE $ts AS Uint64; INSERT INTO checks (id, verdict, res, ts) VALUES ($id, $v, $r, $ts);`,
      {$id:u8(id),$v:u8(verdict),$r:u8(res),$ts:u64(Date.now())});
    const V = { ok: "✅ Автопроверка пройдена", warn: "⚠️ Автопроверка: есть замечания", bad: "⛔ Автопроверка: опасно, не публиковать" }[verdict];
    const lines = (Array.isArray(b.res && b.res.lines) ? b.res.lines : []).slice(0, 12).map(x => "• " + esc(String(x).slice(0, 160))).join("\n");
    if (verdict === "bad") await notifyPrio("publish", 1, "<b>" + esc(it.subj) + "</b>\n" + V + "\n" + lines, id); else await notify("pub", "<b>" + esc(it.subj) + "</b>\n" + V + "\n" + lines, id);
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true }) };
  }
  // Ретранслятор (GitHub Actions): отдаёт очередь исходящих и принимает входящие обновления бота
  if ((a === "tgpull" || a === "tgpush") && method === "POST") {
    const got = String(hd["X-Cron-Key"] || hd["x-cron-key"] || "");
    if (!TG_SECRET || !same(got.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    await db(ctx);
    if (a === "tgpush") { const ups = (parse(event) || {}).updates; let n = 0;
      for (const u of Array.isArray(ups) ? ups.slice(0, 100) : []) { try { await tgUpdate(u); n++ } catch (e) { console.error("tgpush", e && e.message) } }
      return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, n }) } }
    const rows = await q(`SELECT id, m, b FROM tgout ORDER BY id LIMIT 50;`);
    for (const r of rows) await q(`DECLARE $id AS Utf8; DELETE FROM tgout WHERE id=$id;`, { $id: TypedValues.utf8(r.id) });
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: rows.map(r => ({ m: r.m, b: JSON.parse(r.b) })) }) };
  }
  // Telegram присылает обновления бота сюда; проверяем секрет из заголовка
  if (a === "tg" && method === "POST") {
    const sec = String(hd["X-Telegram-Bot-Api-Secret-Token"] || hd["x-telegram-bot-api-secret-token"] || "");
    if (!TG_SECRET || !same(sec.padEnd(48).slice(0, 48), TG_SECRET)) return { statusCode: 403, body: "no" };
    try { await db(ctx); const u = parse(event) || {};
      await tgUpdate(u);
    } catch (e) { console.error("tg hook", e && e.message) }
    return { statusCode: 200, body: "ok" };
  }
  // Уведомления ЮKassa приходят без Origin: проверяем платёж повторным запросом в ЮKassa
  if (a === "yk" && method === "POST") {
    try { await db(ctx); const b = parse(event) || {}, pid = String((b.object && b.object.id) || "").slice(0, 64);
      if (/^[\w-]{10,64}$/.test(pid) && YK_SECRET) { const p = await yk("payments/" + encodeURIComponent(pid)), id = p && p.metadata && String(p.metadata.order || "");
        if (id && ORDER_ID.test(id)) { const o = await getOrder(id); if (o && o.pid === pid) await syncOrder(id, o) } }
      if (b.event === "refund.succeeded" && YK_SECRET) { const rid = String(b.object.id || "").slice(0, 64), rf = /^[\w-]{10,64}$/.test(rid) && await yk("refunds/" + encodeURIComponent(rid));
        if (rf && rf.status === "succeeded") { const rows = await q(`DECLARE $p AS Utf8; SELECT id FROM orders WHERE pid=$p;`, { $p: TypedValues.utf8(String(rf.payment_id || "")) });
          if (rows[0]) { await npdCancel(rows[0].id); await setSt(rows[0].id, "refunded") } } } } catch (e) { console.error("yk hook", e && e.message) }
    return { statusCode: 200, headers: { "Content-Type": "text/plain" }, body: "ok" };
  }
  if (a === "ping") return reply(200, { ok: true, publishing:true, uploads:true, ts: Date.now() }, origin);
  const horizon = a === "hzlogin" || a === "hzcheck";
  if (horizon ? (method !== "POST" || origin !== "https://minecraft.dsaproject.com") : !ORIGINS.includes(origin)) return reply(403, { error: "Запрос с чужого сайта" }, origin);
  try { try { await db(ctx) } catch (_) { await new Promise(r => setTimeout(r, 700)); await db(ctx) } } catch (e) { console.error("db", e && e.message); return reply(503, { error: "Сервер просыпается, попробуйте через минуту", detail: process.env.DEBUG === "1" ? String(e && e.message).slice(0, 300) : undefined, tok: process.env.DEBUG === "1" ? !!(ctx && ctx.token) : undefined }, origin) }

  if (horizon) return await horizonAccount(a, event, hd, origin);
  if(a==="voice"&&method==="GET")return reply(200,{prod:VOICE,price:voicePrice,lifetime:true,available:!!(YK_SECRET&&YK_SHOP)},origin);
  if(a==="published"&&method==="GET")return responseOf(origin,publicCatalogue);
  if(a==="publicFile"&&method==="POST")return responseOf(origin,async()=>{
   const b=parse(event)||{};
   if(Object.hasOwn(b,"part")){
    const now=Date.now(),key="file:"+ipOf(event,hd)+":"+Math.floor(now/3600000)%2;
    const usage=await limit(key,now,0,500);
    authorCheck(!usage.err,"Лимит скачиваний. Повторите позже.",429);
    const payload=await publicFile(b);
    await q("DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $n AS Uint64; UPSERT INTO rl (ip,ts,cnt) VALUES ($ip,$ts,$n);",{$ip:u8(key),$ts:u64(now),$n:u64(usage.cnt+1)});
    return payload
   }
   return publicFile(b)
  });
  if(a==="creators"&&method==="GET")return await studioAPI(qs,null,false,origin,true);
  if (a === "news" && method === "GET") return reply(200,await newsFeed(),origin);
  if (a === "status" && method === "GET") { let m = {}; try { m = JSON.parse(await cfgGet("maint") || "{}") } catch (_) {}
    const on = !!(m.on && m.until > Date.now()); return reply(200, { maint: on, until: on ? m.until : 0, text: on ? m.text || "" : "" }, origin) }
  if (a === "cfg" && method === "GET") return reply(200, { captcha: CAP_SECRET ? CAP_KEY : "" }, origin);
  if (a === "pass" && method === "POST") {
    const b = parse(event); if (!b) return reply(400, { error: "Неверный запрос" }, origin);
    if (!CAP_SECRET) return reply(200, { pass: "" }, origin);
    if (!(await captchaOk(b.token, rawIp(event, hd)))) return reply(403, { error: "Проверка не пройдена. Попробуйте ещё раз." }, origin);
    const exp = Date.now() + 12 * 3600e3, e20 = Date.now() + 20 * 60e3; return reply(200, { pass: exp + "." + sign(ipOf(event, hd), exp) + "." + e20 + "." + sign("any", e20), exp }, origin);
  }

  if (a === "list" && method === "GET") {
    const room = String(qs.room || ""); if (!ROOMS[room]) return reply(400, { error: "Нет такой комнаты" }, origin);
    const since = Math.max(0, Math.min(Number(qs.since) || 0, Date.now()));
    const rows = await q(`DECLARE $r AS Utf8; DECLARE $s AS Uint64; SELECT ts, id, n, t FROM msgs WHERE room=$r AND ts>$s ORDER BY ts DESC LIMIT 60;`,
      { $r: TypedValues.utf8(room), $s: TypedValues.uint64(since) });
    return reply(200, { items: rows.map(r => ({ ts: num(r.ts), id: r.id, n: r.n, t: r.t })).reverse() }, origin);
  }

  if (a === "post" && method === "POST") {
    const b = parse(event); if (!b) return reply(400, { error: "Неверный запрос" }, origin);
    const room = String(b.room || ""); if (!ROOMS[room]) return reply(400, { error: "Нет такой комнаты" }, origin);
    if (room !== "test" && !passOk(b.pass, ipOf(event, hd))) return reply(401, NEED, origin);
    if (b.hp) return reply(200, { ok: true }, origin);                       // поле-ловушка для ботов: делаем вид, что всё хорошо
    if (!(Number(b.ms) >= 2500)) return reply(429, { error: "Слишком быстро. Похоже на робота — попробуйте ещё раз." }, origin);
    const t = clean(b.t, ROOMS[room]);
    if (!t) return reply(400, { error: "Напишите что-нибудь." }, origin);
    if (BAD.test(t)) return reply(400, { error: "Сообщение не прошло фильтр: мат, реклама или запрещённая тема." }, origin);
    if (LINK.test(t)) return reply(400, { error: "Ссылки в сообщениях запрещены — так меньше спама." }, origin);
    if (/(.)\1{7,}/.test(t) || /[A-ZА-ЯЁ]{20,}/.test(t)) return reply(400, { error: "Похоже на флуд. Попробуйте спокойнее." }, origin);
    const now = Date.now(), ip = ipOf(event, hd), nk = await nickFor(b, ip); if (nk.err) return reply(400, { error: nk.err }, origin); const n = nk.n;
    const ban = await q(`DECLARE $ip AS Utf8; SELECT until FROM bans WHERE ip=$ip;`, { $ip: TypedValues.utf8(ip) });
    if (ban[0] && num(ban[0].until) > now) return reply(403, { error: "Модератор временно ограничил отправку сообщений с вашего адреса." }, origin);
    const lim = await limit(ip, now, 8000, 40); if (lim.err) return reply(429, { error: lim.err }, origin); const cnt = lim.cnt;
    const id = crypto.randomBytes(6).toString("hex");
    await q(`DECLARE $r AS Utf8; DECLARE $ts AS Uint64; DECLARE $id AS Utf8; DECLARE $n AS Utf8; DECLARE $t AS Utf8; DECLARE $ip AS Utf8; DECLARE $c AS Uint64;
      UPSERT INTO msgs (room, ts, id, n, t, ip) VALUES ($r, $ts, $id, $n, $t, $ip);
      UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`,
      { $r: TypedValues.utf8(room), $ts: TypedValues.uint64(now), $id: TypedValues.utf8(id), $n: TypedValues.utf8(n), $t: TypedValues.utf8(t), $ip: TypedValues.utf8(ip), $c: TypedValues.uint64(cnt + 1) });
    const RN = { live: "Живой чат", "talk-site": "Обсуждения: сайт", "talk-industry": "Обсуждения: индустрия", "talk-wishes": "Обсуждения: пожелания" };
    if (room !== "test" && !nk.team && CALL.test(t)) { const pr = prioOf("call", t); const cid = "c~" + room + "~" + now + "~" + id;
      await q(`DECLARE $id AS Utf8; DECLARE $k AS Utf8; DECLARE $s AS Utf8; DECLARE $t AS Utf8; DECLARE $st AS Utf8; DECLARE $e AS Utf8; DECLARE $ts AS Uint64;
        UPSERT INTO inbox (id, kind, subj, text, contact, st, who, note, ts) VALUES ($id, $k, $s, $t, $e, $st, $e, $e, $ts);`,
        { $id: TypedValues.utf8(cid), $k: TypedValues.utf8("call"), $s: TypedValues.utf8(n + " в «" + RN[room] + "»"), $t: TypedValues.utf8(t), $st: TypedValues.utf8("new"), $e: TypedValues.utf8(""), $ts: TypedValues.uint64(now) });
      await notifyPrio("call", pr, "<b>" + esc(n) + "</b> в «" + RN[room] + "»: " + esc(t.slice(0, 300)), cid, "chat") }
    if (room !== "test") await notify("chat", "<b>" + esc(n) + "</b> в «" + ({ live: "Живой чат", "talk-site": "Обсуждения: сайт", "talk-industry": "Обсуждения: индустрия", "talk-wishes": "Обсуждения: пожелания" })[room] + "»: " + esc(t.slice(0, 300)), null, nk.team);
    return reply(200, { ok: true, item: { ts: now, id, n, t } }, origin);
  }
  if (a === "top" && method === "GET") {
    const g = GAMES[qs.game]; if (!g) return reply(400, { error: "Нет такой игры" }, origin);
    const rows = await q(`DECLARE $g AS Utf8; SELECT n, v, ts FROM scores WHERE game=$g ORDER BY v ${g.asc ? "ASC" : "DESC"}, ts ASC LIMIT 10;`, { $g: TypedValues.utf8(qs.game) });
    return reply(200, { asc: g.asc, items: rows.map(r => ({ n: r.n, v: num(r.v), ts: num(r.ts) })) }, origin);
  }

  if (a === "score" && method === "POST") {
    const b = parse(event); if (!b) return reply(400, { error: "Неверный запрос" }, origin);
    const g = GAMES[b.game]; if (!g) return reply(400, { error: "Нет такой игры" }, origin);
    if (b.game !== "test" && !passOk(b.pass, ipOf(event, hd))) return reply(401, NEED, origin);
    const v = Math.round(Number(b.v));
    if (!Number.isFinite(v) || v < g.min || v > g.max) return reply(400, { error: "Такой результат не принимается." }, origin);
    if (!(Number(b.ms) >= g.minMs(v))) return reply(400, { error: "Результат пришёл слишком быстро — похоже на подделку." }, origin);
    const ip = ipOf(event, hd), nf = await nickFor(Object.assign({}, b, { k: "" }), ip); if (nf.err) return reply(400, { error: nf.err }, origin); const n = nf.n, nk = n.toLowerCase(), now = Date.now();
    const lim = await limit("s:" + ip, now, 5000, 60); if (lim.err) return reply(429, { error: lim.err }, origin);
    const old = await q(`DECLARE $g AS Utf8; DECLARE $k AS Utf8; SELECT v FROM scores WHERE game=$g AND nk=$k;`, { $g: TypedValues.utf8(b.game), $k: TypedValues.utf8(nk) });
    const prev = old[0] ? num(old[0].v) : null, better = prev === null || (g.asc ? v < prev : v > prev);
    const P = { $ip: TypedValues.utf8("s:" + ip), $ts: TypedValues.uint64(now), $c: TypedValues.uint64(lim.cnt + 1) };
    if (better) await q(`DECLARE $g AS Utf8; DECLARE $k AS Utf8; DECLARE $n AS Utf8; DECLARE $v AS Uint64; DECLARE $ts AS Uint64; DECLARE $ip AS Utf8; DECLARE $c AS Uint64;
      UPSERT INTO scores (game, nk, n, v, ts) VALUES ($g, $k, $n, $v, $ts); UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`,
      Object.assign({ $g: TypedValues.utf8(b.game), $k: TypedValues.utf8(nk), $n: TypedValues.utf8(n), $v: TypedValues.uint64(v) }, P));
    else await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, P);
    return reply(200, { ok: true, best: better ? v : prev, improved: better, n }, origin);
  }
  // Счётчик посещений: анонимный номер устройства из браузера (на сервере — только его отпечаток), без cookie и слежки
  if (a === "hit" && method === "POST") {
    const b = parse(event) || {}, raw = String(b.d || ""); if (!/^[0-9a-f]{32}$/.test(raw)) return reply(400, { error: "bad" }, origin);
    const ua = String(hd["User-Agent"] || hd["user-agent"] || ""); if (!ua || /bot|crawl|spider|headless|preview|monitor|curl|python|wget/i.test(ua)) return reply(200, { ok: true }, origin);
    const dev = crypto.createHash("sha256").update(salt + "|dev|" + raw).digest("hex").slice(0, 32), day = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const cur = await q(`DECLARE $d AS Utf8; DECLARE $v AS Utf8; SELECT views FROM hits WHERE day=$d AND dev=$v;`, { $d: TypedValues.utf8(day), $v: TypedValues.utf8(dev) });
    if (cur[0] && num(cur[0].views) >= 300) return reply(200, { ok: true }, origin);
    const gp = /^\/games\/([a-z0-9-]{1,30})\.html$/.exec(String(b.p || "")); if (gp) await countPv(dev, "g:" + gp[1]);
    let isnew = 0; if (!cur[0]) { const k = await q(`DECLARE $v AS Utf8; SELECT first FROM devs WHERE dev=$v;`, { $v: TypedValues.utf8(dev) });
      if (!k[0]) { isnew = 1; await q(`DECLARE $v AS Utf8; DECLARE $f AS Utf8; UPSERT INTO devs (dev, first) VALUES ($v, $f);`, { $v: TypedValues.utf8(dev), $f: TypedValues.utf8(day) }) } }
    if (cur[0]) await q(`DECLARE $d AS Utf8; DECLARE $v AS Utf8; UPDATE hits SET views = views + 1u WHERE day=$d AND dev=$v;`, { $d: TypedValues.utf8(day), $v: TypedValues.utf8(dev) });
    else await q(`DECLARE $d AS Utf8; DECLARE $v AS Utf8; DECLARE $n AS Uint64; UPSERT INTO hits (day, dev, views, isnew) VALUES ($d, $v, 1u, $n);`, { $d: TypedValues.utf8(day), $v: TypedValues.utf8(dev), $n: TypedValues.uint64(isnew) });
    await visitPing(b, ua, isnew, cur[0] ? num(cur[0].views) + 1 : 1);
    try { const hr = new Date(Date.now() + 3 * 3600e3).getUTCHours(), path = String(b.p || "/").slice(0, 60).replace(/[^\w\/.\-]/g, "") || "/";
      let ref = "direct"; try { const h = new URL(String(b.r || "")).hostname.replace(/^www\./, ""); if (h && !/dsaskarov\.github\.io$/.test(h)) ref = h.slice(0, 60) } catch (_) {}
      const dv = /iPhone|Android.+Mobile|Mobile/i.test(ua) ? "phone" : /iPad|Tablet|Android/i.test(ua) ? "tablet" : "pc";
      const ks = ["h:" + hr, "d:" + dv, "r:" + ref, "p:" + path, isnew ? "v:new" : cur[0] ? "v:repeat" : "v:back"];
      // сначала читаем текущие счётчики, потом записываем (YDB не разрешает читать таблицу после записи в одном запросе)
      const P = Object.assign({ $d: TypedValues.utf8(day) }, Object.fromEntries(ks.map((k, i) => ["$k" + i, TypedValues.utf8(k)]))), D = ks.map((_, i) => `DECLARE $k${i} AS Utf8;`).join(" ") + " DECLARE $d AS Utf8; ";
      const cur2 = Object.fromEntries((await q(D + `SELECT k, cnt FROM hstat WHERE day = $d AND (` + ks.map((_, i) => `k = $k${i}`).join(" OR ") + `);`, P)).map(x => [x.k, num(x.cnt)]));
      ks.forEach((k, i) => P["$c" + i] = TypedValues.uint64((cur2[k] || 0) + 1));
      await q(D + ks.map((_, i) => `DECLARE $c${i} AS Uint64;`).join(" ") + " UPSERT INTO hstat (day, k, cnt) VALUES " + ks.map((_, i) => `($d, $k${i}, $c${i})`).join(", ") + ";", P) } catch (e) { console.error("hstat", e && e.message) }
    return reply(200, { ok: true }, origin);
  }
  if (a === "ticket" && method === "GET") {
    const id = String(qs.id || ""); if (!/^[0-9a-z]{8,20}$/.test(id)) return reply(400, { error: "Неверный номер обращения" }, origin);
    const r = await q(`DECLARE $id AS Utf8; SELECT kind, st FROM inbox WHERE id=$id;`, { $id: TypedValues.utf8(id) }); if (!r[0] || r[0].kind === "call") return reply(404, { error: "Обращение не найдено" }, origin);
    const rp = await q(`DECLARE $id AS Utf8; SELECT ts, by, text FROM replies WHERE id=$id ORDER BY ts;`, { $id: TypedValues.utf8(id) });
    const ck = (await q(`DECLARE $id AS Utf8; SELECT verdict, res FROM checks WHERE id=$id;`, { $id: TypedValues.utf8(id) }))[0]; let cl = []; try { cl = ck ? (JSON.parse(ck.res).lines || []).filter(l => !/журнал/i.test(l)) : [] } catch (_) {}
    return reply(200, { check: ck ? { verdict: ck.verdict, lines: cl } : null, kind: KINDS[r[0].kind], st: QST[r[0].st] || r[0].st, replies: rp.map(x => ({ ts: num(x.ts), by: x.by, text: x.text })) }, origin);
  }
  // Быстрая проверка ссылки для мастера публикации: открывается ли, HTTPS, что внутри. Защита от обращений к внутренним адресам.
  if (a === "probe" && method === "POST") {
    const b = parse(event) || {}, now = Date.now(), ip = ipOf(event, hd);
    const lim = await limit("p:" + ip, now, 1500, 60); if (lim.err) return reply(429, { error: lim.err }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: TypedValues.utf8("p:" + ip), $ts: TypedValues.uint64(now), $c: TypedValues.uint64(lim.cnt + 1) });
    const issues = [], privIp = a => net.isIPv4(a) ? /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a) : /^(::1|fc|fd|fe80|::ffff:(10|127|169\.254|192\.168)\.)/i.test(a) || a === "::";
    let u = String(b.url || "").trim().slice(0, 400), res = null, hops = 0;
    try { while (hops++ < 5) { const x = new URL(u); if (x.protocol !== "https:") return reply(200, { ok: false, issues: ["Ссылка должна начинаться с https://"] }, origin);
        if (x.username || x.password || /^(localhost|.*\.local|.*\.internal|metadata.*)$/i.test(x.hostname) || net.isIP(x.hostname)) return reply(200, { ok: false, issues: ["Такой адрес не подходит — нужна обычная публичная ссылка"] }, origin);
        const addrs = await dns.lookup(x.hostname, { all: true }); if (!addrs.length || addrs.some(r => privIp(r.address))) return reply(200, { ok: false, issues: ["Адрес не найден или недоступен из интернета"] }, origin);
        res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(9000), headers: { "User-Agent": "Mozilla/5.0 (IIgry link check)" } });
        if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { const nx = new URL(res.headers.get("location"), u).href; if (new URL(nx).hostname !== x.hostname) issues.push("Перенаправляет на другой сайт: " + new URL(nx).hostname); u = nx; continue }
        break } } catch (e) { return reply(200, { ok: false, issues: ["Ссылка не открывается: " + String(e && e.message || e).slice(0, 80)] }, origin) }
    if (!res) return reply(200, { ok: false, issues: ["Слишком много перенаправлений"] }, origin);
    const ct = res.headers.get("content-type") || "", cd = res.headers.get("content-disposition") || "", len = +res.headers.get("content-length") || 0;
    try { res.body && res.body.cancel() } catch (_) {}
    if (res.status >= 400) return reply(200, { ok: false, status: res.status, issues: issues.concat("Сайт ответил ошибкой " + res.status + " — проверьте, открыт ли доступ всем") }, origin);
    const kind = /text\/html/.test(ct) && !/attachment/i.test(cd) ? "page" : "file", host = new URL(u).hostname;
    if (/^(bit\.ly|tinyurl\.com|clck\.ru|goo\.su|t\.co|cutt\.ly|is\.gd|vk\.cc|u\.to)$/i.test(host)) issues.push("Сокращённая ссылка — дайте прямую");
    if (kind === "file" && /\.(exe|scr|bat|cmd|msi|vbs|ps1|jar|apk|dll|hta)(\?|$)/i.test(new URL(u).pathname)) issues.push("Исполняемый файл — модератор проверит его вручную в песочнице");
    return reply(200, { ok: !issues.some(i => /Сокращённая/.test(i)), kind, status: res.status, host, size: len, final: u, issues }, origin);
  }
  if (a === "google" && method === "POST") return await googleAccount(parse(event)||{},origin,ipOf(event,hd));
  if (a === "ulogin" && method === "POST") { const now = Date.now(), ip = ipOf(event, hd), lim = await limit("L:" + ip, now, 2000, 30); if (lim.err) return reply(429, { error: lim.err }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("L:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
    const code = crypto.randomBytes(12).toString("hex"), poll = crypto.randomBytes(24).toString("base64url");
    await q(`DECLARE $c AS Utf8; DECLARE $p AS Utf8; DECLARE $s AS Utf8; DECLARE $u AS Utf8; DECLARE $e AS Uint64; UPSERT INTO ulogin (code, ph, st, uid, exp) VALUES ($c, $p, $s, $u, $e);`,
      { $c: u8(code), $p: u8(Hs("p|" + poll)), $s: u8("wait"), $u: u8(""), $e: u64(now + 10 * 60e3) });
    return reply(200, { code, poll, link: "https://t.me/iigry_bot?start=in_" + code }, origin) }
  if (a === "ucheck" && method === "POST") { const b = parse(event) || {}, code = String(b.code || ""), poll = String(b.poll || "");
    if (!/^[0-9a-f]{24}$/.test(code)) return reply(400, { error: "bad" }, origin);
    const l = (await q(`DECLARE $c AS Utf8; SELECT ph, st, uid, exp FROM ulogin WHERE code=$c;`, { $c: u8(code) }))[0];
    if (!l || num(l.exp) < Date.now()) return reply(200, { st: "gone" }, origin);
    if (!same(l.ph, Hs("p|" + poll))) return reply(403, { error: "Чужая ссылка для входа" }, origin);
    if (l.st === "wait") return reply(200, { st: "wait" }, origin);
    await q(`DECLARE $c AS Utf8; DELETE FROM ulogin WHERE code=$c;`, { $c: u8(code) });
    if (l.st !== "ok") return reply(200, { st: "no" }, origin);
    const tok = crypto.randomBytes(32).toString("base64url");
    await q(`DECLARE $h AS Utf8; DECLARE $u AS Utf8; DECLARE $e AS Uint64; UPSERT INTO usess (h, uid, exp) VALUES ($h, $u, $e);`, { $h: u8(Hs("s|" + tok)), $u: u8(l.uid), $e: u64(Date.now() + 30 * 864e5) });
    return reply(200, { st: "ok", token: tok }, origin) }
  if ((a === "elogin" || a === "plogin") && method === "POST") { const b = parse(event) || {}, now = Date.now(), ip = ipOf(event, hd);
    if (!passOk(b.pass, ip)) return reply(401, NEED, origin);
    const lim = await limit("C:" + ip, now, 20000, 10); if (lim.err) return reply(429, { error: lim.err }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("C:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
    if (a === "elogin") { const e = normEmail(b.email); if (!EMAIL_RE.test(e)) return reply(400, { error: "Проверьте адрес почты" }, origin);
      if (!(await smtpPass())) return reply(503, { error: "Вход по почте включится в ближайшие дни. Пока войдите через Telegram." }, origin);
      const c = await codeMake("e:" + e); if (c.err) return reply(429, { error: c.err }, origin);
      if (!(await sendMail(e, "Код входа на «ИИгры онлайн»: " + c.code, "Ваш код для входа: " + c.code + "\nОн действует 10 минут. Никому его не сообщайте — даже команде сайта."))) return reply(502, { error: "Не получилось отправить письмо — попробуйте позже или войдите через Telegram." }, origin);
      return reply(200, { ok: true }, origin) }
    const ph = normPhone(b.phone); if (!ph) return reply(400, { error: "Проверьте номер: например, +7 900 123-45-67" }, origin);
    const au = await authOf("p:" + ph), u = au && (await q(`DECLARE $u AS Utf8; SELECT chat FROM users WHERE uid=$u;`, { $u: u8(au.uid) }))[0];
    if (u && u.chat) { const c = await codeMake("p:" + ph); if (c.err) return reply(429, { error: c.err }, origin);
      await tgApi("sendMessage", { chat_id: u.chat, parse_mode: "HTML", text: "🔐 Код для входа на сайт по номеру телефона: <b>" + c.code + "</b>\nДействует 10 минут. Никому его не сообщайте. Если это не вы — просто ничего не делайте." }) }
    return reply(200, { ok: true, note: "Если этот номер привязан к аккаунту, код придёт в Telegram-бот @iigry_bot. Номер привязывается в кабинете — через бота, это бесплатно (без платных SMS)." }, origin) }
  if ((a === "echeck" || a === "pcheck") && method === "POST") { const b = parse(event) || {}, k = a === "echeck" ? "e:" + normEmail(b.email) : "p:" + normPhone(b.phone);
    if (k.length < 5) return reply(400, { error: "bad" }, origin);
    const r = await codeCheck(k, b.code); if (r.err) return reply(400, { error: r.err }, origin);
    let au = await authOf(k), uid = au && au.uid;
    if (!uid) { if (a === "pcheck") return reply(400, { error: "Номер не привязан" }, origin); uid = (await newUser("")).uid;
      await q(`DECLARE $k AS Utf8; DECLARE $u AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO uauth (k, uid, ts) VALUES ($k, $u, $ts);`, { $k: u8(k), $u: u8(uid), $ts: u64(Date.now()) }) }
    return reply(200, { st: "ok", token: await newSession(uid) }, origin) }
  if (a === "profile" && method === "GET") { const n = clean(qs.nick, 30).toLowerCase(); if (n.length < 2) return reply(400, { error: "bad" }, origin);
    const u = (await q(`SELECT uid, nick, ts FROM users;`)).find(x => String(x.nick || "").toLowerCase() === n && !/^Автор-/.test(x.nick)); if (!u) return reply(404, { error: "Автор не найден" }, origin);
    const p = await profOf(u.uid) || profClean({}), pub = { nick: u.nick, since: num(u.ts), av: p.av, avatar: validAvatarJPEG(p.avatar) ? p.avatar : "", bg: p.bg, about: p.about, hob: p.hob, genres: p.genres, role: ROLE[p.role] || "", link: p.link, c: {} };
    if (p.show.age) pub.age = p.age; if (p.show.city) pub.city = p.city; ["phone", "email", "tg", "vk", "other"].forEach(k => { if (p.show[k] && p.c[k]) pub.c[k] = p.c[k] });
    const own = await q(`DECLARE $u AS Utf8; SELECT pid, title FROM own WHERE uid=$u;`, { $u: u8(u.uid) }); pub.projects = own.filter(o => o.pid).map(o => ({ pid: o.pid, title: String(o.title || "").replace(/^Новый проект: /, "") }));
    return reply(200, pub, origin) }
  if (a === "u" && method === "POST") { const b = parse(event) || {}, op = String(b.op || ""), u = await userOf(b.token);
    if (!u) return reply(401, { error: "Войдите заново", need: "login" }, origin);
    if(op==="projectUpload")return responseOf(origin,()=>packageAction(b,u));
    if(op==="creators")return await studioAPI(b,u,false,origin);
    if (op === "me") { const tm = await teamOfUser(u), adm = !!(tm && tm.role === "admin") || await isAdminChat(u.chat); return reply(200, { user: { nick: u.nick, since: num(u.ts), named: !/^Автор-/.test(u.nick) }, admin: adm, team: tm ? { name: tm.name, role: tm.role, title: ROLES[tm.role].t, perms: ROLES[tm.role].p } : null, projects: await myProjects(u.uid, adm) }, origin) }
    if (op === "nick") { const n = clean(b.nick, 30).replace(/^@/, ""), tm = await teamOfUser(u); if (tm ? (n.length < 2 || BAD.test(n) || LINK.test(n) || /^Автор-/i.test(n)) : nickBad(n)) return reply(400, { error: "Ник от 2 до 30 знаков, без ссылок и служебных слов" }, origin);
      if (!(await nickFree(n, u.uid))) return reply(400, { error: "Такой ник уже занят" }, origin);
      await q(`DECLARE $u AS Utf8; DECLARE $n AS Utf8; UPDATE users SET nick=$n WHERE uid=$u;`, { $u: u8(u.uid), $n: u8(n) }); return reply(200, { ok: true, nick: n }, origin) }
    if (op === "prof") { if (b.set) { const p = profClean(b.set);
      if (b.set.avatar && !p.avatar) return reply(400, { error: "Не удалось сохранить аватар. Выберите другое изображение." }, origin);
      // Older clients have no avatar field. Only a deliberate empty string removes a picture.
      if (b.set.avatar == null) {
        const prev = await profOf(u.uid);
        if (prev && validAvatarJPEG(prev.avatar)) p.avatar = prev.avatar;
      }
      await q(`DECLARE $u AS Utf8; DECLARE $j AS Utf8; UPSERT INTO uprof (uid, j) VALUES ($u, $j);`, { $u: u8(u.uid), $j: u8(JSON.stringify(p)) }); return reply(200, { ok: true, prof: p }, origin) }
      return reply(200, { prof: await profOf(u.uid) || profClean({}) }, origin) }
    if (op === "ways") { const ks = await authsOf(u.uid); return reply(200, { tg: !!u.chat, email: ks.filter(k => k.startsWith("e:")).map(mask), phone: ks.filter(k => k.startsWith("p:")).map(mask), keys: ks.filter(k => !k.startsWith("t:")).map(k => ({ id: Hs("k|" + k).slice(0, 16), t: k[0], m: mask(k) })) }, origin) }
    if (op === "whoami") return reply(200, { nick: u.nick, named: !/^Автор-/.test(u.nick) }, origin);
    if (op==="voiceStatus"||op==="voiceBuy")return voiceAccess(b,u,origin,ipOf(event,hd));
    if (op === "purch") { // мои покупки: привязать оплаченные в этом браузере заказы и вернуть список
      for (const c of (Array.isArray(b.claim) ? b.claim : []).slice(0, 20)) { const id = String(c && c.id || ""); if (!ORDER_ID.test(id)) continue;
        const o = await syncOrder(id, await getOrder(id)); if (!o || o.prod===VOICE || o.st !== "succeeded" || !PRODUCTS[o.prod]) continue;
        if ((await q(`DECLARE $id AS Utf8; SELECT uid FROM purch WHERE id=$id;`, { $id: u8(id) })).some(x => x.uid !== u.uid)) continue;
        await q(`DECLARE $u AS Utf8; DECLARE $id AS Utf8; DECLARE $p AS Utf8; DECLARE $t AS Uint64; UPSERT INTO purch (uid, id, prod, ts) VALUES ($u, $id, $p, $t);`, { $u: u8(u.uid), $id: u8(id), $p: u8(o.prod), $t: u64(Date.now()) }) }
      const out = []; for (const x of await q(`DECLARE $u AS Utf8; SELECT id, prod, ts FROM purch WHERE uid=$u;`, { $u: u8(u.uid) })) {
        let o = await getOrder(x.id); if (o && o.st === "pending") o = await syncOrder(x.id, o); if (!o || o.prod!==x.prod || o.st !== "succeeded" || !PRODUCTS[x.prod]) continue;
        out.push({ id: x.id, prod: x.prod, title: PRODUCTS[x.prod].title, game: PRODUCTS[x.prod].game, lic: x.prod===VOICE?undefined:licOf(x.id, x.prod), ts: num(x.ts) }) }
      return reply(200, { items: out }, origin) }
    if (op === "linkemail") { const e = normEmail(b.email); if (!EMAIL_RE.test(e)) return reply(400, { error: "Проверьте адрес почты" }, origin);
      if (!(await smtpPass())) return reply(503, { error: "Привязка почты включится в ближайшие дни." }, origin);
      if ((await authsOf(u.uid)).filter(k => k.startsWith("e:")).length >= 2) return reply(400, { error: "К аккаунту можно привязать не больше двух почт. Отвяжите одну, чтобы добавить другую." }, origin);
      const au = await authOf("e:" + e); if (au) return reply(400, { error: au.uid === u.uid ? "Эта почта уже привязана" : "Эта почта уже привязана к другому аккаунту" }, origin);
      const c = await codeMake("le:" + u.uid + ":" + e, u.uid); if (c.err) return reply(429, { error: c.err }, origin);
      if (!(await sendMail(e, "Код привязки почты: " + c.code, "Код, чтобы привязать эту почту к аккаунту «" + u.nick + "»: " + c.code + "\nДействует 10 минут."))) return reply(502, { error: "Не получилось отправить письмо" }, origin);
      return reply(200, { ok: true }, origin) }
    if (op === "linkemail2") { const e = normEmail(b.email), r = await codeCheck("le:" + u.uid + ":" + e, b.code); if (r.err) return reply(400, { error: r.err }, origin);
      if ((await authsOf(u.uid)).filter(k => k.startsWith("e:")).length >= 2) return reply(400, { error: "К аккаунту можно привязать не больше двух почт. Отвяжите одну, чтобы добавить другую." }, origin);
      if (await authOf("e:" + e)) return reply(400, { error: "Эта почта уже привязана" }, origin);
      await q(`DECLARE $k AS Utf8; DECLARE $u AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO uauth (k, uid, ts) VALUES ($k, $u, $ts);`, { $k: u8("e:" + e), $u: u8(u.uid), $ts: u64(Date.now()) }); return reply(200, { ok: true }, origin) }
    if (op === "linktg") { if (u.chat) return reply(400, { error: "Telegram уже привязан" }, origin);
      const code = crypto.randomBytes(12).toString("hex"), poll = crypto.randomBytes(24).toString("base64url");
      await q(`DECLARE $c AS Utf8; DECLARE $p AS Utf8; DECLARE $s AS Utf8; DECLARE $u AS Utf8; DECLARE $e AS Uint64; UPSERT INTO ulogin (code, ph, st, uid, exp) VALUES ($c, $p, $s, $u, $e);`,
        { $c: u8(code), $p: u8(Hs("p|" + poll)), $s: u8("wait"), $u: u8(u.uid), $e: u64(Date.now() + 10 * 60e3) });
      return reply(200, { code, poll, link: "https://t.me/iigry_bot?start=in_" + code }, origin) }
    if (op === "unlink") { const ks = await authsOf(u.uid), ways = ks.length + (u.chat ? 1 : 0), id = String(b.id || "");
      if (ways < 2) return reply(400, { error: "Это единственный способ входа — сначала привяжите другой" }, origin);
      if (id === "tg") { await q(`DECLARE $u AS Utf8; DECLARE $c AS Utf8; UPDATE users SET chat=$c WHERE uid=$u;`, { $u: u8(u.uid), $c: u8("") }); return reply(200, { ok: true }, origin) }
      const k = ks.find(x => Hs("k|" + x).slice(0, 16) === id); if (!k) return reply(404, { error: "Не найдено" }, origin);
      await q(`DECLARE $k AS Utf8; DELETE FROM uauth WHERE k=$k;`, { $k: u8(k) }); return reply(200, { ok: true }, origin) }
    if (op === "games") { const r = await q(`DECLARE $u AS Utf8; SELECT gid, j, ts FROM mgames WHERE uid=$u;`, { $u: u8(u.uid) });
      return reply(200, { games: r.map(x => ({ id: x.gid, ts: num(x.ts), cfg: (() => { try { return JSON.parse(x.j) } catch (_) { return null } })() })).filter(x => x.cfg) }, origin) }
    if (op === "gsave") { const gid = String(b.gid || ""), j = JSON.stringify(b.cfg || null); if (!/^[a-z0-9]{6,20}$/.test(gid) || !b.cfg || typeof b.cfg !== "object" || j.length > 40000) return reply(400, { error: "Игра слишком большая или повреждена" }, origin);
      const n = (await q(`DECLARE $u AS Utf8; SELECT gid FROM mgames WHERE uid=$u;`, { $u: u8(u.uid) })); if (n.length >= 50 && !n.some(x => x.gid === gid)) return reply(400, { error: "В аккаунте уже 50 игр — удалите ненужные" }, origin);
      const ts = Math.min(Date.now(), Math.max(0, Math.round(Number(b.ts)) || Date.now()));
      await q(`DECLARE $u AS Utf8; DECLARE $g AS Utf8; DECLARE $j AS Utf8; DECLARE $t AS Uint64; UPSERT INTO mgames (uid, gid, j, ts) VALUES ($u, $g, $j, $t);`, { $u: u8(u.uid), $g: u8(gid), $j: u8(j), $t: u64(ts) }); return reply(200, { ok: true }, origin) }
    if (op === "gdel") { const gid = String(b.gid || ""); if (!/^[a-z0-9]{6,20}$/.test(gid)) return reply(400, { error: "bad" }, origin);
      await q(`DECLARE $u AS Utf8; DECLARE $g AS Utf8; DELETE FROM mgames WHERE uid=$u AND gid=$g;`, { $u: u8(u.uid), $g: u8(gid) }); return reply(200, { ok: true }, origin) }
    if (op === "out") { await q(`DECLARE $h AS Utf8; DELETE FROM usess WHERE h=$h;`, { $h: u8(Hs("s|" + b.token)) }); return reply(200, { ok: true }, origin) }
    if (op === "delete") { try{await studioForget(u.uid)}catch(e){if(e.authorStatus)return reply(e.authorStatus,{error:e.message},origin);throw e} const ss = await q(`DECLARE $u AS Utf8; SELECT h FROM usess WHERE uid=$u;`, { $u: u8(u.uid) });
      for (const x of ss) await q(`DECLARE $h AS Utf8; DELETE FROM usess WHERE h=$h;`, { $h: u8(x.h) });
      for (const k of await authsOf(u.uid)) await q(`DECLARE $k AS Utf8; DELETE FROM uauth WHERE k=$k;`, { $k: u8(k) });
      await q(`DECLARE $u AS Utf8; DELETE FROM mgames WHERE uid=$u; DELETE FROM uprof WHERE uid=$u; DELETE FROM users WHERE uid=$u;`, { $u: u8(u.uid) }); return reply(200, { ok: true }, origin) }
    return reply(400, { error: "bad" }, origin) }
  // Мини-игра на время технических работ: общая копилка звёзд, кто сейчас на сайте и короткие реакции
  if (a === "dlcheck" && method === "POST") { const b = parse(event) || {}, url = String(b.url || "").trim(), pid = clean(b.pid, 40), au = clean(b.author, 40);
    if (!/^https:\/\/[^\s"'<>`]{4,490}$/i.test(url)) return reply(400, { error: "Некорректная ссылка на файл" }, origin);
    const now = Date.now(), h = crypto.createHash("sha256").update(url).digest("hex").slice(0, 32);
    let row = (await q(`DECLARE $h AS Utf8; SELECT st, why, ts FROM dlscan WHERE h=$h;`, { $h: u8(h) }))[0];
    const fresh = row && (row.st === "bad" || row.st === "ok" || (row.st === "clean" && num(row.ts) > now - 7 * 864e5));
    if (!fresh) { const ip = ipOf(event, hd), lim = await limit("dl:" + ip, now, 0, 30); if (lim.err) return reply(429, { error: "Слишком много проверок — подождите минуту." }, origin);
      await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("dl:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
      const r = await scanUrl(url); row = { st: r.st, why: r.why, ts: now };
      await q(`DECLARE $h AS Utf8; DECLARE $url AS Utf8; DECLARE $st AS Utf8; DECLARE $why AS Utf8; DECLARE $au AS Utf8; DECLARE $pid AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO dlscan (h, url, st, why, au, pid, ts) VALUES ($h, $url, $st, $why, $au, $pid, $ts);`, { $h: u8(h), $url: u8(url), $st: u8(r.st), $why: u8(r.why), $au: u8(au), $pid: u8(pid), $ts: u64(now) });
      if (r.st === "bad" && TG) for (const c of await adminChats()) await tgApi("sendMessage", { chat_id: c, parse_mode: "HTML", disable_web_page_preview: true,
        text: "🦠 <b>Заблокировано скачивание</b>\nПроект: " + esc(pid || "—") + " · автор: @" + esc(au || "—") + "\nСсылка: <code>" + esc(url.slice(0, 300)) + "</code>\n" + esc(r.why),
        reply_markup: { inline_keyboard: [[{ text: "🚫 Забанить автора", callback_data: "UB:" + h }], [{ text: "✅ Ложная тревога — разрешить", callback_data: "UA:" + h }]] } }).catch(() => {}) }
    if (row.st === "bad") return reply(200, { ok: false, error: "Скачивание заблокировано: антивирусы нашли угрозу в этом файле. Команда уже проверяет." }, origin);
    if (row.st === "pending") return reply(200, { ok: false, error: "Файл впервые проверяется антивирусами — это около минуты. Нажмите «Скачать» ещё раз чуть позже." }, origin);
    return reply(200, { ok: true, note: row.st === "unknown" ? "Антивирусная проверка сейчас недоступна — будьте осторожны с файлом." : "" }, origin) }
  if (a === "mg" && method === "POST") { const b = parse(event) || {}, raw = String(b.d || ""); if (!/^[0-9a-f]{32}$/.test(raw)) return reply(400, { error: "bad" }, origin);
    const now = Date.now(), ip = ipOf(event, hd), lim = await limit("mg:" + ip, now, 0, 120); if (lim.err) return reply(429, { error: "Слишком часто" }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("mg:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
    const dh = crypto.createHash("sha256").update(salt + "|mg|" + raw).digest("hex").slice(0, 24), add = Math.max(0, Math.min(50, Math.floor(Number(b.add) || 0)));
    await q(`DECLARE $d AS Utf8; DECLARE $t AS Uint64; UPSERT INTO mgon (d, ts) VALUES ($d, $t);`, { $d: u8(dh), $t: u64(now) });
    let total = num(await cfgGet("mg_total")); if (add) { total += add; await cfgSet("mg_total", String(total)) }
    let feed = []; try { feed = JSON.parse(await cfgGet("mg_feed") || "[]") } catch (_) {}
    const RE = ["👋", "😂", "🔥", "❤️", "🚀", "⭐"], ri = Math.floor(Number(b.r));
    if (ri >= 0 && ri < RE.length) { const n = clean(String(b.n || "Гость"), 20).replace(LINK, "") || "Гость"; feed.push({ n: BAD.test(n) ? "Гость" : n, e: RE[ri], t: now }); feed = feed.slice(-10); await cfgSet("mg_feed", JSON.stringify(feed)) }
    const online = num(((await q(`DECLARE $t AS Uint64; SELECT COUNT(*) AS c FROM mgon WHERE ts > $t;`, { $t: u64(now - 60e3) }))[0] || {}).c);
    return reply(200, { total, online: Math.max(1, online), feed: feed.filter(x => now - x.t < 15 * 60e3).map(x => ({ n: x.n, e: x.e })) }, origin) }
  // Оценки игр (1–5 звёзд, одна на устройство, можно менять) и сводка для сортировки каталога
  if (a === "rate" && method === "POST") { const b = parse(event) || {}, raw = String(b.d || ""), pid = String(b.pid || ""), sc = Math.round(Number(b.s));
    if (!/^[0-9a-f]{32}$/.test(raw) || !/^[a-z0-9:_-]{1,40}$/i.test(pid) || !(sc >= 1 && sc <= 5)) return reply(400, { error: "Поставьте от 1 до 5 звёзд." }, origin);
    const now = Date.now(), ip = ipOf(event, hd), lim = await limit("r:" + ip, now, 0, 60); if (lim.err) return reply(429, { error: "Слишком много оценок — попробуйте позже." }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("r:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
    const k = crypto.createHash("sha256").update(salt + "|rate|" + raw).digest("hex").slice(0, 32);
    await q(`DECLARE $p AS Utf8; DECLARE $k AS Utf8; DECLARE $s AS Uint32; DECLARE $t AS Uint64; UPSERT INTO rate (pid, k, s, ts) VALUES ($p, $k, $s, $t);`, { $p: u8(pid), $k: u8(k), $s: TypedValues.uint32(sc), $t: u64(now) });
    gstatCache = null; return reply(200, { ok: true }, origin) }
  // Перевод сайта: Яндекс Переводчик + общий кэш в базе (каждую фразу переводим один раз для всех)
  if (a === "tr" && method === "POST") { const b = parse(event) || {}, lang = String(b.lang || "");
    if (!TR_LANGS.includes(lang)) return reply(400, { error: "Язык не поддерживается" }, origin);
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 120).map(x => String(x == null ? "" : x).slice(0, 600));
    if (!texts.length) return reply(200, { t: [] }, origin);
    const keys = texts.map(t => crypto.createHash("sha1").update(lang + "|" + t).digest("hex")), out = new Array(texts.length).fill(null), map = {};
    for (const r of await q(`DECLARE $ks AS List<Utf8>; SELECT k, v FROM trc WHERE k IN $ks;`, { $ks: TypedValues.list(Types.UTF8, [...new Set(keys)]) })) map[r.k] = r.v;
    const miss = []; keys.forEach((k, i) => { if (map[k] != null) out[i] = map[k]; else if (!miss.some(j => keys[j] === k)) miss.push(i) });
    if (miss.length) {
      const day = new Date().toISOString().slice(0, 10); let used = { d: day, n: 0 }; try { const u = JSON.parse(await cfgGet("tr_day") || "null"); if (u && u.d === day) used = u } catch (_) {}
      const chars = miss.reduce((s, i) => s + texts[i].length, 0);
      if (used.n + chars > TR_DAY_CAP) return reply(200, { t: out, limit: true }, origin);
      const newK = [], newV = [];
      for (let i0 = 0; i0 < miss.length;) { let n = 0, part = []; while (i0 < miss.length && part.length < 100 && n + texts[miss[i0]].length <= 9000) { part.push(miss[i0]); n += texts[miss[i0]].length; i0++ }
        if (!part.length) { part.push(miss[i0]); i0++ }
        try { const r = await fetch("https://translate.api.cloud.yandex.net/translate/v2/translate", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ folderId: FOLDER_ID, sourceLanguageCode: "ru", targetLanguageCode: lang, format: "PLAIN_TEXT", texts: part.map(i => texts[i]) }) });
          const j = await r.json(); if (!r.ok || !Array.isArray(j.translations)) { console.error("tr", r.status, JSON.stringify(j).slice(0, 200)); return reply(200, { t: out, err: r.status }, origin) }
          j.translations.forEach((x, n2) => { const i = part[n2], v = String(x.text || "").slice(0, 2000); keys.forEach((k, ii) => { if (k === keys[i]) out[ii] = v }); newK.push(keys[i]); newV.push(v) });
        } catch (e) { console.error("tr", e && e.message); return reply(200, { t: out, err: 1 }, origin) } }
      if (newK.length) await q(`DECLARE $ks AS List<Utf8>; DECLARE $vs AS List<Utf8>; DECLARE $ts AS Uint64; UPSERT INTO trc SELECT p.0 AS k, p.1 AS v, $ts AS ts FROM AS_TABLE(ListMap(ListZip($ks, $vs), ($p) -> (AsStruct($p AS p)))) ;`.replace("SELECT p.0 AS k, p.1 AS v, $ts AS ts FROM AS_TABLE(ListMap(ListZip($ks, $vs), ($p) -> (AsStruct($p AS p))))", "SELECT k, v, $ts AS ts FROM AS_TABLE(ListMap(ListZip($ks, $vs), ($p) -> (AsStruct($p.0 AS k, $p.1 AS v))))"), { $ks: TypedValues.list(Types.UTF8, newK), $vs: TypedValues.list(Types.UTF8, newV), $ts: u64(Date.now()) }).catch(e => console.error("trc", e && e.message));
      used.n += chars; await cfgSet("tr_day", JSON.stringify(used)).catch(() => {});
    }
    return reply(200, { t: out }, origin) }
  if (a === "gstats") { if (gstatCache && gstatCache.t > Date.now()) return reply(200, gstatCache.v, origin);
    const out = {}, o = id => out[id] || (out[id] = { r: 0, n: 0, v7: 0, v: 0 }), d7 = dayNow(6);
    for (const x of await q(`SELECT pid, SUM(s) AS t, COUNT(*) AS n FROM rate GROUP BY pid;`)) { const g = o(x.pid); g.n = num(x.n); g.r = g.n ? Math.round(num(x.t) / g.n * 10) / 10 : 0 }
    for (const x of await q(`SELECT pid, day, COUNT(*) AS u FROM pv GROUP BY pid, day;`)) { const g = o(x.pid); g.v += num(x.u); if (x.day >= d7) g.v7 += num(x.u) }
    const v = { games: out }; gstatCache = { v, t: Date.now() + 60e3 }; return reply(200, v, origin) }
  if (a === "pv" && method === "POST") { const b = parse(event) || {}, raw = String(b.d || ""), pid = String(b.pid || "");
    if (!/^[0-9a-f]{32}$/.test(raw) || !/^[a-z0-9:_-]{1,40}$/i.test(pid)) return reply(400, { error: "bad" }, origin);
    const ua = String(hd["User-Agent"] || hd["user-agent"] || ""); if (!ua || /bot|crawl|spider|headless|preview|monitor|curl|python|wget/i.test(ua)) return reply(200, { ok: true }, origin);
    const now = Date.now(), ip = ipOf(event, hd), lim = await limit("v:" + ip, now, 0, 1000); if (lim.err) return reply(200, { ok: true }, origin);
    await q(`DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $c AS Uint64; UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`, { $ip: u8("v:" + ip), $ts: u64(now), $c: u64(lim.cnt + 1) });
    await countPv(crypto.createHash("sha256").update(salt + "|dev|" + raw).digest("hex").slice(0, 32), pid); return reply(200, { ok: true }, origin) }
  if (a === "submit" && method === "POST") {
    const b = parse(event); if (!b) return reply(400, { error: "Неверный запрос" }, origin);
    const kind = String(b.kind || ""); if (!KINDS[kind]) return reply(400, { error: "Неизвестный тип обращения" }, origin);
    if (!passOk(b.pass, ipOf(event, hd))) return reply(401, NEED, origin);
    if (b.hp) return reply(200, { ok: true }, origin);
    const acc = kind === "publish" ? await userOf(b.token) : null;
    if (kind === "publish" && !acc) return reply(403, { error: "Публиковать могут только зарегистрированные авторы — войдите в личный кабинет.", need: "login" }, origin);
    if (acc && /^Автор-/.test(acc.nick)) return reply(403, { error: "Сначала выберите ник в кабинете.", need: "nick" }, origin);
    const subj = clean(b.subj, 120), text = clean(b.text, 3000) + (acc ? "\nАккаунт автора: " + acc.nick : ""), contact = clean(b.contact, 200) || (acc ? "Telegram через бота (аккаунт " + acc.nick + ")" : "");
    if (text.length < 5) return reply(400, { error: "Напишите чуть подробнее." }, origin);
    const now = Date.now(), ip = ipOf(event, hd), lim = await limit("q:" + ip, now, 20000, 10); if (lim.err) return reply(429, { error: lim.err }, origin);
    const id = now.toString(36) + crypto.randomBytes(3).toString("hex");
    let application,workId,reviewReady=false;
    if(acc){
     try{application=await studioRead();workId=studioSubmission(b,id,acc,application.s,now)}
     catch(e){if(e.authorStatus)return reply(e.authorStatus,{error:e.message},origin);throw e}
    }
    if(b.uploadId){
      if(!acc)return reply(403,{error:"Вложение доступно только для заявки автора."},origin);
      try{
       const item=await attachPackage(b,acc,id,text);
       await submitPackage(item,{$s:u8(subj),$t:u8(text+"\n[Файл на проверке]"),$c:u8(contact),$ts:u64(now),$u:u8(acc.uid)});
      }catch(e){return reply(e.authorStatus||503,{error:e.authorStatus?e.message:"Не удалось подтвердить отправку. Проверьте раздел «Мои проекты» перед повтором."},origin)}
      await q("DECLARE $ip AS Utf8; DECLARE $ts AS Uint64; DECLARE $n AS Uint64; UPSERT INTO rl (ip,ts,cnt) VALUES ($ip,$ts,$n);",{$ip:u8("q:"+ip),$ts:u64(now),$n:u64(lim.cnt+1)})
    }else{
    await q(`DECLARE $id AS Utf8; DECLARE $k AS Utf8; DECLARE $s AS Utf8; DECLARE $t AS Utf8; DECLARE $c AS Utf8; DECLARE $st AS Utf8; DECLARE $e AS Utf8; DECLARE $ts AS Uint64; DECLARE $ip AS Utf8; DECLARE $n AS Uint64;
      UPSERT INTO inbox (id, kind, subj, text, contact, st, who, note, ts) VALUES ($id, $k, $s, $t, $c, $st, $e, $e, $ts); UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $n);`,
      { $id: TypedValues.utf8(id), $k: TypedValues.utf8(kind), $s: TypedValues.utf8(subj), $t: TypedValues.utf8(text), $c: TypedValues.utf8(contact), $st: TypedValues.utf8("new"), $e: TypedValues.utf8(""),
        $ts: TypedValues.uint64(now), $ip: TypedValues.utf8("q:" + ip), $n: TypedValues.uint64(lim.cnt + 1) });
    if (acc) await q(`DECLARE $id AS Utf8; DECLARE $u AS Utf8; DECLARE $p AS Utf8; DECLARE $t AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO own (id, uid, pid, title, ts) VALUES ($id, $u, $p, $t, $ts);`,
      { $id: u8(id), $u: u8(acc.uid), $p: u8(""), $t: u8(subj), $ts: u64(now) });
    }
    if(acc)for(let attempt=0;attempt<2;attempt++){
      try{
       if(attempt){application=await studioRead();studioSubmission(b,id,acc,application.s,now)}
       await studioCommit(application.raw,application.s);reviewReady=true;break
      }catch(e){if(e.authorStatus!==409)break}
    }
    const pr = prioOf(kind, subj + " " + text);
    if (pr < 3) await notifyPrio(kind, pr, esc(subj || "без темы") + " — " + esc(text.slice(0, 250)), id); else { await setPrio(id, 3);
    await notify({ publish: "pub", complaint: "rep", idea: "idea", resume: "job" }[kind], "<b>" + esc(KINDS[kind]) + "</b>: " + esc(subj || "без темы") + " — " + esc(kind === "resume" ? "откройте mod.html" : text.slice(0, 200)) + (kind === "publish" ? "\n\nЗаявка поставлена в очередь проверки. Дождитесь отчёта. Вложения проверяйте только в изоляции." : ""), id) }
    return reply(200, { ok: true, id, ...(acc?{workId,reviewReady}:{}) }, origin);
  }
  if (a === "mod" && method === "POST") {
    const b = parse(event) || {}, ip = ipOf(event, hd), me = (b.k ? await modAuth(b.k, ip) : null) || (b.token && !b.k ? await teamOfUser(await userOf(b.token)) : null);
    if (me && me.blocked) return reply(429, { error: "Слишком много неверных кодов. Попробуйте через час." }, origin);
    if (!me) return reply(403, { error: "Неверный код модератора." }, origin);
    const op = String(b.op || ""), R0 = ROLES[me.role], who = me.name + " (" + R0.t.toLowerCase() + ")", can = x => R0.p.includes(x);
    if (op === "login") { if (me.tok) return reply(200, { token: me.tok }, origin); const tok = "ms." + crypto.randomBytes(32).toString("base64url"), exp = Date.now() + 12 * 3600e3;
      await q(`DECLARE $h AS Utf8; DECLARE $n AS Utf8; DECLARE $r AS Utf8; DECLARE $e AS Uint64; UPSERT INTO msess (h, name, role, exp) VALUES ($h, $n, $r, $e);`, { $h: TypedValues.utf8(Hs("m|" + tok)), $n: TypedValues.utf8(me.name), $r: TypedValues.utf8(me.role), $e: TypedValues.uint64(exp) });
      return reply(200, { token: tok, exp }, origin) }
    if (op === "bindacc") { const u = await userOf(b.acc); if (!u) return reply(400, { error: "Сначала войдите в аккаунт на сайте (кабинет)" }, origin);
      await q(`DECLARE $u AS Utf8; DECLARE $n AS Utf8; DECLARE $r AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO teamacc (uid, name, role, ts) VALUES ($u, $n, $r, $ts);`, { $u: u8(u.uid), $n: u8(me.name), $r: u8(me.role), $ts: u64(Date.now()) });
      await mlog(who, "привязал аккаунт сайта", u.nick); return reply(200, { ok: true, nick: u.nick }, origin) }
    if (op === "logout") { if (me.tok) await q(`DECLARE $h AS Utf8; DELETE FROM msess WHERE h=$h;`, { $h: TypedValues.utf8(Hs("m|" + me.tok)) }); return reply(200, { ok: true }, origin) }
    if (op === "me") return reply(200, { role: me.role, title: R0.t, name: me.name, perms: R0.p, ban: R0.ban, roles: Object.fromEntries(Object.entries(ROLES).filter(([k]) => k !== "admin").map(([k, v]) => [k, v.t])) }, origin);
    const NO = reply(403, { error: "Это не входит в ваш уровень доступа." }, origin);
    if(op==="catalog")return me.role==="admin"?responseOf(origin,()=>catalogue(b,me.name)):NO;
    if(op==="creators")return me.role==="admin"?await studioAPI(b,null,true,origin):NO;
    if (op === "newsList") return me.role==="admin"?reply(200,await newsFeed(),origin):NO;
    if (op === "newsPublish") return publishArticle(b,me,origin);
    if (op === "tglink") { if (!TG) return reply(503, { error: "Бот ещё не подключён." }, origin);
      const code = String(crypto.randomInt(100000, 999999));
      await q(`DECLARE $c AS Utf8; DECLARE $n AS Utf8; DECLARE $r AS Utf8; DECLARE $e AS Uint64; UPSERT INTO tglink (code, name, role, exp) VALUES ($c, $n, $r, $e);`,
        { $c: TypedValues.utf8(code), $n: TypedValues.utf8(me.name), $r: TypedValues.utf8(me.role), $e: TypedValues.uint64(Date.now() + 600e3) });
      return reply(200, { code, bot: "iigry_bot" }, origin) }
    const room = String(b.room || ""), mts = Math.round(Number(b.ts)) || 0, mid = clean(b.id, 20);
    if (op === "del" || op === "ban") {
      if (!can(op)) return NO;
      if (!ROOMS[room]) return reply(400, { error: "Нет такой комнаты" }, origin);
      const m = await q(`DECLARE $r AS Utf8; DECLARE $ts AS Uint64; DECLARE $id AS Utf8; SELECT n, t, ip FROM msgs WHERE room=$r AND ts=$ts AND id=$id;`, { $r: TypedValues.utf8(room), $ts: TypedValues.uint64(mts), $id: TypedValues.utf8(mid) });
      if (!m[0]) return reply(404, { error: "Сообщение уже удалено" }, origin);
      await q(`DECLARE $r AS Utf8; DECLARE $ts AS Uint64; DECLARE $id AS Utf8; DELETE FROM msgs WHERE room=$r AND ts=$ts AND id=$id;`, { $r: TypedValues.utf8(room), $ts: TypedValues.uint64(mts), $id: TypedValues.utf8(mid) });
      if (op === "ban") { const days = Math.min(R0.ban, Math.max(1, Math.round(Number(b.days)) || 1));
        await q(`DECLARE $ip AS Utf8; DECLARE $u AS Uint64; DECLARE $by AS Utf8; UPSERT INTO bans (ip, until, by) VALUES ($ip, $u, $by);`, { $ip: TypedValues.utf8(m[0].ip), $u: TypedValues.uint64(Date.now() + days * 864e5), $by: TypedValues.utf8(who) });
        await mlog(who, "бан " + days + " дн.", m[0].n + ": " + m[0].t) } else await mlog(who, "удалил сообщение", m[0].n + ": " + m[0].t);
      return reply(200, { ok: true }, origin) }
    if (op === "score") { if (!can("score")) return NO; const g = String(b.game || ""), nk = clean(b.n, 40).toLowerCase(); if (!GAMES[g]) return reply(400, { error: "Нет такой игры" }, origin);
      await q(`DECLARE $g AS Utf8; DECLARE $k AS Utf8; DELETE FROM scores WHERE game=$g AND nk=$k;`, { $g: TypedValues.utf8(g), $k: TypedValues.utf8(nk) });
      await mlog(who, "удалил рекорд", g + ": " + nk); return reply(200, { ok: true }, origin) }
    if (op === "all") { const ks = Object.keys(KINDS).filter(k => can(KPERM[k])); if (!ks.length) return NO;
      const r = await q(`SELECT id, kind, subj, text, contact, st, who, note, ts FROM inbox WHERE st = "new" OR st = "work" ORDER BY ts DESC LIMIT 200;`);
      const pm = Object.fromEntries((await q(`SELECT id, p FROM prio;`)).map(y => [y.id, num(y.p)]));
      const items = r.filter(x => ks.includes(x.kind)).map(x => ({ id: x.id, kind: x.kind, kindT: KINDS[x.kind], p: pm[x.id] || prioOf(x.kind, x.subj + " " + x.text), urgent: (pm[x.id] || 3) < 3, subj: x.subj, text: x.text,
        contact: can("contacts") ? x.contact : (x.contact ? "скрыто — видит только админ" : ""), st: x.st, stT: QST[x.st], who: x.who, note: x.note, ts: num(x.ts) }));
      const ck = Object.fromEntries((await q(`SELECT id, verdict, res FROM checks;`)).map(y => [y.id, y]));
      items.forEach(x => { x.pT = PRIO[x.p]; x.urgent = x.p < 3; const c = ck[x.id]; if (c) { let rr = {}; try { rr = JSON.parse(c.res) } catch (_) {} x.check = { verdict: c.verdict, lines: rr.lines || [], run: rr.run || "" } } }); items.sort((a, b) => (a.p - b.p) || (b.ts - a.ts));
      const tm = can("team") ? (await q(`SELECT name FROM team;`)).map(x => x.name) : [];
      return reply(200, { items, as: can("team") ? ["Дмитрий (админ)"].concat(tm) : [me.name] }, origin) }
    if (op === "one") { const id = clean(b.id, 120); const r = await q(`DECLARE $id AS Utf8; SELECT id, kind, subj, text, contact, st, who, note, ts FROM inbox WHERE id=$id;`, { $id: TypedValues.utf8(id) });
      if (!r[0] || !can(KPERM[r[0].kind])) return reply(404, { error: "Не найдено или нет доступа" }, origin); const x = r[0];
      const rp = await q(`DECLARE $id AS Utf8; SELECT ts, by, text FROM replies WHERE id=$id ORDER BY ts;`, { $id: TypedValues.utf8(id) });
      const pp = (await q(`DECLARE $id AS Utf8; SELECT p FROM prio WHERE id=$id;`, { $id: TypedValues.utf8(id) }))[0], pv = pp ? num(pp.p) : prioOf(x.kind, x.subj + " " + x.text);
      return reply(200, { item: { id: x.id, kind: x.kind, kindT: KINDS[x.kind], p: pv, pT: PRIO[pv], urgent: pv < 3, subj: x.subj, text: x.text, contact: can("contacts") ? x.contact : (x.contact ? "скрыто — видит только админ" : ""), st: x.st, stT: QST[x.st], who: x.who, note: x.note, ts: num(x.ts),
        replies: rp.map(y => ({ ts: num(y.ts), by: y.by, text: y.text })) } }, origin) }
    if (op === "setprio") { const id = clean(b.id, 120), p = Math.round(Number(b.p)); if (!PRIO[p]) return reply(400, { error: "Неверный приоритет" }, origin);
      const r = await q(`DECLARE $id AS Utf8; SELECT kind, subj FROM inbox WHERE id=$id;`, { $id: TypedValues.utf8(id) }); if (!r[0] || !can(KPERM[r[0].kind])) return NO;
      await setPrio(id, p); await mlog(who, "сменил приоритет на «" + PRIO[p].replace(/^\S+ /, "") + "»", KINDS[r[0].kind] + ": " + (r[0].subj || id)); return reply(200, { ok: true }, origin) }
    if (op === "reply") { const id = clean(b.id, 120), text = clean(b.text, 1500), st = QST[b.st] ? String(b.st) : "work"; if (text.length < 2) return reply(400, { error: "Напишите ответ." }, origin);
      const r = await q(`DECLARE $id AS Utf8; SELECT kind, subj FROM inbox WHERE id=$id;`, { $id: TypedValues.utf8(id) }); if (!r[0] || !can(KPERM[r[0].kind])) return NO;
      if(r[0].kind==="publish"){
       const bound=(await q("DECLARE $id AS Utf8; SELECT pid FROM own WHERE id=$id;",{$id:u8(id)}))[0]?.pid;
       if(st==="ok"&&!bound||st!=="ok"&&bound?.startsWith("c-"))return reply(409,{error:"Выпускайте и снимайте проект через управление каталогом."},origin);
       if(st==="ok"&&!await studioReviewOK(id))return reply(409,{error:"Сначала подтвердите права в разделе авторов."},origin)
      }
      let by = me.name; if (can("team") && b.as) { const as = clean(b.as, 40), tm = (await q(`SELECT name FROM team;`)).map(x => x.name); if (as === "Дмитрий (админ)" || tm.includes(as)) by = as }
      const now = Date.now();
      if (r[0].kind === "call") { const [, room] = id.split("~"); if (!ROOMS[room]) return reply(400, { error: "Комната не найдена" }, origin);
        const mid = crypto.randomBytes(6).toString("hex"), nn = by.replace(/ \(админ\)$/, "").slice(0, 18) + " ✓ команда";
        await q(`DECLARE $r AS Utf8; DECLARE $ts AS Uint64; DECLARE $id AS Utf8; DECLARE $n AS Utf8; DECLARE $t AS Utf8; DECLARE $ip AS Utf8; UPSERT INTO msgs (room, ts, id, n, t, ip) VALUES ($r, $ts, $id, $n, $t, $ip);`,
          { $r: TypedValues.utf8(room), $ts: TypedValues.uint64(now), $id: TypedValues.utf8(mid), $n: TypedValues.utf8(nn), $t: TypedValues.utf8(text), $ip: TypedValues.utf8("team") }) }
      if(r[0].kind==="publish"){
       if(!await reviewWrite(id,st,me.name,{now,by,text}))return reply(409,{error:releaseConflict},origin)
      }else await q(`DECLARE $id AS Utf8; DECLARE $ts AS Uint64; DECLARE $by AS Utf8; DECLARE $t AS Utf8; DECLARE $st AS Utf8; DECLARE $w AS Utf8;
        UPSERT INTO replies (id, ts, by, text) VALUES ($id, $ts, $by, $t); UPDATE inbox SET st=$st, who=$w WHERE id=$id;`,
        { $id: TypedValues.utf8(id), $ts: TypedValues.uint64(now), $by: TypedValues.utf8(by), $t: TypedValues.utf8(text), $st: TypedValues.utf8(st), $w: TypedValues.utf8(me.name) });
      if (r[0].kind === "publish") await tellAuthor(id, "Ответ команды (" + esc(by) + "):\n" + esc(text.slice(0, 1200)) + "\n\nСтатус: <b>" + esc(QST[st] || st) + "</b>");
      await mlog(who, "ответил" + (by !== me.name ? " от имени «" + by + "»" : ""), KINDS[r[0].kind] + ": " + (r[0].subj || id) + " — " + text.slice(0, 120)); return reply(200, { ok: true }, origin) }
    if (op === "queue") { const kind = String(b.kind || ""); if (!KINDS[kind] || !can(KPERM[kind])) return NO;
      const st = QST[b.st] ? String(b.st) : "";
      const r = await q(`DECLARE $k AS Utf8; SELECT id, subj, text, contact, st, who, note, ts FROM inbox WHERE kind=$k ORDER BY ts DESC LIMIT 100;`, { $k: TypedValues.utf8(kind) });
      const acc = {}; if (kind === "publish") for (const x of r) { const o = (await q(`DECLARE $id AS Utf8; SELECT o.pid AS pid, u.nick AS nick FROM own AS o LEFT JOIN users AS u ON o.uid = u.uid WHERE o.id=$id;`, { $id: u8(x.id) }))[0]; if (o) acc[x.id] = { workId:o.pid||studioCode(x.id), nick: o.nick || "(аккаунт удалён)", pid: o.pid || "" } }
      const uploads=new Map();
      if(kind==="publish"&&me.role==="admin")for(const p of (await bookRead()).all)if(p.ticket&&!p.deleting)uploads.set(p.ticket,fileInfo(p));
      return reply(200, { items: r.filter(x => !st || x.st === st).map(x => ({ upload:uploads.get(x.id), acc: acc[x.id] || null, id: x.id, subj: x.subj, text: x.text, contact: can("contacts") ? x.contact : (x.contact ? "скрыто — видит только админ" : ""), st: x.st, stT: QST[x.st] || x.st, who: x.who, note: x.note, ts: num(x.ts) })) }, origin) }
    if (op === "orders") { if (me.role !== "admin") return NO; // последние заказы и чьи они — чтобы вручную привязать покупку к аккаунту
      const r = await q(`SELECT id, prod, st, ts FROM orders ORDER BY ts DESC LIMIT 30;`), out = [];
      for (const o of r) { const p = (await q(`DECLARE $id AS Utf8; SELECT p.uid AS uid, u.nick AS nick FROM purch AS p LEFT JOIN users AS u ON p.uid = u.uid WHERE p.id=$id;`, { $id: u8(o.id) }))[0];
        out.push({ id: o.id, prod: o.prod, title: (PRODUCTS[o.prod] || {}).title || o.prod, st: o.st, ts: num(o.ts), nick: p ? p.nick || "(без ника)" : "" }) }
      return reply(200, { items: out }, origin) }
    if (op === "giveorder") { if (me.role !== "admin") return NO; const id = String(b.id || ""), nick = clean(b.nick, 30); if (!ORDER_ID.test(id)) return reply(400, { error: "Неверный номер заказа" }, origin);
      const o = await syncOrder(id, await getOrder(id)); if (!o || o.st !== "succeeded") return reply(400, { error: "Заказ не оплачен или не найден" }, origin);
      const usr = (await q(`SELECT uid, nick FROM users;`)).find(x => String(x.nick || "").toLowerCase() === nick.toLowerCase()); if (!usr) return reply(400, { error: "Нет аккаунта с ником «" + nick + "»" }, origin);
      await q(`DECLARE $id AS Utf8; DELETE FROM purch WHERE id=$id;`, { $id: u8(id) }).catch(() => {});
      await q(`DECLARE $u AS Utf8; DECLARE $id AS Utf8; DECLARE $p AS Utf8; DECLARE $t AS Uint64; UPSERT INTO purch (uid, id, prod, ts) VALUES ($u, $id, $p, $t);`, { $u: u8(usr.uid), $id: u8(id), $p: u8(o.prod), $t: u64(Date.now()) });
      await mlog(who, "привязал покупку к аккаунту", usr.nick + ": " + ((PRODUCTS[o.prod] || {}).title || o.prod)); return reply(200, { ok: true }, origin) }
    if (op === "rights") { if (me.role !== "admin") return NO; let m = {}; try { m = JSON.parse(await cfgGet("rights") || "{}") } catch (_) {}
      if (b.get) return reply(200, { items: m }, origin);
      const pid = String(b.pid || "").trim(); if (!/^[a-z0-9:_-]{1,40}$/i.test(pid)) return reply(400, { error: "ID проекта: латиница, цифры, - и _ (например p13)." }, origin);
      if (b.del) { delete m[pid]; await cfgSet("rights", JSON.stringify(m)); await mlog(who, "снял отметку о разрешении правообладателя", pid); return reply(200, { ok: true }, origin) }
      const c = clean(b.company, 80), em = String(b.email || "").trim().toLowerCase(), note = clean(b.note, 300);
      const mm = /^[^\s@<>"]{1,64}@([a-z0-9.-]+\.[a-z]{2,})$/.exec(em); if (!c || !mm) return reply(400, { error: "Впишите компанию и адрес официальной почты, с которой пришло письмо." }, origin);
      if (/^(gmail\.com|googlemail\.com|mail\.ru|bk\.ru|list\.ru|inbox\.ru|internet\.ru|yandex\.(ru|com|by|kz)|ya\.ru|rambler\.ru|outlook\.com|hotmail\.com|live\.com|icloud\.com|me\.com|proton(mail)?\.(me|com)|gmx\.(com|net|de)|yahoo\.com)$/.test(mm[1])) return reply(400, { error: "Это бесплатная почта, а не официальный домен компании. Разрешение должно прийти с адреса на домене компании." }, origin);
      m[pid] = { c, d: mm[1], email: em, note, by: who, ts: Date.now() }; await cfgSet("rights", JSON.stringify(m)); await mlog(who, "подтвердил разрешение правообладателя", pid + ": " + c + " <" + em + ">"); return reply(200, { ok: true }, origin) }
    if (op === "ydisk") { if (me.role !== "admin") return NO;
      if (b.get) { let l = null; try { l = JSON.parse(await cfgGet("backup_last") || "null") } catch (_) {} return reply(200, { on: !!(await cfgGet("ydisk_enc")), last: l }, origin) }
      const k = String(b.token || "").trim(); if (!/^[A-Za-z0-9_.-]{20,200}$/.test(k)) return reply(400, { error: "Вставьте токен Яндекс Диска целиком." }, origin);
      try { const r = await fetch("https://cloud-api.yandex.net/v1/disk/", { headers: { Authorization: "OAuth " + k }, signal: AbortSignal.timeout(8000) }); if (!r.ok) return reply(400, { error: "Яндекс Диск не принял токен." }, origin) } catch (_) { return reply(400, { error: "Не удалось проверить токен — попробуйте ещё раз." }, origin) }
      await cfgSet("ydisk_enc", smtpEnc(k)); await mlog(who, "подключил Яндекс Диск для резервных копий", ""); return reply(200, { ok: true }, origin) }
    if (op === "signkey") { if (me.role !== "admin") return NO;
      if (b.get) return reply(200, { on: !!(await cfgGet("sign_enc")) }, origin);
      const p12 = String(b.p12 || ""), pw = String(b.pw || "").trim(), alias = clean(b.alias || "iigry", 40);
      if (!/^[A-Za-z0-9+/=]{500,20000}$/.test(p12)) return reply(400, { error: "Выберите файл ключа .p12 (до 15 КБ)." }, origin);
      if (pw.length < 6 || pw.length > 128) return reply(400, { error: "Введите пароль от ключа." }, origin);
      await cfgSet("sign_enc", smtpEnc(JSON.stringify({ p12, pw, alias }))); await mlog(who, "загрузил ключ подписи приложений", ""); return reply(200, { ok: true }, origin) }
    if (op === "vtkey") { if (me.role !== "admin") return NO;
      if (b.get) return reply(200, { on: !!(await vtKey()) }, origin);
      const k = String(b.key || "").trim(); if (!/^[0-9a-f]{64}$/.test(k)) return reply(400, { error: "Ключ VirusTotal — 64 символа (цифры и буквы a–f)." }, origin);
      try { const r = await fetch("https://www.virustotal.com/api/v3/urls/" + Buffer.from("https://example.com/").toString("base64url"), { headers: { "x-apikey": k }, signal: AbortSignal.timeout(8000) }); if (r.status === 401 || r.status === 403) return reply(400, { error: "VirusTotal не принял ключ." }, origin) } catch (_) {}
      await cfgSet("vt_enc", smtpEnc(k)); await mlog(who, "обновил ключ VirusTotal", ""); return reply(200, { ok: true }, origin) }
    if (op === "googleClient") {
      if (me.role !== "admin") return NO;
      const prev=await cfgGet("google_client_id")||"";
      if(b.get)return reply(200,{clientId:prev,enabled:GOOGLE_WEB_ID.test(prev)},origin);
      const id=typeof b.clientId==="string"?b.clientId.trim():null;
      if(id===null || (id && !GOOGLE_WEB_ID.test(id)))return reply(400,{error:"Укажите публичный Google Client ID веб-приложения."},origin);
      if(prev && prev!==id && (await q('SELECT k FROM uauth WHERE k LIKE "g:%"u LIMIT 1;')).length)
        return reply(409,{error:"Сначала перенесите привязанные аккаунты, иначе пользователи потеряют доступ."},origin);
      await cfgSet("google_client_id",id);
      await mlog(who,id?"настроил вход через Google":"отключил вход через Google","");
      return reply(200,{ok:true,clientId:id,enabled:!!id},origin);
    }
    if (op === "smtp") { if (me.role !== "admin") return NO;
      if (b.get) return reply(200, { on: !!(await smtpPass()), src: SMTP_PASS ? "github" : "panel", user: SMTP_USER }, origin);
      const pw = String(b.pass || "").replace(/\s+/g, ""); if (!/^[A-Za-z0-9]{8,64}$/.test(pw)) return reply(400, { error: "Вставьте пароль приложения Яндекса: 16 латинских букв без пробелов." }, origin);
      try { await mkMailer(pw).verify() } catch (e) { return reply(400, { error: "Яндекс не принял пароль. Проверьте, что это пароль приложения (тип «Почта») и в настройках почты включён IMAP с паролями приложений." }, origin) }
      await cfgSet("smtp_enc", smtpEnc(pw)); smtpCache = null; await mlog(who, "обновил пароль почты для писем", ""); return reply(200, { ok: true }, origin) }
    if (op === "setpid") { const id = clean(b.id, 120), pid = String(b.pid || "").trim(); if (!can("q:publish")) return NO;
      if (!/^[a-z0-9:_-]{1,40}$/i.test(pid)) return reply(400, { error: "ID карточки: латиница, цифры, - и _" }, origin);
      const o = (await q(`DECLARE $id AS Utf8; SELECT uid,pid FROM own WHERE id=$id;`, { $id: u8(id) }))[0]; if (!o) return reply(404, { error: "У заявки нет аккаунта автора" }, origin);
      if(pid.startsWith("c-")||o.pid?.startsWith("c-")||(await bookRead()).all.some(f=>f.ticket===id))return reply(409,{error:"Используйте выпуск карточки в заявке."},origin);
      try{await studioAttach(id,o,pid)}catch(e){if(e.authorStatus)return reply(e.authorStatus,{error:e.message},origin);throw e}
      await q(`DECLARE $id AS Utf8; DECLARE $p AS Utf8; UPDATE own SET pid=$p WHERE id=$id;`, { $id: u8(id), $p: u8(pid) });
      await tellAuthor(id, "Проект привязан к карточке каталога — статистика игроков теперь копится в кабинете и в боте (/my).");
      await mlog(who, "привязал заявку к карточке", id + " → " + pid); return reply(200, { ok: true }, origin) }
    if (op === "qset") { const id = clean(b.id, 120), st = String(b.st || ""), note = clean(b.note, 500); if (!QST[st]) return reply(400, { error: "Неверный статус" }, origin);
      const r = await q(`DECLARE $id AS Utf8; SELECT kind, subj FROM inbox WHERE id=$id;`, { $id: TypedValues.utf8(id) }); if (!r[0]) return reply(404, { error: "Заявка не найдена" }, origin);
      if (!can(KPERM[r[0].kind])) return NO;
      if(r[0].kind==="publish"){
       const bound=(await q("DECLARE $id AS Utf8; SELECT pid FROM own WHERE id=$id;",{$id:u8(id)}))[0]?.pid;
       if(st==="ok"&&!bound||st!=="ok"&&bound?.startsWith("c-"))return reply(409,{error:"Выпускайте и снимайте проект через управление каталогом."},origin);
       if(st==="ok"&&!await studioReviewOK(id))return reply(409,{error:"Сначала подтвердите права в разделе авторов."},origin)
      }
      if(r[0].kind==="publish"){
       if(!await reviewWrite(id,st,me.name,{note}))return reply(409,{error:releaseConflict},origin)
      }else await q(`DECLARE $id AS Utf8; DECLARE $st AS Utf8; DECLARE $w AS Utf8; DECLARE $n AS Utf8; UPDATE inbox SET st=$st, who=$w, note=$n WHERE id=$id;`, { $id: TypedValues.utf8(id), $st: TypedValues.utf8(st), $w: TypedValues.utf8(me.name), $n: TypedValues.utf8(note) });
      if (r[0].kind === "publish") await tellAuthor(id, "Статус заявки: <b>" + esc(QST[st]) + "</b>" + (note ? "\n" + esc(note) : ""));
      await mlog(who, "заявка «" + QST[st] + "»", KINDS[r[0].kind] + ": " + (r[0].subj || id) + (note ? " — " + note : "")); return reply(200, { ok: true }, origin) }
    if (op === "trafday") { if (!can("mods")) return NO; const day = String(b.day || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return reply(400, { error: "bad" }, origin);
      const h = (await q(`DECLARE $d AS Utf8; SELECT COUNT(*) AS u, SUM(views) AS v, SUM(isnew) AS n FROM hits WHERE day=$d;`, { $d: TypedValues.utf8(day) }))[0] || {};
      const st = await q(`DECLARE $d AS Utf8; SELECT k, cnt FROM hstat WHERE day=$d;`, { $d: TypedValues.utf8(day) }), G = {}; st.forEach(x => { const [g, ...r] = String(x.k).split(":"); (G[g] = G[g] || {})[r.join(":")] = num(x.cnt) });
      const pv = await q(`DECLARE $d AS Utf8; SELECT pid, COUNT(*) AS u, SUM(v) AS v FROM pv WHERE day=$d GROUP BY pid;`, { $d: TypedValues.utf8(day) });
      const dayOf = t => new Date(num(t) + 3 * 3600e3).toISOString().slice(0, 10), t0 = Date.parse(day + "T00:00:00+03:00") - 864e5, t1 = t0 + 3 * 864e5;
      const rng = { $a: TypedValues.uint64(t0), $b: TypedValues.uint64(t1) };
      const ord = (await q(`SELECT prod, st, ts FROM orders;`)).filter(o => o.st === "succeeded" && dayOf(o.ts) === day);
      const msgs = (await q(`DECLARE $a AS Uint64; DECLARE $b AS Uint64; SELECT room, ts FROM msgs WHERE ts >= $a AND ts < $b;`, rng)).filter(x => dayOf(x.ts) === day && x.room !== "test");
      const sc = (await q(`DECLARE $a AS Uint64; DECLARE $b AS Uint64; SELECT game, ts FROM scores WHERE ts >= $a AND ts < $b;`, rng)).filter(x => dayOf(x.ts) === day);
      const inb = (await q(`DECLARE $a AS Uint64; DECLARE $b AS Uint64; SELECT kind, ts FROM inbox WHERE ts >= $a AND ts < $b;`, rng)).filter(x => dayOf(x.ts) === day && x.kind !== "call");
      const cnt = (a, f) => a.reduce((o, x) => (o[f(x)] = (o[f(x)] || 0) + 1, o), {});
      return reply(200, { day, uniq: num(h.u), views: num(h.v), fresh: num(h.n), hours: G.h || {}, dev: G.d || {}, ref: G.r || {}, pages: G.p || {}, visit: G.v || {},
        plays: pv.map(x => ({ pid: x.pid, u: num(x.u), v: num(x.v) })), sales: { n: ord.length, sum: ord.reduce((a, o) => a + Number((PRODUCTS[o.prod] || {}).price || 0), 0) },
        msgs: cnt(msgs, x => x.room), scores: cnt(sc, x => x.game), inbox: cnt(inb, x => KINDS[x.kind] || x.kind) }, origin) }
    if (op === "traffic") { if (!can("mods")) return NO; return reply(200, { items: await traffic(Math.min(31, Math.max(1, Math.round(Number(b.days)) || 14))) }, origin) }
    if (op === "summary" || op === "export") { if (!can("team")) return NO;
      if (op === "export") return reply(200, { csv: await exportCsv() }, origin);
      const { adminP } = await statsBuild(); return reply(200, { lines: Object.values(adminP).map(x => x.replace(/<[^>]+>/g, "")) }, origin) }
    if (op === "log") { const r = await q(`SELECT ts, who, act, what FROM modlog ORDER BY ts DESC LIMIT 60;`); return reply(200, { items: r.map(x => ({ ts: num(x.ts), who: x.who, act: x.act, what: x.what })) }, origin) }
    if (op === "mods") { if (!can("mods")) return NO; const r = await q(`SELECT name, role, ts FROM team;`), ss = await q(`SELECT name, parts FROM statsub;`), sm = Object.fromEntries(ss.map(x => [x.name, x.parts]));
      const tgs = await q(`SELECT name FROM tg;`), tn = new Set(tgs.map(x => x.name));
      return reply(200, { items: r.map(x => ({ name: x.name, role: x.role, title: (ROLES[x.role] || {}).t || x.role, ts: num(x.ts), parts: can("team") ? String(sm[x.name] || "").split(",").filter(Boolean) : [], tg: tn.has(x.name) })) }, origin) }
    if (op === "statset") { if (!can("team")) return NO; const name = clean(b.name, 30), OK = ["visits", "sales", "rc", "chat", "scores", "inbox", "bans"];
      const parts = (Array.isArray(b.parts) ? b.parts : []).map(String).filter(p => OK.includes(p));
      await q(`DECLARE $n AS Utf8; DECLARE $p AS Utf8; UPSERT INTO statsub (name, parts) VALUES ($n, $p);`, { $n: TypedValues.utf8(name), $p: TypedValues.utf8(parts.join(",")) });
      await mlog(who, "настроил сводку", name + ": " + (parts.join(", ") || "отключена")); return reply(200, { ok: true }, origin) }
    if (op === "unban") { if (!can("unban")) return NO; await q(`DELETE FROM bans;`); await mlog(who, "снял все баны", "-"); return reply(200, { ok: true }, origin) }
    if (!can("team")) return reply(403, { error: "Это может только админ." }, origin);
    if (op === "add") { const role = String(b.role || ""); if (!ROLES[role] || role === "admin") return reply(400, { error: "Выберите уровень доступа." }, origin); const name = clean(b.name, 30); if (name.length < 2 || BAD.test(name) || LINK.test(name)) return reply(400, { error: "Имя модератора: 2–30 символов, без ссылок." }, origin);
      const code = "mod-" + crypto.randomBytes(18).toString("base64url");
      await q(`DECLARE $n AS Utf8; DECLARE $h AS Utf8; DECLARE $r AS Utf8; DECLARE $ts AS Uint64; UPSERT INTO team (name, h, role, ts) VALUES ($n, $h, $r, $ts);`, { $n: TypedValues.utf8(name), $h: TypedValues.utf8(kh(code)), $r: TypedValues.utf8(role), $ts: TypedValues.uint64(Date.now()) });
      await mlog(who, "выдал код", name + " — " + ROLES[role].t); return reply(200, { code, name, title: ROLES[role].t }, origin) }
    if (op === "rm") { const name = clean(b.name, 30);
      await q(`DECLARE $n AS Utf8; DELETE FROM team WHERE name=$n;`, { $n: TypedValues.utf8(name) });
      for (const x of (await q(`SELECT uid, name FROM teamacc;`)).filter(x => x.name === name)) await q(`DECLARE $u AS Utf8; DELETE FROM teamacc WHERE uid=$u;`, { $u: TypedValues.utf8(x.uid) });
      for (const x of (await q(`SELECT chat, name FROM tg;`)).filter(x => x.name === name)) await q(`DECLARE $c AS Utf8; DELETE FROM tg WHERE chat=$c;`, { $c: TypedValues.utf8(x.chat) });
      for (const x of (await q(`SELECT h, name FROM msess;`)).filter(x => x.name === name)) await q(`DECLARE $h AS Utf8; DELETE FROM msess WHERE h=$h;`, { $h: TypedValues.utf8(x.h) });
      await mlog(who, "отозвал доступ", name); return reply(200, { ok: true }, origin) }
    return reply(400, { error: "Нет такой команды" }, origin);
  }
  if (a === "buy" && method === "POST") {
    const b = parse(event); if (!b) return reply(400, { error: "Неверный запрос" }, origin);
    const P = PRODUCTS[b.prod]; if (!Object.hasOwn(PRODUCTS,b.prod)||b.prod===VOICE||typeof b.prod!=="string"||!P) return reply(400, { error: "Нет такого товара" }, origin);
    if (!YK_SECRET || !YK_SHOP) return reply(503, { error: "Оплата скоро заработает — ключи ещё настраиваются." }, origin);
    const now = Date.now(), ip = ipOf(event, hd);
    const lim = await limit("b:" + ip, now, 4000, 20); if (lim.err) return reply(429, { error: lim.err }, origin);
    const id = crypto.randomBytes(12).toString("hex");
    const p = await yk("payments", { method: "POST", headers: { "Idempotence-Key": id }, body: JSON.stringify({
      amount: { value: P.price, currency: "RUB" }, capture: true, description: P.title,
      confirmation: { type: "redirect", return_url: SITE + "/games/" + P.game + ".html?order=" + id },
      metadata: { order: id, prod: b.prod } }) });
    if (!p || !p.id || !p.confirmation || !/^https:\/\/[\w.-]*(yoomoney|yookassa)\.ru\//.test(p.confirmation.confirmation_url || "")) return reply(502, { error: "ЮKassa не ответила. Попробуйте через минуту." }, origin);
    await q(`DECLARE $id AS Utf8; DECLARE $p AS Utf8; DECLARE $pid AS Utf8; DECLARE $st AS Utf8; DECLARE $ts AS Uint64; DECLARE $ip AS Utf8; DECLARE $c AS Uint64;
      UPSERT INTO orders (id, prod, pid, st, ts) VALUES ($id, $p, $pid, $st, $ts); UPSERT INTO rl (ip, ts, cnt) VALUES ($ip, $ts, $c);`,
      { $id: TypedValues.utf8(id), $p: TypedValues.utf8(b.prod), $pid: TypedValues.utf8(p.id), $st: TypedValues.utf8(p.status || "pending"), $ts: TypedValues.uint64(now),
        $ip: TypedValues.utf8("b:" + ip), $c: TypedValues.uint64(lim.cnt + 1) });
    const bu = await userOf(b.token).catch(() => null); if (bu) await q(`DECLARE $u AS Utf8; DECLARE $id AS Utf8; DECLARE $p AS Utf8; DECLARE $t AS Uint64; UPSERT INTO purch (uid, id, prod, ts) VALUES ($u, $id, $p, $t);`, { $u: u8(bu.uid), $id: u8(id), $p: u8(b.prod), $t: u64(now) }).catch(() => {});
    return reply(200, { url: p.confirmation.confirmation_url, order: id }, origin);
  }
  if (a === "order" && method === "GET") {
    const id = String(qs.id || ""); if (!ORDER_ID.test(id)) return reply(400, { error: "Неверный номер заказа" }, origin);
    const o = await syncOrder(id, await getOrder(id)); if (!o||o.prod===VOICE) return reply(404, { error: "Заказ не найден" }, origin);
    if (o.st === "succeeded" && !o.rc) { const r = await getRc(id); o.rc = r && r.rc }
    return reply(200, o.st === "succeeded" ? { st: o.st, prod: o.prod, lic: licOf(id, o.prod), receipt: rcUrl(o.rc) } : { st: o.st, prod: o.prod }, origin);
  }
  if (a === "lic" && method === "POST") {
    const b = parse(event) || {}, id = String(b.id || ""), prod = String(b.prod || ""), lic = String(b.lic || "");
    const ok = ORDER_ID.test(id) && prod!==VOICE && !!PRODUCTS[prod] && lic.length === 32 && crypto.timingSafeEqual(Buffer.from(licOf(id, prod)), Buffer.from(lic.padEnd(32).slice(0, 32)));
    return reply(200, { ok }, origin);
  }
  return reply(404, { error: "Нет такого действия" }, origin);
};
