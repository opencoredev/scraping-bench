import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { collectVisibleTexts } from "./visible.ts";
import { isShownAsElement, type KeyField } from "./match.ts";

const page = `<!doctype html><body>
  <div id="a">Version <span style="opacity:0">1.2.3</span></div>
  <div>Version 4.5.6</div>
  <div style="visibility:hidden">Hidden 7.8.9</div>
  <details><summary>More</summary><div>Collapsed 9.9.9</div></details>
  <div style="display:none">None 1.1.1</div>
</body>`;

test("visible texts exclude elements with hidden descendants, hidden elements and collapsed sections", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const p = await browser.newPage();
    await p.setContent(page);
    const texts = await p.evaluate(collectVisibleTexts);
    const version = (value: string): KeyField => ({ kind: "identifier", name: "version", value, forms: [`Version ${value}`] });
    assert.equal(isShownAsElement(version("1.2.3"), texts), false);
    assert.equal(isShownAsElement(version("4.5.6"), texts), true);
    assert.ok(!texts.some((t) => t.includes("7.8.9") || t.includes("9.9.9") || t.includes("1.1.1")));
  } finally {
    await browser.close();
  }
});
