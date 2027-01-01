const SUFFIX = ".meta.json";

/**
 * Names the sidecar of an asset: the whole filename plus `.meta.json`, in the same folder.
 *
 * The extension stays in the name, so `fox.png` and `fox.jpg` never share a sidecar.
 *
 * @param filename - Bare filename of the asset.
 * @returns The bare filename of the sidecar.
 * @example
 * ```ts
 * import { sidecarFilename } from "@pelen/kit/media";
 *
 * console.log(sidecarFilename("fox.png")); // "fox.png.meta.json"
 * ```
 */
export function sidecarFilename(filename: string): string {
  return `${filename}${SUFFIX}`;
}

/**
 * Names the asset that a sidecar belongs to.
 *
 * @param sidecar - Bare filename that may be a sidecar.
 * @returns The bare filename of the asset, or `undefined` when the name is not that of a sidecar.
 * @example
 * ```ts
 * import { assetFilename } from "@pelen/kit/media";
 *
 * console.log(assetFilename("fox.png.meta.json")); // "fox.png"
 * console.log(assetFilename("fox.png")); // undefined
 * ```
 */
export function assetFilename(sidecar: string): string | undefined {
  return sidecar.endsWith(SUFFIX) && sidecar.length > SUFFIX.length
    ? sidecar.slice(0, -SUFFIX.length)
    : undefined;
}
