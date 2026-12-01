#!/usr/bin/env python3
"""
Read-only dry-run image optimization & Cloudflare R2 manifest analyzer.
Inspects all 356 backed-up Firebase Storage images without modifying any files.
"""
import io
import json
import os
import re
from pathlib import Path
from PIL import Image, ImageOps

BACKUP_ROOT = Path("/home/Linox/OpenLib-Migration-Backup")
MANIFEST_PATH = BACKUP_ROOT / "storage" / "manifest.json"
OUT_DIR = BACKUP_ROOT / "etl-dry-run"
OUT_DIR.mkdir(parents=True, exist_ok=True)

Image.MAX_IMAGE_PIXELS = 8192 * 8192


def detect_magic(data: bytes):
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png", "image/png"
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "jpeg", "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", "image/webp"
    if len(data) >= 4 and data[:2] == b"\x00\x00" and data[2] in (1, 2) and data[3] == 0:
        return "ico", "image/x-icon"
    head = data[:1024].decode("utf-8", errors="ignore").lstrip()
    if re.match(r"^(<\?xml[\s\S]*?)?<svg[\s>]", head, re.IGNORECASE):
        return "svg", "image/svg+xml"
    return "unknown", "application/octet-stream"


def main():
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    files = manifest["files"]

    r2_entries = []
    stats = {
        "totalFiles": len(files),
        "originalTotalBytes": 0,
        "rasterEligibleCount": 0,
        "svgCount": 0,
        "icoCount": 0,
        "conversionFailures": 0,
        "extensionMimeMismatches": [],
        "unsafeSvgWarnings": [],
        "rasterOriginalBytes": 0,
        "rasterActualWebpBytes": 0,
        "rasterEstimatedAvifBytes": 0,
        "byDetectedFormat": {},
        "errors": [],
    }

    for entry in files:
        obj_name = entry["objectName"]
        local_path = Path(entry["localBackupPath"])
        raw = local_path.read_bytes()
        size = len(raw)
        stats["originalTotalBytes"] += size

        fmt, detected_mime = detect_magic(raw)
        stats["byDetectedFormat"][fmt] = stats["byDetectedFormat"].get(fmt, 0) + 1

        declared_mime = entry.get("mimeType") or ""
        ext = local_path.suffix.lower().lstrip(".")
        norm_ext = "jpeg" if ext == "jpg" else ext
        if fmt != norm_ext and not (fmt == "ico" and ext == "ico"):
            stats["extensionMimeMismatches"].append({
                "objectName": obj_name,
                "extension": ext,
                "declaredMime": declared_mime,
                "detectedFormat": fmt,
                "detectedMime": detected_mime,
            })

        folder = obj_name.split("/", 1)[0]
        r2_prefix = "apps/logos" if folder == "logos" else "apps/screenshots"
        r2_original_key = f"{r2_prefix}/{obj_name.split('/', 1)[1]}"
        category = "app_logo" if folder == "logos" else "app_screenshot"

        width = None
        height = None
        webp_bytes = size
        est_avif_bytes = size
        status = "ready"

        if fmt == "svg":
            stats["svgCount"] += 1
            text = raw.decode("utf-8", errors="replace")
            if re.search(r"(<script\b|<foreignObject\b|\son[a-z]+\s*=|javascript:|data:text/html)", text, re.I):
                stats["unsafeSvgWarnings"].append(obj_name)
                status = "needs_svg_sanitization"
            else:
                status = "preserve_sanitized_svg"
        elif fmt == "ico":
            stats["icoCount"] += 1
            status = "preserve_ico"
        elif fmt in ("png", "jpeg", "webp"):
            stats["rasterEligibleCount"] += 1
            stats["rasterOriginalBytes"] += size
            try:
                with Image.open(io.BytesIO(raw)) as im:
                    im = ImageOps.exif_transpose(im)
                    width, height = im.size
                    out_buf = io.BytesIO()
                    # Preserve transparency if present
                    save_im = im if im.mode in ("RGB", "RGBA") else im.convert("RGBA" if "A" in im.getbands() else "RGB")
                    save_im.save(out_buf, format="WEBP", quality=82, method=4)
                    webp_bytes = out_buf.tell()
                    # Don't inflate if already tiny/optimized WebP
                    if fmt == "webp" and webp_bytes > size:
                        webp_bytes = size
                    est_avif_bytes = int(round(webp_bytes * 0.72))
                    stats["rasterActualWebpBytes"] += webp_bytes
                    stats["rasterEstimatedAvifBytes"] += est_avif_bytes
                    status = "eligible_avif_webp"
            except Exception as exc:
                stats["conversionFailures"] += 1
                stats["errors"].append({"objectName": obj_name, "error": str(exc)})
                status = "conversion_error"
        else:
            stats["conversionFailures"] += 1
            stats["errors"].append({"objectName": obj_name, "error": f"Unknown format ({fmt})"})
            status = "unsupported_format"

        r2_entries.append({
            "originalFirebasePath": entry["originalStoragePath"],
            "objectName": obj_name,
            "category": category,
            "r2ArchiveKey": f"legacy-archive/{obj_name}",
            "r2TargetKey": r2_original_key,
            "r2OptimizedBaseKey": f"{r2_prefix}/{Path(obj_name).stem}",
            "declaredMimeType": declared_mime,
            "detectedFormat": fmt,
            "detectedMimeType": detected_mime,
            "width": width,
            "height": height,
            "originalByteSize": size,
            "estimatedWebpBytes": webp_bytes,
            "estimatedAvifBytes": est_avif_bytes,
            "sha256": entry["sha256"],
            "optimizationAction": status,
            "plannedPublicUrl": f"https://cdn.openlib.online/{r2_original_key}",
        })

    webp_savings_pct = round(
        (1 - stats["rasterActualWebpBytes"] / stats["rasterOriginalBytes"]) * 100, 2
    ) if stats["rasterOriginalBytes"] else 0.0
    avif_savings_pct = round(
        (1 - stats["rasterEstimatedAvifBytes"] / stats["rasterOriginalBytes"]) * 100, 2
    ) if stats["rasterOriginalBytes"] else 0.0

    summary = {
        **stats,
        "webpSavingsPercentOnRaster": webp_savings_pct,
        "estimatedAvifSavingsPercentOnRaster": avif_savings_pct,
    }

    (OUT_DIR / "r2-manifest.json").write_text(json.dumps({
        "generatedAt": manifest["generatedAt"],
        "targetBucketPlaceholder": "openlib-media (Cloudflare R2 - NOT CREATED YET)",
        "publicBaseUrlPlaceholder": "https://cdn.openlib.online",
        "totalObjects": len(r2_entries),
        "summary": summary,
        "objects": r2_entries,
    }, indent=2), encoding="utf-8")

    (OUT_DIR / "image-optimization-dry-run.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
