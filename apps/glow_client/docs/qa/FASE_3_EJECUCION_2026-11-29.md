# Auditoría QA — Fase 3: navegación, enlaces y permisos

Fecha de auditoría: 2026-11-29; validación y despliegue QA: 2026-11-30
Aplicación: GlowApp Cliente (`apps/glow_client`)
Entorno de referencia: QA aislado en Railway. Este informe no declara un despliegue nuevo a producción.

## Alcance

Revisar enlaces compartidos y rutas de autenticación, el momento en que se solicitan permisos de notificaciones y ubicación, y la disponibilidad de Android App Links. Revisar cámara, voz y ubicación en sus flujos de uso explícito.

## Correcciones implementadas en el código

- Notificaciones: el arranque ya no pide permiso al sistema. El registro del token se hace si el permiso ya está concedido; la solicitud nueva queda para el botón explícito en Ajustes.
- Ubicación: la lectura opcional para análisis biométrico y UV ya no abre el diálogo del sistema. El permiso se solicita desde la acción explícita del mapa.
- Enlaces profundos: se reconocen login, registro, recuperación y verificación de correo como rutas públicas. Se conserva el código `ref` en registro y en invitaciones móviles.
- Firebase Hosting: se elimina `**/.*`, que impedía incluir `.well-known/assetlinks.json`; se excluye en cambio `.last_build_id` y se mantiene la exclusión de `node_modules`.

## Evidencia y resultado

| Revisión | Resultado | Evidencia / límite |
|---|---|---|
| Contratos de rutas, arranque, enlaces y AuthGate | Aprobado | 42 pruebas pasaron: `deep_link_service_test`, `ruta_arranque_test`, `routes_contract_test` y `auth_gate_test`. |
| Análisis del servicio de ubicación | Aprobado | `flutter analyze` del archivo sin incidencias. |
| Análisis focalizado de Cliente | Aprobado con observaciones | Sin errores; hay un warning por `_StubScreen` sin uso y dos infos preexistentes sobre importación interna y `const`. |
| Build web release | Aprobado | `flutter build web --release --no-pub --no-wasm-dry-run` completó. El modo WASM no fue objeto de esta validación. |
| Asset de Android App Links en artefacto | Aprobado | El artefacto real de GitHub Actions incluye `.well-known/assetlinks.json` (331 bytes); workflow copia el archivo después del build Flutter y `upload-artifact` incluye archivos ocultos. |
| Despliegue de Railway QA | Aprobado | Commit `5e1c9cb` en `main`; Railway `glow-client-qa` y `glowapp-api-qa` finalizaron en `SUCCESS` en `qa-isolated`. QA respondió HTTP 200 en `/`, `/auth/register?ref=QA-AUDIT`, `/.well-known/assetlinks.json` y `main.dart.js`; el JS incluye la ruta de recuperación de contraseña. |
| Firebase Hosting staging | Aprobado | Workflow `46358503871`, job `Deploy glow_client` en `SUCCESS`. Preview temporal: [glowapp-client--staging-kqjhojz2.web.app](https://glowapp-client--staging-kqjhojz2.web.app). Con consulta sin caché, `/.well-known/assetlinks.json` respondió HTTP 200, 331 bytes y el JSON esperado. Expira en 7 días. |
| Digital Asset Links API | Aprobado para dominio QA | Google devuelve una declaración `delegate_permission/common.handle_all_urls` para el dominio staging, paquete `com.glowapp.glow_client` y huella QA configurada. Esto valida la declaración pública; no sustituye la comprobación de huella del APK instalado. |
| APK Android de QA | No generada | Workflow `46359989451`: firma QA y configuración de Google Services pasaron; `Build Android APK (Release)` permaneció activo más de 13 minutos sin logs parciales y se canceló. No hay APK ni certificado descargable para cotejo. El build web sí terminó en `SUCCESS`. |
| App Links en producción | Pendiente | `https://glowapp-client.web.app/.well-known/assetlinks.json` todavía devuelve `[]`. No se ejecutó el canal `live`; no se afirma que esté publicado en producción. |
| Verificación Android instalada | No verificada | No se encontró `adb` ni dispositivo/emulador. La huella QA es efímera; no se afirma que coincida con Play App Signing. |
| Permisos dinámicos en Android/iOS | No verificados en dispositivo | Se verificó el flujo en código, pero no una matriz del SO en hardware o emuladores. |
| iOS Universal Links | Pendiente de alcance | No se confirmó entitlement `associated-domains`; depende de confirmar distribución iOS. |

## Estado de despliegue

Los commits `5e1c9cb` (correcciones de fase 3), `6847642` (copiar el asset al build Flutter) y `c6c63b6` (incluir dotfiles en el artefacto) están en `main`. El primero quedó desplegado en Railway QA. El workflow manual publicó el canal temporal Firebase `staging`; verificación HTTP con parámetro anti-cache mostró el JSON completo. El workflow acabó como `cancelled` porque se detuvo el job de APK QA que seguía ejecutándose; los jobs de Analyze & Tests, build web y deploy staging finalizaron en `SUCCESS`. Producción sigue respondiendo `[]`. El JSON de QA usa una huella de firma QA y no prueba la huella de Play ni la verificación en una app instalada.

## Pendientes para cerrar fase 3

1. Confirmar la huella de firma Android de distribución (Play App Signing si aplica), actualizar el JSON con esa huella y ejecutar el workflow `live` cuando esté validada; producción actualmente devuelve `[]`.
2. Confirmar la huella de firma de la distribución Android (Play App Signing si aplica) y alinear el archivo publicado.
3. Resolver la demora del job Android release, generar la APK QA y cotejar su certificado con la declaración staging; después instalarla y verificar App Links y permisos en Android real/emulador. Validar iOS Universal Links si iOS entra en el alcance.
4. Comprobar manualmente mapa, cámara, voz y notificaciones con permisos concedidos, denegados y denegados permanentemente.
