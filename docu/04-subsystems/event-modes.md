---
title: Modos de evento (Gala, Tierlist, Preguntas, Dibujo)
updated: 2026-12-03
---

# Modos de evento

Desde v3.0 un evento tiene un **modo** (`Event.mode`, enum `EventMode`) que define su flujo de
votación, su panel de gestión y sus límites por plan. El modo se elige al crear el evento
(`CreateEventButton.tsx`, paso 1) y es inmutable después.

| Modo | Descripción | Público | Resultados |
|------|-------------|---------|------------|
| `GALA` | Formato original: categorías (Poll) y nominados. | Sí | Sellados hasta `galaDate` |
| `TIERLIST` | Un único tema; tiers renombrables; nominados en cards cuadradas que el votante arrastra. | Sí | Tierlist de consenso tras `galaDate` |
| `PREGUNTAS` | Formulario tipo test, solo CHECKBOX y RADIO (sin texto libre); multipágina. | Sí (desaparece de la comunidad al cerrar) | **Privados** (solo el creador, en sus estadísticas) |
| `DIBUJO` | Estilo Gartic Phone: dibujar → votar → resultados. PREMIUM+. | ❌ Siempre privado | Top 100 por puntos |

## Modelos (Prisma)

- **TIERLIST**: `TierlistTier` (label editable + color + orden), `TierlistVote` (1 por
  `eventId`+`voterHash`), `TierlistVoteEntry` (asigna cada `Participant` a un tier). Reutiliza
  `Participant` como "nominados".
- **PREGUNTAS**: `Question` (texto, `type` CHECKBOX/RADIO, `isRequired`, `pageIndex`),
  `QuestionOption`, `QuestionAnswer` (dedup por `questionId`+`optionId`+`voterHash`).
- **DIBUJO** (campos en `Event`: `drawingPrompt`, `drawingTimeLimit`, `drawingPhase`,
  `drawingDeadline`, `votingDeadline`): `DrawingSubmission` (1 por votante; `imageUrl`+`blobKey`,
  `score` denormalizado, contadores, `impressions`) y `DrawingReaction` (enum `ReactionType`).

Todos cuelgan de `Event` con `onDelete: Cascade`. Ver entidades en
[overview](../01-overview/README.md).

## Límites por plan

Viven en `SubscriptionPlan.limits` (JSON) con fallback en `src/lib/plans.ts`; resueltos en
servidor por `getPlanFromUser`. Ver [billing-plans.md](./billing-plans.md).

| Plan | TL tiers / opts | PQ preguntas / opts / pág | DIBUJO eventos / min / max / ∞ |
|------|------|------|------|
| Free | 5 / 10 | 8 / 5 / 4 | 0 / — / — / ❌ |
| Premium | 10 / 20 | 15 / 10 / 15 | 1 / 10s / 180s / ❌ |
| Plus | 15 / 35 | 30 / 20 / 30 | 3 / 10s / ∞ / ✅ |
| Unlimited | 25 / 80 | 50 / 30 / 50 | 8 / 10s / ∞ / ✅ |
| Enterprise | 50 / 120 | 70 / 50 / 70 | 15 / 10s / ∞ / ✅ |

Helpers de negocio en `src/lib/event-modes.ts`: `canCreateDrawingEvent`, `clampDrawingTime`,
`computeDrawingPhase`, `checkTierlist*`, `checkPreguntas*` y `REACTION_POINTS`.

## Modo DIBUJO en detalle

**3 fases** controladas por fecha: `DRAWING` → (`drawingDeadline`) → `VOTING` →
(`votingDeadline`) → `RESULTS`. La fase **efectiva** se calcula en cada carga de `/e/[slug]`
(`computeDrawingPhase`, página `force-dynamic`) y se persiste best-effort; el cron
`/api/cron/drawing-phases` es solo respaldo (no depende de su frecuencia).

**Lienzo** (`src/components/DrawingCanvas.tsx`): HTML5 puro, sin librería externa. Pincel,
goma, bote (flood-fill), línea, rect/círculo (trazo y relleno), cuentagotas; 5 grosores,
opacidad, color picker + recientes, deshacer/rehacer (stack de 30), cursor custom que escala
con el grosor, barra de herramientas reposicionable (arriba/abajo). Exporta PNG.

**Votación (escala 50k–100k):** galería por lotes de ~20 priorizando los menos vistos
(índice `[eventId, impressions]`) y barajados, excluyendo los ya vistos y el propio dibujo.
Reacciones con score denormalizado y atómico:

