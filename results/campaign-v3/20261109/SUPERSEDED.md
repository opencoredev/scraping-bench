# Campaign 20261109: superseded by 20261109b

Kept as history. Nothing ran on this campaign: no pilot, control or core call.

Campaign `20261109b` replaces it. It was frozen on 2026-11-09 with the same seed (`v3-draw-20261109`) after fixes to phase 2b review findings: fixed oracle error codes in public records, one shared per-provider wallet ledger across campaigns, attempt and control success carried into the report rows, each control's own denominator, and freeze replacements recorded in the manifest. Its `core-tasks.json` and `pilot-tasks.json` are byte-identical to these (same task ids, same replaced entity, `mastodon:syzito.xyz/117585748858468265` replaced by `mastodon:mastodon.la/117586844244409252`). Only the implementation hash and the new manifest fields differ.

This manifest also predates the `replacements` field, so the current `loadFrozen` no longer reads it. Its implementation hash was already stale at commit 5348f62, because that merge changed `src/v3/allowance.ts`, `profile.ts`, `run.ts` and `task.ts` after the freeze.
