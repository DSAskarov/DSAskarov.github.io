"""Offline publication UI regression. Run python3 tests/wizard_test.py . with
Playwright and Chromium (set CHROMIUM when using a nonstandard executable).
No account, network access, upload or real submission is used.
"""
import argparse
import mimetypes
import os
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


ORIGIN = "https://dsaskarov.github.io"
WIZARD = ORIGIN + "/kak-opublikovat.html"
TICKET = "mock1234000001"
WORK = "new-" + "0" * 20
SESSION = "X" * 43
CORS = {
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
}


def run_case(browser, root, width, kind):
    with_file = kind == "app"
    remix = kind == "remix"
    title = "Тихий таймер" if with_file else "Лунная станция"
    # The review step must wrap a long release URL on a narrow phone.
    demo = "https://example.org/" + kind + ("/" + "x" * 190 if with_file else "")
    full = demo + "/download.zip"
    proof = demo + "/releases"
    license_note = "Самостоятельная работа, права на код и оформление у меня."
    if remix:
        license_note = "Версия на основе игры от pixel_ira. Разрешение указано на странице релиза."
    sent, probes, errors = [], [], []
    account = {"nick": "TestAuthor", "named": True, "since": 1000}

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if req.url.startswith(ORIGIN + "/") and req.method == "GET":
            path = (root / unquote(url.path).lstrip("/")).resolve()
            if root in path.parents and path.is_file():
                return route.fulfill(path=path, content_type=mimetypes.guess_type(path)[0])
            return route.fulfill(status=404, body="Missing local file")
        if url.hostname != "functions.yandexcloud.net":
            return route.abort()
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        query = parse_qs(url.query)
        action = query.get("a", [""])[0]
        body = req.post_data_json if req.post_data else {}
        if action == "u" and body.get("op") == "me" and body.get("token") == SESSION:
            result = {"user": account}
        elif action == "u" and body.get("op") == "whoami" and body.get("token") == SESSION:
            result = account
        elif action == "ping":
            result = {"ok": True}
        elif action == "published":
            result = {"version": 1, "projects": []}
        elif action == "status":
            result = {"maint": False}
        elif action == "probe":
            probes.append(body["url"])
            result = {"ok": True, "issues": [], "kind": "file" if probes[-1] == full else "page"}
        elif action == "cfg":
            result = {"captcha": ""}
        elif action == "submit":
            sent.append(body)
            result = {"ok": True, "id": TICKET, "workId": WORK, "reviewReady": with_file}
        elif action == "ticket" and query.get("id") == [TICKET]:
            result = {"st": "В работе", "replies": [], "check": {"verdict": "ok", "lines": []}}
        else:
            errors.append("Unexpected API call: " + action + " " + str(body.get("op", "")))
            return route.abort()
        return route.fulfill(json=result, headers=CORS)

    context = browser.new_context(
        viewport={"width": width, "height": 830}, locale="ru-RU",
        service_workers="block", offline=True,
    )
    try:
        # Supply all assets locally, including from the site's service origin.
        context.route("**/*", intercept)
        context.add_init_script(f"localStorage.setItem('iigry-sess','{SESSION}')")
        page = context.new_page()
        page.set_default_timeout(4000)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(WIZARD + ("#remix=p01" if remix else ""))
        step = page.locator("#step")
        next_btn = page.locator("#next")
        back = page.locator("#prev")

        def field(name):
            return step.locator(f'[data-field="{name}"]')

        def advance():
            expect(next_btn).to_be_enabled()
            next_btn.click()

        if remix:
            expect(field("par")).to_have_value("p01")
            expect(next_btn).to_be_disabled()
            field("chg").fill("Новый режим для двух игроков")
        else:
            expect(step).to_contain_text("TestAuthor")
            advance()
            field("cat").select_option(kind)
            advance()
            expect(field("par")).to_have_value("")
        advance()
        field("title").fill(title)
        field("desc").fill("Кратко")
        expect(next_btn).to_be_disabled()
        field("desc").fill("Первый вариант описания для проверки формы.")
        advance()
        back.click()
        corrected = "Демонстрация проекта с подробным описанием управления."
        field("desc").fill(corrected)
        page.reload()
        expect(field("title")).to_have_value(title)
        expect(field("desc")).to_have_value(corrected)
        advance()
        field("demo").fill(demo)
        expect(next_btn).to_be_disabled()
        step.get_by_role("button", name="Проверить ссылку", exact=True).click()
        expect(next_btn).to_be_enabled()
        if with_file:
            field("full").fill(full)
            expect(next_btn).to_be_disabled()
            # Regression: this button must appear without a reload or step change.
            step.get_by_role("button", name="Проверить полную версию").click()
        advance()
        assert probes == ([demo, full] if with_file else [demo]), probes
        expect(field("price")).to_have_value("0")
        expect(field("open")).not_to_be_checked()
        expect(step.locator("#payFields")).to_be_hidden()
        advance()
        field("proof").fill(proof)
        field("license").fill(license_note)
        for key in ("own", "pub", "rules"):
            expect(next_btn).to_be_disabled()
            expect(page.locator("#send")).to_have_count(0)
            field(key).check()
        if remix:
            # Editing evidence must invalidate both the model and the visible checkmarks.
            license_note += " Материалы согласованы."
            field("license").fill(license_note)
            expect(next_btn).to_be_disabled()
            for key in ("own", "pub", "rules"):
                expect(field(key)).not_to_be_checked()
                field(key).check()
        assert not sent
        advance()
        expect(step).to_contain_text(title)
        expect(step).to_contain_text(corrected)
        expect(step).to_contain_text("Бесплатно")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (
            "Long URL caused horizontal overflow on the review step"
        )
        if remix:
            # A different account on a shared device cannot submit the first draft.
            account.update(nick="SecondAuthor", since=2000)
            page.locator("#send").click()
            expect(page.locator("#send")).to_be_enabled()
            assert not sent
            page.reload()
            expect(step).to_contain_text("SecondAuthor")
            advance()
            advance()
            expect(field("par")).to_have_value("")
            advance()
            expect(field("title")).to_have_value("")
            account.update(nick="TestAuthor", since=1000)
            page.reload()
            expect(step).to_contain_text(corrected)
        page.locator("#send").click()
        expect(step).to_contain_text(TICKET)
        expect(step.locator("#tst")).to_contain_text("В работе")
        expect(step.locator(f'a[href$="otvet.html#{TICKET}"]')).to_be_visible()
        studio = step.locator(f'a[href$="kabinet.html?work={WORK}#studio"]')
        expect(studio).to_be_visible()
        if not with_file:
            expect(studio).to_contain_text("Добавить подтверждение")
        page.reload()
        expect(page.locator("#tst")).to_contain_text("В работе")
        assert len(sent) == 1, "Status page resubmitted the application"
        submission = sent[0]
        assert submission["kind"] == "publish" and submission["token"] == SESSION
        assert submission["proof"] == proof and submission["license"] == license_note
        assert submission["parent"] == ("p01" if remix else "")
        assert submission["contact"] == ""
        if remix:
            assert "Новый режим для двух игроков" in submission["text"]
        assert corrected in submission["text"] and demo in submission["text"]
        assert (full in submission["text"]) == with_file
        assert "Первый вариант" not in submission["text"] and len(submission["text"]) <= 3000
        assert not errors, errors
        print(f"PASS {width}px {kind} draft, checks, consent, submit, status, studio")
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default = Path(__file__).resolve().parents[1]
    parser.add_argument("root", nargs="?", type=Path, default=default if default.is_dir() else Path("."))
    args = parser.parse_args()
    root = args.root.resolve()
    if not (root / "kak-opublikovat.html").is_file():
        parser.error("Expected kak-opublikovat.html in the root directory")
    executable = os.getenv("CHROMIUM")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=executable, args=["--disable-gpu", "--host-resolver-rules=MAP * ~NOTFOUND"]
        )
        try:
            for width in (360, 1280):
                for kind in ("app", "game", "remix"):
                    run_case(browser, root, width, kind)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
