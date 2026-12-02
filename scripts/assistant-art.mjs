/**
 * Builds the chatbot mascot assets from public/brand/assistant-source.png (no wordmark/tagline):
 *   assistant-mascot.webp  robot + speech bubble + swoosh, for the chat welcome screen
 *   assistant-avatar.webp  square robot portrait with soft transparent edges, for the button + header
 * Run: node scripts/assistant-art.mjs [previewDir]
 */
import sharp from "sharp";
import { statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const p = (f) => path.join(root, "public/brand", f);
const src = p("assistant-source.png");
const preview = process.argv[2];

// Mascot: stops above the "MarginX" lettering.
await sharp(src).extract({ left: 350, top: 55, width: 820, height: 486 }).resize({ width: 560 })
  .webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(p("assistant-mascot.webp"));

// Avatar: robot head + shoulders; a radial alpha mask hides the bubble/swoosh slivers at the edges.
const N = 392;
const crop = await sharp(src).extract({ left: 482, top: 58, width: N, height: N }).ensureAlpha().toBuffer();
const mask = Buffer.from(`<svg width="${N}" height="${N}"><defs><radialGradient id="g" cx="50%" cy="47%" r="50%">
  <stop offset="84%" stop-color="#fff"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/></svg>`);
const maskPng = await sharp(mask, { density: 72 }).resize(N, N, { fit: "fill" }).png().toBuffer();
// sharp always resizes before compositing, so mask at full size first, then resize in a second pass.
const masked = await sharp(crop).composite([{ input: maskPng, blend: "dest-in" }]).png().toBuffer();
await sharp(masked).resize(256, 256, { kernel: "lanczos3" })
  .webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(p("assistant-avatar.webp"));

for (const f of ["assistant-mascot.webp", "assistant-avatar.webp"]) {
  const m = await sharp(p(f)).metadata();
  console.log(`${f.padEnd(24)} ${m.width}x${m.height}  ${(statSync(p(f)).size / 1024).toFixed(1)} KB`);
}
if (preview) {
  await sharp(p("assistant-mascot.webp")).png().toFile(path.join(preview, "m.png"));
  const av = await sharp(p("assistant-avatar.webp")).png().toBuffer();
  await sharp({ create: { width: 256, height: 256, channels: 4, background: "#5b3df5" } }).composite([{ input: av }]).png().toFile(path.join(preview, "a.png"));
}
