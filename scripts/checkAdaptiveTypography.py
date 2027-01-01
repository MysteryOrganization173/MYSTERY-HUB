"""Offline Buy Data layout and interaction checks. Build first, run with Python Playwright.
Optional CATALOGUE_JSON, FONT_DIR, BRAND_PNG use frozen public assets. No live API calls.
"""

import json
import os
from pathlib import Path
import threading
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from checkCatalogueBrowser import Handler, ThreadingHTTPServer, bundle

WIDTHS = (320, 360, 390, 430, 768, 1024, 1280, 1440, 1920)
SCALES = (100, 115, 125, 150, 175, 200)
SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}"
OUT = Path(os.environ.get("SHOTS", "/tmp/adaptive"))
OUT.mkdir(parents=True, exist_ok=True)


def fixtures():
    products = [bundle(n, s) for n in ("mtn", "airteltigo", "telecel") for s in (1, 2, 5, 10, 25, 50, 100)]
    catalog = (
        json.loads(Path(os.environ["CATALOGUE_JSON"]).read_text())
        if os.getenv("CATALOGUE_JSON")
        else dict(version="fixture", products=products)
    )
    return {
        "operating-mode": dict(
            mode="DATA_ONLY",
            revision="fixture",
            newPaystackPayments=True,
            presentation="DATA_ONLY_WEBSITE",
            databaseAvailable=True,
        ),
        "status": dict(active=False, pack=None, phase="off", source="server"),
        "service-status": dict(version="fixture", controls=[], announcements=[]),
        "products": catalog,
    }


def setup(page, base, responses, native=False):
    page.set_default_timeout(12000)

    def route(r):
        url = urlsplit(r.request.url)
        if url.hostname == "fonts.googleapis.com" and os.getenv("FONT_DIR"):
            rules = []
            for family in ("Outfit", "Plus Jakarta Sans"):
                name = family.lower().replace(" ", "-")
                rules.append(
                    f'@font-face{{font-family:"{family}";src:url("{base}/{name}.woff2");font-weight:100 900}}'
                )
            return r.fulfill(body="".join(rules), content_type="text/css")
        if url.hostname == "res.cloudinary.com" and "30338777-" in url.path and os.getenv("BRAND_PNG"):
            return r.fulfill(path=os.environ["BRAND_PNG"])
        if not r.request.url.startswith(base + "/"):
            return r.abort()
        if url.path.endswith(".woff2") and os.getenv("FONT_DIR"):
            name = Path(url.path).stem
            return r.fulfill(
                path=Path(os.environ["FONT_DIR"]) / name / "files" / f"{name}-latin-wght-normal.woff2",
                headers={"Access-Control-Allow-Origin": "*"},
            )
        if native and url.path == "/data/":
            html = Path("dist/data/index.html").read_text()
            return r.fulfill(
                body=html.replace("<head>", '<head><meta name="text-scale" content="scale">'),
                content_type="text/html",
            )
        if url.path.startswith("/api/"):
            key = url.path.split("/")[-1]
            if "/commercial/quote/" in url.path:
                offer = next((item for item in responses["products"]["products"] if item["id"] == key), {})
                cost = offer.get("amountPesewas", 1000)
                return r.fulfill(
                    json=dict(
                        regularMinor=cost,
                        discountMinor=0,
                        totalMinor=cost,
                        offer=dict(state="inactive", enabled=False),
                        version="fixture",
                    )
                )
            if url.path == "/api/payments/initialize":
                return r.fulfill(status=400, json=dict(success=False, error="Fixture payment stopped"))
            return r.fulfill(json=responses.get(key, dict(success=False)))
        if r.request.method != "GET":
            return r.abort()
        return r.continue_()

    page.route("**/*", route)


def load(page, base, suffix=""):
    page.goto(base + "/data/" + suffix)
    page.locator(".mh-ds-hero" if suffix else ".mh-ds-tile").first.wait_for()
    page.add_style_tag(
        content="*{animation:none!important;transition:none!important;scroll-behavior:auto!important}"
    )
    page.evaluate("document.fonts.ready")


