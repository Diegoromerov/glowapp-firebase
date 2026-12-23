// backend/src/services/auraToolExecutor.js
const atenaAgent = require('./agents/atenaAgent');
const hermesAgent = require('./agents/hermesAgent');
const chronosAgent = require('./agents/chronosAgent');
const hestiaAgent = require('./agents/hestiaAgent');
const valkyrieAgent = require('./agents/valkyrieAgent');
const { searchBeautyKnowledge } = require('./ragService');
const { checkConsent, logAccess } = require('./consentService');
const businessDiagnosticService = require('./businessDiagnosticService');
const businessWorkflowService = require('./businessWorkflowService');
const businessRequirementService = require('./businessRequirementService');
const businessRepository = require('../repositories/businessRepository');
const { KNOWLEDGE_CATEGORIES } = require('../config/knowledgeCategories');
const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { consumeAuraBusinessQuery, withBusinessComplianceRead } = require('./usageMeteringService');

function businessComplianceAccessError(access) {
  if (access.reason === 'Feature not included in plan') {
    return {
      error: 'business_compliance_entitlement_required',
      message: 'El plan actual no incluye las herramientas de cumplimiento del negocio.',
      required: 'COMPLIANCE',
      currentPlan: access.plan,
    };
  }
  if (access.reason === 'Role cannot read business profile') {
    return { error: 'business_profile_read_forbidden', message: 'Tu rol no puede consultar el expediente del negocio.' };
  }
  if (access.reason === 'Active membership required') {
    return { error: 'active_membership_required', message: 'No tienes una membresía activa en el salón seleccionado.' };
  }
  return { error: 'business_compliance_context_required', message: 'Selecciona un salón activo y vuelve a intentarlo.' };
}

/**
 * Etiquetas REALES del enum `estado_cita` de PostgreSQL.
 * Comparar contra un valor que no exista en el enum aborta la consulta completa con
 * `invalid input value for enum estado_cita: "FINALIZADA"`, aunque ese valor solo
 * aparezca dentro de un CASE WHEN. Por eso todas las comparaciones usan
 * `estado::text IN (...)` y estas listas.
 */
const ESTADOS_CITA = {
  ejecutadas: ['COMPLETADA', 'FINALIZADA_PRESTADOR'],
  confirmadas: ['CONFIRMADA', 'EN_PROGRESO'],
  pendientes: ['PENDIENTE_PAGO', 'ESPERANDO_OTP', 'CHECKIN_REALIZADO'],
  canceladas: ['CANCELADA'],
};

/** Lista de labels lista para un `IN (...)` de SQL. */
const sqlIn = (labels) => `(${labels.map((l) => `'${l}'`).join(', ')})`;

/**
 * Definicón de JSON Schemas de las herramientas (Tool Definitions) para DeepSeek / Gemini Function Calling
 */
