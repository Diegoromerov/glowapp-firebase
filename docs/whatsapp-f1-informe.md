# Informe de traspaso — WhatsApp Fase 1 (F1) en GlowApp

**Fecha:** 2026-12-28 · **Repo:** `C:\dev\glowapp-landing` (remoto `github.com/Diegoromerov/glowapp-firebase`, rama `main`)
**Backend:** Express + Postgres en Railway (`glowapp` → servicio `glowapp-api`, entorno `production`, root `/backend`, Dockerfile). URL pública: `https://glowapp-api-production.up.railway.app`
**Apps Flutter:** `apps/glow_provider` (prestador), `apps/glow_client` (cliente), paquete compartido `packages/glow_core`.
**Para quién:** otro agente/IA que continúe el trabajo. Los IDs no son secretos; los secretos viven solo en Railway.

---

## 1. Qué es la Fase 1 (alcance)

Del plan `.hermes/plans/2026-12-27_030000-whatsapp-recordatorios-y-aura-agendando.md`:

> **F1 Recordatorios**: plantillas utility, opt-in en reserva/settings, cron 24 h/2 h, botones Confirmar/Cancelar, "Ajustes WhatsApp" en app prestador, cuota y packs. Resultado: paridad de recordatorios con competidores.

La Fase 0 (infra: webhook firmado, cliente Cloud API, outbox, tablas base) ya estaba hecha antes de este trabajo. **F2 (Aura WhatsApp / IA que agenda) NO se ha empezado**.

---

## 2. Contexto Meta / credenciales

| Dato | Valor |
|---|---|
| App Meta (caso de uso "Conectar en WhatsApp") | App ID `1628866635676633` |
| Portafolio comercial | "Glowapp Colombia", `business_id=1930831928046071` (admin: Sonia Herrera) |
| WABA / messaging account ID | `1084629564682626` |
| Número de PRUEBA (sandbox) | `+1 (555) 204-3066`, Phone Number ID `1581056045087497` — **solo 5 destinatarios autorizados** |
| Webhook registrado en Meta | `https://glowapp-api-production.up.railway.app/api/webhooks/whatsapp` (campo `messages` suscrito, v27.0) |
| Token | System User, **no expira**, permisos `whatsapp_business_management`, `whatsapp_business_messaging`, `manage_app_solution`, `whatsapp_business_manage_events`, `public_profile` (NO tiene `business_management`) |

Variables en Railway (production) — ya cargadas y verificadas contra Graph API:

```
META_WHATSAPP_APP_ID=1628866635676633
META_WHATSAPP_APP_SECRET=<32 chars>
META_WHATSAPP_VERIFY_TOKEN=<42 chars, sin espacios>
META_WHATSAPP_ACCESS_TOKEN=<204 chars, EAA…>
META_WHATSAPP_WABA_ID=1084629564682626
META_WHATSAPP_PHONE_NUMBER_ID=1581056045087497
FEATURE_FLAGS={"whatsapp_salon":true}
```

Opcionales NO definidas (tienen default o son de fases futuras): `META_WHATSAPP_GRAPH_VERSION` (default `v21.0` en el cliente; Meta entrega webhooks v27.0), `META_WHATSAPP_TEMPLATE_24H`, `META_WHATSAPP_TEMPLATE_2H`, `META_WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_TOKEN_KEY`, `WHATSAPP_ENABLED`, `WHATSAPP_REMINDERS_INTERVAL_MS`, `WHATSAPP_OUTBOX_INTERVAL_MS`.

**Staging NO tiene ninguna variable META_WHATSAPP_*.** Todo lo probado es producción.

**La app Meta NO está publicada (modo desarrollo)**: los webhooks reales con mensajes de clientes no se entregan hasta pasar la app a Live; mientras tanto solo llegan eventos de prueba enviados desde el panel (botón *Probar* en el campo `messages`). La verificación de empresa por documentos (RUT/Cámara de Comercio) está **aplazada por decisión del dueño**. Sin verificar, los límites son: 250 clientes únicos/24 h por portafolio, hasta 2 números, respuestas entrantes ilimitadas.

---

## 3. Commits de este trabajo (rama `main`, todos desplegados a producción)

