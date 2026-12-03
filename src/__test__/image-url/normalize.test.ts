import { normalizeImageUrl, upgradeResolvedImageUrl, providerLabel } from "@/lib/image-url/normalize";

describe("normalizeImageUrl — entradas básicas", () => {
    test("vacío o solo espacios → empty", () => {
        expect(normalizeImageUrl("")).toEqual({ kind: "empty" });
        expect(normalizeImageUrl("   ")).toEqual({ kind: "empty" });
    });

    test("data URI de imagen → data con su mime", () => {
        expect(normalizeImageUrl("data:image/png;base64,iVBORw0KGgo=")).toEqual({ kind: "data", mime: "image/png" });
    });

    test("data URI que no es imagen → unsupported", () => {
        expect(normalizeImageUrl("data:text/html;base64,PGgxPg==").kind).toBe("unsupported");
    });

    test("texto que no es URL → unsupported", () => {
        expect(normalizeImageUrl("hola que tal").kind).toBe("unsupported");
    });

    test("rutas locales y blob: → unsupported con hint de subir archivo", () => {
        for (const raw of ["C:\\Users\\yo\\foto.jpg", "file:///home/yo/foto.jpg", "blob:https://pollnow.app/1234-abcd"]) {
            const r = normalizeImageUrl(raw);
            expect(r.kind).toBe("unsupported");
            if (r.kind === "unsupported") expect(r.hint).toMatch(/Subir foto/);
        }
    });

    test("http se fuerza a https", () => {
        expect(normalizeImageUrl("http://example.com/a.png")).toMatchObject({ kind: "direct", url: "https://example.com/a.png" });
    });

    test("sin protocolo pero con dominio → se asume https", () => {
        expect(normalizeImageUrl("example.com/a.png")).toMatchObject({ kind: "direct", url: "https://example.com/a.png" });
    });

    test("protocolos no web → unsupported", () => {
        expect(normalizeImageUrl("ftp://example.com/a.png").kind).toBe("unsupported");
        expect(normalizeImageUrl("javascript:alert(1)").kind).toBe("unsupported");
    });
});

describe("normalizeImageUrl — enlaces del issue", () => {
    test("Google Fotos (photos.app.goo.gl) → page a resolver", () => {
        expect(normalizeImageUrl("https://photos.app.goo.gl/Ar6nzKTabc123")).toEqual({
            kind: "page",
            url: "https://photos.app.goo.gl/Ar6nzKTabc123",
            provider: "google-photos",
        });
    });

    test("Google Fotos (photos.google.com/share) → page", () => {
        expect(normalizeImageUrl("https://photos.google.com/share/AF1Qip123?key=abc")).toMatchObject({
            kind: "page",
            provider: "google-photos",
        });
    });

    test("Cloudinary consola → unsupported con hint de URL de entrega", () => {
        const r = normalizeImageUrl(
            "https://res-console.cloudinary.com/ysp9eajr/thumbnails/transform/v1/image/upload/Y19maWxsLGhfMjAw/v1/c2FtcGxl/template_primary"
        );
        expect(r.kind).toBe("unsupported");
        if (r.kind === "unsupported") {
            expect(r.provider).toBe("cloudinary");
            expect(r.hint).toMatch(/res\.cloudinary\.com/);
        }
    });

    test("Cloudinary entrega (res.cloudinary.com) → direct", () => {
        expect(normalizeImageUrl("https://res.cloudinary.com/demo/image/upload/sample.jpg")).toMatchObject({
            kind: "direct",
            provider: "cloudinary",
        });
    });

    test("Imgur página de imagen → i.imgur.com directo con la página como respaldo", () => {
        expect(normalizeImageUrl("https://imgur.com/AbC1234")).toEqual({
            kind: "direct",
            url: "https://i.imgur.com/AbC1234.jpg",
            provider: "imgur",
            fallbacks: ["https://imgur.com/AbC1234"],
        });
    });

    test("Imgur álbum → page", () => {
        expect(normalizeImageUrl("https://imgur.com/a/XyZ9876")).toEqual({
            kind: "page",
            url: "https://imgur.com/a/XyZ9876",
            provider: "imgur",
        });
    });

    test("Imgur gallery con título → page canónica con el id final", () => {
        expect(normalizeImageUrl("https://imgur.com/gallery/mi-gato-gracioso-AbC1234")).toEqual({
            kind: "page",
            url: "https://imgur.com/gallery/AbC1234",
            provider: "imgur",
        });
    });

    test("i.imgur.com .gifv → .gif", () => {
        expect(normalizeImageUrl("https://i.imgur.com/AbC1234.gifv")).toMatchObject({
            kind: "direct",
            url: "https://i.imgur.com/AbC1234.gif",
        });
    });
});

