# Arquitectura — Nuevo flujo de reserva para SALONES (lado cliente)

> **Estado:** diseño / arquitectura. **No se modifica código en este paso.**
> El flujo de reserva de **proveedores/prestadores se conserva intacto**; se crea un flujo paralelo para salón.

**Objetivo:** permitir que un cliente reserve un servicio en un **salón** (punto físico) eligiendo **profesional**, con disponibilidad real (salón ∩ profesional), dirección fija del salón, venta cruzada de productos **GlowApp** (no del salón) pagados por pasarela con domicilio, y **pago del servicio en el punto físico** (reserva ejecutada, pago pendiente, sin Wompi para el servicio).

**Stack:** Flutter (cliente) · Express/Sequelize/PostgreSQL (backend) · Wompi (solo productos y reservas de proveedor).

---

## 0. Restricciones y alcance

- `apps/glow_client/lib/screens/booking_screen.dart` (wizard actual de 4 pasos, 2304 líneas) **no se toca**; sigue siendo exclusivo del flujo de proveedores.
- Nuevo flujo = pantallas nuevas (p. ej. `apps/glow_client/lib/screens/salon_booking/`), ruta nueva `/salon-booking`, con widgets/componentes reutilizados (selección de servicios, calendario, grilla de horarios, resumen).
- Backend: se **agrega** superficie nueva; las rutas y reglas actuales de proveedor (`createBooking`, `getProviderSlots`) no cambian de comportamiento para quien no envíe el nuevo modo.
- Migraciones nuevas aditivas (no destructivas).

---

## 1. Contexto verificado (referencias)

| Pieza | Dónde | Detalle |
|---|---|---|
| Wizard proveedor | `apps/glow_client/lib/screens/booking_screen.dart` | 4 pasos: 1 Cuándo y Dónde (servicio, sede si hay >1, calendario, slots), 2 Dirección y Notas (dirección **obligatoria** “dónde llegará el prestador”, líneas 815-919, 289-296), 3 Productos (cross-selling + courier, 1314-1712), 4 Confirmación (1713-1890) |
| Creación | `booking_screen.dart:265-457` → `api_service.dart:556-602` | `POST /api/bookings` con `provider_id, service_id(s), scheduled_at, service_address, notes, salon_id, productos_adicionales, product_delivery_*` |
| Pago | `booking_screen.dart:408-428` | `showWompiCheckoutSheet(...)` sobre `valor_bruto` del booking |
| Estado reserva | `bookingController.js:744-762` | `estado='PENDIENTE_PAGO'`, `payment_status` null; webhook Wompi → `estado='CONFIRMADA', payment_status='paid'` (`bookingController.js:2212-2227`) |
| Ocupación de agenda | `bookingStateConstants.js:12` | `ESTADOS_QUE_OCUPAN_AGENDA = ['PENDIENTE_PAGO','CONFIRMADA','EN_PROGRESO']` |
| Recordatorio de pago abandonado | `crons/abandonedCartCron.js:88` | Envía “completa tu pago” a bookings `PENDIENTE_PAGO` + `business_profile_id NOT NULL` |
| Slots | `providerController.js:543-758` | `GET /api/providers/:id/slots?date&service_id&salon_id`. `getColombiaSchedule(weekly_schedule, active_*_hour)` ∩ `intersectColombiaSchedules(..., salones.horario_atencion, date)` (líneas 726-744; `bookingCalendar.js:53-110`). Ocupación por citas del día del `provider_id` (700-715). Audiencia cliente exige sede pública (`salonVisibleEnMarketplace`, 670-676) |
| Validación createBooking por salón | `bookingController.js:249-374` | Servicios de una sola sede/negocio; `salon_id` debe pertenecer al negocio del `provider_id` (vía `business_profiles.provider_id` **o** `memberships` ACTIVE del `provider_id`); `salon_id` obligatorio si hay >1 sede; sede pública para audiencia cliente |
| Agenda del salón | `bookingController.js:843-937` | `GET /api/bookings/provider` con `x-active-salon-id`: ve las citas quien es `provider_id` **o** miembro ACTIVE (OWNER/ADMIN/MANAGER/MEMBER/VIEWER) del `business_profile_id` |
| Ficha de salón | `providerController.js:404-425` | `provider.id = id_dueno`, `is_salon:true`, `salons:[{id,name,address,city}]`, `services` con `salon_id` |
| Horario salón | `salones.horario_atencion` JSONB (`198_salon_business_hours.sql`) | por día `{open, start:'HH:MM', end:'HH:MM'}` (ver `bookingCalendar.js:88-108`) |
| Horario profesional | `perfiles_prestador.weekly_schedule` JSONB (`135`) + `active_start_hour/active_end_hour` | por día `{activo, inicio, fin}` (ver `bookingCalendar.js:53-84`) |
| Equipo / pertenencia | `memberships (user_id, business_profile_id, role, status)` (`082`, `114`) | roles OWNER/ADMIN/MANAGER/MEMBER/VIEWER; `MEMBER` = “Personal” |
| Servicios | `services (id uuid, provider_id, business_profile_id, salon_id, price, duration_minutes, is_active, ...)` | el `salon_id` es la sede del servicio; `provider_id`/`business_profile_id` = prestador/negocio |
| Productos tienda | `productos`, `pedidos_tienda`, `detalles_pedido_tienda`; rutas `productRoutes.js:50-66` | `POST /api/store/envio/cotizacion`, `POST /api/store/checkout` (`createOrder`), `POST /api/store/orders/:id/pay` (`payOrder`), webhook `/api/payments/store-webhook` |