| Commit | Contenido |
|---|---|
| `1b1565bd` | **fix**: `resolverSalon` usaba `u.telefono`, columna inexistente. La columna real de `usuarios` es `usuarios.phone` (migraciones 000 y 018). Corregido. |
| `6a835935` | **feat(whatsapp) F1 backend**: migración 233, plantillas, servicio de recordatorios, cron, botones, opt-in API, ledger en outbox, estado del salón enriquecido. |
| `821eac07` | **feat(whatsapp) cuota**: consumo atómico de `WHATSAPP_MESSAGES` al encolar (claim → `SKIPPED` + `CUOTA_AGOTADA` si no hay cupo). |
| `1e530f20` | **feat(whatsapp) F1 UI Flutter**: pantalla del prestador + interruptor opt-in del cliente. ⚠️ Este commit además convirtió `salon_shell.dart` de CRLF a LF (ruido de diff de archivo completo; sin cambio de lógica; ver §10). |

Despliegues Railway: `6a835935` SUCCESS 2026-12-28T00:05Z · `821eac07` SUCCESS 00:11Z · variable `FEATURE_FLAGS` redeploy SUCCESS 00:14Z. CI `apps-ci.yml` run `52194412361` **success** (Analyze & Tests de `glow_provider` y `glow_client`).

---

## 4. Backend — diseño implementado

### 4.1 Migración `backend/migrations/233_whatsapp_reminders.sql` (idempotente)
Solo índices de apoyo (envueltos en `DO $$ … to_regclass …` para bases nuevas/CI):
- `idx_booking_reminder_whatsapp_claim` ON `booking_reminder_deliveries (reminder_kind, channel, status, attempted_at DESC)`
- `idx_whatsapp_optins_phone_vigente` ON `whatsapp_optins (phone_e164) WHERE revoked_at IS NULL`
- `idx_whatsapp_messages_phone_out` ON `whatsapp_messages (phone_e164, creado_en DESC) WHERE direction='OUT'`

Registrada en **ambas listas** de `backend/scripts/prepareRlsDatabase.js` (`MIGRACIONES_BASE_NUEVA` y `MIGRACIONES_ARRANQUE`) — si se añade otra migración, repetir esto.

Tablas usadas (creadas en 232, F0): `whatsapp_salon_settings (salon_id PK, notificaciones_activas, recordatorio_24h, recordatorio_2h, ia_activa)`, `whatsapp_optins (tenant_id, salon_id NULL, user_id, phone_e164, consent_text, source, consented_at, revoked_at; único por phone_e164 + COALESCE(salon_id,0))`, `whatsapp_threads`, `whatsapp_messages (direction IN/OUT, kind TEMPLATE|TEXT|INTERACTIVE|STATUS, status QUEUED|SENDING|SENT|DELIVERED|READ|FAILED, wamid único, payload jsonb, next_attempt_at)`. Ledger existente: `booking_reminder_deliveries (business_profile_id, booking_id, reminder_kind, channel IN PUSH|EMAIL|WHATSAPP, provider, status PENDING|SENT|FAILED|SKIPPED, attempt_count, provider_message_id, error_code, attempted_at; UNIQUE(booking_id, reminder_kind, channel))`.

### 4.2 `backend/src/services/whatsappTemplates.js`
- `PLANTILLAS`: `APPOINTMENT_24H` → env `META_WHATSAPP_TEMPLATE_24H`, default **`recordatorio_cita_24h`**; `APPOINTMENT_2H` → `META_WHATSAPP_TEMPLATE_2H`, default **`recordatorio_cita_2h`**.
- `idiomaPlantilla(env)` → `META_WHATSAPP_TEMPLATE_LANG` o **`es_CO`**.
- `normalizarTelefono(tel)`: 10 dígitos que empiezan por 3 → `57XXXXXXXXXX`; 12 dígitos que empiezan por 57 → tal cual; cualquier otra cosa → `null` (no se envía).
- `sufijoTelefono(tel)`: últimos 10 dígitos (para comparar opt-in vs teléfono del usuario).
- `formatearFechaHora(fecha)`: `Intl.DateTimeFormat('es-CO', {timeZone:'America/Bogota', weekday, day, month, hour, minute, hour12})` → "lunes, 28 de diciembre, 3:30 p. m.".
- `construirComponentesRecordatorio({bookingId, clienteNombre, servicio, profesional, fechaHora, salon})` → array Meta:
  1. `{type:'body', parameters:[5 × {type:'text'}]}` en orden **cliente, servicio, profesional, fecha/hora, salón** (default `'Hola'`, `'tu servicio'`, `'tu profesional'`, `'la hora acordada'`, `'el salón'`; parámetros saneados y truncados a 1000).
  2. `{type:'button', sub_type:'quick_reply', index:'0', parameters:[{type:'payload', payload:'CONFIRM:<bookingId>'}]}`
  3. `{type:'button', sub_type:'quick_reply', index:'1', parameters:[{type:'payload', payload:'CANCEL:<bookingId>'}]}`
  Sin `bookingId` devuelve `null`.

