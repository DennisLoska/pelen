# Tailscale demo access and PR verification media

- **Status:** accepted (auto-approved)
- **Date:** 2026-12-24
- **auto-approve: true** (trigger: "Oneshot Harness with full auto mode")
- **Amends:** [ADR-0025](../adr/0025-verification-matrix.md); `AGENTS.md` rule 10

## Problem

1. Over Tailscale the Pelenloth demo page loads, but every `/api/*` call returns `403 {"error":"origin_not_allowed"}`:
   - `demo/server/security/origin-guard.ts` trusts only loopback hosts unless `DEMO_ALLOWED_HOSTS` is manually configured.
   - It checks `origin === target.origin` (strict scheme equality), which breaks TLS-terminating proxies such as `tailscale serve` (`https:` browser `Origin` against an `http:` proxied request URL).
   - `DEMO_HOST` (when bound directly to a concrete Tailscale IP) is not added to the trusted host/origin lists, and derived origins omit Vite's dev port (`5173`).
   - `demo/server/main.ts` serves static SPA files without a host check, so untrusted hosts load the UI and then fail on every API request.
2. V3 screenshots and V4 screen recordings stay only in gitignored `demo/.verify/`, so GitHub PR reviewers cannot see them in the PR description and final T3 Code replies do not systematically embed them.

## Goals

- The Pelenloth demo works seamlessly over Tailscale through both `tailscale serve` (HTTPS proxy to loopback) and direct Tailscale IP / full MagicDNS binding, in both Vite dev (`npm run demo`) and production (`npm --prefix demo run start`), with zero manual `DEMO_ALLOWED_*` variables required.
- Untrusted hosts (including Tailscale Funnel public internet requests, DNS-rebinding hosts, and other tailnet machines) are rejected with `403` for both static pages and `/api/*`.
- Inspected V3 screenshots and V4 screen recordings (with keyframe sheets) are published to a single dedicated append-only Media Branch (`feat/screenshots`) via `npm run verify:publish-media` and embedded in the PR `## Verification Evidence` section by commit SHA.
- `npm run verify:check` validates local Media Receipts and PR media blocks offline, and `npm run verify:publish-media -- --summary` outputs local absolute-path Markdown embeds for the final T3 Code executive summary.

## Non-goals

- Multi-user authentication for the demo, Tailscale Funnel support, or managing/mutating the user's `tailscale serve` configuration.
- Changes to published `@pelen/kit` exports or runtime contracts.
- Automated pruning of historical media on `feat/screenshots`, or GIF transcoding.

## Assumptions

1. Tailnet peers that can reach the demo are trusted by its operator; Tailscale ACLs serve as the network access control.
2. "MagicDNS" means the machine's full MagicDNS name (e.g. `demo.example.ts.net`). Single-label short names are not auto-trusted because an untrusted local network can resolve them; operators who want short names can add them to `DEMO_ALLOWED_HOSTS`.
3. Loopback (`127.0.0.1`) remains the default bind address.
4. This repository is public, so media pushed to `feat/screenshots` is permanent and world-readable.
5. Host telemetry shown on the `system` Demo Surface (CPU/GPU model, RAM, disk mounts, temp paths) is withheld from public publishing by default unless `--allow-host-telemetry` is passed; it is still included in the local T3 Code executive summary (`--summary`).
6. Maintainers can push to `origin`; fork contributors pass `--remote <name>`.
7. `feat/screenshots` does not exist yet; the first publish creates it as an orphan branch with a short `README.md`.
8. `npm run verify:check` stays strictly local and never performs network I/O.

## Approaches Considered

### Part A: Tailscale Demo Access

