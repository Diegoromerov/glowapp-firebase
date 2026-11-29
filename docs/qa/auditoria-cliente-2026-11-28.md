# Auditoría QA — aplicación Cliente (glow_client)

**Fecha de corte:** 28 de noviembre de 2026  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Base inspeccionada:** `7f3714ab32c6e3b8ae2201fe2bd658e02b7f94b1`  
**Cambios en main:** `d33c595` (hallazgo C-01), `113944a` (imports de Ajustes) y `819da2e` (resultado CI).  
**Alcance:** `apps/glow_client`, configuración Android, navegación, ajustes/cuenta, integración visible con `glow_core`, pruebas y flujo CI.  
**Método:** revisión estática del árbol y archivos en GitHub, más CI ejecutado en GitHub Actions. Esta sesión no dispuso de checkout local; no se probó ni modificó producción.

## Escala de evidencia y veredictos

- **E3:** comprobado contra servicio o bundle desplegado.
- **E2:** comprobado ejecutando pruebas, análisis o build.
- **E1:** comprobado leyendo código o configuración.
- **E0:** no verificable aquí (requiere dispositivo, cuenta, tienda, despliegue o medición).
- **PASA / PARCIAL / FALLA / N/V / N/A:** cumple / incompleto / defecto observado / no verificable / no aplica.

## Resumen ejecutivo

La rama actual contiene avances posteriores a la auditoría inicial de 5 de noviembre: la eliminación directa de cuenta, política de privacidad, deep links, permisos Android de release, notificación de errores, analítica, feature flags y puerta de actualización ya aparecen implementados. Por ello, los conteos de aquella auditoría no se reutilizan como estado actual.

Hallazgo corregido en este corte: Ajustes aún ofrecía una solicitud ARCO por ticket como si fuera el único camino de eliminación, aunque Perfil ya conduce a eliminación directa. Se consolidó la acción de Ajustes hacia Centro de Soporte para peticiones ARCO y se retiró el flujo de ticket duplicado; el borrado directo permanece accesible desde Perfil con confirmación explícita.

La revisión estática no basta para declarar listo un lanzamiento: quedan verificaciones de ejecución Flutter, builds Android/web, pruebas en dispositivos y verificación de los servicios/tiendas.

## Hallazgos

| ID | Área | Hallazgo / evidencia | Veredicto | Prioridad | Estado |
|---|---|---|---|---|---|
| C-01 | Cuenta / privacidad | Perfil enlaza a `AccountDeletionScreen`, que exige escribir ELIMINAR y llama `DELETE /api/auth/delete-account`; Ajustes antes creaba un ticket manual bajo el rótulo de supresión de datos. Dos caminos con resultados diferentes podían hacer creer que el ticket eliminaba la cuenta. | FALLA (E1) | P1 | Corregido en este commit: Ajustes dirige a Centro de Soporte para solicitudes ARCO y se eliminó el envío duplicado de ticket. |
| C-02 | Android release | APK CI `46243426037` inspeccionado: package/Sdk, permisos fusionados, deep links y componentes exportados. Aparece `RECORD_AUDIO` desde `camera_android`, aunque el cliente deshabilita audio y solo captura fotos. | PARCIAL (E2) | P2 | Manifiesto E2 confirmado; permiso residual se registra como A-01 en `FASE_1_EJECUCION_2026-11-29.md`. |
| C-03 | Enlaces y navegación | El cliente declara `app_links`, filtros HTTPS/esquema Android, mapeo de enlaces y fallback de rutas desconocidas; existen pruebas unitarias de enlaces y rutas. | PARCIAL (E1) | P2 | Hay cobertura en código; no ejecutada en esta sesión. Verificación real en Android/iOS y dominios asociados pendiente. |
| C-04 | Errores / observabilidad | El arranque conecta `CrashReportingService` a errores Flutter, asíncronos y zona; varios flujos usan `mensajeHumano()`. | PARCIAL (E1) | P2 | Código presente; entrega de reportes y ausencia de PII no verificadas en servicio. |
| C-05 | Seguridad / datos | Hay `SecureStorageService`, políticas y pantallas de privacidad/Habeas Data. | PARCIAL (E1) | P1 | Revisión limitada a archivos cliente; autorización, retención efectiva, borrado de copias y tratamiento backend requieren auditar el repositorio matriz y probar con identidades QA. |
| C-06 | Accesibilidad | No se completa en esta revisión un barrido de contraste, escalado, lector de pantalla, foco/teclado ni movimiento reducido. | N/V (E0) | P2 | Requiere análisis sistemático y recorrido en dispositivo/web. No se heredan cifras del informe previo. |
| C-07 | Rendimiento / estabilidad | Sin mediciones actuales de arranque, fluidez, memoria, consumo, red lenta ni crash-free. | N/V (E0) | P2 | Requiere perfiles de build y dispositivos representativos. |
| C-08 | Dinero / reservas | La app contiene flujos de reservas, Wompi/GlowStore, recuperación y disputa, pero esta revisión no ejecutó escenarios transaccionales ni conciliación con backend. | N/V (E0) | P1 | No se realizaron transacciones, pagos ni mutaciones en servicios. |
| C-09 | Release / CI | `apps-ci.yml` configura analyze y tests en push a main; builds y deploy son workflow_dispatch, con deploy opcional. | PASA (E1) | — | Estructura verificada; resultados de CI del commit de corrección aún pendientes. No se solicitó publicación. |

