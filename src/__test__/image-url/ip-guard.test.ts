import { isPublicAddress, createSafeLookup, BlockedDestinationError, type LookupCallback } from "@/lib/image-url/ip-guard";

describe("isPublicAddress", () => {
    test.each([
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.10",
        "169.254.169.254", // metadata cloud
        "100.64.0.1", // CGNAT
        "0.0.0.0",
        "198.18.0.1",
        "224.0.0.1",
        "255.255.255.255",
        "::1",
        "::",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "::ffff:7f00:1",
        "::ffff:a9fe:a9fe",
        "64:ff9b::a00:1",
    ])("bloquea %s", (ip) => {
        expect(isPublicAddress(ip)).toBe(false);
    });

    test.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "142.250.184.14", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
        "permite %s",
        (ip) => {
            expect(isPublicAddress(ip)).toBe(true);
        }
    );

    test("lo que no es IP → false", () => {
        expect(isPublicAddress("localhost")).toBe(false);
        expect(isPublicAddress("")).toBe(false);
    });
});

type Addr = { address: string; family: number };

function fakeLookup(addrs: Addr[]) {
    return (_host: string, opts: { all?: boolean }, cb: LookupCallback) => {
        if (opts?.all) cb(null, addrs);
        else cb(null, addrs[0].address, addrs[0].family);
    };
}

function run(lookup: ReturnType<typeof createSafeLookup>, all: boolean) {
    return new Promise<{ err: Error | null; res: unknown }>((resolve) => {
        lookup("example.com", { all }, (err, res) => resolve({ err, res }));
    });
}

describe("createSafeLookup", () => {
    test("deja pasar direcciones públicas (single)", async () => {
        const { err, res } = await run(createSafeLookup(fakeLookup([{ address: "8.8.8.8", family: 4 }])), false);
        expect(err).toBeNull();
        expect(res).toBe("8.8.8.8");
    });

    test("deja pasar direcciones públicas ({all:true})", async () => {
        const addrs = [{ address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }];
        const { err, res } = await run(createSafeLookup(fakeLookup(addrs)), true);
        expect(err).toBeNull();
        expect(res).toEqual(addrs);
    });

    test("bloquea si el DNS resuelve a una IP privada", async () => {
        const { err } = await run(createSafeLookup(fakeLookup([{ address: "10.0.0.5", family: 4 }])), false);
        expect(err).toBeInstanceOf(BlockedDestinationError);
    });

    test("bloquea si CUALQUIERA de las IPs resueltas es privada ({all:true})", async () => {
        const addrs = [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }];
        const { err } = await run(createSafeLookup(fakeLookup(addrs)), true);
        expect(err).toBeInstanceOf(BlockedDestinationError);
    });
});
