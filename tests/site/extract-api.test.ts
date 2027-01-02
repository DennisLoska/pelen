import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractApi } from "../../scripts/lib/site-docs.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const api = extractApi(resolve(repoRoot, "src/ui/index.ts"));

describe("extractApi", () => {
  it("documents public UI props and their meaningful defaults", () => {
    const buttonLoading = api.ButtonProps!.props.find((prop) => prop.name === "loading");
    expect(buttonLoading).toMatchObject({
      name: "loading",
      required: false,
      type: "boolean | undefined",
    });
    expect(buttonLoading?.description.trim()).not.toBe("");

    const sidebarProps = api.ChatSidebarProps!.props;
    for (const [name, value] of [
      ["minWidth", "340"],
      ["maxWidth", "760"],
      ["defaultWidth", "420"],
      ["storageKey", '"pelen-chat-width"'],
    ]) {
      expect(sidebarProps.find((prop) => prop.name === name), name).toMatchObject({ default: value });
    }

    const composerProps = api.ChatComposerProps!.props.map((prop) => prop.name);
    expect(composerProps).toEqual(expect.arrayContaining(["voice", "onAttach", "allowAttachments"]));
    expect(api.ButtonProps!.props.map((prop) => prop.name)).not.toContain("onClick");
  });

  it("renders inline link tags as plain text", () => {
    const docs = Object.values(api).flatMap((entry) => entry.props.flatMap((p) => [p.description, p.default ?? ""]));
    expect(docs.filter((text) => text.includes("{@link"))).toEqual([]);
    const snapshot = api.SystemStatusStripProps!.props.find((p) => p.name === "snapshot");
    expect(snapshot?.description).toContain("`SystemSnapshot`");
  });

  it("extracts every component props interface listed by the docs", () => {
    const components = JSON.parse(
      readFileSync(resolve(repoRoot, "site/content/components.json"), "utf8"),
    ) as Array<{ propsInterface: string }>;

    for (const component of components) {
      expect(api, `${component.propsInterface} should be extracted`).toHaveProperty(component.propsInterface);
    }
  });
});
