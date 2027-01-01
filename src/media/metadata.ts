import { AssetMetadataError, type AssetMetadataIssue } from "./errors.js";
import {
  ASSET_METADATA_SCHEMA_ID,
  ASSET_METADATA_VERSION,
  AssetMetadataSchema,
  unknownFieldsSchema,
} from "./schema.js";
import type {
  AssetAttribution,
  AssetContent,
  AssetField,
  AssetMetadata,
  AssetQuality,
  AssetWriter,
} from "./types.js";

type Json = Record<string, unknown>;

/** Turns the metadata of one version into that of the next. */
export type UpgradeStep = (metadata: Json) => Json;

/**
 * Entry `n` upgrades version `n` to `n + 1`. A step keeps every key it does not know, and moves a value that has no
 * place any more into `extensions["pelen.v<n>"]`.
 */
const UPGRADES: Readonly<Record<number, UpgradeStep>> = {};

const isObject = (value: unknown): value is Json =>
  Object.prototype.toString.call(value) === "[object Object]";

const fail = (code: AssetMetadataError["code"], message: string, path = ""): never => {
  throw new AssetMetadataError(code, [{ path, message }]);
};

/**
 * Refuses values that JSON cannot hold and the key `__proto__`, because copying either would lose data silently.
 * It uses no recursion, so deep nesting cannot overflow the stack.
 */
function assertJson(root: unknown): void {
  const seen = new Set<unknown>();
  const open: { value: unknown; path: string }[] = [{ value: root, path: "" }];
  for (let next = open.pop(); next; next = open.pop()) {
    const { value, path } = next;
    if (value === null || typeof value === "string" || typeof value === "boolean") continue;
    if (typeof value === "number" && Number.isFinite(value)) continue;
    if (!Array.isArray(value) && !isObject(value)) fail("invalid", "is no JSON value", path);
    if (seen.has(value)) continue;
    seen.add(value);
    for (const [key, child] of Object.entries(value as object)) {
      const at = path ? `${path}.${key}` : key;
      if (key === "__proto__") fail("invalid", "is a reserved key", at);
      // JSON leaves an undefined property out, which is what it means here. In a list it would turn into null.
      if (child !== undefined || Array.isArray(value)) open.push({ value: child, path: at });
    }
  }
}

/** Runs the steps from the version of `metadata` up to `target`. */
export function runUpgrades(
  metadata: Json,
  steps: Readonly<Record<number, UpgradeStep>>,
  target: number,
): Json {
  let current = metadata;
  for (let version = Number(metadata.version); version < target; version++) {
    const step = steps[version];
    if (!step) return fail("invalid", `no upgrade from version ${version}`, "version");
    current = { ...step(structuredClone(current)), version: version + 1 };
  }
  return current;
}

function validate(metadata: unknown): AssetMetadata {
  const result = AssetMetadataSchema.safeParse(metadata);
  if (result.success) return result.data;
  const issues = result.error.issues.map(
    ({ path, message }): AssetMetadataIssue => ({ path: path.map(String).join("."), message }),
  );
  throw new AssetMetadataError("invalid", issues);
}

/**
 * Reads asset metadata from parsed JSON and upgrades an older version in memory.
 *
 * Keys that the schema does not know stay at their place, see {@link unknownAssetFields}.
 *
 * @param input - Value that `JSON.parse` returned.
 * @returns The metadata in the current version.
 * @throws {@link AssetMetadataError} with `code` `"unrecognized"` when the value is no asset metadata, `"newer_version"`
 * when a later version wrote it, and `"invalid"` when it breaks the schema. Never overwrite a file of a newer version.
 * @remarks Requires the Optional Peer `zod`.
 * @example
 * ```ts
 * import { parseAssetMetadata } from "@pelen/kit/media";
 *
 * declare const sidecar: string;
 *
 * const metadata = parseAssetMetadata(JSON.parse(sidecar));
 * if (metadata.kind === "video") console.log(metadata.media.durationS);
 * ```
 */
