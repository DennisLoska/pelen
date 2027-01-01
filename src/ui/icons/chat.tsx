import { createIcon } from "./factory.js";

/** Geometric speech bubble icon for messages and conversations. */
export const IconMessage = createIcon("IconMessage", () => (
  <path d="M4 6a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 6v8.5a2.5 2.5 0 0 1-2.5 2.5H9.25L4 20.5V6Z" />
));

/** Geometric paperclip icon for attachments. */
export const IconPaperclip = createIcon("IconPaperclip", () => (
  <path d="M15.5 7.5 9 14a2 2 0 0 0 2.83 2.83l6.5-6.5a4 4 0 0 0-5.66-5.66l-6.75 6.75a6 6 0 0 0 8.49 8.49l5.59-5.59" />
));

/** Geometric microphone icon for voice input. */
export const IconMic = createIcon("IconMic", () => (
  <>
    <rect x="9" y="3" width="6" height="10.5" rx="3" />
    <path d="M6 11a6 6 0 0 0 12 0" />
    <line x1="12" y1="17" x2="12" y2="21" />
    <line x1="9" y1="21" x2="15" y2="21" />
  </>
));

/** Geometric sparkles icon for AI and generated content. */
export const IconSparkles = createIcon("IconSparkles", () => (
  <>
    <path d="M10.5 3.5 12 8.5 17 10 12 11.5 10.5 16.5 9 11.5 4 10 9 8.5 10.5 3.5Z" />
    <path d="M18 14.5 18.75 17 21.25 17.75 18.75 18.5 18 21 17.25 18.5 14.75 17.75 17.25 17 18 14.5Z" />
  </>
));

/** Geometric paper plane icon for sending a message. */
export const IconSend = createIcon("IconSend", () => (
  <>
    <polygon points="3.5 11.5 20.5 3.5 13.5 20.5 10.5 13.5" />
    <line x1="20.5" y1="3.5" x2="10.5" y2="13.5" />
  </>
));

/** Geometric bot icon for AI agents and assistants. */
export const IconBot = createIcon("IconBot", () => (
  <>
    <rect x="4" y="7.5" width="16" height="12.5" rx="3" />
    <line x1="12" y1="3.75" x2="12" y2="7.5" />
    <circle cx="12" cy="3" r="0.75" />
    <circle cx="9" cy="13.5" r="1.25" />
    <circle cx="15" cy="13.5" r="1.25" />
    <line x1="9.5" y1="17" x2="14.5" y2="17" />
  </>
));

/** Geometric person icon for users and profiles. */
export const IconUser = createIcon("IconUser", () => (
  <>
    <circle cx="12" cy="8" r="3.75" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </>
));

/** Geometric pin icon for pinned items. */
export const IconPin = createIcon("IconPin", () => (
  <>
    <line x1="12" y1="15.5" x2="12" y2="21" />
    <path d="M7 4h10l-1.5 5.5L18 13v2.5H6V13l2.5-3.5L7 4Z" />
  </>
));

/** Geometric brain icon for language models and reasoning. */
export const IconBrain = createIcon("IconBrain", () => (
  <>
    <path d="M12 5.5a3 3 0 0 0-5.5-1A3.25 3.25 0 0 0 4.75 9.5a3.5 3.5 0 0 0 .5 6 3.5 3.5 0 0 0 4 4.5A2.75 2.75 0 0 0 12 18Z" />
    <path d="M12 5.5a3 3 0 0 1 5.5-1 3.25 3.25 0 0 1 1.75 5 3.5 3.5 0 0 1-.5 6 3.5 3.5 0 0 1-4 4.5A2.75 2.75 0 0 1 12 18" />
    <path d="M12 10a3 3 0 0 1-3 2.5" />
    <path d="M12 13.5a3 3 0 0 0 3 2.5" />
  </>
));
