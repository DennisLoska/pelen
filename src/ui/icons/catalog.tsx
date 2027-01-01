import type { Component } from "solid-js";
import type { IconProps } from "./factory.js";
import * as actions from "./actions.js";
import * as chat from "./chat.js";
import * as code from "./code.js";
import * as hardware from "./hardware.js";
import * as media from "./media.js";
import * as nav from "./navigation.js";
import * as status from "./status.js";

/** Semantic category for an icon in {@link ICON_CATALOG}. */
export type IconCategory =
  | "navigation"
  | "chat"
  | "media"
  | "hardware"
  | "actions"
  | "status"
  | "code";

/** Catalog metadata entry describing one geometric icon in `@pelen/kit/ui`. */
export interface IconMeta {
  /** Exported component name (e.g. `"IconCpu"`). */
  name: string;
  /** Semantic category for grouping and filtering. */
  category: IconCategory;
  /** Search keywords describing the icon's concepts and synonyms. */
  tags: readonly string[];
  /** SolidJS icon component. */
  component: Component<IconProps>;
}

const icon = (
  name: string,
  category: IconCategory,
  tags: readonly string[],
  component: Component<IconProps>,
): IconMeta => ({ name, category, tags, component });

/** Complete catalog of all 70 original geometric icons shipped by `@pelen/kit/ui`. */
export const ICON_CATALOG: readonly IconMeta[] = [
  // Navigation (12)
  icon("IconMenu", "navigation", ["menu", "hamburger", "navigation", "sidebar", "bars"], nav.IconMenu),
  icon("IconChevronDown", "navigation", ["chevron", "down", "expand", "dropdown", "caret"], nav.IconChevronDown),
  icon("IconChevronUp", "navigation", ["chevron", "up", "collapse", "caret"], nav.IconChevronUp),
  icon("IconChevronRight", "navigation", ["chevron", "right", "next", "forward", "breadcrumb"], nav.IconChevronRight),
  icon("IconChevronLeft", "navigation", ["chevron", "left", "back", "previous"], nav.IconChevronLeft),
  icon("IconArrowUp", "navigation", ["arrow", "up", "send", "submit", "top"], nav.IconArrowUp),
  icon("IconArrowDown", "navigation", ["arrow", "down", "scroll", "bottom"], nav.IconArrowDown),
  icon("IconArrowLeft", "navigation", ["arrow", "left", "back", "return"], nav.IconArrowLeft),
  icon("IconArrowRight", "navigation", ["arrow", "right", "next", "continue"], nav.IconArrowRight),
  icon("IconPanelLeftClose", "navigation", ["panel", "sidebar", "collapse", "close", "layout"], nav.IconPanelLeftClose),
  icon("IconPanelLeftOpen", "navigation", ["panel", "sidebar", "expand", "open", "layout"], nav.IconPanelLeftOpen),
  icon("IconExternalLink", "navigation", ["external", "link", "open", "new-tab", "outbound"], nav.IconExternalLink),

  // Chat (9)
  icon("IconMessage", "chat", ["message", "chat", "bubble", "conversation", "thread"], chat.IconMessage),
  icon("IconPaperclip", "chat", ["paperclip", "attach", "attachment", "file", "upload"], chat.IconPaperclip),
  icon("IconMic", "chat", ["mic", "microphone", "voice", "record", "speech"], chat.IconMic),
  icon("IconSparkles", "chat", ["sparkles", "ai", "magic", "assistant", "generate"], chat.IconSparkles),
  icon("IconSend", "chat", ["send", "submit", "paper-plane", "dispatch", "chat"], chat.IconSend),
  icon("IconBot", "chat", ["bot", "robot", "ai", "agent", "assistant"], chat.IconBot),
  icon("IconUser", "chat", ["user", "person", "profile", "account", "human"], chat.IconUser),
  icon("IconPin", "chat", ["pin", "sticky", "bookmark", "attach", "anchor"], chat.IconPin),
  icon("IconBrain", "chat", ["brain", "llm", "model", "reasoning", "thinking"], chat.IconBrain),

  // Media (11)
  icon("IconAudio", "media", ["audio", "waveform", "sound", "equalizer", "music"], media.IconAudio),
  icon("IconVideo", "media", ["video", "camera", "movie", "clip", "film"], media.IconVideo),
  icon("IconImage", "media", ["image", "photo", "picture", "gallery", "media"], media.IconImage),
  icon("IconPlay", "media", ["play", "start", "resume", "media", "video"], media.IconPlay),
  icon("IconPause", "media", ["pause", "hold", "media", "playback"], media.IconPause),
  icon("IconSquare", "media", ["square", "stop", "halt", "abort", "box"], media.IconSquare),
  icon("IconVolume", "media", ["volume", "speaker", "sound", "audio", "unmute"], media.IconVolume),
  icon("IconVolumeMute", "media", ["volume", "mute", "silent", "speaker", "audio-off"], media.IconVolumeMute),
  icon("IconZoomIn", "media", ["zoom", "zoom-in", "magnify", "enlarge", "scale"], media.IconZoomIn),
  icon("IconZoomOut", "media", ["zoom", "zoom-out", "shrink", "minify", "scale"], media.IconZoomOut),
  icon("IconMaximize", "media", ["maximize", "fullscreen", "expand", "resize"], media.IconMaximize),

  // Hardware (9)
  icon("IconMonitor", "hardware", ["monitor", "display", "screen", "desktop", "system"], hardware.IconMonitor),
  icon("IconCpu", "hardware", ["cpu", "processor", "chip", "compute", "silicon"], hardware.IconCpu),
  icon("IconGpu", "hardware", ["gpu", "graphics", "accelerator", "cuda", "inference"], hardware.IconGpu),
  icon("IconMemory", "hardware", ["memory", "ram", "dimm", "hardware", "vram"], hardware.IconMemory),
  icon("IconHardDrive", "hardware", ["hard-drive", "disk", "storage", "ssd", "drive"], hardware.IconHardDrive),
  icon("IconServer", "hardware", ["server", "rack", "host", "node", "cluster"], hardware.IconServer),
  icon("IconDatabase", "hardware", ["database", "db", "storage", "cylinder", "data"], hardware.IconDatabase),
  icon("IconSun", "hardware", ["sun", "light", "theme", "day", "brightness"], hardware.IconSun),
  icon("IconMoon", "hardware", ["moon", "dark", "theme", "night"], hardware.IconMoon),

  // Actions (13)
  icon("IconPlus", "actions", ["plus", "add", "new", "create"], actions.IconPlus),
  icon("IconMinus", "actions", ["minus", "remove", "subtract", "collapse"], actions.IconMinus),
  icon("IconX", "actions", ["close", "dismiss", "cancel", "clear", "cross"], actions.IconX),
  icon("IconCopy", "actions", ["copy", "duplicate", "clipboard", "clone"], actions.IconCopy),
  icon("IconTrash", "actions", ["trash", "delete", "remove", "bin", "discard"], actions.IconTrash),
  icon("IconDownload", "actions", ["download", "save", "export", "fetch"], actions.IconDownload),
  icon("IconUpload", "actions", ["upload", "import", "publish", "transfer"], actions.IconUpload),
  icon("IconRefresh", "actions", ["refresh", "reload", "sync", "retry", "regenerate"], actions.IconRefresh),
  icon("IconSearch", "actions", ["search", "find", "lookup", "query", "magnifier"], actions.IconSearch),
  icon("IconFilter", "actions", ["filter", "funnel", "refine", "sort"], actions.IconFilter),
  icon("IconSliders", "actions", ["sliders", "settings", "tune", "controls", "preferences"], actions.IconSliders),
  icon("IconMoreVertical", "actions", ["more", "kebab", "overflow", "options", "menu"], actions.IconMoreVertical),
  icon("IconGrip", "actions", ["grip", "drag", "handle", "reorder", "move"], actions.IconGrip),

  // Status (9)
  icon("IconCheck", "status", ["check", "done", "success", "complete", "selected"], status.IconCheck),
  icon("IconAlert", "status", ["alert", "warning", "error", "caution", "triangle"], status.IconAlert),
  icon("IconShield", "status", ["shield", "security", "safe", "protect", "verified"], status.IconShield),
  icon("IconInfo", "status", ["info", "information", "help", "details", "about"], status.IconInfo),
  icon("IconClock", "status", ["clock", "time", "history", "pending", "latency"], status.IconClock),
  icon("IconLock", "status", ["lock", "private", "secure", "key", "auth"], status.IconLock),
  icon("IconEye", "status", ["eye", "view", "preview", "visible", "inspect"], status.IconEye),
  icon("IconBell", "status", ["bell", "notification", "alert", "reminder"], status.IconBell),
  icon("IconCoins", "status", ["coins", "cost", "price", "usage", "budget"], status.IconCoins),

  // Code (7)
  icon("IconCode", "code", ["code", "brackets", "syntax", "snippet", "source"], code.IconCode),
  icon("IconTerminal", "code", ["terminal", "console", "cli", "shell", "prompt"], code.IconTerminal),
  icon("IconWrench", "code", ["wrench", "tool", "repair", "config", "build"], code.IconWrench),
  icon("IconFile", "code", ["file", "document", "page", "artifact"], code.IconFile),
  icon("IconFolder", "code", ["folder", "directory", "workspace", "project"], code.IconFolder),
  icon("IconGitBranch", "code", ["git", "branch", "fork", "version", "vcs"], code.IconGitBranch),
  icon("IconLink", "code", ["link", "url", "chain", "connect", "reference"], code.IconLink),
];
