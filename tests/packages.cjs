"use strict";
// Offline checks. Run node --test tests/packages.cjs from the repository root.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../server/api/index.js"), "utf8");
const start = source.indexOf("// Publishing pilot.");
const end = source.indexOf("// Release catalogue.", start);
assert.ok(start >= 0 && end > start, "Package handlers missing from server/api/index.js");
const fragment = source.slice(start, end);
const PART = 393216, MAX = 16 * 1024 * 1024, DAY = 86400000;
const owner = {uid: "user-1", nick: "AuthorOne"};
const another = {uid: "user-2", nick: "AuthorTwo"};
const ticket = "work00000001";
const text = "Демо: https://example.org/demo\nЦена: Бесплатно\nРелиз: https://example.org/demo";
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const bytes = Buffer.concat([Buffer.from([80,75,3,4]), Buffer.alloc(PART + 7, 42)]);
const metadata = (data = bytes, ext = "zip") => ({step: "begin", ext, size: data.length, sha256: hash(data)});
const reject = (promise, authorStatus) => assert.rejects(promise, {authorStatus});

function fixture() {
  let now = 1780000000000;
  class Clock extends Date { static now() { return now; } }
  const cfg = new Map(), chunks = new Map(), inbox = new Map(), ownership = new Map();
  const cfgGet = async key => cfg.get(key) || "";
  const identity = x => x;
  const authorCheck = (ok, message, status = 400) => {
    if (!ok) throw Object.assign(new Error(message), {authorStatus: status});
  };
  const singleLine = (s, key) => s.split("\n").find(x => x.startsWith(key + ":"))?.slice(key.length + 1).trim();
  const driver = {tableClient: {withSession: callback => callback({
    describeTable: async name => assert.equal(name, "projectparts")
  })}};

  // Emulate conditional writes and unique keys, including the single ticket transaction.
  async function q(sql, p) {
    const stmt = sql.replace(/\s+/g, " ");
    const {$key: key, $id: id, $part: part} = p;
    const pk = id + "/" + part;
    if (stmt.includes("INSERT INTO cfg ")) {
      if (cfg.has(key)) throw Error("Duplicate inventory");
      cfg.set(key, p.$data);
    } else if (stmt.includes("UPDATE cfg SET v=$data")) {
      if (cfg.get(key) === p.$old) cfg.set(key, p.$data);
    } else if (stmt.includes("INSERT INTO projectparts ")) {
      if (cfg.get(key) !== p.$old) return [];
      if (chunks.has(pk)) throw Error("Duplicate part");
      chunks.set(pk, {id, part, payload: p.$data, digest: p.$hash});
    } else if (stmt.includes("SELECT part FROM projectparts")) {
      return [...chunks.values()].filter(r => r.id === id).map(({part}) => ({part}));
    } else if (/SELECT (payload,)?digest FROM projectparts/.test(stmt)) {
      return chunks.has(pk) ? [chunks.get(pk)] : [];
    } else if (stmt.includes("DELETE FROM projectparts")) {
      for (const [k, r] of chunks) if (r.id === id) chunks.delete(k);
    } else if (stmt.includes("INSERT INTO inbox ")) {
      assert.match(stmt, /INSERT INTO own /);
      assert.match(stmt, /UPDATE cfg ON SELECT/);
      assert.equal(stmt.match(/FROM \$gate/g).length, 3);
      if (cfg.get(key) !== p.$raw) return [];
      if (inbox.has(id) || ownership.has(id)) throw Error("Duplicate ticket");
      cfg.set(key, p.$val);
      inbox.set(id, {id, subj: p.$s, text: p.$t});
      ownership.set(id, p.$u);
    } else {
      assert.fail("Unexpected query: " + stmt);
    }
    return [];
  }
  const deps = {cfgGet, q, driver, crypto, num: Number, u8: identity, u64: identity, authorCheck, singleLine, Date: Clock};
  const api = new Function(...Object.keys(deps), '"use strict";\n' + fragment +
    '\nreturn {packageAction, attachPackage, submitPackage, queueUploads, forScanner, parseScan};')(...Object.values(deps));
  const begin = (data = bytes, ext = "zip", user = owner) => api.packageAction(metadata(data, ext), user);
  const write = (id, part, data, user = owner) => api.packageAction({
    step: "part", id, part, data: data.toString("base64")
  }, user);
  const finish = (id, user = owner) => api.packageAction({step: "finish", id}, user);
  async function ready(data = bytes, ext = "zip") {
    const {id, parts} = await begin(data, ext);
    for (let i = 0; i < parts; i++) await write(id, i, data.subarray(i * PART, (i + 1) * PART));
    await finish(id);
    return id;
  }
  const attach = (uploadId, user = owner, body = text, key = ticket) =>
    api.attachPackage({uploadId}, user, key, body);
  const submit = item => api.submitPackage(item, {
    $s: "Новый проект", $t: text, $c: "", $ts: now, $u: owner.uid
  });
  return {...api, chunks, inbox, ownership, begin, write, finish, ready, attach, submit,
    advance: ms => { now += ms; }};
}

