# TSDoc standard for `@pelen/kit`

Every public export of every Entry Point is documented to this standard. The **Doc Coverage Gate** checks the shipped `.d.ts`, not `src/`, because the declarations are what editors and the generated **API Reference** read.

```bash
npm run build
npm run docs:coverage -- --strict                                 # every Entry Point, including Doc Examples
node scripts/doc-coverage.mjs --entry chat --examples --strict    # one Entry Point
node scripts/doc-coverage.mjs --entry ui --decl-path dist/ui/eval/ --examples --strict
```

Every run is strict by construction (`--strict` is accepted for compatibility).

Violations print as `<specifier>[#<export>][.<member>] <rule>: <message> (dist/…d.ts:<line> → src/…:<line>)`. `example-compiles` violations print the TypeScript diagnostic (`example 1:3 TS2345: …`) in place of `<rule>: <message>`.

## 1. Anatomy

```ts
/**
 * Creates a Router that walks the configured Routes and applies Cooldowns.   ← one-sentence summary
 *
 * Retries and Fallback follow the {@link RoutingPolicy}.                     ← optional body (Markdown)
 *
 * @typeParam T - …
 * @param config - Providers, policy and stores.
 * @returns A ready Router.
 * @throws {@link PelenError} with `code` `"configuration"` when no provider is configured.
 * @remarks Server-only: reads provider keys from `process.env`.
 * @example
 * ```ts
 * …
 * ```
 * @see {@link pelen}
 */
```

Block tags appear in this order: `@typeParam`, `@param`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@experimental` / `@deprecated`.

An empty tag counts as missing: a bare `@default`, `@returns` or `@param name` with no text, and an `@example` fence with blank code, all fail their rule.

## 2. Summary (`summary`, `member-summary`)

One sentence ending in `.`, `!` or `?`. A code span or `{@link}` may come right before the period. Functions, methods and constructors start with a verb; types and members start with a noun phrase (callback members may start with "Called when …"). Never restate the name.

```ts
// ✅
/** Creates a Cooldown store backed by a JSON file. */
/** Options for {@link fileCooldownStore}. */
// ❌ restates the name, no period
/** fileCooldownStore */
// ❌ no terminal punctuation
/** Options for the file store */
```

Doc comments never contain Markdown headings (`#`); use bold text instead.

## 3. Tag vocabulary (`unknown-tag`)

Allowed: `@param`, `@typeParam`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@deprecated`, `@experimental`, `@packageDocumentation`, inline `{@link}`. `@internal` may only appear on code that no Entry Point exports (`internal-export`).

| Rejected | Use |
| --- | --- |
| `@return` | `@returns` |
| `@defaultValue` | `@default` |
| `@beta`, `@alpha` | `@experimental` |
| `@since`, `@privateRemarks`, `{@linkcode}`, `{@inheritDoc}` | prose, or nothing |

Any `@word` after whitespace starts a tag (TypeScript parses it that way in hovers too). In prose, wrap it in a code span: write `` `@pelen/kit/ui` ``, never a bare @pelen/kit/ui. Inside an `@example` fence the rule still applies, including `//` comments: only quoted strings such as the import specifier `"@pelen/kit/ai"` are safe (see section 8).

```ts
// ✅
/** Re-exported from `@pelen/kit/ai`. */
// ❌ "@pelen" becomes an unknown tag and the hover is truncated
/** Re-exported from @pelen/kit/ai. */
```

## 4. Parameters (`param`, `param-unknown`)

Use `@param name - Description.` for every parameter of exported functions, callable constants and constructors. Put constructor tags on the constructor itself. Method tags are optional. Docs are pooled across overloads, so one comment may document all of them. Stale names fail. A destructured parameter is matched by position. Document options objects on their `*Options` interface, never with `@param options.x`.

The `unrendered-tag` rule rejects tags the API Reference would drop. For function type aliases, components, icons and callback properties, describe arguments and return values in prose. Document component props on `*Props`. None of these declarations supports `@param` in the reference. Only callable members such as callback properties can also render `@returns` in their member row. Use `@typeParam` only for names in the exported symbol's type parameter list. Describe method generics and type parameters specific to later overloads in prose.

