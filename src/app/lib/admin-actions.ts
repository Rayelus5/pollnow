'use server';

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath, revalidateTag } from "next/cache";
import bcrypt from "bcryptjs";
import { sendSystemNotificationEmail } from "@/lib/mail";
import { buildUnsubscribeUrl } from "@/lib/unsubscribe";
import { collectEventBlobUrls, deleteBlobsBatched } from "@/lib/blob-cleanup";

// Helper para verificar permisos de admin
async function checkAdminPermissions() {
    const session = await auth();
    // @ts-ignore
    const role = session?.user?.role;

    if (!session || (role !== 'ADMIN' && role !== 'MODERATOR')) {
        throw new Error("Acceso denegado: Se requieren permisos de administrador.");
    }
    return session.user;
}


// --- GESTIÓN DE EVENTOS (REVISIÓN) ---

export async function approveEvent(eventId: string) {
    const admin = await checkAdminPermissions();

    const event = await prisma.event.update({
        where: { id: eventId },
        data: {
            status: 'APPROVED',
            isPublic: true, // Al aprobar, se hace público automáticamente
            reviewReason: null // Limpiamos cualquier motivo de rechazo previo
        },
        include: { user: true }
    });

    // Crear notificación para el usuario
    await prisma.notification.create({
        data: {
            userId: event.userId,
            adminUserId: admin.id!,
            message: `✅ Tu evento "${event.title}" ha sido aprobado y publicado en el directorio.`,
            link: `/dashboard/event/${event.id}`,
            isRead: false
        }
    });

    // Enviar correo al propietario del evento (solo si tiene activadas las notificaciones)
    if (event.user.email && event.user.emailNotifications) {
        const unsubUrl = buildUnsubscribeUrl(
            process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
            event.userId,
            "notifications"
        );
        sendSystemNotificationEmail(
            event.user.email,
            `✅ Tu evento "${event.title}" ha sido aprobado y publicado en el directorio.`,
            `/dashboard/event/${event.id}`,
            unsubUrl
        ).catch((err) => console.error("[Mail] Error al enviar notificación de aprobación:", err));
    }

    revalidatePath('/admin/reviews');
    revalidatePath('/polls'); // Actualizar el explorador público
    revalidateTag("events-public", {}); // invalida caché del listado y tags
}

export async function rejectEvent(eventId: string, reason: string) {
    const admin = await checkAdminPermissions();

    const event = await prisma.event.update({
        where: { id: eventId },
        data: {
            status: 'DENIED',
            isPublic: false,
            reviewReason: reason
        },
        include: { user: true }
    });

    // Notificar al usuario con el motivo
    await prisma.notification.create({
        data: {
            userId: event.userId,
            adminUserId: admin.id!,
            message: `⚠️ Tu evento "${event.title}" ha sido rechazado. Motivo: ${reason}`,
            link: `/dashboard/event/${event.id}`,
            isRead: false
        }
    });

    // Enviar correo al propietario del evento (solo si tiene activadas las notificaciones)
    if (event.user.email && event.user.emailNotifications) {
        const unsubUrl = buildUnsubscribeUrl(
            process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
            event.userId,
            "notifications"
        );
        sendSystemNotificationEmail(
            event.user.email,
            `⚠️ Tu evento "${event.title}" ha sido rechazado. Motivo: ${reason}`,
            `/dashboard/event/${event.id}`,
            unsubUrl
        ).catch((err) => console.error("[Mail] Error al enviar notificación de rechazo:", err));
    }

    revalidatePath('/admin/reviews');
}

// --- GESTIÓN DE USUARIOS ---

export async function toggleUserBan(userId: string) {
    await checkAdminPermissions();
    
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return;

    await prisma.user.update({
        where: { id: userId },
        data: { ipBan: !user.ipBan } 
    });
    
    revalidatePath(`/admin/users/${userId}`);
}

export async function changeUserRole(userId: string, newRole: 'USER' | 'ADMIN' | 'MODERATOR') {
    await checkAdminPermissions();

    await prisma.user.update({
        where: { id: userId },
        data: { role: newRole }
    });

    revalidatePath(`/admin/users/${userId}`);
}