test("Две части, продолжение с пропуска, неизменность записанных байтов и завершение", async () => {
  const f = fixture();
  const init = await f.begin();
  const {id} = init;
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(init.partSize, PART);
  assert.equal(init.parts, 2);
  assert.equal(init.ready, false);
  assert.deepEqual(init.received, []);
  const first = bytes.subarray(0, PART);
  const changed = Buffer.from(first);
  changed[30] ^= 1;
  await f.write(id, 0, first);
  await f.write(id, 0, first);
  await reject(f.write(id, 0, changed), 409);
  assert.equal(f.chunks.size, 1);
  assert.equal(f.chunks.get(id + "/0").payload, first.toString("base64"));
  await reject(f.finish(id), 409);
  await reject(f.attach(id), 409);
  f.advance(10000);
  assert.deepEqual(await f.begin(), {...init, received: [0]});
  await f.write(id, 1, bytes.subarray(PART));
  assert.deepEqual(await f.finish(id), {ok: true, ready: true});
  assert.deepEqual(await f.begin(), {...init, received: [0, 1], ready: true});
  await reject(f.write(id, 0, first), 409);
});

test("Другой автор не может прочитать, продолжить, завершить или прикрепить чужую загрузку", async () => {
  const f = fixture();
  const {id} = await f.begin();
  await f.write(id, 0, bytes.subarray(0, PART));
  const other = await f.begin(bytes, "zip", another);
  assert.notEqual(other.id, id);
  assert.deepEqual(other.received, []);
  await reject(f.packageAction({step: "read", id, part: 0}, another), 410);
  await reject(f.write(id, 1, bytes.subarray(PART), another), 410);
  await reject(f.finish(id, another), 410);
  await f.ready();
  await reject(f.attach(id, another), 409);
  await reject(f.forScanner({id: ticket, upload: id, part: 0}), 404);
  await reject(f.begin(bytes, "zip", {uid: "new", nick: "Автор-123"}), 403);
});

test("Расширение, размер, формат SHA-256, длина части, Base64 и сигнатура", async () => {
  const f = fixture();
  for (const patch of [{ext: "html"}, {ext: "rar"}, {size: 0}, {size: 1.5}, {size: MAX + 1}, {sha256: "x"}]) {
    await reject(f.packageAction({...metadata(), ...patch}, owner), 400);
  }
  const {id} = await f.begin();
  await reject(f.write(id, -1, bytes), 409);
  await reject(f.write(id, 2, bytes), 409);
  await reject(f.write(id, 1, Buffer.alloc(3)), 400);
  await reject(f.packageAction({step: "part", id, part: 1, data: "!".repeat(16)}, owner), 400);
  for (const ext of ["zip", "apk", "exe"]) {
    const g = fixture(), bad = Buffer.from("data");
    const row = await g.begin(bad, ext);
    await reject(g.write(row.id, 0, bad), 400);
    assert.equal(g.chunks.size, 0);
    const valid = ext === "exe" ? Buffer.from("MZ") : bytes.subarray(0, 4);
    assert.ok(await g.ready(valid, ext));
  }
});

test("Два черновика, общий лимит, истечение через сутки и очистка неотправленных частей", async () => {
  const f = fixture();
  const id = await f.ready();
  const other = await f.begin(bytes.subarray(0, 30));
  await reject(f.begin(bytes.subarray(0, 40)), 429);
  assert.equal((await f.begin()).id, id);
  f.advance(DAY);
  await reject(f.attach(id), 409);
  await reject(f.finish(other.id), 410);
  assert.notEqual((await f.begin()).id, id);
  assert.equal(f.chunks.size, 0);
  const g = fixture();
  for (let n = 0; n < 9; n++) {
    const creation = g.packageAction({...metadata(), size: MAX}, {uid: "u" + n, nick: "Name" + n});
    if (n === 8) await reject(creation, 409);
    else assert.equal((await creation).parts, Math.ceil(MAX / PART));
  }
});

