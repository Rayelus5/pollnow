import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isOwnBlobUrl, ownBlobHost } from "@/lib/blob-store";
import { participantImagePrefix } from "@/lib/participant-image-rules";
import { ingestParticipantImage } from "@/lib/participant-image";
import { ImageImportError } from "@/lib/image-url/errors";
import { describeImageSource } from "@/lib/blob-gc-rules";
import { mapWithBudget } from "@/lib/concurrency";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/admin/repair-participant-images?dryRun=1&cursor=<id>&limit=25
 * Authorization: Bearer <CRON_SECRET>
 *
 * Reparación única de datos heredados: importa a nuestro Blob las imágenes de
 * nominados que aún son enlaces externos (Google Fotos, Imgur…) o data URIs en
 * la BD. Por defecto es un DRY-RUN que solo informa. Paginado por id; se recorre
 * con `scripts/repair-participant-images.mjs`.
 */
export async function POST(req: NextRequest) {
    if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}` || !process.env.CRON_SECRET) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = req.nextUrl.searchParams;
    const dryRun = params.get("dryRun") !== "0";
    const cursor = params.get("cursor") || undefined;
    const limit = Math.min(Math.max(Number(params.get("limit")) || 25, 1), dryRun ? 500 : 50);

    // Candidatas: todo lo que NO es ya un blob propio bajo el prefijo de SU evento
    // (incluye blobs propios de OTRO evento, copiados por CSV antes de este cambio:
    // se re-alojan en el evento que los usa). En dry-run solo se leen los primeros
    // 300 caracteres (los data URIs heredados pueden pesar varios MB).
    const host = ownBlobHost();
    const ownPattern = host ? `https://${host}/events/` : null;
    const rows = await prisma.$queryRaw<{ id: string; eventId: string; imageUrl: string }[]>`
        SELECT "id", "eventId",
               ${dryRun ? Prisma.sql`left("imageUrl", 300)` : Prisma.sql`"imageUrl"`} AS "imageUrl"
        FROM "Participant"
        WHERE "imageUrl" IS NOT NULL AND btrim("imageUrl") <> ''
          AND "id" > ${cursor ?? ""}
          ${ownPattern
            ? Prisma.sql`AND "imageUrl" NOT LIKE (${ownPattern} || "eventId" || '/participants/%')`
            : Prisma.empty}
        ORDER BY "id" ASC
        LIMIT ${limit}
    `;
    const nextCursor = rows.length === limit ? rows[rows.length - 1].id : null;

    const candidates = rows.filter(
        (r) => r.imageUrl && r.imageUrl.trim() && !isOwnBlobUrl(r.imageUrl, participantImagePrefix(r.eventId))
    );

    const byHost: Record<string, number> = {};
    const byKind: Record<string, number> = {};
    const samples: Record<string, string[]> = {};
    for (const c of candidates) {
        const { host: h, kind } = describeImageSource(c.imageUrl as string);
        byHost[h] = (byHost[h] ?? 0) + 1;
        byKind[kind] = (byKind[kind] ?? 0) + 1;
        if (h !== "data-uri") {
            const list = (samples[h] ??= []);
            if (list.length < 3) list.push((c.imageUrl as string).slice(0, 200));
        }
    }

    if (dryRun) {
        return NextResponse.json({ dryRun, scanned: rows.length, candidates: candidates.length, byHost, byKind, samples, nextCursor });
    }

    // No se empiezan importaciones tras 30s y ninguna descarga pasa de 40s (maxDuration 60s).
    // Cada fila se actualiza en cuanto su imagen está lista.
    const deadline = Date.now() + 40_000;
    // Registro para poder deshacer: valor anterior → nuevo (los data URIs no se
    // copian enteros; su contenido ya está re-alojado en la nueva URL).
    const changes: { id: string; eventId: string; from: string; to: string }[] = [];
    const describeFrom = (v: string) =>
        v.startsWith("data:") ? `${v.slice(0, v.indexOf(",") + 1)}… (${v.length} caracteres)` : v;
    const results = await mapWithBudget(
        candidates,
        async (c) => {
            const { url } = await ingestParticipantImage({ url: c.imageUrl as string }, c.eventId, { deadline });
            // Solo si nadie la ha cambiado mientras tanto.
            const res = await prisma.participant.updateMany({
                where: { id: c.id, imageUrl: c.imageUrl },
                data: { imageUrl: url },
            });
            if (res.count > 0) changes.push({ id: c.id, eventId: c.eventId, from: describeFrom(c.imageUrl as string), to: url });
            return res.count;
        },
        { concurrency: 3, budgetMs: 30_000 }
    );

    let migrated = 0;
    const failed: { id: string; eventId: string; host: string; code: string }[] = [];
    let lastHandledId: string | null = null;
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const r = results[i];
        if (r.status === "skipped") break; // se reintenta en la siguiente llamada
        lastHandledId = c.id;
        if (r.status === "fulfilled") {
            migrated += r.value;
        } else {
            const code = r.reason instanceof ImageImportError ? r.reason.code : "UNKNOWN";
            failed.push({ id: c.id, eventId: c.eventId, host: describeImageSource(c.imageUrl as string).host, code });
        }
    }

    // Si se agotó el tiempo, continuar desde el último procesado (no desde el final de la página).
    const anySkipped = results.some((r) => r.status === "skipped");
    // ("" = volver a empezar; el script sigue mientras nextCursor !== null)
    const resumeCursor = anySkipped ? (lastHandledId ?? cursor ?? "") : nextCursor;

    return NextResponse.json({
        dryRun,
        scanned: rows.length,
        candidates: candidates.length,
        migrated,
        failed,
        byHost,
        nextCursor: resumeCursor,
        timedOut: anySkipped,
        changes,
    });
}
