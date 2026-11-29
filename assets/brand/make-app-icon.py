"""Genera desktop/icon.png (icono de la app de escritorio) desde jav-design-logo-source.png.

macOS 26 encierra en una placa gris los iconos que no tienen forma de squircle y recorta lo que sobresale.
Este icono sigue la retícula de Apple: lienzo 1024, placa squircle de 824 px centrada, logo al 80 % de la placa.
Requiere Pillow: `python3 assets/brand/make-app-icon.py` desde la raíz del repositorio.
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets/brand/jav-design-logo-source.png"
OUT = ROOT / "desktop/icon.png"
S = 4  # supermuestreo
N = 1024 * S
BODY = 824 * S
OFF = (N - BODY) // 2


def squircle_mask(size: int, n: float = 5.0) -> Image.Image:
    """Superelipse |x|^n + |y|^n = 1: esquina continua como la de los iconos del sistema."""
    m = Image.new("L", (size, size), 0)
    a = size / 2
    pts = []
    for i in range(2000):
        t = 2 * math.pi * i / 2000
        c, s = math.cos(t), math.sin(t)
        pts.append((a + a * math.copysign(abs(c) ** (2 / n), c), a + a * math.copysign(abs(s) ** (2 / n), s)))
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return m


mask = squircle_mask(BODY)
top, bot = (46, 46, 52), (22, 22, 26)
grad = Image.new("RGBA", (1, BODY))
for y in range(BODY):
    t = y / (BODY - 1)
    grad.putpixel((0, y), tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,))
bg = grad.resize((BODY, BODY))
hl = Image.new("L", (BODY, BODY), 0)
ImageDraw.Draw(hl).ellipse((-BODY * 0.2, -BODY * 0.75, BODY * 1.2, BODY * 0.45), fill=26)
bg = Image.composite(Image.new("RGBA", (BODY, BODY), (255, 255, 255, 255)), bg, hl.filter(ImageFilter.GaussianBlur(BODY * 0.06)))

canvas = Image.new("RGBA", (N, N), (0, 0, 0, 0))
shadow = Image.new("RGBA", (N, N), (0, 0, 0, 0))
sm = Image.new("L", (N, N), 0)
sm.paste(mask, (OFF, OFF + 10 * S))
shadow.putalpha(sm.point(lambda v: int(v * 0.35)))
canvas = Image.alpha_composite(canvas, shadow.filter(ImageFilter.GaussianBlur(14 * S)))
plate = Image.new("RGBA", (BODY, BODY), (0, 0, 0, 0))
plate.paste(bg, (0, 0), mask)
canvas.paste(plate, (OFF, OFF), plate)

logo = Image.open(SRC).convert("RGBA")
logo = logo.crop(logo.split()[3].point(lambda v: 255 if v > 16 else 0).getbbox())
scale = int(BODY * 0.80) / max(logo.size)
logo = logo.resize((int(logo.width * scale), int(logo.height * scale)), Image.LANCZOS)
layer = Image.new("RGBA", (N, N), (0, 0, 0, 0))
layer.paste(logo, (OFF + (BODY - logo.width) // 2, OFF + (BODY - logo.height) // 2), logo)
clip = Image.new("L", (N, N), 0)
clip.paste(mask, (OFF, OFF))
layer.putalpha(Image.composite(layer.split()[3], Image.new("L", (N, N), 0), clip))
canvas = Image.alpha_composite(canvas, layer)
canvas.resize((1024, 1024), Image.LANCZOS).save(OUT)
print(f"escrito {OUT}")
