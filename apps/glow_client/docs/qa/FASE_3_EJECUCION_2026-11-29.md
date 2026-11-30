# Auditoría QA — Fase 3: navegación, enlaces y permisos

Fecha de auditoría: 2026-11-29; despliegue QA verificado: 2026-11-30  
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
| Asset de Android App Links en artefacto/QA | Aprobado parcialmente | `build/web/.well-known/assetlinks.json` existe; Firebase config es JSON válido y Railway QA sirve el asset con HTTP 200 (331 bytes) y huella QA. |
| Despliegue de Railway QA | Aprobado | Commit `5e1c9cb` en `main`; Railway `glow-client-qa` y `glowapp-api-qa` finalizaron en `SUCCESS` en `qa-isolated`. QA respondió HTTP 200 en `/`, `/auth/register?ref=QA-AUDIT`, `/.well-known/assetlinks.json` y `main.dart.js`; el JS incluye la ruta de recuperación de contraseña. |
| App Links en producción | Pendiente | La observación anterior de `glowapp-client.web.app` devolvía HTTP 200 con cuerpo `[]`. La corrección requiere despliegue manual de Firebase Hosting y comprobar el contenido publicado. |
| Verificación Android instalada | No verificada | No se encontró `adb` ni dispositivo/emulador. La huella QA es efímera; no se afirma que coincida con Play App Signing. |
| Permisos dinámicos en Android/iOS | No verificados en dispositivo | Se verificó el flujo en código, pero no una matriz del SO en hardware o emuladores. |
| iOS Universal Links | Pendiente de alcance | No se confirmó entitlement `associated-domains`; depende de confirmar distribución iOS. |

## Estado de despliegue

El commit `5e1c9cb` está en `main` y quedó desplegado en Railway QA. No se disparó el workflow manual de Firebase Hosting; por tanto, el ajuste de `assetlinks.json` no está publicado en Firebase Hosting de producción. El despliegue QA no demuestra la validez de la huella de firma de Play ni la verificación en una app instalada.

## Pendientes para cerrar fase 3

1. Publicar mediante el workflow manual de Firebase Hosting y comprobar que `/.well-known/assetlinks.json` devuelve el JSON esperado.
2. Confirmar la huella de firma de la distribución Android (Play App Signing si aplica) y alinear el archivo publicado.
3. Ejecutar verificación de App Links y pruebas de permisos en Android real/emulador; validar iOS Universal Links si iOS entra en el alcance.
4. Comprobar manualmente mapa, cámara, voz y notificaciones con permisos concedidos, denegados y denegados permanentemente.
