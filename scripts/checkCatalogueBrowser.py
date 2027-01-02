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
    payments = []
    fixtures = {
        "operating-mode": dict(mode="DATA_ONLY",revision="fixture",newPaystackPayments=True,
                               presentation="DATA_ONLY_WEBSITE",databaseAvailable=True),
        "status": dict(active=False,pack=None,phase="off",source="server"),
        "service-status": dict(version="fixture",controls=[],announcements=[]),
        "products": dict(version="fixture",products=[bundle("mtn",1),bundle("airteltigo",2),bundle("telecel",100)]),
    }

    # A mixed grid with a true discount and an ordinary long price.
    fixtures["products"]["products"].append(dict(bundle("telecel", 40), standardPesewas=21999,
        campaign=dict(label="Fixture special", stacksWithWelcome=False)))

    def route(request):
        nonlocal attempts
        url = request.request.url
        if not url.startswith(base+"/"):
            return request.abort()
        path = urlsplit(url).path
        if not path.startswith("/api/"):
            return request.continue_()
        key = path.split("/")[-1]
        if "/commercial/quote/" in path:
            return request.fulfill(json=dict(regularMinor=1000,discountMinor=0,totalMinor=1000,offer=dict(state="inactive",enabled=False),version="fixture"))
        if path == "/api/payments/initialize":
            payments.append(request.request.post_data_json)
            return request.fulfill(status=400,json=dict(success=False,error="Synthetic payment stopped"))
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
    def check_support():
        support = page.locator('section[aria-labelledby="order-support"]')
        support.wait_for()
        assert not page.locator("#data-faq, .mh-ds-faq").count()
        assert "Questions before you buy" not in page.locator("body").inner_text()
        link = support.get_by_role("link", name="WhatsApp Customer Support")
        assert link.is_visible() and link.get_attribute("href").startswith("https://")
    check_support()
    hero = page.locator(".mh-ds-hero")
    assert hero.locator("h1").inner_text() == "Stay connected."
    assert "MTN, AirtelTigo and Telecel" in hero.locator(".mh-ds-lede").inner_text()
    assert "receipt email" in hero.locator(".mh-ds-journey").inner_text()
    for selector in [".mh-ds-lede", ".mh-ds-journey", ".mh-ds-offer-default"]:
        line = hero.locator(selector)
        assert line.is_visible() and line.evaluate("el => parseFloat(getComputedStyle(el).fontSize) >= 14")
        assert line.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    assert hero.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    assert not page.locator('a[href^="/tools"]').count()
    # Inspect the rendered content itself, not just the page width.
    page.locator(".mh-ds-tile").filter(has_text="100GB").first.wait_for()
    grid = page.locator(".mh-ds-grid").last
    assert grid.locator("del").count() == 1
    assert grid.get_by_text("Save GH₵19.99").count() == 1
    cols = grid.evaluate("el=>getComputedStyle(el).gridTemplateColumns.split(' ').length")
    assert cols == (4 if width >= 1024 else 3 if width >= 640 else 2), (width, cols)
    override = page.add_style_tag(content="* {transition:none!important; animation:none!important}")
    for percent in (100, 125, 150, 200):
        page.evaluate("n=>document.documentElement.style.fontSize=n+'%'",percent)
        assert hero.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), (width,percent,"banner")
        assert page.locator(".mh-ds-tile").evaluate_all("""tiles=>tiles.every(tile=>{
          const box=tile.getBoundingClientRect();
          const buy = tile.querySelector('.mh-ds-tile-buy');
          if (tile.scrollWidth > tile.clientWidth + 1 || !buy || buy.innerText !== 'Buy'
              || buy.offsetHeight < 44 || buy.offsetWidth < tile.clientWidth - 34) return false;
          return [...tile.querySelectorAll('.mh-ds-tile-price > *, .mh-ds-tile-buy, .mh-ds-tile-size, .mh-ds-saving, .mh-ds-tile-net')].every(part=>{
            const rect=part.getBoundingClientRect();
            return rect.left >= box.left && rect.right <= box.right + 1 && rect.bottom <= box.bottom + 1;
          });
        })"""), (width,percent,"price or button")
    page.evaluate("document.documentElement.style.removeProperty('font-size')")
    override.evaluate("node=>node.remove()")
    page.locator('button[aria-label="Search bundles"]').click()
    search = page.get_by_role("searchbox")
    search.fill("100GB")
    assert page.locator(".mh-ds-tile").count() == 1
    search.fill("no-such-package")
    page.get_by_text("No bundles match").wait_for()
    page.get_by_role("button", name="Show all bundles").click()
    assert page.locator(".mh-ds-tile").count() == 4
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
            check_support()
            assert "private fixture error" not in page.locator("body").inner_text()
    # The header has one Orders destination. Guests can still track a receipt there.
    mobile = width < 1024
    if mobile:
        page.locator('[aria-controls="mobile-menu"]').click()
    nav = page.locator('#mobile-menu' if mobile else 'nav[aria-label="Main"]')
    orders = nav.get_by_role('link',name="Track Order",exact=True)
    assert orders.count() == 1 and not nav.get_by_role('link',name="My Orders",exact=True).count()
    orders.click()
    page.locator('#mh-track-order input').first.wait_for()
    page.goto(base+'/data/')
    page.locator('button[aria-label^="AirtelTigo"]').first.click()
    tile = page.locator('.mh-ds-tile[data-net="airteltigo"]').first
    tile.locator(".mh-ds-tile-buy").click()
    phone = page.locator('#checkout-phone')
    phone.fill("+233 24 123 4567")
    page.locator('#checkout-form input[type="email"]').first.fill("fixture@example.com")
    check = page.get_by_role("checkbox",name="This number uses AirtelTigo")
    submit = page.locator('button[form="checkout-form"]')
    assert check.is_visible() and not check.is_checked()
    submit.click()
    assert check.evaluate('el=>el===document.activeElement') and not payments
    phone.press("Enter")
    assert check.evaluate('el=>el===document.activeElement') and not payments
    check.check()
    assert "Pay GH" in submit.inner_text()
    phone.fill("0241234568")
    assert not check.is_checked()
    phone.fill("0271234567")
    assert check.count()==0 and "Pay GH" in submit.inner_text()
    phone.fill("0241234567")
    check.check()
    page.get_by_role("button",name="Close checkout").click()
    tile.press("Enter")
    phone.fill("0241234567")
    assert not check.is_checked() and not payments
    page.locator('#checkout-form input[type="email"]').first.fill("fixture@example.com")
    check.check()
    # Only the local interceptor can receive this request. Never open a payment gateway.
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/payments/initialize"):
        submit.click()
    assert len(payments) == 1 and payments[0]["productId"] == "airteltigo-2gb"
    # The live service controls remain visible even without a FAQ.
    fixtures["service-status"] = dict(version="paused", announcements=[], controls=[
        dict(scope="data:mtn", service="data", network="mtn", state="suspended",
             title="MTN fixture pause", message="Temporary supply update", blocksPurchases=True)
    ])
    fixtures["products"]["products"].append(dict(bundle("airteltigo", 3), validity="7 Days"))
    page.goto(base+"/data/?season-preview=christmas-2026&season-date=2026-12-30")
    page.get_by_role("heading", name="MTN fixture pause").first.wait_for()
    check_support()
    assert page.get_by_text("Temporary supply update", exact=False).first.is_visible()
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
            for width in (320,360,390,430,768,1280):
                run(browser, f"http://127.0.0.1:{server.server_port}",width)
        finally:
            browser.close()
            server.shutdown()
