'use server';

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { getPlanFromUser } from "@/lib/user-plan";
import { collectEventBlobUrls, deleteBlobsBatched, deleteParticipantBlobsIfUnreferenced } from "@/lib/blob-cleanup";
import { validateParticipantImageForWrite } from "@/lib/participant-image-rules";
import { pusherServer, eventChannel, PUSHER_EVENTS } from "@/lib/pusher";

// ─── Helper: verifica acceso colaborador con permiso específico ───────────────

type CollabPermission =
    | "canManageNominees"
    | "canManagePolls"
    | "canEditSettings"
    | "canDeleteEvent"
    | "canRegenerateKey";

async function checkEventAccess(
    eventId: string,
    userId: string,
    permission: CollabPermission
): Promise<boolean> {
    const [event, collab, user] = await Promise.all([
        prisma.event.findUnique({
            where: { id: eventId },
            select: {
                userId: true,
                status: true,
                defaultCanEditSettings: true,
                defaultCanRegenerateKey: true,
                defaultCanDeleteEvent: true,
                defaultCanManageNominees: true,
                defaultCanManagePolls: true,
            },
        }),
        prisma.eventCollaborator.findUnique({
            where: { eventId_userId: { eventId, userId } },
        }),
        prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    ]);
    if (!event) return false;
    // Los administradores y moderadores pueden gestionar cualquier evento (igual que en Gala).
    if (user?.role === "ADMIN" || user?.role === "MODERATOR") return true;

    // Bloqueo de edición: nominados/categorías no se pueden editar mientras el evento
    // esté publicado (APPROVED) o en revisión (PENDING). Hay que volver a borrador
    // desde Ajustes ("Quiero hacer cambios"). No afecta a los admins.
    if (
        (permission === "canManageNominees" || permission === "canManagePolls") &&
        (event.status === "APPROVED" || event.status === "PENDING")
    ) {
        return false;
    }

    if (event.userId === userId) return true;
    if (!collab) return false;

    const defaultMap: Record<CollabPermission, boolean> = {
        canEditSettings: event.defaultCanEditSettings,
        canRegenerateKey: event.defaultCanRegenerateKey,
        canDeleteEvent: event.defaultCanDeleteEvent,
        canManageNominees: event.defaultCanManageNominees,
        canManagePolls: event.defaultCanManagePolls,
    };

    return collab[permission] ?? defaultMap[permission] ?? false;
}

async function triggerDataChanged(eventId: string, triggeredBy: string, dataType: string) {
    try {
        await pusherServer.trigger(eventChannel(eventId), PUSHER_EVENTS.DATA_CHANGED, {
            dataType,
            triggeredBy,
        });
    } catch {
        // no-op: Pusher failures must never break the action
    }
}

// --- EVENTO PRINCIPAL ---

export async function updateEvent(eventId: string, formData: FormData) {
    const session = await auth();
    if (!session?.user) return;

    const title = formData.get('title') as string;
    const description = formData.get('description') as string;
    const galaDateStr = formData.get('galaDate') as string;
    const isPublic = formData.get('isPublic') === 'on';
    const isAnonymousVoting = formData.get('isAnonymousVoting') === 'on';

    let galaDate: Date | null = null;
    if (galaDateStr && galaDateStr !== "") {
        const parsedDate = new Date(galaDateStr);
        if (!isNaN(parsedDate.getTime())) {
            galaDate = parsedDate;
        }
    }

    await prisma.event.update({
        where: { id: eventId, userId: session.user.id },
        data: { title, description, galaDate, isPublic, isAnonymousVoting }
    });

    revalidatePath(`/dashboard/event/${eventId}`);
    if (isPublic) revalidatePath('/polls');
    revalidateTag("events-public", {});
}

export async function deleteEvent(eventId: string, isAdmin: boolean = false) {
    const session = await auth();
    if (!session?.user) return;

    if (isAdmin && session.user.role !== "ADMIN" && session.user.role !== "MODERATOR") {
        return;
    }

    // Recoger las URLs de Blob ANTES de borrar (el cascade elimina las filas)
    const blobUrls = await collectEventBlobUrls({ eventId });

    await prisma.$transaction(async (tx) => {
        await tx.report.deleteMany({ where: { eventId } });
        await tx.moderationLog.updateMany({
            where: { eventId },
            data: { eventId: null },
        });
        if (isAdmin) {
            await tx.event.delete({ where: { id: eventId } });
        } else {
            await tx.event.delete({ where: { id: eventId, userId: session.user.id } });
        }
    });

    // Borrar los blobs huérfanos (best-effort)
    await deleteBlobsBatched(blobUrls);

    revalidateTag("events-public", {});

    if (isAdmin) {
        revalidatePath("/admin/events");
        redirect("/admin/events");
    } else {
        revalidatePath("/dashboard");
        redirect("/dashboard");
    }
}

