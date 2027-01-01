import { describe, expect, it } from "vitest";
import { assetEmbeddingText, assetFilename, sidecarFilename } from "../../src/media/index.js";
import { asset } from "./fixtures.js";

const collected = {
  type: "collected",
  source: "example-museum",
  sourceId: "77",
  pageUrl: "https://example.com/77",
  fileUrl: "https://example.com/77.jpg",
  author: "A. Painter",
  date: "1642",
  period: "Baroque",
  medium: "oil on canvas",
  collection: "Example Museum",
};

describe("assetEmbeddingText", () => {
  it("puts what is shown and who made it in a fixed order", () => {
    const content = {
      composition: "low horizon",
      tags: ["sea", "storm"],
      standsFor: ["danger", "courage"],
      mood: ["tense"],
      setting: "open sea at night",
      subjects: ["ship", "waves"],
      description: "A ship leans in high waves.",
      summary: "A ship in a storm",
      title: "The Storm",
      style: "chiaroscuro",
      genre: "painting",
    };
    expect(assetEmbeddingText(asset("image", { content, provenance: collected }))).toBe(
      [
        "The Storm",
        "By: A. Painter",
        "Date: 1642",
        "A ship in a storm",
        "A ship leans in high waves.",
        "Subjects: ship, waves",
        "Setting: open sea at night",
        "Mood: tense",
        "Stands for: danger, courage",
        "Tags: sea, storm",
        "Style: chiaroscuro",
        "Genre: painting",
        "Period: Baroque",
        "Medium: oil on canvas",
        "Collection: Example Museum",
        "Composition: low horizon",
      ].join("\n"),
    );
  });

  it("uses the prompt only when nobody described the asset", () => {
    expect(assetEmbeddingText(asset())).not.toContain("hook");
    expect(assetEmbeddingText(asset("image", { content: { title: "Lantern" } }))).toBe(
      "Lantern\na brass lantern on a hook",
    );
    const content = { recreationPrompt: "a ship, oil painting" };
    expect(assetEmbeddingText(asset("image", { content, provenance: { type: "unknown" } }))).toBe(
      "a ship, oil painting",
    );
  });

  it("is empty when there is nothing to embed", () => {
    expect(assetEmbeddingText(asset("text", { content: {}, provenance: { type: "unknown" } }))).toBe("");
  });

  it("depends on nothing but the description", () => {
    const changed = asset("image", {
      id: "other",
      createdAt: null,
      file: { name: "b.png", mediaType: null, bytes: null, sha256: null },
      quality: { verdict: "rejected", notes: "blurred" },
      extensions: { app: { shelf: 1 } },
      writers: [],
    });
    expect(assetEmbeddingText(changed)).toBe(assetEmbeddingText(asset()));
  });

  it("names a finer genre instead of the broad one and leaves out other", () => {
    const text = (content: object) => assetEmbeddingText(asset("image", { content: { summary: "x", ...content } }));
    expect(text({ genre: "other", genreSuggestion: "woodcut" })).toBe("x\nGenre: woodcut");
    expect(text({ genre: "other" })).toBe("x");
  });

  it("cleans control characters, lone surrogates and width variants, and cuts by code point", () => {
    const content = { title: "Ｆｏｘ\u0000\n  den \ud800!", description: "🦊".repeat(7000) };
    const text = assetEmbeddingText(asset("image", { content }));
    expect(text.startsWith("Fox den !\n🦊")).toBe(true);
    expect(Array.from(text)).toHaveLength(6000);
    expect(text).not.toMatch(/\p{Cs}/u);
  });
});

describe("sidecar names", () => {
  it("keep the extension, so that two files of one stem never share a sidecar", () => {
    expect(sidecarFilename("fox.png")).toBe("fox.png.meta.json");
    expect(sidecarFilename("fox.jpg")).not.toBe(sidecarFilename("fox.png"));
    expect(assetFilename(sidecarFilename("fox.tar.gz"))).toBe("fox.tar.gz");
  });

  it("recognize only sidecars", () => {
    for (const name of ["fox.png", ".meta.json", "fox.metadata.json"]) expect(assetFilename(name)).toBeUndefined();
  });
});
