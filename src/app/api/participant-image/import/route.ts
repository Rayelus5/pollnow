import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit, rateLimitHeaders } from "@/lib/rate-limit-redis";
import { checkEventAccess } from "@/lib/event-access";
import { ingestParticipantImage, type IngestInput } from "@/lib/participant-image";
import { ImageImportError } from "@/lib/image-url/errors";

export const runtime = "nodejs";
export const maxDuration = 30;

// Vercel rechaza cuerpos > 4.5MB; el cliente reduce las fotos antes de subirlas.
const MAX_UPLOAD_BYTES = 4.4 * 1024 * 1024;
const MAX_URL_CHARS = 12 * 1024 * 1024; // data URIs heredados (base64 de ≤8MB)

/**
 * POST /api/participant-image/import
 *   JSON      { eventId, url }        → URL (Google Fotos, Imgur, Drive…) o data URI
 *   multipart { eventId, file }       → archivo subido desde el dispositivo
 * 200 { url, provider, providerLabel, width, height, bytes }
 * 4xx/5xx { error, code, hint? }
 */
export async function POST(req: Request) {
    try {
        const session = await auth();
        const userId = session?.user?.id;
        if (!userId) throw new ImageImportError("UNAUTHORIZED");

        // Límites por usuario (no por IP: rotar IPs no permite saltárselos).
        const [perMinute, perDay] = await Promise.all([
            rateLimit(`img-import:${userId}`, 20, "60 s"),
            rateLimit(`img-import:day:${userId}`, 300, "1 d"),
        ]);
        const limited = !perMinute.allowed ? perMinute : !perDay.allowed ? perDay : null;
        if (limited) {
            return NextResponse.json(new ImageImportError("RATE_LIMITED").toJSON(), {
                status: 429,
                headers: rateLimitHeaders(limited, true),
            });
        }

        const declared = Number(req.headers.get("content-length") ?? "0");
        const contentType = req.headers.get("content-type") ?? "";
        const isMultipart = contentType.startsWith("multipart/form-data");
        if (isMultipart && declared > MAX_UPLOAD_BYTES + 64 * 1024) throw new ImageImportError("TOO_LARGE");

        let eventId = "";
        let input: IngestInput;
        if (isMultipart) {
            const fd = await req.formData();
            eventId = String(fd.get("eventId") ?? "");
            const file = fd.get("file");
            if (!(file instanceof File) || file.size === 0) {
                throw new ImageImportError("BAD_REQUEST", { message: "No se ha recibido ningún archivo." });
            }
            if (file.size > MAX_UPLOAD_BYTES) throw new ImageImportError("TOO_LARGE");
            input = { bytes: Buffer.from(await file.arrayBuffer()) };
        } else {
            const body = (await req.json().catch(() => null)) as { eventId?: unknown; url?: unknown } | null;
            eventId = typeof body?.eventId === "string" ? body.eventId : "";
            const url = typeof body?.url === "string" ? body.url : "";
            if (!url.trim()) throw new ImageImportError("BAD_REQUEST", { message: "Pega el enlace de una imagen." });
            if (url.length > MAX_URL_CHARS) throw new ImageImportError("TOO_LARGE");
            input = { url };
        }
        if (!eventId) throw new ImageImportError("BAD_REQUEST", { message: "Falta el evento." });

        const hasAccess = await checkEventAccess(eventId, userId, "canManageNominees");
        if (!hasAccess) throw new ImageImportError("FORBIDDEN");

        const result = await ingestParticipantImage(input, eventId);
        return NextResponse.json(result);
    } catch (e) {
        if (e instanceof ImageImportError) {
            // BLOCKED_DESTINATION: sin detalles internos (la respuesta ya es genérica).
            return NextResponse.json(e.toJSON(), { status: e.status });
        }
        console.error("[participant-image/import]", e);
        return NextResponse.json(new ImageImportError("STORAGE_ERROR").toJSON(), { status: 500 });
    }
}
