# Fase 7 — Auditoría técnica de entitlements y cuotas

**Estado:** auditoría técnica parcial. Backend CI `45902457105` aprobó las cuatro suites PostgreSQL (18/18 pruebas), incluida la integración aislada del vencimiento. La prueba crea fixtures desechables y no equivale a ejecutar el cron ni validar un tenant QA en producción; tampoco certifica todas las variantes.

**Actualización de cuotas de recursos:** Backend CI `45903596883` aprobó cinco suites PostgreSQL (19/19 pruebas). La suite nueva compitió por el quinto recurso Básico y confirmó una creación, un rechazo `SAAS_QUOTA_EXCEEDED` y exactamente cinco filas persistidas. Es evidencia de concurrencia en la capa de controlador con PostgreSQL efímero, no una comprobación HTTP autenticada ni de producción.

**Evidencia CI revisada:** Backend CI `45897948551` ejecutó la suite `tests/saasMembershipConcurrency.integration.test.js` contra un contenedor PostGIS/PostgreSQL efímero y reportó PASS; dentro de esa ejecución pasaron 17 pruebas de las tres suites PostgreSQL seleccionadas. Es evidencia de integración en PostgreSQL de CI, no de Railway producción.

**Verificación adicional de autenticación QA en producción:** el primer POST sin `X-App-Audience` recibió `400 BAD_REQUEST` («Header X-App-Audience requerido»). Con `X-App-Audience: provider`, el login QA y `GET /api/auth/session` respondieron correctamente tras desplegar `0b55181`. Railway confirma que la cuenta corresponde al rol `PRESTADOR`, no `CLIENTE`; no se creó reserva ni se intentó pagar. La cuenta no sirve para el recorrido del cliente, pero sí permitió corregir y verificar el endpoint de sesión.

## Hallazgos por capacidad

