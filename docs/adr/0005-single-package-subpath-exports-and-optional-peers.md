# ADR-0005: Single `pelen` Package with Subpath Entry Points and Optional Peers

## Status

Accepted

## Context

The legacy v0.1 package is evolving into `pelen`, an open-source full-stack kit covering AI routing (`pelen/ai`), framework-agnostic themes (`pelen/themes`), streaming chat protocol & server helpers (`pelen/chat`, `pelen/chat/server`), SolidJS UI components (`pelen/ui`), and installable agent skills (`pelen/skills`), alongside an interactive GitHub Pages docs site (`site/`) and a local reference demo (`demo/`). Server-only Node/Bun apps and React/Python consumers must never be forced to install SolidJS or `@kobalte/core`, while users want one cohesive package name and version.

## Decision

Keep the repository root as the single published `pelen` package with strict subpath `exports`, moving existing router sources into `src/ai/` and re-exporting `pelen/ai` from the root `.` entry (originally with temporary `@deprecated` legacy v0.1 compatibility aliases and a one-time read-only legacy cooldown fallback, later removed in pre-1.0 cleanup). Only `openai` stays in `dependencies`; all UI packages (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`) are declared as optional `peerDependencies`. `site/` (docs) and `demo/` (evaluation baseline with its own dedicated `demo/package.json`) live in-repo outside `"files"` and import only public `pelen/*` specifiers.

## Considered Options

- **npm workspaces monorepo (`packages/pelen`, `apps/*`):** rejected because it moves every existing path, breaks lockfile parity across npm and Bun CI cells, and adds workspace-hoisting complexity.
- **Separate `@pelen/*` scoped packages:** rejected because versions drift apart and consumers must coordinate multiple packages instead of installing one kit.

## Consequences

- `tests/boundaries.test.ts` and `scripts/verify-package.mjs` enforce import-direction invariants and verify zero `solid-js` installation in server-only and React consumers.
- `demo/` exercises the exact packed consumer installation path via its own `demo/package.json`.
- Legacy v0.1 compatibility aliases were originally retained for migration and subsequently removed prior to `1.0.0`.