1. **A1. Self-detection + same-host TLS rule + static host check (chosen):** Build one trusted host/origin list from loopback, concrete `DEMO_HOST`, `DEMO_ALLOWED_HOSTS`, and this machine's exact own Tailscale MagicDNS name and Tailscale IPs; allow an `https:` `Origin` on an `http:` target when host+port match; reject `Tailscale-Funnel-Request`; enforce the host check on static files too. Works out-of-the-box for `tailscale serve` and direct binding in both `dev` and `start` with zero wildcard trust.
2. **A2. Manual env vars only + scheme fix:** Avoids the startup `tailscale status` subprocess, but keeps today's broken default experience until every developer manually configures `DEMO_ALLOWED_HOSTS`.
3. **A3. Wildcard `*.ts.net`, `100.64.0.0/10`, or `X-Forwarded-*` trust:** Rejected — violates the Origin Guard trust boundary by trusting arbitrary tailnet peers and spoofable headers.

### Part B: PR Verification Media Publishing

1. **B1. Git plumbing in a temporary bare repository (chosen):** Fetches only the tip commit of `feat/screenshots` with `--no-tags --depth=1 --filter=blob:none`, hashes new media objects, builds a tree with `write-tree --missing-ok`, commits, and pushes non-force with race retries. Never touches the user's checkout, index, hooks, or `git worktree` list, and never downloads historical media blobs.
2. **B2. Temporary git worktree of `feat/screenshots`:** Checks out all historical media on every publish and adds worktree lifecycle risk.
3. **B3. GitHub Contents API or user attachments:** Contents API creates one commit per file; GitHub has no supported API for uploading PR user-attachment videos.

## Part A: Demo Access Over Tailscale (auto-approved)

### Trust Boundary

A host is trusted only when it exactly matches one of:

| Source | Trusted entries |
| --- | --- |
| Built-in | `localhost`, `127.0.0.1`, `[::1]` |
| `DEMO_HOST` | The configured bind address, unless it is a wildcard (`0.0.0.0`, `::`, `[::]`) |
| `DEMO_ALLOWED_HOSTS` | Each configured exact `host` or `host:port` |
| Tailscale self-detection | This machine's exact full MagicDNS name and its own Tailscale IPv4/IPv6 addresses |

Security invariants:

1. No wildcard, suffix, or CIDR range is ever added to `allowedHosts`.
2. `X-Forwarded-*` and `Tailscale-User-*` headers never grant access.
3. An `Origin` header passes if it is in `allowedOrigins`, or if its `host` (including port) equals the target URL's `host` and its scheme either matches or is `https:` on an `http:` request (TLS-terminating proxy such as `tailscale serve`). An `http:` `Origin` on an `https:` target is rejected.
4. Any request carrying the `Tailscale-Funnel-Request` header is rejected with `403`, regardless of host.
5. Host and Funnel checks run before Origin checks on every HTTP method.
6. The kit's own Origin Guard in `createPelenServer({ csrf })` receives the exact same `allowedHosts` and `allowedOrigins` lists.
7. Auto-detected Tailscale hostnames and IPs are never logged, returned by an endpoint, or written to Verification Evidence.

### Environment Variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEMO_HOST` | `127.0.0.1` | Bind address; a concrete non-wildcard address (IPv4, bare/bracketed IPv6, or hostname) is automatically trusted. |
| `DEMO_PORT` | `4173` | Production server port (falls back to `PORT`). |
| `DEMO_ALLOWED_HOSTS` | empty | Extra exact trusted `host` or `host:port` authorities (e.g. LAN IP, short name, Tailscale Service name). |
| `DEMO_ALLOWED_ORIGINS` | empty | Extra exact `http://` or `https://` origins (not needed for Tailscale). |
| `DEMO_TAILSCALE` | `auto` | `auto` detects this machine's Tailscale names; `off` disables detection. Any other non-empty value throws a `TypeError` at startup. |

### `demo/server/security/tailscale.ts`

```ts
export type TailscaleStatusReader = () => string;

/** Own MagicDNS name and Tailscale IPs as URL authorities (IPv6 bracketed). Empty when off or unavailable. */
export function detectTailscaleHosts(
  env?: Record<string, string | undefined>,
  readStatus?: TailscaleStatusReader,
): string[];
```