**Plantilla a crear en WhatsApp Manager** (pendiente, la crea el dueño): nombre `recordatorio_cita_24h` y `recordatorio_cita_2h`; categoría **UTILIDAD**; idioma **es_CO**; cuerpo con 5 variables en el orden de arriba; dos botones de respuesta rápida (el payload lo inyecta la API, no se define en Meta).

### 4.3 `backend/src/services/whatsappReminderService.js`
**`encolarRecordatorios({ client, ahora=new Date(), env=process.env, logger=console, limite=100, cuota=null })`**
- Ventanas (`VENTANAS`): `APPOINTMENT_24H` → cita entre **+2 h y +24 h**; `APPOINTMENT_2H` → entre **+1 h y +2 h 15 min** (`2.25`).
- Query de candidatos (por cada kind): `bookings b JOIN business_profiles bp JOIN whatsapp_salon_settings st ON st.salon_id=b.salon_id JOIN usuarios uc ON uc.id=b.client_id LEFT JOIN services s / usuarios p (provider_id) / salones sl`.
  Filtros: `st.notificaciones_activas = true`, `st.<recordatorio_24h|recordatorio_2h> = true`, `b.estado::text IN ('CONFIRMADA','PENDIENTE_PAGO')`, `b.salon_id IS NOT NULL`, ventana de `scheduled_at`, `COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text) = b.id::text` (excluye hijos de productos adicionales), `uc.phone` no vacío, `EXISTS` opt-in vigente (`revoked_at IS NULL`, mismo salón o `salon_id IS NULL`, últimos 10 dígitos iguales), `NOT EXISTS` delivery WHATSAPP previo en estado `PENDING|SENT|SKIPPED` (o `FAILED` con menos de 15 min). `LIMIT $5`.
- Por candidato: normaliza teléfono → arma componentes → **claim idempotente** en el ledger:
  ```sql
  INSERT INTO booking_reminder_deliveries (business_profile_id, booking_id, reminder_kind, channel, provider, status, attempt_count, attempted_at)
  VALUES ($1,$2,$3,'WHATSAPP','META','PENDING',1,$4)
  ON CONFLICT (booking_id, reminder_kind, channel) DO UPDATE
     SET status='PENDING', attempt_count=booking_reminder_deliveries.attempt_count+1, attempted_at=$4, error_code=NULL
   WHERE booking_reminder_deliveries.status='FAILED' AND booking_reminder_deliveries.attempted_at < $4::timestamptz - INTERVAL '15 minutes'
  RETURNING id
  ```
  Sin fila → `yaRegistrados++`, sigue.
- **Cuota**: `quotaSvc.consumeUsage(String(business_profile_id), 'WHATSAPP_MESSAGES', 1)` (carga diferida de `usageMeteringService`; inyectable por `cuota` en tests). Si `allowed === false` → `UPDATE booking_reminder_deliveries SET status='SKIPPED', error_code='CUOTA_AGOTADA'`, `omitidosCuota++`, log `wa_rem_cuota`, no encola. Si el medidor **lanza error** → se registra `wa_rem_cuota_error` y **no bloquea** (se envía).
- Encola en `whatsapp_messages`: `(tenant_id, salon_id, 'OUT', phone, 'TEMPLATE', template_name, 'UTILITY', 'QUEUED', payload)` con `payload = { language, components, delivery_id, reminder_kind, booking_id }`.
- Devuelve `{ revisados, encolados, sinTelefono, yaRegistrados, omitidosCuota }`. Errores de SQL por ventana se registran (`wa_rem_error`) y no tumban la otra ventana.