def scale(page, width, percent, height=844):
    page.set_viewport_size(dict(width=width, height=height))
    page.evaluate("n=>document.documentElement.style.fontSize=n+'%'", percent)
    page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")


def inspect(page, checkout):
    return page.evaluate(
        """checkout=>{
      const root=checkout?document.querySelector('.mh-sheet'):document.body;
      const errors=new Set();
      const box=e=>e.getBoundingClientRect();
      const width=document.documentElement.clientWidth;
      if(document.documentElement.scrollWidth>width+1) errors.add('document overflow');
      for(const e of root.querySelectorAll('button, a, h1,h2,h3,h4,span,strong,small,del,p,dt,dd,input,label,div,nav,header,section,form')){
        const b=box(e), style=getComputedStyle(e);
        if(b.width<=1||b.height<=1||style.visibility==='hidden'||e.closest('[aria-hidden=true],.sr-only,.mh-skip-link'))continue;
        const label=e.id||e.classList[0]||e.tagName;
        const scroll=e.closest('.mh-chip-scroll');
        if(!scroll && (b.left < -1 || b.right > width+1))errors.add('outside '+label);
        // A service strip has a deliberate negative margin into the 16px page gutters.
        const gutter=e.querySelector(':scope > .mh-chip-scroll:has(.mh-ds-modes)');
        // Editable email/search text scrolls inside its field. Phone digits must fit.
        const editable=e.matches('input[type=email],input[type=search]');
        if(!editable && !scroll && !(gutter && box(gutter).left>=-1 && box(gutter).right<=width+1) && e.clientWidth && e.scrollWidth>e.clientWidth+2 && style.overflowX!=='auto')errors.add('overflow '+label);
        if(e.clientHeight && e.scrollHeight>e.clientHeight+2 && style.overflowY==='hidden')errors.add('clipped '+label);
      }
      if(!checkout){
        const rows=new Map();
        const first=root.querySelector('.mh-ds-grid');
        if(first){
          const count=getComputedStyle(first).gridTemplateColumns.split(' ').length;
          const rem=parseFloat(getComputedStyle(document.documentElement).fontSize);
          const normal=width>=1024?4:width>=640?3:2;
          if((rem===16 && count!==normal) || (count<2 && box(first).width>=17*rem))errors.add('grid columns '+count);
        }
        for(const tile of root.querySelectorAll('.mh-ds-tile')){
          const rect=box(tile), bottom=box(tile.querySelector('.mh-ds-tile-buy')).bottom;
          for(const part of tile.querySelectorAll('.mh-ds-tile-price > *, .mh-ds-tile-buy, .mh-ds-tile-size, .mh-ds-tile-meta,.mh-ds-tile-flag')){
            const b=box(part);
            if(b.left<rect.left-1||b.right>rect.right+1||b.bottom>rect.bottom+1)errors.add('tile '+part.classList[0]);
          }
          if(rows.has(rect.top)&&Math.abs(rows.get(rect.top)-bottom)>1)errors.add('unaligned Buy');
          rows.set(rect.top,bottom);
        }
      }else{
        const form=document.querySelector('#checkout-form');
        const product=root.querySelector('.mh-checkout-product');
        const [title,total]=product.children;
        if(box(title).right>box(total).left+1 && box(title).bottom>box(total).top+1)errors.add('overlapping total');
        const phone=root.querySelector('#checkout-phone'),badge=root.querySelector('.mh-recipient > span');
        if(phone && badge && box(badge).top<box(phone).bottom-1){
          const edge=box(phone).right-parseFloat(getComputedStyle(phone).paddingRight);
          if(box(badge).left<edge-1)errors.add('badge in typing area');
        }
        if(form.clientHeight<64)errors.add('no form space');
        for(const e of [form,root.querySelector('[form=checkout-form]'),root.querySelector('[aria-label="Close checkout"]')]){
          if(!e||!box(e).height)errors.add('missing action');
          else if(getComputedStyle(root).overflowY!=='auto' && (box(e).bottom>innerHeight+1||box(e).top<0))errors.add('action outside');
        }
      }
      // Siblings can collide even with an intact document scrollWidth.
      for (const group of root.querySelectorAll('.mh-bottom-nav-row,.mh-ds-nets,header > .max-w-7xl,nav[aria-label="Main"],.mh-ds-tile-foot,.mh-ds-tile-top,dl > div')){
        const children=[...group.children].filter(el=>box(el).width && getComputedStyle(el).position!=='absolute');
        for (let i=1;i<children.length;i++){
          const a=box(children[i-1]),b=box(children[i]);
          if(a.right>b.left+1 && a.bottom>b.top+1)errors.add('overlap '+group.classList[0]);
        }
      }
      return [...errors];
    }""",
        checkout,
    )


