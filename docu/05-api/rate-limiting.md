---
title: Rate limiting
updated: 2026-12-03
---

# Rate limiting (Upstash)

Desde v3.0 el rate limiting es **distribuido** (Upstash Redis), apto para multi-instancia
(Vercel). Sustituye al limitador in-memory anterior.

## Implementación

`src/lib/rate-limit-redis.ts`:

```ts
const rl = await rateLimit(`vote:${userId}`, 20);        // 20 req / 60s
if (!rl.allowed) return tooManyRequests(rl);             // 429 con headers RFC
```

- **Sliding window** de Upstash (`@upstash/ratelimit`). Reutiliza instancias por límite+ventana.
- **Fail-open**: si faltan las env vars de Upstash o Redis falla, **se permite** la request
  (y se registra). La app nunca se cae por un fallo de rate limiting.
- `getClientIp(req)` para limitar por IP.

## Headers RFC

`tooManyRequests(rl)` y `rateLimitHeaders(rl)` añaden en las respuestas:

```
RateLimit-Limit: <límite>
RateLimit-Remaining: <restantes>
RateLimit-Reset: <unix-seconds>
Retry-After: <segundos>   (solo en 429)
```

## Límites por ruta

| Ruta | Clave | Límite (por 60s) |
|------|-------|------------------|
| `/api/generate-image` | user | 5 (requiere sesión, permiso sobre el evento y plan de pago) |
| `/api/drawing/upload` | ip | 5 |
| `/api/admin/send-email` | user | 5 |
| `/api/polls` (crear) | ip | 10 |
| `/api/collaborators/invite` | ip | 10 |
| `/api/user-avatar/upload` | user+ip | 10 |
| `/api/events/[id]/like` | user | 15 |
| `/api/polls/[id]/vote` | ip | 15 |
| `/api/tierlist-votes` | ip | 15 |
| `/api/preguntas-votes` | ip | 15 |
| `/api/participant-image/upload` | user+ip | 15 |
| `/api/chat` | ip | 15 |
| `/api/events/[id]/vote` | user | 20 |
| `/api/participant-image/import` | user | 20 (+ 300 / 24h) |
| `/api/collaborators/respond` | ip | 20 |
| `/api/collaborators/[eventId]` (DELETE) | ip | 20 |
| `/api/search-images` | user | 20 |
| `/api/users/search` | ip | 30 |
| `/api/events/random` | ip | 30 |
| `/api/admin/*/batch` | user | 30 |
| `/api/collaborators/[eventId]` (PATCH) | ip | 30 |
| `/api/support/messages/[chatId]` | user | 30 |
| `/api/tags` | ip | 60 |
| `/api/drawing/react` | ip | 60 |
| `/api/polls/[id]` (GET) | ip | 60 |
| `/api/polls/[id]/results` | ip | 60 |
| `/api/collaborators/[eventId]` (GET) | ip | 60 |

`/api/drawing/batch` y `/api/drawing/results` son lecturas sin rate limit. Los **crons**
(`/api/cron/*`), `/api/admin/repair-participant-images` y el **webhook de Stripe** están
exentos (se validan por `CRON_SECRET` y por firma respectivamente).

### Server Actions con ventana propia

Algunas Server Actions usan el mismo `rateLimit()` con ventanas distintas a 60s:

| Acción | Clave | Límite |
|--------|-------|--------|
| `submitBugReport` (Bug Bounty) | `bug-report:<userId>` | **3 / 24h** |
| `bulkCreateParticipants` (importar imágenes del CSV) | `img-import:bulk:<userId>` | **3 / 10 min** |

`/api/participant-image/import` combina dos ventanas por usuario (no por IP):
`img-import:<userId>` (20 / 60s) e `img-import:day:<userId>` (300 / 24h). Si se supera la
del CSV, los nominados se crean igualmente, sin imagen, y se avisa en el resultado.

## Configuración

Requiere `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`
(ver [environments.md](../07-infrastructure/environments.md)). Sin ellas → fail-open.

## Prueba rápida

```bash
for i in $(seq 1 70); do curl -s -o /dev/null -w "%{http_code} " https://pollnow.es/api/tags; done
# Deberían aparecer 429 tras superar el límite, con headers RateLimit-*
```
