"""Optional local integration check. Serve the enabled dist/ on localhost:4173 first.
Uses Playwright, Pillow and PyMuPDF with generated fixtures only.
"""

from playwright.sync_api import sync_playwright
from PIL import Image
import fitz, os, zipfile, io
import tempfile, shutil
from pathlib import Path

review = Path("dist/review").resolve()
review.mkdir(exist_ok=True)
tmp = tempfile.TemporaryDirectory()
os.chdir(tmp.name)
for f, dim, color in [
    ("a.jpg", (600, 800), "red"),
    ("b.png", (800, 600), "blue"),
    ("large.jpg", (4032, 3024), "green"),
    ("c.png", (200, 200), (0, 0, 0, 0)),
    ("d.webp", (600, 400), "yellow"),
]:
    Image.new("RGBA" if isinstance(color, tuple) else "RGB", dim, color).save(f)
for idx in [1, 2]:
    doc = fitz.open()
    for i in range(1, 5 if idx == 1 else 3):
        page = doc.new_page(width=200 + i * 10, height=350)
        page.insert_text((20, 65), "Chapter " + str(idx) + str(i), fontsize=22)
    doc.save(str(idx) + ".pdf")
    if idx == 1:
        doc.save(
            "locked.pdf",
            encryption=fitz.PDF_ENCRYPT_AES_256,
            owner_pw="private",
            user_pw="read",
        )
open("bad.pdf", "w").write("%PDF-broken")
open("empty.pdf", "w").close()
pw = sync_playwright().start()
b = pw.chromium.launch(executable_path=shutil.which("chromium"))
p = b.new_page(viewport=dict(width=1440, height=960), accept_downloads=True)
p.set_default_timeout(25000)
requests = []
p.on("request", lambda r: requests.append((r.method, r.url)))
errors = []
p.on("pageerror", lambda e: errors.append(str(e)))
p.on("console", lambda m: print(m.text[:200]) if m.type == "error" else None)
p.route(
    "**/api/operating-mode",
    lambda r: r.fulfill(
        json=dict(
            mode="FULL_PLATFORM",
            revision="test",
            presentation="FULL_WEBSITE",
            databaseAvailable=True,
            newPaystackPayments=False,
        )
    ),
)


def go(slug=""):
    p.goto(
        "http://localhost:4173/tools/" + (slug + "/" if slug else ""),
        wait_until="domcontentloaded",
    )
    p.locator(".mt-app").wait_for()
    if slug:
        p.locator(".mt-drop").wait_for()


def snap(name):
    p.wait_for_timeout(650)
    p.screenshot(path=review / (name + ".png"), full_page=True)


def btn(s):
    return p.get_by_role("button", name=s, exact=True)


def hit(s):
    btn(s).click()


def load(*files):
    p.locator("input[type=file]").first.set_input_files(list(files))
    p.wait_for_timeout(150)
    p.locator("progress").wait_for(state="hidden", timeout=45000)
    p.wait_for_timeout(450)
    if p.locator("[role=alert]").count():
        print("alert", p.locator("[role=alert]").inner_text())


def dl(s="Download"):
    if s == "Download":
        p.locator("a[download]").first.wait_for(timeout=45000)
    with p.expect_download() as d:
        if s == "Download":
            p.locator("a[download]").first.click()
        else:
            hit(s)
    obj = d.value
    print("saved", obj.suggested_filename)
    return obj.path()


def pdf():
    doc = fitz.open(dl(), filetype="pdf")
    print(
        len(doc),
        [page.get_text().strip() for page in doc],
        [page.rotation for page in doc],
    )
    return doc


def tags(d):
    return [page.get_text().strip()[-2:] for page in d]


go()
snap("directory")
hit("Favourite Merge PDF")
p.get_by_label("Search tools").fill("combine certificates")
assert p.locator("article h2").first.inner_text() == "Merge PDF"
p.get_by_label("Search tools").fill("no such tool")
assert p.get_by_text("No tools found").count()
hit("Clear search")
p.get_by_role("link", name="Favourites").click()
p.get_by_role("heading", name="Favourites").wait_for()
assert p.locator("article").count() == 1
go()
for w in [320, 360, 390, 430, 768, 1024, 1280, 1440]:
    p.set_viewport_size(dict(width=w, height=870))
    assert p.evaluate('document.querySelector(".mt-app").scrollWidth<=innerWidth'), w
    if w in [320, 390, 768]:
        snap(str(w))
hit("Theme: Dark. Switch to Light")
snap("light")
hit("Theme: Light. Switch to System")
hit("Theme: System. Switch to Dark")
go("images-to-pdf")
snap("select")
load("a.jpg", "b.png", "large.jpg", "c.png", "d.webp")
snap("edit")
hit("Create PDF")
p.wait_for_timeout(1000)
p.locator(".mt-proof").wait_for()
snap("result")
out = pdf()
assert len(out) == 5 and out[0].rect.height > 841 and out[1].rect.width > 841
assert out[0].get_pixmap().pixel(100, 100)[1] < 20
assert out[1].get_pixmap().pixel(100, 100)[0] < 20
assert out[1].get_pixmap().pixel(5, 5) == (255, 255, 255)
hit("Organize PDF")
p.locator(".mt-paper").first.wait_for()
p.wait_for_timeout(1000)
snap("handoff")
go("merge-pdf")
load("1.pdf", "2.pdf")
hit("Move later 1.pdf")
hit("Merge PDF")
assert tags(pdf()) == ["21", "22", "11", "12", "13", "14"]


