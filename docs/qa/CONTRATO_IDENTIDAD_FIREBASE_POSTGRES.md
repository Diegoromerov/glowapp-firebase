# Decision de arquitectura: Firebase Auth y usuario de negocio en PostgreSQL

- Estado: decision tecnica para implementar primero en QA; no implementada en esta tarea.
- Alcance: Subfase 2.1, tarea 6. Fecha: 2 de diciembre de 2026.
- Sistemas: Firebase Auth, API GlowApp, PostgreSQL y Firestore QA.

## Decision

Firebase Auth autentica a la persona y aporta un UID externo. PostgreSQL conserva la identidad de negocio canonica: `usuarios.id` (INTEGER), email, `rol`, estado activo, onboarding, consentimientos y `tenant_id`. El API verifica Firebase ID tokens con Firebase Admin y despues emite el JWT de API existente basado en `usuarios.id`. Los endpoints y relaciones de negocio siguen usando el ID numerico interno; nunca se sustituye por Firebase UID.

Roles y permisos se resuelven desde PostgreSQL. No se autoriza con `role`, `tenant_id`, `usuarios.id`, `businessProfileId` ni datos de cliente, perfil Firestore o claims Firebase. Los claims Firebase prueban identidad/atributos verificados, no privilegios de negocio. La desactivacion de `usuarios.is_active` debe seguir invalidando la resolucion de identidad y el intercambio por JWT API.

## Vinculo persistente

La implementacion creara una tabla aditiva propuesta `usuario_auth_identities`, separada de `usuarios.auth_provider/provider_id`:

| Campo | Regla |
|---|---|
| `user_id` | FK a `usuarios(id)`; preserva relaciones de negocio. |
| `provider` | Identificador controlado por servidor; inicialmente `FIREBASE`. |
| `issuer` / `project_id` | Emisor/proyecto permitido por ambiente; QA y produccion separados. |
| `subject` | Firebase UID verificado, almacenado como texto; no es `usuarios.id`. |
| `email_snapshot`, `email_verified` | Atributos verificados para conciliacion/auditoria, nunca clave para enlazar. |
| `created_at`, `last_authenticated_at`, `revoked_at` | Ciclo de vida auditable; sin tokens ni secretos. |

Restriccion unica `(issuer, subject)`; indice por `user_id`. Identidades revocadas no se reasignan automaticamente. El esquema actual de `usuarios` admite un solo `(auth_provider, provider_id)` y un enum acotado; la tabla separada soporta varios proveedores y evita cambiar esa compatibilidad.

## Flujos definidos

### Inicio de sesion

1. El cliente envia el Firebase ID token al endpoint de intercambio, no UID/rol/tenant como autoridad.
2. El API verifica firma, `iss`, `aud`/proyecto, expiracion y estado/revocacion conforme a politica Firebase Admin. Rechaza tokens malformados, de otro proyecto o usuario deshabilitado; nunca registra tokens/refresh tokens/claves.
3. Busca `(issuer, subject)`. Si no hay vinculo, no asocia por email y requiere alta elegible o vinculacion explicita.
4. Resuelve usuario activo, rol y tenant desde PostgreSQL, conservando `app_usuario_identidad` y el contexto transaccional RLS; emite el JWT API compatible.

### Alta nueva

Aceptacion explicita y versionada de terminos. Fila `usuarios`, vinculo y evidencia de consentimiento se escriben transaccionalmente. Se preservan tenant de plataforma, onboarding, roles permitidos, invitacion/referido y controles antifraude actuales. Efectos secundarios (XP/invitaciones) son idempotentes. Firebase Auth y Postgres no comparten transaccion: reintentos por `(issuer, subject)` deben reparar altas incompletas sin duplicar usuarios, consentimientos, invitaciones ni recompensas. No borrar automaticamente una cuenta Firebase como compensacion.

### Vinculacion/migracion existente

Email coincidente, aun con `email_verified=true`, no fusiona cuentas. El usuario prueba control de la cuenta GlowApp y autenticacion reciente de la identidad Firebase que enlaza. Una transaccion confirma que el UID no pertenezca a otro usuario y registra auditoria. Conflictos tienen respuesta publica generica. Migrar LOCAL a Firebase conserva `usuarios.id`, tenant, rol, onboarding, reservas, pagos, consentimientos y referidos. No se vincula una cuenta personal/real durante QA sin solicitud especifica.

