import {
    validateParticipantImageForWrite,
    participantImagePrefix,
    staleParticipantBlob,
} from "@/lib/participant-image-rules";

const H = "https://abcdef123.public.blob.vercel-storage.com";
const own = (ev: string, f = "a.webp") => `${H}/events/${ev}/participants/${f}`;

beforeAll(() => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secretoXYZ";
    delete process.env.BLOB_PUBLIC_HOST;
});

describe("participantImagePrefix", () => {
    test("ruta canónica de imágenes de nominados", () => {
        expect(participantImagePrefix("ev1")).toBe("events/ev1/participants/");
    });
});

describe("validateParticipantImageForWrite", () => {
    test("vacío → null (sin imagen)", () => {
        expect(validateParticipantImageForWrite("", "ev1", null)).toEqual({ ok: true, value: null });
        expect(validateParticipantImageForWrite("  ", "ev1", own("ev1"))).toEqual({ ok: true, value: null });
        expect(validateParticipantImageForWrite(null, "ev1", null)).toEqual({ ok: true, value: null });
    });

    test("blob propio bajo el prefijo del evento → ok", () => {
        expect(validateParticipantImageForWrite(own("ev1"), "ev1", null)).toEqual({ ok: true, value: own("ev1") });
    });

    test("valor heredado sin cambios (aunque sea externo) → se respeta", () => {
        const legacy = "https://i.ibb.co/abc/foto.png";
        expect(validateParticipantImageForWrite(legacy, "ev1", legacy)).toEqual({ ok: true, value: legacy });
    });

    test("URL externa nueva → error (debe pasar por el importador)", () => {
        const r = validateParticipantImageForWrite("https://photos.app.goo.gl/abc", "ev1", null);
        expect(r.ok).toBe(false);
    });

    test("data URI nueva → error", () => {
        expect(validateParticipantImageForWrite("data:image/png;base64,AAAA", "ev1", null).ok).toBe(false);
    });

    test("blob propio de OTRO evento → error", () => {
        expect(validateParticipantImageForWrite(own("ev2"), "ev1", null).ok).toBe(false);
    });

    test("blob propio del evento pero fuera de participants/ (p. ej. un dibujo) → error", () => {
        expect(validateParticipantImageForWrite(`${H}/events/ev1/drawings/x.png`, "ev1", null).ok).toBe(false);
    });
});

describe("staleParticipantBlob", () => {
    test("devuelve el blob anterior si era propio del evento y ha cambiado", () => {
        expect(staleParticipantBlob(own("ev1", "old.webp"), own("ev1", "new.webp"), "ev1")).toBe(own("ev1", "old.webp"));
        expect(staleParticipantBlob(own("ev1", "old.webp"), null, "ev1")).toBe(own("ev1", "old.webp"));
    });

    test("no devuelve nada si no ha cambiado, si era externo o de otro evento", () => {
        expect(staleParticipantBlob(own("ev1"), own("ev1"), "ev1")).toBeNull();
        expect(staleParticipantBlob("https://i.imgur.com/x.jpg", own("ev1"), "ev1")).toBeNull();
        expect(staleParticipantBlob(own("ev2"), null, "ev1")).toBeNull();
        expect(staleParticipantBlob(null, own("ev1"), "ev1")).toBeNull();
    });
});