export async function rotateEventKey(eventId: string) {
    const session = await auth();
    if (!session?.user) return;
    await prisma.event.update({
        where: { id: eventId, userId: session.user.id },
        data: { accessKey: crypto.randomUUID() }
    });
    revalidatePath(`/dashboard/event/${eventId}`);
}

// --- PARTICIPANTES (CON LÍMITE Y SOPORTE COLABORADORES) ---

export type ParticipantActionResult = { ok: true } | { error: string };

export async function createEventParticipant(eventId: string, formData: FormData): Promise<ParticipantActionResult> {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado" };

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManageNominees");
    if (!hasAccess) return { error: "Sin permisos" };

    const name = String(formData.get('name') ?? '').trim();
    if (!name) return { error: "El nombre es obligatorio" };

    // La imagen debe venir ya importada a nuestro Blob (/api/participant-image/import).
    const image = validateParticipantImageForWrite(formData.get('imageUrl') as string | null, eventId, null);
    if (!image.ok) return { error: image.error };

    // Obtener el plan del dueño del evento (no del colaborador) y el conteo
    // de participantes en una sola query con _count.
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: {
            user: true,
            mode: true,
            _count: { select: { participants: true } },
        },
    });
    if (!event) return { error: "Evento no encontrado" };

    const plan = await getPlanFromUser(event.user);

    // En TIERLIST los "nominados" se rigen por tierlistMaxOptions; en GALA por participantsPerEvent.
    const participantLimit =
        event.mode === "TIERLIST" ? plan.limits.tierlistMaxOptions : plan.limits.participantsPerEvent;

    if (event._count.participants >= participantLimit) {
        return { error: `Has alcanzado el límite de ${participantLimit} nominados.` };
    }

    // Orden = al final de la lista (max + 1) para mantener orden estable de inserción.
    const last = await prisma.participant.findFirst({
        where: { eventId },
        orderBy: { order: "desc" },
        select: { order: true },
    });
    const order = (last?.order ?? -1) + 1;

    await prisma.participant.create({ data: { name, imageUrl: image.value, eventId, order } });
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "participants");
    return { ok: true };
}

export async function updateEventParticipant(participantId: string, eventId: string, formData: FormData): Promise<ParticipantActionResult> {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado" };

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManageNominees");
    if (!hasAccess) return { error: "Sin permisos" };

    // El nominado debe pertenecer a ESTE evento (evita editar nominados ajenos).
    const current = await prisma.participant.findFirst({
        where: { id: participantId, eventId },
        select: { imageUrl: true },
    });
    if (!current) return { error: "Nominado no encontrado" };

    const name = String(formData.get('name') ?? '').trim();
    if (!name) return { error: "El nombre es obligatorio" };

    const image = validateParticipantImageForWrite(formData.get('imageUrl') as string | null, eventId, current.imageUrl);
    if (!image.ok) return { error: image.error };

    await prisma.participant.update({ where: { id: participantId, eventId }, data: { name, imageUrl: image.value } });
    if (current.imageUrl !== image.value) {
        await deleteParticipantBlobsIfUnreferenced([current.imageUrl], eventId);
    }
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "participants");
    return { ok: true };
}

export async function deleteEventParticipant(participantId: string, eventId: string): Promise<ParticipantActionResult> {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado" };

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManageNominees");
    if (!hasAccess) return { error: "Sin permisos" };

    const current = await prisma.participant.findFirst({
        where: { id: participantId, eventId },
        select: { imageUrl: true },
    });
    if (!current) return { error: "Nominado no encontrado" };

    await prisma.participant.delete({ where: { id: participantId, eventId } });
    await deleteParticipantBlobsIfUnreferenced([current.imageUrl], eventId);
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "participants");
    return { ok: true };
}

// Reordenar nominados (drag & drop). Recibe los ids con su nuevo `order`.
export async function reorderParticipants(items: { id: string; order: number }[], eventId: string) {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado" };

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManageNominees");
    if (!hasAccess) return { error: "Sin permisos" };

    // updateMany con filtro por eventId: ids de otros eventos no se tocan.
    await prisma.$transaction(
        items.map((it) =>
            prisma.participant.updateMany({
                where: { id: it.id, eventId },
                data: { order: it.order },
            })
        )
    );

    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "participants");
    return { success: true };
}

// Borrado masivo de nominados.
export async function deleteManyParticipants(ids: string[], eventId: string) {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado" };

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManageNominees");
    if (!hasAccess) return { error: "Sin permisos" };

    if (!ids.length) return { deleted: 0 };

    const doomed = await prisma.participant.findMany({
        where: { id: { in: ids }, eventId },
        select: { imageUrl: true },
    });

    const res = await prisma.participant.deleteMany({
        where: { id: { in: ids }, eventId },
    });

    await deleteParticipantBlobsIfUnreferenced(doomed.map((d) => d.imageUrl), eventId);
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "participants");
    return { deleted: res.count };
}

