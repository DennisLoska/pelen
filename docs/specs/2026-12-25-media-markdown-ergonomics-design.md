# Media and Markdown Ergonomics Design

- **Status:** auto-approved
- **Auto-approved:** auto-approve: true ("auto-approve: true, skip all approval gates; user explicitly authorized full autonomy with no pauses")
- **Risk Tier:** T3 (escalated from T2 at intake: URL sanitization trust boundary for `blob:` in `VideoPlayer` and HTML-like tag stripping before Markdown parsing in the v0.4.0 release)
- **Branch:** `feat/media-markdown-ergonomics`

## 1. Goals and Non-Goals

**Goals:** Close the remaining consumer ergonomics gaps in `@pelen/kit/ui` across `VideoPlayer`, `MediaCard`, `AssetGrid`, and `Markdown` so consumers (such as Telos) can drop their custom wrapper components without losing behavior or accessibility. All API changes are additive and backward-compatible. The only intended visual changes at default props are:
- Distinct heading size scaling across `#`..`######` in `Markdown` (`###` stays `text-sm font-semibold` as before).
- 44px minimum touch targets on `VideoPlayer` control buttons below `md`.

**Non-Goals:**
- Changes to `safeArtifactUrl` (keeps strict eval artifact semantics), `safeMediaUrl`, `ImageViewer`, or any Wave 1/Wave 3 primitive (`select.tsx`, `checkbox.tsx`, `switch.tsx`, `tabs.tsx`, `dialog.tsx`, `sheet.tsx`, `input.tsx`, `button.tsx`, `icon-button.tsx`, `src/testing/*`).
- New runtime or peer dependencies, or new package Entry Points.
- Auto-muting videos when `autoplay` is enabled.
- Exporting `stripThinking` or `createKeyedRows`/`createLiveItem` from public barrels.

## 2. Architecture Decisions

| Topic | Decision |
| --- | --- |
| `AssetGrid` keying and slot stability | `<For>` over unique string keys (`item.id` with duplicate disambiguation) + value-gated read-only `Proxy` (`createLiveItem`) passed to tracked slot renderers (`renderActions`, `renderBody`, `renderFooter`, `renderSections`) |
| `VideoPlayer` `blob:` URLs | Branch on leading `blob:` and validate via `safeMediaUrl` for both `src` and `poster`; keep existing `safeArtifactUrl` path for all other URLs |
| `VideoPlayer` `autoplay` | Programmatic `play()` in the same `safeSrc` effect, deferred one microtask, guarded by a monotonic request token |
| `VideoPlayer` attributes | `role="group"`, `aria-label`, and `tabIndex` on the root container; `data-testid` on `<video>` (and on the `role="status"` fallback when `src` is invalid) |
| `VideoPlayer` `maxHeight` | Inline `style={{ "max-height": fullscreen() ? undefined : props.maxHeight }}` on the video stage |
| `VideoPlayer` mobile touch targets | Shared class constant `min-h-11 min-w-11 md:min-h-0 md:min-w-0 md:size-8` on player control buttons, plus responsive settings menu rows and `min-w-0 truncate` time readout |
| `MediaCard` image errors & section state | `onImageError?: (item: MediaCardItem, event: Event) => void` wired to `<img>` `onError`; key collapsible sections by `section.title` via `createKeyedRows` |
| `Markdown` heading hierarchy | Map visual heading styles to authored `#` level (`block.level`, 1..6) so `headingOffset` remains purely semantic while all six levels stay visually distinct |
| `Markdown` `size` | Optional `size?: "sm" | "base"` (default `"sm"`), scaling root text, spacing, table text, and heading scale |
| `Markdown` `stripThinking` | Linear pre-pass scanner (`src/ui/chat/strip-thinking.ts`) before `parseBlocks` that preserves fenced code blocks (reusing `FENCE_RE` and `isClosingFence` from `markdown-blocks.ts`) and inline code spans |

## 3. Approaches Considered

### 3.1 AssetGrid Keying and Slot Stability

Two coupled issues cause remounts when `props.items` is rebuilt with cloned objects sharing the same `id`s:
1. `<For each={props.items}>` keys by object reference, unmounting and remounting every `MediaCard`.
2. Even with string keys, `MediaCard` wraps `props.actions`, `props.children`, and `props.footer` in `children()` memos. Calling `props.renderActions?.(item())` inside JSX makes that memo track `item()`, re-running the renderer and recreating its DOM on every poll.