**`procesarRespuestaBoton({ client, payloadBoton, salonId, tenantId, threadId, from, logger })`**
- Regex `^(CONFIRM|CANCEL):(\d{1,12})$`. Sin match o sin `salonId` → `{accion:null, aplicada:false}` sin tocar nada.
- Busca la cita **solo si `b.salon_id = $2`** (nunca cruza salones). Vigente = existe, estado no en `CANCELADA|CANCELLED|COMPLETADA|NO_SHOW`, `scheduled_at > NOW()`.
- `CONFIRM` → `UPDATE bookings SET estado='CONFIRMADA', updated_at=NOW() WHERE id=$1 AND salon_id=$2 AND estado::text NOT IN (...)`.
- `CANCEL` → `UPDATE bookings SET estado='CANCELADA', cancelado_por='CLIENTE', cancelado_at=NOW(), updated_at=NOW() ...`. **No dispara reembolsos** (limitación conocida; si la cita estaba pagada, el reembolso sigue por el flujo normal).
- Responde por texto libre (ventana 24 h abierta por el mensaje entrante) con `encolarTexto(...)` (kind TEXT, QUEUED). Cita inexistente/de otro salón/ya cerrada → texto genérico "No pudimos actualizar tu cita…". Log `wa_boton`.

### 4.4 `backend/src/crons/whatsappRemindersCron.js`
- `iniciarWhatsappRemindersCron()` cada **5 min** (`WHATSAPP_REMINDERS_INTERVAL_MS`, mínimo 60 s), `unref()`. `ejecutarWhatsappRecordatorios()` sale con `{omitido:'no_configurado'}` si `waClient.isConfigured()` es false. Corre con `runAsSystem` (rol `app_system`, BYPASSRLS).
- Arrancado en `backend/index.js` justo después de `iniciarWhatsappOutboxCron()` (log `[WA REMINDERS] recordatorios de cita cada 300 s`).

### 4.5 Cambios en servicios existentes
- `backend/src/services/whatsappInboundService.js`: `parseWebhook` agrega `botonPayload` (`m.button.payload` en respuestas de plantilla; `reply.id` en `interactive.button_reply`); se guarda en payload como `boton_payload`. Tras un INSERT nuevo (no duplicado) con `destino.salonId` y `msg.botonPayload`, llama `procesarRespuestaBoton` (errores → `wa_boton_error`).
- `backend/src/services/whatsappOutboxService.js`: al pasar a `SENT` actualiza `booking_reminder_deliveries SET status='SENT', provider_message_id=wamid, error_code=NULL WHERE id=payload.delivery_id AND status IN ('PENDING','FAILED')`; al fallar permanentemente (4xx ≠ 429 o 3er intento) `SET status='FAILED', error_code=...`. Backoff 1/5/30 min. El worker corre cada 30 s (F0).

### 4.6 API HTTP
- `GET /api/whatsapp/optin` (auth cliente) → `{success, telefono, activo, consentido_en, revocado_en, texto_version}`.
- `POST /api/whatsapp/optin` (auth) body `{salon_id?, phone?}` → crea/reactiva consentimiento; texto `CONSENT_TEXT` + versión `2026-12-whatsapp-v1`; `source='settings'`; 400 si no hay teléfono válido; 404 si el salón no existe.
- `DELETE /api/whatsapp/optin` (auth) body/query `salon_id?` → `revoked_at=NOW()`.
- Controlador `backend/src/controllers/whatsappOptinController.js`, router `backend/src/routes/whatsappOptinRoutes.js`, montado en `index.js` como `app.use('/api/whatsapp', require('./src/routes/whatsappOptinRoutes'));`.
- `GET /api/salon/:salonId/whatsapp` (flag `whatsapp_salon` + auth + rol DUEÑO/ADMINISTRADOR) ahora devuelve además `mensajes_mes`, `mensajes_enviados_mes`, `optins_activos`.
- `PUT /api/salon/:salonId/whatsapp/config` body `{notificaciones_activas, recordatorio_24h, recordatorio_2h, ia_activa}` (sin cambios de contrato).
- `GET/POST /api/webhooks/whatsapp` (F0): GET verificación `hub.verify_token`; POST valida HMAC `X-Hub-Signature-256` con `META_WHATSAPP_APP_SECRET`, responde 200 inmediato y procesa async; exento de `X-App-Audience`.

