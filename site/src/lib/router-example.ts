export function extractRouterExample(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  return normalized.match(/^## Quickstart\s+```ts\n([\s\S]*?)\n```$/m)?.[1] ?? "";
}