- Validates `env.DEMO_TAILSCALE`: empty/undefined or `"auto"` proceeds; `"off"` returns `[]`; any other value throws `TypeError`.
- Default reader runs `execFileSync("tailscale", ["status", "--json", "--peers=false"], { encoding: "utf8", timeout: 1000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })`.
- Returns `[]` cleanly if the binary is missing, times out, exits non-zero, returns invalid JSON, or `BackendState !== "Running"`.
- Extracts `Self.DNSName` (strips trailing `.`), accepting it only if it is a canonical multi-label DNS name strictly below `CurrentTailnet.MagicDNSSuffix` (lowercased, validated against canonical host rules).
- Extracts `Self.TailscaleIPs`, accepting only IPv4 addresses in `100.64.0.0/10` and IPv6 addresses in `fd7a:115c:a1e0::/48` (formatted bracketed as `[addr]` for URL authorities).
- Runs once per server startup (no per-request subprocesses).

### `demo/server/security/origin-guard.ts`

```ts
export function buildOriginGuardConfig(
  env?: Record<string, string | undefined>,
  detectedHosts?: readonly string[],
): OriginGuardConfig;

export interface DemoOriginGuard {
  /** Host authority and Funnel checks only; used for static files. */
  allowsHost(request: Request): boolean;
  /** Host, Funnel, Origin, and Sec-Fetch-Site checks; used for /api. */
  allowsRequest(request: Request): boolean;
}

export function createDemoOriginGuard(config: OriginGuardConfig): DemoOriginGuard;
export function createOriginGuardMiddleware(
  configOrEnv?: OriginGuardConfig | Record<string, string | undefined>,
): MiddlewareHandler;
```

- `buildOriginGuardConfig` stays pure (zero I/O): combines `LOOPBACK_HOSTS`, concrete `DEMO_HOST` (bracketing bare IPv6 literals, ignoring wildcards `0.0.0.0`, `::`, `[::]`), `DEMO_ALLOWED_HOSTS`, and `detectedHosts`.
- For every host without an explicit port (including `DEMO_HOST`, `DEMO_ALLOWED_HOSTS`, and `detectedHosts`), derived `allowedOrigins` include `http://${host}:${port}`, `http://${host}:5173`, `http://${host}`, `https://${host}`, and `https://${host}:${port}` (normalized via `URL.origin`, deduplicated).
- `viteAllowedHosts` includes hostnames extracted from `DEMO_HOST`, `DEMO_ALLOWED_HOSTS`, and `detectedHosts`.
- `createDemoOriginGuard(config)` enforces:
  - `allowsHost(req)`: rejects if `req.headers.has("tailscale-funnel-request")`, validates `req.url` authority and `Host` header against `allowedHostSet` (matching exact hostname or `hostname:effectivePort`, and matching each other).
  - `allowsRequest(req)`: requires `allowsHost(req)`. If `Origin` header is present, parses strictly and allows if in `allowedOriginSet`, OR if `originUrl.host === target.host` and (`originUrl.protocol === target.protocol` || (`originUrl.protocol === "https:" && target.protocol === "http:"`)). If `Origin` is absent on an unsafe method, checks `Sec-Fetch-Site` is absent, `"same-origin"`, or `"none"`.

### Wiring

