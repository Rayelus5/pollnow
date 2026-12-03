import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { ingestParticipantImage } from "@/lib/participant-image";
import { deleteParticipantBlobsIfUnreferenced } from "@/lib/blob-cleanup";
import { ImageImportError } from "@/lib/image-url/errors";

export const runtime = "nodejs";
export const maxDuration = 30;

type Params = { params: Promise<{ id: string; participantId: string }> };

// POST /api/dashboard/event/[id]/participants/[participantId]/optimize-image
// Herramienta de admin: recomprime a WebP y re-aloja en Vercel Blob la imagen
// actual de un nominado (venga de base64, de una URL externa o de un blob sin
// optimizar), y borra el blob anterior si ya nadie lo usa. Usada por el botón
// "Optimizar todas las imágenes" en /dashboard/event/[id] (sección Nominados).
// La descarga pasa por el importador común (anti-SSRF, Google Fotos, Imgur…).
export async function POST(_req: Request, { params }: Params) {
    const session = await auth();
    if (!session?.user || session.user.role !== "ADMIN") {
        return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }

    const { id: eventId, participantId } = await params;

    const participant = await prisma.participant.findFirst({ where: { id: participantId, eventId } });
    if (!participant) {
        return NextResponse.json({ error: "Nominado no encontrado" }, { status: 404 });
    }
    if (!participant.imageUrl) {
        return NextResponse.json({ error: "El nominado no tiene imagen" }, { status: 400 });
    }

    try {
        const previous = participant.imageUrl;
        const r = await ingestParticipantImage({ url: previous }, eventId);

        // Solo si nadie la ha cambiado mientras tanto.
        await prisma.participant.updateMany({
            where: { id: participantId, eventId, imageUrl: previous },
            data: { imageUrl: r.url },
        });
        await deleteParticipantBlobsIfUnreferenced([previous], eventId);
        revalidatePath(`/dashboard/event/${eventId}`);

        return NextResponse.json({ url: r.url, originalSize: r.originalBytes, optimizedSize: r.bytes });
    } catch (error) {
        if (error instanceof ImageImportError) {
            return NextResponse.json(error.toJSON(), { status: error.status });
        }
        console.error("[optimize-image]", error);
        return NextResponse.json({ error: "No se pudo optimizar la imagen" }, { status: 500 });
    }
}
