# Plan de ejecución QA — app Cliente (glow_client)

**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Rama objetivo:** `main`  
**Baseline:** auditoría estática del 28 de noviembre de 2026, CI verde en `113944a`; analyze aprobado y 145 pruebas de cliente, 23 de proveedor y 5 de núcleo aprobadas.  
**Alcance:** `apps/glow_client` y dependencias cliente observables en `packages/glow_core`; el backend matriz `Diegoromerov/belleza-app` se revisará solo para validar contratos y seguridad de los flujos cliente.  
**Regla de ejecución:** fases secuenciales con evidencias reproducibles. Corregir defectos confirmados y añadir pruebas pertinentes; no publicar ni ejecutar operaciones financieras o destructivas en producción. Las pruebas con efectos externos usarán staging/sandbox y cuentas QA.

## Forma de trabajo para cada hallazgo

Registrar identificador, fase, severidad (P0–P3), estado, ruta y líneas, condición para reproducir, resultado esperado/observado, evidencia (E0–E3), impacto, corrección, prueba de regresión y riesgo residual. No cerrar con inferencias de código como si fueran comprobaciones de runtime.

- **E3:** observado en servicio o bundle desplegado.
- **E2:** reproducido con análisis, pruebas, build o dispositivo.
- **E1:** confirmado leyendo implementación/configuración.
- **E0:** pendiente de acceso, instrumento, entorno o dispositivo.

La severidad se asigna por impacto al cliente: P0 crítico; P1 alto o transaccional/privacidad; P2 importante; P3 menor. Todo P0/P1 debe quedar corregido o explícitamente bloqueado con evidencia antes de avanzar a aceptación final.

## Fase 0 — Preparación y congelación del baseline

**Objetivo:** asegurar que la auditoría parte de un estado exacto y repetible.

**Actividades**
- Registrar SHA de `main`, estado de CI y cambios concurrentes.
- Leer instrucciones del repo, scripts Melos, workflow y configuración de entornos.
- Confirmar alcance de la app Cliente y dependencias compartidas afectadas.
- Preparar entorno local/CI con versiones Flutter/Dart fijadas; identificar secretos que faltan sin mostrarlos ni copiarlos al informe.
- Crear matriz de flujos y datos QA necesarios; identificar qué se puede probar sin red y qué requiere staging/sandbox.

**Salida**
- SHA de referencia, comandos y versiones registrados.
- Inventario de accesos y bloqueos, sin usar credenciales productivas.
- Lista de pruebas por fase acordada y lista para ejecución.

## Fase 1 — Reproducibilidad, análisis y builds

**Objetivo:** acreditar que el cliente se analiza, prueba y produce artefactos instalables.

**Actividades**
- Ejecutar bootstrap del monorepo, `flutter analyze` y `flutter test` en cliente y dependencias seleccionadas.
- Ejecutar build web release y APK release sin despliegue.
- Inspeccionar manifiesto Android fusionado, permisos efectivos, deep links, configuración de Firebase/API, assets y recursos requeridos.
- Registrar tamaño de artefactos, warnings relevantes, fallas preexistentes y diferencias con CI.
- Revisar que el flujo de CI no publique ni use el canal live accidentalmente.

**Salida**
- Analyze/tests/build reproducibles o lista concreta de bloqueos.
- APK y bundle web generados o fallo documentado con logs.
- P0/P1 de compilación, permisos o configuración resueltos y cubiertos por regresión.

## Fase 2 — Acceso, cuenta, sesión y privacidad

**Objetivo:** verificar el ciclo de vida de cuenta y consentimiento desde la experiencia Cliente.

**Flujos**
- Registro, login, login Google si está habilitado, recuperación y verificación de correo.
- Persistencia de sesión, expiración, refresh, logout y cambio de dispositivo/contexto.
- Preferencias de marketing: consentimiento opt-in, persistencia, revocación y errores.
- Política de privacidad, Habeas Data, permisos biométricos y borrado de cuenta.
- Confirmar que errores, logs y analítica no exponen tokens, datos personales o imágenes sensibles.

