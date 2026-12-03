// src/lib/blob-gc-rules.ts
//
// Reglas PURAS de la recolección de basura de Vercel Blob (cron blob-gc) y del
// informe de reparación de imágenes de nominados.

import { normalizeImageUrl } from "@/lib/image-url/normalize";

/** Margen antes de borrar una imagen de nominado no referenciada (form abierto, etc.). */
export const PARTICIPANT_BLOB_GRACE_MS = 72 * 60 * 60 * 1000;

export function parseEventBlobPath(pathname: string): { eventId: string; isParticipantImage: boolean } | null {
    const m = pathname.match(/^events\/([^/]+)\/([^/]+)\//);
    if (!m) return null;
    return { eventId: m[1], isParticipantImage: m[2] === "participants" };
}

export function shouldDeleteBlob(b: {
    eventExists: boolean;
    isParticipantImage: boolean;
    referenced: boolean;
    uploadedAt: Date;
    now: number;
}): boolean {
    if (!b.eventExists) return true;
    if (!b.isParticipantImage || b.referenced) return false;
    return b.now - b.uploadedAt.getTime() > PARTICIPANT_BLOB_GRACE_MS;
}

/** Host + tipo de una imagen heredada, para el informe (dry-run) de reparación. */
export function describeImageSource(raw: string): { host: string; kind: string } {
    const n = normalizeImageUrl(raw);
    if (n.kind === "data") return { host: "data-uri", kind: "data" };
    let host = "(no-url)";
    try {
        host = new URL(raw.trim()).hostname.toLowerCase() || host;
    } catch {
        /* no es una URL */
    }
    return { host, kind: n.kind };
}
