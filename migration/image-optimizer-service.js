/**
 * OpenLib Centralized Image Optimization Pipeline (AWS Node.js 22 + Sharp Blueprint)
 *
 * Prepared for future AWS backend integration — NOT executed against R2 in Phase 13.
 * Demonstrates full validation, decompression-bomb protection, EXIF stripping,
 * SVG sanitization, ICO passthrough, AVIF + WebP variant generation, and R2 keying.
 */

const crypto = require("crypto");
const path = require("path");

const IMAGE_PROFILES = {
  app_logo: {
    r2Prefix: "apps/logos",
    maxBytes: 2 * 1024 * 1024,
    maxPixels: 4096 * 4096,
    allowSvg: true,
    allowIco: true,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 128, height: 128, fit: "contain" },
      { name: "medium", width: 256, height: 256, fit: "contain" },
      { name: "original", maxWidth: 512, maxHeight: 512, fit: "inside" }
    ]
  },
  app_screenshot: {
    r2Prefix: "apps/screenshots",
    maxBytes: 5 * 1024 * 1024,
    maxPixels: 8192 * 8192,
    allowSvg: false,
    allowIco: false,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 480, fit: "inside" },
      { name: "medium", width: 1024, fit: "inside" },
      { name: "large", width: 1920, fit: "inside" }
    ]
  },
  user_avatar: {
    r2Prefix: "users/avatars",
    maxBytes: 2 * 1024 * 1024,
    maxPixels: 4096 * 4096,
    allowSvg: false,
    allowIco: false,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 96, height: 96, fit: "cover" },
      { name: "medium", width: 256, height: 256, fit: "cover" }
    ]
  },
  org_logo: {
    r2Prefix: "organizations/logos",
    maxBytes: 2 * 1024 * 1024,
    maxPixels: 4096 * 4096,
    allowSvg: true,
    allowIco: true,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 128, height: 128, fit: "contain" },
      { name: "medium", width: 256, height: 256, fit: "contain" }
    ]
  },
  submission_image: {
    r2Prefix: "submissions",
    maxBytes: 5 * 1024 * 1024,
    maxPixels: 8192 * 8192,
    allowSvg: true,
    allowIco: false,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 480, fit: "inside" },
      { name: "large", width: 1920, fit: "inside" }
    ]
  },
  review_attachment: {
    r2Prefix: "reviews",
    maxBytes: 3 * 1024 * 1024,
    maxPixels: 4096 * 4096,
    allowSvg: false,
    allowIco: false,
    preserveTransparency: false,
    variants: [
      { name: "thumb", width: 400, fit: "inside" },
      { name: "medium", width: 1200, fit: "inside" }
    ]
  },
  admin_upload: {
    r2Prefix: "apps/screenshots",
    maxBytes: 5 * 1024 * 1024,
    maxPixels: 8192 * 8192,
    allowSvg: true,
    allowIco: true,
    preserveTransparency: true,
    variants: [
      { name: "thumb", width: 480, fit: "inside" },
      { name: "large", width: 1920, fit: "inside" }
    ]
  }
};

function detectFormatFromMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { format: "png", mime: "image/png" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { format: "jpeg", mime: "image/jpeg" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { format: "webp", mime: "image/webp" };
  }
  if (buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) {
    return { format: "ico", mime: "image/x-icon" };
  }
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").trimStart();
  if (/^(<\?xml[\s\S]*?)?<svg[\s>]/i.test(head)) {
    return { format: "svg", mime: "image/svg+xml" };
  }
  return null;
}

function sanitizeSvg(svgText) {
  if (!/<svg[\s>]/i.test(svgText)) throw new Error("Invalid SVG root element");
  // Reject dangerous active content rather than silently stripping partial scripts
  const forbidden = /(<script\b|<foreignObject\b|\son[a-z]+\s*=|javascript:|data:text\/html)/i;
  if (forbidden.test(svgText)) {
    throw new Error("SVG contains disallowed active script or event handler content");
  }
  return svgText;
}

