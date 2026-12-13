/**
 * Packages a Runtime consumer installs besides the tarball (`openai` plus the optional RPC peers); import-graph
 * walks stop at them. The single definition, copied into every consumer and re-exported by
 * `scripts/lib/runtime-consumers.mjs`.
 *
 * @example
 * ```ts
 * walkImportGraph({ entries, readText, resolveBare, builtins: builtinModules, stopPackages: CONSUMER_STOP_PACKAGES });
 * ```
 */
export declare const CONSUMER_STOP_PACKAGES: readonly string[];

/**
 * Assistant text the canned OpenAI endpoint streams back.
 *
 * @example
 * ```ts
 * SMOKE_TEXT; // => "smoke-ok"
 * ```
 */
export declare const SMOKE_TEXT: string;

/**
 * `RequestInit` for a minimal chat POST.
 *
 * @returns A fresh JSON `POST` init with one user message.
 * @example
 * ```ts
 * await fetch(`http://127.0.0.1:${port}/api/chat`, chatRequestInit());
 * ```
 */
export declare function chatRequestInit(): RequestInit;

/**
 * Asserts a chat SSE response carries the smoke text and never the canary key.
 *
 * @param response - The chat handler's response.
 * @param label - Prefix for failure messages, e.g. `deno explicit-env`.
 * @returns Resolves when the response is valid.
 * @throws {Error} `${label}: chat SSE round-trip failed …` or `${label}: canary key leaked …`.
 * @example
 * ```ts
 * await assertChatResponse(await handler(new Request(url, chatRequestInit())), "bun");
 * ```
 */
export declare function assertChatResponse(response: Response, label: string): Promise<void>;