PHONE = "#checkout-phone"
PAY = "button[form=checkout-form]"
CLOSE = 'button[aria-label="Close checkout"]'
CHECK = "#checkout-form input[type=checkbox]"
CARD = ".mh-ds-tile[data-net=airteltigo]"


def visible(locator):
    # Scroll inside the actual sheet, then hit-test against sticky/fixed UI.
    return locator.evaluate("""async e=>{
      e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      // Allow compositing of the new scroll position before hit testing.
      await new Promise(requestAnimationFrame);
      const r=e.getBoundingClientRect();
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return e.contains(hit) && r.width>=20 && r.height>=20;
    }""")


def open_checkout(page):
    page.locator(CARD).first.click()
    page.locator(PHONE).fill("0241234567")
    page.get_by_role("checkbox", name="This number uses AirtelTigo").wait_for()
    page.locator(PAY + ":enabled").wait_for()
    page.evaluate("document.activeElement.blur()")


def size(page, selector):
    return page.locator(selector).first.evaluate("e=>parseFloat(getComputedStyle(e).fontSize)")


def capture(page, key):
    if os.getenv("SHOTS"):
        page.screenshot(path=OUT / (key + ".png"))


def matrix(page, problems):
    for checkout in [False, True]:
        scale(page, 390, 100)
        if checkout:
            open_checkout(page)
        sample = PHONE if checkout else ".mh-ds-tile-meta"
        for width in WIDTHS:
            for pct in SCALES:
                scale(page, width, pct)
                key = f'{"checkout" if checkout else "data"}-{width}-{pct}'
                if pct == 100:
                    normal = size(page, sample)
                errors = inspect(page, checkout)
                if abs(size(page, sample) - normal * pct / 100) > 0.2:
                    errors.append("wrong scale")
                if checkout:
                    for selector in [PHONE, CHECK, PAY, CLOSE]:
                        if not visible(page.locator(selector).first):
                            errors.append("obscured " + selector)
                    page.evaluate(
                        "document.querySelectorAll('.mh-sheet,#checkout-form').forEach(e=>e.scrollTop=0)"
                    )
                else:
                    if not visible(page.locator(".mh-ds-tile").last):
                        capture(page, key + "-last-tile")
                        errors.append("last tile obstructed")
                    page.evaluate("scrollTo(0,0)")
                if errors:
                    problems[key] = errors
                if width in (320, 390, 768, 1024, 1440) and (
                    pct in (100, 200) or width == 390 and pct in (125, 150)
                ):
                    capture(page, key)
                    if not checkout:
                        page.evaluate(
                            "scrollBy(0,document.querySelector('.mh-ds-nets').getBoundingClientRect().top-document.querySelector('header').getBoundingClientRect().bottom-8)"
                        )
                        capture(page, key.replace("data", "cards"))
                    else:
                        visible(page.locator("#checkout-phone-help"))
                        capture(page, key.replace("checkout", "warning"))


