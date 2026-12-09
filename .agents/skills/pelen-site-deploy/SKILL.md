---
name: pelen-site-deploy
description: Use when deploying, previewing, debugging, or recovering the pelen.dev landing page and docs site on Cloudflare Pages — the automatic main-branch deploy, `npm run site:deploy`, Cloudflare/GitHub configuration, token rotation, or a broken production site. Maintainer-only runbook for the pelen repository; never shipped to package consumers.
---

# Deploying `https://pelen.dev`

The landing page (`/`) and docs (`site/`) are a static SolidJS build in `site/dist`, hosted on **Cloudflare Pages** project `pelen` with the custom domain `pelen.dev`.

## Normal path: merge to `main`

Production deploys are automatic. `.github/workflows/pages.yml` runs on:

- **push to `main`** that touches site-affecting paths: `site/**`, `skills/**`, `src/**`, `scripts/build-*.mjs`, `scripts/extract-api.mjs`, `scripts/site-postbuild.mjs`, `scripts/lib/site-docs.*`, `scripts/deploy-site.mjs`, `tsconfig*.json`, `package.json`, `package-lock.json`, or `pages.yml` itself → **build + deploy production**.
- **pull_request** with the same paths → **build only** (validates `npm run site:build`). PRs never deploy and never receive Cloudflare secrets.
- **workflow_dispatch** → rebuilds; deploys only when dispatched on `main` (`gh workflow run pages.yml --ref main`). Use this to redeploy without a code change.

The `deploy` job uses the **`cloudflare-pages` GitHub environment**, whose deployment-branch policy allows only `main`. Its secrets are `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; they exist nowhere else (not repo-level secrets). The optional repo variable `CLOUDFLARE_PAGES_PROJECT` overrides the project name (default `pelen`).

After a deploy, smoke-test:

```bash
for p in / /getting-started /components/chat-sidebar /skills /llms.txt /skills/pelen-skills.md /sitemap.xml /does-not-exist; do
  printf '%-28s ' "$p"; curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "https://pelen.dev$p"
done
curl -sI https://pelen.dev/ | grep -iE 'cache-control|x-frame-options|x-content-type-options'
```

Expect `200` everywhere except `/does-not-exist` → `404`, `text/markdown` for `.md`, and the security headers.

## Local deploys: `npm run site:deploy`

`scripts/deploy-site.mjs` builds (`npm run build` + `npm run site:build` with `PELEN_BASE=/`, `PELEN_SITE_URL=https://pelen.dev/`) and uploads `site/dist` with `npx wrangler@4 pages deploy`, using the developer's own `wrangler login` (no tokens in the repo).

- `npm run site:deploy -- --dry-run` — print the target and Wrangler arguments, upload nothing. Always run this first.
- `npm run site:deploy` — **preview** deploy of the current branch (`<branch>.pelen.pages.dev`); a detached HEAD deploys as `detached-<sha7>`. It never targets `main` implicitly: running it on `main` without `--production`, or with `--branch main`, is refused.
- `npm run site:deploy -- --branch <name>` — preview under an explicit branch alias.
- `npm run site:deploy -- --production` — production (`main`). Refused unless the current branch is `main`, the working tree is clean, and `HEAD` equals `origin/main` (it fetches `origin main` first). Use only to recover when CI cannot deploy.
- `--force` bypasses the production checks with a loud warning. Avoid; it can publish unreviewed or stale content to pelen.dev.
- `--skip-build` reuses an existing `site/dist`; make sure it was built from the commit you are deploying.

## How the build maps to Cloudflare Pages

`scripts/site-postbuild.mjs` (helpers in `scripts/lib/site-docs.mjs`) post-processes the Vite output:

- Every non-root route is written as a flat `site/dist/<route>.html` (e.g. `getting-started.html`, `components/chat-sidebar.html`), so Pages serves the slashless URL with `200`. Never emit `<route>/index.html` (Pages would 308-redirect to a trailing slash and break canonical URLs).
- `404.html` (noindex) makes unknown paths return a real `404`.
- `_headers`: security headers, `must-revalidate` HTML, immutable `/assets/*`, plus text/markdown for `*.md`.
- `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt`, and `skills/*.md` downloads (from the public `skills/` folder).
- Canonical/OG URLs use `https://pelen.dev/<route>` without a trailing slash.

`npm run verify:package` checks the real build output; unit tests use temp dirs and never read `site/dist`.

## Infrastructure (already provisioned)

| Piece | Value |
| --- | --- |
| Cloudflare Pages project | `pelen` (production branch `main`, `pelen.pages.dev`) |
| Custom domain | `pelen.dev`, proxied `CNAME pelen.dev → pelen.pages.dev` in the `pelen.dev` zone |
| GitHub environment | `cloudflare-pages`, deployment branches: `main` only |
| Environment secrets | `CLOUDFLARE_API_TOKEN` (account-scoped **Pages Write** only), `CLOUDFLARE_ACCOUNT_ID` |

Inspect with the Cloudflare CLI (`cf`) or Wrangler, e.g. `cf pages domains list --project-name pelen`, and on GitHub with `gh secret list --env cloudflare-pages` and `gh api repos/DennisLoska/pelen/environments/cloudflare-pages`.

## Rotating the Cloudflare token

1. Create a new API token with only the account permission **Cloudflare Pages: Edit / Pages Write** for this account (no zone, DNS, Workers, or R2 access).
2. Pipe it straight into the environment secret without echoing it: `gh secret set CLOUDFLARE_API_TOKEN --env cloudflare-pages` (paste on stdin).
3. Re-run the latest Pages workflow on `main` (`gh workflow run pages.yml --ref main`) and confirm the deploy succeeds.
4. Revoke the old token in the Cloudflare dashboard (or `cf user tokens delete <id>`).

Never print tokens, never commit them, and never move them to repo-level secrets where PR workflows could reach them.

## Troubleshooting

- **Deploy job fails "Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID"**: the environment secrets are missing or the run is not on `main`. Check `gh secret list --env cloudflare-pages`.
- **A `main` push did not deploy**: the changed files matched no `paths` filter. Redeploy with `gh workflow run pages.yml --ref main`, and if a new build input was added, extend both `paths` lists in `pages.yml` and the expected list in `tests/workflows.test.ts`.
- **"Re-run failed jobs" fails at download-artifact**: the `site-dist` artifact expired (1 day). Use "Re-run all jobs" or dispatch a new run.
- **Custom domain not active / TLS errors**: `cf pages domains list --project-name pelen` should show `status: active`; the proxied CNAME must point to `pelen.pages.dev`.
