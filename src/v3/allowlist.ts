// The v3 scrape tool accepts only the task's preregistered page URL and the redirect targets recorded at screening,
// so an agent can't skip the hard page and scrape the official JSON endpoint that supplies the key.

/** The fixed reply to a URL outside the allowlist. It costs one provider call and makes no provider request. */
export const URL_REJECTED_MESSAGE =
  "URL not allowed. This task's scrape tool accepts only the task's page URL. No provider was called; this counted as one tool call.";

/**
 * Normalizes for comparison only: scheme (http and https are the same page), host case, default port, a trailing
 * slash on the path, and the fragment. Path case, query parameters and their order are kept exactly.
 * Returns null for anything that isn't an absolute http(s) URL.
 */
export function normalizeForAllowlist(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const port = url.port === "" || url.port === "80" || url.port === "443" ? "" : `:${url.port}`;
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
  return `${url.hostname}${port}${path}${url.search}`;
}

export type AllowedUrl = { readonly url: string; readonly normalized: string };

/** Built once per task from its preregistered URLs. Holds at least the page URL. */
export type Allowlist = { readonly page: AllowedUrl; readonly entries: readonly [AllowedUrl, ...AllowedUrl[]] };

export function buildAllowlist({ pageUrl, redirectTargets }: { pageUrl: string; redirectTargets: readonly string[] }): Allowlist {
  const entry = (url: string): AllowedUrl => {
    const normalized = normalizeForAllowlist(url);
    if (normalized === null) throw new Error(`Preregistered URL is not an absolute http(s) URL: ${url}`);
    return { url, normalized };
  };
  const page = entry(pageUrl);
  const rest = redirectTargets.map(entry).filter((e, i, all) => e.normalized !== page.normalized && all.findIndex((o) => o.normalized === e.normalized) === i);
  return { page, entries: [page, ...rest] };
}

export type UrlCheck =
  | { readonly kind: "allowed"; readonly requested: string; readonly dispatch: string }
  | { readonly kind: "rejected"; readonly requested: string; readonly reason: "not-a-url" | "not-allowlisted" };

/**
 * Checks the URL an agent asked for. An allowed request dispatches the preregistered spelling of the URL it matched,
 * so every provider receives the same bytes and the first call stays reusable by the response check.
 */
export function checkUrl(allowlist: Allowlist, requested: string): UrlCheck {
  const normalized = normalizeForAllowlist(requested);
  if (normalized === null) return { kind: "rejected", requested, reason: "not-a-url" };
  const match = allowlist.entries.find((e) => e.normalized === normalized);
  return match ? { kind: "allowed", requested, dispatch: match.url } : { kind: "rejected", requested, reason: "not-allowlisted" };
}
