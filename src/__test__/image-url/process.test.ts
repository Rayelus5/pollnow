import sharp from "sharp";
import { processImage } from "@/lib/image-url/process";
import { ImageImportError } from "@/lib/image-url/errors";

async function expectCode(p: Promise<unknown>, code: string) {
    await expect(p).rejects.toBeInstanceOf(ImageImportError);
    await expect(p).rejects.toMatchObject({ code });
}

describe("processImage", () => {
    test("reduce a ≤1024px y convierte a WebP", async () => {
        const png = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#f00" } }).png().toBuffer();
        const out = await processImage(png);
        expect(out.contentType).toBe("image/webp");
        expect(out.ext).toBe("webp");
        expect(out.width).toBe(1024);
        expect(out.height).toBe(512);
        const meta = await sharp(out.buf).metadata();
        expect(meta.format).toBe("webp");
    });

    test("no amplía imágenes pequeñas", async () => {
        const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#0f0" } }).png().toBuffer();
        const out = await processImage(png);
        expect(out.width).toBe(200);
        expect(out.height).toBe(100);
    });

    test("elimina EXIF (privacidad: GPS de fotos de móvil)", async () => {
        const jpg = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#00f" } })
            .jpeg()
            .withExif({ IFD0: { Copyright: "secreto", Artist: "yo" } })
            .toBuffer();
        expect((await sharp(jpg).metadata()).exif).toBeDefined();
        const out = await processImage(jpg);
        expect((await sharp(out.buf).metadata()).exif).toBeUndefined();
    });

    test("aplica la orientación EXIF antes de quitarla", async () => {
        // 100x50 con orientación 6 (rotar 90º) → debe quedar 50x100
        const jpg = await sharp({ create: { width: 100, height: 50, channels: 3, background: "#ff0" } })
            .jpeg()
            .withMetadata({ orientation: 6 })
            .toBuffer();
        const out = await processImage(jpg);
        expect(out.width).toBe(50);
        expect(out.height).toBe(100);
    });

    test("GIF animado sigue animado", async () => {
        // GIF real de 3 fotogramas de 40x40
        const frames = 3;
        const pngs = await Promise.all(
            ["#f00", "#0f0", "#00f"].map((c) =>
                sharp({ create: { width: 40, height: 40, channels: 4, background: c } }).png().toBuffer()
            )
        );
        const anim = await sharp(pngs, { join: { animated: true } }).gif({ loop: 0 }).toBuffer();
        expect((await sharp(anim, { animated: true }).metadata()).pages).toBe(frames);

        const out = await processImage(anim);
        const meta = await sharp(out.buf, { animated: true }).metadata();
        expect(meta.pages).toBe(frames);
        expect(out.height).toBe(40); // alto de UN fotograma, no de la tira
    });

    test("HTML → NOT_AN_IMAGE", async () => {
        await expectCode(processImage(Buffer.from("<!doctype html><html></html>")), "NOT_AN_IMAGE");
    });

    test("HEIC → UNSUPPORTED_FORMAT con pista", async () => {
        const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
        await expectCode(processImage(heic), "UNSUPPORTED_FORMAT");
    });

    test("SVG → UNSUPPORTED_FORMAT", async () => {
        await expectCode(processImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), "UNSUPPORTED_FORMAT");
    });

    test("bytes con cabecera de imagen pero corruptos → NOT_AN_IMAGE", async () => {
        await expectCode(processImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5])), "NOT_AN_IMAGE");
    });
});
