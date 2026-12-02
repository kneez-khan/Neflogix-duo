/**
 * Compresses the portal's static images without visible quality loss.
 * Sources stay as PNG in /public/brand; this writes .webp siblings (what the app serves)
 * plus app/icon + PWA icons. Run: npm run images
 *
 * - Logos/marks: resized to ~4x their largest on-screen size, near-lossless WebP (keeps crisp edges + alpha).
 * - Illustrations: 2x display size, WebP q90 with smart subsampling off-chroma for sharp colour edges.
 */
import sharp from "sharp";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const brand = (f) => path.join(root, "public/brand", f);

const JOBS = [
  { src: "marginx-mark.png", width: 200, mode: "logo" },
  { src: "marginx-mark-dark.png", width: 200, mode: "logo" },
  { src: "marginx-wordmark.png", height: 160, mode: "logo" },
  { src: "marginx-wordmark-dark.png", height: 160, mode: "logo" },
  { src: "marginx-logo.png", height: 200, mode: "logo" },
  { src: "login-illustration.png", width: 830, mode: "photo" },
];

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
let before = 0, after = 0;

for (const j of JOBS) {
  const input = brand(j.src); const output = input.replace(/\.png$/, ".webp");
  const img = sharp(input).resize({ width: j.width, height: j.height, fit: "inside", withoutEnlargement: true, kernel: "lanczos3" });
  await (j.mode === "logo"
    ? img.webp({ nearLossless: true, quality: 70, alphaQuality: 100, effort: 6 })   // nearLossless quality = preprocessing strength; visually identical
    : img.webp({ quality: 90, alphaQuality: 100, smartSubsample: true, effort: 6 })
  ).toFile(output);
  const a = (await stat(input)).size, b = (await stat(output)).size; before += a; after += b;
  console.log(`${j.src.padEnd(28)} ${kb(a).padStart(10)} -> ${kb(b).padStart(9)}  (-${Math.round((1 - b / a) * 100)}%)`);
}

// PWA icons from the square app icon (PNG is required by install prompts; palette-quantised, still lossless-looking).
const icons = path.join(root, "public/icons"); await mkdir(icons, { recursive: true });
const appIcon = path.join(root, "app/icon.png");
for (const size of [192, 512]) {
  await sharp(appIcon).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9, palette: true, quality: 95, effort: 10 }).toFile(path.join(icons, `icon-${size}.png`));
  // Maskable: the icon's own navy tile fills the canvas, so any launcher mask shape looks native.
  const inner = Math.round(size * 0.9);
  const logo = await sharp(appIcon).resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: { r: 1, g: 7, b: 44, alpha: 1 } } }).composite([{ input: logo, gravity: "center" }])
    .png({ compressionLevel: 9, palette: true, quality: 95, effort: 10 }).toFile(path.join(icons, `maskable-${size}.png`));
}
console.log(`\nBrand images: ${kb(before)} -> ${kb(after)} (-${Math.round((1 - after / before) * 100)}%). PWA icons written to public/icons.`);
