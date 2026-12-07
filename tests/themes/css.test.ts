import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderThemesCss, renderTailwindCss } from "../../src/themes/css.js";
import {
  PALETTES,
  SEMANTIC_TOKENS,
  CHART_TOKENS,
  THEME_IDS,
} from "../../src/themes/palettes.js";

describe("generated theme CSS", () => {
  it("renders theme blocks and dark system preference", () => {
    const css = renderThemesCss();
    expect(css).toContain(':root, [data-theme="light"] {');
    expect(css).toContain('[data-theme="tokyo-night"] {');
    expect(css).toContain('[data-theme="rose-pine"] {');
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{[^}]*--background: #1a1b26;/s);
    expect(css.match(/--chart-7:/g)).toHaveLength(THEME_IDS.length + 1);
    expect(css).toContain("--radius: 0.625rem;");
    expect(css).toContain("color-scheme: dark;");
  });

  it("renders all semantic token values in each theme block", () => {
    const css = renderThemesCss();
    const blocks = [
      ["light", /:root, \[data-theme="light"\] \{([^}]*)\}/s],
      ["tokyo-night", /\[data-theme="tokyo-night"\] \{([^}]*)\}/s],
      ["rose-pine", /\[data-theme="rose-pine"\] \{([^}]*)\}/s],
      ["tokyo-night system dark", /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/s],
    ] as const;
    for (const [id, pattern] of blocks) {
      const body = css.match(pattern)?.[1];
      expect(body, `${id} block`).toBeDefined();
      const paletteId = id === "tokyo-night system dark" ? "tokyo-night" : id;
      for (const token of SEMANTIC_TOKENS) {
        expect(body, `${id} --${token}`).toContain(`--${token}: ${PALETTES[paletteId].colors[token]};`);
      }
      expect(body).toContain(`--chart-7: ${PALETTES[paletteId].charts[7]};`);
    }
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
    expect(THEME_IDS).toHaveLength(8);
  });

  it("matches the checked-in generated CSS", () => {
    expect(readFileSync("dist/themes/themes.css", "utf8")).toBe(renderThemesCss());
    expect(readFileSync("dist/themes/tailwind.css", "utf8")).toBe(renderTailwindCss());
  });
});
