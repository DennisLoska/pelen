import type { ChatAttachmentRef } from "pelen/chat";
import type { ComposerAttachment } from "pelen/ui";
import { createSignal, onCleanup } from "solid-js";

export function createAttachments() {
  const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([]);
  const revoke = (attachment: ComposerAttachment): void => {
    if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
  };
  const add = (files: File[]): void => {
    const next = files.map((file): ComposerAttachment => ({
      id: crypto.randomUUID(), name: file.name, size: file.size,
      mimeType: file.type || "application/octet-stream", status: "ready",
      ...(file.type.startsWith("image/") ? { previewUrl: URL.createObjectURL(file) } : {}),
    }));
    setAttachments(previous => [...previous, ...next]);
  };
  const remove = (id: string): void => {
    const attachment = attachments().find(item => item.id === id);
    if (attachment) revoke(attachment);
    setAttachments(previous => previous.filter(item => item.id !== id));
  };
  const clear = (): void => {
    attachments().forEach(revoke);
    setAttachments([]);
  };
  const toRefs = (): ChatAttachmentRef[] => attachments().map(({ id, name, size, mimeType }) => ({ id, name, size, mimeType }));
  onCleanup(clear);
  return { attachments, add, remove, toRefs, clear };
}
