"""Erzeugt die Oberflächen und das App-Symbol: Hammerschlaglack, Lochwand, werkbank.ico. Aufruf: python scripts/texturen.py"""
# Nur die Symbole der Pakete: python -c "import sys; sys.path.insert(0, 'scripts'); import texturen; texturen.paketsymbole()"
import pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
IMG = ROOT / "src/renderer/img"
IMG.mkdir(parents=True, exist_ok=True)


def hammerschlag(n=512, cells=2300, gap=8.2, strength=25):
    """Nahtlose Kachel aus flachen Dellen (Voronoi-Zellen), von oben links gestreift beleuchtet."""
    rng = np.random.default_rng(6011)
    pts = np.empty((0, 2))
    while len(pts) < cells:
        p = rng.random(2) * n
        d = np.abs(pts - p); d = np.minimum(d, n - d)
        if not len(pts) or (d ** 2).sum(1).min() > gap ** 2:
            pts = np.vstack([pts, p])
    y, x = np.mgrid[0:n, 0:n].astype(float)
    d1 = np.full((n, n), 1e9); d2 = d1.copy()
    for px, py in pts:
        dx = np.abs(x - px); dx = np.minimum(dx, n - dx); dy = np.abs(y - py); dy = np.minimum(dy, n - dy)
        d = np.hypot(dx, dy); m = d < d1
        d2 = np.where(m, d1, np.minimum(d2, d)); d1 = np.where(m, d, d1)
    h = np.clip((d2 - d1) / 5, 0, 1) ** .7
    f = np.fft.fftfreq(n)
    h = np.real(np.fft.ifft2(np.fft.fft2(h) * np.exp(-2 * (np.pi * 1.1) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))))
    light = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * .8 + (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * .4
    light /= np.percentile(np.abs(light), 99.5)
    img = np.zeros((n, n, 4), np.uint8)
    img[..., :3] = np.where(light[..., None] > 0, 255, 0)
    img[..., 3] = np.clip(np.abs(light), 0, 1) * strength
    Image.fromarray(img).quantize(48, method=Image.Quantize.FASTOCTREE).save(IMG / "hammerschlag.png", optimize=True)


def lochwand(step=56, s=8):
    im = Image.new("RGBA", (step * s, step * s)); d = ImageDraw.Draw(im); c, r = step * s // 2, int(6.2 * s)
    d.ellipse((c - r, c - r + 2 * s, c + r, c + r + 2 * s), fill=(255, 255, 255, 46))
    d.ellipse((c - r, c - r, c + r, c + r), fill=(10, 16, 12, 125))
    im.resize((step, step), Image.Resampling.LANCZOS).save(IMG / "lochwand.png", optimize=True)


def zeichnung(flaeche=True):
    """Die gelochte Marke mit W, auf Maschinenlack, 1024 × 1024. Ohne Fläche nur die Marke."""
    n = 1024; im = Image.new("RGBA", (n, n)); d = ImageDraw.Draw(im)
    if flaeche:
        d.rounded_rectangle((24, 24, n - 24, n - 24), 190, fill="#3E5246")
    d.ellipse((132, 150, n - 132, n - 114), fill="#22312A")
    d.ellipse((132, 122, n - 132, n - 142), fill="#FFD02B")
    d.ellipse((166, 156, n - 166, n - 176), outline="#1C1902", width=16)
    d.ellipse((456, 196, 568, 308), fill="#22312A")
    font = ImageFont.truetype("C:/Windows/Fonts/bahnschrift.ttf", 470)
    try: font.set_variation_by_name("Bold")
    except Exception: pass
    d.text((n / 2, 560), "W", font=font, fill="#1C1902", anchor="mm")
    return im


def symbol():
    """Das Symbol der App unter Windows, dazu die Größen für die Pakete unter Linux und macOS."""
    im = zeichnung()
    (ROOT / "assets").mkdir(exist_ok=True)
    im.resize((256, 256), Image.Resampling.LANCZOS).save(ROOT / "assets/werkbank.ico", sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    im.resize((256, 256), Image.Resampling.LANCZOS).save(ROOT / "assets/werkbank.png")
    paketsymbole()


def paketsymbole():
    """Linux nimmt dieselbe Zeichnung je Größe. macOS will Apples Raster: ein Quadrat von 824 Punkten mit Radius 185
    mitten auf 1024, mit leisem Schatten, und darauf die Marke im selben Verhältnis."""
    linux = ROOT / "assets/linux"; linux.mkdir(parents=True, exist_ok=True)
    im = zeichnung()
    for s in (16, 24, 32, 48, 64, 128, 256, 512):
        im.resize((s, s), Image.Resampling.LANCZOS).save(linux / f"{s}x{s}.png", optimize=True)
    n, q = 1024, 4  # vierfach gezeichnet, damit die Rundung glatt wird
    maske = Image.new("L", (n * q, n * q)); ImageDraw.Draw(maske).rounded_rectangle((100 * q, 100 * q, 924 * q - 1, 924 * q - 1), 185 * q, fill=255)
    maske = maske.resize((n, n), Image.Resampling.LANCZOS)
    mac = Image.new("RGBA", (n, n))
    schatten = Image.new("RGBA", (n, n)); schatten.paste((0, 0, 0, 80), (0, 12), maske)
    mac.alpha_composite(schatten.filter(ImageFilter.GaussianBlur(14)))
    platte = Image.new("RGBA", (n, n), "#3E5246")
    platte.alpha_composite(zeichnung(flaeche=False).resize((824, 824), Image.Resampling.LANCZOS), (100, 100))
    mac.paste(platte, (0, 0), maske)
    mac.save(ROOT / "assets/werkbank.icns")


if __name__ == "__main__":
    hammerschlag(); lochwand(); symbol()
