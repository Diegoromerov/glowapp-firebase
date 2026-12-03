# Integración de Fases 0, 1 y 2 hacia `main`

**Fecha de corte:** 3 de diciembre de 2026 (America/Bogota)
**Estado:** PR borrador #294 (evidencia) y #295 (paquete de producto) abiertos; Backend CI #707, #708 y #710 aprobados; pruebas Auth dirigidas 24/24; **no fusionado ni desplegado**.
**Repositorio:** `Diegoromerov/glowapp-firebase`

## Base y alcance

- `main` consultado: `b77df442c1f00b1baf3c80b7ab8f7ed244f5db60`.
- La rama QA parte de ese `main` y contiene cambios de Fase 2. Al iniciar esta integración, acumulaba 60 commits y un diff de 63 archivos (`+3.989/-191`); por eso no se promoverá a ciegas.
- Fases 0 y 1 ya constan en el `main` base (`FASE_0_EJECUCION`, `FASE_1_EJECUCION` y el tablero del plan). No requieren copiar código de nuevo. El informe histórico de Fase 0 conserva el bloqueo de Melos observado al inicio; el tablero posterior registra su resolución y el cierre de Fase 0.
- La unidad de producto de Fase 2 se aisló en PR #295, basada directamente en `main`; el PR #294 conserva evidencia/documentación QA. En #295 se actualizó el harness de aprobación RUT: salió de `src/tests` porque hacía solicitudes automáticamente y tenía producción como destino predeterminado. Ahora es un script manual bajo `backend/scripts/e2e`, con localhost por defecto, credenciales completas obligatorias y producción bloqueada antes de llamadas.

## Validación local de esta rama

| Puerta | Resultado |
|---|---|
| Flutter analyze Cliente/Core (`--no-fatal-infos --no-fatal-warnings`) | Comando terminó con código 0. Reportó 472 issues en Cliente y 150 en Core; el comando permite warnings e infos, por lo que no equivale a análisis limpio. |
| Flutter tests Cliente | 170/170 aprobadas tras actualizar la expectativa de `ref:` a `referralCode:`. |
| Flutter tests Cliente tras corrección T15-05 | **170/170** aprobadas en `integration/f2-firebase-auth` después de añadir nombre accesible al botón de búsqueda (commit `d16b3f7`). La inspección autenticada del árbol semántico debe repetirse para validar visualmente el cambio. |
| Flutter tests Core | 114/114 aprobadas. |
| Backend Node sin infraestructura | 165/165 aprobadas. |
| Suites Jest pre-Postgres del workflow backend | 11 suites, 51/51 aprobadas. |
| Suites Jest dirigidas a auth, privacidad, consentimiento y migraciones | 16 suites, 105/105 aprobadas tras añadir el stub local requerido por el arnés estático. |
| Contrato OpenAPI | 479/479 operaciones cubiertas; artefacto en sincronía. |
| Firestore Emulator y reglas QA | **17/17** pruebas locales aprobadas con proyecto demo y JDK 21 (12 reglas generales + 5 QA); no tocaron Firebase remoto. Los reportes de Fase 2 registran además publicación solo de `firestore-client-qa.rules` al proyecto QA y paridad SHA local/remota. La matriz completa de CRUD autenticado remoto no se considera probada. |
| Suites PostgreSQL/PostGIS del workflow | Aprobadas en GitHub Actions, workflow `Backend CI` run `695` (`47062616212`), disparado por PR #294. No se sustituyeron por una base QA remota. |
| CI del paquete de producto aislado | Backend CI #702, commit `e84279b`: job completo exitoso; incluye las verificaciones PostgreSQL/PostGIS del workflow. |
| CI Backend tras el cambio de accesibilidad | Backend CI #705, commit `d16b3f7`: job completo exitoso; la cobertura Flutter se verificó localmente con 170/170 pruebas. |
| CI tras el ajuste de configuración de Auth | Backend CI #707 (`710132a`) y #708 (`174df21`): jobs completos exitosos, incluidos PostgreSQL/PostGIS efímeros. |
| Builds release del Cliente | Flutter Web release local con `FIREBASE_EMAIL_AUTH_ENABLED=true` y valores QA ficticios: compilación exitosa; no se publicó. Se observaron avisos del dry-run WASM de dependencias; el build Web normal terminó. `apps-ci.yml` se validó como YAML y `scripts/desplegar-web.sh` con `bash -n`. |
| Selección de Email Auth en releases | El workflow manual Web/APK y el script local de Firebase Hosting habilitan `FIREBASE_EMAIL_AUTH_ENABLED=true` para `glow_client` después de validar la configuración del canal. El Dockerfile conserva `false` por defecto para no activar Auth en builds sin configuración explícita. |
| Protección del E2E manual | Jest no descubre `e2e-admin-rut-approval`; invocación manual rechaza el hostname productivo y exige `PROVIDER_PASSWORD` y `ADMIN_TOKEN` antes de hacer solicitudes. |
| Despliegues de release | No ejecutados; el build Web local de verificación se registra arriba y no se publicó. |