| Reacción | Puntos | Regla |
|----------|--------|-------|
| LIKE | +100 | una por dibujo/votante |
| DISLIKE | −100 | una por dibujo/votante |
| SUPERLIKE | +300 | **máx. 1 por evento y votante** |

**Resultados:** top 100 por `score` (índice `[eventId, score]`) con podio + galería; confeti.

## Almacenamiento de imágenes (Vercel Blob)

Los dibujos y **todas** las imágenes de nominados (ver "Imágenes de nominados") se guardan en
**Vercel Blob** bajo `events/{eventId}/...`, no en la BD.

- `src/lib/blob-store.ts` — `ownBlobHost()` / `isOwnBlobUrl(url, prefijo?)`: solo se consideran
  propias las URLs de **nuestro** store (host derivado de `BLOB_READ_WRITE_TOKEN`, o
  `BLOB_PUBLIC_HOST`). Antes bastaba con contener `.blob.vercel-storage.com`.
- `src/lib/drawing-storage.ts` — `putDrawing`, `deleteDrawing` (acepta lote), `isBlobUrl`.
- `src/lib/blob-cleanup.ts` — al borrar evento/usuario se recogen las URLs **antes** del
  cascade y se borran los blobs (best-effort), **solo** si están bajo `events/{eventId}/` del
  propio evento (un nominado no puede provocar el borrado de blobs de otro evento). Cubre
  `deleteEvent` (dashboard-actions y event-actions), `deleteUser` y `/api/admin/users/batch`.
  `deleteParticipantBlobsIfUnreferenced` borra la imagen anterior al editar/borrar nominados.
- **Cron GC** `/api/cron/blob-gc` (red de seguridad): borra blobs cuyo `eventId` ya no existe
  e imágenes de nominados sin referenciar con más de 72h (importadas en un formulario que se
  canceló). Guarda el cursor de `list()` en Redis (`blob-gc:cursor`) para continuar en la
  siguiente ejecución.

Requiere `BLOB_READ_WRITE_TOKEN` (ver [environments.md](../07-infrastructure/environments.md)).

## Imágenes de nominados

Toda imagen de nominado (enlace pegado, archivo subido, búsqueda, IA o CSV) se **importa a
Blob** antes de guardarse: `Participant.imageUrl` solo admite vacío, el valor que ya tenía
(datos heredados) o un blob propio bajo `events/{eventId}/participants/`
(`validateParticipantImageForWrite`, `src/lib/participant-image-rules.ts`). Las server actions
devuelven `{ ok } | { error }` y comprueban que el nominado pertenece al evento.

Flujo (`src/lib/participant-image.ts` → `ingestParticipantImage`):

1. `normalizeImageUrl` (`src/lib/image-url/normalize.ts`): convierte enlaces conocidos
   (Imgur `imgur.com/x` → `i.imgur.com/x.jpg`, Drive, Dropbox `raw=1`, Google Imágenes
   `imgres?imgurl=`, Bing, DuckDuckGo, `pbs.twimg.com`) y marca como **página** los que hay que
   resolver (Google Fotos `photos.app.goo.gl`, álbumes de Imgur, Pinterest, webs). Rechaza con
   una pista los que no pueden funcionar (consola de Cloudinary, Instagram/Facebook, rutas
   locales).
2. `safeFetch` (`safe-fetch.ts`, undici): anti-SSRF — solo `https:443`, DNS validado dentro del
   `connect` (sin DNS rebinding, `ip-guard.ts`), redirecciones manuales re-validadas (máx. 5),
   timeouts y límite de bytes en streaming (8MB imagen, 512KB HTML).
3. Si la respuesta es HTML, se toma `og:image`/`twitter:image` (`html-meta.ts`); en Google
   Fotos se pide la versión `=w1600-h1600`. Login de Google → "compártelo con el enlace".
4. `processImage` (`process.ts`, **sharp**): tipo real por magic bytes (rechaza HTML, SVG y
   HEIC), orientación EXIF, ≤1024px, **WebP**, sin metadatos (GPS). Conserva GIF animados.
5. `put` → `events/{eventId}/participants/{uuid}.webp`.

En el formulario (`ParticipantList.tsx`) la importación se lanza al pegar, pulsar Enter o
salir del campo, con estados *Importando… / ✓ Importada desde Google Fotos / error + pista*.
Los archivos se reducen en el navegador a ≤1600px WebP (`client-resize.ts`) para no superar
el límite de 4.5MB de Vercel. El CSV (`bulkCreateParticipants`) importa las imágenes tras crear
las filas (concurrencia 4, 45s); las que fallan se listan como avisos y el nominado queda sin
imagen.

