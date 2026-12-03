// Reparación única de imágenes de nominados heredadas (enlaces de Google Fotos,
// Imgur, Cloudinary consola, data URIs en BD…): recorre el endpoint
// POST /api/admin/repair-participant-images página a página y muestra un informe.
//
// Por defecto es un DRY-RUN (no modifica nada). Con --apply importa las imágenes
// a Vercel Blob y actualiza la BD. Las que no se puedan recuperar se quedan como
// están (la web muestra el icono de imagen no disponible).
//
// Uso:
//   npx dotenv -e .env -- node scripts/repair-participant-images.mjs --base https://www.pollnow.es
//   npx dotenv -e .env -- node scripts/repair-participant-images.mjs --base https://www.pollnow.es --apply
//   … --apply --cursor <id>   (reanudar desde donde se quedó una ejecución interrumpida)
//
// Requiere CRON_SECRET en el entorno (el mismo que usa el servidor).

const args = process.argv.slice(2);
const arg = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};
const base = (arg("--base") ?? "").replace(/\/+$/, "");
const apply = args.includes("--apply");
const limit = Number(arg("--limit") ?? (apply ? 20 : 200));
const secret = process.env.CRON_SECRET;

if (!base || !secret) {
    console.error("Uso: node scripts/repair-participant-images.mjs --base https://tu-dominio [--apply] [--limit N]");
    console.error("Necesita CRON_SECRET en el entorno.");
    process.exit(1);
}

const merge = (into, from) => {
    for (const [k, v] of Object.entries(from ?? {})) into[k] = (into[k] ?? 0) + v;
};

const totals = { scanned: 0, candidates: 0, migrated: 0 };
const byHost = {};
const byKind = {};
const samples = {};
const failed = [];
const changes = [];

// Recorre todas las páginas; devuelve false si hubo un error (ya informado).
// Sin process.exit dentro del bucle: en Windows, salir con sockets abiertos
// provoca un "Assertion failed … UV_HANDLE_CLOSING" ruidoso.
async function collect() {
let cursor = arg("--cursor") ?? "";
let page = 0;
for (;;) {
    page++;
    const qs = new URLSearchParams({ dryRun: apply ? "0" : "1", limit: String(limit) });
    if (cursor) qs.set("cursor", cursor);
    const res = await fetch(`${base}/api/admin/repair-participant-images?${qs}`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        // Una redirección a otro dominio (p. ej. pollnow.es → www) descartaría el token.
        redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location") ?? "";
        console.error(`El servidor redirige a ${loc}. Usa directamente ese dominio en --base (p. ej. --base ${loc ? new URL(loc).origin : "https://www.pollnow.es"}).`);
        return false;
    }
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
        console.error(`Respuesta inesperada (HTTP ${res.status}, no es JSON). ¿Está desplegada esta versión en ${base}? ¿Protección de Vercel activa?`);
        return false;
    }
    if (!res.ok) {
        console.error(`Página ${page}: HTTP ${res.status}`, (await res.text().catch(() => "")).slice(0, 300));
        console.error(`Para reanudar: añade --cursor "${cursor}" (y --limit menor si se agotó el tiempo).`);
        return false;
    }
    const data = await res.json();
    totals.scanned += data.scanned ?? 0;
    totals.candidates += data.candidates ?? 0;
    totals.migrated += data.migrated ?? 0;
    merge(byHost, data.byHost);
    merge(byKind, data.byKind);
    for (const [h, list] of Object.entries(data.samples ?? {})) {
        samples[h] ??= [];
        for (const s of list) if (samples[h].length < 3) samples[h].push(s);
    }
    failed.push(...(data.failed ?? []));
    changes.push(...(data.changes ?? []));
    process.stdout.write(
        `Página ${page}: ${data.candidates ?? 0} candidatas` +
        (apply ? `, ${data.migrated ?? 0} migradas, ${(data.failed ?? []).length} fallidas` : "") +
        (data.timedOut ? " (tiempo agotado, continúa)" : "") + "\n"
    );
    if (data.nextCursor === null || data.nextCursor === undefined) break;
    cursor = data.nextCursor;
}
return true;
}

const ok = await collect();

// Con --apply se guarda siempre un registro (anterior → nuevo) para poder deshacer.
if (apply && (changes.length || failed.length)) {
    const { writeFileSync } = await import("node:fs");
    const file = `repair-log-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    writeFileSync(file, JSON.stringify({ base, changes, failed }, null, 2));
    console.log(`Registro guardado en ${file} (${changes.length} cambios).`);
}

if (!ok) {
    process.exitCode = 1;
} else {
console.log(`\n=== ${apply ? "APLICADO" : "DRY-RUN"} ===`);
console.log(`Filas revisadas: ${totals.scanned}`);
console.log(`Imágenes a reparar: ${totals.candidates}`);
if (apply) console.log(`Migradas a Blob: ${totals.migrated} · Fallidas: ${failed.length}`);
console.log("\nPor host:");
for (const [h, n] of Object.entries(byHost).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${h}`);
console.log("\nPor tipo (direct = imagen directa, page = página a resolver, unsupported = no recuperable, data = base64 en BD):");
for (const [k, n] of Object.entries(byKind)) console.log(`  ${String(n).padStart(5)}  ${k}`);
if (!apply && Object.keys(samples).length) {
    console.log("\nEjemplos:");
    for (const [h, list] of Object.entries(samples)) for (const s of list) console.log(`  [${h}] ${s}`);
}
if (failed.length) {
    const byCode = {};
    for (const f of failed) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
    console.log("\nFallos por motivo:");
    for (const [c, n] of Object.entries(byCode)) console.log(`  ${String(n).padStart(5)}  ${c}`);
}
}
