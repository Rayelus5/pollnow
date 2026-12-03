import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit-redis";
import { checkEventAccess } from "@/lib/event-access";
import { getPlanFromUser } from "@/lib/user-plan";
import { ingestParticipantImage } from "@/lib/participant-image";
import { ImageImportError } from "@/lib/image-url/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

// Modelos gratuitos que corren en paralelo; p-image es de pago y sólo se usa como último recurso
const FREE_MODELS = ["klein", "flux", "zimage"] as const;
const PAID_FALLBACK = "p-image";

type GenerateResult =
    | { ok: true; buffer: ArrayBuffer; contentType: string; model: string }
    | { ok: false };

async function tryGenerate(
    prompt: string,
    seed: number,
    model: string,
    apiKey: string
): Promise<GenerateResult> {
    const params = new URLSearchParams({
        width: "512",
        height: "512",
        seed: String(seed),
        model,
        nologo: "true",
        private: "true",
    });

    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?${params}`;

    try {
        const response = await fetch(url, {
            headers: { Authorization: `Bearer ${apiKey}` },
        });

        if (!response.ok) {
            console.warn(`Modelo ${model} falló con HTTP ${response.status}`);
            return { ok: false };
        }

        const buffer = await response.arrayBuffer();
        const contentType = response.headers.get("content-type") ?? "image/jpeg";
        return { ok: true, buffer, contentType, model };
    } catch {
        console.warn(`Modelo ${model} lanzó una excepción`);
        return { ok: false };
    }
}

// Corre los modelos gratuitos en paralelo y devuelve el primero que responda con éxito
async function raceModels(
    prompt: string,
    seed: number,
    models: readonly string[],
    apiKey: string
): Promise<GenerateResult> {
    return new Promise((resolve) => {
        let settled = false;
        let pending = models.length;

        for (const model of models) {
            tryGenerate(prompt, seed, model, apiKey).then((result) => {
                pending--;
                if (!settled && result.ok) {
                    settled = true;
                    resolve(result);
                } else if (!settled && pending === 0) {
                    resolve({ ok: false });
                }
            });
        }
    });
}

export async function POST(req: Request) {
    // Solo usuarios con sesión que gestionan los nominados del evento, y con un
    // plan de pago (antes esta comprobación solo existía en el cliente).
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

    const rl = await rateLimit(`gen-image:user:${userId}`, 5);
    if (!rl.allowed) return tooManyRequests(rl);

    if (!process.env.POLLINATIONS_API_KEY) {
        return NextResponse.json({ error: "POLLINATIONS_API_KEY no configurada." }, { status: 500 });
    }

    const body = await req.json().catch(() => ({}));
    const { prompt, seed } = body as { prompt?: unknown; seed?: unknown };
    const eventId = typeof body?.eventId === "string" ? body.eventId : "";

    if (!prompt || typeof prompt !== "string") {
        return NextResponse.json({ error: "Prompt inválido." }, { status: 400 });
    }
    if (!eventId) return NextResponse.json({ error: "Falta el evento." }, { status: 400 });

    const [hasAccess, user] = await Promise.all([
        checkEventAccess(eventId, userId, "canManageNominees"),
        prisma.user.findUnique({ where: { id: userId } }),
    ]);
    if (!hasAccess) return NextResponse.json({ error: "Sin permisos sobre este evento." }, { status: 403 });

    // Misma regla que la UI (ParticipantForm: canUseAi = planSlug !== "free").
    const plan = user ? await getPlanFromUser(user) : null;
    if (!plan || plan.slug === "free") {
        return NextResponse.json({ error: "La generación con IA requiere un plan de pago." }, { status: 403 });
    }

    const resolvedSeed = typeof seed === "number" ? seed : Math.floor(Math.random() * 10000);

    // 1. Lanzar los modelos gratuitos en paralelo — gana el primero que responda
    let result = await raceModels(prompt.slice(0, 1000), resolvedSeed, FREE_MODELS, process.env.POLLINATIONS_API_KEY);

    // 2. Si todos los gratuitos fallan, intentar con el modelo de pago
    if (!result.ok) {
        console.warn("Todos los modelos gratuitos fallaron, intentando con p-image...");
        result = await tryGenerate(prompt.slice(0, 1000), resolvedSeed, PAID_FALLBACK, process.env.POLLINATIONS_API_KEY);
    }

    if (!result.ok) {
        console.error("Todos los modelos fallaron (incluido p-image).");
        return NextResponse.json(
            { error: "La generación de imágenes no está disponible ahora mismo." },
            { status: 503 }
        );
    }

    // 3. Guardar en nuestro Blob (antes se devolvía un data URI que acababa en la BD).
    try {
        const saved = await ingestParticipantImage({ bytes: Buffer.from(result.buffer) }, eventId);
        console.log(`Imagen generada con modelo: ${result.model}`);
        // `imageUrl` se mantiene por compatibilidad con clientes anteriores.
        return NextResponse.json({ url: saved.url, imageUrl: saved.url, model: result.model });
    } catch (e) {
        if (e instanceof ImageImportError) return NextResponse.json(e.toJSON(), { status: e.status });
        console.error("[generate-image] error al guardar:", e);
        return NextResponse.json({ error: "Error al guardar la imagen." }, { status: 500 });
    }
}
