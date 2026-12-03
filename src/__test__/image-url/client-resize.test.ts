import { fitWithin, uploadStrategy, CLIENT_MAX_SIDE } from "@/lib/image-url/client-resize";

describe("fitWithin", () => {
    test("reduce manteniendo proporción", () => {
        expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
        expect(fitWithin(1000, 4000, 1600)).toEqual({ width: 400, height: 1600 });
    });
    test("no amplía", () => {
        expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    });
    test("lado máximo por defecto", () => {
        expect(CLIENT_MAX_SIDE).toBe(1600);
    });
});

describe("uploadStrategy", () => {
    const MB = 1024 * 1024;
    test("GIF pequeño se envía tal cual (conserva animación)", () => {
        expect(uploadStrategy({ type: "image/gif", size: 2 * MB })).toBe("as-is");
    });
    test("GIF de más de 4MB → demasiado grande", () => {
        expect(uploadStrategy({ type: "image/gif", size: 5 * MB })).toBe("too-large");
    });
    test("fotos (jpeg/png/webp/heic/…) se reducen en el navegador", () => {
        expect(uploadStrategy({ type: "image/jpeg", size: 12 * MB })).toBe("downscale");
        expect(uploadStrategy({ type: "image/png", size: 100 })).toBe("downscale");
        expect(uploadStrategy({ type: "image/heic", size: 3 * MB })).toBe("downscale");
    });
    test("archivos que no son imagen → rechazados", () => {
        expect(uploadStrategy({ type: "application/pdf", size: 100 })).toBe("not-image");
        expect(uploadStrategy({ type: "image/svg+xml", size: 100 })).toBe("not-image");
    });
    test("archivos gigantes (>40MB) se rechazan antes de decodificar", () => {
        expect(uploadStrategy({ type: "image/jpeg", size: 45 * MB })).toBe("too-large");
    });
});
