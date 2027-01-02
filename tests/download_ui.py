"""Offline UI and integrity checks. Run python tests/download_ui.py with Playwright.
Set CHROMIUM to a local browser executable if the bundled copy isn't available.
Host resolution is disabled. Every page and API response uses local fixtures.
"""
import base64
import hashlib
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://dsaskarov.github.io"
API = "https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=publicFile"
PAGE = ORIGIN + "/download.html#"
PART = 393216
CORS = {"Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS"}
FILE = b"fixture-data-only!!" * (PART // 18 + 1)
SHA = hashlib.sha256(FILE).hexdigest()
META = dict(ok=True, ext="zip", size=len(FILE), sha256=SHA, parts=2,
            title="Проверка целостности и доступности бесплатного выпуска")


def exercise(browser, width, scheme):
    ctx = browser.new_context(accept_downloads=True, locale="ru-RU", service_workers="block",
                              viewport={"width": width, "height": 800}, color_scheme=scheme)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    errors, requests, downloads, pending = [], [], [], []
    mode = ""
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("download", lambda item: downloads.append(item))
    page.add_init_script("""{
      const original=window.fetch;
      window.fetch=(url,options)=>{
        if(options.method!=="POST"||options.credentials!=="omit"||options.cache!=="no-store"||
           options.redirect!=="error")throw Error("Unexpected request options");
        return original(url,options)
      };
    }""")

    def intercept(route):
        req = route.request
        for name in ("download.html", "download.js"):
            if req.url == ORIGIN + "/" + name and req.method == "GET":
                return route.fulfill(path=ROOT / name)
        if req.url != API:
            errors.append(req.url)
            return route.abort()
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        if req.method != "POST" or "cookie" in req.headers or "referer" in req.headers:
            errors.append("Unexpected request")
            return route.abort()
        body = req.post_data_json
        requests.append(body)
        pid = "c-" + mode
        if body.get("pid") != pid:
            errors.append("Wrong PID")
            return route.abort()
        if "part" not in body:
            assert body == {"pid": pid}
            result = META.copy()
            if mode in ["apk", "exe"]:
                result["ext"] = mode
            if mode == "ext":
                result["ext"] = "html"
            if mode == "big":
                result.update(size=16 * 1024 * 1024 + 1, parts=43)
            if mode == "count":
                result["parts"] += 1
            if mode == "gone" and len(requests) > 1:
                return route.fulfill(status=404, json={"error": "removed"}, headers=CORS)
            if mode == "new" and len(requests) > 1:
                result["sha256"] = "1" * 64
            return route.fulfill(json=result, headers=CORS)
        part = body["part"]
        assert part in (0, 1)
        assert body == {"pid": pid, "part": part, "sha256": SHA}
        if mode in ("cancel", "move") and part == 1:
            pending.append(route)
            return
        if mode == "withdraw" and part == 1:
            return route.fulfill(status=404, json={"error": "removed"}, headers=CORS)
        if mode == "retry" and len(requests) == 2:
            return route.fulfill(status=503, json={"error": "maintenance"}, headers=CORS)
        piece = FILE[part * PART:(part + 1) * PART]
        if mode == "wrong" and part == 1:
            piece = b"X" + piece[1:]
        if mode == "short":
            piece = piece[:-1]
        encoded = base64.b64encode(piece).decode("ascii") if mode != "invalid" else "!!!"
        return route.fulfill(json={"data": encoded}, headers=CORS)

    ctx.route("**/*", intercept)
    msg = page.locator("#message")
    save = page.locator("#download")
    retry = page.locator("#retry")

    def fits():
        assert not errors, errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        assert not page.locator("object,embed,iframe").count()

    def open_case(case):
        nonlocal mode
        mode = case
        requests.clear()
        page.goto(PAGE + "c-" + case)
        expect(page.locator("#name")).to_have_text("c-" + case + "." + (case if case in ["apk", "exe"] else "zip"))
        expect(save).to_be_visible()
        expect(page.locator("#hash")).to_have_text(SHA)
        assert requests == [{"pid": "c-" + case}]
        fits()

    page.goto(PAGE + "no-id")
    expect(msg).to_contain_text("Откройте карточку")
    assert not requests
    fits()
    for mode in ("ext", "big", "count"):
        page.goto(PAGE + "c-" + mode)
        expect(msg).to_contain_text("некорректные данные")
        expect(save).to_be_hidden()
        expect(retry).to_be_visible()
    for case, message in (("short", "некорректные данные"), ("invalid", "некорректные данные"),
                          ("wrong", "не совпала"), ("withdraw", "снята"), ("gone", "снята"),
                          ("new", "обновил версию")):
        open_case(case)
        save.click()
        expect(msg).to_contain_text(message)
        expect(retry).to_be_visible()
        assert not downloads
        if case == "withdraw":
            assert len(requests) == 3
        fits()
    open_case("cancel")
    with page.expect_request(lambda r: r.url == API and r.method == "POST" and r.post_data_json.get("part") == 1):
        save.click()
    expect(msg).to_contain_text("часть 2")
    expect(page.locator("#progress")).to_have_js_property("value", PART)
    page.locator("#cancel").click()
    expect(msg).to_contain_text("отменена")
    assert not downloads
    open_case("move")
    with page.expect_request(lambda r: r.url == API and r.method == "POST" and r.post_data_json.get("part") == 1):
        save.click()
    expect(msg).to_contain_text("часть 2")
    for case in ("retry", "exe", "apk"):
        open_case(case)
        with page.expect_download() as downloaded:
            save.click()
        item = downloaded.value
        assert item.suggested_filename == "c-" + case + "." + ("zip" if case == "retry" else case)
        assert item.path().read_bytes() == FILE
        item.delete()
        expect(msg).to_contain_text("SHA-256 совпала")
        assert [x.get("part") for x in requests] == (
            [None, 0, 0, 1, None] if case == "retry" else [None, 0, 1, None])
        fits()
    for route in pending:
        route.abort()
    assert len(downloads) == 3
    ctx.close()
    print("PASS", width, scheme, "hash, parts, withdrawal, retry, cancellation, navigation, ZIP/APK/EXE")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),
                                     args=["--disable-gpu", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            exercise(browser, 360, "dark")
            exercise(browser, 1280, "light")
        finally:
            browser.close()