test("Одна бесплатная заявка без ссылки, атомарное резервирование, лимит трёх отправок за сутки", async () => {
  const f = fixture();
  const id = await f.ready();
  await reject(f.attach(id, owner, "Цена: 100 ₽"), 400);
  await reject(f.attach(id, owner, text + "\nПолная версия: https://example.org/game.zip"), 400);
  const attached = await f.attach(id);
  const stale = await f.attach(id, owner, text, "work00000002");
  assert.equal(f.inbox.size, 0);
  await f.submit(attached);
  await reject(f.submit(stale), 409);
  assert.equal(f.inbox.size, 1);
  assert.equal(f.ownership.get(ticket), owner.uid);
  assert.equal(f.inbox.get(ticket).text, text);
  await reject(f.attach(id), 409);
  for (const suffix of ["3", "4"]) {
    const next = await f.ready(bytes.subarray(0, 40));
    await f.submit(await f.attach(next, owner, text, "work0000000" + suffix));
  }
  await reject(f.begin(), 429);
  f.advance(DAY + 1);
  await f.begin();
  assert.equal(f.inbox.size, 3);
  assert.equal((await f.forScanner({id: ticket, upload: id, part: 1})).data, bytes.subarray(PART).toString("base64"));
});

test("Очередь сканирования содержит только метаданные. Чтение требует точного совпадения заявки и файла", async () => {
  const f = fixture();
  const id = await f.ready();
  await f.submit(await f.attach(id));
  const rows = [...f.inbox.values(), {id: "no-package", subj: "Демо", text: "https://example.org"}];
  const {items} = await f.queueUploads(rows);
  assert.deepEqual(items, [
    {id: ticket, subj: "Новый проект", urls: ["https://example.org/demo"],
      upload: {id, ext: "zip", size: bytes.length, sha256: hash(bytes), parts: 2}},
    {id: "no-package", subj: "Демо", urls: ["https://example.org"]}
  ]);
  const request = {id: ticket, upload: id, part: 0};
  await reject(f.forScanner({...request, id: "no-package"}), 404);
  await reject(f.forScanner({...request, upload: "different"}), 404);
  await reject(f.forScanner({...request, part: 2}), 400);
  const restored = await Promise.all([0, 1].map(async part =>
    Buffer.from((await f.forScanner({...request, part})).data, "base64")));
  assert.ok(Buffer.concat(restored).equals(bytes));
  f.chunks.get(id + "/0").payload = "bad";
  await reject(f.forScanner(request), 503);
});

test("Сканер проверяет версию, откладывает сбой, оставляет ручную проверку и блокирует опасный файл", async () => {
  const f = fixture();
  const id = await f.ready();
  await f.submit(await f.attach(id));
  const rows = [...f.inbox.values()];
  const check = (scan, patch = {}, verdict = "ok") => f.parseScan({
    upload: {id, size: bytes.length, sha256: hash(bytes), scan, ...patch},
    verdict, res: {lines: ["Антивирус"], run: "local"}
  }, ticket);
  await reject(check("clean", {id: "other"}), 409);
  await reject(check("clean", {size: 1}), 409);
  await reject(check("clean", {sha256: hash("other")}), 409);
  await reject(check("unknown"), 409);
  await reject(f.parseScan({verdict: "ok"}, ticket), 409);
  assert.equal(await check("error"), null);
  assert.deepEqual((await f.queueUploads(rows)).items, []);
  f.advance(20 * 60 * 1000 + 1);
  assert.equal((await f.queueUploads(rows)).items.length, 1);
  const clean = await check("clean");
  assert.equal(clean.verdict, "warn");
  assert.deepEqual(JSON.parse(clean.res).upload, {id, size: bytes.length, sha256: hash(bytes), scan: "clean"});
  assert.equal((await check("clean", {}, "bad")).verdict, "bad");
  assert.equal((await check("bad")).verdict, "bad");
  assert.equal((await check("error", {}, "bad")).verdict, "bad");
});
