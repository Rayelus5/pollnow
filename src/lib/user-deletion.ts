import { prisma } from "@/lib/prisma";

// Borra usuarios y sus dependencias. Varias relaciones con User/Event no tienen
// onDelete: Cascade (Restrict por defecto), así que se limpian explícitamente.
export async function deleteUsersWithDependencies(userIds: string[]) {
    if (userIds.length === 0) return;
    const events = await prisma.event.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
    const eventIds = events.map((e) => e.id);
    const ids = { in: userIds };

    await prisma.$transaction([
        prisma.revenuePayment.deleteMany({ where: { OR: [{ userId: ids }, { eventId: { in: eventIds } }] } }),
        prisma.report.deleteMany({ where: { OR: [{ reporterId: ids }, { eventId: { in: eventIds } }] } }),
        prisma.moderationLog.deleteMany({ where: { adminId: ids } }),
        prisma.moderationLog.updateMany({ where: { eventId: { in: eventIds } }, data: { eventId: null } }),
        prisma.notification.deleteMany({ where: { adminUserId: ids } }),
        prisma.notification.updateMany({ where: { userId: ids }, data: { userId: null } }),
        prisma.collaboratorInvitation.deleteMany({ where: { OR: [{ invitedById: ids }, { invitedUserId: ids }] } }),
        prisma.chatMessage.deleteMany({ where: { senderId: ids } }),
        prisma.supportChat.deleteMany({ where: { userId: ids } }),
        prisma.vote.updateMany({ where: { userId: ids }, data: { userId: null } }),
        prisma.raffle.updateMany({ where: { winnerId: ids }, data: { winnerId: null } }),
        prisma.event.deleteMany({ where: { userId: ids } }),
        prisma.user.deleteMany({ where: { id: ids } }),
    ]);
}
