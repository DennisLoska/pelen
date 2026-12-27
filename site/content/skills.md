# Skills

`@pelen/kit` ships seven `SKILL.md` guides so coding agents compose all 19 Entry Points without inventing deprecated model IDs or leaking `node:*` imports.

Each guide uses standard YAML frontmatter (`name`, `description`) so Claude Code, Codex, OpenCode, Gemini, and Cursor can load only the relevant skill on demand. CI checks every skill against package exports, model IDs, tokens, and components.

## Existing projects: use a single line in `AGENTS.md` (recommended)

For most existing projects that already use `@pelen/kit`, you do **not** need to install or copy all 7 skills into `.agents/skills/` or `.claude/skills/`. Instead, add this single line to your project's `AGENTS.md`:

```markdown
For `@pelen/kit` APIs and conventions, check `node_modules/@pelen/kit/skills/*/SKILL.md`.
```

Why this is the better default:

- **Zero version drift:** the path always matches the installed `@pelen/kit` version across upgrades, with no copied skill files to keep in sync.
- **Minimal prompt overhead:** roughly ~15 tokens instead of 7 always-listed skill entries in every agent session.
- **On-demand loading:** coding agents read only the relevant `SKILL.md` when touching Pelen code.

## When to install the skills

Installing the skills into a repository still makes sense in two situations:

- **Greenfield projects:** when starting a new app from scratch and you want the coding agent nudged toward `@pelen/kit` primitives, idioms, and testing helpers from turn 1 instead of reinventing components.
- **New or external teams and first-time setups:** when onboarding agents or contributors unfamiliar with `@pelen/kit` who benefit from proactive skill discovery (alongside [`llms.txt`](../llms.txt)).

Install skills **per-project** (inside the repo's `.agents/skills/` or `.claude/skills/`) rather than globally, so Pelen skills do not bloat prompts in unrelated repositories.

Copy the packaged skills from `node_modules/@pelen/kit/skills/` into `.agents/skills/` (or `.claude/skills/` for Claude Code):

```bash
mkdir -p .agents/skills
cp -r node_modules/@pelen/kit/skills/* .agents/skills/
```

Once a project is established, you can remove the copied files and switch to the single-line `AGENTS.md` pointer to avoid version drift on future upgrades.

## Included skills

Each packaged skill covers one slice of `@pelen/kit`. Use the catalog on `/skills` to preview any `SKILL.md` inline, download it directly, or copy its `curl` command.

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
