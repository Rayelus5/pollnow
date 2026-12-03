// src/lib/image-url/client.ts
//
// Llamada desde el navegador a POST /api/participant-image/import.
// Nunca lanza salvo AbortError (para que el llamador ignore peticiones obsoletas).

export type ImportedImage = {
    url: string;
    provider?: string;
    providerLabel?: string;
    width?: number;
    height?: number;
    bytes?: number;
};

export type ImportFailure = { error: string; code?: string; hint?: string };

export type ImportResult = { ok: true; data: ImportedImage } | { ok: false; error: ImportFailure };

const FALLBACK_BY_STATUS: Record<number, string> = {
    401: "Tu sesión ha caducado. Vuelve a iniciar sesión.",
    403: "No tienes permisos para editar los nominados de este evento.",
    413: "La imagen es demasiado grande.",
    429: "Demasiadas imágenes seguidas. Espera un momento.",
    504: "La descarga de la imagen ha tardado demasiado.",
};

export async function requestImageImport(
    eventId: string,
    source: { url: string } | { file: Blob },
    signal?: AbortSignal
): Promise<ImportResult> {
    let res: Response;
    try {
        if ("url" in source) {
            res = await fetch("/api/participant-image/import", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ eventId, url: source.url }),
                signal,
            });
        } else {
            const fd = new FormData();
            fd.set("eventId", eventId);
            fd.set("file", source.file, "upload");
            res = await fetch("/api/participant-image/import", { method: "POST", body: fd, signal });
        }
    } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") throw e;
        return { ok: false, error: { error: "Error de red. Comprueba tu conexión e inténtalo de nuevo." } };
    }

    const json = (await res.json().catch(() => null)) as (ImportedImage & ImportFailure) | null;
    if (res.ok && json?.url) return { ok: true, data: json };

    const fallback = FALLBACK_BY_STATUS[res.status] ?? "No se pudo importar la imagen.";
    return {
        ok: false,
        error: {
            error: json?.error || fallback,
            ...(json?.code ? { code: json.code } : {}),
            ...(json?.hint ? { hint: json.hint } : {}),
        },
    };
}
