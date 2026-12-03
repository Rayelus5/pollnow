// src/lib/image-url/normalize.ts
//
// Normalización PURA (isomórfica, sin red) de lo que un usuario pega como
// "imagen" de un nominado. Convierte enlaces conocidos a su forma directa,
// marca las páginas que hay que resolver (og:image) en servidor y rechaza con
// una pista útil los enlaces que nunca van a funcionar (privados, locales…).
//
// La descarga real y el re-alojado ocurren en `src/lib/participant-image.ts`.

export type ImageProvider =
    | "imgur"
    | "google-photos"
    | "google"
    | "google-drive"
    | "dropbox"
    | "cloudinary"
    | "discord"
    | "twitter"
    | "pinterest"
    | "pexels"
    | "wikimedia"
    | "instagram"
    | "facebook"
    | "local"
    | "web";

export type NormalizedImageUrl =
    | { kind: "empty" }
    | { kind: "data"; mime: string }
    | { kind: "direct"; url: string; provider: ImageProvider; fallbacks?: string[] }
    | { kind: "page"; url: string; provider: ImageProvider }
    | { kind: "unsupported"; provider: ImageProvider; hint: string };

const LABELS: Record<ImageProvider, string> = {
    imgur: "Imgur",
    "google-photos": "Google Fotos",
    google: "Google",
    "google-drive": "Google Drive",
    dropbox: "Dropbox",
    cloudinary: "Cloudinary",
    discord: "Discord",
    twitter: "X / Twitter",
    pinterest: "Pinterest",
    pexels: "Pexels",
    wikimedia: "Wikimedia",
    instagram: "Instagram",
    facebook: "Facebook",
    local: "tu dispositivo",
    web: "la web",
};

export function providerLabel(p: ImageProvider): string {
    return LABELS[p] ?? "la web";
}

const HINT_UPLOAD = "Es un archivo de tu dispositivo: súbelo con «Subir foto».";
const HINT_DOWNLOAD = "Esta red social no permite enlazar sus fotos. Descárgala y súbela con «Subir foto».";
const HINT_CLOUDINARY =
    "Es un enlace privado de la consola de Cloudinary. Copia la URL de entrega (res.cloudinary.com/…) o descarga la imagen y súbela.";
const HINT_INVALID = "No parece un enlace válido. Pega la dirección de la imagen (https://…) o súbela con «Subir foto».";

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const DATA_IMAGE = /^data:(image\/[a-z0-9.+-]+);base64,/i;

function hostIs(host: string, domain: string): boolean {
    return host === domain || host.endsWith(`.${domain}`);
}

function unsupported(provider: ImageProvider, hint: string): NormalizedImageUrl {
    return { kind: "unsupported", provider, hint };
}

/** Si la URL es un "envoltorio" de buscador/redirector, devuelve la URL real que contiene. */
function unwrap(u: URL): string | null {
    const host = u.hostname.toLowerCase();
    const p = u.searchParams;
    if (/(^|\.)google\.[a-z.]+$/.test(host)) {
        if (u.pathname === "/imgres") return p.get("imgurl");
        if (u.pathname === "/url") return p.get("q") ?? p.get("url");
    }
    if (hostIs(host, "bing.com") && u.pathname.startsWith("/images/")) return p.get("mediaurl");
    if (hostIs(host, "duckduckgo.com") && u.pathname.startsWith("/iu")) return p.get("u");
    return null;
}

function parseLoose(raw: string): URL | null {
    try {
        return new URL(raw);
    } catch {
        // "imgur.com/abc" → asumir https si parece un dominio
        if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(raw)) {
            try {
                return new URL(`https://${raw}`);
            } catch {
                return null;
            }
        }
        return null;
    }
}

