/** JSON object that is kept as it is. Values that JSON cannot hold are refused when it is read or written. */
export type AssetJsonObject = Record<string, unknown>;

/** Kind of an asset, which decides the shape of its `media` block. */
export type AssetKind = "image" | "sticker" | "backdrop" | "video" | "audio" | "text";

/** Identity of the file that a sidecar describes. */
export interface AssetFile {
  /** Bare filename with its extension, without a folder. */
  name: string;
  /** MIME type, or `null` when unknown. */
  mediaType: string | null;
  /** Size in bytes, or `null` when unknown. */
  bytes: number | null;
  /** Lowercase hex SHA-256 of the file, or `null` when it was never computed. */
  sha256: string | null;
  /** 64-bit difference hash as 16 lowercase hex digits, to find near-identical pictures. */
  dhash?: string;
  /** Perceptual hash in lowercase hex. */
  phash?: string;
}

/** Broad class of a picture. Values are only added together with a new schema version. */
export type AssetGenre =
  | "painting"
  | "engraving"
  | "illustration"
  | "photography"
  | "film_still"
  | "game_screenshot"
  | "meme"
  | "manuscript"
  | "diagram"
  | "sculpture"
  | "other";

/** Description of what an asset shows or says. An absent field was never described. */
export interface AssetContent {
  /** Short name for people. */
  title?: string;
  /** One short line that says what it is. */
  summary?: string;
  /** Full description of what can be seen or heard. */
  description?: string;
  /** Things, people and places in it. */
  subjects?: string[];
  /** Moods it conveys. */
  mood?: string[];
  /** Place or time it shows. */
  setting?: string;
  /** Arrangement of things in the picture. */
  composition?: string;
  /** Ideas of a story that it can stand for. */
  standsFor?: string[];
  /** Free keywords. */
  tags?: string[];
  /** Visual or sonic style. */
  style?: string;
  /** Broad class of the picture. */
  genre?: AssetGenre;
  /** Finer class than `genre` offers, as a lowercase slug. */
  genreSuggestion?: string;
  /** Prompt that could produce something similar. The prompt that did produce an asset belongs in its provenance. */
  recreationPrompt?: string;
}

/** LoRA that took part in a generation. */
export interface AssetLora {
  /** Name or filename of the LoRA. */
  name: string;
  /** Strength it was applied with, or `null` when unknown. */
  weight: number | null;
}

/** Provenance of an asset that a generative model made. `null` states that a fact is unknown. */
export interface GeneratedProvenance {
  /** Mark of a generated asset. */
  type: "generated";
  /** Application or service that ran the model. */
  system: string | null;
  /** Model that made the asset. */
  model: string | null;
  /** Prompt that made the asset. */
  prompt: string | null;
  /** Seed. Values beyond `Number.MAX_SAFE_INTEGER` are decimal strings, because JSON numbers would round them. */
  seed: number | string | null;
  /** LoRAs that were applied. An empty list states that there were none. */
  loras: AssetLora[] | null;
  /** Negative prompt. */
  negativePrompt?: string;
  /** Hash of the workflow that ran. */
  workflowHash?: string;
  /** Further settings of the model, as the system names them. */
  parameters?: AssetJsonObject;
}

/** Provenance of an asset that was taken in from elsewhere. `null` states that a fact is unknown. */
export interface CollectedProvenance {
  /** Mark of a collected asset. */
  type: "collected";
  /** Place it came from, such as a museum API, a search engine or `upload`. */
  source: string | null;
  /** Identifier of the asset at the source. */
  sourceId: string | null;
  /** Page that shows the asset. */
  pageUrl: string | null;
  /** Address the file was downloaded from. */
  fileUrl: string | null;
  /** Artist, photographer or other author. */
  author: string | null;
  /** Date of the work, as the source writes it. */
  date: string | null;
  /** Art-historical or cultural period. */
  period: string | null;
  /** Material or technique of the original. */
  medium: string | null;
  /** Museum, archive or collection that holds the original. */
  collection: string | null;
  /** Normalized form of `fileUrl` for finding duplicates. */
  canonicalFileUrl?: string;
}

/** Provenance of an asset that software made from other assets, such as a render, a cut or an upscale. Its `relations` name them. */
export interface DerivedProvenance {
  /** Mark of a derived asset. */
  type: "derived";
  /** Process as a lowercase slug, such as `render`, `upscale` or `extract-audio`, or `null` when unknown. */
  process: string | null;
  /** Application that ran the process, or `null` when unknown. */
  system: string | null;
  /** Settings of the process, as the system names them. */
  parameters?: AssetJsonObject;
}

/** Provenance of an asset whose origin nobody recorded. */
export interface UnknownProvenance {
  /** Mark of an unknown origin. */
  type: "unknown";
}

