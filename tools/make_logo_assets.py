"""Builds the logo assets used by the CLI banner and the web interface from the original PNG.

    python tools/make_logo_assets.py ExonView3D_Protein_Explorer_Logo.png

Writes to exonview3d/assets/:
    logo.png          wordmark + protein (web interface, 640 px wide)
    icon.png          protein only (favicon, 128 px)
    logo_cells.txt    terminal cells of the protein icon: 'RRGGBB RRGGBB' = upper/lower half block ('-' = transparent)
"""
import sys
from pathlib import Path
from PIL import Image

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / "exonview3d" / "assets"
out.mkdir(parents=True, exist_ok=True)

im = Image.open(src).convert("RGBA")
w, h = im.size

web = im.crop(im.getbbox())
web = web.resize((640, round(640 * web.height / web.width)), Image.LANCZOS)
web.save(out / "logo.png", optimize=True)

icon = im.crop((150, 40, 1740, 770))               # protein, magnifier and exon strip, without the wordmark
icon = icon.crop(icon.getbbox())
sq = max(icon.size)
canvas = Image.new("RGBA", (sq, sq), (0, 0, 0, 0))
canvas.paste(icon, ((sq - icon.width) // 2, (sq - icon.height) // 2))
canvas.resize((128, 128), Image.LANCZOS).save(out / "icon.png", optimize=True)

cols = 44
rows_px = round(cols * icon.height / icon.width * 1.0)
rows_px += rows_px % 2
small = icon.resize((cols, rows_px), Image.Resampling.NEAREST)
lines = []
for y in range(0, rows_px, 2):
    cells = []
    for x in range(cols):
        pair = []
        for yy in (y, y + 1):
            r, g, b, a = small.getpixel((x, yy))
            pair.append("-" if a < 60 else "%02x%02x%02x" % (r, g, b))
        cells.append(" ".join(pair))
    lines.append("|".join(cells))
(out / "logo_cells.txt").write_text("\n".join(lines) + "\n")
print("wrote", [p.name for p in out.iterdir()], "terminal rows:", len(lines))