```ts
// ✅
/** … @param state - Current chat state. @param input - Event or action to apply. */
// ❌ missing `input`, stale `event`
/** … @param state - Current chat state. @param event - Event. */
```

```ts
// ✅ constructor documented on the constructor
/** Error raised when a Route names a model outside the Allowlist. */
export class ModelNotAllowedError extends PelenError {
  /**
   * Creates the error for a rejected Route.
   * @param route - Route whose model is not allowed.
   */
  constructor(route: Route) {
    super("model_not_allowed", { route });
  }
}
```

## 5. Returns (`returns`, `returns-void`)

`@returns` describes the value. Promises say "Resolves to …"; streams say what is yielded. It is omitted for `void`, `Promise<void>` and `never`, where writing it fails, and for components (`JSX.Element`), whose `*Props` interface documents them. Built-in errors that are thrown or rejected deliberately (`TypeError`, `RangeError`, `SyntaxError`, plain `Error`, tRPC `TRPCError`) are described in `@remarks` (or "Rejects with an `Error` when …" inside `@returns`), never in `@throws`.

```ts
// ✅
/** … @returns Resolves to the latest snapshot. */
// ❌ on a void function
/** … @returns Nothing. */
```

## 6. Throws (`throws-format`)

`@throws` starts with `{@link X}`, where `X` is a public error class. Link the most specific class and name the code. The link always comes first, so async APIs write `@throws {@link X} Rejects when …`, never `@throws Rejects with {@link X}`. Only document deliberate errors. Built-in errors (`TypeError`, `RangeError`, `SyntaxError`, plain `Error`, `TRPCError`) are not public exports and cannot satisfy this rule; describe them in `@remarks` (see section 5).

```ts
// ✅
/** @throws {@link RoutesExhaustedError} when every Route fails. */
/** @throws {@link PelenError} with `code` `"timeout"` when the provider does not answer in time. */
/** @throws {@link ChatEngineError} with `code` `"busy"` when the session already streams. */
/** @throws {@link ModelNotAllowedError} when the model is outside the Allowlist. */
// ❌ no link
/** @throws Error when it fails. */
```

Error classes: `PelenError` (+ `ModelNotAllowedError`, `RoutesExhaustedError`; `ErrorCode`), `ChatEngineError` (`ChatEngineErrorCode`), `AiSettingsError` (`AiSettingsErrorCode`), `ChatSessionNotFoundError`, `EvalEngineError` (`EvalErrorCode`), `EvalClientError`, `PelenAssertionError`, `PelenScriptError` (`@pelen/kit/testing`).

## 7. Defaults (`default-required`, `unrendered-tag`)

Use `@default` only on members. Describe function parameter defaults inside the corresponding `@param` description or in prose.

Every optional, non-callable member of an interface or alias named `*Options`, `*Config`, `*Init` or `*Settings` has `@default`. The gate decides by the member type's call signatures, so inline arrow types, method signatures, function-type aliases (`authorize?: EvalAuthorizeFn`) and `typeof fetch` are exempt. The value is a TypeScript expression on the first line of the tag. Prose follows either on the next line(s) or after ` — ` on the same line (`@default undefined — retries are disabled.`); anything else on that line, such as `@default undefined, resolves to …`, renders entirely as code. A computed or absent default is written `@default undefined` followed by prose. `*Props` interfaces are exempt, and so are members typed only `undefined`, `never` or a union of the two (exclusion markers in mutually exclusive option unions).

```ts
// ✅
/** Lock wait in milliseconds. @default 2000 */
/** Storage key. @default "pelen-theme" */
/**
 * File path.
 * @default undefined — resolves to `pelen/cooldowns.json` in the per-user cache directory.
 */
// ❌ default in prose only
/** Lock wait in milliseconds. Default `2000`. */
```

## 8. Examples (`example-required`, `example-fence`, `example-import`, `example-compiles`)

Functions, callable consts, components and non-error classes with a public constructor need at least one `@example` containing a ` ```ts ` or ` ```tsx ` fence. Icons (documented by `createIcon` and the Icon Catalog) and error classes are exempt. Every Doc Example is compiled, never executed, against the published types as its own module. Rules for examples:

