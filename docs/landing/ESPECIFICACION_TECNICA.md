# Especificación técnica actual — GlowApp Landing

**Fecha de verificación:** 3 de diciembre de 2026  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Rama:** `feat/landing`  
**Commit inspeccionado:** `b47e6ce` (`fix(landing): preserve full video framing on mobile`)

Este documento describe el estado que está en el código y la infraestructura comprobados durante esta revisión. Las ideas que aún no están implementadas aparecen como pendientes, no como funcionalidades disponibles.

## 1. Repositorio y componentes

La landing vive dentro del monorepo `glowapp-firebase`; no tiene un repositorio Git separado. El remoto `origin` apunta a `https://github.com/Diegoromerov/glowapp-firebase.git`. La referencia remota `feat/landing` coincide con el commit local inspeccionado.

- `landing/`: aplicación web vanilla JS y servidor Node.js.
- `backend/`: API compartida, incluida la ruta pública de captura de leads.
- `backend/migrations/201_landing_leads.sql`: definición de la tabla PostgreSQL para leads.
- `docs/landing/`: documentación técnica de esta landing; este archivo es el baseline actual.
- `outputs/`: artefactos locales de trabajo sin seguimiento por Git; no son parte del despliegue.

En el checkout había archivos `.bak`, `landing/node_modules/` y `outputs/` sin seguimiento. No forman parte del commit indicado y no se incluyen en esta especificación como código desplegado.

## 2. Aplicación web

La landing es HTML, CSS y JavaScript vanilla, sin framework de frontend ni bundler. El proceso Node.js en `landing/server.js` usa `node:http`, sirve `landing/public/`, escucha en `PORT` o `8080` y expone `/healthz`. También sirve `/landing.config.json`, `robots.txt` y `sitemap.xml`; aplica CSP y otros encabezados HTTP.

| Ruta | Responsabilidad |
|---|---|
| `landing/server.js` | Servidor estático, health check, configuración runtime y encabezados de seguridad. |
| `landing/landing.config.json` | URLs de API por entorno, bucket y rutas de video, botones, privacidad, Turnstile público y analítica. |
| `landing/public/index.html` | Pantalla de video, preloader, botones y formulario de interés. |
| `landing/public/app.js` | Inicialización, reproducción y precarga de videos, navegación al fallback, Turnstile y envío de leads. |
| `landing/public/styles.css` | Diseño adaptable y capas visuales. |
| `landing/public/images/video3-mobile-backdrop.webp` | Fondo borroso liviano para el encuadre del video final en pantallas pequeñas. |
| `landing/package.json` | `npm start` inicia `node server.js`; `npm test` ejecuta pruebas Node. Playwright está declarado como dependencia de desarrollo. |

## 3. Experiencia activa y videos

La configuración actual define tres objetos en `landing.config.json`: `intro.mp4`, `transition.mp4` y `video3.mp4`, guardados en el bucket `glow-web-b39a6.firebasestorage.app`. El navegador los reproduce como medios nativos desde Firebase Storage; el servidor no proxyfica ni guarda copias de los MP4.

1. Al abrir la landing, se muestra un preloader mientras se carga `intro.mp4`. El intro está silenciado, en bucle y usa `playsinline`.
2. Cuando el intro llega a `canplay`, se quita el preloader, se activa **Interactivo** y se inicia la precarga de `transition.mp4`.
3. Al tocar **Interactivo**, la transición comienza en respuesta directa a la acción del usuario y con audio. El intro se mantiene visible hasta que la transición empieza, para evitar un cuadro negro.
4. El video final se precarga cuando hay suficiente transición disponible o cuando esta comienza. Al terminar la transición, se intenta iniciar `video3.mp4` con audio.
5. Si el navegador móvil no permite arrancar el video final con sonido sin otra acción del usuario, queda disponible el control **Toca para continuar con sonido**.
6. **Estático** abandona los videos y muestra el contenido alternativo y botones para cliente, profesional y salón.

En móvil, el video final usa `object-fit: contain` y un fondo borroso (`video3-mobile-backdrop.webp`) para conservar el encuadre completo. El intro y los otros estados no tienen una fuente de video móvil independiente.

**No implementado:** selección automática de un archivo vertical como `video3-movil.mp4` en móviles. La configuración activa solo tiene `video3.mp4`. Tampoco están implementados el recorrido 360, los hotspots en objetos, las pantallas holográficas ni los menús de habitaciones; se discutieron como opciones futuras.

## 4. Configuración y secretos

`landing/landing.config.json` versiona configuración no secreta y valores separados por entorno. La API key de Firebase se deja vacía en el archivo fuente: `/landing.config.json` la completa en ejecución desde `LANDING_FIREBASE_API_KEY`. El cliente usa esa key pública para construir la URL de descarga del objeto Storage.

