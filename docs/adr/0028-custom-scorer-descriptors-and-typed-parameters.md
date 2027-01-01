# ADR-0028: Custom Scorer Descriptors and Typed Parameters

`pelen` makes host-defined Custom Scorers transparent and tunable in `EvalScorerStudio` through `defineCustomScorer` (in `@pelen/kit/eval/server`), which pairs coded checks with declared **Scorer Rules** and typed **Scorer Parameters**, projects a JSON-safe **Custom Scorer Descriptor** over `GET /custom-scorers` and tRPC `eval.listCustomScorers`, and executes weighted aggregation, `required` gating, and parameter validation from that same declaration. The browser edits JSON parameter values only and never mutates host TypeScript source files or submits executable code.

**Status:** accepted

**Considered Options:**
- **Automatic code introspection (`fn.toString()` / AST parsing):** Displays minified or bundled output, risks leaking inline constants or server internals, cannot infer parameter bounds or labels, and requires a runtime parser dependency.
- **Browser-authored JSON rule DSL:** Duplicates the 15 built-in scorer kinds, cannot reach host domain types or helper functions, and invites regex DoS and DSL sprawl.
- **Sidecar metadata on `register(id, fn, meta)`:** Allows declared rule descriptions and weights to drift silently from what the function actually computes, and forces every host scorer to repeat default merging and validation boilerplate.
- **Declared rules with coded checks (`defineCustomScorer`, chosen):** Keeps scoring logic in type-safe host TypeScript while guaranteeing zero drift between the rules/weights shown in `EvalScorerStudio` and the math executed at runtime. Plain `EvalScorerFn` registrations remain supported as undescribed custom scorers, and an explicit author-supplied `source` string provides an optional read-only code excerpt without ever serializing functions.

**Consequences:**
- `@pelen/kit/eval` exports `EvalCustomScorerDescriptor`, `EvalScorerRule`, `EvalScorerParameter`, `EvalScorerCheck`, `resolveScorerConfig`, and `findCustomScorer` with zero external or Node dependencies, shared by both `@pelen/kit/eval/server` and `@pelen/kit/ui`.
- `EvalScorerSpec.config` persists sparse overrides only (omitting keys equal to unset defaults) so code-defined defaults remain live and `EvalScorerStudio` can distinguish default vs. overridden parameters; resolved parameter values are recorded in `EvalScorerResult.details.config` for historical run traceability.
- `EvalScorerResult.checks` carries per-rule outcomes across SSE streams, tRPC responses, and JSON-backed stores.
- All descriptor fields (including parameter defaults, notes, and any opt-in `source` excerpt) are exposed to authorized Evaluation Lab clients and must never contain secrets.

**Amended 2027-01-01 (#546):** The author-supplied `source` excerpt is gone, because both demo excerpts had drifted from the code they described. `loadScorerDir` (`@pelen/kit/eval/fs`) now reads the real file that the server imports, the host opts in with `exposeSource`, and descriptors carry only the file name and hash. Built-in scorers show code that `scripts/build-scorer-sources.mjs` extracts, with a drift check. Functions are still never serialized, and no route accepts code.
