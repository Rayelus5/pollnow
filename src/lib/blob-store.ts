// src/lib/blob-store.ts
//
// Identifica las URLs que pertenecen a NUESTRO store de Vercel Blob.
// Antes se usaba `url.includes(".blob.vercel-storage.com")`, que aceptaba
// cualquier store (o incluso un path con ese texto) y permitía, p. ej., que
// borrar un evento borrase blobs de otro evento referenciados a propósito.

const BLOB_SUFFIX = ".public.blob.vercel-storage.com";

/**
 * Host público de nuestro store: `BLOB_PUBLIC_HOST` si está definido; si no,
 * se deriva del token (`vercel_blob_rw_<storeId>_<secret>` →
 * `<storeid>.public.blob.vercel-storage.com`). null si no hay configuración.
 */
export function ownBlobHost(): string | null {
    const override = process.env.BLOB_PUBLIC_HOST?.trim()
        .replace(/^[a-z]+:\/\//i, "")
        .replace(/\/.*$/, "");
    if (override) return override.toLowerCase();
    const token = process.env.BLOB_READ_WRITE_TOKEN ?? "";
    const fromToken = token.startsWith("vercel_blob_rw_") ? token.split("_")[3] : undefined;
    // Autenticación OIDC (sin token RW): el SDK usa BLOB_STORE_ID ("store_<id>").
    const fromStoreId = process.env.BLOB_STORE_ID?.trim().replace(/^store_/, "");
    const storeId = fromToken || fromStoreId;
    if (!storeId) return null;
    return `${storeId.toLowerCase()}${BLOB_SUFFIX}`;
}

/**
 * True si `url` es un objeto público de nuestro store y, si se indica
 * `pathPrefix` (p. ej. `events/{id}/participants/`), su ruta empieza por él.
 * Sin token configurado (dev) se acepta cualquier store `*.public.blob…`.
 */
export function isOwnBlobUrl(url: string | null | undefined, pathPrefix?: string): boolean {
    if (!url) return false;
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return false;
    }
    if (u.protocol !== "https:") return false;

    const host = u.hostname.toLowerCase();
    const own = ownBlobHost();
    if (own ? host !== own : !host.endsWith(BLOB_SUFFIX)) return false;

    if (pathPrefix) {
        // `new URL` ya resuelve los segmentos `..`/`%2e%2e` del pathname.
        const path = u.pathname.replace(/^\/+/, "");
        if (!path.startsWith(pathPrefix)) return false;
    }
    return true;
}

/**
 * De una lista de filas `{ eventId, imageUrl }` devuelve solo las URLs que son
 * blobs propios bajo `events/{eventId}/` de SU propio evento (se descartan
 * externas, data URIs y blobs de otros eventos).
 */
export function ownEventBlobUrls(rows: { eventId: string; imageUrl: string | null | undefined }[]): string[] {
    return rows
        .filter((r) => isOwnBlobUrl(r.imageUrl, `events/${r.eventId}/`))
        .map((r) => r.imageUrl as string);
}
