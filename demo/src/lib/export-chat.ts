import type { UiMessage, UiMessagePart } from "@pelen/kit/chat";

function partToMarkdown(part: UiMessagePart): string {
  switch (part.type) {
    case "text":
      return part.text.trim();
    case "tool":
      return `> Tool: ${part.name}${part.summary ? ` (${part.summary})` : ""}`;
    case "media":
      return `[${part.title ?? part.alt ?? part.kind}](${part.url})`;
    default:
      // Reasoning and app-specific cards have no portable Markdown form.
      return "";
  }
}

export function chatToMarkdown(title: string, messages: readonly UiMessage[]): string {
  const turns = messages.map((message) => [
    `## ${message.role === "user" ? "You" : "Assistant"}`,
    ...message.parts.map(partToMarkdown).filter(Boolean),
    ...(message.attachments ?? []).map((file) => `- Attachment: ${file.name}`),
  ].join("\n\n"));
  return [`# ${title}`, ...turns].join("\n\n") + "\n";
}

export function markdownFilename(title: string): string {
  const slug = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "chat"}.md`;
}

export function downloadMarkdown(filename: string, markdown: string): void {
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
