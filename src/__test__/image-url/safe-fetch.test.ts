import { safeFetch, type FetchLike } from "@/lib/image-url/safe-fetch";
import { ImageImportError } from "@/lib/image-url/errors";

async function expectCode(p: Promise<unknown>, code: string) {
    await expect(p).rejects.toBeInstanceOf(ImageImportError);
    await expect(p).rejects.toMatchObject({ code });
}

/** fetch falso: mapa url → Response (o función). Registra las URLs pedidas. */
function fakeFetch(routes: Record<string, () => Response>) {
    const calls: string[] = [];
    const impl: FetchLike = async (url) => {
        const key = String(url);
        calls.push(key);
        const r = routes[key];
        if (!r) return new Response("not found", { status: 404 });
        return r();
    };
    return { impl, calls };
}

const img = (bytes: number, type = "image/png") => () =>
    new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type } });
const redirect = (to: string, status = 302) => () => new Response(null, { status, headers: { location: to } });

const opts = { accept: "image/*", maxBytes: 1000, timeoutMs: 2000 };

describe("safeFetch — validación previa (sin red)", () => {
    test.each([
        "http://example.com/a.png",
        "https://127.0.0.1/a.png",
        "https://10.0.0.1/a.png",
        "https://[::1]/a.png",
        "https://169.254.169.254/latest/meta-data",
        "https://example.com:8443/a.png",
        "https://user:pass@example.com/a.png",
    ])("bloquea %s", async (url) => {
        const { impl, calls } = fakeFetch({});
        await expectCode(safeFetch(url, opts, impl), "BLOCKED_DESTINATION");
        expect(calls).toHaveLength(0);
    });
});

describe("safeFetch — redirecciones", () => {
    test("sigue redirecciones y devuelve la URL final", async () => {
        const { impl } = fakeFetch({
            "https://a.example/x": redirect("https://b.example/y"),
            "https://b.example/y": redirect("/z", 301),
            "https://b.example/z": img(10),
        });
        const r = await safeFetch("https://a.example/x", opts, impl);
        expect(r.finalUrl).toBe("https://b.example/z");
        expect(r.contentType).toBe("image/png");
        expect(r.body.length).toBe(10);
    });

    test("re-valida cada salto: redirección a IP privada → BLOCKED", async () => {
        const { impl, calls } = fakeFetch({ "https://a.example/x": redirect("https://192.168.1.1/admin") });
        await expectCode(safeFetch("https://a.example/x", opts, impl), "BLOCKED_DESTINATION");
        expect(calls).toEqual(["https://a.example/x"]);
    });

    test("redirección a http se sube a https", async () => {
        const { impl } = fakeFetch({
            "https://a.example/x": redirect("http://b.example/y"),
            "https://b.example/y": img(5),
        });
        expect((await safeFetch("https://a.example/x", opts, impl)).finalUrl).toBe("https://b.example/y");
    });

    test("más de 5 redirecciones → UPSTREAM_ERROR", async () => {
        const routes: Record<string, () => Response> = {};
        for (let i = 0; i < 10; i++) routes[`https://a.example/${i}`] = redirect(`https://a.example/${i + 1}`);
        const { impl } = fakeFetch(routes);
        await expectCode(safeFetch("https://a.example/0", opts, impl), "UPSTREAM_ERROR");
    });
});

describe("safeFetch — respuesta", () => {
    test("HTTP 404 → UPSTREAM_ERROR", async () => {
        const { impl } = fakeFetch({});
        await expectCode(safeFetch("https://a.example/nope", opts, impl), "UPSTREAM_ERROR");
    });

    test("imagen mayor que maxBytes → TOO_LARGE", async () => {
        const { impl } = fakeFetch({ "https://a.example/big": img(5000) });
        await expectCode(safeFetch("https://a.example/big", opts, impl), "TOO_LARGE");
    });

    test("HTML mayor que maxHtmlBytes se trunca (no es error)", async () => {
        const html = "<html>" + "x".repeat(5000);
        const { impl } = fakeFetch({
            "https://a.example/page": () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
        });
        const r = await safeFetch("https://a.example/page", { ...opts, maxHtmlBytes: 100 }, impl);
        expect(r.contentType).toBe("text/html");
        expect(r.body.length).toBe(100);
    });

    test("envía el Accept pedido y un User-Agent de navegador", async () => {
        let seen: Headers | undefined;
        const impl: FetchLike = async (_url, init) => {
            seen = new Headers(init?.headers);
            return img(1)();
        };
        await safeFetch("https://a.example/x", opts, impl);
        expect(seen?.get("accept")).toBe("image/*");
        expect(seen?.get("user-agent")).toMatch(/Mozilla/);
    });

    test("reintenta una vez tras un reset de conexión transitorio", async () => {
        let n = 0;
        const impl: FetchLike = async () => {
            n++;
            if (n === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
            return img(3)();
        };
        const r = await safeFetch("https://a.example/x", opts, impl);
        expect(r.body.length).toBe(3);
        expect(n).toBe(2);
    });

    test("si el reset se repite → UPSTREAM_ERROR (sin bucle)", async () => {
        let n = 0;
        const impl: FetchLike = async () => {
            n++;
            throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        };
        await expectCode(safeFetch("https://a.example/x", opts, impl), "UPSTREAM_ERROR");
        expect(n).toBe(2);
    });

    test("timeout del fetch → TIMEOUT", async () => {
        const impl: FetchLike = async (_url, init) =>
            new Promise((_, reject) => {
                init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
            });
        await expectCode(safeFetch("https://a.example/slow", { ...opts, timeoutMs: 50 }, impl), "TIMEOUT");
    });
});

describe("safeFetch — agente real (anti DNS → IP privada)", () => {
    test("https://localhost resuelve a loopback → BLOCKED_DESTINATION", async () => {
        await expectCode(safeFetch("https://localhost/x.png", opts), "BLOCKED_DESTINATION");
    });
});
