// Tabla en memoria que imita las consultas de Prisma usadas por blob-cleanup.
type Row = { id: string; eventId: string; imageUrl: string | null };
let participants: Row[] = [];
let drawings: Row[] = [];
const deleted: string[] = [];

function matches(r: Row, where: Record<string, unknown> | undefined): boolean {
    if (!where) return true;
    for (const [k, v] of Object.entries(where)) {
        if (k === "NOT") {
            if (matches(r, v as Record<string, unknown>)) return false;
        } else if (k === "imageUrl" && v && typeof v === "object") {
            const c = v as { in?: string[]; not?: null; startsWith?: string };
            if (c.in && !c.in.includes(r.imageUrl as string)) return false;
            if ("not" in c && c.not === null && r.imageUrl === null) return false;
            if (c.startsWith && !(r.imageUrl ?? "").startsWith(c.startsWith)) return false;
        } else if (k === "eventId") {
            if (v && typeof v === "object" && "in" in (v as object)) {
                if (!(v as { in: string[] }).in.includes(r.eventId)) return false;
            } else if (r.eventId !== v) return false;
        } else if (k === "event") {
            // { event: { userId } } — en los tests el userId "u1" posee ev1 y ev2
            const uid = (v as { userId: unknown }).userId;
            const owned = uid === "u1" ? ["ev1", "ev2"] : [];
            if (!owned.includes(r.eventId)) return false;
        }
    }
    return true;
}

jest.mock("@/lib/prisma", () => ({
    prisma: {
        participant: {
            findMany: async ({ where }: { where?: Record<string, unknown> }) => participants.filter((r) => matches(r, where)),
        },
        drawingSubmission: {
            findMany: async ({ where }: { where?: Record<string, unknown> }) => drawings.filter((r) => matches(r, where)),
        },
    },
}));
jest.mock("@/lib/drawing-storage", () => ({
    deleteDrawing: async (urls: string | string[]) => {
        deleted.push(...(Array.isArray(urls) ? urls : [urls]));
    },
}));

import {
    collectEventBlobUrls,
    deleteParticipantBlobsIfUnreferenced,
    findReferencedImageUrls,
} from "@/lib/blob-cleanup";

const H = "https://abcdef123.public.blob.vercel-storage.com";
const blobA = `${H}/events/evA/participants/a.webp`;

beforeAll(() => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secreto";
    delete process.env.BLOB_PUBLIC_HOST;
});
beforeEach(() => {
    participants = [];
    drawings = [];
    deleted.length = 0;
});

describe("deleteParticipantBlobsIfUnreferenced", () => {
    test("borra el blob si ya nadie lo usa", async () => {
        await deleteParticipantBlobsIfUnreferenced([blobA], "evA");
        expect(deleted).toEqual([blobA]);
    });

    test("NO lo borra si un nominado de OTRO evento lo sigue usando (CSV copiado entre eventos)", async () => {
        participants = [{ id: "pB", eventId: "evB", imageUrl: blobA }];
        await deleteParticipantBlobsIfUnreferenced([blobA], "evA");
        expect(deleted).toEqual([]);
    });
});

describe("findReferencedImageUrls", () => {
    test("devuelve las URLs usadas por cualquier nominado, de cualquier evento", async () => {
        participants = [
            { id: "p1", eventId: "evB", imageUrl: blobA },
            { id: "p2", eventId: "evC", imageUrl: "https://x/y.png" },
        ];
        const set = await findReferencedImageUrls([blobA, `${H}/events/evA/participants/b.webp`]);
        expect([...set]).toEqual([blobA]);
    });
});

describe("collectEventBlobUrls", () => {
    test("al borrar un evento no incluye blobs propios que otro evento (fuera del borrado) aún usa", async () => {
        const own2 = `${H}/events/evA/participants/b.webp`;
        participants = [
            { id: "pA1", eventId: "evA", imageUrl: blobA },
            { id: "pA2", eventId: "evA", imageUrl: own2 },
            { id: "pB", eventId: "evB", imageUrl: blobA }, // evB referencia el blob de evA
        ];
        expect(await collectEventBlobUrls({ eventId: "evA" })).toEqual([own2]);
    });
});
