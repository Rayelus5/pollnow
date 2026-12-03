import { parseEventBlobPath, shouldDeleteBlob, describeImageSource, PARTICIPANT_BLOB_GRACE_MS } from "@/lib/blob-gc-rules";

describe("parseEventBlobPath", () => {
    test("extrae eventId y si es imagen de nominado", () => {
        expect(parseEventBlobPath("events/ev1/participants/a.webp")).toEqual({ eventId: "ev1", isParticipantImage: true });
        expect(parseEventBlobPath("events/ev1/drawings/s1.png")).toEqual({ eventId: "ev1", isParticipantImage: false });
        expect(parseEventBlobPath("otra/cosa.png")).toBeNull();
    });
});

describe("shouldDeleteBlob", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const old = new Date(now - PARTICIPANT_BLOB_GRACE_MS - 1000);
    const fresh = new Date(now - 60_000);

    test("evento inexistente → borrar (cualquier tipo)", () => {
        expect(shouldDeleteBlob({ eventExists: false, isParticipantImage: false, referenced: false, uploadedAt: fresh, now })).toBe(true);
    });

    test("imagen de nominado sin referencia y con más de 72h → borrar", () => {
        expect(shouldDeleteBlob({ eventExists: true, isParticipantImage: true, referenced: false, uploadedAt: old, now })).toBe(true);
    });

    test("imagen de nominado sin referencia pero reciente (form abierto) → conservar", () => {
        expect(shouldDeleteBlob({ eventExists: true, isParticipantImage: true, referenced: false, uploadedAt: fresh, now })).toBe(false);
    });

    test("imagen de nominado referenciada → conservar", () => {
        expect(shouldDeleteBlob({ eventExists: true, isParticipantImage: true, referenced: true, uploadedAt: old, now })).toBe(false);
    });

    test("dibujo de evento existente → conservar", () => {
        expect(shouldDeleteBlob({ eventExists: true, isParticipantImage: false, referenced: false, uploadedAt: old, now })).toBe(false);
    });

    test("la gracia es de 72h", () => {
        expect(PARTICIPANT_BLOB_GRACE_MS).toBe(72 * 60 * 60 * 1000);
    });
});

describe("describeImageSource", () => {
    test("data URI", () => {
        expect(describeImageSource("data:image/png;base64,AAA")).toEqual({ host: "data-uri", kind: "data" });
    });
    test("Google Fotos", () => {
        expect(describeImageSource("https://photos.app.goo.gl/abc")).toEqual({ host: "photos.app.goo.gl", kind: "page" });
    });
    test("Cloudinary consola", () => {
        expect(describeImageSource("https://res-console.cloudinary.com/x/thumbnails/y")).toEqual({
            host: "res-console.cloudinary.com",
            kind: "unsupported",
        });
    });
    test("texto no-URL", () => {
        expect(describeImageSource("hola")).toEqual({ host: "(no-url)", kind: "unsupported" });
    });
});