// --- ENCUESTAS (CON LÍMITE Y SOPORTE COLABORADORES) ---

export async function createEventPoll(eventId: string, formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) return;

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManagePolls");
    if (!hasAccess) return;

    const title = formData.get("title") as string;
    const description = formData.get("description") as string;
    const participantIds = formData.getAll("participantIds") as string[];

    const votingType = formData.get("votingType") as
        | "SINGLE"
        | "MULTIPLE"
        | "LIMITED_MULTIPLE";

    const maxOptionsStr = formData.get("maxOptions") as string | null;
    const maxOptionsFromForm = maxOptionsStr ? parseInt(maxOptionsStr, 10) : null;

    if (!title) return;

    // Plan del dueño del evento
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: { userId: true },
    });
    if (!event) return;

    const owner = await prisma.user.findUnique({ where: { id: event.userId } });
    if (!owner) return;
    const plan = await getPlanFromUser(owner);

    const currentPollsCount = await prisma.poll.count({ where: { eventId } });
    if (currentPollsCount >= plan.limits.pollsPerEvent) {
        console.error("Límite de categorías alcanzado");
        return;
    }

    const lastPoll = await prisma.poll.findFirst({
        where: { eventId },
        orderBy: { order: "desc" },
    });
    const newOrder = (lastPoll?.order ?? 0) + 1;
    const optionsCount = participantIds.length;

    await prisma.poll.create({
        data: {
            title,
            description,
            order: newOrder,
            isPublished: true,
            votingType: votingType || "SINGLE",
            maxOptions:
                votingType === "LIMITED_MULTIPLE"
                    ? (maxOptionsFromForm ?? 2)
                    : votingType === "SINGLE"
                        ? 1
                        : optionsCount || 1,
            event: { connect: { id: eventId } },
            options: {
                create: participantIds.map((pId) => ({ participantId: pId })),
            },
        },
    });

    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "polls");
}

export async function updateEventPoll(pollId: string, eventId: string, formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) return;

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManagePolls");
    if (!hasAccess) return;

    const title = formData.get("title") as string;
    const description = formData.get("description") as string;
    const participantIds = formData.getAll("participantIds") as string[];

    const votingType = formData.get("votingType") as
        | "SINGLE"
        | "MULTIPLE"
        | "LIMITED_MULTIPLE";

    const maxOptionsStr = formData.get("maxOptions") as string | null;
    const maxOptionsFromForm = maxOptionsStr ? parseInt(maxOptionsStr, 10) : null;

    const currentOptions = await prisma.option.findMany({ where: { pollId } });
    const optionsCount =
        participantIds.length > 0 ? participantIds.length : currentOptions.length;

    await prisma.poll.update({
        where: { id: pollId },
        data: {
            title,
            description,
            votingType: votingType || "SINGLE",
            maxOptions:
                votingType === "LIMITED_MULTIPLE"
                    ? (maxOptionsFromForm ?? 2)
                    : votingType === "SINGLE"
                        ? 1
                        : optionsCount || 1,
        },
    });

    const toDeleteIds = currentOptions
        .filter((o) => !participantIds.includes(o.participantId))
        .map((o) => o.id);

    const currentIds = currentOptions.map((o) => o.participantId);
    const toCreate = participantIds.filter((pId) => !currentIds.includes(pId));

    // Una sola transacción en lugar de N queries (delete/create por opción)
    await prisma.$transaction([
        prisma.option.deleteMany({ where: { id: { in: toDeleteIds } } }),
        prisma.option.createMany({
            data: toCreate.map((pId) => ({ pollId, participantId: pId })),
            skipDuplicates: true,
        }),
    ]);

    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "polls");
}

export async function deleteEventPoll(pollId: string, eventId: string) {
    const session = await auth();
    if (!session?.user?.id) return;

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManagePolls");
    if (!hasAccess) return;

    await prisma.poll.delete({ where: { id: pollId } });
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "polls");
}

export async function reorderEventPolls(items: { id: string, order: number }[], eventId: string) {
    const session = await auth();
    if (!session?.user?.id) return;

    const hasAccess = await checkEventAccess(eventId, session.user.id, "canManagePolls");
    if (!hasAccess) return;

    await prisma.$transaction(items.map((item) =>
        prisma.poll.update({ where: { id: item.id }, data: { order: item.order } })
    ));
    revalidatePath(`/dashboard/event/${eventId}`);
    await triggerDataChanged(eventId, session.user.id, "polls");
}