def interactions(page, base, responses, problems):
    def verify(name, checkout=False):
        errors = inspect(page, checkout)
        if errors:
            problems[name] = errors
            print(name, errors, flush=True)
            capture(page, name)

    scale(page, 390, 200)
    check = page.get_by_role("checkbox", name="This number uses AirtelTigo")
    submit = page.locator(PAY)
    page.locator("#checkout-form input[type=email]").first.fill("fixture@example.com")
    submit.click()
    assert check.evaluate("el=>el===document.activeElement")
    check.check()
    assert "Pay GH" in submit.inner_text()
    for w, h, pct in [(390, 844, 200), (320, 568, 200), (844, 390, 200), (390, 320, 150), (320, 256, 100)]:
        scale(page, w, pct, h)
        verify(f"pay-{w}-{h}", True)
        assert page.locator("#checkout-form input[type=email]").first.input_value() == "fixture@example.com"
        for selector in [PHONE, CHECK, "#checkout-form input[type=email]", PAY, CLOSE]:
            assert visible(page.locator(selector).first), (w, h, selector)
        visible(submit)
        capture(page, f"pay-{w}-{h}")
    scale(page, 320, 200)
    page.locator(PHONE).fill("0241234568")
    assert not check.is_checked()
    page.locator(PHONE).fill("024")
    submit.click()
    page.locator("#checkout-phone-help[role=alert]").wait_for()
    verify("validation", True)
    page.locator(CLOSE).click()
    page.locator(".mh-menu-trigger").click()
    menu = page.locator("#mobile-menu")
    assert visible(menu.get_by_role("link", name="Track Order", exact=True))
    assert visible(menu.get_by_role("button", name="Create Account", exact=True))
    verify("menu")
    page.locator(".mh-menu-trigger").click()
    page.locator('button[aria-label="Search bundles"]').click()
    page.locator(".mh-ds-search input").fill("nonexistent")
    page.locator(".mh-ds-tile").first.wait_for(state="hidden")
    verify("empty")
    assert page.locator(".mh-ds-search input").input_value() == "nonexistent"
    page.get_by_role("button", name="Close search").click()
    page.locator(".mh-ds-tile").first.wait_for()
    item = dict(
        productKey="instant-demo",
        packageId="demo",
        name="Mobile Data",
        network="mtn",
        dataAmount="3GB",
        validity="7 days",
        isFlexi=False,
        retailPriceGhc=15,
        retailPricePesewas=1500,
        availability="in_stock",
    )
    responses["instant-bundles"] = dict(
        success=True,
        available=True,
        products=[
            item,
            dict(item, productKey="flexi", packageId="flexi", isFlexi=True, name="Flexi", network="telecel"),
        ],
    )
    instant = page.locator('button[aria-label^="Instant Bundles"]').first
    instant.focus()
    instant.press("Enter")
    page.locator("button.mh-ds-instant").first.wait_for()
    verify("instant")
    page.locator('button[aria-label^="Choose an amount for Flexi"]').click()
    page.locator(".mh-ds-instant input").fill("100")
    verify("flexi")
    capture(page, "flexi")
    page.locator('button[aria-label^="Data Bundles"]').first.press("Enter")
    page.evaluate("sessionStorage.clear();localStorage.clear()")
    responses["service-status"] = dict(
        version="paused",
        announcements=[],
        controls=[
            dict(
                scope="data:mtn",
                service="data",
                network="mtn",
                state="suspended",
                title="MTN fixture pause",
                message="Temporary supply update",
                blocksPurchases=True,
            )
        ],
    )
    load(page, base, "?season-preview=christmas-2026&season-date=2026-12-30")
    scale(page, 320, 200)
    page.get_by_role("heading", name="MTN fixture pause").first.wait_for()
    verify("pause")
    responses["service-status"] = dict(version="normal", announcements=[], controls=[])
    sample = dict(
        bundle("mtn", 100),
        priceGhc=12345.67,
        amountPesewas=1234567,
        validity="Extra long promotional validity information",
        isBestValue=True,
    )
    responses["products"] = dict(
        version="stress", products=[sample, bundle("airteltigo", 1), bundle("telecel", 50)]
    )
    page.evaluate("sessionStorage.clear();localStorage.clear()")
    load(page, base)
    for w, pct in ((320, 100), (390, 125), (320, 200), (768, 200)):
        scale(page, w, pct)
        verify(f"long-{w}-{pct}")
    assert "12,345" in page.locator(".mh-ds-tile-price").first.inner_text()
    scale(page, 320, 200)
    page.locator(".mh-ds-tile").first.click()
    page.locator(PHONE).fill("0241234567")
    page.locator(PAY + ":enabled").wait_for()
    assert "12345.67" in page.locator(PAY).inner_text().replace(",", ""), page.locator(PAY).inner_text()
    verify("large-total", True)
    capture(page, "large-total")
    page.locator(CLOSE).click()
    scale(page, 320, 100)
    page.add_style_tag(content=SPACING)
    verify("text-spacing")
    open_checkout(page)
    verify("spacing-checkout", True)