**Pruebas**
- Unitarias/widget para validaciones, estados y navegación.
- API contra staging para códigos de respuesta y autorización.
- Borrado solo con una cuenta QA descartable; verificar respuesta, logout local y restricciones de reingreso conforme al contrato del backend.
- Separar datos que se eliminan de los retenidos por obligación y probar solo lo autorizado/documentado.

**Salida**
- Matriz esperado/observado por flujo y rol.
- Borrado directo accesible y coherente; solicitudes ARCO claramente dirigidas a soporte.
- Evidencia de datos guardados, revocados, eliminados y retenidos, con límites de backend explícitos.

## Fase 3 — Navegación, enlaces y permisos

**Objetivo:** cubrir la navegación de entrada y las capacidades del dispositivo en estados permitidos y denegados.

**Flujos**
- Arranque normal, sesión presente/ausente, rutas desconocidas y enlaces a prestador, reserva, invitación y autenticación.
- Android App Links/esquema propio y web; iOS solo si forma parte del canal de distribución.
- Ubicación, cámara, biometría y notificaciones: solicitud en contexto, aceptación, rechazo, denegación permanente y recuperación desde ajustes.
- Estados de carga, vacío, offline y error al resolver enlaces o permisos.

**Pruebas**
- Tests existentes de rutas/deep links más pruebas de regresión para rutas encontradas.
- Android físico/emulador y navegador; probar dominios asociados y URL reales de staging.
- Confirmar que denegar una capacidad no bloquea flujos que no la necesitan.

**Salida**
- Matriz de ruta × plataforma × sesión con destino observado.
- Matriz de permiso × decisión × comportamiento alterno.
- Sin rutas muertas, pantallas en blanco ni permisos solicitados antes de contexto justificado.

## Fase 4 — Flujos principales y transacciones

**Objetivo:** probar los recorridos que afectan citas, dinero, productos o reclamos.

**Flujos**
- Búsqueda/listado/detalle de prestador → reserva → pago sandbox → confirmación → seguimiento.
- Reprogramación, cancelación, recuperación de pago pendiente, propina y reseña.
- GlowStore: carrito/pedido/pago sandbox, estado del pedido, recibo y disputa.
- Chat, soporte/PQRSF y notificaciones asociadas cuando dependan del flujo.
- Reintentos, doble toque, timeout, offline, webhook tardío/duplicado y respuesta fuera de orden.

**Controles**
- Emplear tenants/cuentas y datos QA aislados; no crear citas/pedidos ni iniciar cobros en producción.
- Validar autorización por objeto, ownership, idempotencia y cálculo/precio en backend.
- Comparar estado visto por el cliente con API y evento de pago; nunca usar solo la UI como prueba de liquidación.
- Verificar accesibilidad de cancelar/volver/reintentar y mensajes inequívocos.

**Salida**
- Evidencia de extremo a extremo por escenario y estados de backend.
- No hay duplicados en operaciones reintentadas; pagos, citas y pedidos terminan en estados coherentes.
- Cualquier limitación del sandbox o del proveedor queda separada de fallas del cliente.

## Fase 5 — Seguridad cliente y contratos backend

**Objetivo:** revisar amenazas y límites de confianza relevantes para la app.

**Actividades**
- Inventario de secretos/configuración: diferenciar claves públicas de secretos; inspeccionar artefactos de release.
- Almacenamiento local, tokens, cachés, datos biométricos, imágenes y limpieza al cerrar sesión/borrar.
- TLS, encabezados/audiencia, validación de entradas y respuestas, deep links no confiables, WebView/URLs externas.
- Contratos de endpoints de reserva/pago/borrado y autorización en `belleza-app`.
- Verificar IDOR/cross-tenant con dos identidades QA; no hacer pruebas destructivas ni cargas sobre producción.
- Revisar logs, crash reporting y analítica para PII/tokens; confirmar redacción.

**Salida**
- Modelo de amenazas compacto y tabla de controles probados/no probados.
- Hallazgos P0/P1 remediados o bloqueados por dependencias externas.
- Evidencia backend separada de la evidencia de cliente.