/** Origin of an asset. */
export type AssetProvenance =
  | GeneratedProvenance
  | CollectedProvenance
  | DerivedProvenance
  | UnknownProvenance;

/** Normalized licence. `own_work` means that the owner of the library made the asset. */
export type AssetLicense =
  | "public_domain"
  | "cc0"
  | "cc_by"
  | "cc_by_sa"
  | "cc_by_nc"
  | "cc_by_nd"
  | "cc_by_nc_sa"
  | "cc_by_nc_nd"
  | "restricted"
  | "own_work";

/** Rights to an asset. `null` states that a fact is unknown. */
export interface AssetRights {
  /** Normalized licence. */
  license: AssetLicense | null;
  /** Licence or rights statement in the words of the source. */
  statement: string | null;
}

/** Link to another asset. At least one of `id`, `name` and `sha256` is set. */
export interface AssetRelation {
  /** Meaning of the link as a lowercase slug, read as "this asset has the other one as its ...": `source`, `start-frame`, `end-frame`, `extracted-audio`, `duplicate-of`. */
  relation: string;
  /** Identifier of the other asset in the same library. */
  id?: string;
  /** Filename of the other asset. */
  name?: string;
  /** SHA-256 of the other file. */
  sha256?: string;
}

/** Judgement of an asset. */
export interface AssetQuality {
  /** Outcome of the review. */
  verdict: "unreviewed" | "accepted" | "rejected";
  /** Aesthetic score from 0 to 10. */
  aestheticScore?: number;
  /** Flaws that were found, as lowercase slugs such as `watermark`. An empty list states that somebody looked and found none. */
  flaws?: string[];
  /** Reasons and remarks. */
  notes?: string;
  /** Measured numbers by name, such as the share of opaque pixels. */
  measurements?: Record<string, number>;
}

/** Field whose writer can be recorded. */
export type AssetField =
  | `content.${keyof AssetContent}`
  | `quality.${keyof AssetQuality}`
  | `media.${string}`
  | `provenance.${string}`
  | "role"
  | "rights"
  | "relations";

/** Author of field values. */
export interface AssetWriter {
  /** Kind of author: a model, a person, a program without a model, the source of a collected asset, or `unknown`. */
  kind: "model" | "person" | "program" | "source" | "unknown";
  /** Name of the model, person, program or source, or `null` when unknown. */
  name: string | null;
  /** Time of writing in ISO 8601. */
  at?: string;
  /** SHA-256 of the file the author looked at. A value that differs from `file.sha256` shows that the description is stale. */
  sawSha256?: string;
}

/** Author together with the fields it wrote. */
export interface AssetAttribution extends AssetWriter {
  /** Fields that hold this author's values. A field has one author: the last one. */
  fields: AssetField[];
}

/** Box as `[x0, y0, x1, y1]` in shares of the width and height, from the top left. */
export type AssetBox = [x0: number, y0: number, x1: number, y1: number];

/** Animated form of a picture. */
export interface AssetAnimation {
  /** Duration of every frame in milliseconds, or `null` when unknown. */
  frameDurationsMs: number[] | null;
  /** Motion in words, or `null` when unknown. */
  motion: string | null;
  /** Separate file with the animation. Absent when the described file is itself animated. */
  file?: AssetFile;
}

/** Facts about a still or animated picture. `null` states that a fact is unknown. */
export interface ImageMedia {
  /** Width in pixels. */
  width: number | null;
  /** Height in pixels. */
  height: number | null;
  /** Whether the picture has transparent pixels. */
  transparent: boolean | null;
  /** Whether an animated form exists, in this file or in `animation.file`. */
  animated: boolean | null;
  /** Details of the animated form. */
  animation?: AssetAnimation;
  /** Scaling that suits the picture: `nearest` for pixel art. */
  scaling?: "smooth" | "nearest";
  /** Main colours as `#rrggbb`, strongest first. */
  palette?: string[];
}

/** Cut-out process that gave a sticker its transparency. */
export interface StickerCutout {
  /** Method that removed the background, or `null` when unknown. */
  method: string | null;
  /** Background that the picture was painted on before, or `null` when unknown. */
  background: string | null;
}

/** Facts about a sticker: a cut-out thing that is placed on a scene. */
export interface StickerMedia extends ImageMedia {
  /** Cut-out process. */
  cutout?: StickerCutout;
  /** Ways it can rest in a scene, matching {@link BackdropAnchor.kind}. */
  rests?: string[];
  /** Box around the visible art. */
  artBox?: AssetBox;
}

