# Icons

`@pelen/kit/ui` includes 68 geometric icons on a 24x24 SVG grid with zero external icon dependencies. Every icon is tree-shakeable and inherits `currentColor`.

## Usage

Import icons by name from `@pelen/kit/ui`; bundlers tree-shake unused icons automatically. Color any icon with text utilities such as `class="text-primary"`:

```tsx
import { Button, IconButton, IconCopy, IconSparkles } from "@pelen/kit/ui";

export function Actions() {
  return (
    <div class="flex items-center gap-2">
      <Button variant="outline">
        <IconSparkles size={16} class="text-primary" />
        Generate
      </Button>
      <IconButton label="Copy snippet">
        <IconCopy size={18} />
      </IconButton>
    </div>
  );
}
```

## Props

Every icon renders an inline `<svg>` and accepts the same lightweight props:

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `size` | `number \| string` | `16` | Sets both `width` and `height`. |
| `strokeWidth` | `number \| string` | `1.75` | SVG stroke width in user units. |
| `...svgProps` | `JSX.SvgSVGAttributes<SVGSVGElement>` | none | Forwarded to `<svg>` (use `class="text-primary"` to color). |

## Accessibility

- Icons always render with `aria-hidden="true"` as decorative graphics.
- Label icon-only actions on the surrounding control via `<IconButton label="...">` or visible button text.

## Catalog metadata

Import `ICON_CATALOG` to build icon pickers, command palettes, or searchable galleries:

```ts
import { ICON_CATALOG, type IconCategory, type IconMeta } from "@pelen/kit/ui";

const hardwareIcons = ICON_CATALOG.filter((item) => item.category === "hardware");
```
