const deleted: string[] = [];

jest.mock("@vercel/blob", () => ({
    put: async (key: string) => ({ url: `https://abcdef123.public.blob.vercel-storage.com/${key}` }),
    del: async (url: string) => {
        deleted.push(url);
    },
}));

import sharp from "sharp";
import { replaceUserAvatar } from "@/lib/user-avatar";

const H = "https://abcdef123.public.blob.vercel-storage.com";
let PNG: Buffer;

beforeAll(async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_AbCdEf123_secreto";
    PNG = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).png().toBuffer();
});
beforeEach(() => {
    deleted.length = 0;
});

describe("replaceUserAvatar", () => {
    test("borra el avatar anterior del propio usuario", async () => {
        await replaceUserAvatar("u1", `${H}/users/u1/old.webp`, PNG);
        expect(deleted).toEqual([`${H}/users/u1/old.webp`]);
    });

    test("NO borra un blob ajeno guardado como 'avatar anterior' (otro usuario o un nominado)", async () => {
        await replaceUserAvatar("u1", `${H}/users/u2/suyo.webp`, PNG);
        await replaceUserAvatar("u1", `${H}/events/ev1/participants/x.webp`, PNG);
        expect(deleted).toEqual([]);
    });
});
