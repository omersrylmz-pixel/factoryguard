"""Build the Graphite WebPs from the approved ZIP with Pillow 12.0.0 and libwebp."""

import argparse
import csv
import hashlib
import json
import re
import runpy
from io import BytesIO, StringIO
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

from PIL import Image, ImageDraw, ImageFont, ImageOps, features

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "frontend/public/devices/graphite"
MANIFEST = ROOT / "frontend/src/components/dashboard/graphiteDeviceAssets.json"
REVIEW = ROOT / "docs/visual-review/task-06d34"
SIZES = (128, 256, 512, 1024)
QUALITY = {128: 79, 256: 82, 512: 85, 1024: 87}


def validate_mapping(archive):
    members = archive.namelist()
    if len(members) != len(set(members)):
        raise ValueError("Duplicate names in the approved archive")
    mapping = list(csv.DictReader(StringIO(archive.read("mapping.csv").decode("utf-8-sig"))))
    catalog = runpy.run_path(str(ROOT / "backend/app/asset_taxonomy.py"))
    if not {"compact", "modular"} <= set(catalog["FORM_FACTORS"]):
        raise ValueError("The PLC artwork variants are unsupported by the form-factor catalog")
    expected = {(code, "") for code in catalog["DEVICE_TYPES"] if code != "plc"}
    expected |= {("plc", "compact"), ("plc", "modular")}
    types = {(row["device_type"], row["illustration_variant"]) for row in mapping}
    paths = {row["source"] for row in mapping}
    png_members = {name for name in members if name.startswith("png/") and name.lower().endswith(".png")}
    if len(mapping) != 24 or types != expected or paths != png_members or len(paths) != len(mapping):
        raise ValueError("The PNG and type inventory must be exactly the approved 24 mappings")
    if not all(re.fullmatch(r"png/[a-z][a-z0-9-]+\.png", name) for name in paths):
        raise ValueError("Unexpected PNG path")
    return mapping


def opaque_bounds(image):
    # Tiny near-transparent border speckles are not part of the equipment silhouette.
    alpha = image.getchannel("A").point([0 if value <= 4 else value for value in range(256)])
    image.putalpha(alpha)
    bounds = alpha.getbbox()
    if bounds is None or alpha.getextrema()[0] != 0:
        raise ValueError("Source has no visible equipment or no transparent background")
    return image.crop(bounds)


def pad_square(art, size):
    inner = round(size * .92)
    content = ImageOps.contain(art, (inner, inner), Image.Resampling.LANCZOS)
    output = Image.new("RGBA", (size, size))
    output.paste(content, ((size - content.width) // 2, (size - content.height) // 2))
    return output


def verify_output(path, size):
    with Image.open(path) as image:
        image.load()
        if image.format != "WEBP" or image.size != (size, size) or "A" not in image.getbands():
            raise ValueError(f"Invalid WebP dimensions or alpha: {path}")
        alpha = image.getchannel("A")
        bounds = alpha.getbbox()
        if bounds is None or alpha.getextrema()[0] != 0 or min(bounds[:2]) <= 0 or max(bounds[2:]) >= size:
            raise ValueError(f"Artwork is empty or touches the canvas edge: {path}")


def write_sheet(artwork):
    canvas = Image.new("RGB", (1240, 665), "#101112")
    draw = ImageDraw.Draw(canvas)
    title = ImageFont.load_default(size=25)
    font = ImageFont.load_default(size=14)
    draw.text((22, 18), "FactoryGuard · Graphite 24", fill="#f2f1ed", font=title)
    for index, item in enumerate(artwork):
        slug = item["asset"]
        x, y = 22 + index % 6 * 200, 65 + index // 6 * 145
        draw.rounded_rectangle((x, y, x + 190, y + 133), radius=6, fill="#191a1b", outline="#343537")
        with Image.open(PUBLIC / f"{slug}-256.webp") as artwork_image:
            bounds = artwork_image.getchannel("A").getbbox()
            thumb = ImageOps.contain(artwork_image.crop(bounds), (100, 70), Image.Resampling.LANCZOS)
        canvas.paste(thumb, (x + (190 - thumb.width) // 2, y + 10 + (70 - thumb.height) // 2), thumb)
        draw.text((x + 95, y + 104), slug, fill="#f2f1ed", font=font, anchor="mm")
    canvas.save(REVIEW / "graphite-contact-sheet.jpg", quality=93, optimize=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    if not features.check("webp"):
        raise RuntimeError("Pillow requires libwebp support")
    PUBLIC.mkdir(parents=True, exist_ok=True)
    REVIEW.mkdir(parents=True, exist_ok=True)
    manifest = {}
    measurements = []
    with ZipFile(args.archive) as archive:
        for row in validate_mapping(archive):
            slug = PurePosixPath(row["source"]).stem
            source = archive.read(row["source"])
            with Image.open(BytesIO(source)) as image:
                if image.format != "PNG" or "A" not in image.getbands():
                    raise ValueError(f"Expected PNG with an alpha channel: {row['source']}")
                original_size = list(image.size)
                art = opaque_bounds(image.convert("RGBA"))
            variants = {}
            for size in SIZES:
                path = PUBLIC / f"{slug}-{size}.webp"
                pad_square(art, size).save(path, "WEBP", quality=QUALITY[size], alpha_quality=100, method=6)
                verify_output(path, size)
                variants[str(size)] = path.stat().st_size
            code = row["device_type"]
            key = f"{code}:{row['illustration_variant']}" if row["illustration_variant"] else code
            manifest[key] = {"asset": slug, "aspect": round(art.width / art.height, 6)}
            measurements.append({**row, "asset": slug, "source_size": original_size, "source_bytes": len(source),
                                 "sha256": hashlib.sha256(source).hexdigest(), "webp_bytes": variants})
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (REVIEW / "asset-measurements.json").write_text(json.dumps(measurements, indent=2) + "\n", encoding="utf-8")
    write_sheet(measurements)
    print(f"Verified {len(measurements)} source PNGs and {len(measurements) * len(SIZES)} transparent square WebPs")
    print("Source bytes:", sum(row["source_bytes"] for row in measurements))
    for size in SIZES:
        print(size, sum(row["webp_bytes"][str(size)] for row in measurements), "bytes")


if __name__ == "__main__":
    main()
