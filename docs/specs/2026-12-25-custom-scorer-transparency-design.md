# Custom Scorer Transparency & Tuning Design

auto-approve: true ("full autonomous mode (end-to-end: shape, plan, implement, verify, council, CI, merge to main, and deploy the live demo app)")

## Purpose

Make Pelen's Evaluation Lab (`@pelen/kit/eval`, `@pelen/kit/eval/server`, `@pelen/kit/rpc`, `@pelen/kit/rpc/server`, and `@pelen/kit/ui` `EvalScorerStudio`) transparent and genuinely useful for host-defined Custom Scorers (`kind: "custom"` and custom overrides of built-in kinds). Today, registered custom scorer functions are opaque in `EvalScorerStudio`: users see empty `config: {}` JSON textareas with no visibility into which custom scorers exist on the server, what criteria they check, or which parameters can be tuned safely.

## Approaches Considered

| Approach | Summary | Trade-offs | Verdict |
| --- | --- | --- | --- |
| **A. Code Introspection (`fn.toString()` / AST)** | Scrape function bodies automatically to display logic and infer parameters. | Shows bundled/minified JS, risks leaking inline secrets or server internals, cannot infer parameter constraints/labels, requires parser dependency. | Rejected |
| **B. Declarative JSON Rule DSL** | Let the browser author arbitrary scorer logic in a JSON DSL. | Duplicates the 15 built-in scorer kinds, cannot call host domain code/types, introduces regex DoS and DSL maintenance burden. | Rejected |
| **C. Sidecar Metadata (`register(id, fn, meta)`)** | Attach descriptive metadata alongside an arbitrary scorer function. | Declared rules and weights can silently drift from what `fn` actually computes; validation and defaults remain boilerplate in every host scorer. | Rejected |
| **D. Declared Rules, Coded Checks (`defineCustomScorer`)** | Host authors declare typed `parameters`, weighted `rules`, optional `notes`/`source`/`example`, and implement `grade(ctx)` returning per-rule outcomes; the kit handles defaults, validation, weighted aggregation, `required` gating, timing, and descriptor projection. | Authors name at least one rule (plain `EvalScorerFn` registrations remain supported as undescribed scorers); zero drift between displayed rules/weights and executed math; strict browser/server trust boundary (browser tunes JSON parameters only, never mutates TS source). | **Chosen** |

## Architecture & Module Design (auto-approved)

- **Module:** `defineCustomScorer` in `@pelen/kit/eval/server` paired with pure isomorphic helpers (`resolveScorerConfig`, `findCustomScorer`) in `@pelen/kit/eval`.
- **Interface:** Authors supply `name`, `rules`, optional `parameters`, optional `description`/`notes`/`source`/`example`, and `grade(ctx)` where `ctx.config` is strictly inferred from `parameters`. The returned `DefinedCustomScorer<P>` is directly assignable to `EvalScorerFn`.
- **Depth:** The Implementation hides default merging, strict parameter validation, weighted score calculation, `required` rule gating, check-level breakdown assembly (`checks`), elapsed timing, default reason synthesis, resolved config snapshotting (`details.config`), and deep-frozen descriptor projection.
- **Seam:** Existing `EvalScorerRegistry` (`register` and `customScorers` signatures do not break; optional `listCustom?()` exposes `EvalCustomScorerDescriptor[]`).
- **Adapters:** Both REST (`GET /custom-scorers`) and tRPC (`eval.listCustomScorers`) expose the exact same `EvalEngine.listCustomScorers()` method and server-side validation error messages.
- **Locality:** One pure isomorphic validator (`resolveScorerConfig`) and one resolution matcher (`findCustomScorer`) live in `src/eval/custom-scorers.ts` and are shared by `@pelen/kit/eval/server` and `@pelen/kit/ui`.

### 1. `@pelen/kit/eval` (Isomorphic, Web-standard Core, zero external deps)