export async function deleteUser(userId: string) {
    await checkAdminPermissions();

    // Recoger blobs (dibujos + nominados re-alojados) de TODOS sus eventos antes del cascade
    const blobUrls = await collectEventBlobUrls({ userId });

    // Varias relaciones con User/Event no tienen onDelete: Cascade (Restrict por defecto),
    // así que borramos explícitamente las dependencias antes del usuario.
    try {
        const events = await prisma.event.findMany({ where: { userId }, select: { id: true } });
        const eventIds = events.map((e) => e.id);

        await prisma.$transaction([
            prisma.revenuePayment.deleteMany({ where: { OR: [{ userId }, { eventId: { in: eventIds } }] } }),
            prisma.report.deleteMany({ where: { OR: [{ reporterId: userId }, { eventId: { in: eventIds } }] } }),
            prisma.moderationLog.deleteMany({ where: { adminId: userId } }),
            prisma.moderationLog.updateMany({ where: { eventId: { in: eventIds } }, data: { eventId: null } }),
            prisma.notification.deleteMany({ where: { adminUserId: userId } }),
            prisma.notification.updateMany({ where: { userId }, data: { userId: null } }),
            prisma.collaboratorInvitation.deleteMany({ where: { OR: [{ invitedById: userId }, { invitedUserId: userId }] } }),
            prisma.chatMessage.deleteMany({ where: { senderId: userId } }),
            prisma.supportChat.deleteMany({ where: { userId } }),
            prisma.vote.updateMany({ where: { userId }, data: { userId: null } }),
            prisma.raffle.updateMany({ where: { winnerId: userId }, data: { winnerId: null } }),
            prisma.event.deleteMany({ where: { userId } }),
            prisma.user.delete({ where: { id: userId } }),
        ]);
    } catch (error) {
        console.error("deleteUser failed:", error);
        return { error: "No se pudo eliminar el usuario. Revisa los logs del servidor." };
    }

    // Limpiar los blobs huérfanos (best-effort)
    await deleteBlobsBatched(blobUrls);

    revalidatePath('/admin/users');
}

export async function toggleIpBan(userId: string) {
    await checkAdminPermissions();

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return;

    await prisma.user.update({
        where: { id: userId },
        data: { ipBan: !user.ipBan }
    });

    revalidatePath('/admin/users');
}

export async function markNotificationRead(notificationId: string) {
    const session = await checkAdminPermissions(); // Reutiliza tu helper de seguridad
    
    await prisma.notification.update({
        where: { id: notificationId, adminUserId: session.id },
        data: { isRead: true }
    });
    
    revalidatePath('/admin/notifications');
}

// ─────────────────────────────────────────────
// GESTIÓN AVANZADA DE USUARIOS (PANEL ADMIN)
// ─────────────────────────────────────────────

type AdminUpdateUserPayload = {
    name: string;
    username: string;
    email: string;
    stripePriceId: string | null;
    subscriptionStatus: string;              // "free" | "active"
    subscriptionEndDate: string | null;      // fecha en formato "YYYY-MM-DD" o null
    cancelAtPeriodEnd: boolean;
};

export async function adminUpdateUser(
    userId: string,
    data: AdminUpdateUserPayload
) {
    await checkAdminPermissions();

    const {
        name,
        username,
        email,
        stripePriceId,
        subscriptionStatus,
        subscriptionEndDate,
        cancelAtPeriodEnd,
    } = data;

    // Normalizamos strings
    const safeName = (name || "").trim();
    const safeUsername = (username || "").trim();
    const safeEmail = (email || "").trim();

    if (!safeName || !safeUsername || !safeEmail) {
        return { error: "Nombre, usuario y email son obligatorios." };
    }

    // Validar username único (excluyendo al propio userId)
    const existingUsername = await prisma.user.findFirst({
        where: {
            username: safeUsername,
            NOT: { id: userId },
        },
        select: { id: true },
    });

    if (existingUsername) {
        return { error: "Ese nombre de usuario ya está en uso por otro usuario." };
    }

    // Validar email único
    const existingEmail = await prisma.user.findFirst({
        where: {
            email: safeEmail,
            NOT: { id: userId },
        },
        select: { id: true },
    });

    if (existingEmail) {
        return { error: "Ese email ya está en uso por otro usuario." };
    }

    // Parsear fecha de fin de suscripción
    let subscriptionEnd: Date | null = null;
    if (subscriptionEndDate) {
        const d = new Date(subscriptionEndDate);
        if (!isNaN(d.getTime())) {
            subscriptionEnd = d;
        }
    }

    await prisma.user.update({
        where: { id: userId },
        data: {
            name: safeName,
            username: safeUsername,
            email: safeEmail,
            stripePriceId: stripePriceId || null,
            subscriptionStatus: subscriptionStatus || "free",
            subscriptionEndDate: subscriptionEnd,
            cancelAtPeriodEnd,
        },
    });

    revalidatePath(`/admin/users/${userId}`);
    return { success: true };
}

export async function adminSetUserPassword(userId: string, newPassword: string) {
    await checkAdminPermissions();

    const pwd = (newPassword || "").trim();

    if (pwd.length < 6) {
        return { error: "La nueva contraseña debe tener al menos 6 caracteres." };
    }

    const hash = await bcrypt.hash(pwd, 10);

    await prisma.user.update({
        where: { id: userId },
        data: {
            passwordHash: hash,
        },
    });

    revalidatePath(`/admin/users/${userId}`);
    return { success: true };
}