## Fase 6 — Accesibilidad, usabilidad y resiliencia

**Objetivo:** comprobar uso con tecnologías de asistencia y condiciones adversas.

**Actividades**
- Escala de texto máxima y mediana, orientación y ventanas reducidas.
- TalkBack/VoiceOver, orden/etiquetas semánticas, foco, teclado y lector de pantalla en web.
- Contraste de texto/controles, áreas táctiles, información que no dependa solo del color y movimiento reducido.
- Red lenta/intermitente/offline, retomar app, sesiones largas y errores del backend.
- Validar traducción humana de errores, reintento, empty/loading/error states.

**Salida**
- Matriz WCAG aplicable con evidencia y severidad; capturas o grabaciones QA sin datos personales.
- Sin bloqueos de navegación/acción en flujos P1.
- Correcciones con tests accesibles o comprobación manual documentada.

## Fase 7 — Rendimiento, estabilidad y observabilidad

**Objetivo:** medir comportamiento de builds release y capacidad de detectar fallas.

**Actividades**
- Medir arranque en frío/caliente, tamaño web/APK, tiempos de pantallas críticas, consumo y memoria en dispositivos representativos.
- Perfilar mapa, imágenes, catálogo, chat y pantallas pesadas; red lenta y pérdida de conectividad.
- Verificar envío de crash/error de prueba en ambiente controlado, correlación por trace ID y redacción de PII.
- Definir umbrales acordados para el proyecto; no declarar porcentajes de crash-free sin telemetría suficiente.
- Revisar recuperación ante cierre/reinicio durante una reserva o retorno desde pago.

**Salida**
- Baseline de mediciones con dispositivo, build, red y pasos reproducibles.
- Regresiones de rendimiento P1/P2 priorizadas; eventos de prueba visibles sin secretos ni PII.
- Umbrales y limitaciones escritos para seguimiento futuro.

## Fase 8 — Release y aceptación final

**Objetivo:** decidir con evidencia si el Cliente puede pasar a validación de release.

**Actividades**
- Repetir CI completo en el SHA final y conservar URL/resultado.
- Generar APK/web release; revisar versionado, firma disponible en entorno protegido, assets, dominios y manifiestos.
- Ejecutar smoke test de staging sobre los flujos P1 y checklist de rollback.
- Revisar URLs legales/de soporte, borrado, permisos y formularios de tienda si existen cuentas y artefactos.
- Elaborar matriz final de hallazgos cerrados/abiertos, riesgos aceptados por el responsable y pruebas no verificables.
- Preparar build/canal; desplegar solo si se solicita explícitamente más adelante.

**Criterios de cierre**
- CI verde en el SHA evaluado; build de release generado y revisado.
- Cero hallazgos P0/P1 abiertos dentro del alcance auditable, o bloqueo externo descrito con dueño y evidencia.
- Flujos P1 aprobados en staging con cuentas QA y sin efectos sobre datos productivos.
- Evidencia de seguridad, accesibilidad y rendimiento clasificada por nivel.
- Informe final diferencia claramente **aprobado**, **parcial**, **fallido** y **no verificable**.

## Orden de ejecución y dependencias

`Fase 0 → Fase 1 → (Fase 2 + Fase 3) → Fase 4 → Fase 5 → Fase 6 → Fase 7 → Fase 8`

Las fases 2 y 3 pueden avanzar en paralelo una vez exista el entorno QA. Fase 4 depende de contratos y datos QA; fase 5 puede comenzar con revisión estática antes de los recorridos dinámicos. Fases 6 y 7 requieren al menos un build ejecutable. La fase 8 consume la evidencia de todas las anteriores.

## Resultado de Fase 0 — 29 de noviembre de 2026

Se preparó un checkout sparse limpio del baseline `7b807585206f5c87b8ab19258d9a3bbd9fec4726` con espacio disponible y versiones locales Git 2.55.0, Flutter 3.47.9 y Dart 3.13.7. `main` avanzó después a `28075ff` con cambios documentales. Pub registra Melos 6.2.0 activado, pero el ejecutable local sigue reportando 6.3.3; la versión fijada por CI no está verificada y bloquea Fase 1. No se adjuntaron cuentas/datos QA ni se ejecutaron bootstrap, analyze, tests, builds o deploys. El detalle queda en `docs/qa/FASE_0_EJECUCION_2026-11-29.md`.