def browser_defaults(browser, base, problems):
    # A real browser preference also moves rem-based media queries.
    page = browser.new_page(
        viewport=dict(width=390, height=844), service_workers="block", reduced_motion="reduce"
    )
    setup(page, base, fixtures())
    load(page, base)
    assert size(page, "html") == 32
    capture(page, "firefox-default32")
    for checkout in (False, True):
        if checkout:
            page.set_viewport_size(dict(width=390, height=844))
            open_checkout(page)
            assert size(page, PHONE) == 32
        for width in (320, 390, 768, 1024, 1440):
            page.set_viewport_size(dict(width=width, height=844))
            errors = inspect(page, checkout)
            if errors:
                problems[f"browser-default-{width}-checkout-{checkout}"] = errors
    page.close()


def native_preview(browser, base, problems):
    for opt_in in (False, True):
        page = browser.new_page(
            viewport=dict(width=390, height=844),
            is_mobile=True,
            service_workers="block",
            reduced_motion="reduce",
        )
        setup(page, base, fixtures(), opt_in)
        session = page.context.new_cdp_session(page)
        session.send("Emulation.setEmulatedOSTextScale", dict(scale=2))
        load(page, base)
        print("Emulated OS x2, meta", opt_in, "root", size(page, "html"))
        assert size(page, "html") == (32 if opt_in else 16)
        assert size(page, ".mh-ds-lede") == (28 if opt_in else 14)
        errors = inspect(page, False)
        if errors:
            problems[f"native-{opt_in}"] = errors
        capture(page, "native-" + str(int(opt_in)))
        page.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        engine = os.getenv("ENGINE", "chromium")
        browser = getattr(p, engine).launch(
            **({"executable_path": os.getenv("CHROME_BIN")} if engine == "chromium" else {})
        )
        base = f"http://127.0.0.1:{server.server_port}"
        print(engine, browser.version, flush=True)
        problems = {}
        page = browser.new_page(service_workers="block", reduced_motion="reduce")
        responses = fixtures()
        setup(page, base, responses)
        load(page, base)
        matrix(page, problems)
        (OUT / "issues.json").write_text(json.dumps(problems, indent=2))
        interactions(page, base, responses, problems)
        page.close()
        if engine == "chromium" and os.getenv("TEST_OS_SCALE"):
            native_preview(browser, base, problems)
        if engine == "firefox":
            browser.close()
            browser = p.firefox.launch(
                firefox_user_prefs={"font.size.variable.x-western": 32, "font.size.variable.x-unicode": 32}
            )
            browser_defaults(browser, base, problems)
        browser.close()
        server.shutdown()
        (OUT / "issues.json").write_text(json.dumps(problems, indent=2))
        assert not problems, problems
        print("54 catalogue and 54 checkout layouts plus interaction checks passed.")