p.set_default_timeout(35000)
go("split-pdf")
load("1.pdf")
p.get_by_label("Split by").select_option("Ranges")
p.get_by_label("Page ranges").fill("1, 2-3")
hit("Split PDF")
with zipfile.ZipFile(dl("Download all as ZIP")) as z:
    print(z.namelist())
    assert [
        tags(fitz.open(stream=z.read(f), filetype="pdf")) for f in z.namelist()
    ] == [["11"], ["12", "13"]]
go("pdf-to-images")
load("1.pdf")
hit("Export images")
with zipfile.ZipFile(dl("Download all as ZIP")) as z:
    print(z.namelist())
    assert len(z.namelist()) == 4
    for i, f in enumerate(z.namelist()):
        img = Image.open(io.BytesIO(z.read(f)))
        assert (
            img.format == "JPEG"
            and img.size == ((210 + i * 10) * 2, 700)
            and img.convert("L").getextrema()[0] < 100
        )
hit("Edit again")
p.get_by_label("Image format").select_option("PNG")
hit("Deselect")
p.locator(".mt-paper").nth(2).click()
hit("Export images")
img = Image.open(dl())
assert img.format == "PNG" and img.size == (460, 700)
go("organize-pdf")
load("1.pdf")
hit("Reverse")
p.locator(".mt-paper").first.click()
hit("Duplicate")
hit("Rotate Page 3")
p.wait_for_timeout(1500)
snap("organize")
hit("Save PDF")
out = pdf()
assert tags(out) == ["14", "14", "13", "12", "11"] and out[2].rotation == 90
for w in [320, 360, 390, 430, 768, 1024, 1280, 1440]:
    p.set_viewport_size(dict(width=w, height=820))
    assert p.evaluate('document.querySelector(".mt-app").scrollWidth<=innerWidth'), w
p.set_viewport_size(dict(width=390, height=820))
go("rotate-pdf")
load("locked.pdf")
assert "Protected" in p.locator("[role=alert]").inner_text()
load("empty.pdf")
load("bad.pdf")
load("1.pdf")
p.get_by_label("Clockwise rotation").select_option("270")
hit("Rotate all")
p.wait_for_function("""() => {
    const c = document.querySelector('.mt-paper canvas');
    return c && !c.hidden && c.width > c.height && c.height > 0 &&
        c.getContext('2d').getImageData(5, 5, 1, 1).data[0] === 255;
}""")
snap("mobile")
hit("Save PDF")
assert all(pg.rotation == 270 for pg in pdf())
go("extract-pdf-pages")
load("1.pdf")
p.get_by_label("Page ranges").fill("2,4")
hit("Apply ranges")
hit("Extract pages")
assert tags(pdf()) == ["12", "14"]
go("delete-pdf-pages")
load("1.pdf")
hit("Remove Page 1")
hit("Undo")
hit("Remove Page 2")
hit("Save PDF")
assert tags(pdf()) == ["11", "13", "14"]
go("images-to-pdf")
load("large.jpg", "large.jpg", "large.jpg")
hit("Create PDF")
hit("Cancel")
p.locator("[role=alert]").wait_for()

hit("Create PDF")
p.locator(".mt-proof").wait_for()
p.wait_for_timeout(800)
p.locator(".mt-proof canvas:visible").wait_for()
snap("ready")
assert len(pdf()) == 3
go("images-to-pdf")
load("a.jpg")
# A restored page and transient API outage must not remount an open project.
p.unroute("**/api/operating-mode")
p.route("**/api/operating-mode", lambda route: route.fulfill(status=503, body=""))
with p.expect_response("**/api/operating-mode"):
    p.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
hit("Rotate a.jpg")
hit("Create PDF")
out = pdf()
assert out[0].rect.width > 840

assert not errors, errors
assert all(method == "GET" for method, url in requests)
assert not any("large.jpg" in url or "locked.pdf" in url for _, url in requests)
p.unroute("**/api/operating-mode")
p.route(
    "**/api/operating-mode",
    lambda r: r.fulfill(
        json=dict(
            mode="DATA_ONLY",
            revision="test",
            presentation="DATA_ONLY_WEBSITE",
            databaseAvailable=True,
            newPaystackPayments=False,
        )
    ),
)
p.reload(wait_until="domcontentloaded")
p.get_by_role("heading", name="Images to PDF", exact=True).first.wait_for()
p.goto("http://localhost:4173/", wait_until="domcontentloaded")
btn("Open menu").click()
p.locator('#mobile-menu a[href="/tools"]').wait_for()
btn("Close menu").click()
p.set_viewport_size(dict(width=1440, height=900))
p.locator('nav[aria-label="Main"] a[href="/tools"]').wait_for()
p.get_by_text("Explore Tools", exact=True).wait_for()
p.locator('footer a[href="/tools"]').first.wait_for()
b.close()
pw.stop()
print("All eight browser workflows passed.")
