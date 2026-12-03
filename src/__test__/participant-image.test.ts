import sharp from "sharp";
import { ingestParticipantImage } from "@/lib/participant-image";
import { ImageImportError } from "@/lib/image-url/errors";
import type { FetchLike } from "@/lib/image-url/safe-fetch";

let PNG: Buffer;
beforeAll(async () => {
    PNG = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#123456" } }).png().toBuffer();
});

function fakeStore() {
    const saved: { key: string; contentType: string; size: number }[] = [];
    const store = async (key: string, buf: Buffer, contentType: string) => {
        saved.push({ key, contentType, size: buf.length });
        return `https://abcdef123.public.blob.vercel-storage.com/${key}`;
    };
    return { store, saved };
}

describe("ingestParticipantImage", () => {
    test("URL → descarga, procesa a WebP ≤1024 y guarda bajo events/{id}/participants/", async () => {
        const fetch: FetchLike = async () => new Response(new Uint8Array(PNG), { headers: { "content-type": "image/png" } });
        const { store, saved } = fakeStore();
        const r = await ingestParticipantImage({ url: "https://imgur.com/AbC1234" }, "ev1", { fetch, store });

        expect(saved).toHaveLength(1);
        expect(saved[0].key).toMatch(/^events\/ev1\/participants\/[0-9a-f-]{36}\.webp$/);
        expect(saved[0].contentType).toBe("image/webp");
        expect(r).toMatchObject({ provider: "imgur", providerLabel: "Imgur", width: 1024, height: 512 });
        expect(r.url).toBe(`https://abcdef123.public.blob.vercel-storage.com/${saved[0].key}`);
        expect(r.bytes).toBe(saved[0].size);
    });

    test("bytes subidos (archivo) → mismo pipeline, proveedor local", async () => {
        const { store, saved } = fakeStore();
        const r = await ingestParticipantImage({ bytes: PNG }, "ev9", { store });
        expect(saved[0].key.startsWith("events/ev9/participants/")).toBe(true);
        expect(r.provider).toBe("local");
    });

    test("no guarda nada si el contenido no es una imagen", async () => {
        const fetch: FetchLike = async () => new Response("<html>hola</html>", { headers: { "content-type": "text/html" } });
        const { store, saved } = fakeStore();
        await expect(ingestParticipantImage({ url: "https://example.com/x.png" }, "ev1", { fetch, store })).rejects.toBeInstanceOf(
            ImageImportError
        );
        expect(saved).toHaveLength(0);
    });

    test("respeta el deadline del llamador (CSV/reparación) → TIMEOUT y no guarda", async () => {
        const fetch: FetchLike = async () => new Response(new Uint8Array(PNG), { headers: { "content-type": "image/png" } });
        const { store, saved } = fakeStore();
        await expect(
            ingestParticipantImage({ url: "https://imgur.com/AbC1234" }, "ev1", { fetch, store, deadline: Date.now() - 1 })
        ).rejects.toMatchObject({ code: "TIMEOUT" });
        expect(saved).toHaveLength(0);
    });

    test("fallo del almacenamiento → STORAGE_ERROR", async () => {
        const store = async () => {
            throw new Error("blob down");
        };
        await expect(ingestParticipantImage({ bytes: PNG }, "ev1", { store })).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    });

    test("eventId con caracteres raros → BAD_REQUEST (no se usa en la key)", async () => {
        const { store, saved } = fakeStore();
        await expect(ingestParticipantImage({ bytes: PNG }, "../ev2", { store })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(saved).toHaveLength(0);
    });
});
