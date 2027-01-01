import type { Component, JSX } from "solid-js";
import { render } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import * as icons from "../../src/ui/icons.js";
import * as ui from "../../src/ui/index.js";

type TestIconProps = JSX.SvgSVGAttributes<SVGSVGElement> & {
  size?: number;
  class?: string;
  strokeWidth?: number | string;
};

type IconComponent = Component<TestIconProps>;

type IconCategory =
  | "navigation"
  | "chat"
  | "media"
  | "hardware"
  | "actions"
  | "status"
  | "code";

interface IconMetaLike {
  name: string;
  category: IconCategory;
  tags: readonly string[];
  component: IconComponent;
}

const VALID_CATEGORIES: readonly IconCategory[] = [
  "navigation",
  "chat",
  "media",
  "hardware",
  "actions",
  "status",
  "code",
];

const LEGACY_ICON_NAMES = [
  "IconPaperclip",
  "IconMic",
  "IconArrowUp",
  "IconSquare",
  "IconX",
  "IconMenu",
  "IconSun",
  "IconMoon",
  "IconMonitor",
  "IconCheck",
  "IconChevronDown",
  "IconChevronRight",
  "IconCopy",
  "IconRefresh",
  "IconMessage",
  "IconMaximize",
  "IconPlus",
  "IconSearch",
  "IconAlert",
  "IconWrench",
  "IconGrip",
] as const;

const NEW_ICON_NAMES = [
  "IconCpu",
  "IconGpu",
  "IconMemory",
  "IconHardDrive",
  "IconTrash",
  "IconPanelLeftClose",
  "IconPanelLeftOpen",
  "IconAudio",
  "IconVideo",
  "IconImage",
  "IconPlay",
  "IconPause",
  "IconVolume",
  "IconVolumeMute",
  "IconDownload",
  "IconZoomIn",
  "IconZoomOut",
  "IconSparkles",
  "IconCode",
  "IconTerminal",
  "IconShield",
  "IconFilter",
  "IconSliders",
  "IconMoreVertical",
  "IconBrain",
  "IconCoins",
] as const;

const iconExports = icons as unknown as Record<string, unknown>;
const uiExports = ui as unknown as Record<string, unknown>;

const getCatalog = (): readonly IconMetaLike[] | undefined => {
  const value = iconExports.ICON_CATALOG;
  return Array.isArray(value) ? (value as readonly IconMetaLike[]) : undefined;
};