- `demo/server/app.ts`: calls `detectTailscaleHosts(env)` once, builds `originGuard = buildOriginGuardConfig(env, detectedHosts)` and `demoOriginGuard = createDemoOriginGuard(originGuard)`, passes `originGuard` to `createOriginGuardMiddleware(originGuard)` and `createPelenServer({ csrf })`, and exposes `allowsHost: demoOriginGuard.allowsHost` on `PelenlothApp`.
- `demo/server/main.ts`: checks `allowsHost(c.req.raw)` before `handleStatic`; rejects untrusted hosts with `403`, `Content-Type: text/plain; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and static body:
  `This host is not trusted by the demo server. Use the full Tailscale name of the machine or set DEMO_ALLOWED_HOSTS (see demo/README.md).`
- `demo/vite.config.ts`: calls `detectTailscaleHosts(process.env)` after `syncDotenv` and passes it into `buildOriginGuardConfig(process.env, detectedHosts)`.
- `scripts/lib/demo-server.mjs`: sets `DEMO_TAILSCALE: "off"` in `buildServerEnv` so automated offline verification servers stay strictly loopback-only.

## Part B: Verification Media & Workflow (auto-approved)

### End-to-End Workflow

1. Commit code changes, then run `npm run verify:demo` with `--shots --before` (V3) and `--record` (V4) as planned by `npm run verify:plan`.
2. Inspect every captured before/after screenshot and recording keyframe sheet, then fill in the V3/V4 rows in `demo/.verify/pr.md`.
3. Run `npm run verify:publish-media` to scan and publish the inspected media to the append-only `feat/screenshots` branch, write local Media Receipts (`demo/.verify/media/<run-id>.json`), and update the `<!-- verification-media:start ... -->` block inside `demo/.verify/pr.md`.
4. Run `npm run verify:check` (offline validation of manifests, receipts, media block, and V9 cleanup), then include `demo/.verify/pr.md` in the PR description.
5. As the final step in T3 Code, run `npm run verify:publish-media -- --summary` and embed its local absolute-path Markdown (screenshots + screen recordings) in the executive summary reply.

### CLI: `scripts/publish-media.mjs` (`npm run verify:publish-media`)

```text
Usage: npm run verify:publish-media -- [options]
  --base <ref>             compare against this ref (same as verify:check)
  --file <path>            path to PR evidence markdown (default: demo/.verify/pr.md)
  --remote <name>          GitHub remote to push to (default: origin)
  --allow-host-telemetry   also publish media from the system surface
  --dry-run                select and scan only; no network writes, no file writes
  --summary                print T3 Code Markdown with absolute local paths; no network, no writes
  --help, -h               print this text
```

`--dry-run` and `--summary` are mutually exclusive.

| Exit code | Meaning |
| --- | --- |
| `0` | Published, already published (idempotent), dry-run passed, or summary printed |
| `1` | Uninspected V3/V4 row (`TODO`/placeholder), no usable run, scan failure, conflicting existing blob, or PR markdown exceeds 65,000 chars |
| `2` | Invalid CLI usage |
| `3` | Blocked: non-GitHub or missing remote, push permission/network failure, or 3 consecutive push-race conflicts |

### Selection, Withholding & Pre-Push Scan

- Selects the newest valid offline, passed, clean, intact, non-stale runs that `verify:check` accepts for every planned/recorded V3 and V4 surface whose row is `PASS`. Refuses rows still in `TODO` or containing placeholders (enforcing inspect-before-publish). `WAIVED` and `N/A` rows publish nothing.
- Only manifest-listed, SHA-256-verified files matching these exact patterns are eligible:
  - `shots/(before|after)/<surface>-<theme>-<width>.png`
  - `recordings/<name>.webm`
  - `recordings/<name>/sheet-<nn>.png`
- Never published: `results.json`, `report.html`, `manifest.json`, `live.json`, `test-results/`, or any live-mode run.
- `system` surface screenshots and recordings from `tests/e2e/system.e2e.ts` are withheld (`reason: "host-telemetry"`) unless `--allow-host-telemetry` is supplied.
- Pre-push scan blocks the entire publish on any failure:
  1. Regular file strictly inside `runDir` (no symlinks or path traversal).
  2. PNG files: valid 8-byte PNG signature; only safe chunk types (`IHDR`, `PLTE`, `tRNS`, `pHYs`, `sRGB`, `gAMA`, `cHRM`, `IDAT`, `IEND`) with valid length/CRC structure and zero trailing bytes after `IEND` (rejects `tEXt`/`zTXt`/`iTXt` metadata chunks).
  3. WebM files: valid 4-byte EBML header (`1A 45 DF A3`).
  4. Size limits: `<= 10 MiB` per file, `<= 50 MiB` total per publish.
  5. `KEY_SHAPES` scan across file bytes, paths, commit message, and generated Markdown.
  6. Exact match scan against values (length >= 8) of credential-named environment variables (`KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `AUTH`, `CREDENTIAL`, `COOKIE`) in file bytes; error messages report rule + file only, never the value.