export function parseAssetMetadata(input: unknown): AssetMetadata {
  if (!isObject(input) || input.schema !== ASSET_METADATA_SCHEMA_ID) {
    return fail("unrecognized", `no object with "schema": "${ASSET_METADATA_SCHEMA_ID}"`);
  }
  const { version } = input;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return fail("invalid", "must be a positive integer", "version");
  }
  if (version > ASSET_METADATA_VERSION) {
    return fail("newer_version", `${version} is newer than ${ASSET_METADATA_VERSION}`, "version");
  }
  assertJson(input);
  return validate(runUpgrades(input, UPGRADES, ASSET_METADATA_VERSION));
}

/**
 * Writes asset metadata as the text of a sidecar, with the fields in the order of the schema.
 *
 * @param metadata - Metadata to write.
 * @returns Indented JSON that ends with a line break.
 * @throws {@link AssetMetadataError} when the metadata breaks the schema, so that no broken sidecar is written.
 * @example
 * ```ts
 * import { writeFile } from "node:fs/promises";
 * import { serializeAssetMetadata, sidecarFilename } from "@pelen/kit/media";
 * import type { AssetMetadata } from "@pelen/kit/media";
 *
 * declare const metadata: AssetMetadata;
 *
 * await writeFile(`library/${sidecarFilename(metadata.file.name)}`, serializeAssetMetadata(metadata));
 * ```
 */
export function serializeAssetMetadata(metadata: AssetMetadata): string {
  return `${JSON.stringify(parseAssetMetadata(metadata), null, 2)}\n`;
}

/**
 * Lists the keys of asset metadata that the schema does not know, outside of `extensions`.
 *
 * Reading keeps such keys. A writer checks this list to find a misspelt field, or data that belongs in `extensions`.
 *
 * @param metadata - Metadata that {@link parseAssetMetadata} returned.
 * @returns Dotted paths, empty when every key is known.
 * @example
 * ```ts
 * import { parseAssetMetadata, unknownAssetFields } from "@pelen/kit/media";
 *
 * declare const sidecar: string;
 *
 * const unknown = unknownAssetFields(parseAssetMetadata(JSON.parse(sidecar)));
 * if (unknown.length > 0) console.warn(`Unknown fields: ${unknown.join(", ")}`);
 * ```
 */
export function unknownAssetFields(metadata: AssetMetadata): string[] {
  const issues = unknownFieldsSchema().safeParse(metadata).error?.issues ?? [];

  return issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => [...issue.path, key].map(String).join("."))
      : [],
  );
}

/** New field values for {@link writeAssetFields}. `undefined` removes a field. */
export interface AssetFieldValues {
  /** Values for `content`. */
  content?: Partial<AssetContent>;
  /** Values for `quality`. */
  quality?: Partial<AssetQuality>;
}