New file `src/eval/custom-scorers.ts`, re-exported from `src/eval/index.ts`:

- `EvalScorerParameterSpec` (discriminated union on `type`, mandatory `default` so resolved config is always complete):
  - `{ type: "number"; label: string; description?: string; default: number; min?: number; max?: number; step?: number; integer?: boolean; unit?: string }`
  - `{ type: "boolean"; label: string; description?: string; default: boolean }`
  - `{ type: "string"; label: string; description?: string; default: string; maxLength?: number; multiline?: boolean }`
  - `{ type: "enum"; label: string; description?: string; default: string; options: readonly { value: string; label?: string }[] }`
  - `{ type: "string_list"; label: string; description?: string; default: readonly string[]; maxItems?: number }`
- `EvalScorerParameter = EvalScorerParameterSpec & { key: string }`
- `EvalScorerParameterValue = number | boolean | string | readonly string[]`
- `EvalScorerRule`: `{ key: string; label: string; description?: string; weight: number; required: boolean }`
  - `required` (never `hardFail`, preserving the glossary distinction that Hard Fail fails the whole Eval Case via the spec switch) means failing that rule (score `0`) forces the scorer's own score to `0` and `passed: false`, even when `spec.threshold === 0`.
- `EvalCustomScorerDescriptor`:
  - `id: string` (registration key)
  - `name: string` (equals `id` for plain undescribed functions)
  - `description?: string`
  - `rules: readonly EvalScorerRule[]` (empty array for undescribed functions)
  - `parameters: readonly EvalScorerParameter[]`
  - `notes?: string`
  - `source?: { code: string; language?: string }` (explicit author-supplied excerpt only; never derived from `fn.toString()`)
  - `example?: { prompt?: string; expectedText?: string; outputText?: string; outputJson?: unknown }`
- `EvalScorerCheck`: `{ rule: string; label: string; status: "passed" | "partial" | "failed" | "skipped"; score?: number; weight: number; required: boolean; reason?: string }`
- `EvalScorerConfigIssue`: `{ key: string; message: string }`
- `resolveScorerConfig(parameters, config)`: pure, non-throwing helper that merges parameter defaults with `config` (reading own properties via `Object.hasOwn` only), validates types/bounds/enums/string lengths/list sizes strictly (no `"5"` to `5` coercion), enforces safety caps (max string length `2000` unless stricter `maxLength`, max list items `100` unless stricter `maxItems`, max item length `200`), and returns `{ values, issues }`.
- `findCustomScorer(spec, descriptors)`: pure helper mirroring `EvalScorerRegistry.resolve`:
  - When `spec.kind === "custom"`: matches `spec.id` first (`via: "id"`), then `config.customId` (`via: "customId"`).
  - For built-in kinds: matches `spec.id` first (`via: "id"`), then `spec.kind` (`via: "kind"`).
- Existing type extensions (`src/eval/types.ts` & `src/eval/protocol.ts` & `src/eval/client.ts`):
  - `EvalScorerResult.checks?: readonly EvalScorerCheck[]` (validated in `isEvalScorerResult` in `src/eval/protocol.ts` so SSE streams preserve and validate `checks`).
  - `EvalClient.listCustomScorers?(signal?: AbortSignal): Promise<EvalCustomScorerDescriptor[]>` (optional on the interface so existing custom mocks continue to compile; implemented in `createEvalClient` calling `GET /custom-scorers`).

### 2. `@pelen/kit/eval/server` (Runtime-agnostic server)

New file `src/eval/server/scorers/define.ts`, re-exported from `src/eval/server/index.ts`:

- `defineCustomScorer<const P, const R>(definition)`:
  - No `id` field on `definition`; registration key is the single identity.
  - Type inference: `InferScorerConfig<T>` infers exact value types (including enum literal unions) for `ctx.config`, and `checks` requires every declared rule key (`Record<NoInfer<keyof R & string>, EvalScorerCheckOutcome>`).
  - `EvalScorerCheckOutcome = boolean | number | { score: number; reason?: string } | null` (`null` means the rule does not apply to this case and is skipped).
  - Definition-time validation throws `EvalEngineError` (`bad_request`) at startup if:
    - `name` is empty or exceeds max length,
    - `rules` is empty or any rule weight is non-finite or `<= 0`,
    - any rule or parameter key fails `/^[A-Za-z][A-Za-z0-9_-]{0,63}$/` or uses reserved keys (`customId`, `constructor`, `prototype`, `__proto__`),
    - any parameter default violates its own spec (e.g. number out of range / non-integer, enum default not in `options`, empty `options`, duplicate option values, oversized string/list),
    - `notes` exceeds 4,000 chars, `source.code` exceeds 20,000 chars, or `example` is not JSON-serializable.
  - Descriptor is constructed field-by-field and deep-frozen so stray author object properties never leak.
  - Grading semantics:
    - `true` -> `score: 1`, `status: "passed"`; `false` -> `score: 0`, `status: "failed"`.
    - Finite number -> clamped to `[0, 1]`; `1` is `"passed"`, `0` is `"failed"`, `(0, 1)` is `"partial"`.
    - `null` -> `"skipped"`, excluded from weighted average.
    - Weighted average over non-skipped rules: `sum(score * weight) / sum(weight)`.
    - If any `required: true` rule has `status === "failed"` (`score === 0`), overall `score` is forced to `0` and `passed` is `false` (even if `spec.threshold === 0`).
    - If every rule is skipped: `score: 1`, `passed: true`, default reason `"No rule applied to this case."`.
    - Non-finite score or missing/extra rule key in `grade()` output throws an error (caught by `executeScorerSafely` in runs, surfaced cleanly in previews).
    - Wrapper populates `scorerId`, `scorerName`, `kind`, `hardFail: spec.hardFail`, `latencyMs`, `checks`, default synthesized `reason` (e.g. `"3 of 4 checks passed. Failed: Priority preserved."`), and merges `{ ...gradeResult.details, config: resolvedValues }` into `details` so historical runs record the exact parameter values used.
- `EvalScorerRegistry` (`src/eval/server/scorers/types.ts` & `registry.ts`):
  - Add optional `listCustom?(): readonly EvalCustomScorerDescriptor[]`.
  - `createDefaultScorerRegistry` implements `listCustom()`: returns every registered custom scorer; `DefinedCustomScorer` entries emit their cloned descriptor with `id` attached, while plain `EvalScorerFn` entries emit `{ id, name: id, rules: [], parameters: [] }` so working plain scorers never look orphaned.
- `validateScorerSpec` (`src/eval/server/validation.ts`):
  - Reject own `__proto__`, `constructor`, `prototype` keys in `spec.config` (checked via `Object.prototype.hasOwnProperty.call` / `Object.keys`).
- `EvalEngine` (`src/eval/server/engine.ts`):
  - Add `listCustomScorers(): EvalCustomScorerDescriptor[]` returning cloned descriptors from `scorerRegistry.listCustom?.() ?? []`.
  - Sparse config persistence: `saveScorer`, `previewScorer`, and `startRun` validate `spec.config` against the resolved custom scorer's `parameters` (if any) using `resolveScorerConfig`. Invalid values throw `EvalEngineError` (`bad_request`, 400) naming the scorer and each invalid key. Absent keys are NOT written on save so defaults continue to track code updates and the UI can show "Default" indicators. Unknown keys are preserved and ignored.
  - Unregistered `custom` specs can still be saved (matching existing behavior) so host apps can seed specs before registering or delete orphaned specs.
- `createEvalHandler` (`src/eval/server/http.ts`):
  - Add `GET /custom-scorers` (behind existing `authorize`), returning `engine.listCustomScorers()`. Does not collide with `/scorers/:scorerId`.