**Gate para Fase 1:** recongelar el checkout desde el main actual; verificar ejecutable Melos 6.2.0; confirmar scope Cliente + Core. Ejecutar localmente con deploy cero. Las pruebas dinámicas posteriores requieren accesos QA y staging/sandbox.

## Resultado de Fase 1 — 29 de noviembre de 2026

Bootstrap, analyze, tests, web release y APK release quedaron aprobados en CI. Revalidación final `46243426037` sobre `58f23a6`; `app=cliente`, `canal=staging`, `deploy=false`, todos los jobs de deploy omitidos. Manifiesto fusionado inspeccionado desde el APK: incluye `RECORD_AUDIO` heredado de `camera_android` aunque la app configura audio deshabilitado; queda como hallazgo A-01/P2. Ambos health endpoints responden 200 pero informan `env=production`; el repo backend aclara que su bloque Railway staging es declarativo y el entorno real debe existir aparte. No se ejecutaron flujos funcionales con datos. Fase 1 cerrada para reproducibilidad/builds; evidencia en `docs/qa/FASE_1_EJECUCION_2026-11-29.md`.

**Gate para pruebas funcionales de Fase 2+:** confirmar que el endpoint y su base de datos son QA aislado y obtener una cuenta descartable. Mantener CI manual en `app=cliente`, `canal=staging`, `deploy=false`.

## Tablero inicial del plan

| Fase | Estado | Evidencia de entrada |
|---|---|---|
| 0. Preparación | COMPLETADA | Checkout limpio recongelado desde `main` en `57c22ef`; espacio recuperado, Git/Flutter/Dart coinciden y Melos 6.2.0 se ejecutó desde paquete local aislado. Detalle en `docs/qa/FASE_0_EJECUCION_2026-11-29.md`. |
| 1. Build y reproducibilidad | COMPLETADA | CI `46243426037` sobre `58f23a6`: Analyze/Tests, web release y APK release pasan; deploy omitido. Manifiesto fusionado inspeccionado; permiso `RECORD_AUDIO` residual documentado en A-01/P2. El gate de staging se reserva para las pruebas dinámicas siguientes. |
| 2. Cuenta y privacidad | EN CURSO | Revisión estática continua; regresiones locales previas de consentimiento/orden de logout 8/8; CI `46288402564` aprobada para `97fef000` y `46289367722` para `f5a3bf05` (**Analyze & Tests**). Corregidos: textos de borrado/sesiones/auth, logs sensibles, aislamiento de cachés, opt-in de analítica, opt-in de diagnósticos crash, revocación de ambos consentimientos al logout, exclusión de JWT/sede de crash reports y timeout de registro/OAuth y solicitudes de privacidad biométrica, con estado desconocido/pending ante timeouts. Hallazgos backend abiertos: F2-01 evidencia de aceptación legal, F2-02 revocación global (P1), F2-04 endpoint de sesión biométrica, F2-05 enumeración/OTP, F2-10 bypass de contraseña por dominios demo (P1) y F2-12 enumeración de cuentas desactivadas; retención de telemetría. F2-03 (verificación de correo) requiere decisión de producto. Pruebas dinámicas pendientes de staging aislado/cuenta QA. Evidencia en `docs/qa/FASE_2_EJECUCION_2026-11-29.md`. |
| 3. Navegación y permisos | PARCIAL | Tests focalizados de rutas anteriores: 59/59 aprobadas; revalidación 2026-12-04 de deep links, contrato de rutas y error de prestador: 33/33 aprobadas; revisión estática: ubicación/notificaciones piden en contexto, cámara espera consentimiento y biometría requiere opt-in. El emulador Android 15 había reportado `1024`; en reintento Pixel 9 AVD con la misma firma QA, el estado quedó `none` tras reset/reverify y la resolución seguía en `ResolverActivity`; el arranque en frío tuvo ANR de servicios del sistema, por lo que ese resultado no es concluyente. Revalidación visual IAB 2026-12-04: registro, login, recuperación e invitación renderizan; «Continuar» desde invitación llega a `/home`; no se enviaron formularios. `/provider-detail/3` reprodujo antes del fix el mensaje incorrecto de desconexión ante HTTP 404 «No encontrado»; fix en PR #315 desplegado a QA en `bd14d497` SUCCESS y UI revalidada con «Profesional no encontrado». Test de error 2/2 y paquete de rutas/deep links 33/33 aprobados localmente. El ID 3 no es fixture válido. Railway QA ahora publica `Permissions-Policy` para micrófono, cámara, ubicación y pago; test cubre firebase.json y Nginx, y HEAD live devuelve HTTP 200 con el header esperado. Consulta web de permisos falló con `TypeError` en los cuatro descriptores, sin solicitar acceso. En Xiaomi Android 16 se instaló el APK QA `1.0.0` con certificado coincidente. Tras habilitar el host QA, el usuario abrió el enlace y ADB encontró `MainActivity` con el intent HTTPS `VIEW` exacto; entrega a GlowApp confirmada. El host está `verified` y `Enabled`; la consulta genérica aún muestra `ResolverActivity` y no se observó la ruta Flutter destino ni si apareció selector. `POST_NOTIFICATIONS`, ubicación, cámara y micrófono están `granted=false`; aún faltan sus decisiones dinámicas, lector de pantalla y rutas privadas con/sin sesión. Evidencia en `apps/glow_client/docs/qa/FASE_3_EJECUCION_2026-11-29.md`. |
| 4. Transacciones | PENDIENTE | Ningún flujo transaccional probado en este corte. |
| 5. Seguridad y backend | PARCIAL | Hallazgo inicial de privacidad/cuenta corregido; auditoría backend y pruebas de tenant pendientes. |
| 6. Accesibilidad | PENDIENTE | Sin recorrido sistemático. |
| 7. Rendimiento/observabilidad | PARCIAL | Crash reporting visible en código; sin mediciones dinámicas ni prueba de envío. |
| 8. Release/aceptación | PENDIENTE | No se generaron artefactos ni se desplegó. |