/** Place in a backdrop where a sticker can rest. */
export interface BackdropAnchor {
  /** Way of resting as a lowercase slug: `ground`, `perch`, `hang`, `float` or `water`. */
  kind: string;
  /** Point of contact as `[x, y]` in shares of the width and height, from the top left. */
  at: [x: number, y: number];
  /** Largest height of the sticker as a share of the frame height. */
  scale: number;
  /** Depth from 0 (far) to 1 (near). */
  depth: number;
  /** Whether the sticker stands behind the art of the backdrop. */
  behind: boolean;
}

/** Facts about a backdrop: a layer that builds or frames a scene. */
export interface BackdropMedia extends ImageMedia {
  /** Plane as a lowercase slug: `background`, `midground`, `foreground` or `frame`. `null` when unknown. */
  plane: string | null;
  /** World or theme that it belongs to. */
  world?: string;
  /** Film styles that it suits. */
  filmStyles?: string[];
  /** Places where stickers can rest. */
  anchors?: BackdropAnchor[];
  /** Clear opening that the layer leaves. */
  opening?: AssetBox;
  /** Areas that must stay uncovered. */
  keepOut?: AssetBox[];
}

/** Facts about one sound track. `null` states that a fact is unknown. */
export interface SoundTrack {
  /** Codec, such as `aac`. */
  codec: string | null;
  /** Number of channels. */
  channels: number | null;
  /** Sample rate in hertz. */
  sampleRateHz: number | null;
}

/** Facts about a video. `null` states that a fact is unknown. */
export interface VideoMedia {
  /** Width in pixels, as displayed. */
  width: number | null;
  /** Height in pixels, as displayed. */
  height: number | null;
  /** Duration in seconds. */
  durationS: number | null;
  /** Frames per second. */
  fps: number | null;
  /** Whether the video has an alpha channel. */
  transparent: boolean | null;
  /** Sound tracks. An empty list states that the video is silent. */
  sound: SoundTrack[] | null;
  /** Number of frames. */
  frameCount?: number;
  /** Video codec, such as `h264`. */
  codec?: string;
}

/** Facts about a sound file. `null` states that a fact is unknown. */
export interface AudioMedia extends SoundTrack {
  /** Duration in seconds. */
  durationS: number | null;
  /**
   * Spoken language as a BCP 47 tag. The 17 irregular old tags (`i-*`, `en-GB-oed`, `sgn-BE-FR`, `sgn-BE-NL`, `sgn-CH-DE`) are
   * refused: use the current tag, such as `tlh` for `i-klingon`.
   */
  language?: string;
}

/** Facts about a text file. `null` states that a fact is unknown. */
export interface TextMedia {
  /** Length in Unicode code points. */
  characters: number | null;
  /**
   * Language as a BCP 47 tag. The 17 irregular old tags (`i-*`, `en-GB-oed`, `sgn-BE-FR`, `sgn-BE-NL`, `sgn-CH-DE`) are
   * refused: use the current tag, such as `tlh` for `i-klingon`.
   */
  language?: string;
}

/** Shape of the `media` block for every {@link AssetKind}. */
export interface AssetMediaByKind {
  /** Picture. */
  image: ImageMedia;
  /** Cut-out thing that is placed on a scene. */
  sticker: StickerMedia;
  /** Layer that builds or frames a scene. */
  backdrop: BackdropMedia;
  /** Moving picture. */
  video: VideoMedia;
  /** Sound. */
  audio: AudioMedia;
  /** Text. */
  text: TextMedia;
}

/** Part of the metadata that all kinds of assets share. */
export interface AssetCore {
  /** Marker that tells an asset sidecar from other JSON. */
  schema: "pelen/media";
  /** Version of the schema. */
  version: 1;
  /** Identifier in the library that holds the asset. */
  id?: string;
  /** Identity of the file. */
  file: AssetFile;
  /** Time the asset was generated or taken in, in ISO 8601, or `null` when unknown. */
  createdAt: string | null;
  /** Purpose in a composition as a lowercase slug, such as `thumbnail`, `voiceover` or `story-object`. */
  role?: string;
  /** Description of what it shows or says. */
  content: AssetContent;
  /** Origin. */
  provenance: AssetProvenance;
  /** Licence. */
  rights: AssetRights;
  /** Links to other assets. */
  relations?: AssetRelation[];
  /** Judgement. */
  quality: AssetQuality;
  /** Authors of the field values. Every field of `content` and every judgement in `quality` needs one. */
  writers: AssetAttribution[];
  /** Data of single applications by namespace. Readers keep it and never interpret a foreign namespace. */
  extensions?: Record<string, AssetJsonObject>;
}

/** Metadata of one asset: the shared core plus the `media` block of its kind. */
export type AssetMetadata = {
  [K in AssetKind]: AssetCore & { kind: K; media: AssetMediaByKind[K] };
}[AssetKind];
