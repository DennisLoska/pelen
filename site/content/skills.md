# Skills

`pelen` ships agent skills: focused `SKILL.md` guides that teach coding agents (Claude Code, Codex, OpenCode, Gemini, Cursor, and others) how to install and compose `pelen` correctly. They follow the standard skill format with YAML frontmatter (`name`, `description`) so agents load them on demand.

## Included skills

| Skill | Teaches |
| --- | --- |
| `pelen` | Package map, installation, optional peers, Tailwind v4 setup, and full-stack composition rules. |
| `pelen-themes` | Palettes, Semantic and Chart Tokens, the Tailwind v4 bridge, and the pre-paint script. |
| `pelen-ai` | The router builder, provider ladders, cooldown stores, structured output, and migrating from `kerf`. |
| `pelen-chat` | Chat Protocol v1, `createChatHandler`, `ChatSessionStore`, `createAiSettingsHandler`, and transports. |
| `pelen-ui` | `AppShell`, `ChatLauncher` + `ChatSidebar`, `ChatPanel`, `AiSettingsPanel`, and every primitive. |

## Install from the package

The skills are included in the npm package under `node_modules/pelen/skills/`. Copy them into your agent's skills directory:

```bash
mkdir -p .agents/skills
cp -r node_modules/pelen/skills/* .agents/skills/
```

Use `.claude/skills/` for Claude Code or whatever directory your agent reads.

## Download from this site

Every skill is also published as a raw Markdown file, plus a combined bundle:

```bash
curl -O https://dennisloska.github.io/pelen/skills/pelen-ui.md
curl -O https://dennisloska.github.io/pelen/skills/pelen-skills.md
```

## Programmatic access

```ts
import { PELEN_SKILLS, getSkill, listSkills } from "pelen/skills";

listSkills(); // [{ name, description, path }, ...]
getSkill("pelen-ui")?.content; // full SKILL.md text
PELEN_SKILLS.length; // 5
```

## For LLMs

This site also publishes [`llms.txt`](../llms.txt), a link index of every page, and [`llms-full.txt`](../llms-full.txt), the complete documentation in one file.