### Media Branch (`feat/screenshots`) & Git Plumbing

- Dedicated branch constant: `MEDIA_BRANCH = "feat/screenshots"`.
- Append-only orphan history, never force-pushed, never merged into `main`, never used for PRs.
- Path layout:
  ```text
  README.md
  pr-media/<head-12-hex>/<run-id>/shots/before/<surface>-<theme>-<width>.png
  pr-media/<head-12-hex>/<run-id>/shots/after/<surface>-<theme>-<width>.png
  pr-media/<head-12-hex>/<run-id>/recordings/<name>.webm
  pr-media/<head-12-hex>/<run-id>/recordings/<name>/sheet-01.png
  ```
- Plumbing procedure inside a recorded temporary directory (`pelen-verify-media-*`, tracked in `demo/.verify/state/media/` and cleaned up on exit/V9):
  1. `git init --bare` in the temp dir.
  2. Fetch `refs/heads/feat/screenshots` with `--no-tags --depth=1 --filter=blob:none` (if remote branch exists; otherwise start orphan tree with `README.md`).
  3. `git read-tree FETCH_HEAD` (when branch exists).
  4. For each file: check if target path already exists in index; if same blob OID, reuse; if different blob OID, abort with conflict error (exit 1); else `git hash-object -w --stdin` + `git update-index --add --cacheinfo 100644,<oid>,<path>`.
  5. If tree matches parent tree, reuse existing commit without pushing; else `git write-tree --missing-ok`, `git commit-tree` (with repo's configured user name/email), and non-force `git push <remoteUrl> <commit>:refs/heads/feat/screenshots`. Retry up to 3 times on non-fast-forward race.
  6. Verify via `git ls-remote` (or re-fetch if another publish advanced tip) that the commit/blobs landed on the remote.
  7. Write local receipt to `demo/.verify/media/<run-id>.json`, update `demo/.verify/pr.md` media block, and remove temp dir + state record.
- Git subprocess environment strips `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, sets `GIT_TERMINAL_PROMPT=0` and `-c core.hooksPath=/dev/null`, and preserves `SSH_AUTH_SOCK` and credential helpers while redacting any userinfo from remote URLs in logs/errors.

### Library: `scripts/lib/verification-media.mjs` (plus `.d.mts`)

Exports: `MEDIA_BRANCH`, `MEDIA_START`, `MEDIA_END`, `parseGitHubRemote`, `selectFiles`, `scanMedia`, `publishFiles`, `readReceipt`, `writeReceipt`, `renderMediaBlock`, `upsertMediaBlock`, `renderSummary`.

### PR Description & T3 Code Summary Formats

- **PR block (inside `## Verification Evidence` in `demo/.verify/pr.md`):**
  Bounded by `<!-- verification-media:start runs=<csv> -->` and `<!-- verification-media:end -->`:
  - `### Screenshots`: `<details open>` (for <= 2 surfaces; `<details>` closed for > 2) per surface with Markdown table of `View | Before | After` using `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/pr-media/...png` wrapped in clickable links (`-` when no before shot).
  - `### Recordings`: heading per recording, clickable keyframe sheet image (`sheet-01.png` raw URL) linking to `https://github.com/<owner>/<repo>/blob/<commit>/pr-media/...webm`, plus `[WebM recording](...)` and `[all keyframe sheets](...)` links.
  - Withheld note when `system` media was withheld locally.
- **T3 Code summary (`--summary`):**
  Absolute local file paths (`![alt](/abs/path/...)` or `![alt](</abs/path/...>)` when containing spaces/parentheses) for all after screenshots, non-identical before screenshots, and `.webm` recordings (including `system`), never written into `demo/.verify/pr.md`.

### `verify:check` Rules (`scripts/lib/verification-evidence.mjs`)

1. Whenever `V3` or `V4` is `PASS` (after existing manifest checks pass):
   - `pr.md` must contain exactly one valid `verification-media` block inside `## Verification Evidence`.
   - Every run ID in `runs=<csv>` must have a valid `MediaReceipt` in `demo/.verify/media/<run-id>.json` whose `runId`, `head`, and file SHA-256s match the manifest.
   - The referenced runs must remain usable evidence covering every surface needed by the `PASS` V3/V4 rows.
   - Every publishable file of those runs must appear in the receipt as published (with non-null `repository` and `commit`) or withheld (`host-telemetry` only).
   - The media block must match `renderMediaBlock(...)` (ignoring CRLF vs LF).
2. Always checked on `pr.md` regardless of row status:
   - No Markdown image/link destination may be a local path (`/...`, `file:`, or `demo/.verify/...`).
   - Total `pr.md` length must be `<= 65,000` characters.
3. Add `media` (`pelen-verify-media-*`) to `RECORDED_DIRS` so V9 flags leftover temp publish directories.

### Verification Matrix, Guardrails & Workflow Docs

- `scripts/lib/verification-matrix.mjs`:
  - Append `; publish with \`npm run verify:publish-media\`` to V3 and V4 `ROWS`.
  - Add two `MATRIX_RULES` covering publishing V3/V4 media to `feat/screenshots` and finishing with an executive summary embedding local screenshots and recordings (`npm run verify:publish-media -- --summary`).
  - Add `PATH_RULES` entry `"demo origin guard"` for `demo/server/security/origin-guard.ts` and `demo/server/security/tailscale.ts` (`["V1", "V2"]`, all surfaces, excluded from `"demo server wiring"`).
- `scripts/guardrails.mjs`: reject tracked `pr-media/` paths and tracked `*.webm` files on code branches.
- `package.json`: add `"verify:publish-media": "node scripts/publish-media.mjs"`.
- `AGENTS.md`: regenerate matrix via `npm run matrix:write`, add `verify:publish-media` under Key Commands, update Rule 9 and Rule 10 (`tests/integration/` may import demo server modules).
- `.agents/skills/pelen-verify/SKILL.md` and `.agents/skills/pelen-demo-e2e/SKILL.md`: document `verify:publish-media`, Media Receipts, host-telemetry withholding, V9 `media` cleanup, and the T3 Code `--summary` final step.
- `demo/README.md`: update Tailscale section with `tailscale serve` and direct binding recipes, `DEMO_TAILSCALE`, Funnel rejection, and placeholder examples (`demo.example.ts.net`, `100.64.0.1`).

## Testing Strategy

- `tests/integration/demo-origin-guard.test.ts` (new): comprehensive unit + HTTP integration tests for `detectTailscaleHosts`, `buildOriginGuardConfig`, `createDemoOriginGuard`, `createOriginGuardMiddleware`, and `createApp` / static host checks (TLS proxy `https:` on `http:`, downgrade `http:` on `https:`, mismatched port, DNS rebinding, foreign tailnet peer, `X-Forwarded-Host` spoofing, Funnel header, concrete/IPv6/wildcard `DEMO_HOST`, `DEMO_TAILSCALE=off`/invalid).
- `tests/scripts/verification-media.test.ts` (new): remote URL parsing, file selection/withholding, pre-push scans (PNG chunks, trailing bytes, WebM header, symlinks, oversize, `KEY_SHAPES`, env credential values), local bare-repo plumbing publish (first orphan publish, append, idempotent repeat, conflict, push race retry, 3-race failure, clean checkout invariant), receipt round-trip, PR block rendering/upsert, and `--summary` local path formatting.
- Extend `tests/scripts/verify-matrix.test.ts`, `tests/scripts/verification-matrix.test.ts`, `tests/scripts/guardrails.test.ts`, and `tests/integration/demo-server.test.ts`.
- Dogfood V2 + V3 + V4 on this PR: capture real screenshots and recordings, publish them to `feat/screenshots`, verify with `npm run verify:check`, embed them in the PR description, and embed local screenshots + recordings in the final T3 Code executive summary.
