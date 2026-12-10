# ADR-0013: `pelen/eval` Entry-Point Split and Three-Seam Application Bridge

`pelen` exposes evaluation through two dedicated subpath Entry Points (`pelen/eval` and `pelen/eval/server`) and decouples host applications behind three narrow seams (`EvalTarget`, `EvalIngestionAdapter`, and `EvalStore`), while wiring its AI Curation Copilot through `pelen/ai` (`defineTool` and `defineAgent`) rather than importing `pelen/chat/server`.

**Status:** accepted. **Amended by ADR-0014:** `fileEvalStore` lives in the Host Entry Point `@pelen/kit/eval/fs` (Node, Bun, Deno); `pelen/eval/server` is Web-standard and imports only `eval` and `ai` (no `node:*`).

**Considered Options:**
- **Embed evaluation inside `pelen/chat/server` with ORM storage plugins:** Rejected because non-chat multimodal pipelines (image recipes, storyboard transitions, audio/video audits, standalone classifiers) must not depend on chat sessions, and `pelen` must remain database-agnostic with `openai` as its sole hard runtime dependency.
- **Ship only a stateless functional `runEval()` library:** Rejected because consumers would each have to rebuild versioned datasets, live SSE progress streaming, baseline comparison, human review concordance, AI curation tools, and Evaluation Lab UI state.
- **Two subpath Entry Points (`pelen/eval` + `pelen/eval/server`) with three narrow application seams (chosen):** Keeps `pelen/eval` strictly isomorphic with zero internal/external imports, restricts `pelen/eval/server` to `eval`, `ai`, and `node:*`, lets apps plug any DB via `EvalStore` (defaulting to `memoryEvalStore` and atomic `fileEvalStore`), and lets `pelen/chat/server` mount `createEvalCopilotAgent` via `AgentDefinition` with zero coupling between `eval/server` and `chat/server`.

**Consequences:**
- Server-only and React consumers never pull `solid-js`, `@kobalte/core`, `@trpc/*`, or `zod` when using `pelen/eval` or `pelen/eval/server`.
- `src/eval/artifact-url.ts` maintains its own URL sanitization rather than importing `src/chat/`, preserving zero cross-client coupling.
- Live tool-execution / stateful DB-mutation integration tests remain outside `pelen/eval`; stateful harnesses evaluate captured `trace` artifacts instead.
