# Pelen landing page Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give developers an illustrated introduction to Pelen, a one-click install command and direct paths to the guides and live examples.

**Architecture:** Keep the router, metadata, theme state and single Toaster shared. Render the overview at `/` at full width and keep the App Shell around all other routes. Scope the illustration and editorial styling to the landing page, leaving the Theme Switcher in control of live examples and documentation.

**Tech Stack:** SolidJS, Solid Router, CSS, local WebP, public `@pelen/kit` imports and Vitest.

---

### Task 1 — Standalone overview

- [x] Add landing tests to the UI suite. Check the link to `/getting-started`, mobile navigation disclosure and copying `npm install @pelen/kit` with success and failure feedback. Confirm the new behavior fails on the previous homepage with `npx vitest run --project ui tests/ui/landing-page.test.tsx`.
- [x] Branch on the base-stripped path in `site/src/app.tsx`. Keep the existing route list and the single Toaster across both layouts. Use the existing GitHub and base-aware asset helpers in `site/src/lib/site.ts`.
- [x] Convert the 1962 × 801 mountain print to `site/public/images/pelen-mountain-hero.webp`. In `site/src/routes/home.tsx` and its scoped stylesheet, place the title and controls over the empty paper at left. At small widths put the landscape below the copy so the hiker remains visible.
- [x] Provide keyboard-accessible navigation, install feedback, a runtime strip, module links, themed live examples, package manager tabs, and the existing overview Markdown. Verify that navigation from the home page to guides and back restores the correct layout.
- [x] Run `npm run test` (including `npm run build`), `npm run lint`, `npm run typecheck`, `npm run docs:check` and `npm run site:build`. Inspect the 1440, 1280 and 390 pixel layouts for text contrast, cropping and overflow. Verify the page at `/` and under a URL prefix.

### Task 2 — Shared site identity

The revised design supersedes Task 1’s mountain illustration and independent palette. Use a centered introduction to Pelen as an open-source TypeScript kit, framed by technology icons. Make the interactive product preview the first thing below the main actions.

- [x] Extend the UI tests in `tests/ui/landing-page.test.tsx` to cover the heading and navigation between the chat, settings and AI router examples. Test Obsidian on a fresh visit and saved theme preferences. Confirm the new tests fail on the illustrated page.
- [x] In `site/src/routes/home.tsx`, `landing.css` and `landing-marks.ts`, replace the backdrop with a subtle grid and vector marks. Use the same theme tokens as the documentation. Include a keyboard-accessible preview with the routing example from `site/content/ai.md`. Retain installation, module guides and overview.
- [x] Replace `site/public/images/pelen-mark.svg` with a geometric P and share the brand between the homepage, docs in `site/src/app.tsx` and favicon in `site/index.html`. Remove the obsolete WebP.
- [x] Use shared site theme options from `site/src/lib/site-theme.ts` in `site/vite.config.ts` and `site/src/main.tsx` for pre-paint and runtime. Keep the library default and saved user preferences intact.
- [x] Repeat the Task 1 checks, inspect desktop and mobile layouts and verify theme persistence across the homepage and docs. Commit as `feat(site): refresh Pelen landing and branding`.

### Task 3 — Landing preview and runtime documentation

- [x] Scope the focus outline in `site/src/routes/landing.css` to landing controls. Verify that focus in the real Chat Composer uses the component’s own rounded ring.
- [x] Share the ChatPanel preview and scripted transport across `site/src/routes/home.tsx` and `site/src/registry/previews.tsx`. Follow the demo client’s public imports and typecheck the displayed chat example.
- [x] Use `site/public/images/pelen-mark.svg` in the README header. Align runtime claims across the README, `site/content/runtimes.md`, guides, skills, and glossary. Distinguish CI’s `node:vm` coverage, local `workerd` results and the missing `AbortSignal.any` in `@edge-runtime/vm` 5. Recommend the Node.js runtime for Vercel.
- [x] Run `npx vitest run tests/ui/landing-page.test.tsx tests/site/runtimes-doc.test.ts` and repeat the full Task 1 checks. Preserve the approved design, public API and package version. Commit the focus, preview and documentation updates together.