export function normalizeImageUrl(input: string, depth = 0): NormalizedImageUrl {
    const raw = (input ?? "").trim();
    if (!raw) return { kind: "empty" };

    const dataMatch = raw.match(DATA_IMAGE);
    if (dataMatch) return { kind: "data", mime: dataMatch[1].toLowerCase() };
    if (/^data:/i.test(raw)) return unsupported("local", HINT_UPLOAD);

    if (/^[a-z]:[\\/]/i.test(raw) || /^(file|blob|content):/i.test(raw)) return unsupported("local", HINT_UPLOAD);

    const u = parseLoose(raw);
    if (!u) return unsupported("web", HINT_INVALID);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") return unsupported("web", HINT_INVALID);

    const inner = depth < 2 ? unwrap(u) : null;
    if (inner) return normalizeImageUrl(inner, depth + 1);

    const host = u.hostname.toLowerCase();
    const path = u.pathname;

    // ── Imgur ──
    if (host === "i.imgur.com") {
        if (/\.gifv$/i.test(path)) u.pathname = path.replace(/\.gifv$/i, ".gif");
        return { kind: "direct", url: u.toString(), provider: "imgur" };
    }
    if (hostIs(host, "imgur.com")) {
        const album = path.match(/^\/a\/([A-Za-z0-9]+)/);
        if (album) return { kind: "page", url: `https://imgur.com/a/${album[1]}`, provider: "imgur" };
        const gallery = path.match(/^\/(?:gallery|t\/[^/]+)\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/);
        if (gallery) return { kind: "page", url: `https://imgur.com/gallery/${gallery[1]}`, provider: "imgur" };
        const single = path.match(/^\/([A-Za-z0-9]{5,10})(?:\.[a-z]+)?\/?$/);
        if (single) {
            return {
                kind: "direct",
                url: `https://i.imgur.com/${single[1]}.jpg`,
                provider: "imgur",
                fallbacks: [`https://imgur.com/${single[1]}`],
            };
        }
        return { kind: "page", url: u.toString(), provider: "imgur" };
    }

    // ── Google Fotos / Drive / CDN ──
    if (host === "photos.app.goo.gl" || (host === "goo.gl" && path.startsWith("/photos/"))) {
        return { kind: "page", url: u.toString(), provider: "google-photos" };
    }
    if (host === "photos.google.com") return { kind: "page", url: u.toString(), provider: "google-photos" };
    if (hostIs(host, "googleusercontent.com") && host !== "drive.usercontent.google.com") {
        return { kind: "direct", url: u.toString(), provider: "google" };
    }
    if (host === "drive.google.com" || host === "docs.google.com") {
        const id = path.match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1] ?? u.searchParams.get("id");
        if (id) {
            return {
                kind: "direct",
                url: `https://drive.google.com/thumbnail?id=${id}&sz=w1600`,
                provider: "google-drive",
                fallbacks: [`https://drive.usercontent.google.com/download?id=${id}&export=view`],
            };
        }
        return { kind: "page", url: u.toString(), provider: "google-drive" };
    }

    // ── Dropbox ──
    if (hostIs(host, "dropbox.com")) {
        u.searchParams.delete("dl");
        u.searchParams.set("raw", "1");
        return { kind: "direct", url: u.toString(), provider: "dropbox" };
    }
    if (hostIs(host, "dropboxusercontent.com")) return { kind: "direct", url: u.toString(), provider: "dropbox" };

    // ── Cloudinary ──
    if (host === "res-console.cloudinary.com" || host === "console.cloudinary.com" ||
        (host === "cloudinary.com" && path.startsWith("/console"))) {
        return unsupported("cloudinary", HINT_CLOUDINARY);
    }
    if (hostIs(host, "cloudinary.com")) return { kind: "direct", url: u.toString(), provider: "cloudinary" };

    // ── Discord / X / Pinterest ──
    if (host === "cdn.discordapp.com" || host === "media.discordapp.net") {
        return { kind: "direct", url: u.toString(), provider: "discord" };
    }
    if (host === "pbs.twimg.com") {
        if (path.startsWith("/media/")) u.searchParams.set("name", "large");
        return { kind: "direct", url: u.toString(), provider: "twitter" };
    }
    if (hostIs(host, "x.com") || hostIs(host, "twitter.com")) return { kind: "page", url: u.toString(), provider: "twitter" };
    if (host === "i.pinimg.com") return { kind: "direct", url: u.toString(), provider: "pinterest" };
    if (host === "pin.it" || /(^|\.)pinterest\.[a-z.]+$/.test(host)) {
        return { kind: "page", url: u.toString(), provider: "pinterest" };
    }

    // ── Redes que no permiten enlazar ──
    if (hostIs(host, "instagram.com") || hostIs(host, "cdninstagram.com")) return unsupported("instagram", HINT_DOWNLOAD);
    if (hostIs(host, "facebook.com") || hostIs(host, "fb.com") || hostIs(host, "fbcdn.net")) {
        return unsupported("facebook", HINT_DOWNLOAD);
    }

    // ── Fuentes del buscador integrado ──
    if (hostIs(host, "pexels.com")) return { kind: "direct", url: u.toString(), provider: "pexels" };
    if (host === "upload.wikimedia.org") return { kind: "direct", url: u.toString(), provider: "wikimedia" };
    if (hostIs(host, "wikimedia.org") || hostIs(host, "wikipedia.org")) {
        return { kind: "page", url: u.toString(), provider: "wikimedia" };
    }

    // ── Genérico ──
    if (IMAGE_EXT.test(path)) return { kind: "direct", url: u.toString(), provider: "web" };
    return { kind: "page", url: u.toString(), provider: "web" };
}

/**
 * Ajusta una URL de imagen obtenida de og:image para pedir una versión mejor:
 *  - lh3.googleusercontent.com (Google Fotos): cambia el sufijo `=w600-h315-p-k`
 *    (recorte 1.91:1 para redes) por `=w1600-h1600` (encaja sin recortar).
 *  - i.imgur.com: quita `?fb` / `?fbplay`.
 */
export function upgradeResolvedImageUrl(url: string): string {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return url;
    }
    const host = u.hostname.toLowerCase();
    if (hostIs(host, "googleusercontent.com")) {
        const base = u.pathname.replace(/=[\w-]+$/, "");
        u.pathname = `${base}=w1600-h1600`;
        return u.toString();
    }
    if (host === "i.imgur.com") {
        u.search = "";
        return u.toString();
    }
    return url;
}
