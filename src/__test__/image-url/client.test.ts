import { requestImageImport } from "@/lib/image-url/client";

const realFetch = global.fetch;
afterEach(() => {
    global.fetch = realFetch;
});

function mockFetch(res: Response | { throws: unknown }) {
    const calls: { url: string; init?: RequestInit }[] = [];
    global.fetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if ("throws" in res) throw res.throws;
        return res;
    }) as typeof fetch;
    return calls;
}

describe("requestImageImport", () => {
    test("URL → POST JSON y devuelve los datos", async () => {
        const calls = mockFetch(
            new Response(JSON.stringify({ url: "https://b/x.webp", providerLabel: "Imgur" }), { status: 200 })
        );
        const r = await requestImageImport("ev1", { url: "https://imgur.com/a" });
        expect(r).toEqual({ ok: true, data: { url: "https://b/x.webp", providerLabel: "Imgur" } });
        expect(calls[0].url).toBe("/api/participant-image/import");
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({ eventId: "ev1", url: "https://imgur.com/a" });
    });

    test("archivo → multipart con eventId y file", async () => {
        const calls = mockFetch(new Response(JSON.stringify({ url: "https://b/y.webp" }), { status: 200 }));
        await requestImageImport("ev1", { file: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }) });
        const body = calls[0].init?.body as FormData;
        expect(body).toBeInstanceOf(FormData);
        expect(body.get("eventId")).toBe("ev1");
        expect(body.get("file")).toBeInstanceOf(Blob);
    });

    test("error del servidor con pista → ok:false con error y hint", async () => {
        mockFetch(
            new Response(JSON.stringify({ error: "La imagen es privada.", code: "NEEDS_SHARING", hint: "Compártela" }), { status: 422 })
        );
        expect(await requestImageImport("ev1", { url: "x" })).toEqual({
            ok: false,
            error: { error: "La imagen es privada.", code: "NEEDS_SHARING", hint: "Compártela" },
        });
    });

    test("respuesta no-JSON (p. ej. 413 de la plataforma) → mensaje genérico según estado", async () => {
        mockFetch(new Response("<html>Request Entity Too Large</html>", { status: 413 }));
        const r = await requestImageImport("ev1", { url: "x" });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.error).toMatch(/demasiado grande/i);
    });

    test("fallo de red → ok:false", async () => {
        mockFetch({ throws: new TypeError("Failed to fetch") });
        const r = await requestImageImport("ev1", { url: "x" });
        expect(r.ok).toBe(false);
    });

    test("abort → se propaga (el llamador lo ignora)", async () => {
        const abort = new DOMException("aborted", "AbortError");
        mockFetch({ throws: abort });
        await expect(requestImageImport("ev1", { url: "x" })).rejects.toBe(abort);
    });
});
