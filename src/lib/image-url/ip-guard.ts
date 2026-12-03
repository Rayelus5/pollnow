// src/lib/image-url/ip-guard.ts
//
// Protección anti-SSRF para las descargas de imágenes que pide el usuario:
// solo se permite conectar a direcciones IP públicas. `createSafeLookup` se
// usa como `connect.lookup` del Agent de undici, de modo que la IP validada
// es exactamente la IP a la que se conecta (sin ventana de DNS rebinding).

import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns";

export class BlockedDestinationError extends Error {
    code = "BLOCKED_DESTINATION" as const;
    constructor() {
        super("Destino no permitido");
        this.name = "BlockedDestinationError";
    }
}

const blocked = new BlockList();
// IPv4 especiales / privadas
for (const [net, prefix] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10], // CGNAT
    ["127.0.0.0", 8],
    ["169.254.0.0", 16], // link-local (metadata cloud)
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 3], // multicast + reservado + broadcast
] as const) {
    blocked.addSubnet(net, prefix, "ipv4");
}
// IPv6 especiales / privadas
for (const [net, prefix] of [
    ["::", 128],
    ["::1", 128],
    ["64:ff9b::", 96], // NAT64 (puede embeber IPv4 privadas)
    ["100::", 64],
    ["2001::", 23], // IANA special (Teredo, etc.)
    ["2001:db8::", 32],
    ["2002::", 16], // 6to4 (puede embeber IPv4 privadas)
    ["fc00::", 7], // ULA
    ["fe80::", 10], // link-local
    ["ff00::", 8], // multicast
] as const) {
    blocked.addSubnet(net, prefix, "ipv6");
}

/** True si `ip` es una dirección IP literal y pública (enrutable en Internet). */
export function isPublicAddress(ip: string): boolean {
    const family = isIP(ip);
    if (family === 0) return false;
    if (family === 6) {
        const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
        if (mapped) return isPublicAddress(mapped[1]);
        return !blocked.check(ip, "ipv6");
    }
    return !blocked.check(ip, "ipv4");
}

export type LookupAddress = { address: string; family: number };
export type LookupCallback = (err: NodeJS.ErrnoException | Error | null, address?: string | LookupAddress[], family?: number) => void;
export type LookupFn = (hostname: string, options: { all?: boolean; [k: string]: unknown }, callback: LookupCallback) => void;

/**
 * Envuelve un `dns.lookup` para rechazar cualquier resolución que contenga una
 * IP no pública. Compatible con `{ all: true }` (lo usa autoSelectFamily).
 */
export function createSafeLookup(base: LookupFn = dnsLookup as unknown as LookupFn): LookupFn {
    return (hostname, options, callback) => {
        base(hostname, options ?? {}, (err, address, family) => {
            if (err) return callback(err);
            const list: LookupAddress[] = Array.isArray(address)
                ? address
                : [{ address: String(address), family: family ?? 4 }];
            if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
                return callback(new BlockedDestinationError());
            }
            callback(null, address, family);
        });
    };
}