---

## 5. Frontend Flutter (UI F1)

### 5.1 Prestador — `apps/glow_provider/lib/screens/salon/whatsapp_settings_screen.dart`
`WhatsappSettingsScreen({required int salonId, bool cargarDatos = true, Map<String,dynamic>? inicial})`.
- Carga `GET /api/salon/:id/whatsapp`; muestra canal (configurado/no, modo SHARED/DEDICATED, teléfono/estado de cuenta), `mensajes_mes`, `mensajes_enviados_mes`, `optins_activos`.
- `SwitchListTile`: Recordatorios por WhatsApp (principal), Recordatorio 24 h, Recordatorio 2 h (los dos hijos deshabilitados si el principal está apagado). Tarjeta informativa "Aura por WhatsApp llegará en una próxima fase".
- Guardar → `PUT /api/salon/:id/whatsapp/config`, snackbar, recarga.
- **Entrada**: `apps/glow_provider/lib/screens/salon/salon_shell.dart`, en `_MasTab` (pestaña "Más"), acción **"Recordatorios por WhatsApp"** que hace `Navigator.push(MaterialPageRoute(builder: (_) => WhatsappSettingsScreen(salonId: salonId)))`; deshabilitada si `salonId == null`.

### 5.2 Cliente — `apps/glow_client/lib/screens/settings_screen.dart`
- Nuevo estado `_whatsappOptin`, `_whatsappOptinKnown`, `_whatsappOptinUpdating`.
- `_loadWhatsappOptin()` (llamada en `initState` y al botón refrescar) → `GET /api/whatsapp/optin` con `ApiService.getAuthHeaders()`; si no responde, queda desconocido (ícono `help_outline`, no inventa estado).
- `_setWhatsappOptin(bool)`: al activar muestra `AlertDialog` de consentimiento; luego `POST` (body `{}`) o `DELETE`; revierte el switch si la respuesta no es 2xx y muestra el error del backend.
- UI: `LuxeProfileTile(icon: Icons.chat_outlined, title: 'Recordatorios por WhatsApp', …)` en la sección COMUNICACIÓN CONCIERGE, después de "Diagnósticos de fallos".
- **No** se añadió checkbox en el formulario de reserva (queda opcional).

⚠️ No hay Flutter SDK en la máquina de desarrollo: la única verificación Dart es el CI (`push` a `main` que toque `apps/**` o `packages/**` dispara `.github/workflows/apps-ci.yml` job *Analyze & Tests* con `flutter analyze --no-fatal-infos --no-fatal-warnings` + tests existentes; los builds/deploy son manuales con `workflow_dispatch`).

---

## 6. Pruebas

`backend/src/tests/whatsappF1.test.js` (16 tests) + `whatsappF0.test.js` (22) = **38 en verde**.

```bash
cd backend
JWT_SECRET=test_secret_para_jest_1234567890 \
BIOMETRIC_ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))") \
npx jest src/tests/whatsappF1.test.js src/tests/whatsappF0.test.js
```
(Las dos variables son obligatorias: sin ellas `src/tests/setupHarness.js` revienta antes de correr.)

Cobertura F1: normalización de teléfonos, formato de fecha en Bogotá, componentes y payloads de botones, nombres/idioma por env; encolado (params del SELECT, ledger, mensaje OUT con plantilla UTILITY y delivery_id), ledger ya registrado, teléfono inválido, error SQL en una ventana no tumba la otra; cuota denegada → `SKIPPED/CUOTA_AGOTADA` sin encolar, error del medidor no bloquea; CONFIRM/CANCEL (UPDATE correcto, salón acotado, cita cancelada/ajena no se toca, texto genérico, payload desconocido no hace nada); parseo de botón de plantilla; integración inbound con hilo → UPDATE booking; outbox marca ledger SENT con wamid y FAILED con 400.

