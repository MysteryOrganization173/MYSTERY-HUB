"""Run from the repository root after a production build with Python Playwright.
Use CHROME_BIN to select an installed Chromium. All API replies are synthetic.
"""
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

def bundle(network, size):
    return dict(id=f"{network}-{size}gb", network=network, dataAmount=f"{size}GB",
                validity="30 Days", priceGhc=5*size, amountPesewas=500*size, isActive=True)


def run(browser, base, width):
    page = browser.new_page(viewport={"width":width,"height":820}, service_workers="block", reduced_motion="reduce")
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    attempts = 0
    fixtures = {
        "operating-mode": dict(mode="DATA_ONLY",revision="fixture",newPaystackPayments=True,
                               presentation="DATA_ONLY_WEBSITE",databaseAvailable=True),
        "status": dict(active=False,pack=None,phase="off",source="server"),
        "service-status": dict(version="fixture",controls=[],announcements=[]),
        "products": dict(version="fixture",products=[bundle("mtn",1),bundle("airteltigo",2),bundle("telecel",10)]),
    }

    def route(request):
        nonlocal attempts
        url = request.request.url
        if not url.startswith(base+"/"):
            return request.abort()
        path = urlsplit(url).path
        if not path.startswith("/api/"):
            return request.continue_()
        key = path.split("/")[-1]
        if key == "instant-bundles":
            attempts += 1
            if attempts == 1:
                return request.fulfill(json=dict(success=False,available=False,reason="private fixture error",products=[]))
            item = dict(productKey="instant-demo", packageId="demo", name="Mobile Data", network="mtn",
                        dataAmount="3GB",validity="7 days", isFlexi=False, retailPriceGhc=15, retailPricePesewas=1500,
                        availability="in_stock")
            return request.fulfill(json=dict(success=True,available=True,products=[item]))
        return request.fulfill(json=fixtures.get(key,dict(success=False)))

    page.route("**/*",route)
    page.goto(base+"/data/")
    faq = page.locator('section[aria-labelledby="data-faq"]')
    faq.wait_for()
    assert faq.locator("details").count() == 5 and not faq.locator("details[open]").count()
    hero = page.locator(".mh-ds-hero")
    assert hero.locator("h1").inner_text() == "Stay connected."
    assert "MTN, AirtelTigo and Telecel" in hero.locator(".mh-ds-lede").inner_text()
    assert "receipt email" in hero.locator(".mh-ds-journey").inner_text()
    for selector in [".mh-ds-lede", ".mh-ds-journey", ".mh-ds-offer-default"]:
        line = hero.locator(selector)
        assert line.is_visible() and line.evaluate("el => parseFloat(getComputedStyle(el).fontSize) >= 14")
        assert line.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    assert hero.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    assert 'ask support before you pay' not in faq.text_content().lower()
    assert not page.locator('a[href^="/tools"]').count()
    for tab in ["Telecel","All Networks","AirtelTigo","MTN","Instant Bundles","Data Bundles"]:
        page.evaluate("scrollTo(0,0)")
        page.locator('button[aria-label^="'+tab+'"]').first.click()
        page.wait_for_function("""() => {
          const y = document.querySelector('[aria-label="Choose a service"]').getBoundingClientRect().top;
          return y >= 70 && y <= 120;
        }""")
        if tab == "Instant Bundles":
            page.get_by_role("button",name="Try again").click()
            page.locator("button.mh-ds-instant").first.wait_for()
            assert attempts == 2
            assert "receipt email" not in hero.locator(".mh-ds-journey").inner_text()
            validity = faq.locator("details").first.text_content()
            assert '“Instant”' in validity and "30 Days" not in validity
            assert "private fixture error" not in page.locator("body").inner_text()
    faq.locator("summary").first.click()
    assert faq.locator("details[open]").count() == 1
    assert faq.locator("details[open] li").count() == 3
    assert "30 Days" in faq.locator("details[open]").inner_text()
    faq.locator("summary").nth(2).click()
    for code in ("*138#", "*504#", "*126#"):
        assert code in faq.inner_text()
    # A temporary pause stays in the catalogue. Mixed terms must never turn
    # into a blanket promise for the whole network, including on a seasonal page.
    fixtures["service-status"] = dict(version="paused", announcements=[], controls=[
        dict(scope="data:mtn", service="data", network="mtn", state="suspended",
             title="MTN fixture pause", message="Temporary supply update", blocksPurchases=True)
    ])
    fixtures["products"]["products"].append(dict(bundle("airteltigo", 3), validity="7 Days"))
    page.goto(base+"/data/?season-preview=christmas-2026&season-date=2026-12-30")
    page.get_by_role("heading", name="MTN fixture pause").first.wait_for()
    assert "Temporary supply update" not in faq.text_content()
    assert "MTN fixture pause" not in faq.text_content()
    faq.locator("summary").first.click()
    rows = faq.locator("details[open] li")
    rows.first.wait_for()
    assert rows.count() == 1 and "Telecel" in rows.first.inner_text()
    assert hero.locator(".mh-ds-lede").is_visible()
    assert hero.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    page.goto(base+"/tools/merge-pdf/")
    page.get_by_text("Free Tools is no longer available.").wait_for()
    assert not errors, errors
    page.close()
    print(f"{width}px passed")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory="dist", **kwargs)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1",0),Handler) as server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        try:
            for width in (360,390,430,768,1280):
                run(browser, f"http://127.0.0.1:{server.server_port}",width)
        finally:
            browser.close()
            server.shutdown()
