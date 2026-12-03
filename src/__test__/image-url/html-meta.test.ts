import { extractImageFromHtml } from "@/lib/image-url/html-meta";

const base = "https://example.com/post/1";

describe("extractImageFromHtml", () => {
    test("og:image con property antes de content", () => {
        const html = `<html><head><meta property="og:image" content="https://cdn.example.com/a.jpg"></head></html>`;
        expect(extractImageFromHtml(html, base)).toBe("https://cdn.example.com/a.jpg");
    });

    test("og:image con content antes de property y comillas simples", () => {
        const html = `<meta content='https://cdn.example.com/b.png' property='og:image' />`;
        expect(extractImageFromHtml(html, base)).toBe("https://cdn.example.com/b.png");
    });

    test("prefiere og:image:secure_url sobre og:image", () => {
        const html = `<meta property="og:image" content="http://cdn.example.com/c.jpg">
            <meta property="og:image:secure_url" content="https://cdn.example.com/c.jpg">`;
        expect(extractImageFromHtml(html, base)).toBe("https://cdn.example.com/c.jpg");
    });

    test("cae a twitter:image (name=)", () => {
        const html = `<meta name="twitter:image" content="https://cdn.example.com/t.webp">`;
        expect(extractImageFromHtml(html, base)).toBe("https://cdn.example.com/t.webp");
    });

    test("cae a link rel=image_src", () => {
        const html = `<link href="/img/l.jpg" rel="image_src">`;
        expect(extractImageFromHtml(html, base)).toBe("https://example.com/img/l.jpg");
    });

    test("decodifica entidades HTML (&amp;)", () => {
        const html = `<meta property="og:image" content="https://cdn.example.com/x.jpg?a=1&amp;b=2">`;
        expect(extractImageFromHtml(html, base)).toBe("https://cdn.example.com/x.jpg?a=1&b=2");
    });

    test("resuelve URLs relativas contra la base", () => {
        const html = `<meta property="og:image" content="../img/r.jpg">`;
        expect(extractImageFromHtml(html, base)).toBe("https://example.com/img/r.jpg");
    });

    test("Google Fotos real (lh3 con sufijo de tamaño)", () => {
        const html = `<meta property="og:image" content="https://lh3.googleusercontent.com/pw/AP1GczAbc=w600-h315-p-k">`;
        expect(extractImageFromHtml(html, "https://photos.google.com/share/x")).toBe(
            "https://lh3.googleusercontent.com/pw/AP1GczAbc=w600-h315-p-k"
        );
    });

    test("sin meta de imagen → null", () => {
        expect(extractImageFromHtml("<html><head><title>x</title></head></html>", base)).toBeNull();
    });

    test("content vacío o no http(s) → null", () => {
        expect(extractImageFromHtml(`<meta property="og:image" content="">`, base)).toBeNull();
        expect(extractImageFromHtml(`<meta property="og:image" content="javascript:alert(1)">`, base)).toBeNull();
    });
});