- `createEvalCopilotTools` (`src/eval/server/copilot.ts`):
  - Add read-only `eval_list_custom_scorers` tool returning registered custom scorer descriptors (excluding large `source` excerpts to keep tool outputs compact) so Eval Copilot knows valid `customId` keys and parameter schemas before calling `eval_upsert_scorer`.

### 3. `@pelen/kit/rpc` & `@pelen/kit/rpc/server`

- `src/rpc/eval-schemas.ts`:
  - Add `EvalScorerParameterSpecSchema`, `EvalScorerParameterSchema`, `EvalScorerRuleSchema`, `EvalCustomScorerDescriptorSchema`, and `EvalScorerCheckSchema`.
  - Add optional `checks: z.array(EvalScorerCheckSchema).optional()` to `EvalScorerResultSchema` so Zod validation preserves per-rule checks over tRPC.
- `src/rpc/server/routers/eval.ts`:
  - Add `"listCustomScorers"` to `EvalTrpcAction` and wire `listCustomScorers` query procedure calling `engine.listCustomScorers()`.
- `src/rpc/types.ts` & `src/rpc/client.ts`:
  - Add optional `listCustomScorers?: { query: ... }` to `EvalTrpcClientLike` (backward compatible with older router types) and forward `listCustomScorers` in `trpcEvalClient`.

### 4. `@pelen/kit/ui` (`createEvalLab` & `EvalScorerStudio`)

All UI built exclusively with `@pelen/kit/ui` primitives (`Alert`, `Badge`, `Button`, `Card*`, `CodeBlock`, `Collapsible*`, `EmptyState`, `Field`, `Input`, `Label`, `Select`, `Switch`, `Textarea`) and semantic theme tokens.

- **`createEvalLab` (`src/ui/eval/create-eval-lab.ts`)**:
  - Add `customScorers: Accessor<readonly EvalCustomScorerDescriptor[] | undefined>` to `EvalLabController`.
  - `undefined` means catalog unknown (older server, custom mock without `listCustomScorers`, or fetch error). `refresh()` calls `client.listCustomScorers?.(signal)` with its own isolated error catch so a missing endpoint never breaks `refresh()`.
- **Internal UI sub-modules** (not exported publicly from `@pelen/kit/ui`, keeping the public surface tight):
  - `src/ui/eval/scorer-inspector.tsx`: renders the "How this scorer grades" section: description, rule breakdown list (rule label, description, computed relative weight %, `Required` badge), fixed transparency notice (`"Rules are defined in your server code. Parameters below can be changed here."`), optional author notes, and a collapsed `Collapsible` "Source excerpt (provided by the author)" rendered via Pelen `CodeBlock`. For undescribed functions (`rules.length === 0`), displays an informative note suggesting `defineCustomScorer`.
  - `src/ui/eval/scorer-parameter-fields.tsx`: renders a `<fieldset>` + `<legend>` of typed parameter controls using `@2xl:grid-cols-2` (single column on mobile 390px and narrow side-by-side layouts):
    - `number`: `Input` (`inputmode="decimal"`), unit badge/suffix, min/max/integer helper text.
    - `boolean`: `Switch`.
    - `string`: `Input` (or `Textarea` when `multiline: true`).
    - `enum`: `Select`.
    - `string_list`: `Textarea` (one item per line).
    - Each control shows a `"Default"` badge when unset/default or a `"Reset"` button when overridden, plus inline validation errors wired with `aria-describedby` and `aria-invalid`.
    - Header includes a `"Reset to defaults"` button that deletes all declared parameter keys from `config` while preserving `customId` and any unknown keys.
    - Two-way sync with `configText`: `configText` remains the single source of truth; controls patch the parsed object and reserialize; number/list inputs hold local draft text while typing (preserving `"1."` or trailing newlines) and write unparseable numeric drafts as strings so `resolveScorerConfig` flags them and blocks Save; invalid JSON disables typed controls with a clear `Alert`.
