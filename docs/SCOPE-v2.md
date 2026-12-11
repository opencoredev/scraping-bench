# What v2 measures, and where its numbers stop

Campaign v2 asks one question: can an agent using one web data API get documentation content and structured registry facts off the live web? The tasks ask for docs page headings, package versions, release facts, the URLs in a docs section and the titles of its pages. A script grades every answer against a key frozen before the run.

This page explains how far the scores reach. The grading rules are in [METHODOLOGY.md](METHODOLOGY.md), the measurement rules in [MEASURE-v2.md](MEASURE-v2.md), and the site's methodology page shows the same examples.

## Not anti-bot, not JavaScript apps

v2 doesn't test hardened anti-bot pages, such as retail sites behind bot protection, and it doesn't test JavaScript-heavy apps. Its sources are docs sites, package registries, GitHub releases, Wikidata and SEC filings. Only 4 of the 300 frozen scrape tasks need JavaScript. A provider whose strength is unblocking protected pages or running heavy client code has little room to show it here, and a provider that does well here hasn't been shown to handle those pages.

The 4 JavaScript pages are on our own test site (`fixtures/site/src/render.ts`, `/resources/js`). The server HTML has the page chrome and an empty `<section id="result">`. A script waits 1.5 seconds, fetches the value and writes it into that section. Each answer was checked to be absent from the initial HTML and visible in a browser. This is client-side rendering into an empty element. It isn't hydration, where a framework attaches to HTML the server already rendered, and it isn't a React app.

## Raw presence is not the agent's answer

Two numbers describe each scrape response, and they ask different questions.

- **Answer in the provider's response** (the raw check). A script asks whether the key's text appears anywhere in what the provider returned. No model is involved.
- **Tasks done** (the agent score). Claude Haiku 5.5 reads the response and returns the exact field the task names. The script compares that field with the key.

A response can pass the raw check and still fail the task. On docs pages the document title and the first H1 often share words, and the task asks for the H1. String's v2 scrape rows (`results/measure-v2-string/rows.jsonl`) show both cases:

| Page | Key | Haiku answered | Raw check |
| --- | --- | --- | --- |
| https://typer.tiangolo.com/contributing/ | First H1: `Development - Contributing` | `Development - Contributing - Typer` | found |
| https://docs.context.dev/api-reference/batches/retrieve | First H1: `Retrieve a batch` | `Retrieve a batch - Context.dev` | found |
| `fixture-v2-js-19019-2-scrape-js-rendered-field-102` | reference: `Calibration-2114903172` | nothing | not found |
| `fixture-v2-js-19019-3-scrape-js-rendered-field-102` | reference: `Calibration-2584248189` | nothing | not found |

In the first two rows the H1 text was in the response. String's stored raw responses (kept private under `results/raw-private/`) open with the document title as a Markdown `#` heading, `# Development - Contributing - Typer` and `# Retrieve a batch - Context.dev`, and the page's real `#` H1 comes further down. The model took the first `#` heading. Both responses contained the right answer; the model picked the wrong line. In the last two, the script-written value never reached the response, so both checks failed.

Neither number checks structure. The raw check and page coverage (the share of 8 sampled sentences found in the response) both look for text. Neither can tell whether a heading came through as a heading or as a line in a menu. Read them as upper bounds on what the agent had to work with, not as fidelity scores.

## Frozen keys on a live web

Keys froze on October 19, 2026, and every provider is graded against the frozen key. Live pages keep changing, so a provider that runs later can be right on the day and still fail.

String ran on October 24. By then pydantic-settings had released 2.16.1. String's response gave the model 2.16.1, which fails against the frozen 2.16.0. The raw check still passed, because 2.16.0 also appeared in the response. `results/measure-v2-string/drift.json` re-resolves every key String missed and records which ones moved. The headline score keeps the frozen rule.

## Default settings, not tuned

Every v2 provider ran at its default settings. Browser rendering or tuned settings are meant to recover client-rendered content; v2.1 has not measured whether they do. A browser render takes longer and on some plans costs more credits. An agent at scale pays that on every page it fetches, and most docs pages don't need it. Some defaults already pick a browser per page, among them Jina's auto engine, Spider's smart mode and String. We don't know how each provider decides when to render, so v2 reports only what its default output contained. It says nothing about what a provider could return with rendering forced on.

## v2.1 additions

v2.1 adds real React/Next.js fixtures, explicit tuned scrape settings, and separate expansion verifiers. The fixtures have passed local CLI and browser checks. A separate live campaign on real retail, client-rendered, JSON and docs pages ran on October 30, 2026 (V21.md, Live campaign). The v2 scores, tasks and results stay frozen as published. New artifacts remain separate from the four-track score pipeline. See [V21.md](V21.md) for commands, verification, and the v2.5/v3 expansion scope.