## Restricciones de seguridad operativa

- No publicar, desplegar, cambiar configuración live ni probar con cuentas reales como parte de este plan.
- No enviar correos/notificaciones a usuarios reales ni efectuar cargos, reembolsos o borrados de producción.
- En staging/sandbox, usar identidades y datos QA con autorización y limpieza acordada.
- Si un escenario no puede probarse sin riesgo productivo, registrar N/V y el acceso seguro requerido; no simular un PASA.


**Actualización 2026-12-04:** corregida la alternativa de búsqueda manual de ubicación en cliente: ahora está enlazada desde estados sin permiso/GPS, geocodifica el texto explícitamente en Nominatim restringido a Colombia y explica el envío del texto al proveedor. Verificación local: suite combinada 38/38; analyzer focalizado sin errores, con advertencias e infos de estilo. Pendiente validación dinámica de geocodificación y permisos en QA/dispositivo. El cambio está en PR #315 y se desplegó en `qa-isolated` (deployment `1a8c652a-0014-41df-ab3c-4c5d503aa8ad`, SUCCESS), sin merge a `main` ni producción.


**Validación Android 2026-12-04:** CI `47289107823` (Analyze & Tests + APK Android) SUCCESS. El APK QA con la firma ya instalada se copió e instaló en el Xiaomi; el host se mantiene `verified`, pero Android deja la selección del usuario en `Disabled` y el dispositivo muestra la guía inicial. App Links runtime y decisiones de permisos siguen pendientes de toques manuales.


Revalidación HTTP de Railway QA: `/`, `/main.dart.js` y `/.well-known/assetlinks.json` devuelven 200; el bundle contiene el geocodificador Nominatim y `assetlinks.json` publica la misma huella que el APK instalado. No se transmitió dirección.


