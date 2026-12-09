import type { ChatAttachmentRef } from "@pelen/kit/chat";
import type { ComposerAttachment } from "@pelen/kit/ui";
import { createSignal, onCleanup } from "solid-js";

function collectBlobUrls(items: readonly ComposerAttachment[]): string[] {
  const urls = new Set<string>();
  for (const item of items) {
    if (item.previewUrl?.startsWith("blob:")) {
      urls.add(item.previewUrl);
    }
    if (item.url?.startsWith("blob:")) {
      urls.add(item.url);
    }
  }
  return [...urls];
}

function revokeUrl(url: string): void {
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

export function createAttachments() {
  const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([]);
  const sessionBlobUrls = new Map<string, Set<string>>();
  const pendingBlobUrls = new Set<string>();

  const revokeAttachment = (attachment: ComposerAttachment): void => {
    for (const url of collectBlobUrls([attachment])) {
      revokeUrl(url);
    }
  };

  const add = (files: File[]): void => {
    const next = files.map((file): ComposerAttachment => {
      const mimeType = file.type || "application/octet-stream";
      const isImage = mimeType.startsWith("image/");
      const isPlayableMedia = isImage || mimeType.startsWith("audio/") || mimeType.startsWith("video/");
      const objectUrl = isPlayableMedia ? URL.createObjectURL(file) : undefined;
      return {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        mimeType,
        status: "ready",
        ...(isImage && objectUrl !== undefined ? { previewUrl: objectUrl } : {}),
        ...(objectUrl !== undefined ? { url: objectUrl } : {}),
      };
    });
    setAttachments(previous => [...previous, ...next]);
  };

  const remove = (id: string): void => {
    const attachment = attachments().find(item => item.id === id);
    if (attachment) {
      revokeAttachment(attachment);
    }
    setAttachments(previous => previous.filter(item => item.id !== id));
  };

  const clear = (): void => {
    attachments().forEach(revokeAttachment);
    setAttachments([]);
  };

  const toRefs = (): ChatAttachmentRef[] =>
    attachments().map(({ id, name, size, mimeType, url, previewUrl }) => {
      const mediaUrl = url ?? previewUrl;
      return {
        id,
        name,
        size,
        mimeType,
        ...(mediaUrl !== undefined ? { url: mediaUrl } : {}),
      };
    });

  const bindSession = (sessionId: string, urls?: readonly string[]): void => {
    const targetUrls = urls ?? [...pendingBlobUrls];
    if (targetUrls.length === 0) {
      return;
    }
    let bucket = sessionBlobUrls.get(sessionId);
    if (!bucket) {
      bucket = new Set<string>();
      sessionBlobUrls.set(sessionId, bucket);
    }
    for (const url of targetUrls) {
      if (url.startsWith("blob:")) {
        bucket.add(url);
        pendingBlobUrls.delete(url);
      }
    }
  };

  const detach = (): string[] => {
    const urls = collectBlobUrls(attachments());
    for (const url of urls) {
      pendingBlobUrls.add(url);
    }
    setAttachments([]);
    return urls;
  };

  const commit = (sessionId?: string): string[] => {
    const urls = detach();
    if (sessionId) {
      bindSession(sessionId, urls);
    }
    return urls;
  };

  const revokePending = (): void => {
    for (const url of pendingBlobUrls) {
      revokeUrl(url);
    }
    pendingBlobUrls.clear();
  };

  const revokeSession = (sessionId: string): void => {
    const bucket = sessionBlobUrls.get(sessionId);
    if (!bucket) {
      return;
    }
    for (const url of bucket) {
      revokeUrl(url);
    }
    sessionBlobUrls.delete(sessionId);
  };

  const disposeAll = (): void => {
    clear();
    revokePending();
    for (const bucket of sessionBlobUrls.values()) {
      for (const url of bucket) {
        revokeUrl(url);
      }
    }
    sessionBlobUrls.clear();
  };

  onCleanup(disposeAll);

  return {
    attachments,
    add,
    remove,
    toRefs,
    clear,
    detach,
    commit,
    bindSession,
    revokePending,
    revokeSession,
  };
}
