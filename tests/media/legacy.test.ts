import { describe, expect, it } from "vitest";
import {
  importLegacyMetadata,
  type AssetMetadata,
  type TakeLegacyValue,
} from "../../src/media/index.js";
import { RENDER_EVIDENCE, asset } from "./fixtures.js";

const base = (overrides: object = {}): AssetMetadata =>
  asset("video", { content: {}, writers: [], ...overrides });
const convertWith = (source: unknown, convert: (take: TakeLegacyValue) => AssetMetadata) =>
  importLegacyMetadata({ source, namespace: "old-app", convert });

describe("importLegacyMetadata", () => {
  it("moves everything that was not taken into the namespace, unchanged", () => {
    const source = { name: "clip.mp4", job: "j1", evidence: RENDER_EVIDENCE, gone: null, list: [] };
    const copy = structuredClone(source);
    const metadata = convertWith(source, (take) =>
      base({ file: { ...asset().file, name: take("name") } }),
    );

    expect(metadata.file.name).toBe("clip.mp4");
    expect(metadata.extensions).toEqual({
      "old-app": { job: "j1", evidence: RENDER_EVIDENCE, gone: null, list: [] },
    });
    expect(source).toEqual(copy);
  });

  it("takes single values out of nested objects and drops only the emptied parents", () => {
    const source = { run: { seed: 5, size: { w: 1, h: 2 }, blank: {} }, only: { deep: { x: 1 } } };
    const taken: unknown[] = [];
    const metadata = convertWith(source, (take) => {
      taken.push(take("run", "seed"), take("run", "size", "w"), take("only", "deep", "x"));
      return base();
    });

    expect(taken).toEqual([5, 1, 1]);
    expect(metadata.extensions).toEqual({ "old-app": { run: { size: { h: 2 }, blank: {} } } });
  });

  it("returns undefined for what is not there, without reading prototypes or lists", () => {
    const taken: unknown[] = [];
    convertWith({ list: [1], text: "x" }, (take) => {
      taken.push(take("nope"), take("toString"), take("list", "0"), take("text", "length"), take("a", "b"));
      return base();
    });
    expect(taken).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("adds no namespace when everything was taken, and keeps other namespaces", () => {
    const all = convertWith({ a: 1 }, (take) => (take("a"), base()));
    expect(all.extensions).toBeUndefined();
    const other = convertWith({ a: 1 }, () => base({ extensions: { other: { b: 2 } } }));
    expect(other.extensions).toEqual({ other: { b: 2 }, "old-app": { a: 1 } });
  });

  it("refuses a source that is no object and a converter that fills the namespace", () => {
    expect(() => convertWith([1], () => base())).toThrow(/legacy sidecar/);
    expect(() => convertWith({ a: 1 }, () => base({ extensions: { "old-app": {} } }))).toThrow(
      /extensions\.old-app/,
    );
  });
});