---

## 2. Decisiones de arquitectura (resumen)

| # | Decisión |
|---|---|
| D1 | Flujo cliente de salón = pantallas nuevas (`SalonBookingScreen` + subwidgets). `BookingScreen` proveedor intacto. |
| D2 | **Profesionales del salón** = usuarios con `perfiles_prestador` (su horario `weekly_schedule`/`active_*_hour`) + `memberships` ACTIVE en el `business_profile` del salón (rol `MEMBER` u otro). La lista de profesionales del salón se gestiona en la app del salón (Equipo). |
| D3 | **Servicios que presta cada profesional** = tabla puente configurable `salon_service_professionals (salon_id, professional_id, service_id, activo)`. Editable desde la app del salón (Equipo → profesional → servicios). Si un servicio no tiene filas → fallback configurable (propuesta: todos los profesionales activos del salón). |
| D4 | **Disponibilidad** = intersección `salones.horario_atencion` ∩ `perfiles_prestador.weekly_schedule` del profesional elegido, menos citas activas de ese profesional (la lógica ya existe en `bookingCalendar.js` + `getProviderSlots`, invocada con `providerId = profesional`). |
| D5 | **Dirección**: solo lectura desde el salón (`salones.direccion`, `ciudad`, `latitude/longitude`). El backend fija `service_address` con la dirección del salón; el cliente no la edita. |
| D6 | **Venta cruzada = pedido GlowStore de GlowApp** (no del salón): el cliente entiende “Vendido por GlowApp”; se paga por Wompi y se envía a domicilio. Se reutiliza el flujo de `pedidos_tienda` (`createOrder` + `payOrder` + cotización de envío). Se separa del `booking`. |
| D7 | **Servicio: pago en punto físico**. Nueva modalidad de pago en `bookings` (`payment_mode = 'AT_SALON'`), `estado = 'CONFIRMADA'` (ocupa agenda) y `payment_status = 'pending_at_salon'`. Sin Wompi para el servicio. El salón cobra al atender (Caja) y al marcarlo se actualiza `payment_status`. |
| D8 | El **booking del salón registra el profesional**: `provider_id = professional_id` (usuario con `perfiles_prestador`), `salon_id = salon`, `business_profile_id = salón.business_profile_id`. Así notificaciones/agenda del profesional y del salón funcionan con lo existente. |

---

## 3. Flujo nuevo — 5 pantallas

Orden propuesto (confirmar con negocio):

