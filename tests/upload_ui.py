"""Offline publication upload checks. CHROMIUM=/path/to/chromium python tests/upload_ui.py ."""
import argparse
import base64
import hashlib
import json
import mimetypes
import os
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


ORIGIN = "https://dsaskarov.github.io"
URL = ORIGIN + "/kak-opublikovat.html"
HEADERS = {
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}
ME = {"nick": "TestAuthor", "named": True, "since": 1000}
KEY = "iigry-pubwiz:TestAuthor:1000"
TOKEN = "S" * 43
ID = "abc123de" * 4
PART = 393216
DATA = b"PK\x03\x04" + bytes(range(256)) * (PART // 128) + b"test"
HASH = hashlib.sha256(DATA).hexdigest()
FILENAME = "private-name.ZIP"
DEMO = "https://example.org/demo"
DRAFT = {
    "i": 4, "title": "Мой таймер", "genre": "Утилита",
    "desc": "Таймер для учёта времени на упражнения.",
    "demo": DEMO, "proof": "https://example.org/release",
    "license": "Все права на проект принадлежат мне.",
    "pr": {"demo": {"url": DEMO, "st": "y"}},
    "own": True, "pub": True, "rules": True,
}


def run(browser, root, width):
    context = browser.new_context(viewport={"width": width, "height": 830}, locale="ru-RU",
                                  offline=True, service_workers="block")
    capability = "offline"
    mode = "cancel"
    received, attempts, begins, submits, errors = {}, [], [], [], []
    held = []
    account = ME.copy()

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
            return route.fulfill(status=204, headers=HEADERS)
        action = parse_qs(url.query).get("a", [""])[0]
        body = req.post_data_json if req.post_data else {}
        status = 200
        if action == "ping":
            assert req.method == "GET" and not body
            if capability == "offline":
                return route.abort()
            result = {"ok": True, "uploads": True, "publishing": capability == "on"}
        elif action == "published":
            result = {"version": 1, "projects": []}
        elif action == "status":
            result = {"maint": False}
        elif action == "cfg":
            result = {"captcha": ""}
        elif action == "u" and body.get("op") in ("me", "whoami"):
            result = {"user": account} if body["op"] == "me" else account
        elif action == "u" and body.get("op") == "projectUpload":
            assert req.method == "POST" and body["token"] == TOKEN
            assert FILENAME not in req.post_data
            step = body["step"]
            if step == "begin":
                begins.append(body)
                if mode == "cancel":
                    held.append(route)  # Simulate a pending request until the browser cancels it.
                    return
                if mode == "rate":
                    return route.fulfill(status=429, json={"error": "Лимит загрузок"}, headers=HEADERS)
                assert body == {"token": TOKEN, "op": "projectUpload", "step": step,
                                "size": len(DATA), "sha256": HASH, "ext": "zip"}
                result = {"ok": True, "id": ID, "partSize": PART, "parts": 3,
                          "received": sorted(received), "ready": mode == "ready"}
            elif step == "part":
                assert body["id"] == ID
                part = body["part"]
                attempts.append(part)
                data = base64.b64decode(body["data"], validate=True)
                assert data == DATA[part * PART:(part + 1) * PART]
                if mode == "interrupt" and part == 1:
                    status, result = 503, {"error": "Временный сбой"}
                else:
                    received[part] = data
                    result = {"ok": True}
            else:
                assert step == "finish" and body["id"] == ID
                assert b"".join(received[i] for i in range(3)) == DATA
                result = {"ok": True, "ready": True}
        elif action == "submit":
            submits.append(body)
            if len(submits) == 1:
                status, result = 401, {"error": "captcha"}
            elif len(submits) == 2:
                status, result = 409, {"error": "Срок загрузки истёк."}
            else:
                result = {"id": "test12345678", "ok": True}
        elif action == "ticket":
            result = {"st": "В работе", "replies": []}
        else:
            errors.append((action, body.get("op")))
            return route.abort()
        return route.fulfill(status=status, headers=HEADERS, json=result)

    context.route("**/*", intercept)
    context.add_init_script(f"""
        localStorage.setItem('iigry-sess','{TOKEN}');
        if(!localStorage.getItem('{KEY}'))localStorage.setItem('{KEY}',JSON.stringify({json.dumps(DRAFT)}));
    """)
    page = context.new_page()
    page.set_default_timeout(6500)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    el = page.locator
    step, full, file = el("#step"), el("[data-field=full]"), el("#packageFile")
    start, consent, status = el("#uploadStart"), el("#packageConsent"), el("#uploadStatus")
    next_btn = el("#next")

    def choose(name=FILENAME, data=DATA):
        file.set_input_files({"name": name, "mimeType": "application/octet-stream", "buffer": data})

    def saved():
        raw = page.evaluate("k => localStorage.getItem(k)", KEY)
        assert TOKEN not in raw and FILENAME not in raw and len(raw) < 4000
        return json.loads(raw)

    def restore(draft):
        page.evaluate("([k,d]) => localStorage.setItem(k, JSON.stringify(d))", [KEY, draft])
        page.reload()
        expect(full).to_be_visible()

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1"), "horizontal overflow"

    try:
        page.goto(URL)
        expect(full).to_be_enabled()
        expect(el("#packageBox")).to_be_hidden()
        expect(next_btn).to_be_enabled()
        capability = "disabled"
        restore(DRAFT)
        expect(el("#packageBox")).to_be_hidden()
        capability = "on"
        restore({**DRAFT, "price": 100})
        expect(file).to_be_visible()
        expect(file).to_be_disabled()
        restore(DRAFT)
        expect(file).to_be_enabled()
        full.fill("https://example.org/project.zip")
        expect(file).to_be_disabled()
        full.fill("")
        for name, data in [("invalid.txt", b"test"), ("empty.exe", b"")]:
            choose(name, data)
            expect(status).to_contain_text("непустой")
            expect(start).to_be_hidden()
        file.evaluate("""input => {
            const dt=new DataTransfer();
            dt.items.add(new File([new Uint8Array(16*1024*1024+1)],'large.apk'));
            input.files=dt.files;input.dispatchEvent(new Event('change'))
        }""")
        expect(status).to_contain_text("16 МиБ")
        choose("release.exe", b"M")
        expect(start).to_be_visible()
        expect(start).to_be_disabled()
        choose()
        fits()
        expect(start).to_be_disabled()
        expect(full).to_be_disabled()
        expect(next_btn).to_be_disabled()
        assert not begins
        consent.check()
        account.update(nick="SomebodyElse")
        start.click()
        expect(status).to_contain_text("Сменился аккаунт")
        assert not begins
        account.update(ME)
        with page.expect_request(lambda req: '"step":"begin"' in (req.post_data or "")):
            start.click()
        expect(el("#prev")).to_be_disabled()
        el("#uploadCancel").click()
        expect(status).to_contain_text("остановлена")
        held.pop().abort()
        expect(el("#prev")).to_be_enabled()
        el("#uploadClear").click()
        expect(full).to_be_enabled()
        expect(next_btn).to_be_enabled()
        assert saved()["upload"] is None
        mode = "rate"
        choose("release.apk", b"PK")
        consent.check()
        start.click()
        expect(status).to_contain_text("Лимит загрузок")
        assert begins[-1]["ext"] == "apk" and len(begins) == 2
        mode = "interrupt"
        choose()
        expect(consent).not_to_be_checked()
        consent.check()
        start.click()
        expect(status).to_contain_text("Временный сбой")
        assert attempts == [0, 1, 1, 1]
        assert el("#packageBox progress").evaluate("a=>a.value") == PART
        draft = saved()
        assert draft["upload"]["ready"] is False
        assert all(not draft[c] for c in ("own", "pub", "rules"))
        mode = "resume"
        page.reload()
        expect(file).to_be_enabled()
        expect(next_btn).to_be_disabled()
        choose(data=b"Changed")
        consent.check()
        start.click()
        expect(status).to_contain_text("Файл изменился")
        choose()
        consent.check()
        start.click()
        expect(status).to_contain_text("Загружено")
        assert attempts == [0, 1, 1, 1, 1, 2]
        ready = saved()
        assert ready["upload"]["ready"] is True and ready["upload"]["sha256"] == HASH
        restore({**ready, "upload": {**ready["upload"], "expiresAt": 1}})
        expect(step).to_contain_text("Срок загрузки истёк")
        expect(next_btn).to_be_disabled()
        el("#uploadClear").click()
        expect(next_btn).to_be_enabled()
        # Re-attach the same quarantined package without transferring its bytes twice.
        mode = "ready"
        choose()
        consent.check()
        start.click()
        expect(status).to_contain_text("Загружено")
        assert attempts == [0, 1, 1, 1, 1, 2]
        capability = "offline"
        restore(ready)
        expect(next_btn).to_be_disabled()
        el("#uploadClear").click()
        expect(full).to_be_enabled()
        expect(next_btn).to_be_enabled()
        capability = "on"
        restore(ready)
        expect(full).to_be_disabled()
        expect(next_btn).to_be_enabled()
        el("[data-field=demo]").fill("")
        expect(next_btn).to_be_disabled()
        el("[data-field=demo]").fill(DEMO)
        next_btn.click()
        expect(el("[data-field=price]")).to_be_disabled()
        expect(el("[data-field=mode]")).to_be_disabled()
        next_btn.click()
        for key in ("own", "pub", "rules"):
            el(f"[data-field={key}]").check()
        next_btn.click()
        expect(step).to_contain_text("ZIP ·")
        expect(step).to_contain_text("байт")
        fits()
        el("#send").click()
        expect(step).to_contain_text("на шаге 5 уберите вложение")
        assert len(submits) == 2
        el("#send").click()
        expect(step).to_contain_text("test12345678")
        assert len(submits) == 3
        for submission in submits:
            assert submission["uploadId"] == ID and submission["token"] == TOKEN
            assert DEMO in submission["text"] and "Полная версия" not in submission["text"]
            assert FILENAME not in json.dumps(submission)
            assert HASH not in submission["text"] and ID not in submission["text"]
        assert not errors, errors
        print(f"PASS {width}px fallback, account, consent, cancel, retry, resume, expiry, submit")
    finally:
        context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path(__file__).resolve().parents[1])
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"), args=["--no-sandbox"])
        root_path = parser.parse_args().root.resolve()
        for viewport_width in (360, 1280):
            run(browser, root_path, viewport_width)
        browser.close()