| Capacidad / métrica | Evidencia observada en backend | Evaluación actual |
|---|---|---|
| `TEAM_MANAGEMENT` / `TEAM_SEATS` | Se revisaron rutas SaaS, rutas de salón y la ruta legado `/api/v1/memberships`. Invitar y cambiar roles exige entitlement; aceptar invitaciones canónicas o legado cuenta miembros activos/pendientes; reenvío y reactivación vuelven a validar asientos. La baja/suspensión se permite para que un salón reduzca su equipo al pasar a un plan menor y no aumenta el consumo. `saasMembershipService.js` serializa cambios por tenant. | Pruebas de servicio rechazan aceptación legado y reenvío vencido cuando no hay cupo. CI `45897948551` cubre PostgreSQL real, concurrencia por último asiento, carrera invitación/reactivación, permisos por OWNER/ADMIN/MEMBER e aislamiento HTTP entre salones. La revisión de los alias no encontró un camino que exceda el límite. Falta recorrido de equipo QA en producción; no se usaron cuentas ni se alteraron membresías productivas. |
| `DIRECT_BOOKINGS` | `bookingController.createBooking` consume la cuota `DIRECT_BOOKINGS` dentro de la transacción, serializa por tenant con advisory lock y solo cuenta el origen `SALON_DIRECT`; las reservas agrupadas cuentan una vez y el marketplace queda excluido. | PR #194, CI `45946611097` (PR) y `45946792869` (main), ejercita el controlador real con PostgreSQL: rollback si falla la inserción, uso 29→30, siguiente alta responde 429 y marketplace no consume. PR #215 añade en la app del prestador el aviso estructurado de cupo, uso y enlace a Facturación; Hosting live `45963726287`. PR #225 alinea los colores visuales 60/80/100 %; análisis y build web pasaron en `46041308156`, y Hosting live `46041815863` responde 200. Falta una reserva de aceptación con tenant QA productivo; no se crearon ni modificaron citas de usuarios reales. |
| `RESOURCES` | `salonRoutes.js` exige `RESOURCES`; `salonOpsController` consulta y modifica operaciones en el contexto RLS autenticado y cambia al tenant canónico de `business_profiles` dentro de la transacción de la petición. La creación de recursos conserva su bloqueo y cuota transaccional independiente. | CI `45936379472` pasó la regresión de recursos; CI `45937406028` cubrió GET de recursos e inventario con planes discordantes; CI `45939638345` añadió OWNER/ADMIN/MANAGER/MEMBER y movimientos de inventario bajo RLS. La prueba encontró que la escritura repetía una consulta a tablas del tenant legado después de cambiar el contexto; PR #186 corrigió esto reutilizando el tenant ya verificado y validando los servicios antes del cambio. CI `45940586113` cubre lectura MEMBER, escritura ADMIN y denegación MEMBER de recetas; CI `45941216010` cubre aislamiento de alquileres y cierre por OWNER. Producción `2ae222a`; lectura de aceptación con OWNER en el tenant QA (27 nov.) devolvió HTTP 200 para recursos y alquileres, con listas vacías; faltan otros roles y escrituras de QA. |
| `INVENTORY` | Las rutas de inventario en `salonRoutes.js` exigen el entitlement; las consultas y escrituras de inventario, movimientos y recetas usan el cliente RLS autenticado y el tenant empresarial verificado. El catálogo no declara cuota numérica. | CI `45937406028` cubrió lectura HTTP con discrepancia entre planes; CI `45939638345` verifica lectura para OWNER/ADMIN/MANAGER/MEMBER, creación por ADMIN, movimiento por MANAGER y denegación de escritura a MEMBER bajo RLS. GET autenticado de producción al inventario de `salon-17` devolvió HTTP 200 y lista vacía; no se escribieron datos. Quedan rutas/roles adicionales y pruebas de escritura QA. |
| `POS_INTEGRATION` / `POS_RECEIPTS_ONLY` | Las cuatro rutas de `salonRoutes.js` exigen una de estas capacidades y aplican rol de salón. `cajaController.js` registra movimientos manuales de ingreso/gasto y genera constancias internas numeradas; no emite factura electrónica ni integra POS/fiscal externo. | `POS_RECEIPTS_ONLY` ahora limita en backend los registros Freemium a ingresos que emiten constancias internas no fiscales; los gastos responden 403 y no llegan a la base de datos. El resumen anuncia el modo y la app oculta la opción Gasto. Prueba y Básico conservan la caja completa. Se mantienen los rótulos “Caja manual del salón” y “Caja manual con constancias internas”; no hay integración fiscal. GET autenticado de producción a resumen y movimientos de caja del tenant QA respondió HTTP 200; movimientos vacío. No se probó escritura y la matriz QA sigue pendiente. |
| `RECIPES` | Lectura y actualización de insumos de servicio exigen `RECIPES`. | CI `45940586113` verifica bajo PostgreSQL/RLS lectura MEMBER, escritura ADMIN y denegación de escritura MEMBER, usando plan `FREE_TRIAL` que incluye la capacidad. Falta probar el efecto del consumo al finalizar una cita y la aceptación funcional QA. No se anuncia una cuota numérica. |
| `RENTALS` | Rutas de creación, consulta y finalización de alquileres usan el contexto RLS empresarial verificado y reglas de pertenencia del prestador. | CI `45941216010` verifica aislamiento: cada miembro solo ve su alquiler; OWNER ve los dos y puede finalizar; MEMBER recibe 403 al intentar finalizar. Falta aceptación funcional en tenant QA productivo y cobertura de rutas/roles adicionales. |
| `COMPLIANCE` | Las rutas de diagnóstico, tareas y documentos en `businessRoutes.js` exigen `COMPLIANCE`. | Gate localizado en las rutas revisadas; no se certificó cobertura de todo endpoint alternativo o legado. |
| `LOYALTY` | Rutas administrativas SaaS aplican `router.use(requireEntitlement('LOYALTY'))`; saldo, catálogo y canje del cliente usan un lookup público de entitlement con rol de sistema, mientras los datos de puntos siguen usando el servicio aislado por sede y cliente. | PR #161, CI `45915112002`: prueba PostgreSQL/RLS confirma que un cliente sin tenant del salón puede consultar la ruta autorizada de sede Growth, y que Freemium se rechaza antes de llamar al servicio. Railway producción `a93b196` SUCCESS; `/api/health` confirmó PostgreSQL disponible, sin datos ficticios y 77 migraciones. Sigue pendiente E2E multiparte de saldo, acumulación y canje con cliente/salón QA real. |
| `API_CALLS` | `GET /api/integrations/v1/services` valida clave, entitlement y scope; resuelve el hash con función `SECURITY DEFINER`, filtra por tenant, incrementa cuota atómica y actualiza `last_used_at`. CI #45911101915 pasó 7 suites; la prueba PostgreSQL verifica aislamiento y concurrencia. PR #196 prueba que llave vencida devuelve 401 sin consumir cuota (CI `45947525025`, `45947701263`). PR #198 valida nombre, scopes y vigencia (CI `45948126047`, `45948309042`). PR #200 limita scopes emitidos a `read`, porque solo está implementado GET de servicios; la app oculta permisos sin endpoint y marca los heredados como no habilitados. CI del PR `45948737495`, `main` `45948955041`; Hosting live `45949299810` terminó SUCCESS. PR #218 estandariza la respuesta HTTP 429 de API con `SAAS_QUOTA_EXCEEDED`, métrica, uso, límite, plan y ruta de facturación; CI `46035778354` valida el rechazo concurrente con PostgreSQL. | Rechazo de expiradas y consumo de cuota tienen evidencia PostgreSQL/RLS; las entradas nuevas pasan validaciones y el contrato de agotamiento quedó probado y desplegado. El bundle proveedor live `46037851403` se comprobó HTTP 200. Falta llamada autenticada con API key de tenant QA real en producción. Los planes propuestos siguen no disponibles; la venta de excedentes está sin decisión comercial. |
| `ADVANCED_ANALYTICS` | La lectura analítica y el estado de uso están expuestos por rutas SaaS; el dashboard calcula aviso local al 80 % y estado de límite al 100 %. La API de configuración externa de alertas ya no acepta nuevos registros: email/webhook no contaban con un despachador. | Gate de lectura analítica localizado. CI `45917398818` verificó que `POST /usage/alerts` devuelve `501 USAGE_ALERT_DELIVERY_UNAVAILABLE` y no persiste una falsa configuración. Producción desplegó `3edab389`; `/api/health` confirmó ese commit y PostgreSQL disponible. La entrega externa permanece pendiente; los avisos del panel siguen activos. |
| Disponibilidad de checkout y catálogo | `GET /api/saas/catalog` incluye `checkoutAvailable` desde `wompiSaasBilling.isCheckoutAvailable()` y envía `Cache-Control: no-store`; los planes siguen distinguiendo disponibilidad comercial de configuración de pago. Glow Core transporta el estado y el onboarding del proveedor presenta el texto correspondiente. | PR #232, Backend CI `46046353917`, Firebase Analyze/Tests, build y Hosting live `46046713443`; producción `a631c508`. La API devuelve `checkoutAvailable=false`; Hosting `main.dart.js` incluye el mensaje de checkout pausado. Wompi SaaS no está configurado en producción y el endpoint de cobro sigue fallando cerrado. |
| Vencimiento de prueba | `saasFreeTrialExpirationCron.js` selecciona pruebas vencidas bajo `FOR UPDATE`, protege solo suscripciones pagas activas, actualiza el perfil y las sedes vinculadas y deja auditoría. Admite un alcance opcional por ID de perfil de negocio de hasta 36 caracteres, incluidos IDs legados; el cron diario conserva el comportamiento global si no se pasa un ID. | CI `45902457105` cubrió la expiración general; CI `46044105483` pasó PostgreSQL/RLS con perfil legado y dejó intacto otro tenant vencido. PR #229 está en producción como merge `3fb1856`: Railway API y cron SUCCESS; `/api/health` devuelve `OK`. No se degradó el QA Salón Fase 2, cuya fecha sigue futura; falta downgrade productivo controlado con tenant QA aislado. |
| `AURA_QUERIES`, `WHATSAPP_MESSAGES`, `INVOICING_DOCUMENTS`, `SITES`, `CUSTOM_BRANDING` | PR #207 integra en `get_provider_b2b_insights` validación de membresía activa, entitlement `AURA_BUSINESS` y consumo mensual atómico de `AURA_QUERIES`; migración 207 ya está aplicada en producción. | CI `45957368969` (PR #208, integrado en `main` como `e07e9d6`) ejecutó `saasAuraQuota.integration.test.js` en PostgreSQL/RLS: membresía, concurrencia al último cupo y Freemium denegado sin consumo. Railway desplegó `e07e9d6`; API, dashboard y cron están SUCCESS y no hay trabajo pendiente. Aura queda verificada en código, CI y despliegue. WhatsApp, documentos fiscales, sedes y marca personalizada siguen sin medición o flujo contratado; no se habilitaron planes fuera de venta. |
| Fuente de plan para entitlements de salón | `saasContext` y facturación usan `business_profiles.saas_plan`, pero `requireSalonEntitlement` y `/api/salon/my-salon` anteriormente consultaban `salones.plan_saas`. Suscripción Stripe, Wompi, cambios administrativos y cancelación escriben el perfil SaaS; no todas esas rutas actualizan también la copia en `salones`. | Un downgrade o fin de periodo podía dejar rutas de inventario, recursos, recetas o caja autorizadas con el plan viejo. Las compuertas de salón y la respuesta de perfil se alinearon a `business_profiles.saas_plan`; la lectura autenticada mantiene el contexto de tenant/RLS y el plan heredado de `salones` ya no autoriza módulos. Se añadieron pruebas para discrepancia entre plan canónico y copia antigua. |

## Métricas del tablero del propietario limitadas a sus sedes — 27 de noviembre de 2026

