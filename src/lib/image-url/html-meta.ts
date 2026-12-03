// src/lib/image-url/html-meta.ts
//
// Extrae la imagen principal de una página HTML (Google Fotos, álbumes de
// Imgur, Pinterest, artículos…) leyendo sus metadatos para redes sociales.
// Parser mínimo por regex: solo miramos etiquetas <meta>/<link> sueltas.

const PRIORITY = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"];

function decodeEntities(s: string): string {
    return s
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function attrs(tag: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    return out;
}

function toAbsoluteHttp(value: string, baseUrl: string): string | null {
    const v = value.trim();
    if (!v) return null;
    try {
        const u = new URL(v, baseUrl);
        return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
    } catch {
        return null;
    }
}

/** Devuelve la URL absoluta de la imagen principal de la página, o null. */
export function extractImageFromHtml(html: string, baseUrl: string): string | null {
    const found = new Map<string, string>();

    for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
        const a = attrs(tag);
        const key = (a.property ?? a.name ?? a.itemprop ?? "").toLowerCase();
        if (!key || !a.content) continue;
        if (!found.has(key)) found.set(key, a.content);
    }

    for (const key of PRIORITY) {
        const v = found.get(key);
        const abs = v ? toAbsoluteHttp(v, baseUrl) : null;
        if (abs) return abs;
    }

    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
        const a = attrs(tag);
        if ((a.rel ?? "").toLowerCase().split(/\s+/).includes("image_src") && a.href) {
            const abs = toAbsoluteHttp(a.href, baseUrl);
            if (abs) return abs;
        }
    }

    return null;
}
