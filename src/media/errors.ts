/**
 * Reason of an {@link AssetMetadataError}: `unrecognized` for JSON that is no asset metadata,
 * `newer_version` for a file of a later schema version, `invalid` for broken metadata.
 */
export type AssetMetadataErrorCode = "unrecognized" | "newer_version" | "invalid";

/** Problem at one place of the metadata. */
export interface AssetMetadataIssue {
  /** Place as a dotted path, empty for the whole document. */
  path: string;
  /** Problem in words. */
  message: string;
}

/** Error raised when asset metadata cannot be read or must not be written. */
export class AssetMetadataError extends Error {
  /** Machine-readable reason. */
  readonly code: AssetMetadataErrorCode;
  /** Every problem that was found. */
  readonly issues: readonly AssetMetadataIssue[];

  /**
   * Creates the error from its reason and problems.
   * @param code - Machine-readable reason.
   * @param issues - Problems that were found.
   */
  constructor(code: AssetMetadataErrorCode, issues: readonly AssetMetadataIssue[]) {
    super(
      `Asset metadata is ${code.replace("_", " ")}: ${issues
        .map(({ path, message }) => (path ? `${path}: ${message}` : message))
        .join("; ")}`,
    );
    this.name = "AssetMetadataError";
    this.code = code;
    this.issues = issues;
  }
}
