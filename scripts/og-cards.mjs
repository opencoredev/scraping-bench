// Renders the social cards in site/public/og/ from the site's /export page: one 2400×1350 PNG per card.
// Usage: node scripts/og-cards.mjs [base-url]   (default http://127.0.0.1:3000)
//   Build and serve the site first (cd site && bun run build && npx serve out), then pass its URL.
//
// Each card is a 1200×675 section on /export, screenshotted at device scale 2 so it matches the 2400×1350 size
// site/src/lib/site.ts declares for og:image. Uses the playwright-core this repo already depends on. Its default
// Chromium (build 1248) spaces some text unevenly, so set CHROME to a newer one; the committed cards came from
// Playwright's Chromium build 1255 (~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome).
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "http://127.0.0.1:3000";
const out = fileURLToPath(new URL("../site/public/og/", import.meta.url));
const cards = { "results-v3-scrape": "scrape", overview: "overview", "results-search": "search", "results-map": "map", "results-crawl": "crawl" };

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(new URL("/export", base).href, { waitUntil: "networkidle" });
  for (const [id, name] of Object.entries(cards)) {
    const card = await page.$(`#${id}`);
    if (!card) throw new Error(`/export has no #${id} card`);
    await card.screenshot({ path: `${out}${name}.png` });
    console.log(`site/public/og/${name}.png`);
  }
} finally {
  await browser.close();
}
