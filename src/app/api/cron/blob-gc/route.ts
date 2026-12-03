import { NextRequest, NextResponse } from "next/server";
import { list, del, type ListBlobResult } from "@vercel/blob";
import { Redis } from "@upstash/redis";
import { prisma } from "@/lib/prisma";
import { parseEventBlobPath, shouldDeleteBlob } from "@/lib/blob-gc-rules";
import { findReferencedImageUrls } from "@/lib/blob-cleanup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// Red de seguridad: barre los objetos bajo `events/` y borra:
//  - los que pertenecen a eventos que ya no existen en BD (huérfanos por fallos
//    del borrado inline o por pruebas antiguas), y
//  - las imágenes de nominados (`events/{id}/participants/*`) que ningún nominado
//    usa y tienen más de 72h (importadas en un formulario que luego se canceló).
// El borrado normal ya se hace inline al eliminar evento/usuario/nominado.
//
// Acotado por ejecución para no exceder el tiempo de la función serverless. El
// cursor de `list()` se guarda en Redis para que la siguiente ejecución continúe
// donde se quedó (antes siempre empezaba desde el principio).
const MAX_BLOBS_PER_RUN = 3000;
const CURSOR_KEY = "blob-gc:cursor";

const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = redisUrl && redisToken ? new Redis({ url: redisUrl, token: redisToken }) : null;

async function loadCursor(): Promise<string | undefined> {
    try {
        return (await redis?.get<string>(CURSOR_KEY)) || undefined;
    } catch (e) {
        console.error("[blob-gc] no se pudo leer el cursor:", e);
        return undefined;
    }
}

async function saveCursor(cursor: string | undefined): Promise<void> {
    try {
        if (!redis) return;
        if (cursor) await redis.set(CURSOR_KEY, cursor, { ex: 60 * 60 * 24 * 7 });
        else await redis.del(CURSOR_KEY); // vuelta completa: la próxima empieza de cero
    } catch (e) {
        console.error("[blob-gc] no se pudo guardar el cursor:", e);
    }
}

export async function GET(req: NextRequest) {
    const auth = req.headers.get("authorization");
    if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const now = Date.now();
    const startCursor = await loadCursor();
    let cursor = startCursor;
    let processed = 0;
    const orphanUrls: string[] = [];
    const eventExists = new Map<string, boolean>(); // cache eventId → existe

    do {
        let page: ListBlobResult;
        try {
            page = await list({ prefix: "events/", cursor, limit: 1000 });
        } catch (e) {
            // Cursor guardado caducado/inválido: empezar una pasada nueva desde el principio.
            if (cursor && cursor === startCursor && processed === 0) {
                console.warn("[blob-gc] cursor guardado inválido; reiniciando pasada:", e);
                cursor = undefined;
                page = await list({ prefix: "events/", limit: 1000 });
            } else {
                throw e;
            }
        }
        const pending: { url: string; exists: boolean; isParticipantImage: boolean; uploadedAt: Date }[] = [];
        for (const b of page.blobs) {
            processed++;
            const parsed = parseEventBlobPath(b.pathname);
            if (!parsed) continue;
            let exists = eventExists.get(parsed.eventId);
            if (exists === undefined) {
                exists = (await prisma.event.count({ where: { id: parsed.eventId } })) > 0;
                eventExists.set(parsed.eventId, exists);
            }
            pending.push({ url: b.url, exists, isParticipantImage: parsed.isParticipantImage, uploadedAt: new Date(b.uploadedAt) });
        }

        // Imágenes de nominados candidatas a borrar: comprobar si las usa ALGÚN nominado
        // (de cualquier evento; hay copias heredadas entre eventos). Una consulta por página.
        const toCheck = pending
            .filter((p) => p.exists && p.isParticipantImage &&
                shouldDeleteBlob({ eventExists: true, isParticipantImage: true, referenced: false, uploadedAt: p.uploadedAt, now }))
            .map((p) => p.url);
        const referencedUrls = await findReferencedImageUrls(toCheck);

        for (const p of pending) {
            if (shouldDeleteBlob({
                eventExists: p.exists,
                isParticipantImage: p.isParticipantImage,
                referenced: referencedUrls.has(p.url),
                uploadedAt: p.uploadedAt,
                now,
            })) {
                orphanUrls.push(p.url);
            }
        }
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor && processed < MAX_BLOBS_PER_RUN);

    await saveCursor(cursor);

    let deleted = 0;
    for (let i = 0; i < orphanUrls.length; i += 100) {
        const batch = orphanUrls.slice(i, i + 100);
        try {
            await del(batch);
            deleted += batch.length;
        } catch (e) {
            console.error("[blob-gc] del falló:", e);
        }
    }

    return NextResponse.json({
        processed,
        orphans: orphanUrls.length,
        deleted,
        resumedFromCursor: !!startCursor,
        finishedPass: !cursor,
        at: new Date().toISOString(),
    });
}
