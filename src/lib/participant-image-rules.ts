// src/lib/participant-image-rules.ts
//
// Reglas PURAS sobre qué puede guardarse en `Participant.imageUrl`. Las server
// actions no importan imágenes: solo aceptan lo que ya pasó por el importador
// (`/api/participant-image/import`), es decir, un blob propio del evento.

import { isOwnBlobUrl } from "@/lib/blob-store";

export const IMAGE_NOT_IMPORTED_ERROR =
    "La imagen no se ha importado correctamente. Vuelve a pegar el enlace o sube la foto.";

/** Prefijo (pathname) de las imágenes de nominados de un evento en Blob. */
export function participantImagePrefix(eventId: string): string {
    return `events/${eventId}/participants/`;
}

export type ImageWriteResult = { ok: true; value: string | null } | { ok: false; error: string };

/**
 * Acepta: vacío (→ null), el mismo valor que ya había (datos heredados), o un
 * blob propio bajo `events/{eventId}/participants/`. Cualquier otra cosa se
 * rechaza (URLs externas o data URIs deben pasar antes por el importador).
 */
export function validateParticipantImageForWrite(
    raw: string | null | undefined,
    eventId: string,
    previous: string | null | undefined
): ImageWriteResult {
    const value = (raw ?? "").trim();
    if (!value) return { ok: true, value: null };
    if (previous && value === previous.trim()) return { ok: true, value: previous };
    if (isOwnBlobUrl(value, participantImagePrefix(eventId))) return { ok: true, value };
    return { ok: false, error: IMAGE_NOT_IMPORTED_ERROR };
}

/**
 * Tras cambiar/borrar la imagen de un nominado: devuelve la URL anterior si era
 * un blob propio de este evento y ya no se usa en esta fila (candidata a borrar).
 */
export function staleParticipantBlob(
    previous: string | null | undefined,
    next: string | null | undefined,
    eventId: string
): string | null {
    if (!previous || previous === next) return null;
    return isOwnBlobUrl(previous, participantImagePrefix(eventId)) ? previous : null;
}
