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
| Firebase Hosting staging | Aprobado | Workflow `46358503871` publicó el preview temporal [glowapp-client--staging-kqjhojz2.web.app](https://glowapp-client--staging-kqjhojz2.web.app); `46371715993` lo actualizó con la política de micrófono. `/.well-known/assetlinks.json` responde HTTP 200 y conserva el JSON esperado. La versión actual expira el 2026-12-07. En `46371715993`, el build web y el deploy staging pasaron; el job APK falló al preparar la firma QA por falta de secretos persistentes. |
| CSP de CanvasKit y fuentes en Railway QA | Desplegada; verificación HTTP aprobada | Commit `c00adc8` desplegado en `qa-isolated` (Railway deployment `ced68078`, `SUCCESS`). La respuesta de `/` incluye `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`, y `fonts.gstatic.com` en `font-src`; `flutter_bootstrap.js`, CanvasKit WASM y Roboto responden HTTP 200. No se capturó consola de navegador para una comprobación visual final. |
| Permiso de micrófono en Firebase Hosting | Staging aprobado por HTTP; prueba interactiva pendiente | Se encontró que Firebase Hosting servía `microphone=()` en staging y live pese a que el chat usa `speech_to_text` con soporte web. Workflow `46371715993` publicó staging correctamente (preview expira el 2026-12-07). El origen staging devuelve HTTP 200, envía `microphone=(self)` y sirve `flutter_bootstrap.js` con HTTP 200. Producción conserva `microphone=()` y no se desplegó. No se verificó todavía el diálogo/resultado del reconocimiento con micrófono real en navegador. |
| Mensaje ante micrófono denegado en navegador | Publicado en staging; interacción pendiente | La implementación web de `permission_handler` representa el permiso denegado como permanente y `openAppSettings()` no abre los ajustes del sitio. El control ahora instruye cómo cambiar el permiso desde el navegador. Workflow `46374267242`: build web y deploy `staging` pasaron; el sitio y `main.dart.js` responden HTTP 200, con `microphone=(self)`. El job Android falló al preparar la firma QA que no está configurada. No se simuló aún la denegación real ni el diálogo del navegador. `flutter analyze lib/src/widgets/voice_input.dart` pasó localmente. |
| Digital Asset Links API | Declaración visible; asociación no aprobada | Google devuelve una declaración `delegate_permission/common.handle_all_urls` para staging y el paquete `com.glowapp.glow_client`, pero contiene `89:3D:…:8C:BB`; la huella del APK descargado es `B7:C9:…:51:62`. La API confirma el JSON servido, no que este APK supere la verificación de Android. |
| APK Android de QA | Build correcto; firma no alineada | Workflow `46361607149`, con `deploy=false`: Analyze & Tests, build Web y build APK finalizaron en `SUCCESS`. El [artefacto `glow-client-apk`](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46361607149/artifacts/15351635362) (APK: 126.368.146 bytes; retención de 7 días) se validó con `apksigner`; esquema APK v2 válido, signer `CN=GlowApp QA`. SHA-256 del certificado: `B7:C9:83:4B:EA:2D:14:B2:4F:E0:C0:E0:3D:93:BC:49:41:DC:04:79:C8:89:4A:9B:2E:75:1E:C9:F9:1B:51:62`. |
| Coincidencia de firma y Android App Links | No aprobada | La huella del APK anterior no coincide con la única huella publicada en `assetlinks.json` (`89:3D:C1:98:B2:5F:CA:50:01:BA:16:FA:6B:D5:6E:81:64:67:60:C4:2B:25:E1:B9:1E:E8:E7:BA:89:20:8C:BB`). El workflow generaba una clave aleatoria por corrida. Por lo tanto, la declaración HTTP y Digital Asset Links API no prueban que ese APK pueda verificar App Links en Android. |
| Firma QA persistente | Pendiente | No existen los secretos `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` ni `QA_KEY_PASSWORD` en Actions. Se cambió el workflow para exigir una firma QA persistente en canales no live y no generar otra clave efímera. Hasta cargar esos cuatro secretos, el siguiente build APK QA debe fallar con un mensaje explícito. |
| App Links en producción | Pendiente | `https://glowapp-client.web.app/.well-known/assetlinks.json` todavía devuelve `[]`. No se ejecutó el canal `live`; no se afirma que esté publicado en producción. |
| Firma Android live | Pendiente y bloqueante | `gh secret list` muestra `KEYSTORE_PASSWORD`, `KEY_ALIAS` y `KEY_PASSWORD`, pero no `KEYSTORE_BASE64`. No se verificó una llave de Play App Signing ni se debe usar la huella QA como firma live. |
| Gate de publicación Firebase live para App Links | Implementado; CI aprobado; ejecución live pendiente | Antes de subir el artefacto Cliente al canal `live`, el workflow exige el keystore de producción, exporta su certificado y compara su SHA-256 con la declaración Android de `assetlinks.json`. Si falta el keystore, el alias, la contraseña o la huella declarada no coincide, falla el build web y no se habilita el deploy. Las cuatro pruebas unitarias del verificador y el workflow `46370073621` finalizaron en `SUCCESS`. La comparación contra la clave real live aún no se ha ejecutado porque falta `KEYSTORE_BASE64`. |
| Verificación Android instalada | Pendiente; dispositivo accesible, Cliente no instalado | Se encontró `adb` en `D:\Android\Sdk\platform-tools\adb.exe` y un teléfono conectado (`24117RN76L`). `pm list packages com.glowapp` muestra `glow_provider`, no `glow_client`. No se instaló ningún APK Cliente: el workflow `46371715993` falló antes de compilarlo por falta de firma QA persistente. El APK antiguo firmado con clave efímera no coincide con `assetlinks.json` y no sirve para certificar App Links ni permisos. |
| Flujos de permiso en código Cliente | Revisión estática; correcciones aplicadas | Push solo llama `requestPermission()` cuando `solicitarPermiso=true`; las llamadas de arranque, login y registro usan el valor predeterminado `false`. La geolocalización opcional consulta `checkPermission()` y la solicitud está en el botón «Mi ubicación». Voz solicita después de activar el control y mostrar rationale; el estado bloqueado/restringido ofrece Ajustes y la indisponibilidad genera feedback visible. Cámara se inicializa tras aceptar el consentimiento biométrico al entrar a Captura. Se añadieron las declaraciones de micrófono/voz de Android e iOS. `dart analyze lib/src/widgets/voice_input.dart` no reporta problemas. No se encontraron pruebas automatizadas de timing/permisos de plataforma; `permisos_test.dart` cubre clasificación de errores de cámara. |
| Permisos dinámicos en Android/iOS | Android pendiente por APK; iOS no verificado | Falta probar diálogos y comportamiento real en Android/iOS, incluidos concedido, denegado y denegado permanentemente. Hay un teléfono Android accesible, pero no existe un APK QA actual instalable porque falta la firma persistente; la corrida `46361607149` es anterior a las declaraciones de voz. No se dispone de dispositivo iOS. |
| iOS Universal Links | Pendiente de alcance | No se confirmó entitlement `associated-domains`; depende de confirmar distribución iOS. |

## Estado de despliegue

Los commits `5e1c9cb` (correcciones de fase 3), `6847642` (copiar el asset al build Flutter), `c6c63b6` (incluir dotfiles), `3028293` (exigir clave estable por canal), `edb22a0` (declarar permisos de dictado en Android/iOS), `c938348` (manejar micrófono bloqueado) y `c00adc8` (corregir CSP) están en `main`. El primero quedó desplegado en Railway QA; `c00adc8` también quedó desplegado en `qa-isolated` con resultado `SUCCESS`. El workflow `46358503871` publicó el canal temporal Firebase `staging`; su `.well-known/assetlinks.json` devolvió HTTP 200 y el contenido esperado. El workflow `46361607149` se ejecutó con `deploy=false`; Analyze & Tests, build Web y APK pasaron, sin publicar. Sin embargo, `apksigner` comprobó que ese APK usa la huella `B7:C9:…:51:62`, que no es la única huella declarada para staging (`89:3D:…:8C:BB`). El build se firmó con una clave QA generada para esa corrida y precede los cambios de voz. El workflow `46366727424` pasó análisis y pruebas después de las correcciones, pero omitió builds/deploy porque fue un evento `push`. El workflow `46367764598` también pasó análisis/pruebas; omitió el APK y deploy por ser `push`. Producción sigue respondiendo `[]`. No se desplegó live.



## Revalidación de estado — 2026-11-30

Ejecución de verificación posterior a las correcciones:

- Las mediciones HTTP de este apartado se tomaron cuando `main` estaba en `33a269b316e7ba6a2187d70a12fed7ef459327cd`, antes de guardar esta revalidación. El workflow de calidad asociado (`46375096288`) terminó en `SUCCESS`; ese `push` ejecutó la puerta de calidad, no un build ni un despliegue Firebase. Después, el commit documental `dcf7a613174075f60cc740221161ab01105fd0d1` volvió a desplegar ambos servicios QA de Railway con resultado `SUCCESS` y dejó el cliente `Online`.
- En Railway `qa-isolated`, los servicios `glow-client-qa` y `glowapp-api-qa` tienen despliegues `SUCCESS` asociados al commit `33a269b`; el cliente está `Online`. Las solicitudes GET actuales a `/`, `/main.dart.js` y `/.well-known/assetlinks.json` responden HTTP 200. La CSP de Railway incluye `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`, y `fonts.gstatic.com` en `font-src`.
- Firebase Hosting staging responde HTTP 200 en `/` y `/.well-known/assetlinks.json`; entrega `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`.
- Firebase Hosting live responde HTTP 200 en `/`, pero su política sigue siendo `microphone=()`; `/.well-known/assetlinks.json` devuelve `[]`. No se desplegó live.
- El asset servido por Railway QA y Firebase staging conserva la huella Android `89:3D:…:8C:BB`. No se confirmó que corresponda al certificado del APK QA actual. La huella del APK efímero anteriormente inspeccionado era distinta.
- La lista vigente de secretos de GitHub no contiene `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` ni `QA_KEY_PASSWORD`; tampoco contiene `KEYSTORE_BASE64` de producción. Por lo tanto, siguen pendientes el APK QA con firma persistente, la instalación y verificación Android, y App Links de live.
- Esta sesión no pudo ejecutar pruebas interactivas con micrófono en navegador: el controlador de navegador no inicializó. Tampoco tuvo el volumen `D:` montado ni encontró `adb` en PATH, por lo que no se verificó la conexión física Android desde este entorno.

## Aislamiento Firebase en staging — 2026-11-30

La lectura directa de `/__/firebase/init.json` en el canal preview y en el dominio live de Firebase Hosting devuelve `projectId: glowapp-client` y el mismo `appId`. El workflow Cliente también inyectaba los secretos `CLIENT_FIREBASE_*` en todos los canales. Por lo tanto, antes de esta corrección la web QA se inicializaba con el proyecto Firebase live, aunque su API HTTP apuntara al backend QA. Además, el service worker importaba primero `/__/firebase/init.js` del Hosting live, lo que podía inicializar FCM con el proyecto live incluso si la app Flutter recibía configuración QA.

Se corrigió el pipeline y el service worker:

- `preview` y `staging` seleccionan secretos `QA_CLIENT_FIREBASE_*`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`; `live` conserva los secretos de producción.
- Antes de compilar web o APK, el workflow exige que el project ID sea `glowapp-qa-audit`, que existan las configuraciones Web y Android del proyecto y que sus IDs correspondan al sender ID. La compilación se detiene si falta la configuración QA o apunta a otro proyecto.
- `GOOGLE_SERVICES_JSON` también se selecciona por canal; sin JSON QA, el workflow lo arma con los datos QA verificados.
- Flutter usa el VAPID seleccionado por canal. El service worker prefiere los parámetros de configuración de la app en su URL y usa `/__/firebase/init.js` solo como fallback.



La corrida manual `46380525378` se lanzó con `app=cliente`, `canal=staging` y `deploy=false`: `Analyze & Tests` terminó en `SUCCESS`; los jobs Web y Android fallaron en `Validate Client Firebase project for selected channel` porque `FIREBASE_PROJECT_ID` QA está vacío; `Deploy glow_client` fue `skipped`. Ambos builds se detuvieron antes de compilar; no hubo artefacto ni publicación Firebase. El resultado confirma que el guard bloquea staging sin permitir fallback a `glowapp-client`.
**Límite actual:** los secretos QA todavía no existen en GitHub Actions, así que no se ha construido ni desplegado un nuevo preview aislado. El preview existente sigue sirviendo el bundle anterior, que apunta a `glowapp-client`, y vence el 2026-12-07. Esta corrección no cambia live ni reemplaza ese canal existente.

## Revisión estática de reglas Firestore del Cliente — 2026-11-30

**Evaluación: 4/5 (riesgo menor).** `firestore-client.rules` toma los roles privilegiados de custom claims, limita el perfil a su propietario/admin, impide cambiar el campo `roles` desde el cliente, cierra escrituras directas de reservas y demás registros de negocio, y tiene denegación por defecto. No se observó un bypass evidente de propiedad o escalamiento de roles en esta lectura estática.

Hallazgo menor: la creación/actualización del perfil propio no valida esquema, tipos ni límites por campo; un usuario autenticado puede guardar contenido arbitrario dentro del límite de tamaño de Firestore. Se recomienda validar campos permitidos y límites una vez cotejados con el modelo de perfil que usa la app.

La configuración raíz `firebase.client.json` referencia estas reglas e índices. El workflow de Apps solo publica Hosting; no se encontró en esa automatización un despliegue de reglas, por lo que la correspondencia entre este archivo y las reglas activas del proyecto no queda verificada. No se modificaron reglas sin evidencia de cuál esquema debe preservarse.

## Flujo real de Auth y Firestore del Cliente — 2026-11-30

**Resultado: brecha funcional frente a la instrucción de usar Firebase Authentication y Firestore.**

- `apps/glow_client/pubspec.yaml` declara `firebase_auth` y `cloud_firestore`, pero una búsqueda de código en `apps/glow_client/lib` y `packages/glow_core/lib` no encontró imports ni llamadas a `FirebaseAuth`/`FirebaseFirestore`.
- Login, registro y recuperación de contraseña pasan por `AuthService` hacia `/api/auth/*`. El controlador del backend guarda `password_hash` con bcrypt en Postgres y firma JWT propios; el middleware verifica esos JWT. El flujo no usa Email/Password de Firebase.
- Las reglas `firestore-client.rules` existen, pero no se encontró uso directo de Firestore en Cliente ni una publicación de reglas en el workflow de Apps. La configuración activa de reglas no se verificó.
- Esto es una brecha de implementación respecto a la solicitud previa, no evidencia de un bypass de autorización. No se sustituyó el login ni la base de datos: las cuentas actuales tienen hashes de contraseña en Postgres y una migración requiere un plan de compatibilidad/restablecimiento para no bloquear a usuarios existentes.
- La CI de `46382510252` valida análisis y pruebas existentes, pero no prueba inicio de sesión ni persistencia contra Firebase Auth/Firestore.

## Revalidación de estado — 2026-11-30 (última ejecución)

- GitHub Actions 46385082647, sobre el commit 9ff3e10, terminó SUCCESS. Analyze & Tests pasó; los jobs de build y deploy Firebase fueron omitidos por tratarse de un evento push.
- Railway QA desplegó el commit 9ff3e10 con resultado SUCCESS. Los cinco servicios están Online, sin trabajo pendiente. La app, main.dart.js y /.well-known/assetlinks.json responden HTTP 200; el bundle usa el proyecto Firebase glowapp-qa-audit y el API QA. /api/health del backend responde HTTP 200 con entorno staging.
- Chrome headless cargó la app Flutter con CanvasKit. La CSP corregida permite Google Identity Services; el encabezado COOP es same-origin-allow-popups. En la sesión de navegador posterior al despliegue no se observaron errores de CSP, recursos bloqueados ni excepciones. Los recursos locales CanvasKit (JS y WASM, variantes estándar y Chromium) y Roboto WOFF2 responden HTTP 200. No se hizo clic en el botón Google ni se verificó el retorno del popup OAuth.
- Firebase Email/Password está habilitado en glowapp-qa-audit: un alta temporal por Identity Toolkit respondió HTTP 200 y la eliminación inmediata respondió HTTP 200. La cuenta descartable fue eliminada.
- Prueba de Firestore con otra cuenta temporal: la lectura autenticada de users/{uid} devolvió NOT_FOUND, pero la creación del perfil propio fue PERMISSION_DENIED, tanto con roles ausente como con roles=['client']. El archivo versionado firestore-client.rules permite al propietario crear su perfil; por tanto, el comportamiento activo no coincide con el archivo o la solicitud de creación no satisface la regla. No quedó documento ni cuenta de prueba. La regla activa aún no se pudo inspeccionar porque Firebase CLI no tiene cuentas autenticadas.
- El flujo de acceso del Cliente sigue usando `/api/auth/*` y el backend conserva bcrypt/Postgres y JWT propios. La inspección estática actual confirma que `main.dart` sí llama a `Firebase.initializeApp` con opciones inyectadas al build y que existe uso funcional de Firebase Messaging/FCM. No aparecen usos de `FirebaseAuth` ni de `FirebaseFirestore`/`cloud_firestore` en el código de `apps/glow_client/lib` o `packages/glow_core/lib`: por tanto, Auth y Firestore siguen sin integrar en los flujos Cliente aunque sus dependencias estén declaradas.
- El preview existente de Firebase Hosting continúa identificando el proyecto live glowapp-client. Faltan secretos QA de GitHub Actions para publicar un preview Hosting aislado; el guard impide fallback al proyecto live. No se desplegó Firebase Hosting live.

## Estado de cierre de Fase 3 — actualizado 2026-12-04

### Criterios QA completados con evidencia CI

- **Firma QA persistente y APK reproducible:** los secretos `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` y `QA_KEY_PASSWORD` existen en el entorno `glowapp-qa-audit / qa-isolated`. El run [47253709946](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47253709946) completó el build Android QA.
- **Separación de Android App Links por canal:** se selecciona el asset QA para preview/staging y `[]` para live hasta conocer su certificado de distribución. Analyze & Tests, Web y Android pasaron en el run [47253709946](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47253709946), ejecutado con `deploy=false`.
- **Coincidencia de certificado QA:** comparación independiente del APK descargado y el `assetlinks.json` del artefacto web: coincidencia exacta `7F2636DE0745F9AF03F510DBB0C89E8F3E036F16C6CCF15D2545DA0D7023475A`. Firma v2 válida. El artefacto contiene configuración del proyecto Firebase QA y el host API QA.

### Pendiente para cerrar la validación interactiva QA

1. **App Links en Android físico.** El Xiaomi Redmi Note 14 tiene instalado el APK QA con firma coincidente. Android verifica el host QA y la selección de usuario está `Enabled`; al abrir el enlace, ADB confirmó que el intent HTTPS `VIEW` llegó a `MainActivity`. La primera captura del momento de apertura mostró el contenido negro y `/api/providers/42` devolvía 404. El 2026-12-04 se añadieron tres perfiles ficticios QA y la API confirmó catálogo con 3 resultados y detalles con HTTP 200 (3–4 servicios cada uno). Falta repetir el App Link con uno de esos IDs y observar la pantalla final durante la apertura. La consulta genérica de resolución aún devuelve `ResolverActivity`, por lo que tampoco se afirma que no aparezca selector.
2. **Permisos dinámicos y rutas privadas.** `POST_NOTIFICATIONS`, ubicación fina/aproximada, cámara y micrófono siguen `granted=false`; aún falta accionar ubicación, cámara/consentimiento biométrico, voz y notificaciones y registrar concesión, rechazo y recuperación cuando aplique. También falta recorrer rutas privadas con sesiones QA controladas y verificar sus fallbacks sin sesión. iOS Universal Links queda condicionado a que iOS entre en distribución; el proyecto no tiene associated domains.

### Pendiente de publicación Hosting QA y cobertura Google

3. **Publicar un preview Firebase Hosting que use exclusivamente QA.** El entorno GitHub `glowapp-qa-audit / qa-isolated` no contiene `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`; tampoco están `QA_GOOGLE_WEB_CLIENT_ID` ni `QA_FCM_VAPID_KEY`. Firebase CLI local mostró que la sesión caducó; `login --reauth` falló al contactar `https://auth.firebase.tools/attest`. La comprobación previa observó 404 en el Hosting por defecto de `glowapp-qa-audit`; no se publicó contenido en este turno. El deploy solo debe ejecutarse después de completar autenticación y comprobar que `__/firebase/init.json` identifique `glowapp-qa-audit`.
4. **Google Sign-In y Web Push:** permanecen sin prueba interactiva mientras falten el cliente OAuth QA y la clave VAPID, respectivamente.

### Dependencias del plan general, fuera del cierre funcional de navegación/permisos

- **Firebase Authentication y Firestore en Cliente:** la integración Email/Password sí está implementada en `FirebaseEmailAuthService` y conectada a registro, login, verificación, recuperación y logout; esta conclusión está respaldada por 10 pruebas de servicio simuladas y por el deployment Railway QA actual basado en el commit auditado. El valor efectivo de `FIREBASE_EMAIL_AUTH_ENABLED` no se leyó, y el envío/validación de correo real sigue pendiente por los intentos de entrega fallidos. Firestore continúa sin uso funcional desde `apps/glow_client`; conservarlo como pendiente separado del cierre de navegación/permisos.
- **Firma y App Links live:** la aplicación sigue en desarrollo y no está publicada en Google Play. No se conoce certificado de distribución live; `assetlinks.live.json` queda vacío y la publicación live continúa protegida. Es requisito de lanzamiento, no impedimento para validar los App Links QA.
## Revisión de aislamiento de Firebase Hosting — 2026-11-30

**Hallazgo:** el job de preview Cliente tomaba la cuenta de servicio de producción y `projectId: glowapp-client`, incluso cuando el bundle se compilaba con la configuración Firebase QA. El preview publicado previamente confirmó el problema: `__/firebase/init.json` identifica `glowapp-client`.

**Corrección preventiva en workflow:** los builds Cliente no-live y su job de publicación ahora usan el entorno GitHub `glowapp-qa-audit / qa-isolated`. El deploy preview requiere `QA_CLIENT_FIREBASE_PROJECT_ID=glowapp-qa-audit` y una cuenta `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT` cuyo `project_id` coincida; modifica el `site` de Hosting solo en el checkout efímero del job y despliega al proyecto QA. El deploy live conserva el flujo de producción. Si falta la cuenta QA, si pertenece a otro proyecto o si no existe el sitio Hosting por defecto, el preview falla sin recurrir a producción.

**Validación de configuración al 2026-11-30:** GitHub CLI muestra el entorno QA aislado, pero no tiene secretos configurados allí. Firebase CLI local no tiene sesión autenticada (`firebase projects:list` devuelve “Failed to authenticate”). Las comprobaciones HTTP a `glowapp-qa-audit.web.app/__/firebase/init.json` y `glowapp-client-qa.web.app/__/firebase/init.json` dieron 404; esto no demuestra por sí solo si existe un sitio sin despliegue. No se ejecutó un deploy Firebase ni se modificaron recursos remotos. Quedan por cargar en el entorno QA los secretos de configuración Firebase Cliente y la cuenta de servicio QA, confirmar/crear el sitio Hosting del proyecto y ejecutar un preview. Hasta completar esa ejecución no se declara aislado ni desplegado el nuevo Hosting QA.

**Revalidación de consola el 2026-11-30:** la página Hosting de `glowapp-qa-audit` presenta el botón “Comenzar” y el asistente de inicialización con `firebase login`/`firebase init`; no hay un sitio implementado que se pueda verificar desde esta vista. Avanzar las pantallas solo mostró instrucciones: no se ejecutaron comandos ni se creó/publicó un sitio. La consola muestra una nota de aprovisionamiento on demand para proyectos nuevos. Por eso el sitio Hosting QA sigue pendiente de inicialización; la respuesta HTTP 404 anterior es consistente, pero no era suficiente por sí sola para concluirlo.

El cambio quedó en `main` como `9384a3b` y la ejecución de GitHub Actions `46389783245` terminó `SUCCESS`: análisis y pruebas de Cliente, Prestador y `glow_core` pasaron. Por ser un `push`, los jobs de build y deploy fueron omitidos; este resultado valida CI, no un nuevo artefacto ni un deploy Firebase.

## Revisión directa de Firebase QA — 2026-11-30

La consola autenticada confirma que el proyecto `glowapp-qa-audit` tiene Firestore `(default)`, edición Standard, región `southamerica-east1`. La vista de datos no muestra colecciones/documentos en la raíz. Email/Password aparece habilitado y la lista de usuarios Auth está vacía tras eliminar las cuentas temporales. La cuenta de consola puede consultar recursos, pero la página de proveedores indica que necesita un propietario para administrar métodos de acceso; no cambié proveedores, reglas ni datos remotos.

La consola muestra que las reglas activas de QA son más estrictas y distintas de `firestore-client.rules`: `users/{uid}` admite lectura individual del propietario, no permite listar ni borrar; para crear exige exactamente `uid`, `email`, `displayName`, `role`, `phone`, `createdAt` y `updatedAt`, con `role == 'client'`, tipos/límites validados, UID y correo ligados a Auth, y ambas marcas de tiempo iguales a `request.time`. Por eso los intentos anteriores con `roles` ausente o `roles: ['client']` no cumplen el contrato: se exige el campo singular `role` y no se permiten campos extra. Para satisfacer los timestamps el cliente debe enviar server timestamps. Las actualizaciones solo pueden cambiar `displayName`, `phone` y `updatedAt`; todo lo demás queda denegado. El simulador devolvió `request.resource.data` indefinido al probar una creación sin cuerpo, confirmando que un perfil incompleto falla. El intento fue simulado y no creó datos.

La comparación de solo lectura entre el código que muestra el editor de reglas activo en la consola y `firestore-client-qa.rules` confirma que coinciden en esquema, validaciones y permisos (incluida la denegación global de colecciones no declaradas). Junto con las 10 aserciones locales del emulador, esto confirma fuente y estado activo equivalentes; no hace falta desplegar las mismas reglas otra vez.

**Hallazgo de configuración:** la regla QA activa no estaba versionada en su forma actual; `firebase.client.json` apunta al conjunto de reglas compartido `firestore-client.rules`, cuyo perfil permite una forma más amplia. Para evitar que una futura publicación del archivo compartido relaje QA o altere las reglas live, se añadieron `firestore-client-qa.rules` y `firebase.client.qa.json`, aislados para esta base. El despliegue correspondiente sería `firebase deploy --config firebase.client.qa.json --only firestore:rules --project glowapp-qa-audit`; no lo ejecuté. El CLI aún no tiene sesión y la integración de Cliente no usa Firestore, así que la regla fuente es una copia para control de versiones del esquema activo, no una prueba de que la app cree perfiles compatibles.

El commit `ffcb724` versiona esta regla/configuración aislada; GitHub Actions `46453389993` terminó `SUCCESS` en la puerta de análisis y pruebas. No hubo deploy de Firebase. En este equipo, `firebase login --reauth` y `npx -y firebase-tools@latest login --no-localhost` fallaron antes del consentimiento con `Failed to make request to https://auth.firebase.tools/attest`; la conexión TCP al host en 443 sí funciona. No desactivé la verificación de autenticación. El entorno GitHub QA sigue sin secretos.

## Revisión estática específica de Firebase en Cliente — 2026-11-30

Se revisaron `apps/glow_client/lib/main.dart`, `firebase_options.dart`, `services/push_service.dart`, dependencias `pubspec.yaml`, y se buscaron llamadas/imports de `FirebaseAuth`, `FirebaseFirestore`, `firebase_auth` y `cloud_firestore` en Cliente y `glow_core`. El arranque sí inicializa Firebase Core con opciones entregadas por `--dart-define`; el servicio push usa Firebase Messaging y registra tokens mediante el backend. Las dependencias Auth y Firestore están declaradas, pero no se encontraron llamadas de aplicación a esos SDK en las rutas inspeccionadas. El login, registro, recuperación y sesión continúan en el API propio (`/api/auth/*`). Esta evidencia corrige cualquier lectura anterior que pudiera sugerir que Firebase Core o Messaging tampoco estaban integrados: el pendiente concreto es migrar/compatibilizar Auth y comenzar el acceso a Firestore, no añadir una segunda inicialización de Firebase.

La inspección es estática; no prueba el comportamiento del build QA ni la persistencia remota. No se cambió el contrato de autenticación ni se escribió en Firestore.

## Revisión del contrato de identidad Flutter/API — 2026-11-30

Se inspeccionaron `backend/src/middleware/auth.js`, `backend/src/routes/authRoutes.js`, el controlador de registro/login y las referencias a `firebase-admin` en `backend/src`. El middleware actual acepta tokens firmados con el secreto JWT de la API, comprueba su blacklist en Redis y resuelve `verified.id` en Postgres mediante `app_usuario_identidad`. Las rutas `/login`, `/register`, `/session`, `/logout` y OAuth emiten/consumen esa sesión; no existe endpoint que valide un Firebase ID token (`verifyIdToken`) ni que traduzca de forma segura `Firebase UID` a `usuarios.id`/tenant/rol. `firebase-admin` solo se usa en los servicios de notificaciones FCM, según la búsqueda de referencias actual.

Por ello, el cliente no debe sustituir el JWT de API por el Firebase ID token sin implementar primero el puente servidor y la política de asociación de identidades. Los hashes locales no se pueden transferir directamente a Firebase Authentication; una migración tiene que definir vinculación de cuentas y recuperación de contraseña, además de preservar checks de cuenta activa, consentimiento, términos, invitaciones, tenant y roles. No se cambió middleware ni esquema SQL en esta fase, porque un cambio parcial podría invalidar sesiones o crear identidades sin los controles de registro vigentes.

**Ruta de compatibilidad recomendada para QA:** usar Firebase Auth para credenciales nuevas y validación de identidad; enviar su ID token a un endpoint API que lo verifique con Firebase Admin y, solo después, emita el JWT de API existente basado en el rol/tenant de Postgres. Guardar el enlace con `auth_provider='FIREBASE'` y `provider_id=uid`, sin asociar una cuenta LOCAL por correo salvo durante una migración explícita con correo verificado. Mantener temporalmente el inicio de sesión LOCAL para usuarios existentes. Para nuevos registros, crear la fila y los consentimientos de términos dentro de la transacción actual, y escribir `users/{uid}` en Firestore con el esquema exacto de las reglas QA. Activar primero en QA mediante una bandera de build; producción permanece en el flujo actual hasta probar restauración de cuenta, revocación/logout, términos, referidos, roles, RLS/tenant y reintentos idempotentes.

La tabla base admite `password_hash` nulo y almacena `auth_provider`/`provider_id`, así que el enlace puede modelarse sin guardar una segunda contraseña; falta revisar restricciones/migraciones vigentes antes de añadir unicidad de UID. Esta ruta es una recomendación técnica derivada del contrato observado, no una integración ya implementada ni una aprobación de despliegue.

## Validación aislada de reglas Firestore QA — 2026-11-30

Se ejecutó `firestore-client-qa.rules` sin modificarlo con Firebase Emulator Suite en el proyecto demo `demo-glowapp-qa-rules`, usando un JDK Temurin 21 portable bajo `D:`. Pasaron **10 aserciones**: el propietario autenticado crea el perfil exacto con `serverTimestamp`, lo lee y actualiza `displayName`; se deniegan listados, cambio de `role`, cambio de correo, borrado, escritura en `wallets`, lectura del perfil por otro UID y lectura sin autenticar. La ejecución terminó correctamente y el emulador se apagó. El proyecto `demo-*` hace que servicios no emulados fallen en vez de acceder al backend remoto; no hubo deploy ni escrituras al Firestore real.

Esta prueba demuestra que el archivo QA versionado acepta el contrato correcto y protege los casos ensayados. Hace más probable que el `PERMISSION_DENIED` remoto anterior se debiera a los payloads de prueba incompletos ya documentados; no demuestra que estas reglas estén publicadas actualmente en Firebase. La CLI no está autenticada y la integración de Firestore en la app sigue pendiente.

## Revalidación de firma, App Links y dispositivo — 2026-12-03

La ejecución manual de GitHub Actions [47204306323](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47204306323), sobre `main` en `9fa4f23e136697822376de557ca16cc0e18d8c2c`, terminó `success` con `app=cliente`, `plataforma=android`, `canal=staging`, `deploy=false`. Pasaron Analyze & Tests y el build de APK release QA; los jobs de despliegue quedaron omitidos. Se descargó el artefacto `glow-client-apk` (APK de 126 450 194 bytes), paquete `com.glowapp.glow_client`, `versionCode=1`, `versionName=1.0.0`. No hubo publicación ni cambio en producción.

`apksigner verify --print-certs` validó el APK. El certificado QA tiene SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. El archivo versionado de staging aún contenía la huella antigua `89:3D:…:8C:BB`, y el endpoint activo `https://glow-client-qa-qa-isolated.up.railway.app/.well-known/assetlinks.json` devolvió HTTP 200 con esa misma huella antigua. Se actualizó el archivo fuente para que el siguiente build QA use la huella comprobada del APK. El pipeline establece `[]` en el artefacto live y tiene una validación explícita de esa condición; el cambio no autoriza el certificado QA en el paquete web live producido por ese workflow.

El APK declara `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, `USE_BIOMETRIC`, `RECORD_AUDIO`, además de permisos de plataforma como `INTERNET` y `WAKE_LOCK`. La inspección confirma el manifiesto empaquetado, pero no determina cuándo la aplicación pide permiso ni el comportamiento alterno tras denegación.

Se detectó un Android conectado (modelo `24117RN76L`, Android 16); antes de instalarlo, el paquete Cliente no aparecía instalado. `adb install -r` devolvió `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`. No se reintentó ni se eludió la restricción. Quedan pendientes instalar después de aceptar el diálogo de seguridad local, abrir la app y probar en dispositivo permisos concedidos/denegados/permanentes y enlaces entrantes.

**Estado de Fase 3:** parcial. Está probado por CI el build Android QA firmado y se confirmó una discrepancia real del `assetlinks.json` de Railway; el archivo fuente quedó alineado con el certificado QA. Falta desplegar/servir el archivo actualizado solo en el entorno QA, verificarlo por HTTP y hacer las pruebas interactivas con el dispositivo. Firebase Hosting QA aún devuelve 404 para `/.well-known/assetlinks.json`, así que no se considera desplegado allí. Producción no se modificó.

La compilación web no-publicada [47208547901](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47208547901) sobre la rama `qa/phase3-resume` terminó `success`: Analyze & Tests, validador local de certificado y Build Glow Client Web pasaron; `deploy=false`. El artefacto `glow-client-web` se descargó y su `/.well-known/assetlinks.json` contiene la huella `7F:26:…:47:5A`, coincidente con el certificado del APK. La validación de config de build confirmó el canal Firebase QA. Esta es evidencia del paquete de build, no del dominio desplegado; el endpoint Railway todavía responde la huella anterior hasta publicar el cambio en `qa-isolated`.

### Cierre de publicación App Links QA — 2026-12-03

La afirmación anterior de que el endpoint Railway seguía con la huella antigua queda superada por esta verificación posterior. El servicio `glow-client-qa` en Railway `glowapp-qa-audit / qa-isolated` estaba fijado al commit `d1953c1`; por eso el merge del código no actualizó por sí solo el servicio. Se mantuvo el pin de commit para conservar la reproducibilidad, se cambió solo el pin de ese servicio QA al merge `51c0f79a2cdb470aa55c71069e0b8e79303abbb3` y se disparó el deployment aislado `b9fe131a-1641-47b3-82e1-1344acd60c02`, que terminó `SUCCESS`.

Después del deployment, `GET https://glow-client-qa-qa-isolated.up.railway.app/.well-known/assetlinks.json` respondió HTTP 200 y la huella servida fue exactamente `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`, coincidente con el APK firmado y el artefacto web validado. Firebase Hosting QA todavía responde 404 y no forma parte de este cierre. Producción no se modificó.

**Estado revisado:** App Links con certificado QA servido por Railway, comprobados. Sigue pendiente la validación Android interactiva: la instalación fue cancelada localmente (`INSTALL_FAILED_USER_RESTRICTED`); no se verificaron el arranque, la resolución real de enlaces ni el ciclo de permisos concedidos/denegados en el teléfono.

### Revalidación posterior de configuración por canal — 2026-12-03

Los PR [#301](https://github.com/Diegoromerov/glowapp-firebase/pull/301) y [#302](https://github.com/Diegoromerov/glowapp-firebase/pull/302) quedaron integrados en `integration/f0-f2-qa-consolidated` mediante los commits `e91226d` y `e436e19`. CI aprobó el build Android QA y la comprobación del host en el manifiesto para [run 47219548975](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47219548975); el run [47223773907](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47223773907) aprobó análisis/pruebas y build web QA. Ambos workflows mantuvieron `deploy=false`, por lo que no publicaron Firebase ni producción.

El APK descargado del run 47219548975 se verificó con `apksigner`: paquete `com.glowapp.glow_client`, `versionCode=1`, `versionName=1.0.0`, SHA-256 de firma `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. El manifiesto empaquetado fija como host App Links `glow-client-qa-qa-isolated.up.railway.app`.

Se corrigió `apps/glow_client/Dockerfile.prod` para declarar y pasar `APP_LINK_HOST` y `APP_LINK_MIRROR_HOST` a `flutter build web`; antes el contenedor de Railway no exponía esas variables al build. El servicio Railway `glow-client-qa` en `glowapp-qa-audit / qa-isolated` desplegó el merge `e436e19` con deployment `0fcf38f4-3dc0-437a-84dd-62d65986994d` en estado `SUCCESS`. Verificación HTTP posterior: la raíz, `/main.dart.js` y `/.well-known/assetlinks.json` respondieron 200. El JSON publicado declara el paquete y la huella QA anteriores, coincidente exactamente con el APK. El bundle servido contiene el host QA en enlaces generados de la app. También aparecen URLs live de páginas legales/estado definidas explícitamente en pantallas; su presencia no se tomó como prueba de que el host App Links QA fallara.

**Estado actualizado de Fase 3:** App Links QA está configurado en Android, bundle web de Railway y `assetlinks.json`, y se verificó su respuesta remota. Permanecen pendientes la prueba interactiva en dispositivo Android (instalación, apertura real del enlace y permisos en estados concedido/denegado/bloqueado), iOS si aplica al canal y la inicialización/publicación de Firebase Hosting QA. La instalación anterior se canceló en el teléfono y no se eludió la restricción. No hubo despliegue a producción.

### Regresión local de rutas y host QA — 2026-12-03

En Flutter 3.47.9 / Dart 3.13.7 se ejecutó `flutter test test/deep_link_service_test.dart` y pasó con **29/29**. Se repitió con `--dart-define=APP_LINK_HOST=glow-client-qa-qa-isolated.up.railway.app` y `--dart-define=APP_LINK_MIRROR_HOST=` usando `--no-pub`; también pasó **29/29**, incluidos los casos que aceptan el host del canal y rechazan el host del otro entorno. La primera repetición sin `--no-pub` se atascó durante la resolución de dependencias, se interrumpió y no alteró el lockfile; el reintento sin resolución pasó.

`adb devices -l` detecta el dispositivo Android `24117RN76L`, pero `adb shell pm list packages com.glowapp.glow_client` no devuelve el paquete. No se instaló ni abrió la app; por ello los enlaces externos y los diálogos/cambios de permiso de Android siguen sin validación de runtime.

### Smoke test Android en AVD — 2026-12-03

Para avanzar sin instalar en el teléfono físico, se arrancó el AVD `Medium_Phone_API_35` (Android 15), se instaló allí el APK QA y se confirmó `com.glowapp.glow_client/.MainActivity` como actividad lanzable. La app alcanzó la pantalla principal/tour. Tras el arranque, Android mantenía sin conceder `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS` y `RECORD_AUDIO`; no apareció una solicitud de esos permisos al iniciar. `USE_BIOMETRIC` figura concedido por el sistema. Esto valida solo el estado inicial del paquete, no los diálogos de permiso en contexto.

La consulta de actividades del sistema reconoce `glowapp://provider-detail/42` y resuelve el esquema propio a `MainActivity` como predeterminado. Para `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42`, Android enumera tanto `MainActivity` como Chrome y resuelve a `ResolverActivity`, no directamente a la app. `pm get-app-links --user cur` mostró estado de dominio `1024` y host deshabilitado para el usuario; no hay verificación automática confirmada. La documentación oficial de Android define los códigos `>=1024` como errores personalizados del verificador y recomienda revisar conectividad y volver a ejecutar la verificación: [Verify App Links](https://developer.android.com/training/app-links/verify-applinks).

Durante el arranque, la captura mostró “System UI isn't responding”; `logcat` registró ANRs de componentes del sistema/Google y fallos TLS `SSLHandshakeException: Trust anchor for certification path not found` de servicios Google. No se observó un ANR del proceso Cliente, pero este AVD no dio una superficie interactiva fiable para probar la elección del enlace ni los diálogos de permisos. No se aprobó manualmente el dominio para forzar un resultado positivo. El AVD se apagó después de las comprobaciones.

**Resultado de runtime Android:** el esquema propio está registrado y Android lo resuelve al Cliente. El host QA HTTPS coincide en APK y `assetlinks.json`, pero la asociación automática no quedó aprobada en este AVD. El código `1024` y las fallas de confianza TLS no permiten concluir si el origen es la configuración/red de este emulador o un problema general del dominio; se debe repetir en un dispositivo Android estable con red normal. El teléfono `24117RN76L` permanece sin el Cliente instalado, así que los flujos interactivos siguen pendientes allí.

Como control del origen, `curl.exe` ejecutado desde Windows obtuvo para `/.well-known/assetlinks.json`: HTTP 200, `Content-Type: application/json`, cero redirecciones y `ssl_verify_result=0`. El cuerpo contiene el paquete `com.glowapp.glow_client` y la huella exacta del APK. Esto confirma que desde el host de pruebas el endpoint y el certificado TLS son válidos; no invalida el fallo de verificación observado desde el AVD ni demuestra el acceso desde una red Android externa.

### Regresión de rutas de arranque y sesión — 2026-12-03

Con Flutter 3.47.9 / Dart 3.13.7 y `APP_LINK_HOST=glow-client-qa-qa-isolated.up.railway.app` más `APP_LINK_MIRROR_HOST=` se ejecutaron cuatro suites adicionales: `routes_contract_test.dart` (**2/2**), `ruta_arranque_test.dart` (**6/6**), `auth_gate_test.dart` (**6/6**) y `booking_tracking_ruta_test.dart` (**1/1**): **15/15 aprobadas**. La pantalla de tracking en el test no tiene credenciales configuradas; el código cierra la conexión antes de abrir WebSocket cuando no hay token. Son pruebas locales de contrato/widget, no sustituyen el recorrido con una sesión y un dispositivo reales.

### Smoke HTTP de rutas web QA — 2026-12-03

Desde Windows, `curl.exe` obtuvo HTTP 200 (`text/html`, cero redirecciones) para `/`, `/provider-detail/42`, `/booking-tracking/qa-smoke`, `/auth/login` y `/bienvenida-invitacion?codigo=qa-smoke` en `glow-client-qa-qa-isolated.up.railway.app`. Esto acredita que Railway entrega el shell Flutter en las rutas profundas ensayadas; el estado HTTP por sí solo no acredita que el navegador ejecute correctamente la navegación, que permanece cubierta aquí por pruebas locales y pendiente de un recorrido web interactivo.

### Regresión visual de bienvenida por invitación — 2026-12-03

El navegador QA confirmó que `/#/auth/login` sí muestra el formulario, pero `/#/bienvenida-invitacion?codigo=qa-smoke` terminaba en `/home` sin presentar la bienvenida. La revisión del código identificó que el nombre de ruta conserva la query string, pero `onGenerateRoute` no tenía un caso para `/bienvenida-invitacion`; además, el arranque no transfería el parámetro al widget. Esto explica el comportamiento observado para el enlace con fragmento. El HTTP 200 previo no detectaba este fallo de navegación.

Se corrigió el arranque para extraer `codigo` o `ref` desde la URL capturada antes de que Flutter reescriba el historial, pasar `codigoInicial` como argumento y aceptar explícitamente la ruta con query. Se añadieron regresiones para URL limpia y fragmento. `flutter test --no-pub --reporter expanded test/ruta_arranque_test.dart`: **8/8 aprobadas**. `flutter analyze --no-pub lib/main.dart test/ruta_arranque_test.dart`: sin errores; queda únicamente el warning preexistente de `_StubScreen` sin uso. `flutter build web --release --no-pub --no-wasm-dry-run` con host QA terminó correctamente en 129,4 s.

La corrección todavía no se ha desplegado ni revalidado en el servicio QA; producción no se tocó. El navegador in-app tardó más de una captura en terminar el bootstrap: tras cargar, la ruta de login mostró la interfaz, y la ruta de invitación con fragmento cayó de forma reproducible a `/home`. Debe repetirse el recorrido sobre el deployment que incluya este cambio y verificar que se muestre la bienvenida con el código. La integración sigue pendiente de CI/merge al branch de QA y de su deployment aislado.

### Revalidación runtime del fix de invitación — 2026-12-04

El PR [#309](https://github.com/Diegoromerov/glowapp-firebase/pull/309) se integró en `integration/f0-f2-qa-consolidated` como `d0528bdc8650465828b2c0c8b5d41250707f6140`. La CI manual [47232053956](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47232053956) terminó correctamente: Analyze & Tests y Build Glow Client Web aprobaron; `deploy=false`, Android se omitió y no hubo publicación Firebase/live. Railway tenía el servicio anclado al commit anterior, así que se fijó **solo el servicio `glow-client-qa` de `qa-isolated`** al merge y se desplegó `de43ebf4-d1f9-4789-b405-919be9fe0302`, estado `SUCCESS`; una réplica quedó online y sin alertas. Producción no se modificó.

Prueba visual en pestañas nuevas después del bootstrap Flutter: `/#/bienvenida-invitacion?codigo=qa-smoke` mostró “Bienvenida a Glow Luxe” y el campo `QASMOKE`; `/bienvenida-invitacion?codigo=QA-CLEAN` mostró la misma pantalla y el campo `QACLEAN`. Los dos formatos conservaron el parámetro y dejaron de caer en `/home`. La primera captura durante bootstrap puede ser blanca o mostrar el inicio antes de que el runtime Flutter termine; la confirmación final se hizo en la pantalla ya renderizada. Queda pendiente repetirlo en un navegador/dispositivo real del usuario si aparece distinto por sesión, caché o canal.

### Revisión de firma QA y destinos Firebase — 2026-12-03

Se revisaron los nombres de secretos de GitHub Actions sin consultar ni mostrar sus valores. El environment `glowapp-qa-audit / qa-isolated` ya contiene `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` y `QA_KEY_PASSWORD`, además de la configuración Firebase Android QA. No aparecen allí `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` ni `QA_FCM_VAPID_KEY`; por tanto, el build Android puede usar la configuración QA actual, pero no está disponible la publicación aislada de Firebase Hosting ni la validación web completa de Google Sign-In/FCM.

La acción manual [47233922487](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47233922487), sobre `a8fdea48c67e26a79d892a603d93bfeaa22596ad`, se lanzó con `app=cliente`, `plataforma=android`, `canal=staging` y `deploy=false`. Analyze & Tests terminó SUCCESS y los pasos de validación de proyecto Firebase QA, preparación de la firma persistente y Google Services Android pasaron. El primer build APK falló al descargar dependencias de Maven Central con HTTP 429; el reintento terminó SUCCESS y el artefacto se descargó para inspección.

Verificación HTTP de destinos desde Windows:

- `https://glow-client-qa-qa-isolated.up.railway.app/.well-known/assetlinks.json`: HTTP 200, `application/json`; el paquete `com.glowapp.glow_client` publica la huella QA `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`.
- El preview `https://glowapp-client--staging-kqjhojz2.web.app/__/firebase/init.json` responde HTTP 200, pero identifica `projectId=glowapp-client`; su `assetlinks.json` publica la huella live `89:3D:C1:98:B2:5F:CA:50:01:BA:16:FA:6B:D5:6E:81:64:67:60:C4:2B:25:E1:B9:1E:E8:E7:BA:89:20:8C:BB`. Este preview no es un destino QA aislado.
- `https://glowapp-client.web.app/.well-known/assetlinks.json` responde HTTP 200 con `[]`; los App Links no están declarados en el host live.
- Railway QA `/` y `/api/health` responden HTTP 200. La respuesta de Railway no incluye `Permissions-Policy`; esta revisión no repitió la interacción de micrófono/cámara del navegador.

Pendientes actualizados: corregir y desplegar la huella QA de `assetlinks.json` para que coincida con el APK firmado; ejecutar la nueva validación CI de certificado; instalar el APK corregido y probar App Links/permisos en Android con autorización del teléfono; configurar la cuenta de servicio de Hosting QA y las credenciales web QA; publicar un preview cuyo `init.json` identifique `glowapp-qa-audit`; y resolver el certificado/assetlinks live por separado. No se publicó Firebase Hosting ni se tocó producción.

### Resultado final del APK Android QA — 2026-12-03

La corrida [47233922487](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47233922487) terminó SUCCESS tras reintentar la compilación que había encontrado HTTP 429 en Maven Central. El artefacto `glow-client-apk` contiene `app-release.apk` (126.450.218 bytes); el manifest declara `com.glowapp.glow_client`, versionName `1.0.0`, target SDK 36 y host App Links QA.

`apksigner verify --print-certs` confirmó firma APK v2 y certificado `CN=GlowApp QA Client`. SHA-256 del APK: `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. La huella que sirve Railway QA es `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`; la comparación carácter por carácter falla en los bytes `DB:B0` frente a `DB:0B`. El workflow que produjo el APK solo comprobó que el host QA apareciera en el manifest, por lo que su SUCCESS no detectó el certificado distinto. La prueba local confirmó la discrepancia; no se instaló el APK.

El PR [#311](https://github.com/Diegoromerov/glowapp-firebase/pull/311) incluye la huella corregida y una validación CI que compara la firma real del APK con el `assetlinks.json` antes de subir el artefacto. Esa validación todavía debe pasar en una nueva corrida. ADB confirma que `com.glowapp.glow_client` no está instalado. Esperar el merge/despliegue QA y la aprobación del usuario antes de instalar; luego probar apertura HTTPS y permisos de ubicación, cámara, voz y notificaciones en el teléfono.

### Revalidación instalada de App Links QA — 2026-12-03

El PR [#311](https://github.com/Diegoromerov/glowapp-firebase/pull/311) quedó integrado en `integration/f0-f2-qa-consolidated` como `cebdb10a8582ef2d3ff9cf1e11874c602d5ad2b7`. La corrida [47237660061](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47237660061) terminó SUCCESS con Analyze & Tests y Build glow_client Android APK aprobados; las publicaciones Firebase quedaron omitidas (`deploy=false`). El artifact `glow-client-apk` se descargó y verificó: APK v2, paquete `com.glowapp.glow_client`, versionName `1.0.0`, target SDK 36, certificado `CN=GlowApp QA Client`, SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. El validador local y la nueva puerta CI cotejaron este certificado con el `assetlinks.json` corregido.

El deployment Railway `be5bf896-1612-4e09-9467-568a89e0dc3f`, en `qa-isolated`, terminó SUCCESS con el commit `cebdb10`. Desde Windows, `/.well-known/assetlinks.json` responde HTTP 200 (`application/json`) y devuelve esa misma huella para `com.glowapp.glow_client`. La API pública de Digital Asset Links devuelve la declaración `delegate_permission/common.handle_all_urls` para ese sitio, paquete y certificado. Railway `/` también responde HTTP 200.

Con autorización del usuario, se intentó instalar el artefacto en el teléfono conectado por ADB; Android respondió `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`. `pm list packages` confirma que `com.glowapp.glow_client` sigue sin instalarse. Por lo tanto, quedan sin verificar en el teléfono la aprobación OS de App Links, apertura real desde URL HTTPS y los flujos interactivos de ubicación, cámara, micrófono/voz y notificaciones. La siguiente acción requerida es aceptar la instalación/permiso USB en el teléfono o habilitar la instalación por USB desde ajustes de desarrollador; después repetir `adb install` y completar esas pruebas.

No se hizo despliegue a Firebase Hosting ni a producción.

### Revalidación del aislamiento del preview Firebase — 2026-12-03

Se consultaron desde Windows el dominio del proyecto QA, el preview Firebase antiguo y el servicio Railway QA:

- `https://glowapp-qa-audit.web.app/` y `/__/firebase/init.json` responden HTTP 404. No hay un Hosting QA publicado en el dominio predeterminado del proyecto.
- El preview `https://glowapp-client--staging-kqjhojz2.web.app/` responde HTTP 200, pero `/__/firebase/init.json` declara `projectId=glowapp-client` y el app ID Web live `1:634593218804:web:c7fd6b92799072f9e04ea1`. Ese preview sigue inicializando Firebase de producción y no es apto para pruebas QA autenticadas o con datos.
- La respuesta del preview antiguo publica `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`. El header permite esas capacidades al sitio; no demuestra que los prompts del navegador ni las operaciones de sensores funcionen.
- Railway QA responde HTTP 200 en `/`, `/main.dart.js`, `/auth/login`, `/bienvenida-invitacion?codigo=QA-CHECK` y `/.well-known/assetlinks.json`. El bundle contiene los identificadores de proyecto Firebase QA y API QA; el assetlinks conserva el paquete `com.glowapp.glow_client` y la huella del APK QA. `/api/health` responde HTTP 200 al seguir su redirección.
- `npx firebase-tools@latest login:list` no produjo respuesta durante 90 segundos en este entorno y se interrumpió; por tanto, no se obtuvo una sesión CLI utilizable ni se publicó contenido.

**Acción segura:** no autenticar usuarios QA ni enviar datos desde el preview `glowapp-client--staging-kqjhojz2.web.app`. Para completar el canal Firebase, configurar en el entorno `glowapp-qa-audit / qa-isolated` los secretos QA ausentes (`QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`, además de comprobar que los valores `QA_CLIENT_FIREBASE_*` correspondan al proyecto `glowapp-qa-audit`); después publicar solo el canal `staging` del proyecto QA y verificar `/__/firebase/init.json` antes de cualquier inicio de sesión. No se modificó Firebase Hosting live ni la configuración del preview existente.

### Revisión vigente de integración Firebase Auth en Cliente — 2026-12-03

La nota del 2026-11-30 que afirmaba que Glow Client no invocaba Firebase Auth describía el código de ese momento y ya no representa la rama de integración actual. Desde el merge del PR [#301](https://github.com/Diegoromerov/glowapp-firebase/pull/301), `FirebaseEmailAuthService` está conectado desde registro, inicio de sesión, verificación de correo, recuperación de contraseña y cierre de sesión. La ruta de login conserva el fallback para cuentas locales heredadas. `Dockerfile.prod` pasa `FIREBASE_EMAIL_AUTH_ENABLED` y usa `true` por defecto; Railway mantiene ese nombre de variable, pero sus valores están ocultos para esta sesión, así que no se afirma haber leído el override efectivo del deployment.

`flutter test --no-pub --reporter expanded test/firebase_email_auth_service_test.dart` pasó **10/10**. Son pruebas unitarias con gateway simulado: cubren creación Firebase, verificación, recuperación, intercambio de sesión API y errores, pero no prueban Firebase Auth remoto, entrega de correo ni el flujo visual del deployment. La conexión actual de código sí está demostrada; la validación end-to-end de una cuenta QA sigue pendiente por el preview Hosting no aislado y el correo de verificación no recibido.

No se encontró uso de `cloud_firestore` o `FirebaseFirestore` en `apps/glow_client/lib` ni en sus pruebas, por lo que Firestore continúa sin integración funcional en el Cliente. `gh secret list` confirma la existencia (sin leer valores) de los secretos QA `QA_CLIENT_FIREBASE_API_KEY`, `QA_CLIENT_FIREBASE_PROJECT_ID`, `QA_CLIENT_FIREBASE_MESSAGING_SENDER_ID`, `QA_CLIENT_FIREBASE_STORAGE_BUCKET`, `QA_CLIENT_FIREBASE_WEB_APP_ID` y `QA_CLIENT_FIREBASE_ANDROID_APP_ID`. En ese mismo entorno siguen ausentes `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`; el primero bloquea la publicación segura a Hosting QA, y el segundo impide validar el inicio Google en ese canal.

### Corrección del rechazo de sesión API en login — 2026-12-03

El log QA compartido por el usuario muestra `RECHAZADO: El correo local no existe en la BD.`. El rastreo del código halló que el login solo debe usar la API local heredada si Firebase Auth devuelve `invalid-credentials` o `firebase-account-not-found`; el intercambio del token Firebase con GlowApp API también devolvía `INVALID_CREDENTIALS`, y el cliente lo mapeaba al mismo `invalid-credentials`. Por ello, un rechazo de sesión/mapeo de cuenta de la API podía disparar indebidamente el fallback y producir aquel log de cuenta local ausente.

Se separó el error del intercambio API como `api-session-rejected`, manteniendo los errores de contraseña Firebase bajo el código que permite compatibilidad con cuentas locales. Se añadió una prueba de regresión inyectando una respuesta HTTP 401 `INVALID_CREDENTIALS` y un almacén de registro simulado. La suite `firebase_email_auth_service_test.dart` pasó **11/11** y `flutter analyze` sobre el servicio y la prueba no encontró problemas; `git diff --check` también pasó. Es validación unitaria local, no prueba de una cuenta Firebase o API remota.

La instalación física del APK QA ya verificado volvió a ser cancelada por Android con `INSTALL_FAILED_USER_RESTRICTED`. Se requiere aceptar en el teléfono el diálogo de instalación/depuración USB; App Links y permisos interactivos siguen pendientes hasta completar esa instalación. El commit `e4d5c257bd4a8c506a31c7524c6f9a46b2dbfd9d` pasó el workflow [47246288989](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47246288989): Analyze & Tests y Build glow_client Android APK finalizaron SUCCESS; los despliegues quedaron omitidos (`deploy=false`). El APK `app-release.apk` (126.450.218 bytes) quedó firmado con `CN=GlowApp QA Client`, certificado SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. Se intentó instalar este APK tras verificar su firma, pero Android respondió `INSTALL_FAILED_USER_RESTRICTED`; no está instalado. No se desplegó a QA ni a producción.

### Validación adicional de artefacto web QA e instalación física — 2026-12-03

El workflow [47250888819](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47250888819) construyó `glow_client` para web y terminó SUCCESS con `deploy=false`. Se descargó e inspeccionó el artefacto sin iniciar sesión ni enviar datos: `main.dart.js` contiene el proyecto `glowapp-qa-audit` y el host de API `glowapp-api-qa-qa-isolated.up.railway.app`; no contiene el host de API de producción. El `assetlinks.json` incluido declara `com.glowapp.glow_client` y la huella SHA-256 del certificado QA (`7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`). Esto acredita que el artefacto CI es QA, pero no que esté publicado en Firebase Hosting. El preview `glowapp-client--staging-kqjhojz2.web.app` sigue sirviendo configuración live y no debe usarse para pruebas autenticadas.

El 2026-12-03 ADB volvió a detectar el teléfono Xiaomi/Redmi (`24117RN76L`), pero `pm list packages com.glowapp.glow_client` confirmó que el Cliente no está instalado. Se hizo un único nuevo intento autorizado con el APK QA verificado; Android volvió a responder `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`. No se repetirán instalaciones hasta que el usuario permita la instalación por USB en el teléfono o acepte el diálogo del sistema. Por tanto, siguen pendientes en ese teléfono la apertura de App Links HTTPS y las pruebas interactivas de permisos. No se instaló ni desplegó la app.

En esta misma revalidación, GitHub Actions confirmó que ya están cargados en el entorno `glowapp-qa-audit / qa-isolated` los secretos `QA_CLIENT_FIREBASE_*` de API key, project ID, sender ID, bucket, Web app ID y Android app ID, además de `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` y `QA_KEY_PASSWORD`. Siguen ausentes `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`. El primer secreto es requisito del job de publicación Hosting; los otros dos dejan sin cobertura Google Sign-In y Web Push en el canal staging. Solo se consultaron nombres y fechas de actualización; los valores secretos no se leyeron.

Revalidación HTTP desde Windows: Railway QA devolvió 200 en `/`, `/main.dart.js`, `/.well-known/assetlinks.json`, `/auth/login`, `/auth/register?ref=QA-AUDIT`, `/auth/forgot-password`, `/bienvenida-invitacion?codigo=QA-CHECK`, `/flutter_bootstrap.js` y la ruta de salud de la API. El bundle servido contiene `glowapp-qa-audit` y el host API QA. La CSP de la web QA permite `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`; el asset publicado conserva la huella del APK QA. Estas comprobaciones son HTTP/análisis estático y no equivalen a completar flujos interactivos autenticados.

La API pública de Google Digital Asset Links devolvió la relación `delegate_permission/common.handle_all_urls` para `https://glow-client-qa-qa-isolated.up.railway.app`, el paquete `com.glowapp.glow_client` y el SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`, coincidente con el APK QA. Esto prueba la declaración remota que Google ve; no sustituye la verificación OS ni la apertura desde un dispositivo Android con el APK instalado.

Revalidación local del APK descargado: `apksigner verify --verbose --print-certs` reporta firma APK v2 válida, un signer `CN=GlowApp QA Client` y certificado SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. `aapt dump badging` confirma package `com.glowapp.glow_client`, version `1.0.0` y target SDK 36. La huella coincide exactamente con `assetlinks.json` servido y con la respuesta de Google; el bloqueo restante es la instalación restringida en el teléfono.

**Aclaración frente al hallazgo histórico de discrepancia de firma:** el APK anterior asociado al workflow `47233922487` sí tenía una huella diferente. El artefacto descargado del workflow posterior [47246288989](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47246288989), commit `e4d5c257bd4a8c506a31c7524c6f9a46b2dbfd9d`, se volvió a comparar directamente: la huella local, la de `assetlinks.json` de Railway QA y la entregada por Google son exactamente `7F2636DE0745F9AF03F510DBB0C89E8F3E036F16C6CCF15D2545DA0D7023475A`. Por tanto, la discrepancia histórica queda resuelta para el artefacto actual. La verificación de Android en dispositivo sigue pendiente porque el paquete no está instalado.

El dominio predeterminado `https://glowapp-qa-audit.web.app/` y `/__/firebase/init.json` devuelven 404. El workflow web `47250888819` terminó con éxito al validar configuración y construir, pero su job Deploy quedó omitido (`deploy=false`). El PR [#315](https://github.com/Diegoromerov/glowapp-firebase/pull/315) sigue `OPEN` y `DRAFT`, dirigido a `integration/f0-f2-qa-consolidated`; no reporta checks del PR. Ninguno de estos resultados supone que Firebase Hosting QA esté publicado ni que el cambio esté integrado a `main`.

### Revisión estática de permisos y enlaces iOS — 2026-12-03

El `AndroidManifest.xml` de Cliente declara `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS` y `RECORD_AUDIO`; el intent-filter HTTPS usa `android:autoVerify="true"` y el host configurable `appLinkHost`. La app conserva también el esquema propio `glowapp://`. En el código, PushService solo solicita notificaciones cuando se invoca con `solicitarPermiso: true`, y las pantallas de proveedores exponen acciones de ajustes ante denegación de ubicación. Esto demuestra configuración/flujo estático, no que el sistema operativo muestre correctamente los diálogos.

La captura biométrica verifica consentimiento vigente antes de inicializar la cámara. El dictado comprueba el estado del micrófono al pulsar el control de voz, muestra una explicación previa si está denegado y orienta a ajustes ante bloqueo permanente. Las solicitudes no parten del arranque global. La aceptación/denegación del diálogo nativo y los estados posteriores aún requieren prueba con el Cliente instalado en Android; para navegador, también falta probar el prompt real del sitio.

`ios/Runner/Info.plist` incluye textos de uso para cámara, micrófono, reconocimiento de voz, ubicación en uso y biblioteca de fotos. Sin embargo, no se encontró ningún archivo `.entitlements`, `CODE_SIGN_ENTITLEMENTS` ni `com.apple.developer.associated-domains` en el proyecto Xcode. Por eso iOS Universal Links no están configurados en el Cliente actual. Se deja como pendiente condicionado a confirmar distribución iOS y dominio de lanzamiento; no se añadieron entitlements ni se publicó asociación Apple sin esa definición. No hay dispositivo iOS disponible para probar los prompts dinámicos.

### Separación de assetlinks por canal — 2026-12-04

Se corrigió en la rama de auditoría que el workflow web copiara la declaración QA también para `live`. `assetlinks.qa.json` contiene la huella QA; `assetlinks.live.json` queda en `[]` hasta identificar el certificado real de distribución. Los builds Web y Android seleccionan el archivo según el canal y el gate existente compara la declaración elegida con el certificado del APK/keystore antes de subir artefactos o desplegar. Se mantiene `assetlinks.json` con el valor QA para no alterar el dominio Railway QA que ya lo sirve.

Las suites Python del selector/validador pasaron localmente (**13/13**). Falta verificar esta revisión con GitHub Actions; todavía no se desplegó nada. El canal live queda intencionalmente sin declaración válida y no podrá pasar la validación hasta que se configure y confirme el certificado de distribución. Esto evita autorizar accidentalmente el certificado QA en el dominio live.

### Verificación CI de assetlinks por canal — 2026-12-04

La ejecución manual de GitHub Actions [47253709946](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47253709946), sobre `96bd35deecca0779253278a473a3926b3a97cd99` con `canal=staging`, terminó `success`: Analyze & Tests, build web y build Android aprobaron. Se solicitó `deploy=false`, así que los jobs de publicación quedaron omitidos y no hubo despliegue.

Se descargaron ambos artefactos del run. El APK `com.glowapp.glow_client` tiene firma v2 válida; el certificado SHA-256 es `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. La comparación independiente entre el APK descargado y el `assetlinks.json` del artefacto web dio coincidencia exacta (`Matches=True`). El bundle web también apunta a `glowapp-qa-audit` y al host de API Railway QA. Esto valida los artefactos CI de staging, pero no que estén publicados o instalados en el dispositivo.

El PR [#315](https://github.com/Diegoromerov/glowapp-firebase/pull/315) continúa abierto, en borrador, y dirigido a `integration/f0-f2-qa-consolidated`; aún no está integrado a `main`. Siguen pendientes la instalación en el teléfono, porque ADB devolvió `INSTALL_FAILED_USER_RESTRICTED`, y los recorridos interactivos de App Links y permisos. También sigue pendiente configurar `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT` para publicar Hosting QA; no se expuso ni reutilizó ninguna clave privada.

### Validación focalizada y despliegue QA de Fase 3 — 2026-12-04

El run local `flutter test --no-pub` sobre `firebase_email_auth_service_test.dart`, `deep_link_service_test.dart`, `ruta_arranque_test.dart`, `routes_contract_test.dart`, `auth_gate_test.dart`, `login_build_test.dart` y `forgot_password_otp_privacy_test.dart` terminó con **59/59 aprobadas**. Incluye 11 casos del servicio Firebase Email/Password, rutas y enlaces, pantallas de login/recuperación y AuthGate. El primer intento de compilación falló porque `C:\Temp` se quedó sin espacio; al dirigir `TEMP`/`TMP` a `D:\CodexTemp\flutter-temp`, el conjunto completo pasó sin modificar los tests.

La rama `fix/qa-firebase-login-api-error` se publicó solo en `glowapp-qa-audit / qa-isolated`, servicio `glow-client-qa`: deployment `d1f6d466-ae41-4e34-97ef-6b72eeb0956e`, commit `4ce7adb256895c75f0f30b5fc8794910f1537a04`, estado `SUCCESS`. Los otros cuatro servicios QA permanecen Online y el entorno no presenta fallos ni trabajo pendiente. Producción y Firebase Hosting no se desplegaron. Railway queda siguiendo la rama de auditoría fijada a ese commit, no la rama de integración.

Smoke HTTP posterior al despliegue: `/`, `/auth/login`, `/auth/register?ref=QA-AUDIT`, `/auth/forgot-password`, `/bienvenida-invitacion?codigo=QA-CHECK`, `/flutter_bootstrap.js` y `/.well-known/assetlinks.json` respondieron HTTP 200. El encabezado CSP contiene `www.gstatic.com` y `fonts.gstatic.com`; `assetlinks.json` declara `com.glowapp.glow_client` y la huella QA `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. `main.dart.js` identifica `glowapp-qa-audit` y el host de API `glowapp-api-qa-qa-isolated.up.railway.app`, y no contiene el host de API live. Estas comprobaciones no sustituyen la prueba interactiva de cuenta ni la instalación Android.


### Preparación de instalación por Files — 2026-12-03

ADB volvió a detectar el teléfono Xiaomi (uzdea6lvk5dojfu). Se verificó el APK QA y su certificado SHA-256 coincide con el assetlinks QA. El APK se copió a /sdcard/Download/GlowApp-QA.apk y se abrió la app Google Files en el dispositivo. La comprobación pm list packages com.glowapp.glow_client no encontró el paquete instalado, así que copiar el archivo y abrir Files no cuentan como instalación. Sigue pendiente que el usuario abra Descargas, toque el APK y acepte el permiso/confirmación de Android; no se intentó eludir INSTALL_FAILED_USER_RESTRICTED.


### Revalidación Android emulada de App Links — 2026-12-03

Se instaló el APK QA verificado en un emulador Android 15 (API 35). La actividad `com.glowapp.glow_client/.MainActivity` pasa a primer plano al iniciarse. El emulador no sustituye la validación final en el Xiaomi (Android 16).

La comprobación de App Links no aprobó el dominio: `pm get-app-links --user cur` muestra `glow-client-qa-qa-isolated.up.railway.app: 1024`, el estado del usuario mantiene el host deshabilitado y una URL HTTPS del host resolvió a Chrome, no a la app. Tras restablecer el estado y solicitar la reverificación, el mismo error persistió tras más de un minuto. Android documenta los códigos desde 1024 como errores específicos del verificador, distintos de `verified`; el resultado sigue fallando y no se considera una asociación válida ([guía oficial de Android](https://developer.android.com/training/app-links/verify-applinks)).

El endpoint `/.well-known/assetlinks.json` del host QA respondió HTTP 200 con JSON válido, paquete `com.glowapp.glow_client` y huella SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`, igual a la firma del APK instalado. La API oficial de Digital Asset Links de Google, consultada para el host QA y la relación `delegate_permission/common.handle_all_urls`, devolvió esa misma declaración y certificado. La conectividad de red del emulador está validada, pero el estado Android `1024` persiste; por tanto, quedan por investigar el fallo específico del verificador del dispositivo y la resolución de enlaces. No se forzó la aprobación manual del dominio.

El Xiaomi sigue conectado y conserva `/sdcard/Download/GlowApp-QA.apk`, pero `pm list packages com.glowapp.glow_client` no devuelve el paquete. El usuario debe aceptar la instalación desde Files para probar allí enlaces y permisos. La instalación del emulador no concede permisos peligrosos: cámara, ubicación, micrófono y notificaciones continúan sin permiso, y sus recorridos interactivos siguen pendientes.



### Entrega de App Link con selección de usuario en emulador — 2026-12-04

Para separar el filtro de la app del verificador automático, se activó temporalmente la selección de usuario solo en el emulador Android 15. Con esa selección, una URL HTTPS QA `/register?ref=QA-CHECK` se entregó a `com.glowapp.glow_client/.MainActivity`. Esto demuestra que el filtro permite entregar el enlace cuando el usuario elige GlowApp; no confirma el destino Flutter ni la verificación de dominio.

La selección manual se restauró inmediatamente a deshabilitada. La consulta final `pm get-app-links --user cur` volvió a mostrar dominio en estado `1024` y selección `Disabled`, por lo que la prueba automática sigue fallando y el emulador quedó sin la excepción manual. Android documenta que la selección de usuario y la verificación del dominio son estados separados ([comandos ADB oficiales](https://developer.android.com/tools/adb)).


### Matrices de Fase 3 — 2026-12-03

El plan pide una matriz ruta × plataforma × sesión y otra permiso × decisión × alternativa. La siguiente separación registra las aserciones de código y prueba, junto a lo que sigue sin recorrido en dispositivo.

#### Matriz ruta × plataforma × sesión

| Ruta/caso | Estado de sesión | Web | Android emulator | Xiaomi | iOS |
|---|---|---|---|---|---|
| Inicio sin URI | Sin sesión | Test de arranque: abre inicio; UI de navegador pendiente. | MainActivity inicia; destino Flutter y pantalla no verificados. | N/V: app no instalada. | Condicional a que iOS sea canal de distribución. |
| Login/registro | Sin sesión | Tests cubren rutas públicas y registro limpio; recorrido visual pendiente. | Ruta visual no probada. | N/V: app no instalada. | Condicional. |
| Login/registro | Sesión presente | Destino de sesión no probado en navegador. | N/V. | N/V: app no instalada. | Condicional. |
| Invitación | Sin sesión | Tests conservan código por URL limpia y fragmento web; UI pendiente. | N/V; no se comprobó el destino de la invitación. | N/V: app no instalada. | Condicional. |
| Invitación | Sesión presente | Comportamiento con sesión activa N/V. | N/V. | N/V: app no instalada. | Condicional. |
| Ficha de prestador | Sin sesión | Tests: ruta limpia, esquema propio, query y fragmento; ficha pública. | HTTPS no abre la app: Android da estado `1024` y resuelve a Chrome. Esquema propio no probado en runtime. | N/V: app no instalada. | Condicional. |
| Ficha de prestador | Sesión presente | Test declara ficha pública; flujo de sesión real N/V. | N/V. | N/V: app no instalada. | Condicional. |
| Seguimiento de cita con ID | Sin sesión | Test mapea ID; los datos personales requieren sesión. | N/V en pantalla. | N/V: app no instalada. | Condicional. |
| Seguimiento de cita con ID | Sesión presente | Destino con sesión autenticada N/V. | N/V. | N/V: app no instalada. | Condicional. |
| Enlace desconocido/retirado | Sin sesión | Tests verifican ignorar enlace y no romper la app; navegador no probado. | N/V. | N/V: app no instalada. | Condicional. |
| Enlace desconocido/retirado | Sesión presente | Tests verifican que el enlace no expulsa al usuario; navegador no probado. | N/V. | N/V: app no instalada. | Condicional. |

La matriz recoge contratos de `deep_link_service_test.dart`, `ruta_arranque_test.dart` y `routes_contract_test.dart`; no presenta sus aserciones como recorridos visuales. La suite focalizada completa fue 59/59 aprobada. En el emulador, el único recorrido runtime observado es el inicio de MainActivity y la resolución fallida del enlace HTTPS QA.

#### Matriz permiso × decisión × alternativa

| Capacidad | Contexto/alternativa revisados en código | Aceptar | Rechazar | Denegación permanente | Recuperar en Ajustes |
|---|---|---|---|---|---|
| Ubicación | La carga de prestadores consulta el permiso existente; «Mi ubicación» solicita por gesto. Sin permiso se conserva centro y búsqueda manual. | N/V dinámico | N/V dinámico | N/V dinámico | N/V dinámico |
| Notificaciones | Inicio/login/registro no solicitan; el botón en Ajustes sí. Si no se autoriza, se omite el registro push. | N/V dinámico | N/V dinámico | N/V dinámico | N/V dinámico |
| Cámara | `CaptureScreen` revisa consentimiento antes de iniciar cámara; sin consentimiento explica y sale. `enableAudio: false`. | N/V dinámico | N/V dinámico | N/V dinámico | N/V dinámico |
| Biometría local | Opt-in explícito en Ajustes; exige biometría disponible y autenticación exitosa antes de guardar preferencia. | N/V dinámico | N/V dinámico | N/V dinámico | N/V dinámico |

#### Estados de carga, vacío, offline y error

| Escenario | Evidencia automatizada/estática | Estado dinámico |
|---|---|---|
| Enlace/fragmento vacío | Tests de enlace y arranque verifican que no rompe ni crea una ruta accidental. | UI de error/carga no observada en plataforma. |
| Ruta desconocida o retirada | Tests la ignoran con seguridad. | Web y Android con/sin sesión pendientes. |
| Sin conexión al resolver un enlace | No se encontró prueba dedicada de desconexión en la suite focalizada revisada. | N/V. |
| Ubicación sin permiso | Código mantiene búsqueda manual y centro por defecto. | Rechazo y estado offline no simulados en dispositivo. |
| Cámara sin consentimiento o no disponible | Código espera consentimiento y muestra alternativa si falta cámara. | Permisos denegados/cámara no disponible no comprobados en dispositivo. |
| Carga/vacío/error de destino | La suite estática no acredita estos estados en ejecución visual. | Pendiente recorrido web y Android autenticado/no autenticado. |

En Android emulator, AppOps mostró ubicación, notificaciones, cámara y micrófono sin conceder después del arranque; esto acredita solo el estado inicial. No se verificaron los diálogos ni las alternativas después de una decisión. No se ejecutó prueba biométrica; el estado de enrolamiento del emulador no se comprobó. iOS queda condicionado a confirmar que sea canal de distribución.

El emulador muestra permisos peligrosos sin conceder tras abrir la app, pero ese estado inicial no demuestra el comportamiento de aceptación/rechazo. El APK sigue en Descargas del Xiaomi; el paquete no aparece instalado. iOS queda condicionado a que forme parte del canal de distribución.


### Instalación QA en Xiaomi — 2026-12-03

El dispositivo `24117RN76L` está conectado por ADB. Se confirmó que `/sdcard/Download/GlowApp-QA.apk` existe (126.450.218 bytes) y que el paquete `com.glowapp.glow_client` aún no está instalado. Se extrajo una copia local del APK para la instalación por ADB; Android respondió `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`. No se eludió la restricción y no se instaló la aplicación. Para continuar, el usuario debe abrir Archivos → Descargas → `GlowApp-QA.apk` y aceptar la instalación/permiso solicitado por Android. Hasta entonces, los recorridos de App Links y permisos en Xiaomi siguen N/V.

### Observación del emulador Android — 2026-12-04

Al abrir el Cliente en el emulador Android 15, Android registró `ANR in com.glowapp.glow_client` con razón `failed to complete startup` (PID 1770). La pantalla alcanzó a mostrar el formulario de registro detrás de un diálogo «System UI isn't responding». Tras reiniciar solo el emulador, el problema volvió; `dumpsys window` reportó una ventana «Application Not Responding: com.glowapp.glow_client». El logcat también muestra ANR de otros procesos Android/Google durante el mismo periodo, con 86–88% de I/O wait. Esto prueba un bloqueo de arranque en este emulador, pero no identifica por sí solo si el origen está en GlowApp o en la saturación del dispositivo virtual; no se marca PASA ni se descarta como fallo de app. `dumpsys activity lastanr` no expuso el trace y `adbd` rechazó root, de modo que no se obtuvo el stack. El bugreport integral no produjo el archivo tras varios minutos y se detuvo para no seguir cargando el emulador. La interacción de rutas/permisos queda N/V hasta repetir en un emulador estable o en el Xiaomi después de instalar `GlowApp-QA.apk`. No se concedieron permisos ni se completó registro/autenticación en este intento.

### Verificación adicional web y del Xiaomi — 2026-12-04

- En una carga fría de `/#/auth/register` en el navegador integrado de QA, la pantalla quedó blanca en dos observaciones consecutivas (carga inicial y recarga). El árbol accesible solo expuso el control «Enable accessibility». No se envió el formulario ni se creó una cuenta. La consola no mostró errores JavaScript, pero Firebase JS SDK registró la advertencia `app/idb-open: The connection was closed`. Se registra como fallo reproducido en este instrumento; no se atribuye todavía al cliente general porque no se pudo completar una comparación en Chrome externo.
- La respuesta HTTP del sitio QA y de `/flutter_bootstrap.js` fue 200; el módulo `https://www.gstatic.com/firebasejs/11.9.1/firebase-app.js` respondió 200. La CSP servida incluye `www.gstatic.com` en `script-src` y `connect-src`, y `fonts.gstatic.com` en `font-src`/`connect-src`. Esto descarta una omisión de esos orígenes en la CSP observada, pero no demuestra que Flutter termine de renderizar en navegadores externos.
- Una sesión web anterior había mostrado las pantallas de login y recuperación; el primer acceso a ruta desconocida había quedado blanco y después de recargar llegó a Home. Es evidencia parcial del navegador integrado, no un recorrido completo ni una validación de destinos con sesión.
- El Xiaomi conectado (`24117RN76L`, Android 16) conserva `/sdcard/Download/GlowApp-QA.apk` (126.450.218 bytes). `pm path com.glowapp.glow_client` no devolvió ruta: el paquete sigue sin instalarse. No se reintentó la instalación por ADB ni se eludió el aviso del sistema; queda abrir Files/Archivos → Descargas → `GlowApp-QA.apk` y confirmar la instalación en el teléfono.

**Estado:** Fase 3 continúa parcial. La prueba física de rutas, App Links y permisos está bloqueada hasta instalar el APK; la causa de la pantalla blanca web aún no está aislada y requiere comparación en un navegador externo. Producción no se modificó.


### Seguimiento de la pantalla web en blanco: revisión estática — 2026-12-04

La inspección del código en la revisión del PR confirma que `runApp` se ejecuta después de una cadena de inicialización asíncrona: Firebase, preferencia de audiencia, hidratación de sesión, migración de identidad local, migración de reserva pendiente, carga/arranque de Crash Reporting, carga de consentimiento de Analytics y, si existe token, lectura del token antes del registro de push. Varias etapas consultan `SharedPreferences` o `flutter_secure_storage`; la hidratación de sesión limita su espera a 4 segundos, pero las migraciones y la ruta de carga/guardado del almacén de Crash Reporting no muestran un timeout explícito. La configuración web de `flutter_secure_storage` declara IndexedDB (`dbName: FlutterEncryptedStorage`).

Esta cadena es una **causa candidata**, no una causa raíz demostrada: el aviso `app/idb-open: The connection was closed` aparece en la consola Firebase del navegador integrado, pero no hay trazas por etapa que demuestren cuál `await` se demora ni que ese aviso sea el mismo acceso de almacenamiento. No se cambió el código. Para aislarlo falta repetir en un navegador externo estable y medir cada etapa previa a `runApp`; el resultado no se generaliza a Chrome ni a usuarios hasta esa comprobación.


### Revisión del contrato de rutas desconocidas — 2026-12-04

La lectura conjunta de `deep_link_service.dart`, `deep_link_host.dart`, `main.dart` y `deep_link_service_test.dart` confirma que un enlace no reconocido devuelve `null` y el host lo ignora para preservar la pantalla/sesión actual; una ruta no registrada enviada al `onGenerateRoute` cae en `ProvidersScreen`. Los tests existentes cubren intencionalmente ese comportamiento. No se confirma un defecto funcional de «ruta desconocida en blanco»; la comprobación dinámica de destinos sigue pendiente por disponibilidad del navegador/dispositivo. El comentario inicial de `deep_link_service.dart` que promete «siempre hay destino» no coincide con el contrato probado, por lo que se registra como documentación de código desactualizada (P3), sin cambio funcional.


### Revalidación del entorno QA aislado — 2026-12-04

Railway glowapp-qa-audit / qa-isolated no tiene cambios staged ni trabajo pendiente; los cinco servicios reportan último deployment SUCCESS. El cliente glow-client-qa sirve el commit 4ce7adb256895c75f0f30b5fc8794910f1537a04 (deployment d1f6d466-ae41-4e34-97ef-6b72eeb0956e). GET / del cliente y GET /api/health de glowapp-api-qa respondieron HTTP 200; el health reporta env=staging y commit 532b9b5e52b5dd412f896db547916e69cf9c107e. Esto confirma disponibilidad de los endpoints QA, no el render de Flutter, la autenticación visual, App Links ni los permisos en el dispositivo. Producción no se modificó.


### Alcance de la prueba automática de permisos web — 2026-12-04

El test `apps/glow_client/tools/test_permissions_policy.py` verifica ahora la política en `firebase.json` y `nginx.conf`; Railway QA responde HTTP 200 e incluye el encabezado esperado. No solicita permisos ni cubre aceptación, rechazo, denegación permanente, recuperación desde ajustes o permisos Android/iOS. Por tanto, confirma la política HTTP publicada, pero no prueba los flujos de decisión y alternativa en runtime. Las comprobaciones de decisiones permanecen pendientes en navegador/dispositivo.

### Revalidación de certificado y Digital Asset Links de Railway QA — 2026-12-04

Se inspeccionó el APK QA copiado desde Descargas del Xiaomi, sin instalarlo. `apksigner verify --print-certs` confirmó firma APK v2 válida; `aapt dump badging` identificó el paquete `com.glowapp.glow_client`, versión `1.0.0` (versionCode 1), targetSdk 36. La huella SHA-256 del certificado es `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`.

La API oficial de Digital Asset Links de Google, consultada para `https://glow-client-qa-qa-isolated.up.railway.app` y la relación `delegate_permission/common.handle_all_urls`, devolvió una declaración para `com.glowapp.glow_client` con esa misma huella SHA-256. Esto confirma que Google puede leer la declaración publicada y que coincide con el certificado del APK inspeccionado. No invalida el estado Android `1024` ya observado en el emulador ni demuestra que Android verifique el dominio o entregue los enlaces automáticamente.

En el Xiaomi, el APK existe en `/sdcard/Download/GlowApp-QA.apk`, pero `pm path com.glowapp.glow_client` sigue sin encontrar el paquete. No se instaló. Siguen pendientes la instalación aceptada desde Files, la revisión de estado App Links en el Xiaomi, la apertura de enlaces con y sin sesión, y las decisiones reales de permisos. La asociación automática permanece **no aprobada** hasta resolver el `1024` en Android.

### Contraste del intent-filter compilado — 2026-12-04

Se inspeccionó el manifiesto binario del mismo APK QA que está en Descargas del Xiaomi. El filtro de enlaces HTTPS contiene `android:autoVerify=true` y el host exacto `glow-client-qa-qa-isolated.up.railway.app`, igual al sitio cuya declaración devuelve Google Digital Asset Links API. Esto descarta una discrepancia visible entre el host compilado, el dominio consultado y el JSON publicado. No explica por sí solo el estado `1024` en Android; permanece necesario comprobar la instalación en Xiaomi y obtener diagnóstico actualizado del verificador allí.

### Revalidación visual web de rutas públicas — 2026-12-04

En una pestaña IAB nueva contra Railway QA, las rutas de registro, login y recuperación de contraseña renderizaron sus formularios en captura visual. La ruta `/bienvenida-invitacion?codigo=QA-CHECK` mostró la invitación y el código; al pulsar «Continuar» la app navegó a `/home`. El registro y login permanecieron sin datos y no se enviaron formularios. La consola del navegador para la ruta de registro no registró errores ni advertencias en esta observación.

**Corrección de interpretación:** el árbol de accesibilidad del navegador solo exponía «Enable accessibility», pero la captura visual mostraba la interfaz Flutter. Por ello, la observación anterior de «pantalla blanca» no queda reproducida por esta validación y el árbol accesible por sí solo no sustenta que la UI estuviera en blanco. La prueba se limita a este navegador IAB y a la vista visual; no demuestra render correcto en todos los navegadores ni cobertura adecuada de lector de pantalla.

Al continuar desde la invitación, la pestaña llegó a Inicio y Perfil mostró una sesión que ya estaba presente en el contexto del navegador. No se introdujeron credenciales, no se editó el perfil y no se registraron identificadores personales en este informe. El origen de esa sesión no se determinó; este recorrido no se cuenta como prueba de autenticación QA controlada ni como evidencia de acceso aislado a datos QA. No se probaron decisiones de permisos en este navegador.

### Reproducción y corrección del error de detalle de prestador — 2026-12-04

La API QA respondió HTTP 200 a `GET /api/providers` con `count=0`; `GET /api/providers/3` con los encabezados requeridos respondió HTTP 404 y `No encontrado`. En la versión del cliente actualmente desplegada en Railway QA, la ruta `/#/provider-detail/3` mostró visualmente «Sin Conexión a Internet», aunque el caso observado fue una ficha inexistente. Esto reproduce el mensaje engañoso en QA y confirma que el ID 3 no es un fixture válido para evaluar carga exitosa del perfil.

Se corrigió el mapeo de errores: la respuesta «No encontrado» se presenta como «Profesional no encontrado», mientras que `SocketException` conserva un mensaje de conectividad. El test unitario focalizado pasó 2/2 en local. `flutter analyze` focalizado no reportó errores ni advertencias; devolvió 17 observaciones `info` preexistentes en otras partes de `provider_detail_screen.dart` (estilo/`const`).

Railway `qa-isolated` desplegó el commit `d23026713b4ec8d4d25fdc83f2bca9d9e8103d69` con deployment `bd14d497-d146-4229-b209-1d2a40c0d6ef` en estado SUCCESS; los cinco servicios quedaron Online y sin issues. La verificación visual en el navegador QA de `/#/provider-detail/3` mostró «Profesional no encontrado» y «No encontramos este profesional», confirmando el mapeo corregido en el sitio. El recorrido de éxito aún requiere una ficha válida en datos QA; `/api/providers` actualmente tiene `count=0`. El PR #315 sigue abierto como draft; no se integró a la rama base ni se desplegó a producción. En Android, las pruebas de instalación, App Links y permisos siguen pendientes de aceptación manual del instalador en el Xiaomi.

### Revalidación de regresiones de rutas y detalle — 2026-12-04

Con temporales de Flutter dirigidos a `D:\CodexWork\flutter-temp` para no depender del espacio limitado en C:, se ejecutaron `test/deep_link_service_test.dart`, `test/routes_contract_test.dart` y `test/provider_detail_error_test.dart`: **33/33 pruebas aprobadas**. Las suites cubren aceptación por canal, enlaces de prestador/reserva/invitación/autenticación, enlaces desconocidos, destinos registrados y los mensajes de error 404 frente a error de transporte. La prueba automatizada no sustituye el recorrido Android con el instalador, App Links runtime ni decisiones de permisos.

Reconsulta ADB 2026-12-04: el Xiaomi Android 16 sigue conectado (`24117RN76L`), pero `pm path com.glowapp.glow_client` no devolvió paquete instalado. La APK QA sigue requiriendo que el usuario acepte la instalación desde Archivos/Descargas; hasta entonces no se ejecutan pruebas físicas ni se concede permiso alguno.

### Permissions-Policy en Railway QA — 2026-12-04

La inspección de respuesta HEAD de `https://glow-client-qa-qa-isolated.up.railway.app/` confirmó HTTP 200 y el encabezado `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`. El hallazgo era una diferencia de canal: el valor ya estaba en `firebase.json` para Firebase Hosting, pero el Dockerfile de Railway usa Nginx y su configuración carecía del header.

Se agregó el mismo encabezado a `apps/glow_client/nginx.conf` y se extendió `tools/test_permissions_policy.py` para verificar ambos canales. El test Python pasó. Railway `qa-isolated` desplegó el commit `2b5ae308e7b5df8825f0a8e3752f399a7217711d` (deployment `c2ab0c42-7456-40b4-9326-339d76518aa2`) en SUCCESS; los cinco servicios están Online y sin issues. La respuesta HTTP live incluye el header esperado. Esto valida la política publicada, no la aceptación/rechazo de permisos por el navegador ni los permisos nativos Android.

### Consulta de permisos web en navegador QA — 2026-12-04

Se abrió la ruta pública de registro en Railway QA sobre HTTPS y se consultaron, de forma solo lectura, los estados de `geolocation`, `camera`, `microphone` y `notifications` mediante `navigator.permissions.query`. El navegador de prueba devolvió `TypeError` para los cuatro descriptores; por tanto, no fue posible observar estados concedido/denegado desde esta sesión. No se solicitaron permisos, no se usaron sensores ni se enviaron formularios. La consulta es una limitación del controlador/API del navegador y no demuestra un defecto de la app. La política HTTP de Permissions-Policy sigue verificada por separado; la prueba interactiva de aceptación/rechazo continúa pendiente en navegador normal y en Android instalado.

### Instalación y primer arranque en Xiaomi — 2026-12-04

Se copió desde `/sdcard/Download/GlowApp-QA.apk` al disco D y se instaló con `adb install -r`; Android respondió `Success`. SHA-256 del archivo: `620367A4E1962C1EEE648B9A391055F0A4CFBB403911D20B3E95AF0E2E2D82F7`. El paquete instalado es `com.glowapp.glow_client`, versión `1.0.0` (versionCode 1), target SDK 36. `MainActivity` quedó como actividad en primer plano y la app mostró Home con la guía inicial; no se ingresaron credenciales ni se modificaron datos.

Android informa `glow-client-qa-qa-isolated.up.railway.app: verified`, firma SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A` y `Verification link handling allowed: true`. Sin embargo, la preferencia del usuario tiene ese host en `Disabled`, y `resolve-activity` devuelve `ResolverActivity`, no la app. Por ello, la asociación criptográfica está verificada pero la apertura automática del enlace todavía no pasa en este perfil. Se debe habilitar en Ajustes de Android → Aplicaciones → GlowApp → Abrir de forma predeterminada / Abrir enlaces compatibles y repetir el toque sobre un enlace QA.

Tras el primer arranque, `POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `CAMERA` y `RECORD_AUDIO` permanecen `granted=false`; no se solicitaron durante Home, lo cual confirma que el inicio no abre permisos anticipadamente. No fue posible ejecutar interacciones táctiles mediante ADB: Android rechazó `input keyevent` por falta de `INJECT_EVENTS`. Por tanto, los recorridos de enlace desde la UI y la aceptación/denegación contextual de permisos aún requieren interacción manual en el Xiaomi; no se debe tomar el estado inicial `false` como prueba de los flujos de concesión o recuperación.

Revisión estática complementaria: `apps/glow_client/lib/services/push_service.dart` llama a `requestPermission()` solo si `solicitarPermiso=true`; las llamadas desde `main.dart`, login y registro dejan el valor por defecto (`false`), y `SettingsScreen` lo pasa a `true` desde la acción «activar». El inicializador `FcmService.initialize()` en `glow_core` solicita permisos, pero no se encontró ninguna llamada a ese inicializador desde `glow_client`; AuthService solo invoca su método de registro de token. Esto delimita la ruta que se ejercitó en el primer arranque, sin sustituir el clic real del botón de Ajustes.

### Reintento aislado de App Links en Pixel 9 AVD — 2026-12-04

Se revalidó el Pixel 9 AVD con la APK instalada y la misma firma QA `7F:26:…:47:5A`. Antes de reiniciar la verificación, Android guardaba `1024`; tras `pm reset-app-links` y `pm verify-app-links --re-verify`, el estado quedó `none` y `resolve-activity` continuó devolviendo `ResolverActivity`. No se fuerza `approved` ni se cambia el estado de selección del usuario, porque eso falsearía la prueba de asociación automática. Durante el arranque en frío el emulador registró ANR de varios servicios del sistema; tras cerrar el emulador se mantuvo conectado el Xiaomi. El resultado AVD es no verificable por ahora; en cambio, el Xiaomi sí declara el host `verified` pero conserva la preferencia `Disabled` observada arriba.


### Corrección del selector manual de ubicación — 2026-12-04

La revisión estática detectó que el diálogo «Buscar» pedía una dirección, pero su acción llamaba `Geolocator.getCurrentPosition()`; además, el selector manual no tenía un punto de entrada accesible desde los estados `denegada` y `noDisponible`. Esto podía volver a pedir GPS y hacía que la alternativa manual anunciada no cumpliera su función.

Se corrigió el flujo: esos estados ahora ofrecen «Escribir dirección»; los diálogos de ubicación bloqueada/apagada ofrecen tanto ajustes como entrada manual; el texto ingresado se consulta en OpenStreetMap Nominatim, restringido a Colombia, y la interfaz informa que transmite ese texto al proveedor externo y no accede al GPS. La respuesta de geocodificación valida HTTP, resultados y coordenadas. No se envió ninguna dirección real durante la auditoría.

Verificación local: tests de geocodificación 5/5; suite combinada de geocodificación, deep links, contrato de rutas y error de detalle 38/38. `flutter analyze` focalizado no registró errores; también reportó 12 advertencias y 41 observaciones de estilo, principalmente en `providers_screen.dart`. `git diff --check` no reporta problemas. La búsqueda con Nominatim no se ha validado contra el servicio en vivo ni en Xiaomi. Este cambio aún no está desplegado en Railway QA ni integrado a `main`; las pruebas Android de permisos y App Links siguen pendientes de interacción manual.


### Despliegue QA de la corrección de ubicación manual — 2026-12-04

El commit `f2ddc071af26153765f7c8c614e075e82b7d2047` se desplegó en Railway `glowapp-qa-audit / qa-isolated` como deployment `1a8c652a-0014-41df-ab3c-4c5d503aa8ad` (SUCCESS). `glow-client-qa` quedó Online con una réplica, sin issues y sin despliegues fallidos recientes. La página QA respondió HTTP 200, `text/html`, y mantuvo `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`. Esto verifica el despliegue y el endpoint, no el flujo interactivo del selector de dirección ni una consulta real a Nominatim. El APK Android todavía requiere que la persona habilite «Abrir enlaces compatibles» en el Xiaomi y toque la alternativa de ubicación; no se hicieron cambios en `main` ni en producción.


### APK QA actualizado para validación Android — 2026-12-04

El workflow manual `47289107823` se ejecutó sobre `4b8de73` con `app=cliente`, `plataforma=android`, `canal=staging` y `deploy=false`. Analyze & Tests y Build glow_client Android APK finalizaron SUCCESS; las tareas de build de prestador y cliente web se omitieron según selección. El APK se descargó como `D:\CodexWork\apk-qa\phase3-f2ddc07\app-release.apk`, SHA-256 `B41127A318DBF4E8FE2782E9039B2A7423BB3819E3BEA7D3E3260883956C0A9C`. `apksigner` confirmó que el certificado es idéntico al APK instalado: `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. Se copió a `/sdcard/Download/GlowApp-QA.apk` y `adb install -r` respondió `Success`; la app abrió y los datos existentes se conservaron.

Tras actualizar, Android aún informa el host QA `verified` y la autorización del sistema habilitada, pero la preferencia del usuario mantiene el host en `Disabled`; no se ejecutó un toque de enlace que pruebe el enrutamiento. La app está mostrando la guía inicial en el paso 1/8. No se pudieron simular toques con ADB por la restricción `INJECT_EVENTS`; permanecen pendientes la interacción manual con «Abrir enlaces compatibles», el recorrido de App Links, el flujo manual de dirección y las decisiones contextuales de permisos. El APK de prueba no se publicó en tienda ni se usó para producción.


### Revalidación web posterior al despliegue móvil — 2026-12-04

Railway QA respondió HTTP 200 en `/`, `/main.dart.js` (5.514.161 bytes) y `/.well-known/assetlinks.json`. El JavaScript publicado contiene `nominatim.openstreetmap.org`, confirmando que el servicio geocodificador quedó incluido en el build desplegado. No se ejecutó una consulta a Nominatim ni se transmitió una dirección. La política HTTP sigue incluyendo geolocation, camera, microphone y payment para el mismo origen. El `assetlinks.json` publicado conserva `com.glowapp.glow_client`, la relación `delegate_permission/common.handle_all_urls` y la huella `7F:26:…:47:5A`, que coincide con el APK actualizado del Xiaomi. La resolución de links desde el dispositivo aún depende de habilitar el vínculo en Ajustes; esto no se infiere de la respuesta HTTP ni de la huella coincidente.

### Matrices consolidadas de salida de Fase 3 — 2026-12-04

Las matrices siguientes distinguen contratos cubiertos por pruebas, comportamiento observado en QA y filas que todavía requieren decisión o interacción humana. Una prueba unitaria del mapeador no demuestra que Android o iOS entregue el enlace al proceso; un permiso instalado como `granted=false` tampoco demuestra el diálogo ni la recuperación.

#### Ruta × plataforma × sesión

| Ruta/entrada | Web QA sin sesión | Web QA con sesión | Android QA sin sesión | Android QA con sesión | Estado/evidencia |
|---|---|---|---|---|---|
| `/auth/login`, `/auth/register`, `/auth/forgot-password` | Login/registro/recuperación renderizaron en IAB; no se enviaron formularios | No se probó con sesión controlada | El parser reconoce las rutas como públicas; entrega desde App Links pendiente | Pendiente | Parcial: contrato y vista web, sin envío/auth E2E |
| `/bienvenida-invitacion?codigo=…` y `glowapp://invite?ref=…` | Invitación con código renderizó y conservó el parámetro; «Continuar» llegó a `/home` en una sesión preexistente cuyo origen no se estableció | Sesión no controlada; no se atribuye el resultado a ella | El parser conserva el código; invocación en el Xiaomi pendiente | Pendiente | Parcial: test de parser + vista web; sin atribuir autenticación |
| `/provider-detail/{id}` / HTTPS App Link | Ruta pública; ID inexistente mostró «Profesional no encontrado»; no hay ficha QA válida (`count=0`) para éxito | No requiere sesión según contrato | Tras el toque manual informado por el usuario, ADB encontró una instancia de `com.glowapp.glow_client/.MainActivity` lanzada por `com.google.android.googlequicksearchbox` con el intent `VIEW` y URL `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42#/home`. El host está `verified` y su selección `Enabled`. La actividad está ahora en segundo plano; no se pudo observar la pantalla Flutter final ni confirmar si hubo selector antes de la entrega | Igual | Parcial: entrega HTTPS a `MainActivity` confirmada en dispositivo; falta ver la ruta final y observar apertura directa sin selector |
| `glowapp://provider-detail/{id}` | No aplica como URL web | No aplica | Parser cubierto; AVD previo resolvió el esquema a MainActivity; no se hizo recorrido interactivo equivalente en Xiaomi | Pendiente | Contrato probado, entrega real en Xiaomi no verificada |
| `/booking-tracking/{id}` y `/my-bookings` | El contrato marca ambas rutas como privadas; UI con sesión ausente no recorrida | Pendiente | Parser exige sesión; destino tras llegada pendiente | Pendiente | Pendiente E2E, incluyendo redirección/retorno al destino tras login |
| Ruta inexistente / URL interna `/#/home` | El contrato ignora enlaces no reconocidos; ejecución visual con sesión controlada pendiente | Pendiente | No se ha probado el intent real en dispositivo | Pendiente | Pruebas automatizadas; inspección Android actual no demuestra esta fila |
| iOS Universal Links | No aplica | No aplica | No aplica | No aplica | Condicionado a decidir distribución iOS; faltan Associated Domains y dispositivo iOS |

#### Permiso × decisión × alternativa

| Capacidad | Concedido | Denegado | Denegado permanentemente / restringido | Alternativa y evidencia actual |
|---|---|---|---|---|
| Ubicación | Código usa coordenadas y centra/recarga; no probado interactivo | Mensaje y acción «Escribir dirección» en código; no probado interactivo | Explica bloqueo y ofrece Ajustes o «Escribir dirección»; no probado interactivo | Centro predeterminado y búsqueda manual. La búsqueda envía el texto escrito a Nominatim; no se usó dirección real |
| Notificaciones | Arranque registra token si ya tiene permiso; estado de concesión de Xiaomi no observado | El permiso no se pide al inicio; solicitud explícita desde Ajustes | Respuesta de Settings distingue estado `denied`; recuperación/cambio de Ajustes no probado | Se puede continuar usando la app sin pedir permiso en el arranque. El Xiaomi conserva `POST_NOTIFICATIONS granted=false` |
| Cámara | Inicialización tras consentimiento biométrico; no probado interactivo | Mensaje/alternativa de cámara denegada no validado dinámicamente | Recuperación desde Ajustes no probada | Cámara no debe bloquear las pantallas que no requieren captura; falta confirmar en dispositivo |
| Micrófono/voz | Solicitud ligada a activar el control de voz; no probado interactivamente | Feedback dinámico no probado | Código ofrece guía para Ajustes cuando el navegador indica bloqueo/restricción; no probada | En web se ajustó Permissions-Policy; el IAB no pudo consultar estados. Xiaomi conserva `RECORD_AUDIO granted=false` |
| Biometría | Requiere opt-in y soporte del sistema; no probado | No probado | No probado | La revisión estática no reemplaza el ciclo real del sistema |

**Reconsulta del Xiaomi tras el mensaje «listo»:** ADB confirma que el APK QA está instalado, el dominio HTTPS figura `verified` y `Verification link handling allowed: true`; la preferencia del usuario todavía muestra `Disabled` para el host. Los cuatro permisos consultados (`POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `CAMERA`, `RECORD_AUDIO`) continúan `granted=false`. No se forzó la selección del enlace ni se concedieron permisos por ADB.

### Pruebas automatizadas del contrato de ubicación — 2026-12-04

Se agregó `packages/glow_core/test/services/ubicacion_dispositivo_test.dart` con un `GeolocatorPlatform` simulado. Las seis pruebas pasaron: consultar ubicación con permiso pendiente o bloqueado no solicita permiso; la acción explícita solicita una sola vez; una negativa se conserva como estado denegado; el GPS apagado termina sin consultar ni pedir permiso; y el permiso concedido devuelve las coordenadas recibidas. La primera ejecución no encontró espacio temporal en C; al dirigir `TEMP` y `TMP` a `D:\CodexWork\flutter-temp`, el test pasó 6/6; la corrida combinada de ubicación, mensajes/códigos de permiso y consentimiento biométrico terminó 13/13. `dart analyze test/services/ubicacion_dispositivo_test.dart` no encontró incidencias. Estas pruebas verifican la lógica de la app, no sustituyen el prompt real del Xiaomi ni el flujo web.

**Criterio de salida:** Fase 3 sigue **PARCIAL**. El toque manual HTTPS QA quedó registrado por Android como un `VIEW` dirigido a `MainActivity`; se confirma que la app recibió el App Link. La consulta genérica `resolve-activity` sigue devolviendo `ResolverActivity`, así que falta observar la interfaz al tocarlo para saber si el sistema muestra selector, y confirmar la pantalla/ruta final. También se requiere: (1) tocar las acciones de ubicación, voz, cámara y notificaciones y registrar aceptar, denegar y, cuando aplique, bloqueo/recuperación; (2) validar entrada a rutas privadas sin y con sesión controlada; y (3) decidir si iOS forma parte de este canal. Sin completar esos pasos no se declara completa la matriz. No hubo publicación a producción.

### Revalidación integral QA en la rama actual — 2026-12-04

Sobre el checkout con commit `34e58d2`, la regresión `deep_link_service_test.dart`, `routes_contract_test.dart` y `provider_detail_error_test.dart` terminó **33/33 aprobadas** (exit code 0). El último deployment de Railway en `qa-isolated` sigue siendo `1a8c652a-0014-41df-ab3c-4c5d503aa8ad`, `SUCCESS`, del commit de app `f2ddc071af26153765f7c8c614e075e82b7d2047`; no hay cambios staged en el entorno. No se requiere desplegar para esta actualización documental/de pruebas.

Revalidación HTTP independiente: `/`, `/main.dart.js` y `/.well-known/assetlinks.json` responden HTTP 200; la política incluye `geolocation`, `camera`, `microphone` y `payment` para el origen. El bundle incluye `nominatim.openstreetmap.org`, y Digital Asset Links anuncia el paquete Cliente con la huella QA exacta del APK. La búsqueda manual todavía no se invocó ni se transmitió texto de dirección.

En el Xiaomi, la asociación de dominio continúa verificada por Android, pero la selección del usuario sigue `Disabled`; los permisos de ubicación, cámara, notificaciones y micrófono siguen `granted=false`. No hay evidencia nueva de una interacción manual. Producción no se modificó.

### Revalidación ampliada y atribución OSM — 2026-12-04

En el checkout de auditoría, el conjunto de pruebas de Cliente (atribución OSM, enlaces profundos, contrato de rutas, AuthGate, pantalla de seguimiento y geocodificación) terminó **44/44 aprobadas**. En `glow_core`, ubicación, mapeo de permisos y consentimiento/privacidad biométrica terminaron **15/15 aprobadas**. `dart analyze` sobre el nuevo widget de atribución y su test terminó sin incidencias. La ejecución de análisis sobre las dos pantallas completas devolvió advertencias/observaciones de estilo; no se reportaron errores de compilación.

Se agregó la atribución visible `© OpenStreetMap contributors`, enlazada a la página de copyright de OSM, en el mapa de prestadores y en el mapa de seguimiento, solo cuando se muestran mosaicos OSM. El test confirma que el texto de atribución permanece visible en el overlay.

**Riesgo residual del geocodificador:** la app consulta Nominatim directamente con acción manual del usuario y un User-Agent identificable; no implementa autocompletado. La [política oficial de Nominatim](https://operations.osmfoundation.org/policies/nominatim/) limita la API pública a un máximo de una solicitud por segundo por aplicación, requiere atribución y que la app pueda cambiar de servicio cuando OSMF lo solicite. El endpoint actual sigue codificado en el cliente, sin proxy, caché ni cambio remoto del proveedor; antes de ampliar tráfico debe resolverse ese punto. No se envió ninguna consulta real a Nominatim ni una dirección personal durante esta revalidación.

La Fase 3 sigue **PARCIAL** por las interacciones Android/web pendientes: activar App Links en el Xiaomi y observar el enlace, ejecutar decisiones reales de permisos, y recorrer rutas privadas con sesión controlada. No se hizo despliegue a producción.

#### Despliegue QA y verificación del artefacto — 2026-12-04

Railway `qa-isolated` desplegó el commit `4de1e52af11162fcf20edae09b87e30e04e85aed` en deployment `e83fb59b-e9a4-4b78-af04-e0cb2d5deac0`, estado **SUCCESS**. GET de solo lectura a la raíz y `/main.dart.js` devolvió HTTP 200; el bundle (5,515,060 bytes) contiene el texto `OpenStreetMap contributors`, el dominio `openstreetmap.org` y la ruta `copyright`. Esto prueba que el cambio quedó incluido en el artefacto QA; todavía falta observarlo en pantalla y probar el toque al enlace desde Android. No se modificó producción.

### Artefacto Android QA para validación manual — 2026-12-04

GitHub Actions [47300939760](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47300939760), ejecutado sobre `a8a91b3e358c97205f7b5d0fbeb244d27ac5d0fd` con `app=cliente`, `plataforma=android`, `canal=staging` y `deploy=false`, terminó **SUCCESS**. Analyze & Tests, build APK Release, validador de App Links (host y certificado) y subida de artefacto pasaron; los jobs de deploy y build no seleccionados fueron omitidos.

El artefacto `glow-client-apk` se descargó como `GlowApp-QA.apk` (126.614.266 bytes). `apksigner verify` aprobó la firma v2; el certificado QA (`CN=GlowApp QA Client`) tiene SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`, coincidente con el `assetlinks.json` QA observado. SHA-256 del archivo APK: `3B49E8547B867B1F8D04E0FB5355999654D0F885B0F897CF421BDE97004B0420`. El archivo quedó disponible en el equipo de auditoría bajo `D:\CodexWork\apk-qa\phase3-attribution\GlowApp-QA.apk` para instalación controlada.

**Resultado:** el artefacto quedó listo, pero no prueba el runtime del teléfono. Sigue pendiente activar «Abrir enlaces compatibles» en el Xiaomi y tocar el enlace QA para registrar el destino observado. También faltan decisiones de permisos en contexto y rutas privadas con sesión controlada. No se desplegó a producción.


### Inspección visual de ruta desconocida — 2026-12-04

En la pestaña web existente de QA se observó `/#/ruta-inexistente-qa`. La app renderizó la interfaz del mapa de inicio, sin pantalla blanca ni error visible, mientras la URL conservó el fragmento desconocido. La sesión de esa pestaña no se pudo establecer de forma independiente y el plan no fija si ese fallback silencioso a Inicio es el resultado esperado. Se registra como comportamiento observado, no como aceptación de la ruta ni como prueba de sesión ausente/presente. Falta decidir el contrato de fallback y revalidarlo con un contexto de sesión controlado.


### Estado ADB del Xiaomi conectado — 2026-12-04

Lectura de solo consulta del dispositivo `24117RN76L`: `com.glowapp.glow_client` está instalado como versión `1.0.0`; su certificado SHA-256 coincide con el anunciado por QA (`7F:26:…:47:5A`). Android informa el host QA en `verified`, pero la preferencia de usuario está `Disabled`. `pm resolve-activity` resuelve la URL HTTPS `/provider-detail/42` a `ResolverActivity` (`match=0x0`), mientras `glowapp://provider-detail/42` resuelve a `MainActivity` (`match=0x208000`, default). `POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA` y `RECORD_AUDIO` están `granted=false`. No se cambió la preferencia ni se concedieron permisos; no se lanzó el intent porque el teléfono tenía una app ajena a QA en primer plano.

**Lectura del resultado:** el registro Android del esquema propio está bien y la asociación del dominio fue verificada, pero la preferencia elegida por el usuario bloquea la entrega directa HTTPS. ADB no sustituye el gesto de activar «Abrir enlaces compatibles» ni el toque real del enlace; la prueba manual sigue pendiente.


### Instalación del APK más reciente en Xiaomi — 2026-12-04

Con el dispositivo `24117RN76L` conectado y tras autorización previa para instalar/probar, `adb install -r GlowApp-QA.apk` devolvió `Success`. La extracción de solo lectura del `base.apk` instalado produjo SHA-256 `3B49E8547B867B1F8D04E0FB5355999654D0F885B0F897CF421BDE97004B0420`, idéntico al APK de GitHub Actions; `lastUpdateTime` del paquete es `2026-12-04 04:14:04`. No se abrió la app, no se inició una URL ni se cambiaron ajustes/permisos.

Después de instalar, Android conserva el host QA `verified`, pero la elección del usuario `Disabled`. La resolución consultada sigue mostrando `ResolverActivity` para HTTPS y `MainActivity` como predeterminada para `glowapp://`. `POST_NOTIFICATIONS`, ubicación, cámara y micrófono permanecen denegados. La actualización asegura que la siguiente prueba manual use el artefacto exacto de la corrida `47300939760`; aún falta activar manualmente «Abrir enlaces compatibles» y observar el toque del URL.


### Toque manual App Link HTTPS en Xiaomi — 2026-12-04

Después de abrir la pantalla de Ajustes de enlaces predeterminados, el usuario tocó el enlace QA `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42` y observó el selector Android. ADB consultado después del reporte aún muestra el host QA como `verified`, selección `Disabled` y la página `InstalledAppOpenByDefaultActivity` en primer plano. El esquema propio `glowapp://` sigue resolviendo a `MainActivity`. No se eligió ninguna opción desde ADB ni se declaró éxito de App Links HTTPS.

**Siguiente paso:** el usuario debe seleccionar GlowApp en el selector y, si ofrece «Siempre», elegirla; después se repite el enlace y se registra si abre directo. La decisión se verifica con `pm get-app-links` antes de actualizar el estado de la matriz.


### Diagnóstico de Ajustes App Links en Xiaomi — 2026-12-04

La jerarquía UI leída en la pantalla `InstalledAppOpenByDefaultActivity` muestra el cuadro **“1 vínculo verificado”** como un listado con el host y solo el botón `Cancelar`; el nodo del host es informativo (`TextView`, `clickable=false`). Esto explica por qué tocar el nombre del dominio no cambia selección. Android distingue esta ficha informativa de la opción **Open supported links** y de los checkboxes de dominios, que solo aparecen cuando la opción está activada ([documentación Android](https://developer.android.com/training/app-links/verify-applinks), [recursos Android Settings](https://android.googlesource.com/platform/packages/apps/Settings.git/%2B/4ec18698b0f94ebd6fb3c4b543c2aa9bfd5604d5/res/values-es-rUS/strings.xml)). La pantalla subyacente del Xiaomi muestra `En un navegador`; el estado de sistema sigue `Disabled` para el host. Se indicó cerrar el cuadro con `Cancelar` y cambiar esa opción a abrir enlaces en GlowApp/esta aplicación. No se modificó el ajuste por ADB.

### Apertura HTTPS comunicada por el usuario y reconsulta del Xiaomi — 2026-12-04

Después de recibir el enlace `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42`, el usuario confirmó que lo abrió. La reconsulta del Xiaomi conectado `auzdea6lvk5dojfu` muestra el host QA `verified`, `Verification link handling allowed: true` y selección `Enabled`. En `dumpsys activity activities` figura la tarea `com.glowapp.glow_client/.MainActivity`, lanzada desde `com.google.android.googlequicksearchbox`, con intent `android.intent.action.VIEW`, categoría `BROWSABLE` y datos `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42#/home`. Esto confirma que Android entregó el enlace a GlowApp. La actividad ya está en segundo plano (primer plano: Launcher); no se capturó la pantalla Flutter ni se pudo determinar si apareció un selector antes de abrirse. La consulta genérica `resolve-activity` todavía devuelve `ResolverActivity`, por lo que se conserva esa limitación explícita.

`dumpsys package com.glowapp.glow_client` confirma `granted=false` para `POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA` y `RECORD_AUDIO`. No se concedieron permisos ni se lanzó otro intent en esta reconsulta. Los flujos de permisos y rutas privadas siguen pendientes. Producción no se tocó.

### Reapertura y captura de pantalla en Xiaomi — 2026-12-04

Tras la nueva confirmación del usuario de que abrió el enlace, ADB volvió a mostrar `com.glowapp.glow_client/.MainActivity` como actividad reanudada. La captura de pantalla tomada en ese momento mostró el área de contenido completamente negra (con barras del sistema visibles); por ello, la entrega Android del App Link queda confirmada, pero no se aprueba la renderización de la ruta/pantalla. Una comprobación HTTP de solo lectura al API QA devolvió 404 para `/api/providers/42`; `GET /api/providers` respondió 200 con cero prestadores. En ese momento no había un destino de ficha existente en QA. En la siguiente consulta el teléfono ya estaba mostrando otra aplicación, así que no se forzó una nueva navegación ni se cambió el estado del dispositivo. La preparación posterior del fixture y la ruta válida están registradas abajo.

### Preparación de fixture de prestadores QA — 2026-12-04

Se confirmó en Railway que `glowapp-api-qa` pertenece a `glowapp-qa-audit / qa-isolated`, usa PostgreSQL real (`pgAvailable=true`, `servingFabricatedData=false`) y el servicio declara la variable `DATABASE_URL`. Antes de sembrar, la consulta acotada a `demo.%@glowapp.test` devolvió cero cuentas. Se ejecutó dentro del contenedor del API el script guardado `backend/scripts/seedDemoProviders.js`, con `ALLOW_DEMO_SEED=1` y una contraseña aleatoria de 32 bytes generada solo en memoria; resultado `creados=3 actualizados=0`. El seed es transaccional y sus cuentas son ficticias (`@glowapp.test`), no envían correo ni permiten reutilizar una contraseña conocida. El procedimiento de limpieza del mismo script está documentado con `--limpiar`.

Verificación remota posterior, solo lectura y con `X-App-Audience: client`: `GET /api/providers` respondió 200 con 3 perfiles; sus IDs fueron `16`, `14` y `15`. Los detalles de cada perfil respondieron HTTP 200 y contenían entre 3 y 4 servicios. **Siguiente prueba:** abrir en el Xiaomi `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/14` y observar si GlowApp muestra la ficha; la recepción Android ya está confirmada, pero el render del destino todavía no.

### Reintento de ficha válida y estado del despliegue — 2026-12-04

El usuario confirmó que abrió el enlace QA compartido. Railway informa el deployment `f2c15035-1966-47e1-81e7-932ef74bd4f7` del cliente como `SUCCESS`; los cinco servicios de `qa-isolated` están Online, sin fallos recientes ni trabajo pendiente. En el navegador QA, la navegación visual a `/provider-detail/14` y `/#/provider-detail/14` dejó un viewport blanco, sin árbol de contenido Flutter. Esto registra un resultado observado en navegador web; no demuestra por sí solo el resultado en Android.

Se intentó observar el teléfono Redmi Note 14 mediante Enlace Móvil, pero su ventana no expuso estado de accesibilidad y la captura disponible correspondió a otra ventana de escritorio. Por tanto, la confirmación del usuario acredita que abrió el enlace, pero en esta reejecución no se pudo observar si la ficha 14 cargó, si volvió a Home o si quedó en negro. El render Android de una ficha válida sigue **pendiente de evidencia visual**; no se relanzó la aplicación ni se cambió ninguna preferencia o permiso del dispositivo.

### Corrección preventiva de la carrera de arranque del enlace nativo — 2026-12-04

La inspección del flujo encontró que ProvidersScreen.initState() consulta DeepLinkService.huboEnlaceProfundo para decidir el tour, mientras DeepLinkHost obtiene el intent frío después del primer frame. Si el tour se programa antes de que getInitialLink() complete, su navegación a /home puede ganar la carrera y ocultar la ficha aunque Android haya entregado el App Link. Se adelantó la lectura del intent nativo a main() antes de unApp, se almacena y marca el enlace aceptado antes de construir Home, y DeepLinkHost reutiliza ese resultado en lugar de consultarlo por segunda vez. La lectura tiene un timeout de 2 segundos para no bloquear indefinidamente el arranque; los enlaces en caliente siguen en el stream de pp_links.

Verificación local del cambio: lutter test --no-pub test/deep_link_service_test.dart test/ruta_arranque_test.dart test/routes_contract_test.dart test/provider_detail_error_test.dart terminó **42/42 aprobadas**. dart analyze sobre los cuatro archivos modificados no registró errores nuevos; mostró dos avisos existentes (_StubScreen sin uso y una sugerencia prefer_const_declarations). El análisis completo reportó 477 avisos/observaciones del código existente y terminó con exit code 1. La modificación aún debe compilarse como APK QA e instalarse en el Xiaomi para comprobar que el detalle 14 permanece abierto. La pantalla blanca observada en el navegador QA no se atribuye a esta corrección móvil y queda por diagnosticar por separado.
### Instalación APK QA y reintento pendiente en Xiaomi — 2026-12-04

La corrida GitHub Actions [47418088523](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47418088523), del commit `01d0578c250cd3eea6996d90b7e3fe9df1074959`, terminó `SUCCESS`: Analyze & Tests, APK Release y validación del host/certificado App Links QA aprobados. El artefacto `glow-client-apk` se descargó en `D:\CodexWork\glowapp-firebase-phase3-qa\artifacts\phase3-qa\app-release.apk`.

Con la autorización previa del usuario para instalar y probar, `adb install -r` instaló correctamente el APK en el Redmi Note 14 (`auzdea6lvk5dojfu`). `pm get-app-links` confirma host QA `verified`; certificado SHA-256 `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`, coincidente con el esperado. Versión instalada `1.0.0`, `versionCode=1`; última instalación observada: `2026-12-04 15:49:08` hora local del dispositivo.

No se repitió la navegación a `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/14`: el entorno rechazó el comando ADB que intentaba abrir ese intent HTTPS. La consulta posterior muestra TikTok en primer plano y un intent anterior de Chrome para `https://glowapp-mobile-nav.web.app/`; no se atribuye a la URL QA ni a GlowApp. La captura actual corresponde a esa app ajena, por lo que no verifica el render de GlowApp. No se cambiaron ajustes ni permisos.

**Estado:** APK actualizado instalado y dominio QA verificado; falta observar el render de ficha 14 y completar los flujos de permisos en una interacción Xiaomi observable. El build verde y el HTTP 200 no sustituyen la verificación de runtime. Producción no se modificó.
### Diagnóstico de verificación DAL en emulador QA — 2026-12-04

Se instaló el APK de la corrida `47418088523` en el AVD `Medium_Phone_API_35`. El certificado del paquete coincide con el certificado QA publicado. La URL pública `https://glow-client-qa-qa-isolated.up.railway.app/.well-known/assetlinks.json` responde HTTP 200 y declara el paquete `com.glowapp.glow_client` con esa huella. La API oficial de Digital Asset Links de Google también devuelve la relación `delegate_permission/common.handle_all_urls` para ese host, paquete y huella.

En el AVD, el estado del host pasó de código específico `1024` a `none` tras restablecer e invocar el verificador Android (`pm reset-app-links` y `pm verify-app-links --re-verify`). Connectivity informa Wi-Fi `VALIDATED`, pero el estado seguía `none` en la consulta posterior y el proceso de emulación dejó de responder a ADB durante la revisión. El AVD QA se cerró; no se modificaron preferencias/permisos ni se lanzó un enlace en el Xiaomi. La ventana del emulador no admitió captura o interacción de escritorio.

**Lectura:** la declaración del dominio y el certificado pasan la consulta de Digital Asset Links; el verificador del AVD no completó el resultado. La verificación de runtime de la ficha sigue pendiente; el resultado del AVD no invalida la asociación `verified` que ya se observó en el Xiaomi.

### Revalidación de enlace y pruebas focalizadas — 2026-12-04

Se reejecutó desde `apps/glow_client`:

```text
flutter test --no-pub test/deep_link_service_test.dart test/ruta_arranque_test.dart test/routes_contract_test.dart test/provider_detail_error_test.dart
Resultado: 42/42 aprobadas (exit code 0).
```

La cobertura valida el parser de enlaces fríos/calientes, la preservación de `/provider-detail/{id}` ante el fragmento `#/home`, la clasificación pública de la ficha, el contrato de rutas y los errores de carga. No valida la navegación real del `Navigator` sobre el APK ni el render final en el Xiaomi.

Desde `packages/glow_core` también se reejecutaron las suites de ubicación, consentimiento/privacidad biométrica y mensajes de permisos:

```text
flutter test --no-pub test/services/ubicacion_dispositivo_test.dart test/services/biometric_privacy_timeout_test.dart test/services/biometric_consent_fail_closed_test.dart test/permisos_test.dart
Resultado: 15/15 aprobadas (exit code 0).
```

Estas pruebas validan la lógica simulada de permisos y los estados de consentimiento, pero no disparan los cuadros nativos de Android ni verifican la recuperación desde Ajustes en el Xiaomi.

Consulta de solo lectura al Redmi Note 14 (`auzdea6lvk5dojfu`): el paquete `com.glowapp.glow_client` está instalado (`versionCode=1`), y `pm get-app-links` devuelve el host `glow-client-qa-qa-isolated.up.railway.app` como `verified`. En la consulta posterior, la actividad en primer plano era TikTok; el buffer acotado de logcat no contenía el dominio ni la ruta `/provider-detail/14`. Esto no contradice que el usuario informara que abrió el enlace, pero tampoco permite atribuir a esa ruta la actividad actualmente observada ni conocer qué pantalla renderizó.

Railway QA: deployment activo `44e7cd45-7bc5-48a3-aaa2-15010a1c5a9b` (`SUCCESS`, commit `76f2456`); los cinco servicios están en línea y la página raíz, `/provider-detail/14` y `/.well-known/assetlinks.json` responden HTTP 200. Son verificaciones de disponibilidad y asociación, no de la pantalla Flutter.

**Estado:** la corrección pasa las pruebas focalizadas de rutas (42/42) y lógica simulada de permisos (15/15); la entrega Android del enlace se había confirmado anteriormente. Sigue pendiente la inspección visual de la ficha 14 abierta desde el Xiaomi y la matriz interactiva de permisos/rutas autenticadas descrita en el criterio de salida de Fase 3. No se modificaron permisos ni preferencias del teléfono; no se desplegó a producción.

### Revalidación de guard de sesión y rutas privadas — 2026-12-04

Desde `apps/glow_client` se ejecutó:

```text
flutter test --no-pub test/auth_gate_test.dart test/booking_tracking_ruta_test.dart test/profile_session_guard_test.dart test/session_cache_test.dart
Resultado: 14/14 aprobadas (exit code 0).
```

Esto verifica en pruebas aisladas el gate sin sesión, el destino `/booking-tracking`, la validación de expiración de sesión y la caché de sesión. No equivale a recorrer los mismos flujos con una identidad QA en una sesión real de Android; esa fila de la matriz sigue pendiente.

### Reintento de enlace y render QA — 2026-12-04

En el Redmi Note 14 conectado, la captura de solo lectura posterior al aviso de apertura muestra Chrome en `glowapp-mobile-nav.web.app`, no el host QA `glow-client-qa-qa-isolated.up.railway.app`; en ese instante la actividad reanudada era Chrome. Por tanto, esta captura no acredita que la ficha QA 14 se haya abierto ni que GlowApp haya renderizado la ruta. El APK sigue instalado y Android informa el host QA como `verified`; no se lanzó otro intent ni se tocaron preferencias/permisos.

Se comprobó de nuevo el artefacto remoto: `/.well-known/assetlinks.json` y `/provider-detail/14` responden HTTP 200. La petición directa a `/api/providers/14` requiere `X-App-Audience: client`; con ese encabezado la API devuelve HTTP 200 y los datos del fixture Studio Ana con tres servicios. Sin el encabezado, el gateway responde HTTP 400. Esto coincide con la cabecera que `ApiService.fetchProviderDetails` añade en la app.

Se agregó `test/provider_detail_success_test.dart` con la forma exacta del payload QA y un cliente HTTP simulado. La prueba widget pasa **1/1** y verifica que la pantalla presenta Studio Ana, Balayage y su descripción, oculta el indicador de carga y consulta `/api/providers/14` con `X-App-Audience: client`. Esto demuestra el render de la pantalla con datos controlados, pero no sustituye el render nativo del APK ni confirma que un toque del App Link HTTPS haya navegado al perfil en Xiaomi.

**Estado:** la integración API→widget está cubierta en test aislado; la evidencia física actual sigue inconclusa porque Chrome muestra otro origen. Continúan pendientes la observación en pantalla del enlace QA en el Xiaomi, los flujos interactivos de permisos y el recorrido de rutas privadas con sesión real controlada. No se modificó producción.

### Verificación de `/my-bookings` sin sesión — 2026-12-04

Se agregaron `test/client_bookings_session_route_test.dart` y `test/deep_link_host_session_test.dart` para verificar las rutas de citas y el `DeepLinkHost`. Resultado combinado: **4/4 aprobadas** (`flutter test --no-pub test/deep_link_host_session_test.dart test/client_bookings_session_route_test.dart`). Un enlace privado sin sesión redirige a login; con sesión simulada conserva el ID de reserva y abre su ruta. `/my-bookings` sin sesión muestra el acceso a login y no solicita citas; con sesión simulada pide `/api/bookings/client` con bearer token de prueba y `X-App-Audience: client`.

Estas pruebas verifican la navegación del host y el contrato de pantalla/API bajo estados de sesión controlados; no prueban el inicio de sesión con identidad QA real ni el render Android del App Link. La inspección visual del destino en Xiaomi y la sesión autenticada real permanecen pendientes.


### Reconsulta Android posterior - 2026-12-04

La consulta de solo lectura mas reciente al Redmi Note 14 (`auzdea6lvk5dojfu`) devuelve el host QA `verified`, `Verification link handling allowed: true` y `Selection state: Enabled` para `glow-client-qa-qa-isolated.up.railway.app`. Sin embargo, la actividad en primer plano es TikTok y el buffer acotado de los ultimos 2000 registros de logcat no contiene el host QA ni `/provider-detail/14`. No se lanzo un intent, no se abrio la app ni se alteraron ajustes/permisos. Esto confirma la configuracion de App Links de Android, pero no una apertura reciente ni el render de Studio Ana. Railway QA conserva `glow-client-qa` Online con deployment `SUCCESS` y sin trabajo pendiente.

### Revalidación posterior del destino QA — 2026-12-04

En esta sesión se repitieron las pruebas enfocadas en enlaces privados, citas autenticadas y detalle de prestador:

```text
flutter test --no-pub test/deep_link_host_session_test.dart test/client_bookings_session_route_test.dart test/provider_detail_success_test.dart
Resultado: 5/5 aprobadas (exit code 0).
```

El entorno Railway `qa-isolated` continúa con los cinco servicios Online, sin fallos recientes y sin trabajo pendiente. El deployment actual del cliente `c5734a88-7505-448a-9750-f8155ec3123f`, commit `c32b95c`, está en `SUCCESS`. La URL raíz del cliente, `/provider-detail/14` y el API `/api/health` responden HTTP 200; `GET /api/providers/14` también responde 200 con `X-App-Audience: client`.

Estas comprobaciones confirman despliegue y disponibilidad del dato de Studio Ana, pero no el render visual en el navegador del usuario ni en el Xiaomi. En esta sesión no había una pestaña de Cloud Desktop; inicialmente tampoco se encontró `adb` en PATH. Posteriormente se localizó `D:\Android\Sdk\platform-tools\adb.exe` y el Xiaomi apareció conectado, con TikTok en primer plano. El dominio QA permanece verificado; no se lanzó otro intent ni se recibió captura de GlowApp. El hallazgo previo de pantalla blanca en navegador permanece abierto y no se atribuye a CSP/Firebase sin una reproducción con consola visible. Producción no se modificó.

### Estado de permisos nativos en reconsulta Xiaomi — 2026-12-04

Se consultó el Redmi Note 14 (`auzdea6lvk5dojfu`) de solo lectura mediante ADB. El paquete instalado es `com.glowapp.glow_client` versión `1.0.0` (`versionCode=1`); `pm get-app-links` devuelve el host QA `verified`. La actividad visible del sistema era TikTok y los logs recientes no contenían la URL QA ni `MainActivity`, por lo que no se atribuye una apertura vigente al enlace compartido. Los permisos `POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA` y `RECORD_AUDIO` permanecen `granted=false`. No se lanzó la app, no se abrió otro enlace y no se cambiaron permisos ni preferencias.

### App Link abierto y ficha QA visible en Xiaomi — 2026-12-04

Tras el aviso del usuario de que abrió el enlace QA en el móvil, se hizo una consulta de solo lectura al Redmi Note 14 conectado. Android muestra `com.glowapp.glow_client/.MainActivity` en primer plano y el intent entrante de WhatsApp contiene `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/14#/home`. La captura de pantalla del dispositivo muestra la ficha pública de **Studio Ana** renderizada dentro de GlowApp, con su contenido y acción de agendamiento visibles. La API registró solicitudes correctas a `/api/providers` y `/api/providers/14` (HTTP 200); hubo además una consulta no autenticada a `/api/rewards/nivel` (HTTP 401), que no impidió renderizar la ficha.

**Resultado:** queda verificada en el dispositivo físico la entrega del App Link desde WhatsApp y el render de la ficha pública QA 14. Esto cierra únicamente esa fila de Fase 3. No demuestra rutas privadas con sesión real, recuperación del destino después de autenticarse ni los diálogos nativos de permisos; estos continúan pendientes. La captura temporal se retiró después de documentar la comprobación. No se modificó producción ni se alteraron permisos del teléfono.

### Revalidación de bloqueos interactivos y Hosting QA — 2026-12-05

El Redmi Note 14 sigue conectado. En esta reconsulta Android reporta Chrome en primer plano con `https://glowapp-mobile-nav.web.app/`, una página de demostración distinta al host QA; los permisos `POST_NOTIFICATIONS`, ubicación fina/aproximada, `CAMERA` y `RECORD_AUDIO` continúan en `granted=false`. Esto no revoca la evidencia previa del App Link y ficha Studio Ana en GlowApp, pero confirma que ahora no hay una sesión QA abierta para continuar los pasos interactivos.

Se consultaron únicamente los nombres de secretos del entorno GitHub `glowapp-qa-audit / qa-isolated` (sin leer sus valores). Están configurados los IDs/API key de Firebase Cliente QA y los cuatro secretos de firma APK QA. Siguen ausentes `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`; por eso el workflow está correctamente cerrado contra un deploy Firebase Hosting con credenciales incompletas. La sesión Firebase CLI local continúa sin autenticación efectiva (`firebase projects:list` devuelve error). No se intentó despliegue ni se cambió Hosting.

El PR [#315](https://github.com/Diegoromerov/glowapp-firebase/pull/315) sigue abierto como borrador contra `integration/f0-f2-qa-consolidated`; el commit actual `5e0165e` contiene solo documentación QA agregada en esta rama. La última corrida de workflow observada (`47418088523`) corresponde al APK QA previo, no al commit actual de documentación.

**Pendiente para seguir:** abrir el enlace `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/14#/home` y dejar GlowApp visible en el Xiaomi. Para completar los permisos nativos, una vez en la app hay que tocar «Mi ubicación», habilitar notificaciones desde Perfil → Ajustes, probar voz desde Chat y cámara desde el flujo de consentimiento biométrico; registrar concesión/denegación y recuperación cuando aplique. El recorrido privado requiere una identidad QA válida. El preview Firebase Hosting QA requiere que el propietario configure las tres credenciales QA faltantes o un mecanismo OIDC equivalente, y después verificar `/__/firebase/init.json` contra `glowapp-qa-audit` antes de publicar.

### Restauración de Railway QA y revalidación de rutas — 2026-12-06

Se observó un redeploy del cliente y del API en `qa-isolated`. El cliente `glow-client-qa` y la API `glowapp-api-qa` quedaron Online/SUCCESS; Redis y ambas instancias PostgreSQL también están Online. Sin modificar datos ni variables de Railway, se comprobó con `X-App-Audience: client`: `GET /api/health`, `/api/providers` y `/api/providers/14` devuelven HTTP 200. El health reporta `status=OK`, PostgreSQL disponible, `servingFabricatedData=false`, `memoryFallbackAllowed=false` y 84 migraciones registradas; los cuatro checks de migración Firebase consultados coinciden con los archivos desplegados. El cliente responde HTTP 200 en `/`, `/provider-detail/14` y `/.well-known/assetlinks.json`.

La corrida focalizada desde `apps/glow_client` terminó **19/19 aprobadas** en 24 s:

```text
flutter test --no-pub test/deep_link_host_session_test.dart test/client_bookings_session_route_test.dart test/provider_detail_success_test.dart test/auth_gate_test.dart test/booking_tracking_ruta_test.dart test/profile_session_guard_test.dart test/session_cache_test.dart
```

Estas pruebas cubren el parser/host de deep links, gates de sesión, destino de reserva y detalle de prestador con HTTP simulado; no son un inicio de sesión Firebase ni un recorrido interactivo en el Xiaomi. Logs de runtime de la API durante este redeploy sí registraron que un job de maduración no encuentra `wallet_ledger_events`; las rutas públicas verificadas y el health siguieron respondiendo 200. Es una incidencia de fondo para una revisión aparte, no evidencia de que las rutas privadas funcionen con una cuenta real.

Al terminar las pruebas, ADB ya no detectaba el Xiaomi; no se concedieron permisos ni se relanzó la app. Siguen pendientes los diálogos nativos y recuperación de ubicación/cámara/micrófono/notificaciones, una ruta privada con sesión QA real y el retorno al destino tras autenticación. El preview Firebase Hosting QA, Google Sign-In y Web Push continúan condicionados por las credenciales QA faltantes documentadas arriba. Producción no se tocó.

### Reconsulta de disponibilidad y dispositivo — 2026-12-05 (hora Colombia)

Railway `qa-isolated` informa los cinco servicios Online, cero fallos recientes y ningún cambio pendiente. El deployment cliente `8f6f90bf-02eb-4c64-8cac-a2ea72b5ecbd` está en `SUCCESS`. Se repitieron solicitudes GET y respondieron HTTP 200: cliente `/`, `/provider-detail/14` y `/.well-known/assetlinks.json`; API `/api/health`, `/api/providers` y `/api/providers/14`, todas estas últimas con `X-App-Audience: client`.

Se ejecutó `D:\Android\Sdk\platform-tools\adb.exe devices -l`; ADB está instalado, pero no devolvió dispositivos conectados. La ventana disponible en el escritorio muestra Railway Usage, no una pantalla del Xiaomi. Por ello esta verificación confirma disponibilidad remota, pero no el render actual ni la interacción móvil. Permanecen pendientes una captura o una conexión activa del Xiaomi para observar permisos nativos, autenticación privada y retorno al destino. No se modificó producción.

### Revisión de precondiciones de Firebase Hosting QA — 2026-12-05 (hora Colombia)

Se consultaron los nombres del entorno GitHub exacto `glowapp-qa-audit / qa-isolated`, sin acceder a valores. Están presentes `QA_CLIENT_FIREBASE_*` de configuración y las credenciales de firma APK; continúan ausentes `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`. La consulta anterior con el nombre abreviado `qa-isolated` había devuelto 404 porque no era el nombre exacto del environment.

`npx -y firebase-tools@latest login:list` muestra la cuenta `diegomartinromero@gmail.com`, pero una operación remota (`hosting:sites:list --project glowapp-qa-audit`) responde que las credenciales ya no son válidas. Los intentos `login --reauth` y `login --no-localhost --reauth` fallan antes de abrir autorización, con `Failed to make request to https://auth.firebase.tools/attest`. No se consultaron ni imprimieron tokens. El chequeo DNS/TCP a `auth.firebase.tools:443` sí conectó; por tanto, la causa concreta del fallo de attest no está determinada.

La configuración versionada `apps/glow_client/firebase.json` todavía identifica el sitio `glowapp-client`. El workflow Cliente modifica el sitio a `glowapp-qa-audit` solo dentro del job efímero y exige la cuenta de servicio QA antes de publicar el canal `staging`; esta barrera evita que un preview sin credenciales tome el destino live. El checkout no contiene `.firebaserc` en la raíz. No se hizo deploy ni cambio remoto de Firebase Hosting. Para continuar hacen falta reautorizar Firebase CLI en una sesión funcional y decidir si se mantiene la cuenta de servicio protegida en GitHub Actions o se configura una federación OIDC; también faltan OAuth web y VAPID para probar Google Sign-In/Web Push.

### Revisión de pestaña QA y revalidación Firebase CLI — 2026-12-05 (hora Colombia)

La pestaña existente `https://glow-client-qa-qa-isolated.up.railway.app/#/auth/login` muestra el formulario de inicio de sesión vacío; no hay sesión autenticada ni mensaje de error visible. Esto describe el navegador de escritorio observado y no acredita el estado de la pantalla en el Xiaomi. La ventana de Enlace Móvil no expuso la pantalla del dispositivo; `adb devices -l` tampoco detecta un dispositivo conectado durante esta revisión.

La sesión local de Firebase CLI ya es operativa para Hosting: `login:list` muestra `diegomartinromero@gmail.com` y `hosting:sites:list --project glowapp-qa-audit` devuelve el sitio `glowapp-qa-audit`. Sin embargo, el sitio existe pero aún no contiene una publicación: las solicitudes GET a `/`, `/__/firebase/init.json` y `/__/firebase/init.js` respondieron HTTP 404. `apps:list WEB --project glowapp-qa-audit` falló al enumerar las apps web; no se logró verificar un `appId` desde esta operación.

No se publicó contenido ni se cambió Firebase. La autenticación CLI válida corrige el bloqueo anterior de credenciales caducadas para consultar Hosting, pero no basta para desplegar el artefacto: el workflow QA continúa condicionado a `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT`. La configuración Firebase básica QA está presente; siguen faltando OAuth web y VAPID para probar Google Sign-In y Web Push. Producción no se modificó.

### Firebase Hosting QA publicado y dominio Auth restaurado — 2026-12-05 (hora Colombia)

La autenticación local de Firebase CLI quedó operativa. `apps:list WEB --project glowapp-qa-audit` identifica la app web `glow-client-qa` (`1:590711049422:web:02b7c9d47d46a0ae12d49f`). Se generó el build web desde `apps/glow_client` con configuración QA y API `glowapp-api-qa-qa-isolated.up.railway.app`; la configuración efectiva servida informa `projectId=glowapp-qa-audit`, el app ID anterior y el bucket `glowapp-qa-audit.firebasestorage.app`. No se registra la API key en este informe.

Se publicó únicamente un canal temporal de Firebase Hosting para inspección QA:

- URL: `https://glowapp-qa-audit--qa-phase3-20261205-dqiq71ze.web.app`
- Canal: `qa-phase3-20261205`; vence el 2026-12-12 22:17 UTC.
- GET `/`, `/__/firebase/init.json`, `/firebase-messaging-sw.js`, `/.well-known/assetlinks.json` y `/main.dart.js`: HTTP 200.
- El JSON de inicialización confirma el proyecto y app QA indicados arriba. La publicación `live` del sitio QA no se cambió; el canal `live` mantiene su fecha de release anterior. No se desplegó a `glowapp-client` ni a producción.

Durante la operación de preview, Firebase CLI agregó automáticamente el hostname temporal a `authorizedDomains` de Firebase Authentication. Se retiró de inmediato únicamente ese hostname y se verificó que la lista quedó en sus dos dominios originales: `glowapp-qa-audit.firebaseapp.com` y `glowapp-qa-audit.web.app`. Por ello, el preview está aprobado como verificación de contenido/configuración, pero Firebase Auth en el hostname temporal no está autorizado; no se debe usar ese enlace para alta/login. No se añadió el dominio Railway ni otro origen a la lista sin una autorización específica.

Railway `qa-isolated` se revalidó mediante el conector: 5/5 servicios Online, cero fallos recientes y sin trabajo pendiente. GET a cliente `/`, `/provider-detail/14`, `/.well-known/assetlinks.json` y API `/api/health`: HTTP 200. En esta reconsulta `adb devices -l` no muestra un teléfono conectado; por tanto, no se repitió inspección visual ni prueba interactiva Android. Las pruebas de permisos, sesión autenticada real y recuperación de destino permanecen pendientes. La lectura CUA de la pestaña Chrome expiró y no se usa como evidencia de estado visual.

### Validación visual web limpia — rutas privadas y registro — 2026-12-06

Para descartar una sesión guardada en el perfil habitual de navegador, se abrió el preview Firebase QA en un origen distinto con almacenamiento independiente. El acceso directo `/#/booking-tracking/qa-smoke` terminó en `/#/auth/login`; la pantalla de login se renderizó correctamente. Esta evidencia confirma el guard visual de la ruta privada en web con almacenamiento inicialmente vacío. No se introdujeron credenciales.

Desde ese login se abrió el registro. El formulario se renderizó con nombre, correo, contraseña, teléfono y campo opcional de invitación; el campo de invitación estaba vacío (el texto `GLOW1234` era el placeholder), y la casilla de términos estaba desmarcada. La captura anterior de Railway que mostraba `QACHECK` provenía de estado persistido de ese origen/perfil, no de un valor inicial del código. No se marcó la casilla, no se envió el formulario y no se creó ninguna cuenta.

**Alcance:** es una comprobación visual del cliente web publicado en el preview Firebase. El inicio de sesión real, el retorno a la reserva tras autenticar y la asociación de una sesión con los datos de cita siguen sin probarse. Además, Firebase Auth no acepta el hostname temporal del preview porque se conservó la lista de dominios autorizados original. La prueba nativa Xiaomi y sus diálogos de permisos siguen pendientes porque ADB no detecta el teléfono en esta sesión.

### Revalidación remota de QA — 2026-12-05 (hora Colombia)

Se verificó el estado vigente del PR #315: continúa abierto, en borrador y dirigido a `integration/f0-f2-qa-consolidated`; no está integrado a `main`. Railway `qa-isolated` informa cinco servicios Online, sin fallos recientes ni cambios pendientes. El deployment activo del Cliente `6d154783-e343-4af5-968d-b2a6d33d838d`, commit `a542a956`, terminó `SUCCESS`.

También se recuperó el artefacto APK `glow-client-apk` del workflow `47418088523`, sobre el commit de código `01d0578c`; **Analyze & Tests** y **Build glow_client Android APK** terminaron `SUCCESS`, incluida la validación de firma y host App Links. El APK extraído pesa 126 614 266 bytes y su SHA-256 es `3FD6CFE5FCCEB8EE6946E32E8ACDF4C74349BB9CD97553228A09B4B421403292`. Este artefacto no incorpora los commits posteriores que solo actualizaron documentación QA; no se instaló porque no hay un dispositivo Android conectado.

Las solicitudes GET de solo lectura devolvieron HTTP 200 para el Cliente `/`, `/provider-detail/14` y `/.well-known/assetlinks.json`; para el API `/api/health`, `/api/providers` y `/api/providers/14` con `X-App-Audience: client`; y para el sitio y `/__/firebase/init.json` del preview temporal. El catálogo del API contiene tres perfiles QA. Asset Links publica el paquete `com.glowapp.glow_client` con huella QA `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:B0:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A`. La inicialización del preview confirma el proyecto `glowapp-qa-audit` y la app web `1:590711049422:web:02b7c9d47d46a0ae12d49f`.

En este entorno de trabajo el disco `D:` no está montado. Se instaló Android Platform-Tools en `C:\Android\Sdk`; `adb devices -l` no muestra ningún dispositivo conectado, y el emulador no está instalado. Por eso no se repitió la interacción física con el Xiaomi. Esta limitación no invalida la captura previa documentada de Studio Ana, pero deja sin evidencia actual los permisos nativos y la navegación autenticada/retorno al destino. Firebase Auth tampoco está autorizado en el hostname temporal; no se cambió `authorizedDomains`.


### Reejecución de pruebas focalizadas — 2026-12-06

Tras restaurar en este equipo el caché Dart/Flutter que apuntaba a un D: ausente, se ejecutó en `apps/glow_client` la suite de sesión y rutas: `deep_link_host_session_test.dart`, `client_bookings_session_route_test.dart`, `provider_detail_success_test.dart`, `auth_gate_test.dart`, `booking_tracking_ruta_test.dart`, `profile_session_guard_test.dart` y `session_cache_test.dart`. Resultado: **19/19 pruebas aprobadas**. `flutter pub get --enforce-lockfile` mantuvo las dependencias del lockfile; el estado Git quedó limpio tras la ejecución. Estas pruebas simuladas no sustituyen la prueba Android interactiva ni una sesión QA autenticada real.


### Prueba aislada del ciclo de permiso de ubicación — 2026-12-06

Se ejecutó `packages/glow_core/test/services/ubicacion_dispositivo_test.dart`: **6/6 aprobadas**. Los casos cubren estado pendiente sin solicitud pasiva, permiso bloqueado, solicitud explícita con denegación, servicio de ubicación apagado y resultado con acceso concedido. Son pruebas unitarias con `GeolocatorPlatform` simulado; no abren diálogos del sistema ni prueban cámara, micrófono o notificaciones en un dispositivo.


### Revalidación runtime QA — 2026-12-06

Railway `qa-isolated` informa **5/5 servicios Online**, cero fallos recientes, cero alertas y ningún trabajo pendiente. El deployment activo de `glow-client-qa` (`be9e59a2-6bda-4a82-9797-5339e5d40b50`) está en `SUCCESS`; el entorno no tiene cambios de configuración staged.

Se consultaron por GET el cliente `/`, `/provider-detail/14`, `/.well-known/assetlinks.json` y el API `/api/health`, `/api/providers/14` con `X-App-Audience: client`: los cinco respondieron **HTTP 200**. Las respuestas HTML y Asset Links incluyen `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`.

Esta comprobación acredita disponibilidad HTTP y configuración de cabeceras en QA; no acredita el render actual en el Xiaomi, el destino Flutter de un App Link, los diálogos/decisiones nativas ni una sesión autenticada. En esta sesión, `C:\Android\Sdk\platform-tools\adb.exe devices -l` no detectó dispositivos conectados. La matriz dinámica de navegación y permisos continúa parcial; no se tocó producción.


### Ajuste de límites de ruta — 2026-12-06

La revisión de `onGenerateRoute` encontró que `startsWith('/provider-detail')` también capturaba nombres desconocidos como `/provider-detailing` y `/provider-detail-14`, tratándolos como IDs de prestador. Se limitó el caso a la ruta exacta `/provider-detail` y sus subrutas `/provider-detail/...`; esas rutas desconocidas ya continúan al fallback general. Se agregaron casos de regresión para aceptar la ruta y subruta válidas y rechazar tres prefijos cercanos.

Verificación: `ruta_arranque_test.dart` **10/10**, `deep_link_service_test.dart` **30/30** y `provider_detail_error_test.dart` **2/2**; total focalizado **42/42**. `git diff --check` pasó. `flutter analyze` reporta una advertencia preexistente por `_StubScreen` sin uso en `lib/main.dart:663`; no reporta errores. El render del fallback desconocido y la navegación de URL en el Xiaomi continúan pendientes de prueba interactiva.


### Solicitud de notificaciones solo desde acción explícita — 2026-12-06

La inspección del flujo de autenticación mostró que `AuthService` llama `FcmService.registerToken()` después de iniciar sesión. `FcmService` usaba `getToken()` sin verificar el permiso en cada llamada; Firebase documenta que `getToken()` puede solicitar permiso si aún no está concedido ([guía oficial de Firebase Messaging para Flutter](https://firebase.google.com/docs/cloud-messaging/flutter/get-started)). Eso permitía que un login disparara el prompt de notificaciones antes de que la persona lo eligiera desde Ajustes.

Se añadió una puerta compartida: la consulta de permiso no solicita acceso y el registro FCM solo continúa si el estado ya es `authorized` o `provisional`. `denied`, `notDetermined` y errores al consultar el estado terminan sin llamar al registro. El `PushService` de Cliente conserva el pedido explícito desde el botón de Ajustes.

Verificación: prueba de la puerta **5/5**; suite completa de `glow_core` **125/125**; `firebase_email_auth_service_test.dart` **11/11**; analyzer focalizado **sin incidencias**. El despliegue de Cliente QA `48dde8b8-548f-4081-b86a-aea3cd7e6b3b` terminó en `SUCCESS`; los cinco servicios están Online y el cliente, Asset Links y API devolvieron HTTP 200 en cinco GET. Estas pruebas confirman la lógica de decisión y la disponibilidad del build, pero aún falta observar el prompt real y la recuperación desde Ajustes en el Xiaomi.
### Cobertura de barreras antes de permisos — 2026-12-06

Se añadió una regresión que fija el orden de inicio de captura: consultar el consentimiento biométrico vigente y abortar si falta antes de inicializar la cámara. También se agregaron pruebas widget del rationale de micrófono para comprobar el propósito informado y que «Continuar»/«Cancelar» devuelvan la decisión correcta sin invocar el permiso nativo. Resultado: `biometric_consent_fail_closed_test.dart` **3/3**, `permission_rationale_service_test.dart` **2/2**; `flutter analyze --no-pub` sobre ambos archivos no encontró incidencias. Son pruebas automatizadas de contrato/UI; no acreditan el diálogo Android ni concesión/denegación real. El Xiaomi no está disponible por ADB en esta sesión, así que la matriz dinámica de cámara/micrófono/ubicación/notificaciones y la ruta privada autenticada siguen pendientes. No se cambió configuración ni se desplegó a producción.

**Revalidación automatizada 2026-12-06, commit `329e3717`:** la suite completa de `packages/glow_core` pasó **128/128**; los siete tests focalizados de rutas/deep links, gates de sesión, ficha y reservas del Cliente pasaron **19/19**. Los tests de sesión simulan API/token y prueban redirecciones/guards; no equivalen a autenticación real en Firebase ni a una sesión autenticada de extremo a extremo. Railway `qa-isolated` desplegó el commit con estado `SUCCESS`, cinco servicios Online y cero fallos. GET de raíz Cliente, ficha QA `/provider-detail/14`, Asset Links, API `/api/health` y ficha `/api/providers/14` devolvieron HTTP 200. No apareció dispositivo Android por ADB; permanece pendiente la validación física indicada arriba. Producción no se modificó.

### Corrección del verificador de rutas y APK QA actualizado — 2026-12-06

La primera corrida `47617655558` detectó que `routes_contract_test.dart` no reconocía la ruta dinámica `/provider-detail`, registrada con `esRutaDetallePrestador(ruta)`. La inspección de `onGenerateRoute` confirmó que el destino sí estaba implementado; el verificador estático omitía esa forma de registro y generaba un falso positivo. Se amplió el test para reconocer explícitamente el guard y se validó la rama `f991ed5e` en la corrida manual `47618263746`: Analyze & Tests **SUCCESS**, Cliente **191/191**, Deep Links **30/30**.

La misma corrida compiló el APK Cliente QA release. `apksigner` verificó el paquete `com.glowapp.glow_client` contra `assetlinks.qa.json`; la huella `7F:26:36:DE:07:45:F9:AF:03:F5:10:DB:0B:C8:9E:8F:3E:03:6F:16:C6:CC:F1:5D:25:45:DA:0D:70:23:47:5A` coincidió y el host App Links staging quedó validado. Artifact `glow-client-apk`, ID `15975100930`, ZIP SHA-256 `48343b292f0d1d4a43c012756e074aa862c3131b98eab1e6e392e9f20d516203`; expira el **2026-12-13**. La corrida seleccionó `deploy=false`: Analyze & Tests y build APK pasaron, Firebase Hosting y los demás deploys fueron omitidos. Falta instalar este APK en el Xiaomi y observar App Links, permisos y sesión real; el artefacto no demuestra esas interacciones.
