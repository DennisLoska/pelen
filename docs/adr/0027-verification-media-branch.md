# ADR-0027: Append-only Media Branch for PR Verification Media

`pelen` publishes inspected V3 screenshots and V4 screen recordings (with keyframe sheets) to a single append-only orphan **Media Branch** (`feat/screenshots`) via `npm run verify:publish-media`, links them by commit SHA inside PR `## Verification Evidence`, validates local **Media Receipts** offline in `npm run verify:check`, and embeds local screenshots and recordings in the final T3 Code executive summary via `npm run verify:publish-media -- --summary`.

**Status:** accepted

**Considered Options:**
- **Commit media to `main` or PR branches:** Bloats repository history and breaks `demo/.verify/` exclusion.
- **Per-PR media branches:** Leaves orphaned branches to clean up and fragments links.
- **GitHub Contents API / user attachments:** Contents API creates one commit per file; user-attachment video uploads have no supported programmatic API.
- **Temporary git worktree of `feat/screenshots`:** Downloads all historical media on every publish and adds worktree cleanup risk.
- **Append-only orphan Media Branch via bare-repo Git plumbing (chosen):** Keeps `main` free of binary artifacts, never touches the developer's checkout or worktree list, fetches no historical blobs (`--depth=1 --filter=blob:none`), scans files before pushing, withholds `system` host telemetry by default, and pins PR Markdown links to immutable commit SHAs.

**Consequences:**
- Amends [ADR-0025](0025-verification-matrix.md) (`AGENTS.md` rule 10): `tests/integration/` may import demo server modules (such as `demo/server/security/origin-guard.ts` and `demo/server/security/tailscale.ts`), while `demo/` retains zero test files, zero test dependencies, and no `test` script.
- `npm run verify:check` stays strictly offline by verifying local Media Receipts (`demo/.verify/media/<run-id>.json`) and PR media block integrity rather than calling GitHub.
- `npm run guard` rejects tracked `pr-media/` paths and tracked `*.webm` files on code branches.
- Published media on a public repository is effectively permanent; visual inspection and the pre-push secret/PNG-chunk scan gate every publish, and `system` surface captures stay local unless `--allow-host-telemetry` is explicitly passed.
