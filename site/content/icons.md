# Icons

`pelen/ui` ships 68 original geometric inline SVG icons (`IconMenu`, `IconSparkles`, `IconCpu`, `IconCode`, and more) on a crisp 24×24 grid with zero external icon dependencies.

## Usage

Every icon is exported directly from `pelen/ui` and accepts `size`, `strokeWidth`, `label`, and standard `<svg>` props:

```tsx
import { Button, IconCopy, IconSparkles } from "pelen/ui";

export function Actions() {
  return (
    <div class="flex items-center gap-2">
      <Button>
        <IconSparkles size={16} />
        Generate
      </Button>
      <IconCopy size={18} label="Copy snippet" />
    </div>
  );
}
```

## Catalog metadata

Import `ICON_CATALOG` to build icon pickers, command palettes, or custom galleries:

```ts
import { ICON_CATALOG, type IconCategory, type IconMeta } from "pelen/ui";

const hardwareIcons = ICON_CATALOG.filter((item) => item.category === "hardware");
```

- When `label` is omitted, icons render with `aria-hidden="true"` (decorative).
- When `label` is provided, icons render with `role="img"` and `aria-label={label}`.
- All icons inherit `currentColor` and default to `size={16}` with a `1.75` geometric stroke.