El sitio key de Turnstile es configuración pública del cliente. El secreto de Turnstile no debe incluirse en archivos web: la verificación la hace el backend mediante `TURNSTILE_SECRET`. `LANDING_IP_HASH_SALT` también pertenece al backend para generar el hash HMAC de la IP. No se imprimen ni documentan valores de variables de entorno en este archivo.

La configuración de analítica versionada tiene dominio Plausible y Measurement ID de GA4 vacíos, y `autoInit` desactivado. Por lo tanto, el repositorio no activa analítica automáticamente con esos valores.

## 5. Despliegue de staging

El servicio comprobado es **Railway `glowapp-landing-staging`**, dentro del proyecto `glowapp`, ambiente `staging`. URL: [glowapp-landing-staging-staging.up.railway.app](https://glowapp-landing-staging-staging.up.railway.app). Escucha por el puerto 8080 y el health check es `/healthz`.

La configuración efectiva consultada en Railway tiene Root Directory vacío, builder Nixpacks, comando de build `echo 'static site - no build needed'` y comando de inicio `node server.js`. El servicio ha sido desplegado desde CLI con el contexto de `landing` (`railway up --path-as-root landing` ejecutado desde la raíz del monorepo); el servicio no está conectado a un flujo de auto deploy desde GitHub. La configuración de `landing/railway.json` está versionada, pero los valores efectivos del servicio Railway son la referencia de ejecución.

En la última consulta de infraestructura registrada, el deployment del servicio tenía estado **SUCCESS** y no había cambios pendientes. Este documento no ejecuta un nuevo despliegue ni afirma que este archivo de documentación ya esté publicado.

## 6. Recorrido y persistencia de datos

### Videos y configuración

- **Videos:** Firebase Storage, bucket `glow-web-b39a6.firebasestorage.app`, objetos `intro.mp4`, `transition.mp4` y `video3.mp4`.
- **Configuración fuente:** `landing/landing.config.json` en GitHub.
- **Configuración servida:** endpoint `/landing.config.json` del servidor Railway; la API key se añade en runtime desde la variable de entorno, sin escribirse al repositorio.
- **Archivos de la web:** `landing/public/` en GitHub y en el snapshot del servicio Railway.

### Leads

El formulario no escribe directamente en Firebase, Firestore ni Storage. El recorrido es:

```mermaid
flowchart LR
  B[ navegador / formulario ] -->|POST /api/public/leads| A[ API staging en Railway ]
  A --> T[ verificación Cloudflare Turnstile ]
  A -->|publicPool y DATABASE_URL| P[(PostgreSQL de Railway)]
  P --> L[ tabla landing_leads ]
  B -->|reproduce MP4| F[(Firebase Storage)]
```

La API está implementada en `backend/src/routes/public/leads.js`, montada desde `backend/index.js`; el pool está en `backend/src/config/publicPool.js`. El destino de datos es la base PostgreSQL accesible mediante `DATABASE_URL`; el esquema y política de inserción de la landing están en `backend/migrations/201_landing_leads.sql`.

El contrato recoge rol (`client`, `professional` o `salon`), nombre, correo o WhatsApp, ciudad, barrio cuando aplica, nombre de negocio para salón, código de referencia opcional, consentimiento y versión, token Turnstile, honeypot y UTM opcional. La ruta valida y normaliza los campos; aplica límites de 5 solicitudes por minuto y 20 por hora por IP; verifica Turnstile; guarda un HMAC de la IP, no la IP en claro en la columna correspondiente; y evita duplicados por `(role, contact_normalized)`. Si faltan variables o servicios requeridos, responde temporalmente no disponible. Respuestas documentadas por la ruta: 202, 400, 429 y 503.

El contrato y los archivos de `backend/` se describen para documentar el flujo: no fueron modificados como parte de esta especificación.

## 7. Estado de archivos de trabajo y documentación previa

Hay una carpeta local `outputs/` con medios derivados, capturas y material extraído del archivo de habitaciones. Está fuera del seguimiento Git y fuera del despliegue; no es una fuente de verdad para la aplicación. El video vertical alternativo generado durante pruebas es un candidato local que no se usa en el sitio. Los originales aportados por el usuario permanecen en sus ubicaciones de descarga.

`landing/README.md` conserva una fotografía anterior del estado de la landing: menciona un HEAD previo, un despliegue anterior y un flujo de video más sencillo. Para el estado actual, usar este documento junto con el código en `landing/` y el deployment activo de Railway. Mantener el README como antecedente hasta actualizarlo expresamente.

## 8. Límites de esta especificación

Esta revisión documenta archivos y configuración de servicio accesibles en el checkout y los datos de infraestructura verificados; no expone valores secretos. No se hicieron commit, push ni deploy. El baseline de código es el commit indicado al inicio; esta especificación es un archivo nuevo local, pendiente de revisión e incorporación al control de versiones.
