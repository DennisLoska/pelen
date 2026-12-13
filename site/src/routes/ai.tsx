import markdown from "../../content/ai.md?raw";
import { DocPage } from "../docs/doc-page";
export function Ai() { return <DocPage markdown={markdown} docPath="docs/ai.md" api={["ai", "ai-fs"]} eyebrow="Entry Point · @pelen/kit/ai" />; }
