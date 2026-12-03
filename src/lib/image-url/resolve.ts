// src/lib/image-url/resolve.ts
//
// Convierte lo que pegó el usuario (URL o data URI) en los BYTES de una imagen:
//   normalizeImageUrl → safeFetch → (si es HTML) og:image → safeFetch
// Prueba los candidatos de respaldo del proveedor (p. ej. Drive) y traduce los
// casos típicos (login de Google, imagen borrada de Imgur…) a errores claros.
// No valida el formato final: eso lo hace `processImage` (magic bytes + sharp).

import { normalizeImageUrl, upgradeResolvedImageUrl, type ImageProvider } from "./normalize";
import { extractImageFromHtml } from "./html-meta";
import { safeFetch, type FetchLike, type SafeFetchResult } from "./safe-fetch";
import { ImageImportError, HINTS } from "./errors";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const HOP_TIMEOUT_MS = 6_000;
const TOTAL_BUDGET_MS = 20_000;

const IMAGE_ACCEPT = "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8";
const PAGE_ACCEPT = "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5";

export type RemoteImage = { buf: Buffer; provider: ImageProvider; sourceUrl?: string };

function looksLikeHtml(r: SafeFetchResult): boolean {
    if (r.contentType === "text/html" || r.contentType === "application/xhtml+xml") return true;
    const head = r.body.subarray(0, 256).toString("latin1").trimStart().toLowerCase();
    return head.startsWith("<!doctype html") || head.startsWith("<html");
}

/** Comprueba la URL final de una respuesta: login de Google, imagen borrada… */
function checkFinalUrl(finalUrl: string): void {
    const u = new URL(finalUrl);
    const host = u.hostname.toLowerCase();
    if (host === "accounts.google.com" || (host.endsWith(".google.com") && /ServiceLogin|signin/i.test(u.pathname))) {
        throw new ImageImportError("NEEDS_SHARING", { hint: HINTS.privateGoogle });
    }
    if (host === "consent.google.com") {
        throw new ImageImportError("NO_IMAGE_FOUND", { hint: HINTS.downloadUpload });
    }
    if (host.endsWith("imgur.com") && /\/removed\.(png|jpg)$/i.test(u.pathname)) {
        throw new ImageImportError("NO_IMAGE_FOUND", { message: "Esa imagen de Imgur ya no existe." });
    }
}

async function fetchImageFromCandidate(candidate: string, isPage: boolean, fetch: FetchLike, deadline: number): Promise<Buffer> {
    const common = { maxBytes: MAX_IMAGE_BYTES, maxHtmlBytes: MAX_HTML_BYTES, timeoutMs: HOP_TIMEOUT_MS, deadline };
    const first = await safeFetch(candidate, { ...common, accept: isPage ? PAGE_ACCEPT : IMAGE_ACCEPT }, fetch);
    checkFinalUrl(first.finalUrl);
    if (!looksLikeHtml(first)) return first.body;

    // Página HTML → imagen principal (og:image / twitter:image). Un solo salto.
    const found = extractImageFromHtml(first.body.toString("utf8"), first.finalUrl);
    if (!found) throw new ImageImportError("NO_IMAGE_FOUND", { hint: HINTS.notImage });

    // Muchas webs publican og:image en http:// aunque la página sea https.
    const httpsFound = found.replace(/^http:\/\//i, "https://");
    const upgraded = upgradeResolvedImageUrl(httpsFound);
    const attempts = upgraded !== httpsFound ? [upgraded, httpsFound] : [httpsFound];
    let lastErr: unknown;
    for (const target of attempts) {
        try {
            const img = await safeFetch(target, { ...common, accept: IMAGE_ACCEPT }, fetch);
            checkFinalUrl(img.finalUrl);
            if (looksLikeHtml(img)) throw new ImageImportError("NO_IMAGE_FOUND", { hint: HINTS.notImage });
            return img.body;
        } catch (e) {
            lastErr = e;
            if (e instanceof ImageImportError && (e.code === "BLOCKED_DESTINATION" || e.code === "NEEDS_SHARING")) throw e;
        }
    }
    throw lastErr;
}

export async function fetchRemoteImage(
    raw: string,
    deps: { fetch?: FetchLike; deadline?: number } = {}
): Promise<RemoteImage> {
    const n = normalizeImageUrl(raw);

    if (n.kind === "empty") throw new ImageImportError("BAD_REQUEST", { message: "Pega el enlace de una imagen." });
    if (n.kind === "unsupported") throw new ImageImportError("UNSUPPORTED_SOURCE", { hint: n.hint });
    if (n.kind === "data") {
        const b64 = raw.trim().slice(raw.trim().indexOf(",") + 1);
        if (b64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4) throw new ImageImportError("TOO_LARGE");
        return { buf: Buffer.from(b64, "base64"), provider: "local" };
    }

    // Plazo propio (20s) acotado por el del llamador (CSV/reparación con maxDuration).
    const deadline = Math.min(Date.now() + TOTAL_BUDGET_MS, deps.deadline ?? Infinity);
    if (deadline <= Date.now()) throw new ImageImportError("TIMEOUT");
    const candidates = n.kind === "direct" ? [n.url, ...(n.fallbacks ?? [])] : [n.url];
    let firstErr: unknown;

    for (let i = 0; i < candidates.length; i++) {
        // El primer candidato de un "direct" es una imagen; los respaldos pueden ser páginas.
        const isPage = n.kind === "page" || i > 0;
        try {
            const buf = await fetchImageFromCandidate(candidates[i], isPage, deps.fetch as FetchLike, deadline);
            return { buf, provider: n.provider, sourceUrl: candidates[i] };
        } catch (e) {
            firstErr ??= e;
            const code = e instanceof ImageImportError ? e.code : null;
            // Errores definitivos: no tiene sentido probar otros candidatos.
            if (code === "BLOCKED_DESTINATION" || code === "NEEDS_SHARING" || code === "TOO_LARGE" || code === "TIMEOUT") throw e;
        }
    }
    throw firstErr instanceof ImageImportError ? firstErr : new ImageImportError("UPSTREAM_ERROR", { cause: firstErr });
}