- **Option A (String keys + `renderActions(item())`):** Preserves `<MediaCard>` shell, but slots still remount on every rebuild. Rejected.
- **Option B (String keys + `untrack(() => renderActions(view))`):** Stops slot remounts, but breaks reactive renderers that read outer signals in their body (e.g. `flagged().has(item.id)`). Rejected (regression).
- **Option C (Recommended: String keys + tracked renderer call + value-gated live item proxy):** Each card is keyed by string key; `createLiveItem(current)` returns one stable read-only `Proxy` whose tracked property reads subscribe to lazily created per-field memos owned by the row's reactive root. Compiled JSX reads (`{item.title}`, `<Button disabled={item.subtitle === "Busy"} />`) subscribe inside fine-grained JSX effects and update in place without re-running the slot renderer. Reads in the renderer body only re-run when that specific field's value actually changes (with one-level shallow equality for plain objects and arrays like `meta` and `peaks`). Outer signals read in the renderer body keep working reactively. Callbacks (`onItemOpen`, `onImageError`) receive the raw current `MediaCardItem`.

### 3.2 VideoPlayer URL Sanitization, Autoplay, and Attribute Placement

- **URL sanitization:** Swapping wholly to `safeMediaUrl` would drop `data:video/*`; widening `safeArtifactUrl` would weaken eval artifacts. Branching on `isBlob(url)` to validate via `safeMediaUrl` while keeping the existing `safeArtifactUrl` path for everything else preserves all guarantees cleanly.
- **Autoplay:** Native `autoplay` attribute gets canceled by the `safeSrc` reset effect calling `pause()`; a second effect on `safeSrc` relies on undefined effect ordering. Coordinating autoplay inside the same `safeSrc` effect via `queueMicrotask` guarded by a monotonic `playRequest` token lets batched `{ src, muted }` updates settle before `el.play()` runs, prevents stale `AbortError` rejections from flipping `playing` on a newer source, and avoids flashing "Pause" when autoplay is blocked.
- **Attribute placement:** Putting `tabIndex` and `aria-label` on the root container (with `role="group"`) keeps a single keyboard tab stop where `onKeyDown` lives, while placing `data-testid` on `<video>` (and the `role="status"` fallback when invalid) lets tests dispatch non-bubbling media events (`loadedmetadata`, `error`) directly via `getByTestId`.

### 3.3 Markdown Heading Scale and `stripThinking`

- **Heading scale:** Mapping styles to rendered tag (`h1`..`h6`) causes `####`, `#####`, and `######` to collapse into identical `h6` styling at default `headingOffset={2}` and couples visual hierarchy to semantic offset. Mapping styles to authored `block.level` (1..6) keeps all six levels distinct and decouples visual hierarchy from `headingOffset`.
- **Think stripping:** Regex passes strip tags inside code examples and can go quadratic on repeated unclosed `<think>` openers; handling tags inside `parseBlocks` tangles block boundaries. A linear pre-pass scanner (`src/ui/chat/strip-thinking.ts`) reusing `FENCE_RE` and `isClosingFence` from `markdown-blocks.ts` runs in O(n) time, preserves code blocks and inline code spans, hides leading unclosed `<think>` blocks during streaming, and runs before `parseBlocks` so split payloads like `java<think></think>script:` reassemble before `safeHref` rejects them.

## 4. Detailed Specification (auto-approved)

### 4.1 `VideoPlayer` (`src/ui/media/video-player.tsx`)