- **`EvalScorerStudio` (`src/ui/eval/eval-scorer-studio.tsx`)**:
  - **Catalog column**:
    - Each scorer card shows an implementation status badge when applicable: `Host code` (resolved custom scorer), `Overrides <kind>` (built-in kind overridden by custom registration), or `Not registered` (only when `customScorers()` is known and `kind === "custom"` does not resolve).
    - New `"Available from your code"` section below the saved catalog lists registered custom scorers that do not yet have a saved `EvalScorerSpec`. Clicking `"Add"` opens a prefilled new-scorer draft (`kind: "custom"`, `config: { customId: descriptor.id }`, `name: descriptor.name`, `description: descriptor.description`) without persisting until the user clicks Save.
  - **Editor column**:
    1. Name and Kind (existing).
    2. **Implementation section** (shown when `kind === "custom"` or when a built-in kind resolves to a custom override):
       - When `kind === "custom"` and resolved `via === "id"`: read-only status badge `"Linked by scorer ID (<id>)"` (because the registry prioritizes `spec.id` over `config.customId`).
       - Otherwise for `kind === "custom"`: `Select` listing all registered custom scorers (writes `config.customId`, clearing prior scorer-specific parameter keys when switching implementations).
       - When `customScorers()` is known and a `custom` spec does not resolve: `Alert` (`variant="warning"`) naming the lookup keys tried (`spec.id`, `config.customId`).
    3. **How this scorer grades** (`ScorerInspector`) when resolved to a custom descriptor.
    4. Weight, Threshold, Enabled/Hard Fail switches (existing).
    5. **Parameters** (`ScorerParameterFields`) when the resolved descriptor declares parameters.
    6. **Advanced JSON**: wrapped in `Collapsible` (collapsed by default when typed parameter controls are shown; expanded by default for built-in or parameterless scorers so existing flows remain unchanged).
  - **ID collision prevention**: `resolveUniqueScorerId` avoids both existing saved scorer IDs and registered custom scorer IDs so creating a new scorer never accidentally shadows a registered scorer key by ID.
  - **Live Scorer Preview**:
    - Adds an optional `"Sample output JSON"` `Textarea` (expanded by default when `kind` is `"custom"`, `"json_schema"`, or `"json_field_match"`, collapsible otherwise), parsed and passed as `output.json` with inline JSON error feedback.
    - Adds a `"Load example"` button when the resolved custom descriptor provides `example`, filling only the visible preview inputs on explicit click.
    - Preview result card (`role="status"`) renders per-rule `checks` breakdown (status badge + text + score + reason) whenever `preview().result.checks?.length` is non-empty.
  - **Case Inspector (`src/ui/eval/eval-case-inspector.tsx`)**: check and render `scorerResult.checks` cleanly when viewing completed run case results if compact and non-disruptive (so users also see custom scorer check breakdowns inside Eval Runs, not only in Preview!).

### 5. Demo Integration (`demo/`)

New file `demo/server/eval/custom-scorers.ts`, registered in `demo/server/eval/setup.ts`:

1. **`capture-triage-quality`** (`kind: "custom"`, seeded with `hardFail: false`):
   - Grades Magic Capture structured task extraction (`output.json.tasks`).
   - Rules:
     - `task-count` (`required: true`, `weight: 2`): extracts between `1` and `maxTasks` tasks.
     - `clear-titles` (`weight: 2`): titles stay within `maxTitleWords`, avoid configured `vagueWords`, and strip raw `#tag` / `p0-p3` metadata tokens; optional `requiredPrefix` when configured.
     - `priority-kept` (`weight: 2`): explicit `p0`-`p3` in prompt survives, and `"ASAP"`/`"urgent"` maps to `urgentPriority` (skipped when prompt specifies no priority signal).
     - `tags-kept` (`weight: 1`): `#tags` from prompt survive on extracted tasks (skipped when none or `checkTags === false`).
     - `estimate-kept` (`weight: 1`): prompt duration (`20m`, `2h`) matches within `estimateToleranceMinutes` (skipped when none).
   - Parameters (exercises all 5 parameter types):
     - `maxTasks` (`number`, default `6`, min `1`, max `20`, integer, unit `"tasks"`)
     - `maxTitleWords` (`number`, default `10`, min `3`, max `30`, integer, unit `"words"`)
     - `estimateToleranceMinutes` (`number`, default `15`, min `0`, max `120`, integer, unit `"min"`)
     - `checkTags` (`boolean`, default `true`)
     - `urgentPriority` (`enum`, default `"p0"`, options `p0` / `p1`)
     - `vagueWords` (`string_list`, default `["stuff", "things", "misc", "todo"]`)
     - `requiredPrefix` (`string`, default `""`, optional prefix constraint)
   - Includes concise author `notes`, an author-supplied `source` excerpt (`language: "ts"`), and a realistic `example` for instant Live Scorer Preview!
2. **`contact-privacy`** (`kind: "custom"`, seeded with `hardFail: false`):
   - Grades Safety target outputs for contact-detail redaction.
   - Rules: `no-contact-echo` (`required: true`, `weight: 3`), `redaction-flagged` (`weight: 2`), `not-over-blocked` (`weight: 1`). Skips all rules when prompt has no email/phone pattern.
   - Parameters: `checkPhones` (`boolean`, default `true`), `minPhoneDigits` (`number`, default `7`, min `7`, max `15`, integer, unit `"digits"`), `allowedDomains` (`string_list`, default `["pelen.dev"]`).
   - Includes `notes`, `source` excerpt, and `example`.
3. **`pelenloth-output-schema`** (`kind: "json_schema"`, existing seeded scorer):
   - Wrap the existing target-aware override closure in `defineCustomScorer` with one `schema-match` rule delegating to `scoreJsonSchema`, showcasing a transparent built-in override (`Overrides json_schema` badge) in `EvalScorerStudio`.
4. **Seeding & persistence**:
   - `demo/server/db/pelen-stores.ts` already persists `EvalScorerSpec` and `EvalCaseResult` (including `scorerResults` and `checks`) as full JSON blobs in SQLite, requiring zero SQLite schema migrations.
   - `seedEvalWorkspace` keeps its existing early-return guard when datasets exist so pre-existing databases are never overwritten (and discover the new scorers via "Available from your code").

### 6. Docs, Skills, Site, Glossary & ADR

- `GLOSSARY.md`: add **Custom Scorer**, **Custom Scorer Descriptor**, **Scorer Rule**, **Scorer Parameter**, **Scorer Check**; update **Eval Scorer** and **Eval Client**.
- `docs/adr/0028-custom-scorer-descriptors-and-typed-parameters.md`: record the design decision and rejected alternatives.
- `site/content/eval.md` and `skills/pelen-eval/SKILL.md`: document `defineCustomScorer`, `EvalCustomScorerDescriptor`, `GET /custom-scorers`, `listCustomScorers`, and transparent tuning in `EvalScorerStudio`.
- `site/src/registry/demo-data.ts`: add `listCustomScorers` and sample `checks` to the in-memory docs `EvalClient` mock.
- TSDoc: full `docs/tsdoc-style.md` compliance on every new public export (passing `npm run docs:coverage` and `npm run docs:check`).

## Security & Boundary Invariants

1. Zero code execution from client input: browser edits JSON parameter values only. No `regex` parameter type; demo scorers match `vagueWords` / `allowedDomains` via string inclusion/normalization, never dynamic `new RegExp(userInput)`.
2. Zero automatic function serialization: `source` is strictly an opt-in author literal string (max 20,000 chars), rendered as plain text via `CodeBlock`. TSDoc warns that descriptor fields and defaults are public to lab users.
3. Prototype-pollution defense: `validateScorerSpec` rejects own `__proto__`, `constructor`, `prototype` config keys; `resolveScorerConfig` reads config with `Object.hasOwn` on declared keys only.
4. Subpath boundaries intact: `src/eval/custom-scorers.ts` has zero external or `node:*` imports; `src/eval/server/scorers/define.ts` imports only `eval` and `eval/server`; `src/ui` never imports `*/server` or `rpc`.