**Verificación en producción (hecha, con HTTP real):**
- `GET https://glowapp-api-production.up.railway.app/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=445566` → 200 `445566`; token incorrecto → 403.
- POST firmado con HMAC del App Secret (evento `messages` de muestra) → 200 `{received:true}`, logs `wa_in salonId=null origen="sin_salon"` y `wa_webhook inbound=1 duplicados=0 estados=0 sinSalon=1`; reenvío con mismo `wamid` → `duplicados=1`; firma falsa → 401 `firma_invalida`.
- `/api/health` → `status OK`, `database.dbMode postgres`, `commit` = último desplegado.
- Logs de arranque: `[OK] 233_whatsapp_reminders.sql`, `[WA REMINDERS] recordatorios de cita cada 300 s`, `[WA OUTBOX] worker cada 30 s`.

---

## 7. Estado de la cuota / catálogo — BLOQUEANTE DE NEGOCIO

`backend/src/config/saasCatalog.js` → cuota `WHATSAPP_MESSAGES` por plan:

| Plan | Valor actual |
|---|---|
| FREE_TRIAL | 0 |
| FREEMIUM | 0 |
| **BASIC** | **0** |
| GROWTH | 50 |
| PRO / ENTERPRISE | sin definir (undefined) |

Decisión acordada con el dueño (en el plan y en notas): **Básico $79.000 incluye Aura WhatsApp + 500 mensajes/mes**; pack de marketing 50 msgs $10.000 (add-on `WHATSAPP_MESSAGES_50`, `available:false`).

**Consecuencia:** con el catálogo así, cualquier salón en BASIC (y FREE_TRIAL/FREEMIUM) tendrá los recordatorios **omitidos por cuota** (`SKIPPED / CUOTA_AGOTADA`). No se cambió el catálogo porque afecta precios/entitlements/UI de suscripciones y es decisión de producto. **Pendiente: que el dueño confirme los números y actualizarlos** (y decidir si el add-on pasa a `available:true`).

Metering: `usageMeteringService.consumeUsage(business_profile_id, 'WHATSAPP_MESSAGES', 1)`; el `tenant_id` de `usage_metrics` es el `business_profile_id`.

---

## 8. Pendientes para cerrar F1

1. **Números de cuota del catálogo** (decisión del dueño) — ver §7.
2. **Crear las dos plantillas en WhatsApp Manager** (dueño, en su panel de Meta): `recordatorio_cita_24h` y `recordatorio_cita_2h`, categoría UTILIDAD, idioma `es_CO`, cuerpo con 5 variables en orden (cliente, servicio, profesional, fecha/hora, salón) y 2 botones de respuesta rápida. Si se elige otro nombre/idioma, definir `META_WHATSAPP_TEMPLATE_24H`, `META_WHATSAPP_TEMPLATE_2H`, `META_WHATSAPP_TEMPLATE_LANG` en Railway.
3. **Activar recordatorios por salón**: el prestador lo hace desde la app (Más → Recordatorios por WhatsApp) o `PUT /api/salon/:id/whatsapp/config {notificaciones_activas:true}` (requiere login con rol DUEÑO/ADMINISTRADOR y flag `whatsapp_salon`, ya activo).
4. **Probar de extremo a extremo con el número de prueba**: agregar hasta 5 celulares autorizados en el panel de Meta (Paso 1 Pruébalo); las citas de clientes reales no se pueden probar con el número de prueba porque solo llega a números autorizados.
5. **Número real / tarjeta / publicar app (Live)**: aplazado por el dueño (sigue en sandbox). Al agregar número real el **Phone Number ID cambia** → actualizar `META_WHATSAPP_PHONE_NUMBER_ID`.
6. Opcional: checkbox de opt-in dentro del flujo de reserva del cliente; `META_WHATSAPP_GRAPH_VERSION` alineado a v27.0 (hoy el cliente envía en v21.0 y Meta entrega webhooks v27.0).

---

## 9. Trampas / lecciones (para no repetirlas)

