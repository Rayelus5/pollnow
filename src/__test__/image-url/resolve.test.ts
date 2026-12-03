import { fetchRemoteImage } from "@/lib/image-url/resolve";
import { ImageImportError } from "@/lib/image-url/errors";
import type { FetchLike } from "@/lib/image-url/safe-fetch";

async function expectCode(p: Promise<unknown>, code: string) {
    await expect(p).rejects.toBeInstanceOf(ImageImportError);
    await expect(p).rejects.toMatchObject({ code });
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function fakeFetch(routes: Record<string, () => Response>) {
    const calls: string[] = [];
    const impl: FetchLike = async (url) => {
        calls.push(String(url));
        const r = routes[String(url)];
        return r ? r() : new Response("not found", { status: 404 });
    };
    return { impl, calls };
}
const image = () => () => new Response(PNG, { headers: { "content-type": "image/png" } });
const html = (body: string) => () => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
const redirect = (to: string) => () => new Response(null, { status: 302, headers: { location: to } });
const og = (url: string) => `<html><head><meta property="og:image" content="${url}"></head></html>`;

describe("fetchRemoteImage", () => {
    test("Google Fotos: sigue la página, toma og:image y pide la versión grande", async () => {
        const { impl, calls } = fakeFetch({
            "https://photos.app.goo.gl/Abc": redirect("https://photos.google.com/share/XYZ?key=k"),
            "https://photos.google.com/share/XYZ?key=k": html(og("https://lh3.googleusercontent.com/pw/AP1G=w600-h315-p-k")),
            "https://lh3.googleusercontent.com/pw/AP1G=w1600-h1600": image(),
        });
        const r = await fetchRemoteImage("https://photos.app.goo.gl/Abc", { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
        expect(r.provider).toBe("google-photos");
        expect(calls.at(-1)).toBe("https://lh3.googleusercontent.com/pw/AP1G=w1600-h1600");
    });

    test("si la versión grande falla, usa el og:image original", async () => {
        const { impl } = fakeFetch({
            "https://photos.app.goo.gl/Abc": html(og("https://lh3.googleusercontent.com/pw/AP1G=w600-h315-p-k")),
            "https://lh3.googleusercontent.com/pw/AP1G=w600-h315-p-k": image(),
        });
        const r = await fetchRemoteImage("https://photos.app.goo.gl/Abc", { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
    });

    test("Google privado (redirige al login) → NEEDS_SHARING", async () => {
        const { impl } = fakeFetch({
            "https://photos.app.goo.gl/Priv": redirect("https://accounts.google.com/ServiceLogin?continue=x"),
            "https://accounts.google.com/ServiceLogin?continue=x": html("<html>login</html>"),
        });
        await expectCode(fetchRemoteImage("https://photos.app.goo.gl/Priv", { fetch: impl }), "NEEDS_SHARING");
    });

    test("Imgur página → i.imgur.com directo", async () => {
        const { impl, calls } = fakeFetch({ "https://i.imgur.com/AbC1234.jpg": image() });
        const r = await fetchRemoteImage("https://imgur.com/AbC1234", { fetch: impl });
        expect(r.provider).toBe("imgur");
        expect(calls).toEqual(["https://i.imgur.com/AbC1234.jpg"]);
    });

    test("Imgur borrada (removed.png) → NO_IMAGE_FOUND", async () => {
        const { impl } = fakeFetch({
            "https://i.imgur.com/Gone123.jpg": redirect("https://i.imgur.com/removed.png"),
            "https://i.imgur.com/removed.png": image(),
        });
        await expectCode(fetchRemoteImage("https://imgur.com/Gone123", { fetch: impl }), "NO_IMAGE_FOUND");
    });

    test("Drive: si la miniatura falla, prueba el enlace de descarga", async () => {
        const { impl, calls } = fakeFetch({
            "https://drive.usercontent.google.com/download?id=F1&export=view": image(),
        });
        const r = await fetchRemoteImage("https://drive.google.com/file/d/F1/view", { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
        expect(calls).toHaveLength(2);
    });

    test("Cloudinary consola → UNSUPPORTED_SOURCE con pista y sin descargar nada", async () => {
        const { impl, calls } = fakeFetch({});
        const p = fetchRemoteImage("https://res-console.cloudinary.com/x/thumbnails/transform/v1/image/upload/abc", { fetch: impl });
        await expectCode(p, "UNSUPPORTED_SOURCE");
        await expect(p).rejects.toMatchObject({ hint: expect.stringMatching(/res\.cloudinary\.com/) });
        expect(calls).toHaveLength(0);
    });

    test("página sin og:image → NO_IMAGE_FOUND", async () => {
        const { impl } = fakeFetch({ "https://example.com/post": html("<html><head><title>x</title></head></html>") });
        await expectCode(fetchRemoteImage("https://example.com/post", { fetch: impl }), "NO_IMAGE_FOUND");
    });

    test("enlace 'directo' que en realidad devuelve HTML con og:image → lo sigue", async () => {
        const { impl } = fakeFetch({
            "https://example.com/foto.jpg": html(og("https://cdn.example.com/real.png")),
            "https://cdn.example.com/real.png": image(),
        });
        const r = await fetchRemoteImage("https://example.com/foto.jpg", { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
    });

    test("og:image que apunta a otra página HTML → NO_IMAGE_FOUND (un solo salto)", async () => {
        const { impl } = fakeFetch({
            "https://example.com/a": html(og("https://example.com/b")),
            "https://example.com/b": html(og("https://example.com/c.png")),
        });
        await expectCode(fetchRemoteImage("https://example.com/a", { fetch: impl }), "NO_IMAGE_FOUND");
    });

    test("og:image en http:// se pide por https (no es 'destino no permitido')", async () => {
        const { impl, calls } = fakeFetch({
            "https://blog.example/post": html(og("http://cdn.example.com/a.png")),
            "https://cdn.example.com/a.png": image(),
        });
        const r = await fetchRemoteImage("https://blog.example/post", { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
        expect(calls.at(-1)).toBe("https://cdn.example.com/a.png");
    });

    test("deadline ya vencido → TIMEOUT sin descargar nada", async () => {
        const { impl, calls } = fakeFetch({ "https://i.imgur.com/AbC1234.jpg": image() });
        await expectCode(fetchRemoteImage("https://imgur.com/AbC1234", { fetch: impl, deadline: Date.now() - 1 }), "TIMEOUT");
        expect(calls).toHaveLength(0);
    });

    test("data URI → se decodifica sin red", async () => {
        const { impl, calls } = fakeFetch({});
        const r = await fetchRemoteImage(`data:image/png;base64,${PNG.toString("base64")}`, { fetch: impl });
        expect(r.buf.equals(PNG)).toBe(true);
        expect(r.provider).toBe("local");
        expect(calls).toHaveLength(0);
    });

    test("vacío → BAD_REQUEST", async () => {
        await expectCode(fetchRemoteImage("  ", { fetch: fakeFetch({}).impl }), "BAD_REQUEST");
    });
});
