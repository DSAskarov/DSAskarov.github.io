"""Offline publication checks. Run python3 tests/admin_test.py . with Playwright.
Set CHROMIUM for a nonstandard executable. All requests and file downloads
are intercepted inside a fresh browser context. Nothing is published or sent.
"""
import argparse
import json
import mimetypes
import os
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


SITE = "https://dsaskarov.github.io"
CORS = {"Access-Control-Allow-Origin": SITE,
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"}
TICKET = "mock1234000001"
WORK = "new-" + "0" * 20
CONTACT = "contact@example.org"
NICK = "TestAuthor"
TITLE = "Маяк для теста"
DESC = "Проведите лодку к берегу за три минуты."
DEMO = "https://example.org/play/" + "a" * 165
FULL = "https://example.org/release/v1.zip"
BASE = dict(id="c-first", t="Тихий таймер", a="Other", c="app", d="Простой таймер для учебных занятий.",
            g="Обучение", demoUrl="https://example.org/timer", dlUrl="", par="", chg="")


def submission(price="Бесплатно", status="work", linked="", author=True):
    text = "\n".join(["Категория: ИИгра", "Название: " + TITLE, "Жанр: Аркада", "Описание: " + DESC,
                      "Демо: " + DEMO, "Полная версия: " + FULL, "Цена: " + price,
                      "Релиз: https://example.org/proof", "Лицензия и права: PrivateLicenseMemo",
                      "Открытый код: нет", "Оригинал", "Ник автора: " + NICK,
                      "Автор заявляет о наличии прав и согласен на публикацию ника. Необходима проверка.",
                      "Аккаунт автора: " + NICK])
    return dict(subj="Новый проект: " + TITLE, id=TICKET, text=text, st=status, stT="В работе",
                ts=1700000000000, note="InternalMemo", contact=CONTACT,
                acc=dict(nick=NICK, pid=linked, workId=linked or WORK) if author else None)


PART = 393216
SAMPLE = b"fixture!" * (PART // 8) + b"test"
DIGEST = sha256(SAMPLE).hexdigest()
META = dict(ext="zip", size=len(SAMPLE), sha256=DIGEST)


def run_case(browser, root, width, role):
    admin = role == "admin"
    errors, dialogs, actions = [], [], []
    queue = [dict(submission(), upload=META), submission(price="125 ₽"), submission(status="new"),
             submission(linked=BASE["id"]), submission(author=False), submission(),
             dict(submission(), upload=dict(META, size=16*1024*1024+1)),
             dict(submission(), upload=dict(META, ext="pdf"))]
    for i, ticket in enumerate(queue[1:], 2):
        ticket["id"] = TICKET[:-1] + str(i)
    state = dict(version=1, stamp=0, confirm=False, items=[dict(pid=BASE["id"], title=BASE["t"],
                 hidden=False, active=True)], download="short", draft=None, fail=False)

    def catalog(body):
        action = body["action"]
        actions.append(action)
        assert admin and body.pop("k") == "ms.test"
        if action == "list":
            return dict(ok=True, version=state["version"], items=state["items"], used=213, capacity=1048576)
        if action == "inspect":
            part = body["part"]
            assert part in (0, 1)
            assert body == dict(op="catalog", action=action, ticket=TICKET, sha256=DIGEST, part=part)
            data = SAMPLE[part*PART:(part+1)*PART]
            if state["download"] == "short":
                data = data[:-4]
            elif state["download"] == "corrupt":
                data = b"!" + data[1:]
            return dict(data=b64encode(data).decode())
        assert body["reviewed"] is True
        if action in ("hide", "restore"):
            assert set(body) == {"op", "action", "pid", "version", "reviewed"}
            if state["version"] != body["version"]:
                return dict(error="Каталог изменился.")
            item = next(i for i in state["items"] if i["pid"] == body["pid"])
            item.update(hidden=action == "hide", active=action == "restore")
            state["version"] += 1
            return dict(ok=True)
        assert action in ("preview", "publish")
        assert body["ticket"] in (TICKET, queue[5]["id"])
        card = body["card"]
        expected = dict(id="c-mayak", a=NICK, c="game", t=TITLE, d=DESC, g="Аркада",
                        demoUrl=DEMO, dlUrl="", par="", chg="")
        if body["ticket"] == queue[5]["id"] and card["dlUrl"]:
            expected["dlUrl"] = FULL
        assert card == expected
        assert not any(key in json.dumps(card) for key in (TICKET, CONTACT, WORK, "InternalMemo", "PrivateLicenseMemo"))
        if action == "preview":
            assert set(body) == {"op", "action", "ticket", "card", "reviewed"} | ({"checkedSha"} if body["ticket"] == TICKET else set())
            if body["ticket"] == TICKET: assert body["checkedSha"] == DIGEST
            if state.get("blocked"):
                return dict(error="Подтвердите авторство.")
            state["stamp"] += 1
            state["draft"] = dict(body, action="publish", stamp=str(state["stamp"]))
            attachment = dict(sha256="0" * 64 if state.get("stale") else DIGEST)
            return dict(ok=True, stamp=str(state["stamp"]), card=dict(card, t="Сверено · " + TITLE),
                        upload=attachment if body["ticket"] == TICKET else None,
                        verdict="warn" if body["ticket"] == TICKET else "ok")
        assert body == state["draft"]
        if state["fail"]:
            return dict(error="Заявка изменилась.")
        state["items"].append(dict(pid=card["id"], title=TITLE, hidden=False, active=True))
        queue[0]["acc"].update(pid=card["id"], workId=card["id"])
        state["version"] += 1
        return dict(ok=True, pid=card["id"])

    def intercept(route):
        req = route.request
        u = urlsplit(req.url)
        if u.hostname == "dsaskarov.github.io" and req.method == "GET":
            if u.path == "/community.json":
                errors.append("Unexpected request to a static catalogue")
            path = (root / unquote(u.path).lstrip("/")).resolve()
            if root in path.parents and path.is_file():
                return route.fulfill(path=path, content_type=(mimetypes.guess_type(path)[0] or "text/plain") + "; charset=utf-8")
            return route.abort()
        if u.hostname != "functions.yandexcloud.net":
            if req.method != "GET" or u.hostname in ("github.com", "example.org"):
                errors.append(("unexpected request", req.method, u.hostname))
            return route.abort()
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        action = parse_qs(u.query).get("a", [""])[0]
        body = req.post_data_json if req.post_data else {}
        op = body.get("op")
        data = {"items": []}
        if action == "mod":
            if op == "me":
                data = dict(name="Test", role=role, title="Test", roles={}, perms=["q:publish"], ban=0)
            elif op == "queue":
                data = dict(items=queue)
            elif op == "creators" and body.get("action") == "list":
                data = dict(version=1, founders=[], claims=[])
            elif op == "catalog":
                data = catalog(body)
            elif op not in ("newsList", "all", "log") and not body.get("get"):
                errors.append(op)
        elif req.method != "GET":
            errors.append(action)
        return route.fulfill(json=data, headers=CORS, status=409 if "error" in data else 200)

    context = browser.new_context(viewport=dict(width=width, height=830), locale="ru-RU", service_workers="block")
    context.route("**/*", intercept)
    context.add_init_script("""window.downloads=[];
      URL.createObjectURL = blob => { window.savedBlob=blob;return 'blob:https://dsaskarov.github.io/fixture' };
      URL.revokeObjectURL = () => {};
      HTMLAnchorElement.prototype.click = function() { window.downloads.push(this.download) };""")
    page = context.new_page()
    page.set_default_timeout(3900)
    page.on("pageerror", lambda exc: errors.append(str(exc)))

    def respond(dialog):
        dialogs.append(dialog.message)
        if state["confirm"]:
            dialog.accept()
        else:
            dialog.dismiss()

    page.on("dialog", respond)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth+1"), (role, width, "page width")
        assert page.locator("#secQ").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1"), (role, width, "queue width")

    try:
        page.goto(SITE + "/mod.html")
        page.evaluate("login('ms.test')")
        rows = page.locator("#queue .it")
        expect(rows).to_have_count(len(queue))
        page.locator("#publicationManual>summary").click()
        expect(page.locator("#admin-guide")).to_be_visible()
        fits()
        page.locator("#publicationManual>summary").click()
        expect(rows.nth(3).locator("a")).to_have_attribute("href", "./?project=c-first#catalog")
        for i in (3, 4):
            expect(rows.nth(i).locator(".pubbuild")).to_have_count(0)
        if not admin:
            expect(page.locator(".pubbuild")).to_have_count(0)
            expect(page.locator("#dsaCreatorPanel")).to_be_hidden()
            assert not actions, actions
        else:
            for n, phrase in ((1, "только бесплатные"), (2, "В работу"), (6, "сверить данные"), (7, "сверить данные")):
                helper = rows.nth(n).locator(".pubbuild")
                helper.locator("summary").click()
                expect(helper).to_contain_text(phrase)
                expect(helper.locator("button")).to_have_count(0)
            for i in (5, 0):
                helper = rows.nth(i).locator(".pubbuild")
                helper.locator("summary").click()
                field = lambda name: helper.get_by_label(name, exact=True)
                preview = helper.get_by_role("button", name="Предпросмотр", exact=True)
                publish = helper.get_by_role("button", name="Опубликовать", exact=True)
                status = helper.locator('[role="status"]')
                expect(field("Название")).to_have_value(TITLE)
                expect(field("Демо")).not_to_be_editable()
                expect(field("Ник автора")).not_to_be_editable()
                expect(publish).to_be_disabled()
                field("ID карточки").fill("c-mayak")
                fits()

                def checks():
                    for label in ("Проверил права", "Проверил именно", "В карточке только"):
                        helper.get_by_label(label).check()

                def blocked(phrase):
                    preview.click()
                    expect(status).to_contain_text(phrase)
                    expect(publish).to_be_disabled()
                    expect(helper.locator(".pubout")).to_be_empty()

                if i == 5:
                    blocked("три проверки")
                    checks()
                    field("Описание").fill(CONTACT)
                    checks()
                    blocked("контакт")
                    field("Описание").fill(DESC)
                    state["blocked"] = True
                    checks()
                    blocked("Подтвердите авторство")
                    expect(helper.locator("input:checked")).to_have_count(0)
                    state["blocked"] = False
                    checks()
                    preview.click()
                    expect(status).to_contain_text("Предпросмотр готов")
                    expect(helper.locator(".pubout")).not_to_contain_text(FULL)
                    helper.get_by_label("Разрешено опубликовать").check()
                    blocked("три проверки")
                    checks()
                    preview.click()
                    expect(helper.locator(".pubout")).to_contain_text(FULL)
                    expect(publish).to_be_enabled()
                    field("Название").fill("Новое название")
                    blocked("три проверки")
                    continue

                expect(helper.get_by_text("SHA-256 · " + DIGEST, exact=True)).to_be_visible()
                expect(helper).not_to_contain_text(FULL)
                expect(preview).to_be_disabled()
                expect(helper.get_by_label("Проверил вложение")).to_be_disabled()
                inspect = helper.get_by_role("button", name="Скачать для проверки")
                for mode, text in (("short", "проверенную часть"), ("corrupt", "SHA-256 не совпадает")):
                    state["download"] = mode
                    inspect.click()
                    expect(helper).to_contain_text(text)
                    expect(preview).to_be_disabled()
                    assert page.evaluate("downloads") == []
                state["download"] = "valid"
                inspect.click()
                expect(helper).to_contain_text("Размер и SHA-256 совпали")
                assert page.evaluate("downloads") == ["review-" + DIGEST[:12] + ".zip.quarantine"]
                assert page.evaluate("savedBlob.size") == len(SAMPLE)
                assert page.evaluate("savedBlob.type") == "application/octet-stream"
                assert actions.count("inspect") == 5

                state["stale"] = True
                helper.get_by_label("Проверил вложение").check()
                checks()
                blocked("Вложение изменилось")
                expect(helper.locator("input:checked")).to_have_count(0)
                state["stale"] = False
                for conflict in (True, False):
                    state["fail"] = conflict
                    helper.get_by_label("Проверил вложение").check()
                    checks()
                    preview.click()
                    expect(status).to_contain_text("Есть замечания")
                    expect(helper.locator(".pubout")).to_contain_text("Сверено · " + TITLE)
                    expect(helper.locator(".pubout").get_by_text(DIGEST)).to_be_visible()
                    expect(publish).to_be_enabled()
                    fits()
                    publish.click()
                    if conflict:
                        expect(status).to_contain_text("Заявка изменилась")
                        expect(helper.locator("input:checked")).to_have_count(0)
                        blocked("три проверки")
            expect(rows.first.locator(".pubbuild")).to_have_count(0)
            expect(rows.first.locator("a")).to_have_attribute("href", "./?project=c-mayak#catalog")
            panel = page.locator(".pubbuild").filter(has_text="Выпущенные проекты")
            expect(panel).to_contain_text("Занято 213")
            project = panel.locator(".it").filter(has_text=TITLE)
            expect(project.locator("a")).to_have_attribute("href", "./?project=c-mayak#catalog")
            hide = project.get_by_role("button", name="Снять", exact=True)
            restore = project.get_by_role("button", name="Вернуть", exact=True)
            hide.click()
            assert not actions.count("hide")
            state.update(confirm=True, version=state["version"] + 1)
            hide.click()
            expect(panel).to_contain_text("Каталог изменился")
            hide.click()
            expect(project).to_contain_text("снято с публикации")
            expect(project.locator("a")).to_have_count(0)
            state["confirm"] = False
            restore.click()
            assert not actions.count("restore")
            state["confirm"] = True
            restore.click()
            expect(project).to_contain_text("в каталоге")
            expect(hide).to_be_visible()
            assert len(dialogs) == 5 and all(TITLE in dialog for dialog in dialogs)
            assert actions.count("hide") == 2 and actions.count("restore") == 1
            assert actions.count("publish") == 2 and actions.count("preview") == 6
            fits()
        assert not errors, errors
        print(width, role, "OK · no network, no changes")
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("site", type=Path)
    root = parser.parse_args().site.resolve()
    for file in ("mod.html", "publication-admin.js", "community.js"):
        assert (root / file).is_file(), root / file
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"),
                                     args=["--disable-gpu", "--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            for width in (360, 1280):
                for role in ("pub", "admin"):
                    run_case(browser, root, width, role)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
