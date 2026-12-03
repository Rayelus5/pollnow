// src/lib/participant-image.ts
//
// Capa ÚNICA para importar, optimizar y almacenar las imágenes de nominados en
// NUESTRO almacenamiento (Vercel Blob). Toda imagen (enlace pegado, archivo
// subido, generada por IA, "Buscar en internet", CSV o reparación de datos)
// pasa por aquí:
//   URL / data URI / bytes → resolver (Google Fotos, Imgur, Drive…) →
//   validar + procesar (sharp: ≤1024px, WebP, sin EXIF) → put() en
//   `events/{eventId}/participants/{uuid}.webp`.
//
// Migrar de storage en el futuro (Cloudflare R2 / S3) = reescribir SOLO este
// archivo, sin tocar las rutas API ni los componentes. Solo servidor (nodejs).

import sharp from "sharp";
import { put } from "@vercel/blob";
import { fetchRemoteImage } from "@/lib/image-url/resolve";
import { processImage } from "@/lib/image-url/process";
import { ImageImportError } from "@/lib/image-url/errors";
import { providerLabel, type ImageProvider } from "@/lib/image-url/normalize";
import type { FetchLike } from "@/lib/image-url/safe-fetch";
import { ownBlobHost } from "@/lib/blob-store";
import { isBlobUrl } from "@/lib/drawing-storage";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

// ─── Utilidades compartidas (también las usa user-avatar.ts) ──────────────────

const AVATAR_MAX_DIMENSION = 800;
const WEBP_QUALITY = 82;

/** Redimensiona (máx. 800px de lado) y re-codifica a WebP calidad 82 (avatares). */
export async function optimizeToWebp(buffer: Buffer): Promise<Buffer> {
    return sharp(buffer)
        .rotate() // aplica la orientación EXIF antes de stripear metadata
        .resize({ width: AVATAR_MAX_DIMENSION, height: AVATAR_MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
}

/** Key canónica de una imagen de nominado dentro de un evento. */
export function participantImageKey(eventId: string, id: string = crypto.randomUUID(), ext = "webp"): string {
    return `events/${eventId}/participants/${id}.${ext}`;
}

/** True si la imagen ya está optimizada (Blob propio + WebP) y no necesita reprocesarse. */
export function isAlreadyOptimized(imageUrl: string | null | undefined): boolean {
    return !!imageUrl && isBlobUrl(imageUrl) && imageUrl.split("?")[0].endsWith(".webp");
}

// ─── Ingesta ───────────────────────────────────────────────────────────────────

export type IngestInput = { url: string } | { bytes: Buffer };

export type IngestResult = {
    url: string;
    provider: ImageProvider;
    providerLabel: string;
    width: number;
    height: number;
    /** Tamaño guardado (tras optimizar). */
    bytes: number;
    /** Tamaño de la imagen original descargada/subida. */
    originalBytes: number;
};

type StoreFn = (key: string, buf: Buffer, contentType: string) => Promise<string>;

const blobStore: StoreFn = async (key, buf, contentType) => {
    const blob = await put(key, new Blob([buf as BlobPart], { type: contentType }), {
        access: "public",
        contentType,
        addRandomSuffix: false,
        // La key incluye un uuid nuevo por imagen: nunca se reescribe, así que
        // cachear "para siempre" es seguro.
        cacheControlMaxAge: ONE_YEAR_SECONDS,
    });
    const host = ownBlobHost();
    if (host && new URL(blob.url).hostname !== host) {
        console.error(
            `[participant-image] El host de Blob (${new URL(blob.url).hostname}) no coincide con el esperado (${host}). ` +
            "Define BLOB_PUBLIC_HOST con el host real o las imágenes nuevas serán rechazadas al guardar."
        );
    }
    return blob.url;
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function ingestParticipantImage(
    input: IngestInput,
    eventId: string,
    deps: { fetch?: FetchLike; store?: StoreFn; deadline?: number } = {}
): Promise<IngestResult> {
    if (!SAFE_ID.test(eventId)) throw new ImageImportError("BAD_REQUEST", { message: "Evento no válido." });

    const remote =
        "url" in input
            ? await fetchRemoteImage(input.url, { fetch: deps.fetch, deadline: deps.deadline })
            : { buf: input.bytes, provider: "local" as ImageProvider };

    const img = await processImage(remote.buf);

    const key = participantImageKey(eventId, crypto.randomUUID(), img.ext);
    let url: string;
    try {
        url = await (deps.store ?? blobStore)(key, img.buf, img.contentType);
    } catch (e) {
        console.error("[participant-image] put falló:", e);
        throw new ImageImportError("STORAGE_ERROR", { cause: e });
    }

    return {
        url,
        provider: remote.provider,
        providerLabel: providerLabel(remote.provider),
        width: img.width,
        height: img.height,
        bytes: img.buf.length,
        originalBytes: remote.buf.length,
    };
}

// ─── API de subida directa (bytes ya recibidos) ───────────────────────────────

export type StoredParticipantImage = {
    url: string;
    originalSize: number;
    optimizedSize: number;
};

/** Valida, optimiza y sube una imagen nueva a Vercel Blob. No borra nada. */
export async function storeParticipantImage(eventId: string, buffer: Buffer): Promise<StoredParticipantImage> {
    const r = await ingestParticipantImage({ bytes: buffer }, eventId);
    return { url: r.url, originalSize: r.originalBytes, optimizedSize: r.bytes };
}
