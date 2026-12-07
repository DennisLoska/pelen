# Glossary

### Router

Selects a provider and model for a generation request according to configured preferences, allowlists, and cooldown eligibility.

_Considered_: Gateway, dispatcher, orchestrator.

### Provider

A named source of access to language models.

_Considered_: Vendor, backend, endpoint.

### Model

A provider-addressable language model identified by its model ID.

_Considered_: Engine, deployment.

### Route

A specific combination of provider and model selected to satisfy a generation request.

_Considered_: Target, candidate.

### Pinned Route

A route explicitly fixed for a request so automatic fallback to other providers on the ladder is suppressed unless opted back in.

_Considered_: Locked target, sticky route, fixed provider.

### Allowlist

A per-provider set of rules restricting which models a router may select or invoke.

_Considered_: Whitelist, model filter, permitted list.

### Ladder

An ordered sequence of provider IDs defining fallback priority when selecting a route.

_Considered_: Chain, priority list, cascade.

### Attempt

One execution of a generation request against a selected route.

_Considered_: Invocation, try.

### Retry

A repeated attempt against the same route after a retry-eligible failure, as distinct from a fallback to a subsequent route on the ladder.

_Considered_: Redrive, replay, re-execution.

### Fallback

Selection of a subsequent route on the ladder after an earlier route is ineligible or an attempt fails with a fallback-eligible error.

_Considered_: Failover, handoff, demotion.

### Deadline

The bounded time budget governing the full lifetime of a generation request or attempt, including streaming through completion.

_Considered_: Timeout window, time limit, TTL.

### Cooldown

A bounded time interval during which a provider or quota scope is temporarily skipped for automatic selection.

_Considered_: Quarantine, circuit breaker, backoff.

### Quota Scope

The key under which cooldown state is grouped and enforced, such as a provider, model, or shared credential.

_Considered_: Rate-limit bucket, cooldown key, quota partition.

### Session

The stable OpenCode Go client identifier. An explicit request Session overrides the Provider's configured Session, which overrides the opaque default shared by Go Providers for the lifetime of a Router. A Session is distinct from a Quota Scope and is not a mechanism for resetting quota.

### CooldownStore

A persistence boundary for reading, recording, and listing active cooldowns across requests or processes.

_Considered_: Cooldown cache, state backend, cooldown repository.

### Transport

The module boundary through which a single-route generation request is executed and normalized results or stream events are returned.

_Considered_: Driver, connector, executor.

### Protocol

The wire communication contract used to express generation requests and responses (`openai-chat` or `anthropic-messages`).

_Considered_: Adapter, dialect.

### Capability

A feature supported by a route, such as native JSON schema enforcement, tool calling, image input, or temperature control.

_Considered_: Feature flag, model trait.

### Catalog

A collection of known models with their provider identity, allowlist eligibility, and optional capabilities.

_Considered_: Registry, inventory.

### Structured Output

A generated value constrained and validated against a caller-defined schema.

_Considered_: Object generation, typed completion.

### Structured Mode

One of the strategies used to elicit schema-conforming structured output from a route, ordered from strictest native enforcement to prompt-guided extraction.

_Considered_: Output strategy, schema mode, capability ladder.

### Entry Point

A public subpath export of the `pelen` package (`pelen`, `pelen/ai`, `pelen/themes`, `pelen/chat`, `pelen/chat/server`, `pelen/ui`, `pelen/skills`).

_Considered_: Module, subpackage.

### Optional Peer

A peer dependency marked optional in `peerDependenciesMeta` so consumers only install it when importing the Entry Points that require it.

_Considered_: Extra, optional dependency.

### Theme

One of Pelen's built-in palettes (`tokyo-night`, `rose-pine`, `catppuccin`, `gruvbox`, `kanagawa`, `everforest`, `nord`, `osaka-jade`, `matte-black`, `ristretto`, `light`, `catppuccin-latte`, or `flexoki-light`): a complete assignment of color and styling values to every Semantic Token and Chart Token.

_Considered_: Skin, palette.

### Theme Preference

A user's persisted theme selection: either a specific Theme or `system`.

_Considered_: Theme mode.

### Resolved Theme

The concrete Theme applied to the document after evaluating `system` against media preferences (`tokyo-night` for dark, `light` for light) or applying the user's explicit Theme selection.

_Considered_: Active theme.

### Semantic Token

A CSS custom property named by UI role (`--background`, `--foreground`, `--card`, `--primary`, `--border`, etc.) rather than by raw color hue.

_Considered_: Design variable, theme variable.

### Chart Token

One of the ordered categorical data-visualization CSS custom properties (`--chart-0` through `--chart-7`).

_Considered_: Series color.