New and updated props on `VideoPlayerProps` (all with complete TSDoc):
- `src: string`: `http(s):`, root-relative, `data:video/*`, or a `blob:` URL validated with `safeMediaUrl`. Caller owns and revokes `blob:` URLs.
- `poster?: string`: `http(s):`, root-relative, `data:image/*` accepted by `safeArtifactUrl`, or a `blob:` URL validated with `safeMediaUrl`.
- `maxHeight?: string`: CSS `max-height` applied to the video stage container via inline object style (`style={{ "max-height": fullscreen() ? undefined : props.maxHeight }}`). Omitted by default so existing layout is unchanged; ignored while fullscreen.
- `autoplay?: boolean`: `@default false`. Starts playback whenever a valid source loads into the player. Coordinated after the `safeSrc` reset in the same effect via `queueMicrotask`, applying `syncVideoProps(el)` before `el.play()` and catching/ignoring policy rejections. Does not set optimistic `playing(true)` (waits for native `play` event). Every pause/reset/cleanup increments `playRequest` so late rejections from a previous source cannot clear `playing` on a newer source.
- `ref?: (el: HTMLVideoElement) => void`: Invoked with the underlying `<video>` element whenever it mounts/binds (after `videoEl` assignment and `syncVideoProps(el)`). Not called on unmount.
- `onLoadedMetadata?: (el: HTMLVideoElement) => void`: Invoked once per source load when metadata is available, either immediately in the `safeSrc` effect if `el.readyState >= 1` or on the native `loadedmetadata` event (after `syncDuration` and `syncVideoProps`). Reset on source change and on native `emptied` event so `el.load()` reports again.
- `"data-testid"?: string`: Applied to the `<video>` element, or to the `role="status"` fallback `<div>` when `safeSrc()` is `null`.
- `"aria-label"?: string`: Overrides the default accessible name (`props.title ? \`Video player: ${props.title}\` : "Video player"`) on the root `role="group"` container.
- `tabIndex?: number`: `@default 0`. Applied to the root `role="group"` container.

URL validation:
- `sanitizeVideoSrc(url)`: if `/^\s*blob:/i.test(url)`, return `safeMediaUrl(url)`; otherwise keep the existing `safeArtifactUrl(url, { allowDataUri: true })` check plus `data:video/` restriction.
- `sanitizePosterUrl(url)`: if `!url` return `undefined`; if `/^\s*blob:/i.test(url)`, return `safeMediaUrl(url) ?? undefined`; otherwise keep the existing `safeArtifactUrl(url, { allowDataUri: true })` check plus `data:image/` restriction.

Mobile touch targets:
- All four control bar buttons (play/pause, mute/unmute, settings trigger, fullscreen) use `shrink-0 min-h-11 min-w-11 md:min-h-0 md:min-w-0 md:size-8`.
- Settings popover width uses `w-72 md:w-60` and interactive rows/buttons inside the popover use `min-h-11 md:min-h-0 md:h-7` so 5 speed buttons and action rows meet 44px touch targets on narrow viewports without overflowing.
- Left control cluster adds `min-w-0` and time readout adds `min-w-0 truncate` so the control bar fits cleanly at 320px/390px viewports.

### 4.2 `MediaCard` (`src/ui/media/media-card.tsx`)

- Add `onImageError?: (item: MediaCardItem, event: Event) => void` to `MediaCardProps` with TSDoc noting it fires when the preview `<img>` of an `image` item fails to load (and not when a URL is rejected by `safeMediaUrl`).
- Wire `onError={(event) => props.onImageError?.(props.item, event)}` directly on the rendered `<img>`.
- Key `sections()` in `<MediaCard>` using `createKeyedRows(sections, (section) => section.title)` so collapsible `CardSectionBlock` open/closed state survives parent `items` rebuilds.

### 4.3 `AssetGrid` (`src/ui/media/asset-grid.tsx`) & Internal Helper (`src/ui/media/keyed-rows.ts`)

- Create internal module `src/ui/media/keyed-rows.ts` (not exported from `src/ui/index.ts`):
  - `createKeyedRows<T extends object>(list: Accessor<readonly T[]>, keyOf: (value: T) => string)`:
    - Computes unique keys (`${nth}:${id}` so duplicate IDs still render without collision) in a `byKey` memo.
    - Exposes `keys` memo with array-equality (`sameArray`) so identical key order never retriggers `<For>`.
    - Exposes `row(key)` returning a `createMemo` holding the latest `T` for that key (retaining previous value during disposal so unmounting effects never see `undefined`).
  - `createLiveItem<T extends object>(current: Accessor<T>): T`:
    - Captures the row's Solid owner (`getOwner()`).
    - Returns a read-only `Proxy`:
      - Tracked `get` (`getListener() !== null`): reads a lazily created per-property `createMemo` registered via `runWithOwner(owner, ...)` using `shallowFieldEquals` (`Object.is`, or one-level shallow equality for arrays and plain objects).
      - Untracked `get` (`getListener() === null`): reads `current()[key]` directly without creating a memo.
      - `has`, `ownKeys`, `getOwnPropertyDescriptor`: delegate to a memoized key list of `current()` with enumerable configurable getters so `{ ...item }` and `in` work cleanly.
      - `set`, `defineProperty`, `deleteProperty`: return `false`.