**Buscar en internet:** `src/lib/image-search.ts` agrega **Pexels** (`PEXELS_API_KEY`) +
**Wikimedia Commons** (sin clave), hasta 20 resultados; al elegir una se importa igual.

**IA:** `/api/generate-image` exige sesión, `eventId`, permiso `canManageNominees` y plan de
pago; guarda el resultado en Blob y devuelve `{ url }` (antes devolvía un data URI que acababa
en la BD).

**Imagen rota:** `ImageWithSkeleton` muestra `ImageFallback` (icono `ImageOff` proporcional al
contenedor), se reinicia al cambiar `src` y usa `referrerPolicy="no-referrer"`.

**Datos heredados:** `scripts/repair-participant-images.mjs` recorre
`POST /api/admin/repair-participant-images` (Bearer `CRON_SECRET`). Por defecto es un
**dry-run** que informa por host/tipo; con `--apply` importa a Blob las URLs externas, los
data URIs antiguos y los blobs de **otro** evento (copiados al importar un CSV exportado de otro
evento), para que cada evento tenga su copia. Si se corta, se reanuda con `--cursor <id>`.
Los borrados de blobs (editar/borrar nominado, borrar evento, cron GC) comprueban que
**ningún** nominado de ningún evento siga usando la URL:

```bash
npx dotenv -e .env -- node scripts/repair-participant-images.mjs --base https://pollnow.es
npx dotenv -e .env -- node scripts/repair-participant-images.mjs --base https://pollnow.es --apply
```

## Nominados: gestión y orden (v3.2)

`ParticipantList.tsx` (pestaña "Nominados" del dashboard): grid de **8 por página**, popups de
crear (alta múltiple) y editar (con flechas ‹ › que recorren toda la lista filtrada), borrado
masivo multi-página y **reordenado arrastrando** con `@dnd-kit` (`rectSortingStrategy` +
`DragOverlay`). El orden se persiste en `Participant.order` y todas las lecturas
(`dashboard/event/[id]`, `e/[slug]` TIERLIST, `stats-actions`) ordenan por
`[{ order: asc }, { createdAt: asc }, { id: asc }]` (estable). La votación tierlist
(`TierlistVotingClient.tsx`) también usa `@dnd-kit` en modo multi-contenedor (bandeja ↔ tiers).
Ver [convenciones de DnD](../../DESIGN.md#16-drag-and-drop) y [v3.2](../10-changelog/v3.2.md).

## APIs

Ver límites en [rate-limiting.md](../05-api/rate-limiting.md).

```
POST /api/tierlist-votes              voto tierlist (1 por evento+votante)
POST /api/preguntas-votes             respuestas del formulario (transacción)
POST /api/drawing/upload              sube PNG a Blob → DrawingSubmission (fase DRAWING)
GET  /api/drawing/batch               lote de ~20 dibujos a votar (+impressions)
POST /api/drawing/react               LIKE/DISLIKE/SUPERLIKE (score atómico)
GET  /api/drawing/results             top 100 por score
GET  /api/search-images               Pexels + Wikimedia (auth)
POST /api/participant-image/import    importa URL / data URI / archivo a Blob (auth + canManageNominees)
POST /api/generate-image              imagen IA → Blob (auth + plan de pago)
POST /api/admin/repair-participant-images  reparación de imágenes heredadas (CRON_SECRET, dry-run)
GET  /api/cron/drawing-phases         avance de fase por fecha (CRON_SECRET)
GET  /api/cron/blob-gc                limpieza de blobs huérfanos (CRON_SECRET)
```

## Estadísticas por modo

`getModeStats()` (`src/app/lib/stats-actions.ts`) + `ModeStatistics.tsx`: TIERLIST (tier más
votado por nominado), PREGUNTAS (% por opción, privado), DIBUJO (KPIs + top dibujos). GALA
mantiene `EventStatistics`.

Desde v3.2, los modos TIERLIST / PREGUNTAS / DIBUJO incluyen **trazabilidad de votantes**
(quién votó qué) cuando el evento no es de voto anónimo y quien consulta tiene permiso. Los
modelos guardan `userId` (no relación directa), así que `getModeStats` los resuelve aparte vía
`buildVoterResolver`.