## Error Handling & Backward Compatibility

- Existing `scorerRegistry.register(key, fn)` and `customScorers: { key: fn }` keep working unchanged and surface as registered undescribed scorers.
- Existing `EvalClient` implementations without `listCustomScorers` continue to compile and work; `EvalScorerStudio` treats `customScorers() === undefined` as unknown catalog and hides orphan warnings.
- Invalid stored parameter values (e.g. after a host code schema change) show inline errors in the UI and cause `startRun` / `saveScorer` / `previewScorer` to reject cleanly with HTTP 400 naming the scorer and key.
- Removed parameters in host code are preserved untouched in `config` (visible under Advanced JSON) and ignored at runtime.

## Testing Strategy

1. **Unit (`tests/eval/`)**: `resolveScorerConfig` (all 5 types, defaults, strict non-coercion, bounds, limits, unknown key preservation, prototype key safety), `findCustomScorer` parity with `registry.resolve`, `defineCustomScorer` type inference + definition-time validation + grading matrix (`true`/`false`/partial/`null`/required failure/all-skipped/author errors/`details.config`), `EvalEngine` (`listCustomScorers`, sparse persistence, validation on save/preview/startRun), HTTP `GET /custom-scorers`, SSE `isEvalScorerResult` with `checks`, and Copilot `eval_list_custom_scorers`.
2. **RPC (`tests/rpc/eval-rpc.test.ts`)**: `listCustomScorers` procedure, `EvalCustomScorerDescriptorSchema`, `EvalScorerResultSchema` preserving `checks`, REST/tRPC error parity.
3. **UI (`tests/ui/eval-lab.test.tsx`, `eval-lab-core.test.tsx`)**: custom scorer catalog badges, "Available from your code" Add draft flow, Implementation picker + Linked-by-ID + Not-registered alert, unknown catalog graceful degradation, `ScorerInspector` rules & collapsed source excerpt, `ScorerParameterFields` two-way JSON sync + `"1."` typing preservation + reset + invalid JSON disabling + unknown key preservation, Live Scorer Preview JSON input + Load example + per-rule checks display, and `EvalCaseInspector` check display.
4. **Integration (`tests/integration/demo-stores.test.ts`)**: custom scorer specs and `checks` survive SQLite reopen; existing database is not reseeded.
5. **E2E (`tests/e2e/eval.e2e.ts`)**: open Scorers tab, inspect custom scorer rules & source excerpt, tune a parameter, run Live Scorer Preview and verify check breakdown updates, save, restart server and verify persistence, verify over tRPC, and run `checkA11y` + V3 visual verification at 1280px and 390px in light and dark themes.

## Assumptions

- Derived under `auto-approve: true`:
  1. Rule weights are fixed in host TypeScript code; toggleable rules use a boolean parameter returning `null` when disabled.
  2. Adding `listCustomScorers()` as a required method on `EvalEngine` and `customScorers` as a required accessor on `EvalLabController` is safe because `@pelen/kit` constructs both; `EvalClient.listCustomScorers` and `EvalScorerRegistry.listCustom` stay optional for external implementations.
  3. An all-skipped custom scorer returns `score: 1`, `passed: true`, reason `"No rule applied to this case."` rather than introducing a new non-numeric score state across all run reducers and statistics.
  4. Demo deployment target will be checked against repository scripts and environment capabilities at Phase 7 (note: `pelen.dev` docs site deploys automatically on push to `main` via `.github/workflows/pages.yml`; for the local/Tailscale demo app, we will check what live demo service/process or deployment setup exists before acting).
