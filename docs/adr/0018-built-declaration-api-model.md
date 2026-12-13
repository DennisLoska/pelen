# ADR-0018: Built-declaration API Model as the single source for doc coverage, example checking, and the generated API Reference

`@pelen/kit` documents its public surface with TSDoc in `src/`. It verifies and publishes that documentation from one in-house **API Model** built with the repository's own `typescript` over the **built** `dist/**/*.d.ts` files of every `package.json#exports` `types` entry. The Doc Coverage Gate (`scripts/lib/doc-rules.mjs`), Doc Example compilation (`scripts/lib/check-examples.mjs`), and the API Reference renderer (`scripts/lib/api-reference.mjs`) all read that model.

**Status:** accepted

**Considered Options:**
- **`@microsoft/api-extractor` + `api-documenter`:** Rejected because it needs one config per Entry Point, rejects our `@default` tag (it wants `@defaultValue`; 127 existing uses), produces weak Markdown, cannot compile examples, and is a heavy dependency.
- **TypeDoc (+ markdown plugin) with `validation.notDocumented`:** Rejected because it lags TypeScript releases (we are on TS 6), its JSON and anchor model fights the site and `llms` pipeline, it cannot compile examples, and it cannot express our exemptions (icons, discriminants, `*Props` defaults, Canonical Homes).
- **In-house API Model over the built `.d.ts` (chosen):** Adds no dependencies. One model feeds the gate, the example checker and the renderer with exact rules and anchors. It extends TS-checker code the repo already owns (`extractApi`, the skills snippet checker). New Entry Points are picked up from `package.json#exports` without code changes.

**Consequences:**
- Documentation is enforced against what consumers' editors actually show (`.d.ts` hovers), so `npm run build` must run before `npm run docs:coverage`.
- Each exported symbol has exactly one Canonical Home (the exporting Entry Point whose `dist` directory is the longest prefix of its declaration file). Other Entry Points list it under "Re-exports".
- pelen.dev pages, `/docs/api/<slug>.md`, and `llms-full.txt` are one generated Markdown artifact rendered through the existing `DocPage`/`DocProse` components and cannot drift from the code.
- We own about 1.5k lines of tooling and its tests (`tests/docs/**`, fixture package `tests/fixtures/api-model/`).
- `main` ships at 100% coverage. A per-Entry-Point baseline (`scripts/doc-coverage-baseline/`) may exist only on a feature branch while documentation slices land.
