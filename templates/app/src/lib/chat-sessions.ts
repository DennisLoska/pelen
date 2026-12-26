import type { ChatSessionSummary, UiMessage } from "@pelen/kit/chat";

export interface ChatSessionDetail {
  id: string;
  messages: UiMessage[];
}

export interface ChatSessionsApi {
  listSessions(): Promise<ChatSessionSummary[]>;
  getSession(id: string): Promise<ChatSessionDetail | null>;
  renameSession(id: string, title: string): Promise<boolean>;
  deleteSession(id: string): Promise<boolean>;
}

export function createChatSessionsApi(apiBase = "/api"): ChatSessionsApi {
  const base = `${apiBase.replace(/\/+$/, "")}/chat/sessions`;

  return {
    async listSessions(): Promise<ChatSessionSummary[]> {
      const res = await fetch(base, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        throw new Error(`Failed to list chat sessions (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { sessions?: ChatSessionSummary[] } | ChatSessionSummary[];
      return Array.isArray(data) ? data : (data.sessions ?? []);
    },

    async getSession(id: string): Promise<ChatSessionDetail | null> {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new Error(`Failed to load chat session (HTTP ${res.status})`);
      }
      const data = (await res.json()) as ChatSessionDetail;
      return {
        id: data.id,
        messages: (data.messages ?? []).map((msg) => ({
          ...msg,
          parts: msg.parts.map((part) =>
            part.type === "tool" ? { ...part, args: part.args } : part,
          ),
        })),
      };
    },

    async renameSession(id: string, title: string): Promise<boolean> {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ title }),
      });
      if (res.status === 404) return false;
      if (!res.ok) {
        throw new Error(`Failed to rename chat session (HTTP ${res.status})`);
      }
      return true;
    },

    async deleteSession(id: string): Promise<boolean> {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      if (res.status === 404) return false;
      if (!res.ok) {
        throw new Error(`Failed to delete chat session (HTTP ${res.status})`);
      }
      return true;
    },
  };
}
