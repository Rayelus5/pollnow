// src/lib/image-url/process.ts
//
// Normaliza los bytes de una imagen antes de guardarla:
//  - valida el tipo REAL por magic bytes (rechaza HTML, SVG, HEIC…)
//  - corrige la orientación EXIF y elimina todos los metadatos (GPS incluido)
//  - reduce a ≤1024px y convierte a WebP (mantiene la animación de GIF/WebP)
// Si `sharp` no está disponible, guarda el original ya validado.

import { sniffImageType, MIME_BY_TYPE, type SniffedImageType } from "./sniff";
import { ImageImportError, HINTS } from "./errors";

export const MAX_SIDE = 1024;
const MAX_INPUT_PIXELS = 40_000_000;

export type ProcessedImage = {
    buf: Buffer;
    contentType: string;
    ext: string;
    width: number;
    height: number;
};

const PASSTHROUGH: SniffedImageType[] = ["jpeg", "png", "gif", "webp", "avif"];
const EXT: Record<string, string> = { jpeg: "jpg", png: "png", gif: "gif", webp: "webp", avif: "avif" };

type SharpFn = typeof import("sharp").default;
let sharpPromise: Promise<SharpFn | null> | null = null;
function loadSharp(): Promise<SharpFn | null> {
    sharpPromise ??= import("sharp")
        .then((m) => (m.default ?? (m as unknown as SharpFn)))
        .catch((e) => {
            console.error("[image-process] sharp no disponible; se guardará el original:", e);
            return null;
        });
    return sharpPromise;
}

export async function processImage(input: Buffer): Promise<ProcessedImage> {
    const type = sniffImageType(input);
    if (!type) throw new ImageImportError("NOT_AN_IMAGE", { hint: HINTS.notImage });
    if (type === "heic") throw new ImageImportError("UNSUPPORTED_FORMAT", { hint: HINTS.heic });
    if (type === "svg") throw new ImageImportError("UNSUPPORTED_FORMAT", { hint: HINTS.svg });

    const sharp = await loadSharp();
    if (!sharp) {
        if (!PASSTHROUGH.includes(type)) throw new ImageImportError("UNSUPPORTED_FORMAT");
        return { buf: input, contentType: MIME_BY_TYPE[type], ext: EXT[type], width: 0, height: 0 };
    }

    const animated = type === "gif" || type === "webp";
    try {
        const { data, info } = await sharp(input, { animated, limitInputPixels: MAX_INPUT_PIXELS })
            .rotate() // aplica la orientación EXIF
            .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
            .webp({ quality: 82, effort: 4 })
            .toBuffer({ resolveWithObject: true });

        // En animadas, info.height es la tira completa; pageHeight es un fotograma.
        const height = (info as { pageHeight?: number }).pageHeight ?? info.height;
        return { buf: data, contentType: "image/webp", ext: "webp", width: info.width, height };
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/pixel limit/i.test(msg)) throw new ImageImportError("TOO_MANY_PIXELS", { cause: e });
        throw new ImageImportError("NOT_AN_IMAGE", { hint: HINTS.notImage, cause: e });
    }
}
