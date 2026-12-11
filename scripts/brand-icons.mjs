// Draws the bench mark as icon.svg, favicon.ico, apple-icon.png and an optional square avatar PNG.
// The mark is AI Sandbox Bench's bracket frame around two lines of text pulled off a page, in the site accent, on a black tile.
// Usage: node scripts/brand-icons.mjs [avatar.png]
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../site/", import.meta.url));
const sharp = createRequire(site + "package.json")("sharp");

const ACCENT = "#b7a3ff";
const MARK_PATH = "M2 2h10v4H6v6H2zM30 2v10h-4V6h-6V2zM2 30V20h4v6h6v4zM30 30H20v-4h6v-6h4zM11 11h10v3.5H11zM11 17.5h6.5V21H11z";
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#000000"/><path fill="${ACCENT}" transform="translate(5.12 5.12) scale(0.7771) translate(-2 -2)" d="${MARK_PATH}"/></svg>`;

// The avatar and the Apple icon are full bleed with a smaller mark, so a circular or rounded crop keeps the frame's corners.
const avatarTile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#000000"/><path fill="${ACCENT}" transform="translate(7.32 7.32) scale(0.62) translate(-2 -2)" d="${MARK_PATH}"/></svg>`;

const png = (size, svg = tile) => sharp(Buffer.from(svg), { density: (72 * size) / 32 }).resize(size, size).png().toBuffer();

/** An ICO whose entries are PNGs, which every current browser reads. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e);
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((im) => im.data)]);
}

writeFileSync(site + "src/app/icon.svg", tile + "\n");
writeFileSync(site + "src/app/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(size) })))));
writeFileSync(site + "src/app/apple-icon.png", await png(180, avatarTile));
const avatar = process.argv[2];
if (avatar) writeFileSync(avatar, await png(512, avatarTile));
