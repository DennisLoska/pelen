export interface EntryDescriptor {
  /** `package.json#exports` key, e.g. `"./chat/server"`. */
  key: string;
  /** Public specifier, e.g. `"@pelen/kit/chat/server"`. */
  specifier: string;
  /** `"chat-server"`; the `.` entry is `"kit"`. */
  slug: string;
  /** Absolute path of the `types` file. */
  typesFile: string;
}
export type ApiKind =
  | "function" | "component" | "icon" | "class" | "interface" | "type" | "const" | "enum" | "namespace";
export interface ApiLocation { dts: string; line: number; src?: string; srcLine?: number }
export interface ApiLink {
  /** Raw target as written, e.g. `"WidgetOptions.name"`. */
  raw: string;
  text: string;
  /** Resolved symbol id (`"core#WidgetOptions"`) or URL; absent when unresolved. */
  target?: string;
  /** Target exists in scope but is not a public export. */
  private?: boolean;
  external: boolean;
}
export interface ApiExampleBlock { lang: string; code: string; line: number }
export interface ApiExample { title?: string; blocks: ApiExampleBlock[]; line: number; problems: string[] }
export interface ApiDoc {
  summary: string;
  body?: string;
  remarks?: string;
  default?: string;
  deprecated?: string;
  /** Resolved deprecations from additional declarations, checked separately from the displayed one. */
  extraDeprecations?: string[];
  experimental: boolean;
  internal: boolean;
  examples: ApiExample[];
  throws: { target?: string; text: string }[];
  see: string[];
  /** Insertion order = `@param` tag order (used for binding-pattern matching). */
  paramDocs: Record<string, string>;
  /** Resolved tags including names that cannot be attached to a rendered type parameter. */
  typeParamDocs?: Record<string, string>;
  links: ApiLink[];
  /** Every block tag name and non-`link` inline tag name found, e.g. `["param", "since", "linkcode"]`. */
  tags: string[];
  returnsDoc?: string;
}
export interface ApiParam { name: string; type: string; optional: boolean; binding: boolean; doc?: string }
export interface ApiMember {
  path: string;
  kind: "property" | "method" | "constructor" | "call" | "index" | "enumMember";
  type: string;
  /** Distinct overloads in declaration order, including the first signature in `type`. */
  signatures?: string[];
  optional: boolean;
  readonly: boolean;
  discriminant: boolean;
  /** Method, call/construct signature or constructor, or a property whose non-nullable type has call signatures. */
  callable: boolean;
  doc: ApiDoc;
  params?: ApiParam[];
  /** Methods and call signatures: `"void"` only when every overload returns `void`, `never` or `Promise<void>`. */
  returnKind?: "void" | "value";
  location: ApiLocation;
}
export interface ApiSymbol {
  /** `${homeSlug}#${name}`, or `external:<package>#<name>`. */
  id: string;
  name: string;
  home: string;
  anchor: string;
  kind: ApiKind;
  isError: boolean;
  /** Class with a public construct signature, including an implicit or inherited constructor. */
  constructible?: boolean;
  callable: boolean;
  external?: string;
  returnKind: "value" | "void" | "element" | "none";
  signatures: string[];
  typeParams: { name: string; doc?: string }[];
  params: ApiParam[];
  returns?: { type: string; doc?: string };
  members: ApiMember[];
  doc: ApiDoc;
  location: ApiLocation;
}
export interface ApiEntry {
  key: string;
  specifier: string;
  slug: string;
  /** Path relative to the package root, e.g. `"dist/chat/index.d.ts"`. */
  typesFile: string;
  summary?: string;
  summaryLocation: ApiLocation;
  /** `{@link}`s found in `summary`. */
  links: ApiLink[];
  aliasOf?: string;
  exports: { name: string; symbolId: string; canonical: boolean }[];
}
export interface ApiModel {
  /** Absolute package root the model was loaded from. */
  packageRoot: string;
  packageName: string;
  version: string;
  entries: ApiEntry[];
  symbols: Record<string, ApiSymbol>;
}
export interface ApiGroup { title: string; symbols: ApiSymbol[] }
export declare const GROUP_TITLES: readonly string[];
export function typesEntries(pkgJson: { name: string; exports?: Record<string, unknown> }, packageRoot: string): EntryDescriptor[];
export function loadApiModel(options: { packageRoot: string; entries?: EntryDescriptor[] }): ApiModel;
export function headingSlug(text: string): string;
export function exportAnchor(name: string): string;
export function decodeVlq(segment: string): number[];
export function groupOf(symbol: ApiSymbol): string;
export function groupedHomeSymbols(model: ApiModel, slug: string): ApiGroup[];