/**
 * Runtime upload processor (requires `sharp` + `@aws-sdk/client-s3` in AWS backend).
 */
async function processAndPrepareUpload({ buffer, originalFilename, category, sharpInstance, r2Uploader }) {
  const profile = IMAGE_PROFILES[category];
  if (!profile) throw new Error(`Unknown image category: ${category}`);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error("Empty image payload");
  if (buffer.length > profile.maxBytes) throw new Error(`File exceeds maxBytes (${profile.maxBytes})`);

  const detected = detectFormatFromMagicBytes(buffer);
  if (!detected) throw new Error("Unsupported or unrecognized image signature");

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const baseSlug = path.basename(originalFilename, path.extname(originalFilename))
    .toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/(^-|-$)/g, "") || "asset";
  const uniquePrefix = `${profile.r2Prefix}/${baseSlug}-${sha256.slice(0, 12)}`;

  if (detected.format === "svg") {
    if (!profile.allowSvg) throw new Error(`SVG disallowed for category ${category}`);
    const cleanSvg = Buffer.from(sanitizeSvg(buffer.toString("utf8")), "utf8");
    const objectKey = `${uniquePrefix}.svg`;
    if (r2Uploader) await r2Uploader(objectKey, cleanSvg, "image/svg+xml");
    return {
      r2ObjectKey: objectKey,
      outputFormat: "svg",
      originalMimeType: detected.mime,
      sha256,
      byteSize: cleanSvg.length,
      variants: { original: { key: objectKey, format: "svg", bytes: cleanSvg.length } }
    };
  }

  if (detected.format === "ico") {
    if (!profile.allowIco) throw new Error(`ICO disallowed for category ${category}`);
    const objectKey = `${uniquePrefix}.ico`;
    if (r2Uploader) await r2Uploader(objectKey, buffer, "image/x-icon");
    return {
      r2ObjectKey: objectKey,
      outputFormat: "ico",
      originalMimeType: detected.mime,
      sha256,
      byteSize: buffer.length,
      variants: { original: { key: objectKey, format: "ico", bytes: buffer.length } }
    };
  }

  if (!sharpInstance) {
    throw new Error("Sharp (libvips) instance required for raster AVIF/WebP conversion");
  }

  // Decompression bomb & orientation guard
  const img = sharpInstance(buffer, { limitInputPixels: profile.maxPixels }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error("Failed to decode raster dimensions");

  const variants = {};
  for (const v of profile.variants) {
    const resizeOpts = {
      width: v.width || v.maxWidth,
      height: v.height || v.maxHeight,
      fit: v.fit || "inside",
      withoutEnlargement: true
    };
    const webpBuf = await img.clone().resize(resizeOpts).webp({ quality: 82, alphaQuality: 90 }).toBuffer();
    const avifBuf = await img.clone().resize(resizeOpts).avif({ quality: 62, effort: 4 }).toBuffer();
    const webpKey = `${uniquePrefix}-${v.name}.webp`;
    const avifKey = `${uniquePrefix}-${v.name}.avif`;
    if (r2Uploader) {
      await r2Uploader(webpKey, webpBuf, "image/webp");
      await r2Uploader(avifKey, avifBuf, "image/avif");
    }
    variants[v.name] = {
      webp: { key: webpKey, bytes: webpBuf.length },
      avif: { key: avifKey, bytes: avifBuf.length }
    };
  }

  const primaryVariant = variants.original || variants.large || variants.medium || Object.values(variants)[0];
  return {
    r2ObjectKey: primaryVariant.avif.key,
    outputFormat: "avif",
    originalMimeType: detected.mime,
    width: meta.width,
    height: meta.height,
    sha256,
    byteSize: buffer.length,
    variants
  };
}

module.exports = {
  IMAGE_PROFILES,
  detectFormatFromMagicBytes,
  sanitizeSvg,
  processAndPrepareUpload
};
