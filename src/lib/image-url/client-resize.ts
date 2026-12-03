// src/lib/image-url/client-resize.ts
//
// Preparación en el NAVEGADOR de las fotos que sube el usuario: se decodifican
// y se re-codifican a WebP ≤1600px antes de enviarlas. Así:
//  - caben siempre en el límite de 4.5MB de las funciones de Vercel
//  - se eliminan los metadatos EXIF (GPS) y se aplica la orientación
// El servidor vuelve a validar y procesar (sharp) de todos modos.

export const CLIENT_MAX_SIDE = 1600;
const MB = 1024 * 1024;
const MAX_GIF_BYTES = 4 * MB;
const MAX_DECODE_BYTES = 40 * MB;

export function fitWithin(width: number, height: number, max = CLIENT_MAX_SIDE): { width: number; height: number } {
    const scale = Math.min(1, max / Math.max(width, height));
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export type UploadStrategy = "as-is" | "downscale" | "too-large" | "not-image";

export function uploadStrategy(file: { type: string; size: number }): UploadStrategy {
    const type = (file.type || "").toLowerCase();
    if (!type.startsWith("image/") || type === "image/svg+xml") return "not-image";
    if (type === "image/gif") return file.size > MAX_GIF_BYTES ? "too-large" : "as-is";
    if (file.size > MAX_DECODE_BYTES) return "too-large";
    return "downscale";
}

export class ClientImageError extends Error {
    constructor(message: string, public hint?: string) {
        super(message);
        this.name = "ClientImageError";
    }
}

/** Devuelve el archivo listo para subir (WebP reducido, o el GIF original). */
export async function prepareImageForUpload(file: File): Promise<Blob> {
    const strategy = uploadStrategy(file);
    if (strategy === "not-image") {
        throw new ClientImageError("Ese archivo no es una imagen compatible.", "Usa JPG, PNG, WebP o GIF.");
    }
    if (strategy === "too-large") {
        throw new ClientImageError(
            "La imagen es demasiado grande.",
            file.type === "image/gif" ? "Los GIF pueden pesar como máximo 4MB." : undefined
        );
    }
    if (strategy === "as-is") return file;

    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
        const heic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
        throw new ClientImageError(
            "Tu navegador no puede leer esta imagen.",
            heic ? "Las fotos HEIC (iPhone) no son compatibles. Expórtala como JPG o haz una captura." : "Prueba con otro formato (JPG o PNG)."
        );
    }

    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        bitmap.close();
        throw new ClientImageError("No se pudo procesar la imagen.");
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
    // Safari antiguo no codifica WebP: cae a JPEG.
    if (blob && blob.type === "image/webp") return blob;
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!jpeg) throw new ClientImageError("No se pudo procesar la imagen.");
    return jpeg;
}
