// Runs inside the page (passed to page.evaluate), so it may use only DOM globals.

/**
 * Texts of visible elements, up to 300 characters each. An element counts only if it has a non-zero box, is not hidden
 * by display, visibility or opacity, and every non-blank text node inside it is visible too, so a hidden descendant
 * (`Version <span style="opacity:0">1.2.3</span>`) can never complete a display form.
 */
export function collectVisibleTexts(): string[] {
  const visible = (el: Element) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  };
  const out = new Set<string>();
  for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
    if (!(el instanceof HTMLElement)) continue;
    const text = el.innerText?.trim();
    if (!text || text.length > 300 || !visible(el)) continue;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let hidden = false;
    for (let node = walker.nextNode(); node && !hidden; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (node.textContent?.trim() && parent && !["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(parent.tagName) && !visible(parent)) hidden = true;
    }
    if (!hidden) out.add(text);
  }
  return [...out];
}

