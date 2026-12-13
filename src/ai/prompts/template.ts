import { parsePromptTemplateAst, type TemplateNode } from "./template-parser.js";

/** Options for {@link renderPromptTemplate}. */
export interface RenderPromptTemplateOptions {
  /**
   * Named partial templates referenced via `{{> name}}`.
   * @default undefined — no partials; references render empty, or throw in strict mode.
   */
  partials?: Readonly<Record<string, string>>;
  /**
   * When `true`, missing variables or partials throw an Error instead of rendering empty.
   * @default false
   */
  strict?: boolean;
  /**
   * Maximum partial nesting depth.
   * @default 8
   */
  maxPartialDepth?: number;
}

interface EvalScope {
  readonly vars: Record<string, unknown>;
  readonly thisValue?: unknown;
  readonly hasThis?: boolean;
  readonly index?: number;
}

const DEFAULT_MAX_PARTIAL_DEPTH = 8;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function lookupSegments(root: unknown, segments: readonly string[]): { found: boolean; value: unknown } {
  let current: unknown = root;
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      return { found: false, value: undefined };
    }
    if (!isObjectRecord(current) || !Object.hasOwn(current, segment)) {
      return { found: false, value: undefined };
    }
    current = current[segment];
  }
  return { found: true, value: current };
}

function resolvePath(path: string, scopes: readonly EvalScope[]): { found: boolean; value: unknown } {
  if (path === "@index") {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const scope = scopes[i]!;
      if (scope.index !== undefined) {
        return { found: true, value: scope.index };
      }
    }
    return { found: false, value: undefined };
  }

  if (path === "this") {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const scope = scopes[i]!;
      if (scope.hasThis) {
        return { found: true, value: scope.thisValue };
      }
    }
    return { found: false, value: undefined };
  }

  const segments = path.split(".");
  for (const segment of segments) {
    if (segment.length === 0 || FORBIDDEN_SEGMENTS.has(segment)) {
      return { found: false, value: undefined };
    }
  }

  if (segments[0] === "this") {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const scope = scopes[i]!;
      if (scope.hasThis) {
        return lookupSegments(scope.thisValue, segments.slice(1));
      }
    }
    return { found: false, value: undefined };
  }

  const head = segments[0]!;
  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    const scope = scopes[i]!;
    if (Object.hasOwn(scope.vars, head)) {
      return lookupSegments(scope.vars[head], segments.slice(1));
    }
  }

  return { found: false, value: undefined };
}

function isTruthy(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return Boolean(value);
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value) ?? "";
}

function evaluateNodes(
  nodes: readonly TemplateNode[],
  scopes: EvalScope[],
  opts: {
    partials: Readonly<Record<string, string>>;
    strict: boolean;
    maxPartialDepth: number;
    activePartials: Set<string>;
    depth: number;
  },
): string {
  let out = "";

  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out += node.value;
        break;
      case "var": {
        const resolved = resolvePath(node.path, scopes);
        if (!resolved.found || resolved.value === undefined) {
          if (opts.strict) {
            throw new Error(`Missing template variable: "${node.path}"`);
          }
          break;
        }
        out += stringifyValue(resolved.value);
        break;
      }
      case "if": {
        const resolved = resolvePath(node.path, scopes);
        const branch = resolved.found && isTruthy(resolved.value) ? node.consequent : node.alternate;
        out += evaluateNodes(branch, scopes, opts);
        break;
      }
      case "each": {
        const resolved = resolvePath(node.path, scopes);
        if (!resolved.found || !Array.isArray(resolved.value)) {
          break;
        }
        const items = resolved.value;
        for (let idx = 0; idx < items.length; idx += 1) {
          const item: unknown = items[idx];
          const itemVars = isObjectRecord(item) && !Array.isArray(item) ? item : {};
          scopes.push({ vars: itemVars, thisValue: item, hasThis: true, index: idx });
          try {
            out += evaluateNodes(node.body, scopes, opts);
          } finally {
            scopes.pop();
          }
        }
        break;
      }
      case "partial": {
        if (opts.activePartials.has(node.name)) {
          throw new Error(`Partial cycle detected: "${node.name}"`);
        }
        if (opts.depth >= opts.maxPartialDepth) {
          throw new Error(
            `Maximum partial depth (${opts.maxPartialDepth}) exceeded at "${node.name}"`,
          );
        }
        if (FORBIDDEN_SEGMENTS.has(node.name) || !Object.hasOwn(opts.partials, node.name)) {
          if (opts.strict) {
            throw new Error(`Missing template partial: "${node.name}"`);
          }
          break;
        }
        const partialAst = parsePromptTemplateAst(opts.partials[node.name]!);
        opts.activePartials.add(node.name);
        try {
          out += evaluateNodes(partialAst, scopes, {
            ...opts,
            depth: opts.depth + 1,
          });
        } finally {
          opts.activePartials.delete(node.name);
        }
        break;
      }
    }
  }

  return out;
}

/**
 * Safely renders a prompt template via a recursive-descent AST evaluator with zero `eval` /
 * `new Function`, strict `Object.hasOwn` lookups rejecting prototype segments, and bounded partial
 * recursion with cycle detection.
 *
 * Supports `{{path.to.value}}`, `{{#if path}}…{{else}}…{{/if}}`, `{{#each list}}…{{/each}}` (with
 * `{{this}}` and the zero-based `@index` variable) and `{{> partial}}`. Objects render as JSON;
 * `null` and `undefined` render empty.
 *
 * @param template - Template source, usually a {@link PromptTemplate.body}.
 * @param vars - Variables available to the template.
 * @param opts - Partials, strict mode and partial depth.
 * @returns The rendered text.
 * @remarks The code is environment-neutral, but it ships only in the server-only `@pelen/kit/ai`
 * Entry Point. Throws a `SyntaxError` for malformed tags or unclosed blocks, and a plain
 * `Error` for partial cycles, exceeding `maxPartialDepth`, or missing variables and partials in
 * strict mode.
 * @example
 * ```ts
 * import { renderPromptTemplate } from "@pelen/kit/ai";
 *
 * const text = renderPromptTemplate(
 *   "{{> header}}\n{{#each tasks}}- {{title}}\n{{/each}}",
 *   { user: "Ada", tasks: [{ title: "Ship docs" }, { title: "Cut release" }] },
 *   { partials: { header: "Tasks for {{user}}:" }, strict: true },
 * );
 * ```
 */
export function renderPromptTemplate(
  template: string,
  vars: Record<string, unknown> = {},
  opts?: RenderPromptTemplateOptions,
): string {
  const ast = parsePromptTemplateAst(template);
  const maxPartialDepth = opts?.maxPartialDepth ?? DEFAULT_MAX_PARTIAL_DEPTH;
  return evaluateNodes(ast, [{ vars }], {
    partials: opts?.partials ?? {},
    strict: opts?.strict ?? false,
    maxPartialDepth,
    activePartials: new Set<string>(),
    depth: 0,
  });
}