- Optional title line, then the fence.
- Self-contained, with public imports only: `@pelen/kit*`, `solid-js*`, `zod`, `@trpc/*`, `node:*`.
- Type-only imports must use `import type` (or an inline `type` modifier): examples compile with `verbatimModuleSyntax` like a strict consumer project, so `import { ChatSessionStore } from …` fails with TS1484.
- Host values use `import type` plus `declare const`: `import type { ChatSessionStore } from "@pelen/kit/chat/server"; declare const store: ChatSessionStore;`.
- Never write `declare global { … }` or `declare module "…" { … }`: all examples share one program, so an augmentation would leak into the others (`example-compiles`).
- Side-effect imports of the package's stylesheets (`import "@pelen/kit/themes/themes.css";`) compile; any other `.css` specifier fails.
- Keys come from `process.env.*`; URLs use `https://example.com`.
- Top-level `await` is allowed. Aim for 25 lines or fewer.
- Components use Solid TSX in a ` ```tsx ` fence (see the component example below).
- Never write `*/`, and no line may start with `@`.
- Any `@word` after whitespace starts a tag, also inside the fence and its `//` comments (`// see @pelen/kit/ui` truncates the example). Only quoted strings such as `"@pelen/kit/ai"` are safe.
- Outside `src/ui` and `src/skills`, never mention `solid-js` or `@kobalte`, because `tests/boundaries.test.ts` scans built server files as text.

```ts
// ✅
/**
 * @example
 * ```ts
 * import { fileCooldownStore, pelen } from "@pelen/kit/ai";
 *
 * const builder = pelen().cooldowns(fileCooldownStore({ lockTimeoutMs: 5_000 }));
 * ```
 */
// ❌ no fence, relative import, inline secret
/**
 * @example
 * import { pelen } from "../src/ai";
 * pelen({ providers: [openai({ apiKey: "sk-live-…" })] });
 */
```

```ts
// ✅ component example
/**
 * @example
 * ```tsx
 * import { SystemMetricCard } from "@pelen/kit/ui";
 * import type { SystemSnapshot } from "@pelen/kit/system";
 *
 * declare const snapshot: SystemSnapshot;
 *
 * function HostPanel() {
 *   return <SystemMetricCard metric="cpu" snapshot={snapshot} />;
 * }
 * ```
 */
```

## 9. Remarks

Use `@remarks` for runtime caveats: server-only or Node APIs, isomorphic guarantees, required Optional Peers, SSE/streaming semantics, quota and Cooldown behavior, and deliberately thrown built-in errors.

## 10. See also

One `@see` per reference: `@see {@link createChatHandler}` or a URL.

## 11. Deprecation and stability (`deprecated-reason`)

`@deprecated` names the replacement with `{@link}` or a code span. `@experimental` marks APIs that may change in a minor release.

```ts
// ✅
/** @deprecated Use {@link createChatEngine} instead. */
// ❌
/** @deprecated */
```

## 12. Members (`member-summary`)

Every member has a summary, with the same terminal punctuation as section 2. Callbacks say when they are called. Discriminant properties of a discriminated union (`type: "delta"`) need no doc. Member docs are also checked for `returns-void` (methods and call signatures returning `void`, `Promise<void>` or `never`), `throws-format` and `example-fence`.

## 13. Links (`unresolved-link`, `link-private`)

`{@link X}`, `{@link X | text}` and `{@link X.member}` must resolve to a public export; URLs are allowed. Links render as `/api/<entry>#<anchor>` in the API Reference.

## 14. Entry Point intro (`entry-summary`)

Every Entry Point that is not an alias starts `src/<entry>/index.ts` with:

```ts
/**
 * Fetch-standard chat server handlers, the Chat Engine and Chat Session Stores.
 *
 * @packageDocumentation
 */
```

## 15. Vocabulary

Use GLOSSARY.md terms with their capitalization (Router, Route, Cooldown, Entry Point, Chat Engine, Eval Engine, …).
