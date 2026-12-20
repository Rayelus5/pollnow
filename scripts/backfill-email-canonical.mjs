// Backfill idempotente de `User.emailCanonical` (email sin alias "+..." y, en Gmail,
// sin puntos). Si varios usuarios comparten buzón, solo el más antiguo recibe el
// valor y el resto se listan para revisión manual en el panel de admin.
//
// Uso: npx dotenv -e .env node scripts/backfill-email-canonical.mjs

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function normalizeEmail(email) {
    const [rawLocal = "", rawDomain = ""] = email.trim().toLowerCase().split("@");
    let local = rawLocal.split("+")[0];
    let domain = rawDomain;
    if (domain === "gmail.com" || domain === "googlemail.com") {
        local = local.replace(/\./g, "");
        domain = "gmail.com";
    }
    return `${local}@${domain}`;
}

const users = await prisma.user.findMany({
    select: { id: true, email: true, emailCanonical: true, createdAt: true },
    orderBy: { createdAt: "asc" },
});

const taken = new Map(users.filter((u) => u.emailCanonical).map((u) => [u.emailCanonical, u]));
let updated = 0;
const collisions = [];

for (const u of users) {
    if (u.emailCanonical) continue;
    const canonical = normalizeEmail(u.email);
    const owner = taken.get(canonical);
    if (owner) {
        collisions.push({ email: u.email, sameMailboxAs: owner.email });
        continue;
    }
    await prisma.user.update({ where: { id: u.id }, data: { emailCanonical: canonical } });
    taken.set(canonical, u);
    updated++;
}

console.log(`Actualizados: ${updated}`);
console.log(`Mismo buzón que otra cuenta (revisar/borrar en admin): ${collisions.length}`);
for (const c of collisions) console.log(`  ${c.email}  ->  ${c.sameMailboxAs}`);

await prisma.$disconnect();