## Estado de publicación observado en Railway (snapshot previo al redeploy del 3 de diciembre, 10:24 UTC)

Los estados Offline/CRASHED de esta sección corresponden al sondeo inicial; la revalidación más reciente al final del documento los reemplaza.

- La API `glowapp-api` de producción está conectada a `Diegoromerov/glowapp-firebase:main`, raíz `/backend`. Su deployment `2e6b3c47-e1fa-4f2b-a935-fbc2cdd576b3`, sobre `b77df44`, sigue **CRASHED** (2 de diciembre de 2026, 04:51 UTC; 0/1 réplicas en ejecución). El log filtrado de arranque confirma `getaddrinfo ENOTFOUND glowapp-postgis-clean.railway.internal` durante la configuración de roles RLS; el contenedor entra en reinicio y no alcanza a aplicar migraciones ni servir tráfico.
- La lectura actual del entorno Railway de producción (3 de diciembre de 2026) marca `glowapp-client`, Redis y los servicios Postgres/PostGIS como **Offline**. El servicio configurado con la imagen PostGIS (`glowapp-postgis-clean`) no tiene ningún deployment pero conserva un volumen de 5 GB; por tanto, el host al que apunta la API no resuelve. No se pudo probar que sea el almacén de producción esperado ni se intentó iniciarlo, redeplegarlo o cambiar la variable.
- El servicio Railway `glowapp-client` está configurado desde `Diegoromerov/belleza-app:feat/split-client-provider-apps`, no desde este repositorio. Por tanto, fusionar `glowapp-firebase:main` no desplegaría por sí mismo el Cliente.
- En `glowapp-qa-audit/qa-isolated`, API y Cliente usan `qa/phase2-oauth-hardening-20261202`; sus deployments más recientes figuran **SUCCESS** (3 de diciembre de 2026, 03:00 UTC). La verificación HTTP de solo lectura confirmó API `/api/health` 200, PostgreSQL disponible, migraciones Firebase 212/213 registradas y Cliente 200; el Postgres adicional offline no es el que reporta la API activa.
- La consola del navegador QA reportó `[GSI_LOGGER] The given origin is not allowed for the given client ID`; el servicio QA no declara `GOOGLE_WEB_CLIENT_ID` entre sus variables. No se amplió la lista de orígenes OAuth; Tarea 15 sigue pendiente.
- El workflow del Cliente en este repo ofrece builds/publicación manuales en Firebase Hosting. Un futuro despliegue debe elegir explícitamente el destino, generar artefactos con configuración de QA o producción correspondiente y mantener apagado el deploy durante validación.

## Revalidación inicial previa al redeploy — 3 de diciembre de 2026

- PR #295 sigue basada en `main` `b77df44`, con head `467ee5e`. CI Backend #710 terminó exitoso.
- En ese head pasaron las pruebas dirigidas: servicio Auth Flutter 10/10 y backend 14/14, incluyendo intercambio Firebase, registro, verificación de tokens y rechazo de dos JWT de una cuenta inactiva.
- El guard de `scripts/desplegar-web.sh` rechaza una configuración `FIREBASE_PROJECT_ID=glowapp-qa-audit` cuando el destino de Hosting es `glowapp-client`; aborta con código 2 antes del build/publicación.
- QA sigue desplegando `qa/phase2-oauth-hardening-20261202` en el commit `f5e8e45`, no el head de #295. Las rutas de Auth inspeccionadas y las migraciones 212/213 coinciden entre ambos; `providers_screen.dart` no: el Tooltip accesible candidato de #295 todavía no está en el deployment QA. Por ello el HTTP 200 de QA no prueba visualmente el cambio de Tarea 15.
- La sesión Firebase CLI caducó. No se pudo ejecutar el CRUD remoto de Firestore ni el flujo positivo Auth remoto desde CLI.
- Railway producción confirma la API `glowapp-api` en `main@b77df44` como CRASHED; el Cliente está FAILED y sigue conectado a `Diegoromerov/belleza-app:feat/split-client-provider-apps`, sin dominio publicado. Mergear #295 no desplegaría por sí solo el Cliente de este repositorio.

