---
title: Variables de entorno
updated: 2026-12-03
---

# Variables de entorno

Todas se definen en `.env` (desarrollo) y en Vercel (producción). Las `NEXT_PUBLIC_*` se
exponen al cliente.

## Base de datos (Neon / Prisma)

| Variable | Uso |
|----------|-----|
| `DATABASE_URL` | Conexión **pooled** (PgBouncer) para queries en runtime |
| `DATABASE_URL_UNPOOLED` | Conexión **directa** para operaciones de esquema (`db push`) |

## Autenticación (Auth.js)

| Variable | Uso |
|----------|-----|
| `AUTH_SECRET` | Secreto de NextAuth |
| `AUTH_URL` | URL base de auth |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | OAuth de Google |

## Pagos (Stripe)

| Variable | Uso |
|----------|-----|
| `STRIPE_SECRET_KEY` | API key secreta |
| `STRIPE_WEBHOOK_SECRET` | Validación de firma del webhook |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Key pública (cliente) |

## Redis (Upstash) — **nuevo en v3.0**

| Variable | Uso |
|----------|-----|
| `UPSTASH_REDIS_REST_URL` | Rate limiting distribuido + contadores |
| `UPSTASH_REDIS_REST_TOKEN` | idem |

> Sin estas dos, el rate limiting y los contadores van en **fail-open**. Obtenlas en
> https://console.upstash.com (REST API).

## Tiempo real (Pusher)

| Variable | Uso |
|----------|-----|
| `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET`, `PUSHER_CLUSTER` | Servidor |
| `NEXT_PUBLIC_PUSHER_KEY`, `NEXT_PUBLIC_PUSHER_CLUSTER` | Cliente |

## Almacenamiento de imágenes (Vercel Blob) — **nuevo en v3.0 (modos)**

| Variable | Uso |
|----------|-----|
| `BLOB_READ_WRITE_TOKEN` | Subida/borrado de dibujos (modo DIBUJO), avatares de usuario e imágenes de nominados (enlace pegado, subida manual, IA, "Buscar en internet" y CSV: todas se importan, optimizan a WebP y suben a Blob). En Vercel se autoconfigura al crear un store Blob; en local cópiala del dashboard. |
| `BLOB_PUBLIC_HOST` | **Opcional.** Host público del store (p. ej. `abc123.public.blob.vercel-storage.com`). Por defecto se deriva del token; defínelo solo si el servidor registra que el host de Blob no coincide. Se usa para aceptar únicamente URLs de **nuestro** store como imagen de nominado y al borrar blobs. |

Ver [event-modes.md](../04-subsystems/event-modes.md) (almacenamiento y limpieza de blobs).

## Email e IA

| Variable | Uso |
|----------|-----|
| `RESEND_API_KEY` | Envío de emails |
| `GEMINI_API_KEY` | Chatbot (Google Generative AI) |
| `POLLINATIONS_API_KEY` | Generación de imágenes (IA) |
| `PEXELS_API_KEY` | Búsqueda de imágenes de nominados ("Buscar en internet"). Opcional: sin ella solo se usan resultados de Wikimedia. |

## Notificaciones (Telegram) — **nuevo**

| Variable | Uso |
|----------|-----|
| `TELEGRAM_BOT_TOKEN` | Token del bot de Telegram (BotFather). Sin ella, las notificaciones se desactivan silenciosamente (fail-open). |
| `TELEGRAM_ADMIN_CHAT_ID` | Chat/grupo donde el bot envía todos los avisos al admin. |

Avisa en tiempo real de: registro de usuario (con IP), evento creado, solicitud de
publicación, reporte de contenido, bug report, tickets/mensajes de soporte, y "hitos" de
votación (umbrales de votos por evento, para no saturar el chat con un aviso por voto). Ver
`src/lib/telegram.ts` y `src/lib/vote-milestones.ts`.

## Otras

| Variable | Uso |
|----------|-----|
| `NEXT_PUBLIC_APP_URL` | URL pública de la app |
| `NEXT_PUBLIC_DEMO_EVENT_URL` | Enlace al evento demo |
| `ADMIN_IP_WHITELIST` | IPs permitidas para admin |
| `IP_ADDRESS` | (uso interno) |
| `CRON_SECRET` | Bearer que valida los crons (`expire-subscriptions`, `drawing-phases`, `blob-gc`). Vercel lo envía como `Authorization: Bearer <CRON_SECRET>` solo si está definido. |

## Checklist de despliegue (Vercel)

- [ ] Todas las variables anteriores configuradas.
- [ ] `npx prisma db push` ejecutado (NO `migrate deploy` — ver
      [setup](../02-getting-started/setup.md)).
- [ ] La tabla `SubscriptionPlan` tiene los planes (ya poblada; no requiere seed).
- [ ] Verificar rate limiting (429 + headers) y `sitemap.xml`.