- Refactor `AssetGrid`:
  - Replace `<For each={props.items}>` with `<For each={rows.keys()}>`, binding `current = rows.row(key)` and `item = createLiveItem(current)`.
  - Pass `item` to `<MediaCard>` and to `renderActions`, `renderSections`, `renderBody`, `renderFooter`.
  - Forward `onImageError?: (item: MediaCardItem, event: Event) => void` to each `<MediaCard>`, invoking `props.onImageError?.(current(), event)` with the raw current `MediaCardItem` (same for `onItemOpen`, which receives `current()` and `index()`).
  - Update TSDoc on `renderActions`, `renderSections`, `renderBody`, `renderFooter`, and `onImageError` to document the live read-only item contract.

### 4.4 `Markdown` (`src/ui/chat/markdown.tsx`) & Internal Scanner (`src/ui/chat/strip-thinking.ts`)

- Export `FENCE_RE` and `isClosingFence` from `src/ui/chat/markdown-blocks.ts` (internal module, not re-exported publicly).
- Create internal module `src/ui/chat/strip-thinking.ts` (not exported publicly):
  - `stripThinking(input: string): string` scans line-by-line / index-by-index in O(n) time:
    - Fast path: if input does not contain `<` or does not match `/<\/?think(?:ing)?\b/i` and does not end with a trailing partial opener (`<t`, `<th`, etc. when nothing visible precedes it), return `input` unchanged.
    - Tracks fenced code blocks (`FENCE_RE` / `isClosingFence`) tested at the start of each output line so fences immediately following `</think>` are recognized, preserving all content inside fences verbatim.
    - Tracks same-line backtick inline code spans (matching exact backtick run length) so `<think>` inside `` `<think>` `` is preserved verbatim.
    - Strips closed `<think>...</think>` and `<thinking>...</thinking>` (case-insensitive, optional whitespace before `>`, multiline, non-greedy to first matching close tag).
    - Strips stray closing tags (`</think>`, `</thinking>`).
    - For an unclosed opening tag (`<think>`, `<thinking>`): if only whitespace has been emitted so far (streaming reasoning prefix), hides everything from the opener to end-of-string; if visible text already preceded it, strips only the stray opening tag.
    - If the entire input (after leading whitespace) is a 2+ character prefix of `<think>` or `<thinking>` (e.g. `<th`, `<thinkin`), hides it while streaming.
    - Leaves non-matching tags like `<thinker>` or tags with attributes (`<think id="1">`) untouched.
    - Memoizes failed closing-tag searches per tag name so repeated unclosed openers stay strictly O(n).
- Update `MarkdownProps` in `src/ui/chat/markdown.tsx`:
  - Add `size?: "sm" | "base"` (`@default "sm"`).
  - Add `stripThinking?: boolean` (`@default false`).
- Heading class scale mapped by authored `block.level` (1..6) and `size`:
  - `sm`:
    - 1: `text-lg font-semibold tracking-tight leading-tight`
    - 2: `text-base font-semibold tracking-tight leading-tight`
    - 3: `text-sm font-semibold leading-tight`
    - 4: `text-sm font-medium leading-tight`
    - 5: `text-xs font-semibold leading-tight`
    - 6: `text-xs font-medium leading-tight`
  - `base`:
    - 1: `text-2xl font-semibold tracking-tight leading-tight`
    - 2: `text-xl font-semibold tracking-tight leading-tight`
    - 3: `text-lg font-semibold leading-tight`
    - 4: `text-base font-semibold leading-tight`
    - 5: `text-sm font-semibold leading-tight`
    - 6: `text-xs font-semibold leading-tight`
- Root container classes: `size === "base" ? "space-y-3 break-words text-base" : "space-y-2 break-words text-sm"`.
- Table text class: `size === "base" ? "text-sm" : "text-xs"`.
- Apply `parseBlocks(props.stripThinking ? stripThinking(props.text) : props.text)` before parsing so split malicious URLs like `java<think></think>script:` reassemble before `safeHref` rejects them.

## 5. Testing & Verification Strategy

