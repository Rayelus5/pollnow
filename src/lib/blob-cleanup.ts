// src/lib/blob-cleanup.ts
//
// Limpieza de objetos en Vercel Blob al borrar eventos/usuarios. El onDelete:Cascade
// de Prisma solo borra filas en BD; los blobs (dibujos + imágenes de nominados
// re-alojadas) quedarían huérfanos. Hay que recoger sus URLs ANTES de borrar.

import { prisma } from "@/lib/prisma";
import { deleteDrawing } from "@/lib/drawing-storage";
import { isOwnBlobUrl, ownEventBlobUrls } from "@/lib/blob-store";
import { participantImagePrefix } from "@/lib/participant-image-rules";

/**
 * Recoge las URLs de Blob (dibujos + imágenes de nominados re-alojadas) de los
 * eventos indicados. Debe llamarse ANTES de borrar el evento/usuario (el cascade
 * elimina las filas y se perderían las referencias).
 *
 * Solo devuelve blobs de NUESTRO store bajo `events/{eventId}/` del propio
 * evento de cada fila: así un nominado que apunte (a propósito) a un blob de
 * otro evento no provoca que se borre al eliminar este evento. Además excluye
 * los blobs que aún usan nominados FUERA del alcance del borrado (datos
 * heredados: CSV exportado de un evento e importado en otro).
 */
export async function collectEventBlobUrls(
    scope: { eventId: string } | { userId: string } | { userIds: string[] }
): Promise<string[]> {
    const eventWhere =
        "eventId" in scope
            ? { eventId: scope.eventId }
            : "userId" in scope
                ? { event: { userId: scope.userId } }
                : { event: { userId: { in: scope.userIds } } };

    const [drawings, participants] = await Promise.all([
        prisma.drawingSubmission.findMany({ where: eventWhere, select: { eventId: true, imageUrl: true } }),
        prisma.participant.findMany({ where: eventWhere, select: { eventId: true, imageUrl: true } }),
    ]);

    const urls = [...new Set(ownEventBlobUrls([...drawings, ...participants]))];
    if (!urls.length) return urls;

    const usedElsewhere = await prisma.participant.findMany({
        where: { imageUrl: { in: urls }, NOT: eventWhere },
        select: { imageUrl: true },
    });
    const keep = new Set(usedElsewhere.map((p) => p.imageUrl));
    return urls.filter((u) => !keep.has(u));
}

/** De `urls`, las que usa como imagen algún nominado (de cualquier evento). */
export async function findReferencedImageUrls(urls: string[]): Promise<Set<string>> {
    if (!urls.length) return new Set();
    const rows = await prisma.participant.findMany({
        where: { imageUrl: { in: urls } },
        select: { imageUrl: true },
    });
    return new Set(rows.map((r) => r.imageUrl as string));
}

/** Borra los blobs en lotes de 100 (best-effort; nunca lanza). */
export async function deleteBlobsBatched(urls: string[]): Promise<void> {
    for (let i = 0; i < urls.length; i += 100) {
        await deleteDrawing(urls.slice(i, i + 100));
    }
}

/**
 * Tras cambiar/borrar la imagen de nominados: borra los blobs anteriores que
 * sean propios de ESTE evento (`events/{eventId}/participants/`) y que ya no
 * use ningún nominado (de ningún evento: puede haber copias heredadas entre
 * eventos). Best-effort: nunca lanza.
 */
export async function deleteParticipantBlobsIfUnreferenced(
    urls: (string | null | undefined)[],
    eventId: string
): Promise<void> {
    try {
        const prefix = participantImagePrefix(eventId);
        const candidates = [...new Set(urls.filter((u): u is string => isOwnBlobUrl(u, prefix)))];
        if (!candidates.length) return;

        const used = await findReferencedImageUrls(candidates);
        const orphans = candidates.filter((u) => !used.has(u));
        if (orphans.length) await deleteBlobsBatched(orphans);
    } catch (e) {
        console.error("[blob-cleanup] deleteParticipantBlobsIfUnreferenced falló (ignorado):", e);
    }
}
