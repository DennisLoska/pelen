import { createIcon } from "./factory.js";

/** Geometric waveform icon for audio. */
export const IconAudio = createIcon("IconAudio", () => (
  <>
    <line x1="4" y1="10" x2="4" y2="14" />
    <line x1="8" y1="6.5" x2="8" y2="17.5" />
    <line x1="12" y1="4" x2="12" y2="20" />
    <line x1="16" y1="7.5" x2="16" y2="16.5" />
    <line x1="20" y1="10" x2="20" y2="14" />
  </>
));

/** Geometric camera icon for video. */
export const IconVideo = createIcon("IconVideo", () => (
  <>
    <rect x="3" y="6.5" width="12.5" height="11" rx="2" />
    <polygon points="15.5 10.5 21 7.5 21 16.5 15.5 13.5" />
  </>
));

/** Geometric picture icon for images. */
export const IconImage = createIcon("IconImage", () => (
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <polyline points="4.5 18 10 12.5 14 16 16.5 13.5 20 17.5" />
  </>
));

/** Geometric play icon for starting playback. */
export const IconPlay = createIcon("IconPlay", () => (
  <polygon points="7 4.5 19.5 12 7 19.5" />
));

/** Geometric pause icon for pausing playback. */
export const IconPause = createIcon("IconPause", () => (
  <>
    <rect x="6" y="4.5" width="4" height="15" rx="1" />
    <rect x="14" y="4.5" width="4" height="15" rx="1" />
  </>
));

/** Geometric square stop icon for halting playback or streams. */
export const IconSquare = createIcon("IconSquare", () => (
  <rect x="4.5" y="4.5" width="15" height="15" rx="2.5" />
));

/** Geometric speaker icon for audible volume. */
export const IconVolume = createIcon("IconVolume", () => (
  <>
    <polygon points="4 9.5 8.5 9.5 13.5 5.5 13.5 18.5 8.5 14.5 4 14.5" />
    <path d="M16.75 9a4.25 4.25 0 0 1 0 6" />
    <path d="M19.25 6.5a7.75 7.75 0 0 1 0 11" />
  </>
));

/** Geometric muted speaker icon. */
export const IconVolumeMute = createIcon("IconVolumeMute", () => (
  <>
    <polygon points="3.5 9.5 8 9.5 13 5.5 13 18.5 8 14.5 3.5 14.5" />
    <line x1="16.5" y1="9.5" x2="21" y2="14.5" />
    <line x1="21" y1="9.5" x2="16.5" y2="14.5" />
  </>
));

/** Geometric zoom-in magnifier icon. */
export const IconZoomIn = createIcon("IconZoomIn", () => (
  <>
    <circle cx="10.75" cy="10.75" r="6.75" />
    <line x1="15.75" y1="15.75" x2="20.5" y2="20.5" />
    <line x1="10.75" y1="8" x2="10.75" y2="13.5" />
    <line x1="8" y1="10.75" x2="13.5" y2="10.75" />
  </>
));

/** Geometric zoom-out magnifier icon. */
export const IconZoomOut = createIcon("IconZoomOut", () => (
  <>
    <circle cx="10.75" cy="10.75" r="6.75" />
    <line x1="15.75" y1="15.75" x2="20.5" y2="20.5" />
    <line x1="8" y1="10.75" x2="13.5" y2="10.75" />
  </>
));

/** Geometric maximize icon for fullscreen. */
export const IconMaximize = createIcon("IconMaximize", () => (
  <>
    <polyline points="14.5 4 20 4 20 9.5" />
    <line x1="20" y1="4" x2="13.75" y2="10.25" />
    <polyline points="9.5 20 4 20 4 14.5" />
    <line x1="4" y1="20" x2="10.25" y2="13.75" />
  </>
));
