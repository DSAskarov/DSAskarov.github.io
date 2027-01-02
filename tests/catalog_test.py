"""Offline test for the published catalogue. From the repository run python tests/catalog_test.py"""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlparse,parse_qs
import os,json

root=Path(__file__).resolve().parents[1]
url="https://dsaskarov.github.io/"
project=dict(id="c-game",a="АвторТеста",t="Маяк в тумане",d="Управляйте лодкой стрелками на клавиатуре.",g="Аркада",c="game",demoUrl=url+"igra.html#g=abc_123",dlUrl="",par="",chg="")
app=dict(project,id="c-diary",t="Пример дневника",c="app",g="Заметки",demoUrl="https://example.org/app",dlUrl="https://example.org/free.zip")
remix=dict(project,id="c-remix",t="Маяк на двоих",a="Команда",par="c-game",chg="Версия для двух игроков")
def run(browser,width):
    errors=[]
    context=browser.new_context(viewport={"width":width,"height":864},service_workers="block",locale="ru-RU")
    hosted=dict(project,id="c-hosted",t="Маяк для ПК",dlUrl=url+"download.html#c-hosted")
    fixtures=[project,app,remix,hosted]
    def intercept(route):
        req=route.request;u=urlparse(req.url)
        if req.url.startswith(url):
            if u.path=="/community.json":
                return route.fulfill(json={"version":1,"projects":fixtures})
            path=(root/(u.path.lstrip("/") or "index.html")).resolve()
            if root in path.parents and path.is_file():return route.fulfill(path=path)
        if u.hostname=="functions.yandexcloud.net":
            a=parse_qs(u.query).get("a",[""])[0]
            if a=="published":return route.fulfill(json={"version":1,"projects":fixtures},headers={"Access-Control-Allow-Origin":url.rstrip("/")})
            if a in ["mod","submit","elogin","ulogin","plogin","post"]:errors.append(a)
            return route.fulfill(json={"items":[],"ok":True,"enabled":False},headers={"Access-Control-Allow-Origin":url.rstrip("/")})
        return route.abort()
    context.route("**/*",intercept)
    p=context.new_page()
    p.set_default_timeout(3700)
    p.on("pageerror",lambda e: errors.append(str(e)))
    def fits():
        assert not errors,errors
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
    for item in fixtures:
        p.goto(url+"?project="+item["id"]+"#catalog")
        expect(p.locator("#dlg h2").first).to_have_text(item["t"])
        expect(p.locator("#dlg [data-demo]")).to_have_attribute("href",item["demoUrl"])
        if item==hosted:
            expect(p.locator('#dlg a[href="./download.html#c-hosted"]')).to_be_visible()
            expect(p.locator("#dlg [data-dl]")).to_have_count(0)
        elif item["dlUrl"]:expect(p.locator("#dlg [data-dl]")).to_have_attribute("href",item["dlUrl"])
        if item["par"]:expect(p.locator("#dlg")).to_contain_text(project["t"])
        fits()
    p.goto(url+"#games")
    p.keyboard.press("Escape")
    expect(p.locator("#catAction")).to_have_attribute("href","kak-opublikovat.html")
    expect(p.locator("#workshopShortcut")).to_be_visible()
    expect(p.locator('#grid [data-id=c-game]')).to_be_visible()
    fits()
    p.goto(url+"kak-opublikovat.html")
    expect(p.locator("#step")).to_contain_text("Почта")
    assert p.evaluate("PROJ.some(x=>x.id==='c-remix')")
    fits()
    p.goto(url+"publication.html")
    p.locator("main input").first.check()
    expect(p.locator("nav .cta").first).to_have_attribute("href","kak-opublikovat.html")
    fits()
    fixtures.append(dict(project,id="c-broken",t="Закрытая версия",contact="private"))
    p.goto(url+"#catalog")
    expect(p.get_by_text("Проекты сообщества временно недоступны",exact=False)).to_be_visible()
    expect(p.locator("#grid [data-id=p17]")).to_be_visible()
    fits()
    context.close()
    print("PASS",width,"deep links, demo, file, parent, wizard, guide and fallback")
if __name__=="__main__":
    with sync_playwright() as pw:
        exe=os.getenv("CHROMIUM")
        b=pw.chromium.launch(executable_path=exe,args=["--disable-gpu","--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            for w in [360,1280]:run(b,w)
        finally:b.close()
