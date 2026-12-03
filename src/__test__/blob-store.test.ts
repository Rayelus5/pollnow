import { ownBlobHost, isOwnBlobUrl, ownEventBlobUrls } from "@/lib/blob-store";

const OLD = { ...process.env };
afterEach(() => {
    process.env = { ...OLD };
});

describe("ownBlobHost", () => {
    test("deriva el host público del store a partir del token (minúsculas)", () => {
        process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secretoXYZ";
        delete process.env.BLOB_PUBLIC_HOST;
        expect(ownBlobHost()).toBe("abcdef123.public.blob.vercel-storage.com");
    });

    test("BLOB_PUBLIC_HOST tiene prioridad", () => {
        process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secretoXYZ";
        process.env.BLOB_PUBLIC_HOST = "Custom.Public.Blob.Vercel-Storage.com";
        expect(ownBlobHost()).toBe("custom.public.blob.vercel-storage.com");
    });

    test("BLOB_PUBLIC_HOST con esquema o barra final se normaliza", () => {
        process.env.BLOB_PUBLIC_HOST = "https://Abc.public.blob.vercel-storage.com/";
        expect(ownBlobHost()).toBe("abc.public.blob.vercel-storage.com");
    });

    test("sin token RW pero con BLOB_STORE_ID (OIDC) → host derivado del store id", () => {
        delete process.env.BLOB_READ_WRITE_TOKEN;
        delete process.env.BLOB_PUBLIC_HOST;
        process.env.BLOB_STORE_ID = "store_XyZ789";
        expect(ownBlobHost()).toBe("xyz789.public.blob.vercel-storage.com");
    });

    test("sin token ni override → null", () => {
        delete process.env.BLOB_READ_WRITE_TOKEN;
        delete process.env.BLOB_PUBLIC_HOST;
        expect(ownBlobHost()).toBeNull();
    });
});

describe("isOwnBlobUrl", () => {
    beforeEach(() => {
        process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secretoXYZ";
        delete process.env.BLOB_PUBLIC_HOST;
    });

    const own = "https://abcdef123.public.blob.vercel-storage.com/events/ev1/participants/a.webp";

    test("URL de nuestro store → true", () => {
        expect(isOwnBlobUrl(own)).toBe(true);
    });

    test("URL de OTRO store de Vercel Blob → false", () => {
        expect(isOwnBlobUrl("https://otrostore.public.blob.vercel-storage.com/events/ev1/participants/a.webp")).toBe(false);
    });

    test("host que solo CONTIENE el dominio (truco) → false", () => {
        expect(isOwnBlobUrl("https://evil.com/.blob.vercel-storage.com/x.png")).toBe(false);
        expect(isOwnBlobUrl("https://abcdef123.public.blob.vercel-storage.com.evil.com/x.png")).toBe(false);
    });

    test("con prefijo: exige que el path empiece por él", () => {
        expect(isOwnBlobUrl(own, "events/ev1/participants/")).toBe(true);
        expect(isOwnBlobUrl(own, "events/ev2/")).toBe(false);
    });

    test("prefijo no se puede saltar con ../", () => {
        expect(
            isOwnBlobUrl("https://abcdef123.public.blob.vercel-storage.com/events/ev1/../ev2/drawings/x.png", "events/ev1/")
        ).toBe(false);
    });

    test("valores vacíos, data URIs o http → false", () => {
        expect(isOwnBlobUrl(null)).toBe(false);
        expect(isOwnBlobUrl("")).toBe(false);
        expect(isOwnBlobUrl("data:image/png;base64,AAA")).toBe(false);
        expect(isOwnBlobUrl("http://abcdef123.public.blob.vercel-storage.com/events/ev1/a.png")).toBe(false);
    });

    test("sin token (dev): acepta cualquier *.public.blob.vercel-storage.com", () => {
        delete process.env.BLOB_READ_WRITE_TOKEN;
        expect(isOwnBlobUrl("https://loquesea.public.blob.vercel-storage.com/events/ev1/a.png", "events/ev1/")).toBe(true);
        expect(isOwnBlobUrl("https://evil.com/x.public.blob.vercel-storage.com/a.png")).toBe(false);
    });
});

describe("ownEventBlobUrls", () => {
    beforeEach(() => {
        process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secretoXYZ";
        delete process.env.BLOB_PUBLIC_HOST;
    });
    const H = "https://abcdef123.public.blob.vercel-storage.com";

    test("solo devuelve blobs propios bajo el prefijo del evento de cada fila", () => {
        const rows = [
            { eventId: "ev1", imageUrl: `${H}/events/ev1/participants/a.webp` }, // ok
            { eventId: "ev1", imageUrl: `${H}/events/ev2/drawings/victima.png` }, // de otro evento → NO
            { eventId: "ev1", imageUrl: "https://i.imgur.com/x.jpg" }, // externo → NO
            { eventId: "ev1", imageUrl: null },
            { eventId: "ev2", imageUrl: `${H}/events/ev2/drawings/d.png` }, // ok
        ];
        expect(ownEventBlobUrls(rows)).toEqual([`${H}/events/ev1/participants/a.webp`, `${H}/events/ev2/drawings/d.png`]);
    });
});