- `usuarios` **no** tiene columna `telefono`; es `usuarios.phone`. Otros archivos con el mismo bug preexistente (fuera de WhatsApp, no tocados): `backend/src/services/notificationService.js:230` y `backend/src/controllers/returnController.js:147,246`.
- Tests backend requieren `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY` en el entorno o el harness falla antes de correr.
- Al correr comandos en git-bash con tuberías (`| tail`) se han visto `cygheap read copy failed` / exit 127: redirigir a archivo (`> "$TMPDIR/x.log" 2>&1`) y leer aparte.
- La base de producción no es accesible por host interno (`*.railway.internal`) desde local; usar la API pública o `railway logs/variables`. No se puede consultar el esquema real de producción directamente desde el portátil.
- En git-bash/MSYS las rutas para programas nativos deben ser estilo `C:/...`; `railway` CLI está logueado y el proyecto vinculado por defecto es **staging**, así que **siempre** pasar `--environment production --service glowapp-api` en `railway variables/logs/deployment list`.
- La app Meta en desarrollo no entrega webhooks reales; para probar se usa el botón *Probar* del campo `messages` (payload de ejemplo con `phone_number_id: 123456123` y `from: 16315551181` → cae en `sin_salon`/tenant `whatsapp-shared`).
- Las migraciones van en **dos listas** de `scripts/prepareRlsDatabase.js`; y cualquier CHECK constraint que se recree en migraciones viejas debe ser tolerante (ver lección de F0 con `usage_metrics_feature_check`).
- `bookings.estado` se compara como `estado::text`; valores usados: `PENDIENTE_PAGO`, `CONFIRMADA`, `CANCELADA`, `COMPLETADA`, `NO_SHOW` (también existe legado `CANCELLED`). Columnas usadas: `scheduled_at`, `salon_id`, `business_profile_id`, `provider_id`, `service_id`, `productos_adicionales` (jsonb), `cancelado_por`, `cancelado_at`, `updated_at`.
- Cancelar por WhatsApp **no** genera reembolsos.
- El commit `1e530f20` convirtió `apps/glow_provider/lib/screens/salon/salon_shell.dart` de CRLF a LF (diff de archivo completo sin cambio de lógica). Se intentó restaurar CRLF y git (con `core.autocrlf=true`) no registró el cambio; el archivo en `HEAD` está en LF. No reescribir ese archivo completo sin necesidad.

---

## 10. Archivos tocados en F1

Backend:
- `backend/migrations/233_whatsapp_reminders.sql` (nuevo)
- `backend/scripts/prepareRlsDatabase.js` (registro de 233)
- `backend/index.js` (cron + montaje `/api/whatsapp`)
- `backend/src/services/whatsappTemplates.js` (nuevo)
- `backend/src/services/whatsappReminderService.js` (nuevo)
- `backend/src/crons/whatsappRemindersCron.js` (nuevo)
- `backend/src/services/whatsappInboundService.js` (botonPayload + llamada a botones)
- `backend/src/services/whatsappOutboxService.js` (ledger SENT/FAILED)
- `backend/src/controllers/whatsappOptinController.js` (nuevo)
- `backend/src/routes/whatsappOptinRoutes.js` (nuevo)
- `backend/src/controllers/whatsappSalonController.js` (mensajes_mes, enviados, optins_activos)
- `backend/src/tests/whatsappF1.test.js` (nuevo)

Flutter:
- `apps/glow_provider/lib/screens/salon/whatsapp_settings_screen.dart` (nuevo)
- `apps/glow_provider/lib/screens/salon/salon_shell.dart` (entrada en pestaña Más)
- `apps/glow_client/lib/screens/settings_screen.dart` (tile opt-in)

Config Railway: `FEATURE_FLAGS={"whatsapp_salon":true}`.

---

## 11. Contexto siguiente (F2, no iniciada)

Aura WhatsApp (IA que agenda/responde por WhatsApp): webhook inbound → orquestador con tools de salón (servicios, disponibilidad, profesionales, precios, horarios, RAG), propuesta con botones Confirmar/Cambiar hora antes de crear la cita (`source='WHATSAPP'`), handoff a humano, bandeja WhatsApp del salón. Reusar `whatsapp_threads.state`, `whatsapp_salon_settings.ia_activa`, cuota `AURA_QUERIES`. Requiere publicar la app / ventana de 24 h y, para clientes reales, número propio.
