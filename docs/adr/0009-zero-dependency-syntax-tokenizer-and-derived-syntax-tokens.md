# ADR-0009: Zero-Dependency Deterministic Syntax Tokenizer and Derived Syntax Tokens

## Status

Accepted

## Context

Both `pelen/ui` (`<Markdown>`, `<CodeBlock>`) and the `site/` documentation pages (`DocProse`) require theme-aware syntax highlighting across all 18 themes, including token-by-token streaming updates during live chat turns. Bundling WASM-based highlighters (such as Shiki/Oniguruma) adds >600 KB of runtime assets, introduces asynchronous boot flashes during streaming, and violates `pelen`'s zero-hard-dependency posture outside `openai`.

## Decision

Ship a pure, linear-time, zero-dependency tokenizer `tokenizeCode(code, lang)` in isomorphic `pelen/chat` (supporting TS/JS/JSX/TSX, JSON, Bash/Shell, CSS, HTML/XML, Python, SQL, YAML, Markdown, Diff, Go, and Rust with a 128 KB safety cap), and automatically derive 14 `--syn-*` CSS custom properties for every Theme in `src/themes/css.ts` (with optional per-palette overrides). Expose an optional `highlight` prop seam on `<CodeBlock>` and `<Markdown>` so consumers needing specialized TextMate grammars can plug in Shiki without forcing it on all users.

## Considered Options

- **Shiki (TextMate + WASM) as default:** rejected due to bundle weight, async initialization flicker during SSE streaming, and 18-theme maintenance overhead.
- **PrismJS / Highlight.js optional peer:** rejected due to global mutable grammar registries, inconsistent token classes across languages, and harder ReDoS bounds.

## Consequences

- Fenced code blocks in chat and documentation highlight synchronously with zero layout shift and switch cleanly across all 18 themes via CSS variables.
- Consumers with specialized language needs can override tokenization at the `highlight` prop seam.
