// src/lib/participant-image.ts
//
// Importa la imagen de un nominado a NUESTRO almacenamiento (Vercel Blob):
//   URL / data URI / bytes → resolver (Google Fotos, Imgur, Drive…) →
//   validar + procesar (sharp: ≤1024px, WebP, sin EXIF) → put() en
//   `events/{eventId}/participants/{uuid}.webp`.
// Lo usan el endpoint /api/participant-image/import, la generación por IA, la
// importación CSV y la reparación de datos. Solo servidor (runtime nodejs).

import { put } from "@vercel/blob";
import { fetchRemoteImage } from "@/lib/image-url/resolve";
import { processImage } from "@/lib/image-url/process";
import { ImageImportError } from "@/lib/image-url/errors";
import { providerLabel, type ImageProvider } from "@/lib/image-url/normalize";
import type { FetchLike } from "@/lib/image-url/safe-fetch";
import { participantImagePrefix } from "@/lib/participant-image-rules";
import { ownBlobHost } from "@/lib/blob-store";

export type IngestInput = { url: string } | { bytes: Buffer };

export type IngestResult = {
    url: string;
    provider: ImageProvider;
    providerLabel: string;
    width: number;
    height: number;
    bytes: number;
};

type StoreFn = (key: string, buf: Buffer, contentType: string) => Promise<string>;

const blobStore: StoreFn = async (key, buf, contentType) => {
    const blob = await put(key, new Blob([buf as BlobPart], { type: contentType }), {
        access: "public",
        contentType,
        addRandomSuffix: false,
        cacheControlMaxAge: 60 * 60 * 24 * 365, // inmutable (uuid en la key)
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

    const key = `${participantImagePrefix(eventId)}${crypto.randomUUID()}.${img.ext}`;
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
    };
}