```
[1] Servicio                → elegir 1+ servicios del salón (reusa la lista actual)
[2] Profesional + Fecha/Hora → elegir profesional que PRESTA el servicio; calendario y franjas
                               = (horario salón ∩ horario profesional) − citas del profesional
[3] Dirección del salón      → SOLO LECTURA: dirección, ciudad, mapa (no editable)
[4] Venta cruzada GlowApp    → productos opcionales; “Vendido y enviado por GlowApp”;
                               dirección/ciudad de entrega + cotización courier
[5] Confirmación             → resumen completo y desglose exacto; Confirmar
                               → crea booking (AT_SALON, pago pendiente)
                               → si hay productos: crea pedido GlowStore + Wompi (solo productos+envío)
```

### Pantalla 1 — Servicio (OK, se conserva)
- Reutiliza `_buildServiceSelectionList` (selección múltiple, `booking_screen.dart:1946-2051`) y el filtro por `salon_id` (1952-1955).
- Entrada: ficha del salón (`is_salon == true`) con `providerId = id_dueno`, `salonId`, `services`, `salons` (igual que hoy, `provider_detail_screen.dart:1650-1659`).
- Si el salón tiene >1 sede: selector de sede (igual que hoy `927-955`). Para el flujo salón con `is_salon`, normalmente `salons` viene con 1 ítem.
- Ajuste propuesto: mover fecha/horario a pantalla 2 (dependen del profesional). **Pendiente de confirmar**.

### Pantalla 2 — Profesional + fecha/hora
- **Lista de profesionales que pueden realizar los servicios elegidos**:
  - `GET /api/salons/:salonId/professionals?service_id=...` → `[{id, nombre, avatar_url, puede_servicio}]` o filtrada ya.
  - Cada tarjeta: foto, nombre, (opcional rating), estado “Disponible hoy/esta semana”.
  - Si el salón tiene **un solo** profesional → autoselección (o mostrar tarjeta única).
  - Si hay **uno elegido**, se consultan slots: `GET /api/providers/:professionalId/slots?date=...&service_id=...&salon_id=...` (ya existente; el profesional es `usuarios` con `perfiles_prestador` y miembro ACTIVE del negocio del salón → pasa las validaciones de `getProviderSlots` `providerController.js:570-697` e intersecta horarios `718-744`).
- **Calendario + grilla de horas** (reusar `_buildCalendarCard` / `_buildTimeSelector` / `_buildTimeSlotButton`, líneas 971-1270).
- Reglas:
  - Si el día/hora no cae en la intersección → no hay slots (la API ya devuelve `slots: []`).
  - Servicio no configurado para el profesional → el profesional no aparece o queda deshabilitado.
- Dependencias nuevas:
  - Tabla `salon_service_professionals` (ver §4.2).
  - Índice/consulta de citas del profesional por día (ya existente en `getProviderSlots`, líneas 700-715; hoy filtra sólo por `provider_id`).

### Pantalla 3 — Dirección (solo lectura)
- Datos: `salones.direccion`, `ciudad`, `latitude/longitude` (y mapa; en la ficha ya se muestran).
- Sin `TextField`, sin botones de dirección habitual/otra.
- `service_address` del booking se envía/deriva de la dirección del salón (backend la valida/normaliza).
- Opcional: botón “Ver en el mapa” / abrir en mapas externos.

### Pantalla 4 — Venta cruzada (GlowApp Store)
- Los productos ya vienen de `_loadRecommendedProducts` (hoy `GET /api/products?...` — verificar endpoint).
- **Aclaración obligatoria de vendedor**: etiqueta “Vendido y enviado por **GlowApp**” (no por el salón); el salón solo presta el servicio.
- Si el cliente agrega productos:
  - Pide dirección + ciudad de entrega (parte actual `_shippingAddressController` / `_shippingCityController`).
  - Cotización: `POST /api/store/envio/cotizacion` (existente, `booking_screen.dart:512`).
  - **Pago por pasarela separada**: se crea un pedido GlowStore (`POST /api/store/checkout`) y se paga con `POST /api/store/orders/:id/pay` (Wompi). **No** se incluye en el `booking` del servicio.
- El `booking` del salón NO lleva `productos_adicionales` (o los lleva vacíos) → el monto del servicio queda solo del servicio.
- Alternativa a evaluar: mantener `productos_adicionales` en booking pero con `payment_mode` distinto — **descartado** por acoplar el cobro del servicio al Wompi; se recomienda el pedido GlowStore separado (§5).

