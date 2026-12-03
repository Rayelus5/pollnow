// src/lib/image-url/sniff.ts
//
// Detección del tipo real de imagen por "magic bytes" (no nos fiamos del
// Content-Type que manda el servidor remoto ni de la extensión).

export type SniffedImageType = "jpeg" | "png" | "gif" | "webp" | "avif" | "heic" | "svg";

export const MIME_BY_TYPE: Record<SniffedImageType, string> = {
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    heic: "image/heic",
    svg: "image/svg+xml",
};

const ascii = (buf: Uint8Array, start: number, end: number) =>
    String.fromCharCode(...buf.subarray(start, Math.min(end, buf.length)));

export function sniffImageType(buf: Uint8Array): SniffedImageType | null {
    if (!buf || buf.length < 4) return null;

    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
    if (buf[0] === 0x89 && ascii(buf, 1, 4) === "PNG") return "png";
    if (ascii(buf, 0, 4) === "GIF8") return "gif";
    if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WEBP") return "webp";

    // ISO-BMFF: [size(4)] "ftyp" [brand(4)]
    if (ascii(buf, 4, 8) === "ftyp") {
        const brand = ascii(buf, 8, 12);
        if (brand === "avif" || brand === "avis") return "avif";
        if (brand === "mif1" || brand === "msf1") {
            // Marca genérica HEIF: mirar las marcas compatibles del box ftyp.
            const boxSize = (buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3];
            const compat = ascii(buf, 16, Math.min(boxSize || 64, 64));
            return /avi[fs]/.test(compat) ? "avif" : "heic";
        }
        if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return "heic";
    }

    const head = ascii(buf, 0, 512).replace(/^﻿/, "").trimStart().toLowerCase();
    if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";

    return null;
}
