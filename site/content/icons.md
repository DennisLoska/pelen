# Icons

`@pelen/kit/ui` ships 68 original geometric inline SVG icons (`IconMenu`, `IconSparkles`, `IconCpu`, `IconCode`, and more) on a crisp 24×24 grid with zero external icon dependencies.

## Usage

Every icon is exported directly from `@pelen/kit/ui` and accepts `size`, `strokeWidth`, and standard `<svg>` props:

```tsx
import { Button, IconButton, IconCopy, IconSparkles } from "@pelen/kit/ui";

export function Actions() {
  return (
    <div class="flex items-center gap-2">
      <Button>
        <IconSparkles size={16} />
        Generate
      </Button>
      <IconButton label="Copy snippet">
        <IconCopy size={18} />
      </IconButton>
    </div>
  );
}
```

## Catalog metadata

Import `ICON_CATALOG` to build icon pickers, command palettes, or custom galleries:

```ts
import { ICON_CATALOG, type IconCategory, type IconMeta } from "@pelen/kit/ui";

const hardwareIcons = ICON_CATALOG.filter((item) => item.category === "hardware");
```

- Icons always render with `aria-hidden="true"` (decorative); callers must label the surrounding interactive control (for example via `<IconButton label="…">` or visible button text).
- All icons inherit `currentColor` and default to `size={16}` with a `1.75` geometric stroke.
