import { createContext, useContext, type JSX } from "solid-js";
import { chatEndpoints, type ChatEndpoints } from "../../chat/index.js";
import { evalEndpoints } from "../../eval/index.js";
import { systemEndpoints, type SystemEndpoints } from "../../system/index.js";

/** Value of the Pelen API Context supplied by {@link PelenApiProvider}. */
export interface PelenApiContextValue {
  /** API Base of the Pelen Server, e.g. `"/api"`. */
  apiBase: string;
}

const PelenApiContext = createContext<PelenApiContextValue>();

/** Props for {@link PelenApiProvider}. */
export interface PelenApiProviderProps {
  /**
   * API Base (client-side mount point of the Pelen Server) for every pelen UI
   * controller below the provider. Path or absolute URL; must not contain `?` or `#`.
   * @default "/api"
   */
  apiBase?: string;
  /** Subtree that reads the Pelen API Context. */
  children: JSX.Element;
}

/**
 * Supplies the API Base (the Pelen API Context) to `createPelenChat`,
 * `createAiSettings`, `AiSettingsPanel` and `createSystemTelemetry` below it.
 * Controllers read the context once at creation; the value is not reactive.
 * Explicit controller options (`transport`, `client`, `endpoint`, `apiBase`, ...)
 * always win over the provider.
 *
 * @param props - {@link PelenApiProviderProps}.
 * @returns The children wrapped in the Pelen API Context.
 * @throws {TypeError} During render, when `apiBase` contains `?` or `#`.
 * @example
 * ```tsx
 * import { AiSettingsPanel, PelenApiProvider } from "@pelen/kit/ui";
 *
 * const App = () => (
 *   <PelenApiProvider apiBase="/api">
 *     <AiSettingsPanel />
 *   </PelenApiProvider>
 * );
 * ```
 */
export function PelenApiProvider(props: PelenApiProviderProps): JSX.Element {
  const value: PelenApiContextValue = { apiBase: props.apiBase ?? "/api" };
  // Validate eagerly so a malformed API Base fails at render, not on first request.
  chatEndpoints(value.apiBase);
  return <PelenApiContext.Provider value={value}>{props.children}</PelenApiContext.Provider>;
}

/**
 * Reads the nearest Pelen API Context.
 *
 * @returns The context value, or `undefined` outside a {@link PelenApiProvider}.
 * @example
 * ```tsx
 * import { pelenEndpoints, usePelenApi } from "@pelen/kit/ui";
 *
 * const EvalLink = () => {
 *   const api = usePelenApi();
 *   return <a href={pelenEndpoints(api?.apiBase).eval}>Evals</a>;
 * };
 * ```
 */
export function usePelenApi(): PelenApiContextValue | undefined {
  return useContext(PelenApiContext);
}

/** Every Endpoint Helper (chat, system and eval) for one API Base. */
export interface PelenEndpoints extends ChatEndpoints, SystemEndpoints {
  /** Eval root that every eval route hangs off, e.g. `"/api/eval"`. */
  eval: string;
}

/**
 * Composes the chat, system and eval Endpoint Helpers for one API Base.
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored
 *   and `""`/`"/"` mean the origin root.
 * @default "/api"
 * @returns The chat, sessions, AI Settings, system snapshot/stream and eval URLs.
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { pelenEndpoints } from "@pelen/kit/ui";
 *
 * const { chat, stream, eval: evalRoot } = pelenEndpoints("/api");
 * // "/api/chat", "/api/system/stream", "/api/eval"
 * ```
 */
export function pelenEndpoints(apiBase?: string): PelenEndpoints {
  return {
    ...chatEndpoints(apiBase),
    ...systemEndpoints(apiBase),
    eval: evalEndpoints(apiBase).base,
  };
}