- **Unit & regression tests (`tests/ui/`):**
  - `VideoPlayer`: `blob:https://...` and `blob:null/...` accepted for `src` and `poster`; `blob:javascript:...`, `javascript:`, `data:text/html`, and `data:image/png` as `src` rejected; `safeArtifactUrl` still rejects `blob:`; `maxHeight` applied on stage and cleared in fullscreen; `autoplay` fires once on mount and per src change after reset, sees `muted=true` on batched update, swallows rejections without flashing Pause, cancels on unmount, ignores stale rejection after src switch; `ref` forwards `<video>` across valid -> invalid -> valid transitions; `onLoadedMetadata` fires once per load (both immediate `readyState >= 1` and event), and again on src change or `emptied`; `data-testid` lands on `<video>` or fallback; `aria-label` and `tabIndex` land on `role="group"` root; mobile touch target classes present on control buttons; axe-core a11y passes on custom label and fallback; existing tests in `tests/ui/eval-primitives.test.tsx` pass unmodified.
  - `MediaCard`: `onImageError` fires with `(item, event)` on `<img>` error and does not fire on rejected URLs; collapsible `CardSectionBlock` preserves collapsed state when `sections` objects are recreated with the same titles.
  - `AssetGrid`: dedicated regression test proving stateful children inside `renderActions`, `renderBody`, `renderFooter`, and `renderSections` plus open dropdowns keep their exact DOM nodes and local state (mount counter stays 1) when `items` is replaced with cloned objects sharing the same `id`s; field changes update in place; body reads only re-run when their specific field changes; outer signals in renderers stay reactive; reorder/filter/insert/remove and duplicate IDs behave safely; `onItemOpen` and `onImageError` receive raw current `MediaCardItem`; axe-core passes.
  - `Markdown`: six distinct heading class strings per `size` (`sm` and `base`); authored `#` level controls visual class regardless of `headingOffset` while tag obeys `headingOffset`; `size="base"` applies `text-base`/`space-y-3`/table `text-sm`; `stripThinking` covers all scanner cases (closed pairs, case-insensitivity, whitespace, multiline, fenced/inline code preservation, leading unclosed streaming opener, mid-text stray opener/closer, partial opener, `<thinker>`, CRLF, `java<think></think>script:` security rejoining, and 20,000-repetition linear-time performance bound < 500ms).
- **Demo & E2E (`demo/src/views/InsightsView.tsx`, `tests/e2e/insights.e2e.ts`):**
  - Derive `galleryItems` in `InsightsView.tsx` so toggling a review flag rebuilds cloned `MediaCardItem` objects (keeping default unflagged visual output identical), and extend `tests/e2e/insights.e2e.ts` to assert dropdown flag toggle preserves card mount/focus without remounting.
- **Verification Matrix:** Run `npm run guard`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run docs:coverage`, `npm run docs:check`, `npm run verify:plan`, `npm run verify:demo` (V2 + V3 `--shots --before` on `chat` and `insights`, inspect every image), `npx vitest run tests/site tests/skills && npm run site:build && npm run guard:bundle -- --bundle site/dist` (V6), `npm run verify:publish-media`, and `npm run verify:check`.

## 6. Documentation & Skills Impact

- Update `skills/pelen-ui/SKILL.md` bullets for `VideoPlayer`, `MediaCard`, `AssetGrid` (including the live read-only item contract), and `Markdown` (`size`, `stripThinking`, heading scale), then run `npm run skills:write` to sync `src/skills/data.ts`.
- Keep all TSDoc complete and valid for `npm run docs:coverage` and `npm run docs:check`.
- No new Glossary term is introduced; `GLOSSARY.md` needs no edits unless `docs:check` flags an existing entry.

## 7. Assumptions

1. Preserving visual compatibility for `Markdown` default `size="sm"` means preserving body text size (`text-sm`) and `###` sizing while adding clear visual hierarchy across `#`..`######`.
2. `VideoPlayer` `autoplay` triggers on mount and source changes (not on later `autoplay` prop toggles) and never forces `muted`.
3. `MediaCardItem.id` is unique in normal usage; duplicate IDs are disambiguated by occurrence order so `<For>` never drops items.
4. `VideoPlayer` settings popover buttons and rows are player controls and receive responsive 44px touch targets on narrow viewports.
5. Adding `role="group"` to the `VideoPlayer` root container satisfies ARIA rules for `aria-label` on a focusable container without breaking existing tests.
6. Small updates to `demo/src/views/InsightsView.tsx` and `tests/e2e/insights.e2e.ts` are in scope to verify `AssetGrid` object-rebuild stability end-to-end.
