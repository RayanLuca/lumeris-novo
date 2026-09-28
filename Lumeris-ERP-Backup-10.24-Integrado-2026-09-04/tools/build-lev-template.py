"""Build a visually faithful LEV template without retaining source client text.

Usage:
  python tools/build-lev-template.py SOURCE.pdf assets/proposals/lev-template.pdf
"""

from __future__ import annotations

import io
import sys
from pathlib import Path

import pypdfium2 as pdfium
from PIL import ImageDraw
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


PAGE_WIDTH = 612
PAGE_HEIGHT = 792
RENDER_SCALE = 200 / 72


REDACTIONS: dict[int, list[tuple[float, float, float, float]]] = {
    # Clear complete dynamic frames, including the original border pixels. The
    # generator redraws each frame once; partial redactions caused doubled
    # orange lines because the raster border remained beside the vector border.
    2: [(50, 488, 486, 124)],
    3: [
        (263, 577, 92, 20),
        (54, 274, 230, 20),
        (54, 218, 230, 20),
        (287, 218, 230, 20),
        (393, 421, 126, 18),
    ],
    5: [(50, 441, 486, 172)],
    6: [(53, 170, 478, 380)],
    7: [(50, 400, 486, 253), (50, 234, 486, 72)],
    8: [
        (50, 439, 446, 193),
        (50, 404, 512, 37),
        # Preserve the official Lumeris supplier/signature block. Only the
        # client column is dynamic and must be replaced for each proposal.
        (280, 104, 256, 169),
    ],
}


def pixel_rect(image_width: int, image_height: int, rect: tuple[float, float, float, float]):
    x, y, width, height = rect
    left = round((x / PAGE_WIDTH) * image_width) - 2
    right = round(((x + width) / PAGE_WIDTH) * image_width) + 2
    top = round(((PAGE_HEIGHT - y - height) / PAGE_HEIGHT) * image_height) - 2
    bottom = round(((PAGE_HEIGHT - y) / PAGE_HEIGHT) * image_height) + 2
    return (max(0, left), max(0, top), min(image_width, right), min(image_height, bottom))


def build(source: Path, output: Path) -> None:
    document = pdfium.PdfDocument(str(source))
    if len(document) != 8:
        raise ValueError("The official LEV source must have exactly 8 pages.")

    output.parent.mkdir(parents=True, exist_ok=True)
    pdf = canvas.Canvas(str(output), pagesize=(PAGE_WIDTH, PAGE_HEIGHT), pageCompression=1)
    pdf.setTitle("Template oficial LEV")
    pdf.setAuthor("Lumeris Engenharia")
    pdf.setCreator("ERP Lumeris - template sanitizado")
    pdf.setSubject("Base visual sem dados pessoais para propostas fotovoltaicas")

    for page_number, source_page in enumerate(document, start=1):
        bitmap = source_page.render(scale=RENDER_SCALE, rotation=0)
        image = bitmap.to_pil().convert("RGB")
        draw = ImageDraw.Draw(image)
        for rect in REDACTIONS.get(page_number, []):
            draw.rectangle(pixel_rect(image.width, image.height, rect), fill="white")

        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=92, optimize=True, subsampling=0)
        buffer.seek(0)
        pdf.drawImage(ImageReader(buffer), 0, 0, width=PAGE_WIDTH, height=PAGE_HEIGHT, preserveAspectRatio=False)
        pdf.showPage()

    pdf.save()


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: build-lev-template.py SOURCE.pdf OUTPUT.pdf")
    build(Path(sys.argv[1]), Path(sys.argv[2]))