describe("normalizeImageUrl — otros proveedores", () => {
    test("Google Drive /file/d/{id}/view → thumbnail + respaldo usercontent", () => {
        expect(normalizeImageUrl("https://drive.google.com/file/d/1AbCdEfGh_ijk-LMN/view?usp=sharing")).toEqual({
            kind: "direct",
            url: "https://drive.google.com/thumbnail?id=1AbCdEfGh_ijk-LMN&sz=w1600",
            provider: "google-drive",
            fallbacks: ["https://drive.usercontent.google.com/download?id=1AbCdEfGh_ijk-LMN&export=view"],
        });
    });

    test("Google Drive open?id= → mismo tratamiento", () => {
        expect(normalizeImageUrl("https://drive.google.com/open?id=1AbCdEfGh")).toMatchObject({
            kind: "direct",
            url: "https://drive.google.com/thumbnail?id=1AbCdEfGh&sz=w1600",
        });
    });

    test("Dropbox scl → raw=1, conserva rlkey y quita dl", () => {
        const r = normalizeImageUrl("https://www.dropbox.com/scl/fi/abc123/foto.jpg?rlkey=xyz&dl=0");
        expect(r).toMatchObject({ kind: "direct", provider: "dropbox" });
        if (r.kind === "direct") {
            const u = new URL(r.url);
            expect(u.searchParams.get("rlkey")).toBe("xyz");
            expect(u.searchParams.get("raw")).toBe("1");
            expect(u.searchParams.has("dl")).toBe(false);
        }
    });

    test("Google Imágenes (imgres?imgurl=) → extrae la imagen real", () => {
        const raw =
            "https://www.google.com/imgres?imgurl=https%3A%2F%2Fexample.com%2Ffoto.png&tbnid=x&imgrefurl=https%3A%2F%2Fexample.com";
        expect(normalizeImageUrl(raw)).toMatchObject({ kind: "direct", url: "https://example.com/foto.png" });
    });

    test("google.com/url?q= → extrae el destino", () => {
        expect(normalizeImageUrl("https://www.google.com/url?q=https://example.com/foto.webp&sa=D")).toMatchObject({
            kind: "direct",
            url: "https://example.com/foto.webp",
        });
    });

    test("Bing mediaurl → extrae la imagen", () => {
        const raw = "https://www.bing.com/images/search?view=detailV2&mediaurl=https%3A%2F%2Fexample.com%2Fb.jpg";
        expect(normalizeImageUrl(raw)).toMatchObject({ kind: "direct", url: "https://example.com/b.jpg" });
    });

    test("DuckDuckGo iu/?u= → extrae la imagen", () => {
        const raw = "https://external-content.duckduckgo.com/iu/?u=https%3A%2F%2Fexample.com%2Fd.jpg&f=1";
        expect(normalizeImageUrl(raw)).toMatchObject({ kind: "direct", url: "https://example.com/d.jpg" });
    });

    test("pbs.twimg.com → name=large", () => {
        const r = normalizeImageUrl("https://pbs.twimg.com/media/Fabc123?format=jpg&name=small");
        expect(r).toMatchObject({ kind: "direct", provider: "twitter" });
        if (r.kind === "direct") expect(new URL(r.url).searchParams.get("name")).toBe("large");
    });

    test("Discord CDN → direct", () => {
        expect(
            normalizeImageUrl("https://cdn.discordapp.com/attachments/1/2/foto.png?ex=abc&is=def&hm=123")
        ).toMatchObject({ kind: "direct", provider: "discord" });
    });

    test("Instagram y Facebook → unsupported con hint de descargar", () => {
        for (const raw of ["https://www.instagram.com/p/Cxyz/", "https://www.facebook.com/photo/?fbid=1"]) {
            const r = normalizeImageUrl(raw);
            expect(r.kind).toBe("unsupported");
            if (r.kind === "unsupported") expect(r.hint).toMatch(/[Dd]esc[aá]rga/);
        }
    });

    test("URL con extensión de imagen → direct", () => {
        expect(normalizeImageUrl("https://cdn.example.com/x/y/foto.JPEG?v=2")).toMatchObject({
            kind: "direct",
            provider: "web",
        });
    });

    test("URL sin extensión de imagen → page (se intentará og:image)", () => {
        expect(normalizeImageUrl("https://example.com/articulo/123")).toEqual({
            kind: "page",
            url: "https://example.com/articulo/123",
            provider: "web",
        });
    });
});

describe("upgradeResolvedImageUrl", () => {
    test("lh3 de Google Fotos: cambia el sufijo de tamaño recortado por uno grande sin recorte", () => {
        expect(upgradeResolvedImageUrl("https://lh3.googleusercontent.com/pw/AP1GczAbc-def=w600-h315-p-k")).toBe(
            "https://lh3.googleusercontent.com/pw/AP1GczAbc-def=w1600-h1600"
        );
    });

    test("lh3 sin sufijo: lo añade", () => {
        expect(upgradeResolvedImageUrl("https://lh3.googleusercontent.com/pw/AP1GczAbc")).toBe(
            "https://lh3.googleusercontent.com/pw/AP1GczAbc=w1600-h1600"
        );
    });

    test("og:image de imgur: quita ?fb", () => {
        expect(upgradeResolvedImageUrl("https://i.imgur.com/AbC1234.jpeg?fb")).toBe("https://i.imgur.com/AbC1234.jpeg");
    });

    test("otras URLs no se tocan", () => {
        expect(upgradeResolvedImageUrl("https://example.com/a.png?x=1")).toBe("https://example.com/a.png?x=1");
    });
});

describe("providerLabel", () => {
    test("nombres legibles", () => {
        expect(providerLabel("google-photos")).toBe("Google Fotos");
        expect(providerLabel("imgur")).toBe("Imgur");
        expect(providerLabel("web")).toBe("la web");
    });
});