const AURA_TOOLS_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'query_user_biometric_profile',
      description: 'Invoca a ATENA para obtener el perfil biométrico del usuario (diagnóstico facial, manos, subtono de piel y paleta de colorimetría).',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'number', description: 'ID numérico del usuario' }
        },
        required: ['userId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_nearby_services',
      description: 'Invoca a HERMES para buscar servicios y prestadores de belleza cercanos a la ubicación geográfica usando PostGIS.',
      parameters: {
        type: 'object',
        properties: {
          latitude: { type: 'number', description: 'Latitud (ej. 4.6097 en Bogotá)' },
          longitude: { type: 'number', description: 'Longitud (ej. -74.0817 en Bogotá)' },
          category: { type: 'string', description: 'Categoría opcional (ej. Uñas, Cabello, Piel, Cejas)' },
          maxDistanceKm: { type: 'number', description: 'Radio máximo en kilómetros (por defecto 5)' }
        },
        required: ['latitude', 'longitude']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'check_provider_availability',
      description: 'Invoca a HERMES para verificar la disponibilidad de agenda de un prestador evitando colisiones.',
      parameters: {
        type: 'object',
        properties: {
          providerId: { type: 'number', description: 'ID del prestador' },
          serviceId: { type: 'string', description: 'ID o UUID del servicio' },
          date: { type: 'string', description: 'Fecha sugerida en formato YYYY-MM-DD' }
        },
        required: ['providerId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'evaluate_user_rebooking',
      description: 'Invoca a CHRONOS para evaluar si el usuario tiene tratamientos que vencieron o requieren agendamiento de mantenimiento.',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'number', description: 'ID numérico del usuario' }
        },
        required: ['userId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'recommend_glowstore_products',
      description: 'Invoca a HESTIA para recomendar productos de la tienda GlowStore compatibles con la piel o necesidad del usuario.',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'number', description: 'ID opcional del usuario para personalización' },
          queryText: { type: 'string', description: 'Término de búsqueda de producto' },
          category: { type: 'string', description: 'Categoría del producto (ej. Piel, Uñas, Cabello)' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_provider_b2b_insights',
      description: 'Invoca a VALKYRIE para generar inteligencia de negocios del prestador autenticado: ocupación de horas muertas y descuentos dinámicos.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_beauty_knowledge_rag',
      description: 'Busca información técnica sobre rutinas cosméticas, ingredientes, compatibilidad de piel y cuidado en casa en la base de conocimiento.',
      parameters: {
        type: 'object',
        properties: {
          queryText: { type: 'string', description: 'Consulta del usuario sobre rutina o producto' },
          category: {
            type: 'string',
            description: 'Categoría del conocimiento. Usar SOLO uno de estos valores; omitir el campo si ninguno aplica.',
            enum: KNOWLEDGE_CATEGORIES,
          }
        },
        required: ['queryText']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'trigger_ui_redirection',
      description: 'Genera una redirección visual en la aplicación Flutter al Módulo de Ideas o herramientas específicas de visajismo.',
      parameters: {
        type: 'object',
        properties: {
          moduleKey: {
            type: 'string',
            enum: ['nails-classic', 'skin-tone', 'hair-diagnostic', 'skin-texture', 'eyebrow-visagism', 'nails-style'],
            description: 'Clave del módulo gráfico al cual redirigir'
          }
        },
        required: ['moduleKey']
      }
    }
  },
  // ── BUSINESS READ-ONLY TOOLS (GOAL 05 — PHASE E) ──
  {
    type: 'function',
    function: {
      name: 'get_business_profile_summary',
      description: 'Consulta de solo lectura del resumen de expediente, puntaje de cumplimiento normativo y tareas para el prestador autenticado.',
      parameters: {
        type: 'object',
        properties: {
          providerId: { type: 'string', description: 'ID del prestador autenticado (extraído de JWT)' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_business_tasks',
      description: 'Consulta de solo lectura del listado de tareas de formalización, bioseguridad y SST para el negocio del prestador.',
      parameters: {
        type: 'object',
        properties: {
          providerId: { type: 'string', description: 'ID del prestador' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_regulatory_knowledge_rag',
      description: 'Busca regulaciones sanitarias, laborales, bioseguridad (RH1) y decretos aplicables a establecimientos de belleza en Colombia.',
      parameters: {
        type: 'object',
        properties: {
          queryText: { type: 'string', description: 'Consulta sobre normatividad (ej. concepto sanitario, manual bioseguridad)' },
          jurisdiction: { type: 'string', description: 'Jurisdicción opcional (NATIONAL, MUNICIPAL)' }
        },
        required: ['queryText']
      }
    }
  },
  // ── PROVIDER & SALON AGGREGATIONS & OPERATIONAL TOOLS ──
  {
    type: 'function',
    function: {
      name: 'get_provider_appointments',
      description: 'Consulta citas y reservas del prestador o salón autenticado. Devuelve el total EXACTO en base, el desglose por estado y una muestra de las citas; para responder cuántas hay, usa totalAppointments (la lista es parcial).',
      parameters: {
        type: 'object',
        properties: {
          timeRange: {
            type: 'string',
            enum: ['all', 'today', 'this_week', 'this_month', 'upcoming'],
            description: 'Rango temporal a consultar (por defecto this_month)'
          },
          status: {
            type: 'string',
            enum: ['all', 'pending', 'confirmed', 'completed', 'cancelled'],
            description: 'Filtro por estado de la cita'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_provider_financial_metrics',
      description: 'Calcula métricas financieras y facturación del prestador o salón autenticado (ingresos brutos, netos, desglose de IVA y comisiones) para un rango como este mes.',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: ['this_month', 'last_month', 'this_week', 'all_time'],
            description: 'Periodo de cálculo financiero (por defecto this_month)'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_operational_summary',
      description: 'Obtiene el resumen operacional de la sede o salón administrado por el usuario (número de profesionales/miembros en equipo, citas globales e información del salón).',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  // ── AURA CO-PILOT SALÓN: consultas completas del salón (lectura) ─────────
  {
    type: 'function',
    function: {
      name: 'get_salon_overview',
      description: 'Resumen completo del salón del usuario: perfil (nombre, dirección, ciudad, teléfono, plan), equipo con nombres y servicios, catálogo (total de servicios activos), citas de hoy/semana/mes, caja de hoy/mes y estado del inventario. Úsala como primera consulta cuando pregunten en general por el salón, su estado o parámetros.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_workers',
      description: 'Lista los trabajadores/miembros ACTIVOS del salón con su user_id, nombre, rol/sub_rol, porcentaje de comisión y los servicios que cada uno presta. Úsala para preguntas sobre trabajadores, equipo, empleados, quién hace qué servicio o comisiones.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_services',
      description: 'Lista el catálogo de servicios ACTIVOS del salón: id, nombre, precio en pesos, duración en minutos, categoría y profesionales que lo prestan.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_agenda',
      description: 'Devuelve las citas del salón en un periodo, con fecha y hora en hora Colombia, servicio, cliente, profesional, estado, pago y monto. Filtra por profesional si se indica professional_name.',
      parameters: {
        type: 'object',
        properties: {
          period: { type: 'string', enum: ['hoy', 'manana', 'ayer', 'semana', 'mes'], description: 'Periodo en hora Colombia. "manana" = día siguiente. Por defecto hoy.' },
          professional_name: { type: 'string', description: 'Nombre del profesional para filtrar sus citas (opcional).' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_cash',
      description: 'Resumen de caja del salón en un periodo: ingresos, egresos, neto, número de movimientos y últimos movimientos con fecha (hora Colombia), tipo, concepto, monto y método de pago.',
      parameters: {
        type: 'object',
        properties: {
          period: { type: 'string', enum: ['hoy', 'ayer', 'semana', 'mes', 'mes_pasado'], description: 'Periodo en hora Colombia. Por defecto hoy.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_inventory',
      description: 'Inventario del salón: total de productos activos, cuántos tienen stock bajo o agotado y el detalle de los que están bajos/agotados.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_clients',
      description: 'Clientes del salón de los últimos 6 meses: total, recurrentes, activos, inactivos y el top de clientes por número de citas.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_plan',
      description: 'Plan SaaS contratado del salón: nombre, precio mensual, límites (miembros, sedes, consultas Aura, etc.) y uso actual.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_salon_payouts',
      description: 'Liquidaciones y comisiones del salón en el periodo de liquidación vigente: por trabajador bruto, comisión, adelantos pendientes, neto y si ya fue liquidado.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_salon_action',
      description: 'Propone una acción de escritura sobre el salón para que el usuario la confirme (NO se ejecuta hasta confirmar). Pasa los campos PLANOS al mismo nivel que action (NO uses un objeto parameters). agendar_cita: action="agendar_cita", worker_name (ej. "Sonia"), service_name (ej. "Manicure tradicional"), fecha ("YYYY-MM-DD"), hora ("HH:MM" hora Colombia), client_name opcional. caja_movimiento: action="caja_movimiento", tipo ("INGRESO"|"GASTO"), concepto, monto, metodo_pago, descripcion opcional. adelanto: action="adelanto", worker_name, monto, metodo_pago. walk_in: action="walk_in", worker_name, service_name, metodo_pago.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['agendar_cita', 'caja_movimiento', 'adelanto', 'walk_in'] },
          worker_name: { type: 'string', description: 'Nombre del profesional o trabajador (ej. "Sonia").' },
          worker_user_id: { type: 'number', description: 'ID del trabajador si se conoce (opcional).' },
          service_name: { type: 'string', description: 'Nombre exacto del servicio del catálogo (ej. "Manicure tradicional").' },
          service_id: { type: 'string', description: 'ID del servicio si se conoce (opcional).' },
          fecha: { type: 'string', description: 'Fecha de la cita en formato YYYY-MM-DD (hora Colombia). Solo agendar_cita.' },
          hora: { type: 'string', description: 'Hora de la cita en formato HH:MM de 24 horas (hora Colombia). Solo agendar_cita.' },
          client_name: { type: 'string', description: 'Nombre del cliente (opcional).' },
          client_phone: { type: 'string', description: 'Teléfono del cliente (opcional).' },
          notes: { type: 'string', description: 'Notas de la cita (opcional).' },
          tipo: { type: 'string', enum: ['INGRESO', 'GASTO'], description: 'Solo caja_movimiento: tipo de movimiento.' },
          concepto: { type: 'string', description: 'Concepto de caja (SERVICIO, PRODUCTO, INSUMO, OTRO...).' },
          monto: { type: 'number', description: 'Monto en pesos colombianos.' },
          metodo_pago: { type: 'string', enum: ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA'] },
          descripcion: { type: 'string', description: 'Descripción para caja o adelanto (opcional).' }
        },
        required: ['action']
      }
    }
  }
];

/**
 * Orquesta y ejecuta las herramientas delegando en Agentes y Servicios de GlowApp
 */
async function executeAuraTool(toolName, args, userId, userRole = 'provider', tenantId = null) {
  console.log(`🛠️ [AURA Orchestration] Ejecutando herramienta: ${toolName}, Args:`, args);

  // Verificación de consentimiento para herramientas biométricas
  const BIOMETRIC_TOOLS = ['query_user_biometric_profile'];
  const BIOMETRIC_SENSITIVE_TOOLS = ['query_user_biometric_profile', 'recommend_glowstore_products'];

  if (BIOMETRIC_SENSITIVE_TOOLS.includes(toolName)) {
    const targetUserId = args.userId || userId;
    if (String(targetUserId) !== String(userId)) {
      return { 
        error: 'ownership_required', 
        message: 'No tienes permisos para acceder a los datos biométricos de otro usuario.' 
      };
    }
  }

  if (BIOMETRIC_TOOLS.includes(toolName)) {
    const targetUserId = args.userId || userId;
    const consent = await checkConsent(targetUserId, 'all_biometric');
    
    if (!consent.granted) {
      await logAccess({
        userId: targetUserId,
        accessedBy: 'ATENA',
        accessType: 'attempt_biometric_profile',
        ip: null,
        details: { toolName, requiredConsent: 'all_biometric' }
      });
      
      return { 
        error: 'consent_required', 
        message: 'No tienes consentimiento biométrico activo. Por favor otórgalo en Configuración > Privacidad > Datos Biométricos.' 
      };
    }

    await logAccess({
      userId: targetUserId,
      accessedBy: 'ATENA',
      accessType: 'read_biometric_profile',
      ip: null,
      details: { toolName }
    });
  }

  try {
    switch (toolName) {
      case 'query_user_biometric_profile': {
        const targetUserId = args.userId || userId;
        return await atenaAgent.getBiometricDiagnosis(targetUserId);
      }

      case 'search_nearby_services': {
        return await hermesAgent.findNearbyServices({
          latitude: args.latitude,
          longitude: args.longitude,
          category: args.category,
          maxDistanceKm: args.maxDistanceKm
        });
      }

      case 'check_provider_availability': {
        return await hermesAgent.checkAvailability({
          providerId: args.providerId,
          serviceId: args.serviceId,
          date: args.date
        });
      }

      case 'evaluate_user_rebooking': {
        const targetUserId = args.userId || userId;
        return await chronosAgent.evaluateUserRebooking(targetUserId);
      }

      case 'recommend_glowstore_products': {
        return await hestiaAgent.recommendProducts({
          userId: args.userId || userId,
          queryText: args.queryText,
          category: args.category
        });
      }

      case 'get_provider_b2b_insights': {
        const allowedRoles = new Set(['PRESTADOR', 'SALON', 'ADMIN_SALON', 'PROVIDER', 'OWNER', 'ADMIN', 'MANAGER']);
        if (!allowedRoles.has(String(userRole || '').trim().toUpperCase())) {
          return {
            error: 'provider_role_required',
            message: 'Esta herramienta está disponible únicamente para cuentas de prestador o administración del salón.'
          };
        }
        const authenticatedProviderId = parseInt(userId, 10);
        if (!Number.isSafeInteger(authenticatedProviderId) || authenticatedProviderId < 1) {
          return { error: 'invalid_authenticated_user', message: 'No se pudo validar la cuenta del prestador.' };
        }
        let usage;
        try {
          usage = await consumeAuraBusinessQuery({ tenantId, userId: authenticatedProviderId });
        } catch (error) {
          console.error('[AURA] No se pudo validar la cuota de Aura para negocio:', error.message);
          return { error: 'aura_quota_validation_failed', message: 'No se pudo validar el acceso a Aura para negocio. Inténtalo de nuevo.' };
        }
        if (!usage.allowed) {
          if (usage.reason === 'Quota exceeded') {
            return {
              error: 'aura_quota_exceeded',
              message: 'Se alcanzó el límite mensual de consultas de Aura para negocio.',
              limit: usage.limit,
              current: usage.current,
              remaining: 0,
            };
          }
          if (usage.reason === 'Feature not included in plan') {
            return {
              error: 'aura_entitlement_required',
              message: 'El plan actual no incluye Aura para negocio.',
              required: 'AURA_BUSINESS',
              currentPlan: usage.plan,
            };
          }
          return {
            error: 'aura_saas_context_required',
            message: 'Selecciona un salón activo con acceso a Aura para negocio.',
          };
        }
        const insight = await valkyrieAgent.getProviderInsights({
          // `args.providerId` viene del modelo y nunca puede elegir el dueño de
          // las métricas; la consulta se limita a la identidad autenticada.
          providerId: authenticatedProviderId
        });
        return {
          ...insight,
          usage: {
            feature: 'AURA_QUERIES',
            limit: usage.limit,
            current: usage.current,
            remaining: usage.remaining,
          },
        };
      }

      case 'search_beauty_knowledge_rag': {
        // ragService lee la categoría en `filters.category` y la valida contra el
        // vocabulario canónico (config/knowledgeCategories): si el valor no existe en el
        // corpus NO se filtra (fail-open) y queda registrado en la traza, en vez de
        // devolver 0 chunks en silencio. El enum del tool ya expone los valores válidos.
        // tenantId se propaga para el aislamiento multi-tenant.
        const results = await searchBeautyKnowledge(args.queryText, {
          filters: args.category ? { category: args.category } : {},
          tenantId
        });
        return { status: 'success', knowledge: results };
      }

      case 'trigger_ui_redirection': {
        return {
          status: 'success',
          redirectionTag: `Redirección Módulo Ideas: ${args.moduleKey}`
        };
      }

      // ── BUSINESS READ-ONLY TOOLS EXECUTION ──
      case 'get_business_profile_summary': {
        const access = await withBusinessComplianceRead({
          tenantId, userId,
          read: () => businessDiagnosticService.getProfileSummary(String(userId), tenantId),
        });
        if (!access.allowed) return businessComplianceAccessError(access);
        const summary = access.data;
        if (!summary) {
          return { status: 'not_found', message: 'No se encontró expediente de negocio para este usuario.' };
        }
        return { status: 'success', summary };
      }

      case 'get_business_tasks': {
        const access = await withBusinessComplianceRead({
          tenantId, userId,
          read: () => businessWorkflowService.getTasksForProvider(String(userId), tenantId),
        });
        if (!access.allowed) return businessComplianceAccessError(access);
        const tasks = access.data;
        return { status: 'success', tasksCount: tasks.length, tasks };
      }

      case 'search_regulatory_knowledge_rag': {
        // ATENCIÓN (auditoría 2026-09-22): el corpus canónico de `beauty_knowledge_embeddings`
        // NO contiene documentos regulatorios (0 chunks con 'business'/'resolucion'/'formalizacion';
        // 2 con 'invima'), así que esta búsqueda devuelve vacío por FALTA DE DATOS, no por el
        // filtro. El filtro `domain` ya no apunta a una clave inexistente
        // (`metadata->>'domain'` no existe en ningún chunk): ahora compara contra la categoría
        // canónica y `metadata->'applicable_modules'`. Cargar el corpus regulatorio es una
        // decisión de datos pendiente (PLAN_MEJORA_RAG.md, Fase 4).
        const results = await searchBeautyKnowledge(args.queryText, {
          filters: { domain: 'BUSINESS', jurisdiction: args.jurisdiction },
          tenantId
        });
        return { status: 'success', domain: 'REGULATORY', knowledge: results };
      }

      // ── OPERATIONAL & FINANCIAL TOOLS (PRESTADOR / SALÓN) ──
      case 'get_provider_appointments': {
        const parsedUserId = parseInt(userId, 10);
        if (isNaN(parsedUserId)) {
          return { status: 'error', message: 'Identificador de usuario inválido.' };
        }

        const timeRange = args.timeRange || 'this_month';
        const statusFilter = args.status || 'all';

        // Los rangos se calculan en hora civil de Colombia (UTC-5). Antes se
        // comparaba contra CURRENT_DATE (sesión en Etc/UTC): después de las 19:00
        // hora Colombia "hoy" ya era otro día en UTC y las citas se contaban mal.
        const local = "(b.scheduled_at AT TIME ZONE 'America/Bogota')";
        const hoyCol = "(now() AT TIME ZONE 'America/Bogota')::date";
        let dateCondition = '';
        if (timeRange === 'today') {
          dateCondition = `AND (${local})::date = ${hoyCol}`;
        } else if (timeRange === 'this_week') {
          dateCondition = `AND ${local} >= date_trunc('week', now() AT TIME ZONE 'America/Bogota') AND ${local} < date_trunc('week', now() AT TIME ZONE 'America/Bogota') + INTERVAL '1 week'`;
        } else if (timeRange === 'this_month') {
          dateCondition = `AND ${local} >= date_trunc('month', now() AT TIME ZONE 'America/Bogota') AND ${local} < date_trunc('month', now() AT TIME ZONE 'America/Bogota') + INTERVAL '1 month'`;
        } else if (timeRange === 'upcoming') {
          dateCondition = "AND b.scheduled_at >= NOW()";
        }

        let statusCondition = '';
        if (statusFilter === 'pending') {
          statusCondition = `AND estado::text IN ${sqlIn([...ESTADOS_CITA.pendientes, ...ESTADOS_CITA.confirmadas])}`;
        } else if (statusFilter === 'confirmed') {
          statusCondition = `AND estado::text IN ${sqlIn(ESTADOS_CITA.confirmadas)}`;
        } else if (statusFilter === 'completed') {
          statusCondition = `AND estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)}`;
        } else if (statusFilter === 'cancelled') {
          statusCondition = `AND estado::text IN ${sqlIn(ESTADOS_CITA.canceladas)}`;
        }

        // Filtro compartido por el conteo y la muestra: si divergen, el total miente.
        const scopeCondition = `(b.provider_id = $1 OR b.business_profile_id = (
            SELECT id::text FROM business_profiles WHERE provider_id = $1 LIMIT 1
          ))
          ${dateCondition}
          ${statusCondition}`;

        // Conteo EXACTO en base. Antes se contaban las filas devueltas con LIMIT 50,
        // así que un mes con más de 50 citas se reportaba como "50" sin avisar.
        const countQuery = `
          SELECT b.estado, count(*)::int AS total
          FROM bookings b
          WHERE ${scopeCondition}
          GROUP BY b.estado;
        `;
        const countRes = await pool.query(countQuery, [parsedUserId]);

        const countsByStatus = {};
        let totalAppointments = 0;
        for (const row of countRes.rows || []) {
          const estado = row.estado || 'DESCONOCIDO';
          const n = Number(row.total) || 0;
          countsByStatus[estado] = n;
          totalAppointments += n;
        }

        // Muestra acotada solo para dar contexto (cliente, servicio, fecha).
        const PREVIEW_LIMIT = 20;
        const previewQuery = `
          SELECT 
            b.id,
            b.scheduled_at,
            to_char(b.scheduled_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS fecha_colombia,
            b.estado,
            b.valor_bruto,
            b.pago_neto_prestador,
            b.service_address,
            u.nombre as client_name,
            s.name as service_name
          FROM bookings b
          LEFT JOIN usuarios u ON u.id = b.client_id
          LEFT JOIN services s ON s.id = b.service_id
          WHERE ${scopeCondition}
          ORDER BY b.scheduled_at ASC
          LIMIT ${PREVIEW_LIMIT};
        `;
        const previewRes = await pool.query(previewQuery, [parsedUserId]);
        const appointments = previewRes.rows || [];

        return {
          status: 'success',
          timeRange,
          filterStatus: statusFilter,
          totalAppointments,
          breakdownByStatus: countsByStatus,
          previewLimit: PREVIEW_LIMIT,
          previewReturned: appointments.length,
          truncated: totalAppointments > appointments.length,
          countingNote: 'totalAppointments y breakdownByStatus son el conteo exacto en base. La lista appointments es una muestra; NO la cuentes para responder cuántas citas hay. Las horas de las citas están en hora Colombia (UTC-5) en fechaColombia.',
          appointments: appointments.map(apt => ({
            id: apt.id,
            fecha: apt.scheduled_at,
            fechaColombia: apt.fecha_colombia,
            estado: apt.estado,
            cliente: apt.client_name || 'Cliente GlowApp',
            servicio: apt.service_name || 'Servicio de Belleza',
            monto: apt.valor_bruto,
            direccion: apt.service_address
          }))
        };
      }

      case 'get_provider_financial_metrics': {
        const parsedUserId = parseInt(userId, 10);
        if (isNaN(parsedUserId)) {
          return { status: 'error', message: 'Identificador de usuario inválido.' };
        }

        const period = args.period || 'this_month';
        // Igual que en citas: los periodos se calculan en hora Colombia (UTC-5),
        // no en la zona de la sesión de la base (Etc/UTC).
        const local = "(scheduled_at AT TIME ZONE 'America/Bogota')";
        let dateCondition = `AND ${local} >= date_trunc('month', now() AT TIME ZONE 'America/Bogota') AND ${local} < date_trunc('month', now() AT TIME ZONE 'America/Bogota') + INTERVAL '1 month'`;

        if (period === 'last_month') {
          dateCondition = `AND ${local} >= date_trunc('month', now() AT TIME ZONE 'America/Bogota') - INTERVAL '1 month' AND ${local} < date_trunc('month', now() AT TIME ZONE 'America/Bogota')`;
        } else if (period === 'this_week') {
          dateCondition = `AND ${local} >= date_trunc('week', now() AT TIME ZONE 'America/Bogota') AND ${local} < date_trunc('week', now() AT TIME ZONE 'America/Bogota') + INTERVAL '1 week'`;
        } else if (period === 'all_time') {
          dateCondition = "";
        }

        const query = `
          SELECT 
            COUNT(id) as total_citas,
            COALESCE(SUM(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)} THEN valor_bruto ELSE 0 END), 0) as facturacion_bruta,
            COALESCE(SUM(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.confirmadas)} THEN valor_bruto ELSE 0 END), 0) as facturacion_confirmada,
            COALESCE(SUM(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)} THEN pago_neto_prestador ELSE 0 END), 0) as ingreso_neto_prestador,
            COALESCE(SUM(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)} THEN subtotal_base ELSE 0 END), 0) as total_subtotal_base,
            COALESCE(SUM(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)} THEN iva_valor ELSE 0 END), 0) as total_iva_recaudado,
            COUNT(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.ejecutadas)} THEN 1 END) as citas_ejecutadas,
            COUNT(CASE WHEN estado::text IN ${sqlIn(ESTADOS_CITA.canceladas)} THEN 1 END) as citas_canceladas,
            COUNT(CASE WHEN estado::text IN ${sqlIn([...ESTADOS_CITA.pendientes, ...ESTADOS_CITA.confirmadas])} THEN 1 END) as citas_pendientes
          FROM bookings
          WHERE (provider_id = $1 OR business_profile_id = (
            SELECT id::text FROM business_profiles WHERE provider_id = $1 LIMIT 1
          ))
          ${dateCondition};
        `;

        const res = await pool.query(query, [parsedUserId]);
        const metrics = res.rows?.[0] || {};

        return {
          status: 'success',
          period,
          facturacion_bruta: parseFloat(metrics.facturacion_bruta || 0),
          facturacion_confirmada: parseFloat(metrics.facturacion_confirmada || 0),
          ingreso_neto_prestador: parseFloat(metrics.ingreso_neto_prestador || 0),
          subtotal_base: parseFloat(metrics.total_subtotal_base || 0),
          iva_recaudado: parseFloat(metrics.total_iva_recaudado || 0),
          resumen_citas: {
            total: parseInt(metrics.total_citas || 0, 10),
            ejecutadas: parseInt(metrics.citas_ejecutadas || 0, 10),
            pendientes: parseInt(metrics.citas_pendientes || 0, 10),
            canceladas: parseInt(metrics.citas_canceladas || 0, 10)
          }
        };
      }

      case 'get_salon_operational_summary': {
        const parsedUserId = parseInt(userId, 10);
        if (isNaN(parsedUserId)) {
          return { status: 'error', message: 'Identificador de usuario inválido.' };
        }

        const salonQuery = `
          SELECT 
            s.id,
            s.nombre_salon,
            s.direccion,
            s.ciudad,
            CASE WHEN bp.id IS NOT NULL THEN COALESCE(bp.saas_plan, 'FREEMIUM')
                 ELSE COALESCE(s.plan_saas, 'FREEMIUM') END AS plan_saas,
            (SELECT COUNT(*) FROM memberships m
             WHERE m.business_profile_id = s.business_profile_id AND m.status = 'ACTIVE') as total_profesionales,
            (SELECT COUNT(*) FROM bookings b WHERE b.provider_id IN (
               SELECT m2.user_id FROM memberships m2
                WHERE m2.business_profile_id = s.business_profile_id AND m2.status = 'ACTIVE'
             ) AND b.scheduled_at >= DATE_TRUNC('month', CURRENT_DATE)) as total_citas_mes
          FROM salones s
          LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
          WHERE s.id_dueno = $1
          LIMIT 1;
        `;

        const res = await pool.query(salonQuery, [parsedUserId]);
        if (!res.rows || res.rows.length === 0) {
          return {
            status: 'not_found',
            message: 'No se encontró un salón o sede registrado para este usuario administrador.'
          };
        }

        const salon = res.rows[0];
        return {
          status: 'success',
          salon: {
            id: salon.id,
            nombre: salon.nombre_salon,
            direccion: salon.direccion,
            ciudad: salon.ciudad,
            plan: salon.plan_saas,
            equipo_profesionales: parseInt(salon.total_profesionales || 0, 10),
            citas_este_mes: parseInt(salon.total_citas_mes || 0, 10)
          }
        };
      }

      // ── AURA CO-PILOT SALÓN: lecturas completas y propuestas de acción ────
      case 'get_salon_overview':
      case 'get_salon_workers':
      case 'get_salon_services':
      case 'get_salon_agenda':
      case 'get_salon_cash':
      case 'get_salon_inventory':
      case 'get_salon_clients':
      case 'get_salon_plan':
      case 'get_salon_payouts': {
        const salonData = require('./salonDataService');
        const salonAction = require('./salonActionService');
        return await runAsSystem({ pool, systemPool }, async (client) => {
          const ctx = await salonData.contextoSalon(client, { businessProfileId: tenantId, userId });
          if (!ctx) return { status: 'not_found', message: 'No encontré un salón activo para tu usuario.' };
          const rol = ctx.subRol;
          const esAdmin = ['DUEÑO', 'ADMINISTRADOR'].includes(rol);
          const esGestion = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'].includes(rol);
          const sinPermiso = (que) => ({ status: 'forbidden', message: `Tu rol (${rol || 'sin rol'}) no puede consultar ${que}.` });

          if (toolName === 'get_salon_overview') {
            const resumen = await salonData.resumenSalon(client, ctx);
            return { status: 'success', ...resumen };
          }
          if (toolName === 'get_salon_workers') {
            const trabajadores = await salonData.obtenerTrabajadores(client, ctx);
            return { status: 'success', salon_id: ctx.salonId, total: trabajadores.length, trabajadores };
          }
          if (toolName === 'get_salon_services') {
            const servicios = await salonData.obtenerServicios(client, ctx);
            return { status: 'success', total: servicios.length, servicios };
          }
          if (toolName === 'get_salon_agenda') {
            const period = args.period || args.periodo || 'hoy';
            let providerId = null;
            if (['EMPLEADO', 'PRESTADOR_INDEPENDIENTE'].includes(rol)) providerId = ctx.userId;
            if (args.professional_name) {
              const w = await salonAction.buscarTrabajador(client, ctx, { workerNombre: args.professional_name });
              if (!w) return { status: 'not_found', message: `No encontré al profesional "${args.professional_name}" en el equipo activo del salón.` };
              providerId = w.user_id;
            }
            const agenda = await salonData.obtenerAgenda(client, ctx, period, { providerId });
            return { status: 'success', ...agenda };
          }
          if (toolName === 'get_salon_cash') {
            if (!esGestion) return sinPermiso('la caja del salón');
            const caja = await salonData.obtenerCaja(client, ctx, args.period || args.periodo || 'hoy');
            return { status: 'success', ...caja };
          }
          if (toolName === 'get_salon_inventory') {
            if (!esGestion) return sinPermiso('el inventario del salón');
            const inv = await salonData.obtenerInventario(client, ctx);
            return {
              status: 'success',
              total_items: inv.total,
              stock_bajo: inv.bajos,
              agotados: inv.agotados,
              productos_bajos: inv.items_bajos,
            };
          }
          if (toolName === 'get_salon_clients') {
            if (!esGestion) return sinPermiso('los clientes del salón');
            const clientes = await salonData.obtenerClientes(client, ctx);
            return { status: 'success', ...clientes };
          }
          if (toolName === 'get_salon_plan') {
            if (!esAdmin) return sinPermiso('el plan del salón');
            const plan = await salonData.obtenerPlan(client, ctx);
            return { status: 'success', ...plan };
          }
          if (toolName === 'get_salon_payouts') {
            if (!esAdmin) return sinPermiso('las liquidaciones del salón');
            const salonWorkersController = require('../controllers/salonWorkersController');
            const body = await salonData.obtenerLiquidaciones(
              ctx,
              { user: { id: ctx.userId }, salonMembership: { sub_rol: rol, role: ctx.role } },
              salonWorkersController.getLiquidaciones
            );
            if (body && body.error) return { status: 'error', message: body.error };
            const workers = (body.workers || []).map((w) => ({
              nombre: w.nombre,
              servicios: w.servicios,
              bruto: w.bruto,
              comision: w.comision,
              comision_porcentaje: w.comision_porcentaje,
              adelantos_pendientes: w.adelantos_pendientes,
              neto: w.neto,
              ya_liquidado: w.ya_liquidado === true,
            }));
            return { status: 'success', periodo: body.periodo || null, totales: body.totales || null, workers };
          }
          return { status: 'error', message: 'Herramienta no implementada.' };
        });
      }

      case 'propose_salon_action': {
        const salonData = require('./salonDataService');
        const salonAction = require('./salonActionService');
        return await runAsSystem({ pool, systemPool }, async (client) => {
          const ctx = await salonData.contextoSalon(client, { businessProfileId: tenantId, userId });
          if (!ctx) return { status: 'not_found', message: 'No encontré un salón activo para tu usuario.' };
          if (!ctx.membership) return { status: 'forbidden', message: 'Tu usuario no tiene una membresía activa en este salón.' };
          // Acepta parámetros planos (esquema actual del tool) o el objeto
          // `parameters` (compatibilidad con versiones anteriores). DeepSeek no
          // llamaba bien el tool con el objeto anidado y respondía texto plano.
          const planos = {};
          for (const k of [
            'worker_name', 'worker_user_id', 'worker_id', 'provider_id', 'service_name', 'service_id',
            'fecha', 'hora', 'client_name', 'client_phone', 'notes', 'tipo', 'concepto', 'monto',
            'metodo_pago', 'descripcion',
          ]) {
            if (args[k] !== undefined && args[k] !== null && args[k] !== '') planos[k] = args[k];
          }
          const parametros = { ...(args.parameters || args.parametros || {}), ...planos };
          const prop = await salonAction.proponerAccion(client, ctx, {
            userId: ctx.userId,
            subRol: ctx.subRol,
            accion: args.action || args.accion,
            parametros,
          });
          if (prop.error) return { status: 'error', message: prop.error };
          return {
            status: 'propuesta',
            token: prop.token,
            accion: prop.accion,
            titulo: prop.titulo,
            resumen: prop.resumen,
            instrucciones: `Presenta al usuario el resumen de la propuesta y pídele confirmar con el botón del chat. Al final de tu respuesta agrega EXACTAMENTE y en su propia línea el marcador [[AURA_PROPUESTA:${prop.token}]]. No escribas el token en el texto.`,
          };
        });
      }

      default:
        return { error: `Herramienta desconocida o no autorizada: ${toolName}` };
    }
  } catch (error) {
    console.error(`❌ Error ejecutando herramienta AURA (${toolName}):`, error.message);
    return { error: `Error interno al ejecutar la herramienta ${toolName}: ${error.message}` };
  }
}

module.exports = {
  AURA_TOOLS_DEFINITIONS,
  executeAuraTool
};