/** Everything that an entry says about its writer, keys the schema does not know included. */
const writerIdentity = (writer: AssetWriter): string =>
  JSON.stringify(
    Object.entries(writer)
      .filter(([key, value]) => key !== "fields" && value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * Sets field values together with who wrote them, which replaces the earlier writer of those fields.
 *
 * @param metadata - Metadata to start from. It is not changed.
 * @param writer - Author of all the values.
 * @param values - New values.
 * @returns New metadata.
 * @throws {@link AssetMetadataError} when a value breaks the schema, or when JSON cannot hold it.
 * @example
 * ```ts
 * import { writeAssetFields } from "@pelen/kit/media";
 * import type { AssetMetadata } from "@pelen/kit/media";
 *
 * declare const metadata: AssetMetadata;
 *
 * const described = writeAssetFields(
 *   metadata,
 *   { kind: "model", name: "example-vision-model", at: new Date().toISOString() },
 *   { content: { summary: "A red fox in the snow", subjects: ["fox", "snow"] } },
 * );
 * ```
 */
export function writeAssetFields(
  metadata: AssetMetadata,
  writer: AssetWriter,
  values: AssetFieldValues,
): AssetMetadata {
  // Before writers are compared: as JSON text, a value that JSON cannot hold may equal one that it can.
  assertJson({ writer });
  assertJson(metadata);

  const changed = (["content", "quality"] as const).flatMap((part) =>
    Object.entries(values[part] ?? {}).map(([name, value]) => ({
      field: `${part}.${name}` as AssetField,
      removed: value === undefined,
    })),
  );
  const replaced = new Set(changed.map(({ field }) => field));
  const written = changed.filter(({ removed }) => !removed).map(({ field }) => field);

  const writers = metadata.writers
    .map((entry): AssetAttribution => ({
      ...entry,
      fields: entry.fields.filter((field) => !replaced.has(field)),
    }))
    .filter(({ fields }) => fields.length > 0);
  const identity = writerIdentity(writer);
  const same = writers.find((entry) => writerIdentity(entry) === identity);
  if (same) same.fields.push(...written);
  else if (written.length > 0) writers.push({ ...writer, fields: written });

  return parseAssetMetadata({
    ...metadata,
    content: { ...metadata.content, ...values.content },
    quality: { ...metadata.quality, ...values.quality },
    writers,
  });
}

/**
 * Reads one value of a legacy sidecar by its path and marks it as carried over. It returns `undefined` when there is no
 * such value.
 */
export type TakeLegacyValue = (...path: [string, ...string[]]) => unknown;

/** Options for {@link importLegacyMetadata}. */
export interface ImportLegacyMetadataOptions {
  /** Parsed JSON of the legacy sidecar. */
  source: unknown;
  /** Namespace in `extensions` that receives everything `convert` does not take. */
  namespace: string;
  /** Called once to build the metadata. Take a value only when the result holds it. */
  convert: (take: TakeLegacyValue) => AssetMetadata;
}

/**
 * Converts a sidecar of another format without losing data: what `convert` does not take lands in `extensions`.
 *
 * @param options - Legacy sidecar, namespace and conversion.
 * @returns The metadata.
 * @throws {@link AssetMetadataError} when the source is no JSON object, when the result breaks the schema, or when
 * `convert` fills the namespace itself.
 * @example
 * ```ts
 * import { importLegacyMetadata } from "@pelen/kit/media";
 *
 * const metadata = importLegacyMetadata({
 *   source: { file: "fox.png", caption: "A red fox", shelf: 7 },
 *   namespace: "example-app",
 *   convert: (take) => ({
 *     schema: "pelen/media",
 *     version: 1,
 *     kind: "image",
 *     file: { name: String(take("file")), mediaType: "image/png", bytes: null, sha256: null },
 *     createdAt: null,
 *     content: { summary: String(take("caption")) },
 *     provenance: { type: "unknown" },
 *     rights: { license: null, statement: null },
 *     quality: { verdict: "unreviewed" },
 *     media: { width: null, height: null, transparent: null, animated: null },
 *     writers: [{ kind: "unknown", name: null, fields: ["content.summary"] }],
 *   }),
 * });
 * console.log(metadata.extensions); // { "example-app": { shelf: 7 } }
 * ```
 */
export function importLegacyMetadata(options: ImportLegacyMetadataOptions): AssetMetadata {
  const { source, namespace, convert } = options;
  if (!isObject(source)) return fail("unrecognized", "the legacy sidecar is no JSON object");
  assertJson(source);
  const rest = structuredClone(source);

  const take: TakeLegacyValue = (...path) => {
    const parents: Json[] = [rest];
    for (const key of path.slice(0, -1)) {
      const parent = parents.at(-1)!;
      const child = Object.hasOwn(parent, key) ? parent[key] : undefined;
      if (!isObject(child)) return undefined;
      parents.push(child);
    }
    const last = path.at(-1)!;
    const owner = parents.at(-1)!;
    if (!Object.hasOwn(owner, last)) return undefined;
    const value = owner[last];
    delete owner[last];
    // An object whose last value was taken has nothing left to keep.
    for (let depth = parents.length - 1; depth > 0; depth--) {
      if (Object.keys(parents[depth]!).length > 0) break;
      delete parents[depth - 1]![path[depth - 1]!];
    }
    return value;
  };

  const metadata = convert(take);
  if (metadata.extensions && Object.hasOwn(metadata.extensions, namespace)) {
    return fail("invalid", "is reserved for what convert does not take", `extensions.${namespace}`);
  }
  if (Object.keys(rest).length === 0) return parseAssetMetadata(metadata);

  return parseAssetMetadata({
    ...metadata,
    extensions: { ...metadata.extensions, [namespace]: rest },
  });
}
