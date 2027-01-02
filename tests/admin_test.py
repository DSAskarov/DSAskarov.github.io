"""Offline publication checks. Run python3 tests/admin_test.py . with Playwright.
Set CHROMIUM for a nonstandard executable. All requests and clipboard writes
are intercepted inside a fresh browser context. Nothing is published or sent.
"""
import argparse
import json
import mimetypes
import os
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


def run_case(browser, root, width, role):
    admin = role == "admin"
    errors, dialogs, writes = [], [], []
    queue = [submission(), submission(price="125 ₽"), submission(status="new"),
             submission(linked=BASE["id"]), submission(author=False)]
    proof = dict(kind="work", status="verified", role="Автор", nick=NICK, pid=WORK,
                 id="fixture-claim", updated=1700000000000)
    state = dict(claims=[proof], verdict="ok", status="В работе", projects=[BASE])

    def intercept(route):
        req = route.request
        u = urlsplit(req.url)
        if u.hostname == "dsaskarov.github.io" and req.method == "GET":
            if u.path == "/community.json":
                return route.fulfill(json={"version": 1, "projects": state["projects"]})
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
        params = parse_qs(u.query)
        action = params.get("a", [""])[0]
        body = req.post_data_json if req.post_data else {}
        op = body.get("op")
        data = {"items": []}
        if action == "ticket":
            if params.get("id") != [TICKET] or req.method != "GET":
                errors.append("Unexpected ticket")
            data = dict(st=state["status"], check=dict(verdict=state["verdict"]))
        elif action == "mod":
            if op == "me":
                data = dict(name="Test", role=role, title="Test", roles={}, perms=["q:publish"], ban=0)
            elif op == "queue":
                data = dict(items=queue)
            elif op == "creators" and body.get("action") == "list":
                data = dict(version=1, founders=[], claims=state["claims"])
            elif op not in ("newsList", "all", "log") and not body.get("get"):
                writes.append(op)
        elif req.method != "GET":
            writes.append(action)
        return route.fulfill(json=data, headers=CORS)

    context = browser.new_context(viewport=dict(width=width, height=830), locale="ru-RU", service_workers="block")
    context.route("**/*", intercept)
    context.add_init_script("""window.copied=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied.push(text)}}});""")
    page = context.new_page()
    page.set_default_timeout(3900)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.dismiss()))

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
        expect(rows.nth(3).locator(".pubbuild")).to_have_count(0)
        expect(rows.nth(4).locator(".pubbuild")).to_have_count(0)
        if not admin:
            expect(page.locator(".pubbuild")).to_have_count(0)
            expect(page.locator("#dsaCreatorPanel")).to_be_hidden()
        else:
            for n, phrase in ((1, "только бесплатные"), (2, "В работу")):
                helper = rows.nth(n).locator(".pubbuild")
                helper.locator("summary").click()
                expect(helper).to_contain_text(phrase)
                expect(helper.locator("button")).to_have_count(0)
            row = rows.first
            helper = row.locator(".pubbuild")
            helper.locator("summary").click()
            field = lambda name: helper.get_by_label(name, exact=True)
            preview = helper.get_by_role("button", name="Предпросмотр", exact=True)
            copy = helper.get_by_role("button", name="Скопировать каталог", exact=True)
            output = field("Проверенный JSON каталога")
            status = helper.locator('[role="status"]')
            expect(field("Название")).to_have_value(TITLE)
            expect(field("Демо")).not_to_be_editable()
            expect(field("Ник автора")).not_to_be_editable()
            expect(copy).to_be_disabled()
            field("ID карточки").fill("c-mayak")
            fits()

            def checks():
                for label in ("Проверил права", "Проверил именно", "В карточке только"):
                    helper.get_by_label(label).check()

            def blocked(phrase):
                preview.click()
                expect(status).to_contain_text(phrase)
                expect(copy).to_be_disabled()
                expect(output).to_be_hidden()

            blocked("три проверки")
            checks()
            state["claims"] = []
            blocked("Подтвердите авторство")
            state["claims"] = [proof, dict(proof, status="disputed")]
            blocked("споре")
            state["claims"] = [proof]
            state["verdict"] = "bad"
            blocked("отчёт")
            state["verdict"] = "ok"
            state["status"] = "Принято"
            blocked("Статус изменился")
            state["status"] = "В работе"
            field("Описание").fill(DESC + " " + TICKET)
            blocked("три проверки")
            checks()
            blocked("номер заявки")
            field("Описание").fill(DESC)
            checks()
            preview.click()
            expect(copy).to_be_enabled()
            state["projects"] = [dict(BASE, d=BASE["d"] + " Исправлено.")]
            copy.click()
            expect(status).to_contain_text("Каталог изменился")
            expect(output).to_be_hidden()
            assert page.evaluate("window.copied") == []
            # A preview must be invalidated even if the public fields are identical.
            for change in ("report", "rights"):
                preview.click()
                expect(copy).to_be_enabled()
                if change == "report":
                    state["verdict"] = "warn"
                else:
                    state["claims"] = [dict(proof, updated=1700000000070)]
                copy.click()
                expect(status).to_contain_text("Отчёт или подтверждение прав изменились")
                expect(helper.get_by_label("Проверил именно")).not_to_be_checked()
                expect(copy).to_be_disabled()
                expect(output).to_be_hidden()
                assert page.evaluate("window.copied") == []
                checks()
            preview.click()
            expect(status).to_contain_text("Есть замечания")
            expect(helper.locator(".pubout")).to_contain_text("?project=c-mayak#catalog")
            fits()
            copy.click()
            expect(output).to_be_visible()
            raw = output.input_value()
            assert page.evaluate("window.copied") == [raw]
            assert all(value not in raw for value in (TICKET, WORK, FULL, CONTACT, "PrivateLicenseMemo", "InternalMemo", "/proof"))
            new = dict(id="c-mayak", a=NICK, c="game", t=TITLE, d=DESC, g="Аркада", demoUrl=DEMO, dlUrl="", par="", chg="")
            assert json.loads(raw) == {"version": 1, "projects": state["projects"] + [new]}
            expect(helper.locator("a")).to_have_attribute("href", "https://github.com/DSAskarov/DSAskarov.github.io/blob/main/community.json")
            expect(row.get_by_placeholder("ID карточки", exact=False)).to_have_value(new["id"])
            fits()
            helper.get_by_label("Разрешено опубликовать").check()
            blocked("три проверки")
            checks()
            preview.click()
            copy.click()
            expect(output).to_be_visible()
            assert json.loads(output.input_value())["projects"][-1] == dict(new, dlUrl=FULL)
            assert not dialogs, dialogs
        assert not errors, errors
        assert not writes, writes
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
