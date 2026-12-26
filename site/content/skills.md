# Skills

`@pelen/kit` ships seven `SKILL.md` guides so coding agents compose all 19 Entry Points without inventing deprecated model IDs or leaking `node:*` imports.

Each guide uses standard YAML frontmatter (`name`, `description`) so Claude Code, Codex, OpenCode, Gemini, and Cursor load only the relevant skill on demand. CI checks every skill against package exports, model IDs, tokens, and components.

## Install from the package

Copy the packaged skills from `node_modules/@pelen/kit/skills/` into `.agents/skills/` (or `.claude/skills/` for Claude Code):

```bash
mkdir -p .agents/skills
cp -r node_modules/@pelen/kit/skills/* .agents/skills/
```

## Download directly

Fetch any individual skill as raw Markdown, or grab the combined all-in-one bundle:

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

For full-site context, point agents or retrieval tools at [`llms.txt`](../llms.txt) (page index) or [`llms-full.txt`](../llms-full.txt) (the complete documentation in one Markdown file).
