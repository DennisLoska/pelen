import { describe, expect, it } from "vitest";

describe("public package API", () => {
  it("exports stable entrypoint surfaces", async () => {
    const [root, ai, themes, chat, server, skills] = await Promise.all([
      import("../dist/index.js"),
      import("../dist/ai/index.js"),
      import("../dist/themes/index.js"),
      import("../dist/chat/index.js"),
      import("../dist/chat/server/index.js"),
      import("../dist/skills/index.js"),
    ]);
    for (const mod of [root, ai, themes, chat, server, skills]) expect(Object.keys(mod).sort()).toMatchSnapshot();
    expect(Object.keys(root).sort()).toEqual(Object.keys(ai).sort());
    expect(Object.keys(ai)).toEqual(expect.arrayContaining(["pelen", "createRouter", "PelenError", "ModelNotAllowedError", "RoutesExhaustedError", "PELEN_VERSION", "PELEN_USER_AGENT", "kerf", "KerfError", "KERF_VERSION", "KERF_USER_AGENT", "anthropic", "openai", "opencodeGo", "custom", "openaiCompatible", "lmstudio", "fileCooldownStore", "memoryCooldownStore"]));
    expect(Object.keys(themes)).toEqual(expect.arrayContaining(["THEMES", "THEME_IDS", "PALETTES", "SEMANTIC_TOKENS", "CHART_TOKENS", "TYPOGRAPHY", "initTheme", "setTheme", "getTheme", "subscribeTheme", "resolveTheme", "themeInlineScript", "THEME_INLINE_SCRIPT"]));
    expect(Object.keys(chat)).toEqual(expect.arrayContaining(["encodeSSE", "createSSEParser", "parseChatEvent", "reduceChat", "initialChatState", "sseTransport", "scriptedTransport", "scriptedReply", "streamChat", "CHAT_PROTOCOL_HEADER", "CHAT_PROTOCOL_VERSION"]));
    expect(Object.keys(server)).toEqual(expect.arrayContaining(["createSSEResponse", "createChatHandler", "createHonoChatRoute", "createAiSettingsHandler", "memorySessionStore", "toChatError", "SAFE_CHAT_ERROR_MESSAGES", "runToolLoop", "defaultRouterStreamAdapter"]));
    expect(Object.keys(skills)).toEqual(expect.arrayContaining(["PELEN_SKILLS", "listSkills", "getSkill"]));
  });
});
