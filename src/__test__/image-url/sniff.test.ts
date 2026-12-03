import { sniffImageType } from "@/lib/image-url/sniff";

const bytes = (...xs: (number | string)[]) =>
    Buffer.concat(xs.map((x) => (typeof x === "string" ? Buffer.from(x, "latin1") : Buffer.from([x]))));

describe("sniffImageType", () => {
    test("JPEG", () => expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe("jpeg"));
    test("PNG", () => expect(sniffImageType(bytes(0x89, "PNG\r\n", 0x1a, "\n", 0, 0))).toBe("png"));
    test("GIF", () => expect(sniffImageType(bytes("GIF89a", 0, 0))).toBe("gif"));
    test("WebP", () => expect(sniffImageType(bytes("RIFF", 0, 0, 0, 0, "WEBPVP8 "))).toBe("webp"));
    test("AVIF", () => expect(sniffImageType(bytes(0, 0, 0, 0x1c, "ftypavif", 0, 0, 0, 0))).toBe("avif"));
    test("AVIF con marca mayor mif1 y compatible avif", () =>
        expect(sniffImageType(bytes(0, 0, 0, 0x20, "ftypmif1", 0, 0, 0, 0, "mif1avifmiaf"))).toBe("avif"));
    test("HEIC", () => expect(sniffImageType(bytes(0, 0, 0, 0x18, "ftypheic", 0, 0, 0, 0))).toBe("heic"));
    test("SVG", () => expect(sniffImageType(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">'))).toBe("svg"));
    test("HTML no es imagen", () => expect(sniffImageType(Buffer.from("<!doctype html><html><head>"))).toBeNull());
    test("buffer vacío", () => expect(sniffImageType(Buffer.alloc(0))).toBeNull());
});
