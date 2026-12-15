import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderThemeBlock, renderThemesCss, renderTailwindCss } from "../../src/themes/css.js";
import {
  PALETTES,
  SEMANTIC_TOKENS,
  CHART_TOKENS,
  THEME_IDS,
  type ThemeId,
} from "../../src/themes/palettes.js";

describe("generated theme CSS", () => {
  it("renders theme blocks and dark system preference", () => {
    const css = renderThemesCss();
    expect(css).toContain(':root, [data-theme="light"] {');
    for (const id of THEME_IDS.filter((id) => id !== "light")) {
      expect(css).toContain(`[data-theme="${id}"] {`);
    }
    const fallback = css.match(
      /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/s,
    )?.[1];
    expect(fallback).toBeDefined();
    expect(fallback).toContain("--background: #121212;");
    expect(fallback).toContain("--primary: #e68e0d;");
    expect(fallback).toContain("--ring: #e68e0d;");
    expect(css.match(/--chart-7:/g)).toHaveLength(THEME_IDS.length + 1);
    expect(css).toContain("--radius: 0.625rem;");
    expect(css).toContain("color-scheme: dark;");
  });

  it("renders all semantic token values in each theme block", () => {
    const css = renderThemesCss();
    const blocks: Array<[string, RegExp, ThemeId]> = [
      ["light", /:root, \[data-theme="light"\] \{([^}]*)\}/s, "light"],
      ...THEME_IDS.filter((id) => id !== "light").map(
        (id): [string, RegExp, ThemeId] => [
          id,
          new RegExp(`\\[data-theme="${id}"\\] \\{([^}]*)\\}`, "s"),
          id,
        ],
      ),
      [
        "matte-black system dark",
        /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/s,
        "matte-black",
      ],
    ];
    expect(SEMANTIC_TOKENS).toHaveLength(26);
    for (const [label, pattern, paletteId] of blocks) {
      const body = css.match(pattern)?.[1];
      expect(body, `${label} block`).toBeDefined();
      for (const token of SEMANTIC_TOKENS) {
        expect(body, `${label} --${token}`).toContain(`--${token}: ${PALETTES[paletteId].colors[token]};`);
      }
      expect(body, `${label} --chart-7`).toContain(`--chart-7: ${PALETTES[paletteId].charts[7]};`);
    }
  });

  it("emits per-theme radius overrides via renderThemeBlock", () => {
    const block = renderThemeBlock('[data-theme="editorial-test"]', {
      ...PALETTES.light,
      id: "editorial-test",
      radius: "0px",
    });
    expect(block).toContain("--radius: 0px;");
  });

  it("renders Tailwind theme mappings", () => {
    const css = renderTailwindCss();
    expect(css.indexOf('@import "./themes.css" layer(base);')).toBeGreaterThanOrEqual(0);
    expect(css.indexOf('@import "./themes.css" layer(base);')).toBeLessThan(css.indexOf("@theme inline {"));
    expect(css).toContain("@custom-variant dark (&:where(.dark, .dark *));");
    expect(css).toContain("@theme inline {");
    for (const token of [...SEMANTIC_TOKENS, ...CHART_TOKENS]) {
      expect(css).toContain(`--color-${token}: var(--${token});`);
    }
    expect(css).toContain("--radius-lg: var(--radius);");
    expect(css).toContain("--shadow-sm: var(--elevation-sm);");
    expect(css).toContain("--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);");
    expect(css).toContain('--font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;');
    expect(THEME_IDS).toHaveLength(20);
  });

  it("matches the checked-in generated CSS", () => {
    expect(readFileSync("dist/themes/themes.css", "utf8")).toBe(renderThemesCss());
    expect(readFileSync("dist/themes/tailwind.css", "utf8")).toBe(renderTailwindCss());
  });
});