### Pantalla 5 — Confirmación (resumen exacto)
- Debe mostrar tal cual:
  - Servicio(s), profesional elegido, fecha y hora, sede/dirección.
  - **Valor a pagar en el salón** (servicios: `valor_bruto` con IVA si aplica) → “Pago en el salón (punto físico): $X — pagas al atender”.
  - **Valor a pagar ahora (solo si hay productos)**: subtotal productos + envío → botón “Pagar productos y envío” (Wompi).
  - Desglose completo (base, IVA si aplica, envío, total) sin cálculos locales: todo del backend.
  - Confirmar → crea el booking con `payment_mode='AT_SALON'` (sin Wompi) y, si hay productos, el pedido GlowStore+pago.
- **Error actual en esta pantalla (por diagnosticar):** la pantalla 4 actual (Confirmación del wizard de proveedor) presenta un error desconocido según reporte del usuario. **Antes de construir la nueva** hay que capturar: mensaje y stack de la consola del navegador/Flutter y el request/response (`/api/bookings` o `showWompiCheckoutSheet`). Sospechosos a revisar (sin tocar código aún):
  - `_confirmBooking` (`booking_screen.dart:265-457`): `totalBookingPrice <= 0` → `Exception('El servidor no devolvió el monto de la reserva')` (línea 380-382) — si el `valor_bruto` viniera 0.
  - `showWompiCheckoutSheet` con `bookingId` vacío / `booking_id` ausente (línea 366-369).
  - Error de `crearReservaConCatalogoFresco` y `SERVICES_NOT_FOUND`.

---

## 4. Modelo de datos propuesto (migraciones aditivas)

### 4.1 `bookings` — modalidad de pago
```sql
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(20) NOT NULL DEFAULT 'GATEWAY';
-- CHECK (payment_mode IN ('GATEWAY','AT_SALON'))
```
- `GATEWAY` = comportamiento actual (proveedor / web) sin cambios.
- `AT_SALON` = reserva creada con pago pendiente en punto físico:
  - `estado = 'CONFIRMADA'` (ocupa agenda; ver `ESTADOS_QUE_OCUPAN_AGENDA`).
  - `payment_status = 'pending_at_salon'` (o nueva convención; revisar consumidores que comparan `=== 'paid'`).
  - Al cobrar en el salón (Caja / cierre de cita): `payment_status = 'paid'` y `payment_mode` permanece.
- Riesgos a cubrir al implementar:
  - `abandonedCartCron.js:88` (recordatorio “completa tu pago”) debe excluir `payment_mode='AT_SALON'`.
  - `getProviderBookings` devuelve `payment_status` tal cual; UI debe mostrar “Pago pendiente en salón”.
  - `paymentRoutes.js`/webhook: no aplica (no hay transacción Wompi del servicio).
  - Verificar que las transiciones de estado (check-in, EN_PROGRESO, COMPLETADA) no exijan `payment_status='paid'` (p. ej. `bookingController.js:1575`, `1649-1652`, `creditController.js:114`).

### 4.2 `salon_service_professionals` — servicios por profesional
```sql
CREATE TABLE IF NOT EXISTS salon_service_professionals (
  id BIGSERIAL PRIMARY KEY,
  salon_id INTEGER NOT NULL REFERENCES salones(id) ON DELETE CASCADE,
  professional_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (salon_id, professional_id, service_id)
);
```
- Configurable desde la app del salón (Equipo → Profesional → servicios habilitados).
- Regla de lectura:
  - `GET /api/salons/:id/professionals?service_id=S` → profesionales con `activo=true` en `salon_service_professionals` para `(salon, S)`; si **no hay ninguna fila** para ese servicio en el salón → fallback: profesionales activos del salón (`memberships` ACTIVE + `perfiles_prestador`).
  - Validación en `createBooking` (modo salón): el `provider_id`/profesional debe poder prestar `service_id` según esta tabla (si está configurada).
- Nota: `services.salon_id` ya define la sede del servicio; no se modifica `services`.