### Corrección C-01

En `apps/glow_client/lib/screens/settings_screen.dart` se retiró la función que publicaba un ticket ARCO con texto que prometía una revisión manual como camino de eliminación. El tile ahora explica que las solicitudes ARCO se tramitan por Centro de Soporte y navega a `/support`. La acción de borrado de cuenta, con advertencias y confirmación de texto, sigue disponible en Perfil. Así, la ruta de soporte no se presenta como sustituto del borrado directo.

## Evidencia revisada

- `README.md`: identifica `apps/glow_client` como app de usuario final y `packages/glow_core` como núcleo compartido.
- `apps/glow_client/lib/main.dart`: rutas, inicialización de Firebase, sesión, audiencia, feature flags y crash reporting.
- `apps/glow_client/lib/screens/account_deletion_screen.dart`: confirmación destructiva, petición autenticada, logout y errores.
- `apps/glow_client/lib/screens/user_profile.dart`: acceso a Configuración, Privacidad y eliminación directa.
- `apps/glow_client/lib/screens/settings_screen.dart`: preferencias, notificaciones y acción ARCO actualizada.
- `apps/glow_client/lib/services/deep_link_service.dart` y prueba `test/deep_link_service_test.dart`.
- `apps/glow_client/android/app/src/main/AndroidManifest.xml`.
- `apps/glow_client/pubspec.yaml`: dependencias cliente.
- `.github/workflows/apps-ci.yml`: puerta de calidad y builds/publicación manuales.

## Validación de este corte

- Inspección de estructura del repo y rama: completada (E1).
- Revisión estática de los archivos listados: completada (E1).
- CI inicial (`d33c595`): falló en `Analyze & Test glow_client` por imports `http`/`json` retirados por error al limpiar; el fallo fue localizado en los logs.
- Corrección de imports publicada en `113944a`.
- Segundo CI (`113944a`, ejecución 46203055833): **Analyze & Tests pasó**. Analyze completó en `glow_core`, `glow_provider` y `glow_client`; pasaron **5 pruebas** de core, **23** del proveedor y **145** del cliente.
- Build web/APK y `git diff --check` no se ejecutaron; CI cubrió análisis estático y pruebas automatizadas.
- Smoke test de UI, API, deep links, notificaciones, compra y borrado en cuentas QA: no ejecutado. No se usaron cuentas ni servicios productivos.

## Pendientes priorizados

1. Construir APK y web de release sin desplegar; inspeccionar manifiesto fusionado, permisos, configuración y rutas.
3. Probar en dispositivo QA registro/login, recuperación, enlaces de invitación/reserva, rechazo de permisos, notificación opt-in y eliminación de cuenta.
4. Auditar contrato y autorización de los endpoints de reserva/pago/borrado en `Diegoromerov/belleza-app`; comprobar idempotencia y aislamiento con datos QA.
5. Recorrer accesibilidad (texto ampliado, TalkBack/VoiceOver, teclado web, contraste y áreas táctiles) y perfilado básico en dispositivos.
6. Completar revisión de tienda: URLs publicadas, ficha y formularios de privacidad/borrado, solo cuando existan artefactos y acceso a las cuentas de tienda.


**Estado de auditoría:** abierta, con un hallazgo P1 corregido y CI automatizado aprobado. Los builds de release y pruebas de dispositivo/producción siguen pendientes. No es certificación de producción ni aprobación de lanzamiento.
