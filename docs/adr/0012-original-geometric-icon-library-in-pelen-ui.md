# ADR-0012: Original Geometric Icon Library Inside `pelen/ui`

## Status

Accepted

## Context

`pelen/ui` previously shipped only 21 minimal inline SVG icons whose path data resembled third-party icon packs, leaving major gaps across chat media, hardware telemetry, data tables, collapsible sidebars, and destructive actions while risking copyright/licensing ambiguity for an original open-source kit.

## Decision

Author an original, copyright-free 68-icon geometric SVG library on a 24×24 grid (1.75px stroke, 2px safe zone) organized into 7 modular files under `src/ui/icons/` alongside a searchable `ICON_CATALOG` metadata array, exported directly from `pelen/ui` while preserving all existing `Icon*` export names.

## Considered Options

- **Depend on `lucide-solid` as a peer dependency:** rejected because the user explicitly requested a self-contained, original, copyright-free icon system with an integrated icon documentation section.
- **Create a separate `pelen/icons` subpath:** rejected because internal `pelen/ui` components use icons heavily and a separate subpath duplicates Solid JSX build plumbing without meaningful bundle benefit over tree-shakable named exports.

## Consequences

- Zero third-party icon dependencies or path attribution risks.
- Every UI component, docs page, and demo screen shares one consistent visual stroke language and searchable icon catalog.
