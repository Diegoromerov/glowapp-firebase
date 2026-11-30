# Auditoría QA — Fase 3: navegación, enlaces y permisos

Fecha de auditoría: 2026-11-29; validaciones QA adicionales: 2026-11-30
Aplicación: GlowApp Cliente (`apps/glow_client`)
Entorno de referencia: QA aislado en Railway. Este informe no declara un despliegue nuevo a producción.

## Alcance

Revisar enlaces compartidos y rutas de autenticación, el momento en que se solicitan permisos de notificaciones y ubicación, y la disponibilidad de Android App Links. Revisar cámara, voz y ubicación en sus flujos de uso explícito.

## Correcciones implementadas en el código

- Notificaciones: el arranque ya no pide permiso al sistema. El registro del token se hace si el permiso ya está concedido; la solicitud nueva queda para el botón explícito en Ajustes.
- Ubicación: la lectura opcional para análisis biométrico y UV ya no abre el diálogo del sistema. El permiso se solicita desde la acción explícita del mapa.
- Enlaces profundos: se reconocen login, registro, recuperación y verificación de correo como rutas públicas. Se conserva el código `ref` en registro y en invitaciones móviles.
- Firebase Hosting: se elimina `**/.*`, que impedía incluir `.well-known/assetlinks.json`; se excluye en cambio `.last_build_id` y se mantiene la exclusión de `node_modules`.
- CSP en Railway QA: se permiten `www.gstatic.com` para la descarga de CanvasKit y `fonts.gstatic.com` para fuentes Flutter en `connect-src`; `font-src` también permite la fuente de Roboto.
- Dictado por voz: se agrega `RECORD_AUDIO` y la consulta de `RecognitionService` al manifiesto Android; en iOS se agregan las descripciones de micrófono y reconocimiento de voz requeridas por `speech_to_text`. La solicitud sigue ligada a la activación del control de voz. Requisito contrastado con la [documentación oficial de speech_to_text](https://github.com/csdcorp/speech_to_text/blob/main/speech_to_text/README.md#permissions).
- Micrófono bloqueado: el control de voz ahora explica el estado denegado permanentemente/restringido y ofrece abrir Ajustes; si el reconocimiento no está disponible, comunica el motivo con un mensaje visible.

## Evidencia y resultado

| Revisión | Resultado | Evidencia / límite |
|---|---|---|
| Contratos de rutas, arranque, enlaces y AuthGate | Aprobado | 42 pruebas pasaron: `deep_link_service_test`, `ruta_arranque_test`, `routes_contract_test` y `auth_gate_test`. |
| Análisis del servicio de ubicación | Aprobado | `flutter analyze` del archivo sin incidencias. |
| Análisis focalizado de Cliente | Aprobado con observaciones | Sin errores; hay un warning por `_StubScreen` sin uso y dos infos preexistentes sobre importación interna y `const`. |
| CI tras correcciones móviles | Aprobado | Workflow `46366727424`: análisis de `glow_core`, `glow_provider` y `glow_client`, junto con sus pruebas, finalizaron en `SUCCESS`. Los jobs de APK/Web/deploy se omitieron en este evento `push`; el APK no contiene las correcciones de voz recientes. |
| Build web release | Aprobado | `flutter build web --release --no-pub --no-wasm-dry-run` completó. El modo WASM no fue objeto de esta validación. |
| Asset de Android App Links en artefacto | Aprobado | El artefacto real de GitHub Actions incluye `.well-known/assetlinks.json` (331 bytes); workflow copia el archivo después del build Flutter y `upload-artifact` incluye archivos ocultos. |
| Despliegue de Railway QA | Aprobado | Commit `5e1c9cb` en `main`; Railway `glow-client-qa` y `glowapp-api-qa` finalizaron en `SUCCESS` en `qa-isolated`. QA respondió HTTP 200 en `/`, `/auth/register?ref=QA-AUDIT`, `/.well-known/assetlinks.json` y `main.dart.js`; el JS incluye la ruta de recuperación de contraseña. |
| Firebase Hosting staging | Aprobado | Workflow `46358503871`, job `Deploy glow_client` en `SUCCESS`. Preview temporal: [glowapp-client--staging-kqjhojz2.web.app](https://glowapp-client--staging-kqjhojz2.web.app). Con consulta sin caché, `/.well-known/assetlinks.json` respondió HTTP 200, 331 bytes y el JSON esperado. Expira en 7 días. |
| CSP de CanvasKit y fuentes en Railway QA | Desplegada; verificación HTTP aprobada | Commit `c00adc8` desplegado en `qa-isolated` (Railway deployment `ced68078`, `SUCCESS`). La respuesta de `/` incluye `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`, y `fonts.gstatic.com` en `font-src`; `flutter_bootstrap.js`, CanvasKit WASM y Roboto responden HTTP 200. No se capturó consola de navegador para una comprobación visual final. |
| Digital Asset Links API | Declaración visible; asociación no aprobada | Google devuelve una declaración `delegate_permission/common.handle_all_urls` para staging y el paquete `com.glowapp.glow_client`, pero contiene `89:3D:…:8C:BB`; la huella del APK descargado es `B7:C9:…:51:62`. La API confirma el JSON servido, no que este APK supere la verificación de Android. |
| APK Android de QA | Build correcto; firma no alineada | Workflow `46361607149`, con `deploy=false`: Analyze & Tests, build Web y build APK finalizaron en `SUCCESS`. El [artefacto `glow-client-apk`](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46361607149/artifacts/15351635362) (APK: 126.368.146 bytes; retención de 7 días) se validó con `apksigner`; esquema APK v2 válido, signer `CN=GlowApp QA`. SHA-256 del certificado: `B7:C9:83:4B:EA:2D:14:B2:4F:E0:C0:E0:3D:93:BC:49:41:DC:04:79:C8:89:4A:9B:2E:75:1E:C9:F9:1B:51:62`. |
| Coincidencia de firma y Android App Links | No aprobada | La huella del APK anterior no coincide con la única huella publicada en `assetlinks.json` (`89:3D:C1:98:B2:5F:CA:50:01:BA:16:FA:6B:D5:6E:81:64:67:60:C4:2B:25:E1:B9:1E:E8:E7:BA:89:20:8C:BB`). El workflow generaba una clave aleatoria por corrida. Por lo tanto, la declaración HTTP y Digital Asset Links API no prueban que ese APK pueda verificar App Links en Android. |
| Firma QA persistente | Pendiente | No existen los secretos `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` ni `QA_KEY_PASSWORD` en Actions. Se cambió el workflow para exigir una firma QA persistente en canales no live y no generar otra clave efímera. Hasta cargar esos cuatro secretos, el siguiente build APK QA debe fallar con un mensaje explícito. |
| App Links en producción | Pendiente | `https://glowapp-client.web.app/.well-known/assetlinks.json` todavía devuelve `[]`. No se ejecutó el canal `live`; no se afirma que esté publicado en producción. |
| Firma Android live | Pendiente y bloqueante | `gh secret list` muestra `KEYSTORE_PASSWORD`, `KEY_ALIAS` y `KEY_PASSWORD`, pero no `KEYSTORE_BASE64`. No se verificó una llave de Play App Signing ni se debe usar la huella QA como firma live. |
| Verificación Android instalada | No verificada | No se encontró `adb` ni dispositivo/emulador. El APK disponible está firmado con una clave efímera y no coincide con la declaración staging; no usarlo para certificar App Links o actualizaciones de QA. |
| Flujos de permiso en código Cliente | Revisión estática; correcciones aplicadas | Push solo llama `requestPermission()` cuando `solicitarPermiso=true`; las llamadas de arranque, login y registro usan el valor predeterminado `false`. La geolocalización opcional consulta `checkPermission()` y la solicitud está en el botón «Mi ubicación». Voz solicita después de activar el control y mostrar rationale; el estado bloqueado/restringido ofrece Ajustes y la indisponibilidad genera feedback visible. Cámara se inicializa tras aceptar el consentimiento biométrico al entrar a Captura. Se añadieron las declaraciones de micrófono/voz de Android e iOS. `dart analyze lib/src/widgets/voice_input.dart` no reporta problemas. No se encontraron pruebas automatizadas de timing/permisos de plataforma; `permisos_test.dart` cubre clasificación de errores de cámara. |
| Permisos dinámicos en Android/iOS | No verificados en dispositivo | Falta probar diálogos y comportamiento real en Android/iOS, incluidos concedido, denegado y denegado permanentemente. El APK de la corrida `46361607149` es anterior a las declaraciones de voz añadidas en este cambio y debe reconstruirse para validarlas. No hay `adb` ni dispositivo/emulador accesible en esta sesión. |
| iOS Universal Links | Pendiente de alcance | No se confirmó entitlement `associated-domains`; depende de confirmar distribución iOS. |

## Estado de despliegue

Los commits `5e1c9cb` (correcciones de fase 3), `6847642` (copiar el asset al build Flutter), `c6c63b6` (incluir dotfiles), `3028293` (exigir clave estable por canal), `edb22a0` (declarar permisos de dictado en Android/iOS), `c938348` (manejar micrófono bloqueado) y `c00adc8` (corregir CSP) están en `main`. El primero quedó desplegado en Railway QA; `c00adc8` también quedó desplegado en `qa-isolated` con resultado `SUCCESS`. El workflow `46358503871` publicó el canal temporal Firebase `staging`; su `.well-known/assetlinks.json` devolvió HTTP 200 y el contenido esperado. El workflow `46361607149` se ejecutó con `deploy=false`; Analyze & Tests, build Web y APK pasaron, sin publicar. Sin embargo, `apksigner` comprobó que ese APK usa la huella `B7:C9:…:51:62`, que no es la única huella declarada para staging (`89:3D:…:8C:BB`). El build se firmó con una clave QA generada para esa corrida y precede los cambios de voz. El workflow `46366727424` pasó análisis y pruebas después de las correcciones, pero omitió builds/deploy porque fue un evento `push`. El workflow `46367764598` también pasó análisis/pruebas; omitió el APK y deploy por ser `push`. Producción sigue respondiendo `[]`. No se desplegó live.

## Pendientes para cerrar fase 3

1. Cargar una clave QA persistente en GitHub Actions (`QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS`, `QA_KEY_PASSWORD`), generar un APK y cotejar su huella contra staging. El workflow ya rechaza builds QA con clave ausente y evita claves aleatorias.
2. Separar o seleccionar las declaraciones App Links por canal antes de incluir la huella QA en el archivo compartido: el certificado QA no debe quedar autorizado en el dominio live sin una decisión explícita. Conservar la huella actual `89:3D:…:8C:BB` hasta confirmar su dueño.
3. Confirmar la huella Android live (Play App Signing si aplica) y configurar `KEYSTORE_BASE64` junto con sus tres credenciales. Ejecutar workflow `live` solo después; hoy producción devuelve `[]` y la firma no está lista.
4. Instalar un APK reconstruido después de este cambio QA con `adb` o dispositivo Android y verificar App Links y permisos del SO en estados concedido, denegado y denegado permanentemente. El entorno local de esta sesión no tiene `adb` y dispone de 0,6 GB libres en C.
5. Comprobar manualmente mapa, cámara, voz y notificaciones. Validar iOS Universal Links si iOS entra en el alcance y se confirma la distribución.
6. Confirmar en consola de navegador que CanvasKit y Roboto cargan en Railway QA sin violaciones CSP; la verificación actual fue por encabezados y respuestas HTTP, sin captura de consola.
