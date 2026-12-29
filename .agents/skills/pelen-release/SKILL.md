---
name: pelen-release
description: Use when releasing a new version of @pelen/kit to npm — bumping the version, tagging, publishing, cutting a GitHub Release, prereleases, or recovering a failed release. Maintainer-only runbook for the pelen repository; never shipped to package consumers.
---

# Releasing `@pelen/kit`

Releases are **tag-driven and tokenless**. Pushing a `vX.Y.Z` tag that points at `main` runs `.github/workflows/release.yml`, which tests, packs, publishes to npm with provenance via **npm Trusted Publishing (OIDC)**, and creates the GitHub Release with assets.

## Hard rules

- **Never add an `NPM_TOKEN`** (or any npm token) to the repo, GitHub secrets, or CI. Publishing is authorized only by npm's trusted-publisher link to this repo's workflow.
- **Never `npm publish` locally** for an existing package. The only exception was the very first `0.1.0` (see "Bootstrapping a new package").
- **Never rename or move `.github/workflows/release.yml`.** npm trusts exactly `DennisLoska/pelen` + `release.yml`; a rename silently breaks publishing until the trust is re-created.
- Tag only commits that are on `main` and green in CI. The tag must equal `v` + `package.json` `version`.
- Published versions are immutable: a version number can never be reused, even after unpublish.

## Release a new version

1. Start from up-to-date `main` on a release branch:
   ```bash
   git fetch origin && git switch -c release/vX.Y.Z origin/main
   ```
2. Bump the version without creating a tag (tags are created on `main` after merge):
   ```bash
   npm version patch --no-git-tag-version   # or minor | major | prerelease --preid rc
   ```
   The `version` lifecycle script (`scripts/sync-version.mjs`) also updates `PELEN_VERSION` in `src/ai/providers/opencode-go.ts` and `packages[".."].version` in `demo/package-lock.json`. Commit all of them; `npm run version:check` must pass.
3. Verify locally: `npm run typecheck && npm run lint && npm run test && npm run verify:package`.
4. Commit (`chore(release): vX.Y.Z`), push, open a PR, get CI green, merge to `main`.
5. Tag the merged `main` commit and push the tag:
   ```bash
   git fetch origin
   git tag -a vX.Y.Z origin/main -m "pelen vX.Y.Z"
   git push origin vX.Y.Z
   ```
6. Watch the run: `gh run list --workflow release.yml --limit 1`, then `gh run watch <id>`.
7. Verify:
   ```bash
   npm view @pelen/kit version dist-tags --prefer-online
   gh release view vX.Y.Z --json assets --jq '.assets[].name'
   ```
   Expect the new version on npm (with a provenance badge on npmjs.com) and a GitHub Release with `pelen-kit-X.Y.Z.tgz`, `pelen-themes-X.Y.Z.css`, `pelen-themes.css`, and `SHA256SUMS`.

## What `release.yml` does

- **build job** (`contents: read`): `npm run version:check`, validates the tag equals `v<package.json version>`, builds `dist/` once and records its checksums, then typecheck, lint, theme CSS sync check, full Vitest suite, Bun suite (`bun --bun run test:bun`), Deno suite (`npm run test:deno`), `npm run verify:package -- --runtimes=bun,deno,edge --require-runtimes` (Node consumers plus Bun-only, Deno and edge Runtime consumers), a check that `dist/` still matches the recorded checksums, `npm pack`, theme CSS assets + `SHA256SUMS`. The typecheck, test and package steps use the `:no-build` variants of these scripts, so every step tests the `dist/` that gets packed.
- **publish job** (`id-token: write`, `contents: write`): ensures npm >= 11.5.1, then publishes the packed tarball with `--provenance --access public`:
  - If that exact version is already on npm, it **skips** publishing (safe to re-run).
  - Stable versions publish as `latest`, unless npm's current `latest` is newer or equal, in which case it publishes under `release-X.Y` (no `latest` downgrade).
  - Prereleases publish under their preid dist-tag (`alpha`, `beta`, `rc`, `canary`, `next`, `dev`, `nightly`; anything else → `next`) and the GitHub Release is marked prerelease.
  - Creates the GitHub Release (generated notes), or re-uploads assets with `--clobber` if it already exists.

## Recovery

- **Release run failed before publishing** (flaky test, infra): re-run the workflow (`gh run rerun <id>`). Publishing is idempotent.
- **Tag/version mismatch** (`Tag vX does not match vY`): delete the bad tag (`git push origin :refs/tags/vX && git tag -d vX`), fix `package.json` on a PR, re-tag.
- **npm publish fails with 401/403/404 on OIDC**: the trusted-publisher link is missing or wrong. Check with `npm trust list @pelen/kit` (needs 2FA web auth). Recreate with:
  ```bash
  npm trust github @pelen/kit --file release.yml --repo DennisLoska/pelen --allow-publish
  ```
  This requires an npm owner of the `pelen` org with 2FA; the CLI prints a browser auth URL (run it in a real terminal, or under `script -qfec "<cmd>" /dev/null` so the URL is shown unmasked).
- **Bad version published**: do not unpublish; release a fixed patch version. Use `npm deprecate @pelen/kit@X.Y.Z "<reason>"` if users must be warned.

## Bootstrapping a new package (one-time)

npm only allows a trusted-publisher link on a package that already exists, so the very first version of a **new** package name has to be published by hand. This is how `@pelen/kit@0.1.0` shipped:

1. From a clean checkout of `main`, run the publish from inside that checkout. Every command after `cd <dir>` must run inside `<dir>`, never in a feature-branch checkout:

   ```bash
   git fetch origin
   git worktree add --detach <dir> origin/main
   cd <dir>
   npm ci
   npm publish --access public --auth-type=web
   ```

   Because the commands run inside `<dir>`, `npm ci` installs and `npm publish` publishes `main` exactly as it is on `origin`, not the branch you started from. `prepublishOnly` runs the full verification suite first, then the owner approves the browser 2FA prompt.
2. Wait until `npm view <pkg> version --prefer-online` shows the version (registry propagation can take a few minutes).
3. Link the workflow: `npm trust github <pkg> --file release.yml --repo DennisLoska/pelen --allow-publish`.
4. Push the `v<version>` tag; `release.yml` skips npm (already published) and creates the GitHub Release.

Remove the temporary checkout afterwards with `git worktree remove <dir>`.

All later versions go through "Release a new version" above.