- La consulta consolidada obtenía citas usando solamente `provider_id`. Si el mismo prestador trabajaba en un salón externo, las citas e ingresos de ese otro salón podían formar parte de los totales. Además, una cita del prestador se repetía en el desglose de cada sede propia donde tenía membresía, aunque la cita perteneciera a una sola sede.
- El SQL ahora filtra por `salon_id` autorizado y el controlador vuelve a filtrar las filas antes de agregarlas. Cada reserva se atribuye únicamente a su `salon_id`; la advertencia de prestadores externos deja claro que las cifras incluyen solo sedes propias seleccionadas.
- La regresión automatizada inyecta deliberadamente una reserva de sede externa y comprueba que se excluye; verifica también que dos reservas compartidas se imputen a sus sedes reales. Backend CI `46069833582` pasó.
- PR [#256](https://github.com/Diegoromerov/glowapp-firebase/pull/256) quedó integrada en `main` como `c4a1aee2a5e350b68f6804c6760a8c040f6176b3`. Railway API, dashboard y cron finalizaron SUCCESS. `/api/health` devolvió HTTP 200 con el mismo commit y PostgreSQL disponible.
- Queda corregida la agregación financiera externa en código y producción. El tablero todavía requiere aceptación QA autenticada y el análisis multi-sede continúa sujeto a la oferta no disponible; no se usaron datos reales para validar esta regresión.

## Entitlement en aceptación de invitación heredada — 27 de noviembre de 2026

- La ruta de aceptación heredada de `salon_invitaciones` volvía a comprobar el cupo, pero no verificaba `TEAM_MANAGEMENT`. En Freemium, una invitación pendiente podía convertirse en miembro si el cupo pareciera disponible.
- Ahora, tras bloquear el tenant y volver a leer la invitación/plan vigente, se valida `TEAM_MANAGEMENT` antes de contar asientos, insertar una membresía o marcar la invitación como usada. El error coincide con la ruta canónica (`TEAM_MANAGEMENT_NOT_INCLUDED`).
- Las pruebas focalizadas verifican que Freemium recibe 403 y conserva la invitación sin consumir. Backend CI `46070614783` ejecutó además la regresión PostgreSQL/RLS: no se crea membresía y `usado` continúa falso. Las pruebas de equipo existentes permanecen en la suite.
- PR [#258](https://github.com/Diegoromerov/glowapp-firebase/pull/258) integrada como `a8bbb1dce99fdcf1463c81f9837865ed8ee1e07d`. Railway API, panel y cron finalizaron SUCCESS; `/api/health` HTTP 200 confirmó ese commit y PostgreSQL disponible.
- Se cierra la brecha del entitlement para ambas rutas de aceptación. El ciclo operativo QA de invitación y el resto de la matriz de roles/permisos continúan pendientes.

## Actualización publicada — 26 de noviembre de 2026

- PR [#153](https://github.com/Diegoromerov/glowapp-firebase/pull/153), commit de producción `0c43b72265dccf68d2d3b9a90f91ae7cd8c8c753`, corrigió el contexto RLS independiente de `crearRecurso` y el intento de bloquear con `FOR UPDATE` un perfil que la app solo puede leer. La serialización del cupo usa ahora `pg_advisory_xact_lock` por salón dentro de la misma transacción.
- Backend CI `45906440782` terminó SUCCESS: 5 suites PostgreSQL, 20/20 pruebas; la prueba de ruta HTTP autenticada verificó propietario autorizado, usuario ajeno rechazado y concurrencia por el último cupo con exactamente cinco recursos.
- Railway producción desplegó API y cron en el commit `0c43b72`. `/api/health` respondió `OK`, PostgreSQL disponible, modo `postgres`, sin datos simulados. El cron `saas-trial-lifecycle` quedó en SUCCESS. No se escribieron filas de QA en producción.
- El endpoint HTTP y el contexto RLS quedan verificados en PostgreSQL efímero; eso no sustituye el recorrido manual con un tenant QA real.
- PR [#154](https://github.com/Diegoromerov/glowapp-firebase/pull/154), commit `5d6911841efb501db796ace76d87c966bb51f44f`, corrigió la cuota de reservas directas. La migración `204_direct_bookings_usage_metric.sql` fue aplicada por Railway a producción; `/api/health` reportó 76 migraciones registradas y PostgreSQL disponible.
- Backend CI `45908696377` pasó 6 suites PostgreSQL (21/21). El test de cuota usa el rol `app_rls_user`, respeta RLS y comprueba concurrencia cerca del límite Freemium, sin crear citas ni alterar datos productivos.
- PR [#155](https://github.com/Diegoromerov/glowapp-firebase/pull/155), commit de producción `6aa24e95e66b613560ccedefe5bf465a3894ae28`, conectó la API externa SaaS de solo lectura, añadió lookup restringido de API keys, conteo atómico `API_CALLS` y restauró al inicializador las migraciones de alcance de servicios 191 y 199. CI #45911101915 pasó 7 suites y 23/23 pruebas PostgreSQL; incluyó aislamiento por salón y competencia por el último cupo.
- Railway desplegó API, dashboard y cron. `/api/health` reportó `OK`, PostgreSQL disponible, sin datos simulados y 77 migraciones; los logs confirman que 191, 199 y 205 se aplicaron. El endpoint externo respondió `401` sin Bearer, como exige su contrato. No se generó ni usó una clave real de cliente en producción; la autenticación de extremo a extremo con tenant QA queda pendiente.
- PR [#159](https://github.com/Diegoromerov/glowapp-firebase/pull/159), commit de producción `b08b46d9c4f58716a7e0a891071856d3e0918924`, protegió `POST /api/saas/api-keys/verify` con sesión y rol ADMIN, lookup `saas_api_key_lookup`, comparación con el tenant activo y entitlement `API_KEYS`. No modifica `last_used_at` ni consume `API_CALLS`. Backend CI `45912814155` pasó; la suite cubre tenant propio, tenant ajeno y formato inválido. Railway producción desplegó SUCCESS. `/api/health` respondió `OK`, PostgreSQL disponible, sin datos simulados y 77 migraciones. Con `X-App-Audience: salon`, POST sin sesión respondió `401 UNAUTHORIZED`. No se probó una clave válida de tenant en producción.
- PR [#163](https://github.com/Diegoromerov/glowapp-firebase/pull/163), integrada en `main` como `b01645ee45e503e3e4ba5584927da9a66b7e23a6`, incorporó a Backend CI la cobertura de `bookingController.createBooking`: reserva agrupada consume una cuota, retry idempotente no duplica ni consume, límite agotado responde 429 sin crear filas y marketplace no consume la cuota directa. CI `45915976892` terminó SUCCESS. Es cobertura de controlador con dependencias simuladas; al ser un cambio solo de pruebas/CI no cambia el artefacto API desplegado.
- PR [#166](https://github.com/Diegoromerov/glowapp-firebase/pull/166), integrada en `main` como `c7232e3d7e261a341a1c66a3d8b2590f74b98a40`, añadió una prueba de integración que usa PostgreSQL con el rol de aplicación, reserva una unidad `DIRECT_BOOKINGS`, revierte y confirma con el rol de administración que el contador no quedó persistido. CI `45916594957` terminó SUCCESS. Es prueba del rollback transaccional del servicio de cuota bajo RLS, no una prueba E2E autenticada del handler.
- PR [#168](https://github.com/Diegoromerov/glowapp-firebase/pull/168), integrada en `main` como `3edab389e13fa228c1bc278abb827c88bd4557d8`, corrigió `POST /api/saas/usage/alerts`: antes guardaba email/webhook que ningún proceso entregaba. Ahora responde `501 USAGE_ALERT_DELIVERY_UNAVAILABLE`, evita nuevas escrituras engañosas y conserva lectura/eliminación de configuraciones anteriores. CI `45917398818` pasó; producción sirve el commit `3edab389`, PostgreSQL disponible y sin datos simulados. El aviso local de uso al 80 % continúa en el dashboard; email/webhook sigue sin estar implementado.
- PR [#172](https://github.com/Diegoromerov/glowapp-firebase/pull/172) añade tres pruebas HTTP de facturación: checkout COP devuelve 503 sin Wompi habilitado, checkout USD devuelve 503 sin secreto de webhook aun con Stripe configurado, y el cambio directo de plan devuelve 409 hasta confirmación de pago. Las tres pasan localmente. Se añadió la suite al workflow Backend CI; al momento de registrar esta nota el PR está abierto y CI está ejecutándose, por lo que todavía no se cuenta como integrado ni desplegado. Es una verificación de comportamiento fail-closed, no prueba de pagos reales.

## Consecuencias y trabajo siguiente

1. Validar con un tenant QA controlado la expiración real de prueba en producción; la integración de CI aprobada no se debe presentar como prueba de producción.
2. Completar matriz E2E de reservas y API: probar HTTP autenticado con PostgreSQL tenant-aislado y recorrido agrupado en tenant QA; añadir prueba de fallo real de INSERT desde el handler. El servicio de cuota ya tiene evidencia PostgreSQL/RLS de rollback; el handler tiene cobertura de marketplace, agrupadas, reintento idempotente y 429 con dependencias simuladas.
3. Completar un recorrido controlado de recursos con tenant QA en producción; CI cubre la ruta HTTP autenticada, el rechazo de usuario ajeno, RLS y concurrencia con fixtures efímeros.
4. Mantener deshabilitados los complementos e integraciones no disponibles, y no vender niveles propuestos.
5. Antes de implementar cuotas restantes, decidir evento, momento de consumo, reversión ante fallo/reintento y respuesta al agotamiento; ampliar la inspección de rutas heredadas antes de afirmar cobertura global.
6. Los rótulos visibles de Caja se alinearon a la función real. Aún falta decidir si Freemium debe tener solo recibos (y qué operaciones exactas significa) o el libro manual completo; implementar cualquier restricción solo después de definir ese alcance.
7. PR #172 ya está integrado con CI verde; permanece pendiente el E2E de checkout/webhook con credenciales sandbox controladas y el de producción con importes y productos comerciales aprobados.

## Auditoría multi-sede — 26 de noviembre de 2026

- PR [#174](https://github.com/Diegoromerov/glowapp-firebase/pull/174) hizo explícita la cuota propuesta de multi-sede; la revisión de entitlements encontró que no debía concederse a contratos heredados. PR [#175](https://github.com/Diegoromerov/glowapp-firebase/pull/175), CI `45919515848` SUCCESS, corrigió ese riesgo y quedó desplegado en producción como `cd4fdea4`. `/api/health` confirma PostgreSQL disponible y el catálogo público con Empresarial no disponible, cuota actual de una sede, sin `MULTI_SITE`, y propuesta V3 de tres sedes.
- La propuesta V3 especifica una sede para Profesional y tres para Empresarial. El catálogo declara `SITES: 1` como derecho actual/legacy de PRO y ENTERPRISE y conserva los valores propuestos dentro de `proposedOffer` (`sites: 1` y `sites: 3`, respectivamente); `MULTI_SITE` no se añade a los entitlements activos de Empresarial.
- `FREE_TRIAL`, `FREEMIUM` y `BASIC` siguen en una sede; los planes `GROWTH`, `PRO` y `ENTERPRISE` continúan comercialmente no disponibles. Los metadatos de la propuesta no conceden acceso multi-sede.
- La única ruta de creación localizada es `POST /api/salon/create`. Es deliberadamente idempotente por dueño: devuelve la sede existente en reintentos, no crea una segunda sede. No se encontró una ruta SaaS para crear sedes adicionales, consumir `SITES`, administrar permisos específicos por sede ni consolidar operaciones.
- Por ello la capacidad multi-sede sigue sin implementarse operativamente. No activar `MULTI_SITE` en clientes ni presentar la cuota de catálogo como funcional hasta construir esos flujos y sus controles tenant/RLS.

## Conteo de sedes y límite concurrente — 27 de noviembre de 2026

- El informe de uso devolvía `SITES=0` porque no había un contador de consumo para el recurso concurrente. PR [#238](https://github.com/Diegoromerov/glowapp-firebase/pull/238), producción `40e6a72`, cuenta los salones asociados al `business_profile_id` dentro de la transacción autenticada/RLS.
- PR [#239](https://github.com/Diegoromerov/glowapp-firebase/pull/239), producción `6601d05`, clasifica una cuota concurrente en su máximo permitido como `warning`; `exceeded` se reserva para uso mayor al máximo. La cuota acumulativa mensual conserva el agotamiento al 100 %. La app proveedor usa ámbar para capacidad completa y rojo solo para rebase/agotamiento.
- El tenant QA `salon-17` respondió `SITES=1/1`, `status=warning`; resumen `totalFeatures=9`, `ok=7`, `caution=1`, `warning=1`, `exceeded=0`. Se validó con GET autenticado; no hubo escrituras.
- Backend CI `46050757763` pasó pruebas de 1/1, rebase concurrente y cuota mensual agotada. Firebase workflow `46057891147` pasó Analyze & Tests, build de proveedor y despliegue Hosting live; portada y bundle dieron HTTP 200.
- La cifra es correcta para el uso actual, pero no demuestra que el módulo multi-sede esté implementado. No hay creación SaaS de sedes adicionales ni permisos/consolidación por sede; la propuesta de 3 sedes empresariales permanece sin contratar.

## Alineación de Caja — 26 de noviembre de 2026

- La inspección de `cajaController.js` confirma que el flujo registra ingresos y gastos manuales y emite una constancia interna, sin integración de punto de venta ni facturación electrónica.
- Se corrigieron las etiquetas públicas y el fallback Flutter: `POS_INTEGRATION` ahora se muestra como “Caja manual del salón” y `POS_RECEIPTS_ONLY` como “Caja manual con constancias internas”. Los planes y permisos de acceso no cambiaron.
- La separación funcional ya implementada limita `POS_RECEIPTS_ONLY` a ingresos con constancia interna no fiscal; `POS_INTEGRATION` mantiene el libro de ingresos y gastos. La API valida la regla aunque se omita o altere la interfaz.

**Publicación verificada — 26 de noviembre de 2026:** PR [#177](https://github.com/Diegoromerov/glowapp-firebase/pull/177) quedó integrada como `90cc6b8`. Backend CI `45920139354` y el workflow Flutter de verificación/build/deploy `45932800849` pasaron. Firebase Hosting live del prestador publicó el bundle; la portada y `main.dart.js` responden HTTP 200 y el bundle incluye ambos rótulos nuevos. Railway API sirve `90cc6b8`, `/api/health` devuelve `OK` y PostgreSQL está disponible. La advertencia de Node.js 20 de las acciones GitHub no afectó el resultado.

## Fuente canónica de plan para autorización — 26 de noviembre de 2026

- Los cambios de plan en `subscriptionService`, el callback de Wompi y rutas de administración actualizan `business_profiles.saas_plan`; la expiración de prueba además sincroniza `salones.plan_saas`. No hay una garantía general de que las dos columnas se actualicen atómicamente.
- `requireSalonEntitlement` ya resuelve permisos desde el tenant canónico unido a la sede dentro de una transacción con identidad y contexto RLS. También se alinearon `/api/salon/my-salon` y el reintento idempotente de alta. El lookup público de fidelización prefiere el plan canónico si el perfil existe y conserva `salones.plan_saas` solo para salones antiguos aún sin perfil empresarial.
- Las pruebas locales cubren ambos sentidos de discrepancia: Freemium canónico bloquea inventario aunque la copia diga Basic; Basic canónico permite el módulo aunque la copia diga Freemium. También comprueban el contexto RLS, la lectura del perfil, el reintento idempotente y el gate público.

## Despliegue verificado de la fuente canónica — 27 de noviembre de 2026

- PR [#179](https://github.com/Diegoromerov/glowapp-firebase/pull/179), commit de producción `9b2b52fd87da853c401381bc6fe4b4c24079d79c`, alinea los permisos de módulos con `business_profiles.saas_plan` y fija el contexto RLS en consultas de rutas autenticadas.
- CI `45934737990` pasó sintaxis, pruebas sin infraestructura, contratos y pruebas de integración PostgreSQL/RLS, incluida la regresión de salones históricos sin perfil empresarial.
- Railway producción desplegó el API (`d6884d22-68b1-47a5-9c8e-678d17950831`), dashboard y cron. `/api/health` respondió `OK`, confirmó el commit `9b2b52f` y PostgreSQL disponible, sin migraciones nuevas.
- El lookup público conserva el plan heredado solo si el salón no tiene `business_profile`; si el perfil existe, usa exclusivamente el plan canónico. La autorización autenticada requiere membresía validada y contexto de usuario/tenant.

## Operaciones del salón y tenant RLS — 27 de noviembre de 2026

- PR [#182](https://github.com/Diegoromerov/glowapp-firebase/pull/182), commit de producción `ef55cae418c4a9581ab060a6429ac42d5d27bc9d`, alinea el controlador de inventario, recetas, recursos y alquileres al contexto RLS autenticado de la petición y al `business_profiles.tenant_id` verificado.
- La regresión PostgreSQL/RLS pasó dentro de CI `45936379472`: rota el plan canónico y deja obsoleta la copia en `salones`, verifica el 403 de Freemium y el acceso de Basic por HTTP, y restaura el fixture.
- Railway desplegó API, dashboard y cron sin migraciones nuevas. `/api/health` confirmó `OK`, commit `ef55cae` y PostgreSQL disponible.
- No se efectuaron cambios en datos comerciales ni en información de tenants productivos.

## Escrituras de inventario y permisos por rol — 27 de noviembre de 2026

- PR [#186](https://github.com/Diegoromerov/glowapp-firebase/pull/186), commit de producción `a160439229005b16fad5c73bfc7cd8effcdf4116`, conserva en la petición el tenant empresarial verificado para las escrituras operativas, evitando volver a consultar tablas con RLS del tenant heredado después de cambiar el contexto.
- La misma corrección valida la relación del servicio mientras el contexto aún corresponde al tenant entero heredado, antes de cambiar al tenant empresarial UUID y escribir recetas.
- CI `45939638345` pasó la integración PostgreSQL/RLS: OWNER, ADMIN, MANAGER y MEMBER pueden leer inventario; ADMIN crea artículos; MANAGER registra movimientos; MEMBER no puede crear ni mover stock; el historial es visible para miembros autorizados. También prueba stock inicial y movimiento posterior.
- Railway producción desplegó API, dashboard y cron; `/api/health` informa el commit `a160439`, PostgreSQL disponible, sin datos ficticios y 77 migraciones registradas.

## Límites de esta revisión

La evidencia combina inspección estática, CI PostgreSQL y comprobación de salud de producción. La prueba de recursos usa fixtures efímeros y no modifica producción. No se probaron rollback bajo fallos ni todos los canales. Fase 7 continúa abierta.

## Cancelación de renovación Wompi — 27 de noviembre de 2026

- El servicio de cancelación ahora conserva el nivel pagado hasta `current_period_end` en las dos opciones de cancelación y evita cobrar la siguiente renovación. El job procesa la bajada cuando vence el periodo.
- PR #212 y Backend CI `45959229138` pasaron; quedó integrado como `52630da969204c6b6a1b625b36147d7675da4d16` y desplegado a Railway (API, dashboard y cron SUCCESS). Health confirmó `OK` y PostgreSQL disponible.
- La prueba focalizada de rutas y servicio pasó 11/11. No se realizó un cobro real ni una cancelación de una suscripción de cliente en producción.

## Ejecución de vencimiento con tenant dirigido — desplegada

- El servicio de expiración admite opcionalmente un UUID de tenant y lo limita en la misma consulta transaccional. El cron diario no entrega ese parámetro y conserva su selección global programada.
- CI Backend `45960610493` pasó la integración PostgreSQL/RLS: solo degrada el tenant solicitado, conserva otro vencido y rechaza un UUID malformado.
- PR #213 quedó integrada como `b963def11976b42b406d938abab7cf78b0305cf8` y se desplegó a API, dashboard y cron. Health de producción confirmó `OK`, PostgreSQL disponible y 79 migraciones.
- No se cambió el plan de un tenant QA productivo. La prueba verifica el comportamiento con PostgreSQL aislado; no se reporta como ejecución de downgrade real en producción.

## Respuesta de la app al agotamiento de reservas — desplegada en Hosting live

- El backend responde HTTP 429 `SAAS_QUOTA_EXCEEDED` con métrica, uso, límite, plan y ruta de actualización al intentar crear una reserva directa por encima del cupo.
- Antes, `ApiService.createBooking` convertía esa respuesta en un texto y descartaba el uso/límite; la pantalla de reserva solo mostraba una notificación genérica.
- Ahora Glow Core conserva esos datos en `SaasQuotaExceededException`; el prestador ve un diálogo con el consumo y el botón **Ver Facturación**, que abre `/saas/billing`. Los errores restantes mantienen el tratamiento previo.
- Pruebas locales: 8/8 en interpretación de errores SaaS y 1/1 de widget/navegación. `flutter analyze` de los nuevos archivos no reportó problemas. `main` CI `45962602718` pasó análisis y pruebas de Glow Core y ambas apps. La prueba de backend del límite 29→30/429 ya había pasado en CI `45946611097` y `45946792869`.
- PR #215 quedó integrada en `main` como `ff54de988906c51cbdcfb6d7a6fa64665f8889cb`. El workflow manual de producción `45963726287` compiló el proveedor y publicó Firebase Hosting live: Build y Deploy SUCCESS.
- Verificación posterior: `https://glowapp-provider.web.app/` y `/main.dart.js` respondieron HTTP 200. El bundle live contiene los marcadores de uso mensual, reservas y ruta `/saas/billing`. No se publicó cliente ni se alteraron datos de salones.

## Revisión de rutas alternativas — 27 de noviembre de 2026

- En `bookingRoutes.js`, la creación de reservas está concentrada en `POST /bookings`; el controlador reserva `DIRECT_BOOKINGS` en la transacción antes de insertar las reservas del grupo. En `paymentRoutes.js` se encontraron transiciones y pagos de reservas, no una segunda ruta de creación. La cuota se aplica solo al origen directo del salón; marketplace conserva la exclusión documentada.
- `GET/POST /api/provider/inventory/consignment` opera sobre `inventario_consignacion_prestador`, inventario de consignación del marketplace. La migración 117 distingue expresamente esa tabla de `inventario_salon`; por tanto, no constituye una ruta alterna para el módulo SaaS `INVENTORY`.
- La gestión de miembros tiene las rutas canónicas `/api/saas/team` y `/api/v1/memberships`, además del alias heredado `/api/salon`. Invitación y cambios de rol requieren `TEAM_MANAGEMENT`; altas, aceptación, reenvío y reactivación verifican el cupo. Suspender o retirar no aumenta el número de asientos y se conserva para permitir reducir el equipo tras cambiar a un plan menor; reactivar sí vuelve a comprobar el cupo bajo el bloqueo del salón. Añadir un gate de plan a la baja impediría esa reducción y no es una corrección adecuada.
- Esta revisión estática no reemplaza las pruebas integrales de todos los roles ni el recorrido QA autenticado en producción. No se modificó código porque las rutas revisadas ya cumplen el comportamiento definido; siguen abiertos los faltantes de aceptación QA, cuotas de módulos aún no operativos y decisiones comerciales de la Fase 7.

## Facturación DIAN: cierre seguro mientras se elige proveedor — 27 de noviembre de 2026

- La auditoría de `dianInvoiceClient` encontró que la emisión se marcaba configurada con solo certificado, contraseña y NIT. Si faltaba URL/credencial del proveedor, intentaba un envío SOAP simplificado que el propio código declara no apto para producción.
- Se ajustó el cliente para exigir proveedor HTTPS, API key, ID/PIN de software y `DIAN_PROVIDER_ENABLED=true`; se retiró el fallback de envío directo no implementado. Las rutas de cita y tienda omiten el intento y registran claramente que no se emitió cuando no se cumple la configuración.
- Esto evita una falsa apariencia de disponibilidad y no integra ni selecciona un proveedor. La facturación SaaS sigue deshabilitada comercialmente. La emisión productiva requiere elegir proveedor, verificar su contrato real, validar facturas de prueba y luego habilitar la bandera explícitamente.
- Estado de este cambio: PR #203, CI `45951692340` SUCCESS; integrado en `main` como `cfcfa87` y desplegado por Railway. `/api/health` confirmó `OK`, PostgreSQL disponible, sin datos ficticios y 78 migraciones. La inspección segura de nombres de variables de Railway confirmó que producción no tiene proveedor DIAN ni bandera de emisión configurados; no se leyeron secretos. Prueba focalizada `dianInvoiceClient.test.js`: 12/12; sintaxis y `git diff --check` correctos. La emisión sigue apagada hasta validar proveedor, contrato y pruebas fiscales.

## Pruebas de recetas y alquileres — 27 de noviembre de 2026

- CI `45940586113` pasó PostgreSQL/RLS para recetas: MEMBER lee; ADMIN escribe; MEMBER no escribe. El test usa `FREE_TRIAL`, con restauración del plan del fixture.
- CI `45941216010` pasó PostgreSQL/RLS para alquileres: miembro aislado a sus registros; OWNER ve los del salón y finaliza; MEMBER no finaliza.
- PR #188 y PR #189 están integradas. Railway API, dashboard y cron figuran `SUCCESS`; el endpoint `/api/health` reportó commit `2ae222ae4847bd21e00ec1806c93f2d79d3ed894`, PostgreSQL disponible, 77 migraciones y sin datos simulados.
- Es evidencia de integración con PostgreSQL/RLS y fixtures temporales; no es un recorrido manual de todos los módulos con tenants QA reales.

## Aura B2B: aislamiento del prestador autenticado — 27 de noviembre de 2026

- La herramienta `get_provider_b2b_insights` recibía `providerId` desde los argumentos generados por el modelo y lo pasaba a la consulta de VALKYRIE. Un prompt manipulado podía solicitar agregados de citas de otro prestador.
- La herramienta ya no expone ese parámetro. El ejecutor exige rol de prestador/administración permitido, valida el ID autenticado de la sesión y consulta VALKYRIE solo con esa identidad; usuarios cliente se rechazan antes de consultar.
- La regresión verifica que se ignora un ID arbitrario suministrado por el modelo y que el rol cliente no alcanza el repositorio. Suites focalizadas: 19/19 pruebas aprobadas; CI del PR #205 SUCCESS.
- PR [#205](https://github.com/Diegoromerov/glowapp-firebase/pull/205), integrado a `main` como `0420198ce548ee215a6acee75a620a34aa991ec6`. Railway API, dashboard y cron terminaron `SUCCESS`; `/api/health` devolvió `OK`, commit `0420198`, PostgreSQL disponible, sin datos ficticios y 78 migraciones.
- Alcance en ese despliegue: la corrección de aislamiento no incorporaba medición de `AURA_QUERIES`; esa brecha se aborda en el cambio posterior documentado abajo. Los límites de planes no disponibles no se activaron.

## Consumo de Aura para negocio — verificado y desplegado — 27 de noviembre de 2026

- El endpoint de chat entrega al procesador el `businessProfileId` verificado del token, no el identificador numérico heredado. El servicio comprueba que el usuario siga siendo miembro activo del perfil seleccionado y lee su plan dentro del contexto RLS.
- `get_provider_b2b_insights` exige el entitlement `AURA_BUSINESS`; reserva una consulta en `usage_metrics` mediante transacción, bloqueo por perfil/período y UPSERT atómico. Si no hay perfil, membresía, entitlement o cuota, VALKYRIE no se ejecuta. La respuesta incluye límite, uso y saldo restante.
- Migración 207 añade `AURA_QUERIES` a la CHECK constraint que impedía guardar este contador. El catálogo y disponibilidad comercial no se modifican.
- PR [#207](https://github.com/Diegoromerov/glowapp-firebase/pull/207), commit `81b9ffbec39971b6a52833361bb9f0b8068b105c`, quedó integrado a `main`; Railway API, dashboard y cron terminaron SUCCESS. `/api/health` respondió `OK`, PostgreSQL disponible, modo `postgres`, commit `81b9ffb` y 79 migraciones. Los logs de inicio de producción confirman `[OK] 207_aura_business_usage_metric.sql`.
- PR [#208](https://github.com/Diegoromerov/glowapp-firebase/pull/208), commit de producción `e07e9d6ea5a7513fcf026a8af1e736d2df984e43`, añadió la prueba PostgreSQL/RLS de Aura a la lista explícita del workflow, corrigió la creación del fixture de membresía con contexto de tenant y limpió sus datos efímeros en CI. CI `45957368969` pasó; la integración cubre membresía, agotamiento concurrente del último cupo y rechazo Freemium sin consumo.
- Railway desplegó `e07e9d6` a API, dashboard y cron. El estado final del proyecto producción reportó los tres servicios `SUCCESS`, bases de datos y aplicaciones auxiliares saludables, sin cambios pendientes. No se modificaron cuotas ni se habilitaron planes no disponibles.
- Pruebas focalizadas locales: 32/32; el integration test se omitió localmente por no haber una base PostgreSQL configurada. El guard de migraciones pasó 7/7. La cobertura PostgreSQL/RLS del integration test se ejecutó en CI.
- Las métricas de WhatsApp, documentos electrónicos y sedes permanecen sin consumo. La aceptación UI con cuenta/tenant QA y cualquier activación de planes no disponibles también siguen pendientes.

## Evidencia de cuota y aceptación de consumo — 27 de noviembre de 2026

- PR #218 estandarizó la respuesta de exceso de cupo para equipo, recursos y solicitudes API, y la app proveedor presenta uso, límite y navegación a Facturación. Backend CI PostgreSQL/RLS 46035778354 y CI Flutter 46036046541 pasaron; Railway desplegó API, dashboard y ciclo de prueba, y Hosting live del prestador quedó verificado en 46037851403.
- PR #223 (e6b7cc1) corrigió el resumen de GET /api/saas/usage para contar el estado caution. La API productiva responde con totalFeatures=14; consulta autenticada de solo lectura al QA Salón Fase 2 comprobó ok=13, caution=1, warning=0, exceeded=0, con TEAM_SEATS en 2/3 (67 %). La suma coincide con el total. Esta aceptación comprueba el resumen de consumo y no equivale a crear una reserva o probar el agotamiento del cupo en producción.
- PR #225 alinea los umbrales de color de la interfaz a los estados del servidor: naranja desde 60 %, ámbar desde 80 % y rojo al 100 %. Fue integrada como 5305746; CI de análisis/pruebas y build web pasaron; Firebase Hosting live 46041815863 publicó el bundle y se verificó HTTP 200.
- La revisión confirmó que el catálogo productivo sigue en V4, con FREE_TRIAL, FREEMIUM y BASIC disponibles; GROWTH, PRO, ENTERPRISE y todos los add-ons observados permanecen no disponibles. No se habilitaron precios propuestos ni productos sin proveedor.

## Pruebas de aceptación todavía pendientes

La lectura del resumen del tenant QA está cerrada. Continúan pendientes una reserva controlada sin alterar datos reales, el downgrade de prueba limitado a tenant QA (el job en producción corre globalmente y no se invocó), y la llamada API autenticada con llave válida de un tenant QA. Estas verificaciones requieren un flujo aislado y no se deben inferir a partir de CI o de la salud del servicio.

## Lecturas del cumplimiento SaaS y aislamiento de tareas — 27 de noviembre de 2026

- La comprobación autenticada de producción detectó HTTP 500 en `GET /api/v1/business/summary` y `GET /api/v1/business/tasks`; PostgreSQL rechazó una inserción en `business_tasks` por RLS. `GET /business/templates` respondió 200.
- Causa en código: al leer un perfil sin tareas, `getTasksByProfileId` generaba automáticamente dos tareas; el `INSERT` omitía `tenant_id` y dependía del valor heredado `default`. Además, el resumen persistía su puntaje durante el GET.
- Corrección integrada en PR [#243](https://github.com/Diegoromerov/glowapp-firebase/pull/243), commit `b1742ed`; Backend CI `46059993550` pasó, incluidas pruebas de integración contra PostgreSQL real. La prueba focalizada `businessRatingDebugging.test.js` pasó 4/4.
- Railway producción desplegó API, panel y ciclo de prueba con estado `SUCCESS`; sin trabajo pendiente. Health reportó `OK`, PostgreSQL disponible, sin datos ficticios y commit `b1742ed`.
- Verificación autenticada de solo lectura en el salón QA 17: `/api/v1/business/summary` HTTP 200, `success=true`; `/api/v1/business/tasks` HTTP 200, 0 tareas. Esto confirma que un GET con lista vacía no intenta insertar tareas ni recibe rechazo de RLS. No se crearon ni modificaron tareas QA.
- La suite local `businessSystem.integration.test.js` no fue concluyente por limitación del arnés `pg-mem` en `saasContext` (consulta de membresías no soportada), que devolvió 503 antes de llegar a las rutas. CI con PostgreSQL real y la consulta autenticada productiva aportan la evidencia de aceptación.

## Sincronización de sedes al vencer la prueba — 27 de noviembre de 2026

- Revisión estática del job encontró que `updated_salons` solo cambiaba sedes cuyo `salones.plan_saas` aún figuraba como `FREE_TRIAL`/`FREE_TRIAL_LEGACY`. Si la copia heredada decía `BASIC` mientras el plan canónico del perfil era una prueba vencida, el perfil bajaba a Freemium pero la sede quedaba con el valor viejo.
- Se retiró el filtro: una vez que el perfil califica para expirar (y no tiene suscripción pagada activa), todas sus sedes se sincronizan a Freemium. El cálculo de elegibilidad y el bloqueo de tenants pagados no cambian.
- Se amplió `saasFreeTrialExpiration.integration.test.js` con una sede cuyo plan heredado es `BASIC`; debe quedar en Freemium junto con el perfil, sin afectar planes pagados o pruebas futuras. PR [#245](https://github.com/Diegoromerov/glowapp-firebase/pull/245) quedó en `main` como `cdd6a96`; Backend CI `46061253296` pasó, incluida la integración PostgreSQL.
- Railway confirmó API, panel y job diario en `SUCCESS`, sin trabajo pendiente. Health productivo respondió `OK`, commit `cdd6a96`, PostgreSQL disponible y sin datos ficticios. El job solo alterará sedes asociadas al perfil cuando este expire; no se cambió ningún tenant al desplegar.

## Plan mostrado en tablero de propietario y resumen de Aura — 27 de noviembre de 2026

- La auditoría de consistencia detectó que el endpoint `GET /api/v1/owner/salones` y la herramienta Aura `get_salon_operational_summary` mostraban `salones.plan_saas`, aunque la fuente canónica de autorización es `business_profiles.saas_plan`. Una copia heredada desactualizada podía enseñar un nivel distinto al activo.
- Ambos lectores ahora priorizan el plan del perfil si existe; solo salones históricos sin perfil usan el campo heredado. Si el perfil existe pero su plan está vacío, se aplica Freemium de forma conservadora.
- PR [#247](https://github.com/Diegoromerov/glowapp-firebase/pull/247) quedó integrada como `5712548`; Backend CI `46062417251` pasó, incluida la prueba PostgreSQL/RLS que compara una sede con plan canónico Freemium y copia heredada PRO. Aura tiene regresión unitaria para la consulta.
- Railway API, panel y job diario reportaron `SUCCESS`, sin trabajo pendiente; health productivo confirmó `OK`, PostgreSQL activo, sin datos ficticios y commit `5712548`. Lectura autenticada de `GET /api/owner/salones` en QA respondió HTTP 200 con una sede y el plan `FREE_TRIAL_LEGACY` que entrega el servicio en producción.

## Severidad de alertas de cuotas concurrentes — 27 de noviembre de 2026

- La regla existente considera `TEAM_SEATS`, `RESOURCES` y `SITES` en su capacidad exacta como aviso; solo un valor mayor al límite es exceso. Las cuotas mensuales acumuladas son críticas al alcanzar el 100 %.
- El backend y el color de la app ya respetaban esa regla, pero `UsageAlert.severity` clasificaba cualquier métrica al 100 % como crítica. Esto hacía que el tablero resaltara en rojo y contara como crítica una cuota concurrente completa que su propia regla clasifica como aviso.
- Se alineó la severidad en el modelo compartido `packages/glow_core/lib/src/models/saas/saas_models.dart`. Análisis estático de Flutter del archivo: sin problemas; no se ejecutaron pruebas automatizadas en esta revisión.
- PR [#275](https://github.com/Diegoromerov/glowapp-firebase/pull/275) quedó integrada en `main` como `61cde187`; CI de apps `46079266058` pasó (análisis/tests de `glow_core` y `glow_provider`). Workflow de publicación [46106930941](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46106930941) compiló y publicó el prestador en Firebase Hosting live. Las rutas `/`, `/flutter_bootstrap.js` y `/main.dart.js` respondieron HTTP 200; bootstrap y bundle tienen Last-Modified `2026-11-28 04:22:50 UTC`, y el bundle usa la API de producción. No cambia límites, accesos ni datos de tenants.

## Validación del período de historial de uso — 28 de noviembre de 2026

- `GET /api/saas/usage/history` aceptaba valores negativos para `months`; al interpolarlos como intervalo PostgreSQL, una petición como `months=-3` movía el corte al futuro y devolvía un historial vacío, en vez del rango predeterminado.
- El parámetro ahora acepta únicamente enteros positivos, limita el máximo a 12 meses y usa 6 meses ante valores ausentes, inválidos, cero o negativos. La interpolación sigue recibiendo solo un entero validado.
- `node --check backend/src/routes/saasUsageRoutes.js` y `git diff --check` pasaron. PR [#276](https://github.com/Diegoromerov/glowapp-firebase/pull/276) quedó integrada en `main` como `52e5425a`; Backend CI `46107489810` pasó incluidas pruebas PostgreSQL/RLS. Railway desplegó API, panel administrativo y ciclo de prueba; los nueve servicios están sanos, sin fallos ni trabajo pendiente. `/api/health` confirma HTTP 200, SHA `52e5425adf2fdce045bd33768f7a456d29a9a160`, PostgreSQL activo y sin datos fabricados. No se modificaron datos de tenants.

## Separar inventario en consignación de inventario SaaS — 28 de noviembre de 2026

- La ruta montada `/api/provider/inventory/consume` modifica `inventario_consignacion_prestador`, filtrado por el `provider_id` autenticado. No modifica el inventario del salón SaaS (`INVENTORY`) de `salonRoutes.js`, que tiene sus propias reglas de tenant, roles y entitlement.
- Se confirmó que esta ruta corresponde al inventario comercial en consignación y no debe consumir ni heredar cuotas SaaS del salón. El mensaje de éxito decía incorrectamente «inventario SaaS»; se corrigió para nombrar el inventario en consignación. También se ajustó el comentario del controlador y su log de error a la ruta realmente montada.
- `node --check backend/src/controllers/inventoryController.js` y `git diff --check` pasaron. PR [#278](https://github.com/Diegoromerov/glowapp-firebase/pull/278), Backend CI `46107963919` SUCCESS, quedó integrada en `main` como `7888894de2536128e75a0c5606497c84febb0715`.
- Railway desplegó API, panel y ciclo de prueba. La API quedó operativa con PostgreSQL y sin datos fabricados; no se modificaron cantidades ni registros de inventario.
- Se cierra este hallazgo de agregación. La aceptación QA autenticada y la cobertura integral de rutas, roles y entitlements siguen pendientes en el punto 9; Fase 7 continúa abierta.

## Lectura y borrado de alertas heredadas — 28 de noviembre de 2026

- La configuración de alertas se conserva en `business_profiles.metadata`; aunque crear alertas está deshabilitado (HTTP 501), podían existir reglas heredadas con una URL de webhook. Los endpoints GET y DELETE permitían leerlas o cambiarlas a cualquier miembro activo.
- Ambos endpoints ahora requieren `ADMIN` como mínimo (OWNER/ADMIN). La interfaz obtiene alertas visuales del resumen de cuotas y no depende de la lectura de estas reglas heredadas.
- PR [#279](https://github.com/Diegoromerov/glowapp-firebase/pull/279), CI `46108428979`, y PR [#280](https://github.com/Diegoromerov/glowapp-firebase/pull/280), CI `46108744437`, pasaron Backend CI, incluidas verificaciones PostgreSQL/RLS. Se integraron como `869991f` y `ffeaf9c` respectivamente.
- Railway desplegó ambos cambios. La verificación final conjunta con la siguiente corrección confirmó producción saludable, API con PostgreSQL, nueve servicios sin fallos ni trabajo pendiente. No se leyeron ni alteraron metadatos de tenants.

## Lecturas de facturación solo para OWNER — 28 de noviembre de 2026

- El resumen de facturación, facturas y comprobantes PDF incluyen información fiscal y pagos; los métodos de pago revelan al menos tipo, marca y últimos cuatro dígitos. Las rutas GET solo comprobaban membresía activa, mientras que los cambios de facturación ya exigían OWNER.
- Los endpoints de resumen, listado/detalle/PDF de facturas y medios de pago ahora requieren OWNER.
- PR [#281](https://github.com/Diegoromerov/glowapp-firebase/pull/281), Backend CI `46109062431`, quedó integrada como `aaedef36921b372987bee3d6dd250ca3c8d9718d`.
- Railway y `/api/health` verificaron el despliegue: nueve servicios saludables, sin trabajo pendiente, PostgreSQL disponible y sin datos fabricados. No se accedió a datos de facturación de tenants durante el despliegue.

## Revisión del alta de sedes — 28 de noviembre de 2026

- La cuota `SITES` cuenta sedes reales vinculadas a `business_profile_id`. La revisión de rutas y controladores confirma que el alta de onboarding crea una sede inicial de forma idempotente; no hay un endpoint de altas adicionales que eluda el flujo de negocio.
- Por tanto, no se encontró una ruta de creación que permita superar la cuota. La gestión multi-sede sigue sin estar construida y su oferta/activación requiere aprobación comercial; el medidor no equivale a una capacidad de crear sedes.
- Esto mantiene abierto el pendiente multi-sede del punto 5 y no autoriza nuevas sedes ni cambios a tenants productivos.

## Avisos de uso no descartables — 28 de noviembre de 2026

- Los avisos de Uso y Métricas se calculan en el cliente desde el consumo y los límites. El botón «Descartar» solo los quitaba del estado local: no guardaba una preferencia y reaparecían al recargar.
- Se eliminó ese control y se aclaró en la pantalla que son avisos automáticos del período. También se retiró el método local de descarte sin efecto persistente.
- PR [#284](https://github.com/Diegoromerov/glowapp-firebase/pull/284) quedó integrada en `main` como `2472b324a23a4110afa97340fb496056a2669ae4`. Analyze & Tests de `glow_core` y `glow_provider`, build web y Deploy glow_provider terminaron `SUCCESS` en el workflow [46113702549](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46113702549).
- Smoke live del proveedor: `/`, `flutter_bootstrap.js` y `main.dart.js` respondieron HTTP 200; el bundle contiene el aviso automático y el código ya no contiene el control «Descartar» ni `dismissAlert`. `/api/health` reportó el mismo commit, PostgreSQL activo y sin datos fabricados.
- No se alteraron métricas, cuotas ni datos de tenants. Fase 7 continúa abierta por las aceptaciones QA y decisiones comerciales restantes.

## Control de acceso a métricas de uso — 28 de noviembre de 2026

- Se consultaron `GET /api/saas/usage` y `GET /api/saas/usage/history` en producción con audiencia `provider`, sin credenciales. Ambos devolvieron HTTP **401 `UNAUTHORIZED`**, como corresponde para datos por tenant.
- La comparación de métricas autenticada del plan requiere una sesión QA autorizada. La sesión de GlowApp Proveedor estaba minimizada y no se leyó ni cambió su autenticación; por ello este smoke solo acredita el rechazo anónimo, no la paridad de cifras entre UI y API.
- No hubo escrituras, cambios de cuota ni datos de uso expuestos. El despliegue live del aviso automático ya está acreditado arriba; continúa pendiente la lectura autenticada de aceptación.

