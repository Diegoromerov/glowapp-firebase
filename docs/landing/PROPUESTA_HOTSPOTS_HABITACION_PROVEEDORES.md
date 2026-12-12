# Propuesta de hotspots y fichas — habitación de proveedores

**Fecha:** 4 de diciembre de 2026  
**Estado:** propuesta de experiencia y contenido; no implementada en la web.  
**Alcance:** imagen 360 de la habitación de proveedores compartida por el usuario. La panorámica es visualmente 2:1 (1774 × 887 px); las posiciones de abajo son referencias para ubicar hotspots en el plano desplegado, no coordenadas definitivas del visor.

## Recomendación de experiencia

Usar **tres hotspots principales y uno opcional**. Los puntos deben sentirse vinculados a elementos del salón, y abrir fichas compactas; no colocar paneles grandes permanentemente encima del panorama. En móvil, abrir la ficha como panel inferior y conservar visible el elemento que la activó. Evitar animaciones constantes: un anillo discreto y una señal al primer ingreso son suficientes.

## Ubicaciones y mensajes propuestos

Coordenadas expresadas como porcentaje del ancho y alto de la imagen original. El centro de cada objeto puede variar si se modifica el encuadre final.

| Prioridad | Punto visual | Posición aproximada (x, y) | Ficha sugerida | Mensaje que puede mostrarse |
|---|---|---:|---|---|
| 1 | Mesa de recepción/consulta, lado izquierdo | 24%, 61% | **Perfil y mapa** | “Presenta tu negocio para que las personas puedan encontrarlo en el mapa.” |
| 2 | Silla de tratamiento, centro-derecha | 58%, 60% | **Servicios y reservas** | “Muestra los servicios que ofreces y facilita que tus clientes reserven en línea.” |
| 3 | Carrito auxiliar del centro | 48%, 73% | **Agenda del salón** | “Revisa y organiza las citas desde la agenda de GlowApp.” |
| 4 · opcional | Estantes de productos, junto a la ventana | 42%, 44% | **Equipo e inventario** | “Explora herramientas de operación; las funciones disponibles dependen del plan.” |

**Ajuste de contenido recomendado:** la ficha del hotspot de la silla y la del carrito se pueden unir si la navegación empieza a sentirse repetitiva: una sola ficha “Servicios, reservas y agenda” conectada a la silla. Mantendría el cuarto hotspot oculto tras una exploración adicional o como elemento opcional; inventario y módulos avanzados son menos universales que la visibilidad y las reservas.

El rótulo “Servicios y reservas” depende de que el flujo real de perfil permita mostrar esos servicios públicamente en el contexto de reserva. Confirmar esa pantalla antes de convertirlo en promesa exacta. No usar “más clientes garantizados”, “más ingresos” ni cifras de conversión: el repositorio no aporta evidencia de esos resultados.

## Qué tiene mayor valor comercial según el repositorio

1. **Visibilidad local del negocio.** `MAP_VISIBILITY` (“Presencia en el mapa”) existe en el catálogo backend y está asignado incluso a Freemium. Es el mensaje más inclusivo para proveedores nuevos.
2. **Reservas en línea.** `ONLINE_BOOKING` está incluido en todos los niveles del catálogo actual, aunque sus límites declarados varían. Es un beneficio entendible y cercano al uso cotidiano.
3. **Gestión de agenda/equipo y operación.** La plataforma contempla gestión de equipo, caja, inventario, recursos y reportes, pero la disponibilidad y los límites varían según plan y hay una auditoría comercial abierta. Resumirlo con “herramientas según plan”; no presentarlo como una sola capacidad incluida universalmente.
4. **Funciones avanzadas.** Analítica avanzada, marca personalizada, Aura, WhatsApp, fidelización, facturación electrónica y operación multi-sede requieren copy cuidadoso. Parte está limitada por plan; otra parte aparece como propuesta, está incompleta o tiene decisiones comerciales/técnicas abiertas.

### Fuentes inspeccionadas

- `backend/src/config/saasCatalog.js`: catálogo declarativo de planes, capacidades y cuotas (incluye `MAP_VISIBILITY`, `ONLINE_BOOKING`, `TEAM_MANAGEMENT`, `INVENTORY`, `RESOURCES` y otras capacidades).
- `docs/fases/FASE_7_PAQUETES_Y_LANZAMIENTO.md`: línea base y brechas comerciales observadas; la fase se mantiene abierta.
- `docs/fases/FASE_7_PROPUESTA_COMERCIAL_V3.md`: propuesta de seis niveles, complementos y precios, expresamente pendiente de validación; no usar como oferta aprobada.
- `docs/fases/FASE_7_PENDIENTES_POR_RESOLVER.md`: confirma que precios/condiciones V3 no deben tratarse como contratables y que faltan validaciones de capacidades, cobros y cuotas.

**Importante:** hay diferencias entre la documentación de Fase 7 y algunos valores/estados del catálogo actual. Por eso este concepto omite precios, cantidades de reservas y comparaciones por plan. Antes de poner dichos datos en fichas comerciales, reconciliar catálogo backend, checkout, app del proveedor y documentación vigente.

## Reglas visuales para el prototipo

- Mostrar como máximo tres puntos encendidos a la vez; el cuarto puede permanecer discreto.
- Ubicar cada anillo encima del objeto, pero abrir la ficha hacia el espacio libre cercano. No tapar el rostro/elemento focal, los rótulos del panorama ni otra puerta.
- En escritorio: ficha flotante de una columna, aproximadamente 300–360 px de ancho; cerrar con botón visible y tecla Escape.
- En móvil: hotspot táctil de al menos 44 × 44 px y ficha inferior que no cubra el punto elegido más de lo necesario.
- Mantener los textos en una o dos frases y un solo enlace/CTA, por ejemplo “Ver cómo funciona”. No reproducir tablas completas de planes dentro del recorrido.
- Exponer una alternativa accesible con índice/lista de las mismas fichas, para navegación por teclado y lectores de pantalla.

## Mockups

### Hotspots sobre la panorámica

![Propuesta de ubicación de hotspots en la habitación](mockups/hotspots-proveedores.png)

Los marcadores y las líneas son orientación visual generada; revisar sus anclajes en el visor 360 real, porque el visor puede usar coordenadas angulares en lugar de píxeles.

### Estilo de las fichas de contenido

![Mockup visual de tres fichas comerciales](mockups/fichas-proveedores.png)

El contenido del mockup es una dirección visual; la frase de operación incorpora la condición “según plan”. Las fichas no muestran precios ni resultados garantizados.

## Siguiente paso sugerido

Probar primero tres hotspots —mapa, reservas y servicios— con texto breve. Validar en computador y teléfono que abren/cierra sin tapar el punto de interés. Agregar la ficha de herramientas solo si el recorrido sigue simple y el alcance por plan ya se puede explicar de forma coherente.