### Firestore

En QA, `users/{uid}` usa UID Firebase como clave y contiene solo el perfil minimo bajo reglas de propietario y correo verificado. Firestore no es el registro de usuarios de negocio ni fuente para rol/tenant. No se escriben permisos empresariales desde datos del cliente. La API sigue siendo la via de negocio hasta que cada uso directo Firestore tenga contrato y reglas propios.

## Conflictos

| Situacion | Comportamiento requerido |
|---|---|
| UID asociado, usuario activo | Intercambio de token y JWT con el `usuarios.id` asociado. |
| UID nuevo, email no conflictivo | Alta elegible con terminos, rol/tenant y reintento idempotente. |
| UID nuevo, email ya existe | No fusionar; pedir autenticacion/vinculacion explicita sin enumerar cuentas. |
| UID asociado a otra fila | Rechazar y auditar; nunca mover el vinculo automaticamente. |
| Cuenta negocio inactiva | Rechazar aunque Firebase autentique. |
| Token de proyecto incorrecto | Rechazar antes de consultar/crear vinculos. |
| Altas concurrentes | Constraints unicas y transaccion dejan maximo un usuario/vinculo. |
| Cambio de email Firebase | Actualizar solo instantanea verificada; no cambia usuario/tenant/rol. |
| Revocacion/logout | Mantener blacklist/expiracion API y politica de verificacion Firebase; Postgres inactivo sigue bloqueando acceso. |

## Compatibilidad

- Sin cambios a `usuarios.id`, FKs, `tenant_id`, roles, datos existentes o formato actual del JWT.
- Login LOCAL y proveedores actuales continúan durante la transicion. Esta decision no cambia OAuth existente.
- No reutilizar `app_oauth_upsert_usuario` de migracion 125 para Firebase: busca por email y puede reemplazar `auth_provider/provider_id`. El controlador OAuth tambien contiene enlaces por email; hardening de dichos flujos debe ser una correccion de codigo separada.
- La implementacion requiere migracion aditiva, acceso protegido compatible con RLS, verificador Firebase Admin, endpoint de intercambio/vinculacion y pruebas de concurrencia/compatibilidad. Primero QA, proyectos/audiencias separados; produccion solo tras tareas 7-17 y gate de release.
- Esta tarea no agrega dependencia Flutter, tabla/columna, usuario Firebase, clave, regla ni despliegue. Sin mutaciones a Firebase/Postgres.

## Revision de seguridad red-team

| Control | Decision / requisito |
|---|---|
| Autoridad | UID no es autoridad hasta validar token y proyecto; no aceptar UID arbitrario del body. |
| Privilegios | Rol/tenant de PostgreSQL y membresia activa; fallo cerrado; no claims/profile fields. |
| Confusion de IDs | Separar Firebase UID textual de PK numerica; conservar FKs/API actuales. |
| Account takeover | Email no enlaza; autenticar ambas cuentas recientemente para vincular. |
| Carrera/reintento | Unicidad externa, transaccion e idempotencia; probar concurrencia. |
| Tenant | Resolver en backend y fijar RLS por conexion/transaccion; nunca aceptar tenant cliente. |
| Inactividad | Mantener `app_usuario_identidad` y rechazar usuario negocio inactivo. |
| PII/secrets | No registrar tokens/llaves; minimizar y limitar retencion de instantaneas email. |
| Firestore | Perfil no eleva privilegios; reglas UID, email verificado, esquema cerrado y rol no privilegiado. |

### Hallazgo existente que requiere seguimiento

OAuth actual busca por email y puede reemplazar `auth_provider/provider_id`. Es un riesgo de politica de vinculacion que antecede a Firebase. La nueva via no reutilizara este flujo. Antes de habilitar Firebase para produccion, una tarea de codigo separada debe decidir/corregir la politica y agregar regresiones para usuarios activos/inactivos, proveedores existentes y tenant. Este registro solo documenta el hallazgo.

## Cierre

La tarea 6 queda **COMPLETADA** como contrato/decision tecnica para QA; implementacion y validacion corresponden a las tareas 7 en adelante. No autoriza alta o vinculacion de cuenta, despliegue ni cambio de autenticacion en produccion.