### Pre-paint Script

The synchronous inline `<head>` script that resolves and applies the Resolved Theme before first paint to prevent a flash of unstyled or wrong-themed content.

_Considered_: FOUC script, theme bootstrap.

### Chat Protocol

The versioned SSE framing (`x-pelen-chat: 1`) and typed Chat Event contract shared between `pelen/chat` clients and `pelen/chat/server`.

_Considered_: Wire format, stream schema.

### Chat Event

One typed JSON payload transmitted over a Chat Protocol SSE stream (`session`, `status`, `delta`, `reasoning`, `tool_call`, `tool_result`, `done`, `aborted`, `error`).

_Considered_: Frame, chunk.

### Chat Session

A persisted, principal-scoped sequence of chat messages identified by a unique session ID. Distinct from an OpenCode Go `Session`.

_Considered_: Conversation, thread.

### Chat Session Store

The database-agnostic persistence seam (`ChatSessionStore`) for creating, loading, appending, truncating, and listing Chat Sessions.

_Considered_: Chat repository, history store.

### Router Stream Adapter

The server-side seam (`RouterStreamAdapter`) through which the Tool Loop streams one model turn from a `pelen/ai` Router and receives the assembled text, reasoning, and tool calls.

_Considered_: Model driver, stream bridge.

### Chat Handler

A Fetch-standard `(req: Request) => Promise<Response>` server function that streams Chat Events from a `pelen/ai` Router with a bounded Tool Loop.

_Considered_: Chat endpoint, chat controller.

### Chat Transport

A client-side function `(req, signal) => AsyncIterable<ChatEvent>` supplying Chat Events to `createPelenChat` or `streamChat`.

_Considered_: Stream adapter, chat client.

### Scripted Transport

A deterministic, server-free Chat Transport that replays timed Chat Events for testing and interactive docs previews.

_Considered_: Mock transport, fake stream.

### Tool Loop

The bounded server cycle inside a Chat Handler that streams model output, executes requested tools, appends tool results, and re-invokes the Router until completion or `maxToolSteps`.

_Considered_: Agent loop.

### AI Settings Snapshot

A serializable server-to-client snapshot (`AiSettingsSnapshot`) describing the effective provider/model route, active Model Override, fallback Ladder, provider availability/cooldown states, available model catalog, and Quick Picks. Optional `effectiveStatus` describes the effective route’s own quota scope (or the pinned route when it is unavailable and `effective` is null), rather than the provider’s default model.

_Considered_: AI config payload, router status snapshot.

### Model Override

An explicit provider and model pair (`AiModelOverride`) persisted outside the default Ladder to pin chat routing until cleared back to defaults.

_Considered_: Active model pin, custom model selection.

### Quick Pick

A curated one-click preset (`AiQuickPick`) pairing a human-readable label and optional capability tags with a concrete provider and model pair in AI settings UIs.

_Considered_: Model preset, favorite route.

### Theme Controller

A SolidJS reactive handle (`ThemeController`, created by `createTheme`) exposing Theme Preference and Resolved Theme signals, a setter, and a `dispose` method backed by the `pelen/themes` runtime.

_Considered_: Theme hook, theme store.

### Theme Switcher

A responsive UI component (`<ThemeSwitcher>`) backed by a Theme Controller that lets users inspect and change their Theme Preference across available Themes and `system`.

_Considered_: Theme picker, theme menu, appearance switcher.

### UI Primitive

A low-level, accessible SolidJS building block exported from `pelen/ui` (such as `<Button>`, `<Input>`, `<Card>`, or `<Field>`) styled exclusively with Semantic Tokens.

_Considered_: Base component, atom.

### App Shell

The responsive application layout primitive (`<AppShell>`) providing a sticky desktop sidebar, mobile topbar and drawer, and theme switcher slot.

_Considered_: Page frame, layout shell.

### Shell Link

The router-agnostic link component seam (`ShellLink`, receiving `ShellLinkProps`) that App Shell and `<SidebarNav>` use to render navigation links, defaulting to a native `<a>` element.

_Considered_: Router adapter, link renderer, nav link component.

### Chat Sidebar

A non-modal, horizontally resizable right-hand chat drawer (`<ChatSidebar>`) paired with a floating `<ChatLauncher>` trigger button.

_Considered_: Chat drawer, assistant pane.

### Chat Composer

The single-row message input (`<ChatComposer>`) combining attachment upload, auto-growing text, microphone input and send/stop controls.

_Considered_: Input bar, prompt box.

### Agent Skill

A structured Markdown skill document shipped under `skills/` and exported via `pelen/skills` that teaches AI coding agents how to install and compose `pelen`.

_Considered_: Prompt pack, agent guide.