**Prueba de permiso de ubicación 2026-12-04:** se añadió un test de contrato a `glow_core` con `GeolocatorPlatform` simulado: 6/6 casos pasan para no solicitar permiso en consulta pasiva, denegación, bloqueo, servicio apagado y acceso concedido. Junto con mensajes/códigos de permiso y consentimiento biométrico, la corrida combinada terminó 13/13; `dart analyze` focalizado no encontró incidencias. Esto reduce el riesgo lógico, pero no cubre el diálogo nativo. En la reconsulta del Xiaomi el host App Links continúa `Disabled` y los cuatro permisos permanecen sin conceder; se requieren los toques manuales descritos en el informe detallado de Fase 3.

**Revalidación 2026-12-04:** en la rama actual, deep links + contrato de rutas + error de detalle pasaron 33/33. Railway `qa-isolated` conserva deployment `1a8c652a` SUCCESS de `f2ddc07`; raíz, bundle y `assetlinks.json` devuelven 200, con CSP y huella de firma QA correctas. El teléfono aún mantiene App Links `Disabled` y los cuatro permisos sin conceder; Fase 3 sigue parcial por las pruebas interactivas pendientes. No hubo despliegue live.

**Revalidación ampliada de Fase 3 — 2026-12-04:** pruebas focalizadas Cliente 44/44 y `glow_core` 15/15 aprobadas; análisis del nuevo overlay de atribución limpio. Los dos mapas con mosaicos OSM ahora muestran atribución visible. Sigue pendiente habilitar App Links y probar permisos/rutas en el Xiaomi y web. Riesgo por resolver antes de escalar geocodificación: Nominatim directo desde el cliente no ofrece proxy/caché/cambio remoto del proveedor según su [política pública](https://operations.osmfoundation.org/policies/nominatim/). No se enviaron consultas reales; no hubo despliegue live.

**Actualización 2026-12-06:** Railway `qa-isolated` conserva 5/5 servicios Online, cero fallos recientes y sin trabajo pendiente. Cliente, Asset Links y dos endpoints del API responden 200. Se corrigió la clasificación de `/provider-detail...` para que solo la ruta exacta y sus subrutas abran la ficha; pruebas focalizadas de arranque, deep links y errores de detalle: 42/42. El deployment del cambio a QA y los GET posteriores terminaron/aprobaron. No se detectó el Xiaomi por ADB; siguen pendientes inspección visual, permisos nativos y sesión autenticada en dispositivo. No se tocó producción.

**Adición 2026-12-06 — notificaciones:** el registro FCM posterior al login ahora consulta el estado y omite el token si el usuario no ha concedido permiso; evita que `getToken()` dispare la solicitud fuera de contexto. La suite completa de `glow_core` pasó 125/125, la prueba específica del permiso 5/5 y Auth Firebase Cliente 11/11. El prompt nativo y el flujo desde Ajustes siguen pendientes en Xiaomi; el cambio está en la rama del PR y se validará en `qa-isolated` tras el deploy.

**Confirmación QA 2026-12-04:** Railway `qa-isolated` desplegó `4de1e52` con SUCCESS; raíz y bundle devolvieron 200 y el JavaScript contiene la atribución OSM y los fragmentos del enlace de copyright. La comprobación de artefacto no reemplaza la validación visual y manual en Xiaomi. Producción no se tocó.

**Artefacto QA Android para runtime manual (2026-12-04):** CI `47300939760` en `a8a91b3e358c97205f7b5d0fbeb244d27ac5d0fd` pasó análisis/pruebas, build APK Release, validación del host App Links y certificado, y upload. APK SHA-256 `3B49E8547B867B1F8D04E0FB5355999654D0F885B0F897CF421BDE97004B0420`; certificado QA coincide con el `assetlinks.json`. Deploy quedó desactivado. Falta observar en Xiaomi el enlace HTTPS con «Abrir enlaces compatibles» activado y completar las interacciones de permisos/rutas; Fase 3 continúa parcial.


**Observación visual de ruta desconocida (2026-12-04):** `/#/ruta-inexistente-qa` en QA mostró el mapa de inicio, sin blanco ni error visible, pero mantuvo el fragmento desconocido. No se pudo atribuir la sesión del navegador ni hay criterio de aceptación definido para ese fallback; se mantiene como observado/pendiente, no aprobado.


**Reconsulta ADB Xiaomi (2026-12-04):** el paquete Cliente `1.0.0` está instalado y su certificado coincide con QA; Android declara host HTTPS `verified`, pero selección usuario `Disabled`. La URL HTTPS resuelve a `ResolverActivity`; `glowapp://provider-detail/42` resuelve a `MainActivity`. Ubicación, cámara, micrófono y notificaciones siguen denegados. No se alteraron ajustes ni permisos; queda el toque manual para habilitar enlaces y ejercitar capacidades.


**Instalación controlada Xiaomi (2026-12-04):** con autorización previa, `adb install -r` actualizó el paquete QA; hash del `base.apk` extraído `3B49E8547B867B1F8D04E0FB5355999654D0F885B0F897CF421BDE97004B0420` coincide con el artefacto CI. La app no se abrió ni se cambiaron preferencias/permisos. El dominio continúa `verified`, selección de usuario `Disabled`; HTTPS resuelve a ResolverActivity y esquema propio a MainActivity. Restan el gesto manual y el toque del enlace.


**Toque manual HTTPS Xiaomi (2026-12-04):** el usuario informa que al tocar la URL QA aparece el selector Android. La preferencia consultada por ADB continúa `Disabled`; todavía no se seleccionó GlowApp ni se comprobó apertura directa. Falta elegir GlowApp/«Siempre» si está disponible, repetir el toque y verificar el estado del dominio.


**Aclaración de UI App Links Xiaomi (2026-12-04):** la ventana de `1 vínculo verificado` es informativa; su host aparece como `TextView` no interactivo y solo ofrece `Cancelar`. La opción de apertura está en la pantalla subyacente, que muestra `En un navegador`; cambiarla a GlowApp/esta aplicación es el paso que debe realizar el usuario. ADB consultado entonces indicaba host `Disabled`; no se forzó la preferencia.

**Toque HTTPS QA verificado en Xiaomi (2026-12-04):** después de que el usuario abrió `https://glow-client-qa-qa-isolated.up.railway.app/provider-detail/42`, ADB encontró `com.glowapp.glow_client/.MainActivity` con un intent `VIEW` de esa URL, iniciado desde `com.google.android.googlequicksearchbox`. El host sigue `verified` y la selección está `Enabled`. Así queda confirmada la entrega del App Link a GlowApp; no se observó si hubo selector ni la pantalla Flutter de destino porque la actividad ya estaba en segundo plano. `resolve-activity` de consulta genérica aún enumera `ResolverActivity`. Los cinco permisos dinámicos continúan `granted=false`; no se concedieron. Fase 3 sigue parcial y sin despliegue live.

**Reapertura de App Link y fixture QA (2026-12-04):** tras una nueva apertura reportada por el usuario, ADB volvió a mostrar `MainActivity` reanudada; la captura del dispositivo mostró el área de contenido negra, así que se confirma recepción Android pero no renderización de pantalla. El API QA devuelve 404 para `/api/providers/42` y su catálogo responde 200 con cero prestadores; no hay fixture para validar el detalle. Falta una ficha de prueba válida, observar el resultado en pantalla y completar la matriz dinámica de permisos y rutas con/sin sesión. Fase 3 continúa parcial; producción no se modificó.

**Fixture de ficha para App Links QA (2026-12-04):** Railway confirmó que el API de `qa-isolated` usa PostgreSQL real y no el fallback de memoria. La tabla no contenía cuentas demo; se sembraron tres perfiles ficticios con `backend/scripts/seedDemoProviders.js` (`creados=3`, transacción completada, contraseña aleatoria efímera) y sin envío de correo. La API devuelve ahora 3 perfiles y los tres endpoints de detalle responden 200 con servicios. Se propuso repetir el App Link con el perfil QA `14`; queda pendiente observar la pantalla y terminar permisos/rutas autenticadas. Cleanup disponible mediante `--limpiar` del seed si no se han creado dependencias sobre las cuentas.