### 4.3 Profesionales del salón (sin tabla nueva obligatoria)
- Candidatos = `memberships (business_profile_id del salón, status='ACTIVE', role IN ('OWNER','ADMIN','MANAGER','MEMBER'))` ∩ `usuarios.id = perfiles_prestador.id` con `estado_operativo='HABILITADO'`, `estatus_verificacion='APROBADO'`, `is_active=true`.
- Su horario individual se edita hoy en `perfiles_prestador.weekly_schedule` + `active_start_hour/end_hour` (el dueño solo edita su perfil hoy; para empleados habría que permitir edición por parte del salón — ver §9 abierto).
- El dueño (`id_dueno`) también puede figurar como profesional si tiene `perfiles_prestador`.

---

## 5. Contrato de APIs

### 5.1 Nuevas
| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/salons/:salonId/professionals?service_id=<uuid>` | Lista profesionales (activos) que pueden prestar el servicio. Devuelve `id`, nombre, avatar, `puede_servicio`. |
| POST | `/api/bookings/salon` **o** `POST /api/bookings` con `payment_mode:'AT_SALON'` | Crear reserva de salón con pago pendiente en punto físico. Recomendado: nuevo campo `payment_mode` + `professional_id` en el body, manteniendo `createBooking` (validación extra en rama `AT_SALON`), o controlador `createSalonBooking` separado para no tocar el flujo proveedor. |
| GET | `/api/salons/:salonId/booking-config` (opcional) | Dirección, sede, servicios habilitados por profesional, etc. para la pantalla. |

### 5.2 Reutilizadas tal cual
- `GET /api/providers/:professionalId/slots?date&service_id&salon_id` — disponibilidad profesional ∩ salón.
- `GET /api/providers/:id` — ficha del salón (`is_salon`, `salons`, `services`).
- `POST /api/store/envio/cotizacion`, `POST /api/store/checkout`, `POST /api/store/orders/:id/pay`, webhook `/api/payments/store-webhook` — productos GlowApp.
- `GET /api/products` (o el endpoint real que usa `_loadRecommendedProducts`) — catálogo de venta cruzada.
- `GET /api/bookings/client`, `BookingTrackingScreen` — seguimiento de la reserva.

### 5.3 Payload propuesto de creación (reserva de salón)
```json
{
  "provider_id": "<professional user id>",
  "salon_id": 17,
  "service_ids": ["<uuid>"],
  "scheduled_at": "2026-12-20T15:00:00-05:00",
  "payment_mode": "AT_SALON",
  "notes": "opcional"
}
```
- El backend fija `service_address` = `salones.direccion` (no se acepta la del cliente).
- `provider_id` debe ser el profesional elegido (no el `id_dueno`), con la validación de pertenencia al negocio del salón (§1, `bookingController.js:268-311` funciona porque exige `memberships` ACTIVE del provider_id en el `business_profile`).

---

## 6. Recomendación de implementación (por capas)

1. **BD (migraciones nuevas):** `bookings.payment_mode`, `salon_service_professionals`; índices.
2. **Backend lectura:** endpoint `professionals` (por servicio) + reusar `getProviderSlots` (no tocar lógica).
3. **Backend escritura:** rama `payment_mode='AT_SALON'` en `createBooking` (o controlador nuevo) que:
   - valida profesional ↔ servicio (tabla puente),
   - valida pertenencia del profesional al negocio del salón (ya lo hace 268-311),
   - no requiere `service_address` del cliente (usa dirección del salón),
   - fija `estado='CONFIRMADA'`, `payment_status='pending_at_salon'`, `payment_mode='AT_SALON'`,
   - no crea transacción Wompi ni notifica pagos.
4. **Backend salvaguardas:** excluir `AT_SALON` del `abandonedCartCron`; revisar validaciones que asuman `payment_status='paid'` para agendar/atender.
5. **Marcar pagado por el propietario → Caja (decisión 4):**
   - Nuevo endpoint `PATCH /api/bookings/:id/pay-at-salon` (auth salón; roles que registran caja: DUEÑO/ADMINISTRADOR/RECEPCIONISTA/MANAGER, `cajaController.js:20-21`).
   - Al marcar pagado: `bookings.payment_status = 'paid'` (mantiene `payment_mode='AT_SALON'`) **y** se registra un movimiento en `caja_movimientos` (tipo `INGRESO`, concepto `SERVICIO`, `monto = valor_bruto`, `booking_id = booking.id`, `persona_id` = profesional, `metodo_pago` elegido por el propietario, `constancia_ref` con la numeración local existente `nuevaConstancia`, idempotente por `booking_id`).
   - La Caja ya lee `caja_movimientos` (`cajaController.js:80-192`) → el ingreso queda reconocido como pago en el resumen y en “Constancias de pago” sin código adicional en la consulta.
   - La agenda del salón muestra la cita como “Pago pendiente en salón” hasta que el propietario la marca pagada.
6. **Cliente (nuevo):** `SalonBookingScreen` (5 pasos) reusando widgets; ruta `/salon-booking`; entrada desde `ProviderDetailScreen` cuando `is_salon == true` (sin tocar el flujo prestador para `is_salon == false`).
7. **Configuración salón (app `glow_provider`):** pantalla de “Equipo → profesional → servicios que presta” y edición de horario del profesional.
8. **Productos:** la pantalla 4 llama a GlowStore checkout/pay para productos; el booking queda sin productos.
9. **Pruebas:** unit/integration backend (crear reserva AT_SALON → estado, agenda, sin Wompi; slots intersección; profesionales por servicio; pedido GlowStore separado; marcar pagado → movimiento caja), widget tests de las 5 pantallas, contrato API.

---

## 7. Decisiones confirmadas por el usuario (cerradas)

| # | Decisión |
|---|---|
| 1 | **Fecha/hora va en la pantalla 2**, junto a la selección de profesional (lo recomendado). Pantalla 1 = solo servicio (+ sede si hay >1). |
| 2 | **El dueño es seleccionable como profesional** (si es elegible: `estado_operativo='HABILITADO'`, `is_active=true`; `evaluarElegibilidadReserva` permite `estatus_verificacion` null, `bookingEligibility.js:38-46`). Si no tiene fila en `perfiles_prestador`, su horario cae a los defaults `active_start_hour/end_hour` (6–20) ∩ `salones.horario_atencion`. |
| 3 | **Fallback de servicios por profesional**: si un servicio no tiene filas en `salon_service_professionals`, aplican **todos los profesionales activos** del salón. |
| 4 | **Pago en punto físico**: la reserva nace `payment_status='pending_at_salon'`; cuando **el propietario la marca como pagada**, pasa a `payment_status='paid'` y queda **reconocida en Caja** como ingreso (ver §6.5). |
| 5 | **Productos**: pedido GlowStore separado con Wompi (confirmado implícitamente; sin comisión del salón). |
| 6 | **`provider_id` de la reserva = profesional** elegido (confirmado en el diseño). |

## 8. Diagnóstico del error en la pantalla 5 (consola aportada)

Consola recibida (Chrome, app cliente):
- `⚠️ No se pudo leer el nivel: Exception: 401 UNAUTHORIZED` ×2 → viene de `RewardsService.obtenerNivel()` (`packages/glow_core/lib/src/services/rewards_service.dart:183-193`) → `GET /api/rewards/nivel` responde 401; **el catch devuelve null y no bloquea**. Se dispara desde `ChipClub` (`apps/glow_client/lib/widgets/chip_club.dart:60`, usado en `providers_screen.dart:2677`). No es el error de la pantalla de confirmación.
- `Cross-Origin-Opener-Policy policy would block the window.postMessage` ×2 → aviso del popup de Google/Firebase Auth; benigno.
- `FCM token registrado` → último log; **no aparece ningún error de `/api/bookings` ni de `showWompiCheckoutSheet`** en el fragmento aportado.

**Conclusión:** con este log no se reproduce el error de la quinta pantalla; el único 401 es de `/api/rewards/nivel` (no bloqueante). Para diagnosticarlo hace falta: mensaje/snackbar exacto que ve el usuario, o el error rojo con stack de consola al pulsar “Confirmar y Pagar” (incluir la petición que falla: URL + status + body). Se revisará antes de construir la nueva pantalla 5.
