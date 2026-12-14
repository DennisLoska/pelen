# Skills

`pelen` ships seven focused `SKILL.md` guides teaching coding agents (Claude Code, Codex, OpenCode, Gemini, Cursor, and others) how to install and compose `@pelen/kit`. Each skill uses standard YAML frontmatter (`name`, `description`) so agents load it on demand.

## Included skills

| Skill | Teaches |
| --- | --- |
| `pelen` | All 19 Entry Points, [runtime compatibility](/runtimes), installation, optional peers, Tailwind v4 setup, and full-stack composition rules. |
| `pelen-themes` | Palettes, Semantic and Chart Tokens, the Tailwind v4 bridge, and the pre-paint script. |
| `pelen-ai` | The router builder, Env Sources, Credential Sources, provider ladders, cooldown stores, and structured output. |
| `pelen-chat` | Chat Protocol v1, `createChatHandler`, `ChatSessionStore`, `createAiSettingsHandler`, and transports. |
| `pelen-ui` | `AppShell`, `ChatLauncher` + `ChatSidebar`, `ChatPanel`, `AiSettingsPanel`, `EvalLab`, and every primitive. |
| `pelen-eval` | `@pelen/kit/eval` & `@pelen/kit/eval/server` seams, 15 scorers, Hard-Fail Invariant, Judge Panels, Eval Copilot, and `EvalLab`. |
| `pelen-testing` | `@pelen/kit/testing`: Test Clock, Scripted Providers with `reply.*`/`fail.*`, `createTestRouter`, `expectRoutes`, seam fakes, and `runChatTurn`. |

## Install from the package

Copy the packaged skills from `node_modules/@pelen/kit/skills/` into your agent's skills directory (for example `.agents/skills/` or `.claude/skills/`):

```bash
mkdir -p .agents/skills
cp -r node_modules/@pelen/kit/skills/* .agents/skills/
```

## Download from this site

Download any skill as raw Markdown, or grab the combined bundle:

```bash
curl -O https://pelen.dev/skills/pelen-ui.md
curl -O https://pelen.dev/skills/pelen-skills.md
```

## Programmatic access

```ts
import { PELEN_SKILLS, getSkill, listSkills } from "@pelen/kit/skills";

listSkills(); // [{ name, description, path }, ...]
getSkill("pelen-eval")?.content; // full SKILL.md text
PELEN_SKILLS.length; // 7
```

## For LLMs

This site also publishes [`llms.txt`](../llms.txt), a link index of every page, and [`llms-full.txt`](../llms-full.txt), the complete documentation in one file.