En ese snapshot, las tareas 8, 11 y 15 seguían parciales, la Subfase 2.1 estaba en 90,6% y el gate de promoción permanecía cerrado. No se modificó configuración ni datos de QA/producción en esa revisión.

## Bloqueos de promoción

El dictamen provisional de Fase 2 indica que la fase sigue abierta. Permanecen parciales las tareas 8, 11 y 15; la tarea 16 ya está completa por CI #700 y los CI #702, #707 y #708 volvieron a pasar. La API QA está saludable, aunque queda por demostrar la ruta positiva Firebase Auth ↔ API. Se registró el HTTP 500 de preferencias/direcciones y el problema de origen del Google Client ID. No se acepta implícitamente el riesgo de una tarea por dejarla pendiente.

El backend aplica migraciones SQL al iniciar. Esta rama incorpora migraciones `212_firebase_identity_resolution.sql` y `213_firebase_client_registration.sql`; un despliegue a producción puede mutar el esquema automáticamente. **No promover mientras falte la validación completa de migraciones sobre PostGIS y la aceptación de los hallazgos de Fase 2.**

## Secuencia para reabrir el gate

1. Cerrar o aceptar formalmente con propietario y riesgo las tareas 8, 11 y 15; resolver los hallazgos de severidad alta/P1.
2. Mantener como evidencia cerrada la suite Firestore Emulator 17/17 y la paridad de reglas QA documentadas; completar el CRUD autenticado remoto antes de afirmar que Firestore está validado de extremo a extremo.
3. Mantener verde el workflow backend completo con PostgreSQL/PostGIS: migraciones, RLS, tenant, contratos e integración (runs #700, #702, #707 y #708 exitosos).
4. Ejecutar CI Flutter para Cliente/Core, generar web y APK con configuración de QA y revisar los artefactos. Mantener `deploy=false`.
5. PR #294 conserva el diff auditado amplio (64 archivos) y PR #295 separa la unidad de producto (58 archivos) desde `main`; ambos siguen en borrador y el #295 permanece no fusionado. Antes de promover, revisar cada unidad funcional (identidad/autenticación, privacidad/exportación/supresión y configuración/evidencia QA), mantener reglas/configuración exclusivas de QA fuera del artefacto de producción y comprobar que no haya archivos duplicados de QA en el paquete de producto. Exigir checks verdes y revisión antes de fusionar.
6. Confirmar cuál de los servicios Postgres es la fuente de datos de producción y recuperar el host correcto; verificar que la API resuelve ese host antes de desplegar. Recuperar y verificar los demás servicios de Railway y confirmar el destino real de publicación del Cliente. Solo después de que servicios, migraciones y flujos estén operativos, aceptar explícitamente producción, desplegar en una ventana controlada, comprobar health y flujos smoke, y conservar el commit/release anterior como punto de reversión.

**Decisión del snapshot previo al redeploy (3 de diciembre de 2026):** Fases 0 y 1 ya están en `main`; el PR #295 mantiene el producto de Fase 2 separado y el PR #294 conserva el diff auditado amplio. Backend CI #700, #702, #705, #707 y #708 están verdes; Flutter Cliente pasó 170/170 y el Web release compiló con Email Auth explícito, sin deploy. Las reglas QA pasaron emulador local y se registró su publicación/paridad; siguen pendientes la ruta positiva Firebase Auth ↔ API y la matriz CRUD autenticada remota. La QA API y Cliente están operativas (HTTP 200, Postgres conectado y migraciones 212/213 registradas), pero Google OAuth reporta un origen no autorizado y Tarea 15 permanece pendiente. Producción sigue sin recuperarse: su API devuelve `ENOTFOUND` de Postgres y Cliente/Redis/servicios Postgres figuran offline; no se confirmó qué volumen contiene la base esperada. No se ejecutaron migraciones remotas ni despliegues de producción.


## Revalidación de ejecución del objetivo — 3 de diciembre de 2026

- El PR #295 sigue abierto, en borrador y sin fusionar; mantiene base `main@b77df44`, head `467ee5e`, 58 archivos y el Backend CI #710 exitoso. El PR #294 también sigue en borrador y sin fusionar. No se desplegó ni se alteró estado de producción.
- Railway QA `qa-isolated`: API, Cliente, Redis y `postgres-18-ssl` figuran Online, sin trabajo pendiente. El servicio adicional `Postgres` continúa Offline.
- Railway producción: API `glowapp-api` sigue CRASHED en `main@b77df44`; el sondeo HTTP devuelve 502. Cliente, proveedor, Redis y los servicios Postgres/PostGIS figuran Offline; el dashboard de administración está Online. No se inició/reinició nada ni se cambió la conexión a base de datos.
- Firebase CLI `login:list` muestra `diegomartinromero@gmail.com`, pero las consultas remotas de bases y apps rechazan la credencial como expirada. Se intentó `login --reauth` con CLI global y con una instalación limpia de `firebase-tools@15.34.1`; ambos fallaron antes de abrir el flujo de autorización al no poder solicitar `https://auth.firebase.tools/attest`. Por ello no se hizo CRUD Firestore remoto ni recorrido remoto Auth↔API.
- Las migraciones 212/213 se revisaron estáticamente en el checkout: las funciones de identidad no vinculan cuentas por coincidencia de email y revocan el acceso directo a la tabla; la ejecución real en Postgres/PostGIS se sustenta en CI, no en esta revisión estática. No se promueven hasta cerrar la validación remota y recuperar producción.

Las tareas 8, 11 y 15 siguen parciales y la Subfase 2.1 permanece en 90,6%. Los gates siguen cerrados; fases 0 y 1 ya están en `main`, y el alcance candidato continúa limitado al paquete de Fase 2.


> Esta actualización posterior sustituye los estados de disponibilidad consignados en las secciones anteriores; las validaciones de código y gates que siguen pendientes no cambian.


## Revalidación más reciente — 3 de diciembre de 2026 (10:30 UTC)

Esta lectura reemplaza los snapshots anteriores que marcaban producción como caída. Railway registró redeploys en producción; no los inicié en esta ejecución.

- La API de producción está Online y `/api/health` devuelve HTTP 200, Postgres disponible, sin datos fabricados ni fallback en memoria. El deployment Railway es `7b7945f2-1df6-4c95-902b-c66793f38772`, con commit `3a8c747`. Ese commit es ancestro de `main@b77df44`, pero es anterior a la punta actual de `main`; el árbol desplegado no contiene las migraciones 212/213 de Fase 2.
- Redis, `postgres-postgis-prod`, `glowapp-postgis-clean` y `Postgres` figuran Online. Los redeploys de `glowapp-provider` y `admin-dashboard` continúan BUILDING/DEPLOYING; no declarar todo producción recuperado hasta que se asienten.
- El servicio Railway `glowapp-client` quedó Online desde `Diegoromerov/belleza-app:feat/split-client-provider-apps`, commit `1cc8694`, y sigue sin dominio Railway. Los dominios Firebase Hosting `glowapp-client.web.app` y `glowapp-client.firebaseapp.com` responden HTTP 200, pero esa respuesta no identifica el bundle/commit servido. GitHub Actions #740 pasó análisis/pruebas; los jobs Build/Deploy del Cliente fueron omitidos. No hay evidencia de que Fase 2 Cliente esté publicado.
- QA `qa-isolated` muestra API, Cliente, Redis y ambas bases de datos Online y sin trabajo pendiente.
- La sesión Firebase sigue inválida para llamadas remotas; reautenticación CLI no alcanza `auth.firebase.tools/attest`. No se completó CRUD remoto autenticado Firestore ni el recorrido positivo Auth↔API.

El PR #295 sigue borrador y sin fusionar; sus migraciones 212/213 y el código de Fase 2 no están en el deployment de producción verificado. Tareas 8, 11 y 15 siguen parciales; el gate de promoción permanece cerrado. Los redeploys observados no fueron despliegues de este candidato.
