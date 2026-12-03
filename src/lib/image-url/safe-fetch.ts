// src/lib/image-url/safe-fetch.ts
//
// Descarga de recursos remotos pedidos por usuarios, con protección SSRF:
//  - solo https y puerto 443, sin credenciales en la URL
//  - IPs literales no públicas rechazadas antes de conectar
//  - resolución DNS validada DENTRO del connect de undici (la IP comprobada es
//    la IP a la que se conecta → sin DNS rebinding)
//  - redirecciones manuales (máx. 5) re-validando cada salto
//  - timeout por salto + límite de bytes contado en streaming
// Solo para uso en servidor (runtime nodejs).

import { Agent, fetch as undiciFetch } from "undici";
import { isIP } from "node:net";
import { createSafeLookup, isPublicAddress } from "./ip-guard";
import { ImageImportError } from "./errors";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SafeFetchOptions = {
    accept: string;
    /** Límite para respuestas que no son HTML (superarlo → TOO_LARGE). */
    maxBytes: number;
    /** Límite para HTML: se trunca en vez de fallar (los metadatos están en el <head>). */
    maxHtmlBytes?: number;
    /** Timeout por salto (ms). */
    timeoutMs: number;
    /** Instante (Date.now()) a partir del cual no se inician más saltos. */
    deadline?: number;
};

export type SafeFetchResult = { finalUrl: string; contentType: string; body: Buffer };

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let agent: Agent | null = null;
function getAgent(): Agent {
    agent ??= new Agent({
        connect: { lookup: createSafeLookup() as never, timeout: 6_000 },
        headersTimeout: 8_000,
        bodyTimeout: 8_000,
    });
    return agent;
}

const defaultFetch: FetchLike = (url, init) =>
    undiciFetch(url, { ...(init as object), dispatcher: getAgent() } as never) as unknown as Promise<Response>;

function assertAllowedUrl(u: URL): void {
    const blocked = () => new ImageImportError("BLOCKED_DESTINATION");
    if (u.protocol !== "https:") throw blocked();
    if (u.port && u.port !== "443") throw blocked();
    if (u.username || u.password) throw blocked();
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (!host) throw blocked();
    if (isIP(host) && !isPublicAddress(host)) throw blocked();
}

function hasCode(e: unknown, code: string, depth = 0): boolean {
    if (!e || typeof e !== "object" || depth > 5) return false;
    const err = e as { code?: string; cause?: unknown; errors?: unknown[] };
    if (err.code === code) return true;
    if (Array.isArray(err.errors) && err.errors.some((x) => hasCode(x, code, depth + 1))) return true;
    return hasCode(err.cause, code, depth + 1);
}

function isTransientNetworkError(e: unknown): boolean {
    return hasCode(e, "ECONNRESET") || hasCode(e, "UND_ERR_SOCKET") || hasCode(e, "EPIPE");
}

function mapNetworkError(e: unknown): ImageImportError {
    if (e instanceof ImageImportError) return e;
    if (hasCode(e, "BLOCKED_DESTINATION")) return new ImageImportError("BLOCKED_DESTINATION", { cause: e });
    const name = (e as { name?: string })?.name;
    if (name === "TimeoutError" || name === "AbortError" || hasCode(e, "UND_ERR_CONNECT_TIMEOUT") ||
        hasCode(e, "UND_ERR_HEADERS_TIMEOUT") || hasCode(e, "UND_ERR_BODY_TIMEOUT")) {
        return new ImageImportError("TIMEOUT", { cause: e });
    }
    if (hasCode(e, "ENOTFOUND")) {
        return new ImageImportError("UPSTREAM_ERROR", { message: "No se encuentra ese sitio web. Revisa el enlace.", cause: e });
    }
    return new ImageImportError("UPSTREAM_ERROR", { cause: e });
}

async function readCapped(res: Response, cap: number, truncate: boolean): Promise<Buffer> {
    const declared = Number(res.headers.get("content-length") ?? "");
    if (!truncate && Number.isFinite(declared) && declared > cap) {
        await res.body?.cancel().catch(() => {});
        throw new ImageImportError("TOO_LARGE");
    }
    if (!res.body) return Buffer.alloc(0);

    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            if (total + chunk.length > cap) {
                if (!truncate) throw new ImageImportError("TOO_LARGE");
                chunks.push(chunk.subarray(0, cap - total));
                total = cap;
                break;
            }
            chunks.push(chunk);
            total += chunk.length;
        }
    } finally {
        reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks, total);
}

export async function safeFetch(
    url: string,
    opts: SafeFetchOptions,
    fetchImpl: FetchLike = defaultFetch
): Promise<SafeFetchResult> {
    let current: URL;
    try {
        current = new URL(url);
    } catch {
        throw new ImageImportError("BAD_REQUEST", { message: "Enlace no válido." });
    }

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        assertAllowedUrl(current);

        const remaining = opts.deadline ? opts.deadline - Date.now() : opts.timeoutMs;
        if (remaining <= 0) throw new ImageImportError("TIMEOUT");
        const signal = AbortSignal.timeout(Math.min(opts.timeoutMs, remaining));

        const init: RequestInit = {
            redirect: "manual",
            signal,
            headers: {
                accept: opts.accept,
                "user-agent": USER_AGENT,
                "accept-language": "es-ES,es;q=0.9,en;q=0.8",
            },
        };
        let res: Response;
        try {
            res = await fetchImpl(current.toString(), init);
        } catch (e) {
            // Un reset de conexión suele ser transitorio: reintentar UNA vez (GET idempotente).
            if (!isTransientNetworkError(e) || signal.aborted) throw mapNetworkError(e);
            try {
                res = await fetchImpl(current.toString(), init);
            } catch (e2) {
                throw mapNetworkError(e2);
            }
        }

        if (REDIRECT_STATUS.has(res.status)) {
            const location = res.headers.get("location");
            await res.body?.cancel().catch(() => {});
            if (!location) throw new ImageImportError("UPSTREAM_ERROR");
            const next = new URL(location, current);
            if (next.protocol === "http:") next.protocol = "https:";
            current = next;
            continue;
        }

        if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            throw new ImageImportError("UPSTREAM_ERROR", {
                message: `El sitio respondió con un error (${res.status}).`,
            });
        }

        const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        const isHtml = contentType === "text/html" || contentType === "application/xhtml+xml";
        try {
            const body = await readCapped(
                res,
                isHtml ? (opts.maxHtmlBytes ?? 512 * 1024) : opts.maxBytes,
                isHtml
            );
            return { finalUrl: current.toString(), contentType, body };
        } catch (e) {
            throw mapNetworkError(e);
        }
    }

    throw new ImageImportError("UPSTREAM_ERROR", { message: "Demasiadas redirecciones." });
}
