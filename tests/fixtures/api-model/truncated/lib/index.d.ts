/** Long union that pins signature truncation. */
export type LongUnion = {
    kind: "arm00";
} | {
    kind: "arm01";
} | {
    kind: "arm02";
} | {
    kind: "arm03";
} | {
    kind: "arm04";
} | {
    kind: "arm05";
} | {
    kind: "arm06";
} | {
    kind: "arm07";
} | {
    kind: "arm08";
} | {
    kind: "arm09";
} | {
    kind: "arm10";
} | {
    kind: "arm11";
} | {
    kind: "arm12";
} | {
    kind: "arm13";
} | {
    kind: "arm14";
} | {
    kind: "arm15";
} | {
    kind: "arm16";
} | {
    kind: "arm17";
} | {
    kind: "arm18";
} | {
    kind: "arm19";
} | {
    kind: "arm20";
} | {
    kind: "arm21";
};
/** Short union that fits on one signature. */
export type ShortUnion = {
    kind: "only";
} | {
    kind: "other";
};
