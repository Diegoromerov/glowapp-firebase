# Tarea 14 — catálogo QA controlado

**Plan:** Fase 2, Subfase 2.1  
**Estado:** **COMPLETADA EN QA** — 2 de diciembre de 2026 (America/Bogota).  
**Objetivo:** recorrer búsqueda, ficha, disponibilidad y reserva con fixtures sintéticos; retirar todos los registros de prueba al finalizar.

## Entorno

- Railway proyecto `glowapp-qa-audit`, entorno `qa-isolated` (`4d2b0914-940e-4d7b-8292-06fc8ed96ea6`).
- Servicio `glowapp-api-qa` (`1f81f75c-fb2c-44bd-895a-5b6d21b7aec0`), API `https://glowapp-api-qa-qa-isolated.up.railway.app`.
- Commit de la aplicación durante la prueba: `90f767112bf7e23fa179d5ee95a74be8cfe0c1cb`.
- Health antes de probar: HTTP 200, `status=OK`, `env=staging`, PostgreSQL disponible y `dbMode=postgres`.

## Recorrido ejecutado

Inventario inicial de solo lectura: cero prestadores activos aprobados, cero servicios activos y cero reservas.

Se insertaron temporalmente, en una transacción de QA, una identidad sintética `CLIENTE`, otra `PRESTADOR`, el perfil profesional aprobado/habilitado y un servicio de prueba. Los correos aleatorios usaron exclusivamente `@example.test`; no se asociaron Firebase, buzones ni datos de personas reales. La cuenta cliente recibió dentro del proceso una JWT de API con vigencia de cinco minutos; no se imprimió ni persistió el token.

| Paso | Resultado observado |
|---|---|
| `GET /api/providers` con coordenadas QA | HTTP 200; aparece el fixture y `can_receive_bookings=true`. |
| `GET /api/providers/:id` | HTTP 200; ficha elegible y un servicio activo. |
| `GET /api/providers/:id/slots` | HTTP 200; fecha 2026-12-04 y 20 horarios disponibles. |
| `POST /api/bookings` como audiencia `client` | HTTP 200; reserva creada correctamente. |
| Estado almacenado | `PENDIENTE_PAGO`, `payment_status=unpaid`; no se creó checkout ni se inició pago. |

## Retiro y verificación final

En un bloque `finally`, incluso ante error de prueba, se borraron por IDs exactos la reserva, servicio, perfil, prestador e identidad cliente sintéticos. La verificación posterior encontró cero usuarios fixture, cero perfiles, cero servicios y cero reservas ligados a esos IDs.

Un nuevo inventario de solo lectura confirmó el baseline global restaurado: cero prestadores activos aprobados, cero servicios activos y cero reservas. La API QA y sus datos no requirieron cambios permanentes.

## Alcance y límites

- Se validó el recorrido de API que usa la aplicación cliente, incluida la ruta protegida de reserva, con una identidad y JWT sintéticos. No es evidencia de inicio de sesión Firebase ni de recorrido visual Flutter; esos puntos pertenecen a la validación autenticada/visual de las tareas 8 y 15.
- El perfil sintético se creó ya aprobado y habilitado para probar el catálogo y la reserva; no se probó el flujo de revisión/aprobación de prestadores.
- No se ejecutó checkout, pago, envío real de correo/SMS ni acción en producción. No se desplegó código de aplicación.

**Dictamen:** se cumple el criterio de la Tarea 14 en QA: catálogo sintético visible, búsqueda/ficha/disponibilidad/reserva correctas y fixtures retirados con el baseline restablecido.