describe("original 70-icon geometric library", () => {
  describe("exports and backwards compatibility", () => {
    it("exports ICON_CATALOG and createIcon from src/ui/icons.js and re-exports them from src/ui/index.js", () => {
      expect(Array.isArray(iconExports.ICON_CATALOG)).toBe(true);
      expect(uiExports.ICON_CATALOG).toBe(iconExports.ICON_CATALOG);
      expect(typeof iconExports.createIcon).toBe("function");
      expect(uiExports.createIcon).toBe(iconExports.createIcon);
    });

    it("preserves all 21 pre-existing Icon* exports on both icons and ui entry points", () => {
      for (const name of LEGACY_ICON_NAMES) {
        expect(typeof iconExports[name], `missing legacy icon ${name} in src/ui/icons.js`).toBe(
          "function",
        );
        expect(uiExports[name], `missing legacy icon ${name} in src/ui/index.js`).toBe(
          iconExports[name],
        );
      }
    });

    it("exports key new icons on both icons and ui entry points", () => {
      for (const name of NEW_ICON_NAMES) {
        expect(typeof iconExports[name], `missing new icon ${name} in src/ui/icons.js`).toBe(
          "function",
        );
        expect(uiExports[name], `missing new icon ${name} in src/ui/index.js`).toBe(
          iconExports[name],
        );
      }
    });
  });

  describe("ICON_CATALOG metadata and uniqueness", () => {
    it("contains exactly 70 unique icons across all 7 categories with valid non-empty tags", () => {
      const catalog = getCatalog();
      expect(catalog).toBeDefined();
      expect(catalog).toHaveLength(70);

      const seenNames = new Set<string>();
      const seenComponents = new Set<IconComponent>();
      const seenCategories = new Set<IconCategory>();

      for (const meta of catalog!) {
        expect(typeof meta.name).toBe("string");
        expect(meta.name.trim().length).toBeGreaterThan(0);
        expect(seenNames.has(meta.name), `duplicate catalog name: ${meta.name}`).toBe(false);
        seenNames.add(meta.name);

        expect(VALID_CATEGORIES).toContain(meta.category);
        seenCategories.add(meta.category);

        expect(Array.isArray(meta.tags)).toBe(true);
        expect(meta.tags.length, `icon ${meta.name} must have >= 1 tag`).toBeGreaterThanOrEqual(1);
        for (const tag of meta.tags) {
          expect(typeof tag).toBe("string");
          expect(tag.trim().length, `empty tag on icon ${meta.name}`).toBeGreaterThan(0);
        }

        expect(typeof meta.component).toBe("function");
        expect(
          seenComponents.has(meta.component),
          `duplicate catalog component for: ${meta.name}`,
        ).toBe(false);
        seenComponents.add(meta.component);
      }

      for (const category of VALID_CATEGORIES) {
        expect(seenCategories.has(category), `category "${category}" has no icons in catalog`).toBe(
          true,
        );
      }
    });

    it("includes every legacy and required new icon in ICON_CATALOG and exports every catalog icon", () => {
      const catalog = getCatalog();
      expect(catalog).toBeDefined();

      const catalogComponents = new Set(catalog!.map((entry) => entry.component));
      const exportedIconComponents = new Set(
        Object.entries(iconExports)
          .filter(([key, value]) => key.startsWith("Icon") && typeof value === "function")
          .map(([, value]) => value),
      );
      const exportedUiComponents = new Set(
        Object.entries(uiExports)
          .filter(([key, value]) => key.startsWith("Icon") && typeof value === "function")
          .map(([, value]) => value),
      );

      for (const name of [...LEGACY_ICON_NAMES, ...NEW_ICON_NAMES]) {
        const comp = iconExports[name] as IconComponent | undefined;
        expect(comp, `missing export ${name}`).toBeTypeOf("function");
        expect(catalogComponents.has(comp!), `${name} missing from ICON_CATALOG`).toBe(true);
      }

      for (const entry of catalog!) {
        expect(
          exportedIconComponents.has(entry.component),
          `catalog icon ${entry.name} is not exported from src/ui/icons.js`,
        ).toBe(true);
        expect(
          exportedUiComponents.has(entry.component),
          `catalog icon ${entry.name} is not re-exported from src/ui/index.js`,
        ).toBe(true);
      }
    });
  });

  describe("SVG contract, prop pass-through, and accessibility", () => {
    it("renders default stroke-width 1.75 and supports size, class, and strokeWidth overrides", () => {
      const SampleIcon = iconExports.IconPaperclip as IconComponent;

      const { container: defaultContainer, unmount: unmountDefault } = render(() => <SampleIcon />);
      const defaultSvg = defaultContainer.querySelector("svg");
      expect(defaultSvg).not.toBeNull();
      expect(defaultSvg).toHaveAttribute("viewBox", "0 0 24 24");
      expect(defaultSvg).toHaveAttribute("width", "16");
      expect(defaultSvg).toHaveAttribute("height", "16");
      expect(defaultSvg).toHaveAttribute("fill", "none");
      expect(defaultSvg).toHaveAttribute("stroke", "currentColor");
      expect(defaultSvg).toHaveAttribute("stroke-width", "1.75");
      expect(defaultSvg).toHaveAttribute("stroke-linecap", "round");
      expect(defaultSvg).toHaveAttribute("stroke-linejoin", "round");
      expect(defaultSvg).toHaveAttribute("aria-hidden", "true");
      expect(defaultSvg).toHaveClass("shrink-0");
      unmountDefault();

      const { container: customContainer, unmount: unmountCustom } = render(() => (
        <SampleIcon
          size={24}
          strokeWidth={2.25}
          class="text-primary custom-icon"
          data-testid="custom-paperclip"
        />
      ));
      const customSvg = customContainer.querySelector("svg");
      expect(customSvg).not.toBeNull();
      expect(customSvg).toHaveAttribute("width", "24");
      expect(customSvg).toHaveAttribute("height", "24");
      expect(customSvg).toHaveAttribute("stroke-width", "2.25");
      expect(customSvg).toHaveAttribute("aria-hidden", "true");
      expect(customSvg).toHaveAttribute("data-testid", "custom-paperclip");
      expect(customSvg).toHaveClass("shrink-0", "text-primary", "custom-icon");
      unmountCustom();
    });

    it("createIcon builds custom geometric icons honoring 1.75 default and strokeWidth override", () => {
      const CustomIcon = icons.createIcon("IconCustomDot", () => (
        <circle cx="12" cy="12" r="6" />
      )) as IconComponent;

      const { container, unmount } = render(() => (
        <CustomIcon size={20} strokeWidth={1.5} class="text-muted-foreground" />
      ));
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
      expect(svg).toHaveAttribute("width", "20");
      expect(svg).toHaveAttribute("height", "20");
      expect(svg).toHaveAttribute("stroke-width", "1.5");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveClass("shrink-0", "text-muted-foreground");
      expect(svg?.querySelector("circle")).not.toBeNull();
      unmount();
    });

    it("renders every icon in ICON_CATALOG with the accessible 24x24 geometric SVG contract", () => {
      const catalog = getCatalog();
      expect(catalog).toBeDefined();
      expect(catalog!.length).toBe(70);

      for (const meta of catalog!) {
        const Icon = meta.component;
        const { container, unmount } = render(() => (
          <Icon size={20} class="icon-probe" data-icon={meta.name} />
        ));
        const svg = container.querySelector("svg");
        expect(svg, `missing <svg> for ${meta.name}`).not.toBeNull();
        expect(svg, `viewBox mismatch for ${meta.name}`).toHaveAttribute("viewBox", "0 0 24 24");
        expect(svg, `width mismatch for ${meta.name}`).toHaveAttribute("width", "20");
        expect(svg, `height mismatch for ${meta.name}`).toHaveAttribute("height", "20");
        expect(svg, `stroke mismatch for ${meta.name}`).toHaveAttribute("stroke", "currentColor");
        expect(svg, `stroke-width mismatch for ${meta.name}`).toHaveAttribute("stroke-width", "1.75");
        expect(svg, `aria-hidden mismatch for ${meta.name}`).toHaveAttribute("aria-hidden", "true");
        expect(svg, `class pass-through mismatch for ${meta.name}`).toHaveClass(
          "shrink-0",
          "icon-probe",
        );
        expect(
          svg!.querySelector("path, circle, rect, line, polyline, polygon, ellipse"),
          `icon ${meta.name} must contain at least one geometric SVG shape`,
        ).not.toBeNull();
        unmount();

        const { container: overrideContainer, unmount: unmountOverride } = render(() => (
          <Icon strokeWidth={2.5} />
        ));
        const overrideSvg = overrideContainer.querySelector("svg");
        expect(overrideSvg, `strokeWidth override failed for ${meta.name}`).toHaveAttribute(
          "stroke-width",
          "2.5",
        );
        unmountOverride();
      }
    });

    it("passes axe accessibility checks when icons decorate labeled controls", async () => {
      const catalog = getCatalog();
      expect(catalog).toBeDefined();

      const sample = catalog!.slice(0, 12);
      const { container } = render(() => (
        <div role="toolbar" aria-label="Icon actions">
          {sample.map((meta) => {
            const Icon = meta.component;
            return (
              <button type="button" aria-label={meta.name}>
                <Icon />
              </button>
            );
          })}
        </div>
      ));

      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
