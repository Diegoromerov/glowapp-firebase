// frontend/lib/screens/salon/salon_shell.dart
// E-03 (D-GL-027) — shell del SaaS de salón.
//
// POR QUÉ EXISTE
// El salón no tenía contenedor: su dashboard vivía en `/salon` con cuatro tabs
// propias (Resumen, Equipo, Servicios, Ajustes) y cada módulo nuevo inventaba su
// entrada. El plan pedía cinco destinos estables y una sola puerta.
//
// DECISIONES QUE MANDA D-GL-027
//  · Sin GoRouter: se reutiliza el `routes:` de `main.dart`. El shell es un
//    widget, no una migración de router.
//  · Caja, Inventario y Analytics NO se construyen aquí (E-05/E-06 y Aura): se
//    muestran como módulos no disponibles, sin cifras inventadas.
//  · Nada de datos falsos: cada tab pinta lo que devuelve la API o su error.
//
// El dashboard previo (SalonDashboardScreen) se conserva accesible en
// `/salon/resumen` desde la pestaña «Más», para no perder Resumen/Ajustes.

import 'package:glow_core/glow_core.dart' show mensajeHumano;
import 'package:flutter/material.dart';

import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/design/icons/glow_icon.dart';
import 'package:glow_core/services/api_service.dart';
import 'package:glow_core/services/active_salon_service.dart';
import 'package:glow_core/services/auth_service.dart';
import 'package:glow_core/services/saas_api_service.dart';
import 'package:glow_core/widgets/provider_services_screen.dart';
import 'package:glow_core/widgets/locked_feature_card.dart';

import '../../config/feature_flags.dart';
import '../store/store_screen.dart';
import '../provider/business_intelligence_screen.dart';
import '../../widgets/aura_bar.dart';
import '../../widgets/glass_surface.dart';
import 'caja_screen.dart';
import 'inventario_screen.dart';
import 'recursos_screen.dart';
import 'salon_loyalty_screen.dart';
import 'salon_service_professionals_screen.dart';
import 'whatsapp_settings_screen.dart';
import '../saas/team_management_screen.dart';

class SalonShell extends StatefulWidget {
  /// Pestaña inicial (0 = Agenda). Útil para deep-links internos.
  final int initialIndex;

  /// Cuando es `false` ninguna pestaña pide datos. Es el punto de entrada de
  /// los widget tests: sin esto, montar el shell dispara HTTP real.
  final bool cargarDatos;

  /// Capacidades del plan. Si es null se leen de `/api/salon/my-salon`
  /// (E-04). Se puede inyectar para probar el bloqueo por plan sin red.
  final List<String>? entitlements;

  /// Plan vigente, sólo para el texto de la tarjeta de bloqueo.
  final String plan;

  /// Elegibilidad de mapa del salón; inyectable para previews y pruebas.
  final bool? canShowOnMap;

  const SalonShell({
    super.key,
    this.initialIndex = 0,
    this.cargarDatos = true,
    this.entitlements,
    this.plan = 'FREEMIUM',
    this.canShowOnMap,
  });

  @override
  State<SalonShell> createState() => _SalonShellState();
}

class _SalonShellState extends State<SalonShell> {
  late int _index;
  late bool _cargarDatos;
  late List<String> _entitlements;
  late String _plan;
  int? _salonId;
  bool? _canShowOnMap;
  bool? _mapLocationEnabled;
  bool? _mapLocationPublic;
  bool _tenantReady = false;
  bool _tenantLoading = true;
  String? _tenantError;

  /// Construcción perezosa y recordada: no se instancia una pestaña hasta que
  /// se visita, y una vez construida conserva su estado (no hay `IndexedStack`
  /// global porque eso construiría todas —y sus peticiones— de golpe).
  /// 6 destinos: Agenda, Caja, Equipo, GlowShop, Inteligencia y Más.
  final List<Widget?> _construidas = List<Widget?>.filled(6, null);

  static const _destinos = <_Destino>[
    _Destino('Agenda', Icons.calendar_month_outlined, Icons.calendar_month),
    _Destino('Caja', Icons.point_of_sale_outlined, Icons.point_of_sale),
    _Destino('Equipo', Icons.groups_outlined, Icons.groups),
    _Destino('GlowShop', Icons.storefront_outlined, Icons.storefront),
    _Destino('Inteligencia', Icons.psychology_outlined, Icons.psychology),
    _Destino('Más', Icons.more_horiz, Icons.more_horiz),
  ];

  @override
  void initState() {
    super.initState();
    _index = widget.initialIndex.clamp(0, _destinos.length - 1);
    _cargarDatos = widget.cargarDatos;
    _entitlements = widget.entitlements ?? const <String>[];
    _plan = widget.plan;
    _canShowOnMap = widget.canShowOnMap;
    _tenantReady = widget.entitlements != null || !widget.cargarDatos;
    if (widget.entitlements == null && widget.cargarDatos) {
      _cargarPlan();
    }
  }

  /// E-04 (D-GL-027): las capacidades del plan viajan con el salón. Se leen una
  /// sola vez para todo el shell; si la lectura falla, el módulo queda bloqueado
  /// y el backend sigue siendo la compuerta real.
  Future<void> _cargarPlan() async {
    if (mounted) {
      setState(() {
        _tenantLoading = true;
        _tenantError = null;
      });
    }
    try {
      // La pantalla operativa no se habilita hasta confirmar el tenant. El
      // bootstrap es idempotente: también repara salones existentes cuya
      // respuesta de alta se perdió después de crear el registro.
      await SaasApiService.provisionTenant();
      final res = await AuthService.getMySalon();
      final salon = res?['salon'];
      if (salon is! Map) {
        throw StateError('No encontramos una sede vinculada a tu cuenta.');
      }
      final salonId = (salon['id'] as num?)?.toInt();
      if (salonId == null || salonId <= 0) {
        throw StateError(
            'No encontramos una sede válida para tu salón.');
      }
      // Las acciones de la agenda (iniciar/completar) construyen sus headers
      // desde ActiveSalonService. Fijamos la misma sede que cargó este shell
      // para que la consulta y las mutaciones operen sobre idéntico contexto.
      await ActiveSalonService.instance.setActiveSalon(salonId);
      final caps =
          (salon['entitlements'] as List<dynamic>?) ?? const <dynamic>[];
      if (!mounted) return;
      setState(() {
        _entitlements = caps.map((c) => c.toString()).toList();
        _plan = (salon['plan_saas'] ?? 'FREEMIUM').toString();
        _salonId = salonId;
        _canShowOnMap = salon['can_show_on_map'] as bool?;
        _mapLocationEnabled = salon['location_enabled'] as bool?;
        _mapLocationPublic = salon['location_public'] as bool?;
        _construidas[0] = null;
        _tenantReady = true;
        _tenantLoading = false;
        // La agenda necesita volver a pedir citas con la sede ya resuelta.
        _construidas[0] = null;
        // Una pestaña ya construida con el plan anterior no debe quedar cacheada.
        _construidas[2] = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _tenantReady = false;
        _tenantLoading = false;
        _tenantError = mensajeHumano(error);
      });
    }
  }

  bool _tiene(String capacidad) => _entitlements.contains(capacidad);

  Future<void> _actualizarElegibilidadMapa() async {
    try {
      final response = await AuthService.getMySalon();
      final salon = response?['salon'];
      if (salon is! Map) {
        throw StateError(
            'No encontramos la sede para actualizar su ubicación.');
      }
      if (!mounted) return;
      setState(() {
        _canShowOnMap = salon['can_show_on_map'] as bool?;
        _mapLocationEnabled = salon['location_enabled'] as bool?;
        _mapLocationPublic = salon['location_public'] as bool?;
      });
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
            content: Text(
                'No pudimos actualizar el estado del mapa: ${mensajeHumano(error)}')),
      );
    }
  }

  /// F2 «Aura en el salón»: navegación desde los chips de acción de la hoja.
  void _accionAura(String accion) {
    if (!mounted) return;
    switch (accion) {
      case 'abrir_agenda':
        setState(() {
          _index = 0;
          _construidas[0] = null;
        });
        break;
      case 'abrir_caja':
        setState(() {
          _index = 1;
          _construidas[1] = null;
        });
        break;
      case 'abrir_liquidaciones':
        Navigator.pushNamed(context, '/saas/team');
        break;
      case 'abrir_inventario':
        final inventarioSalonId = _salonId;
        if (inventarioSalonId == null) break;
        Navigator.push(
          context,
          MaterialPageRoute(
              builder: (_) => InventarioScreen(salonId: inventarioSalonId)),
        );
        break;
      case 'abrir_facturacion':
        Navigator.pushNamed(context, '/saas/billing');
        break;
    }
  }

  String _mensajeElegibilidadMapa() {
    if (_canShowOnMap == true) {
      return 'La ubicación y el plan cumplen los requisitos de mapa. La publicación también depende de los requisitos de operación y de tener servicios activos.';
    }
    if (!_tiene('MAP_VISIBILITY')) {
      return 'El plan actual no incluye visibilidad en el mapa. Revisa los beneficios disponibles en Plan y facturación.';
    }
    if (_mapLocationEnabled != true) {
      return 'Selecciona y guarda el punto real del salón desde su perfil para habilitar la ubicación en el mapa.';
    }
    if (_mapLocationPublic != true) {
      return 'El punto está guardado, pero aún no se muestra en el mapa. Activa esa opción en el perfil del salón.';
    }
    return 'Ubicación y plan listos. La publicación también depende de los requisitos de operación y de tener servicios activos.';
  }

  Token get _t => Token.of(context);

  @override
  Widget build(BuildContext context) {
    if (!_tenantReady) {
      final t = _t;
      return Scaffold(
        backgroundColor: t.surfaceLevel0,
        body: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(Spacing.xl),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_tenantLoading)
                      CircularProgressIndicator(color: t.brandPrimary)
                    else
                      Icon(Icons.storefront_outlined,
                          size: 42, color: t.brandPrimary),
                    const SizedBox(height: Spacing.lg),
                    Text(
                      _tenantLoading
                          ? 'Preparando tu salón…'
                          : 'No pudimos abrir tu salón',
                      textAlign: TextAlign.center,
                      style: TypographyTokens.h3(t),
                    ),
                    if (!_tenantLoading) ...[
                      const SizedBox(height: Spacing.sm),
                      Text(
                        _tenantError ??
                            'Completa o reintenta la configuración de tu salón para continuar.',
                        textAlign: TextAlign.center,
                        style: TypographyTokens.body(t)
                            .copyWith(color: t.textSecondary),
                      ),
                      const SizedBox(height: Spacing.lg),
                      FilledButton.icon(
                        onPressed: _cargarPlan,
                        icon: const Icon(Icons.refresh),
                        label: const Text('Reintentar'),
                      ),
                      TextButton(
                        onPressed: () => Navigator.pushNamed(
                          context,
                          '/auth/onboarding',
                        ),
                        child: const Text('Completar registro del salón'),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }
    final t = _t;
    return Scaffold(
      backgroundColor: t.surfaceLevel0,
      appBar: AppBar(
        backgroundColor: t.surfaceLevel1.withOpacity(0.85),
        surfaceTintColor: Colors.transparent,
        foregroundColor: t.textPrimary,
        elevation: 0,
        titleSpacing: Spacing.lg,
        title: Row(
          children: [
            Icon(Icons.storefront_outlined, size: 20, color: t.brandPrimary),
            const SizedBox(width: Spacing.sm),
            Text(
              'Mi salón',
              style: TypographyTokens.h3(t).copyWith(fontSize: 17),
            ),
          ],
        ),
        actions: [
          // F1/F2 «Aura en el salón»: reemplaza el antiguo botón «?».
          // El plan manda: sin AURA_BUSINESS la barra explica y lleva a Plan y
          // facturación (el backend valida igual: AURA_ENTITLEMENT_REQUIRED).
          AuraBar(
            salonId: _salonId,
            onAccion: _accionAura,
            permitido: !_tenantReady || _tiene('AURA_BUSINESS'),
            onAbrirPlanes: () => Navigator.pushNamed(context, '/saas/billing'),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: t.borderSubtle),
        ),
      ),
      body: GlassBackdrop(
        dark: t.surfaceLevel0.computeLuminance() < 0.3,
        child: SafeArea(child: _tabActual()),
      ),
      bottomNavigationBar: _buildNav(t),
    );
  }

  Widget _tabActual() => _construidas[_index] ??= _buildTab(_index);

  Widget _buildTab(int i) {
    switch (i) {
      case 0:
        return _AgendaTab(
          cargar: _cargarDatos,
          salonId: _salonId,
          canShowOnMap: _canShowOnMap,
          mapEligibilityMessage: _mensajeElegibilidadMapa(),
          onMapEligibilityRefresh: _actualizarElegibilidadMapa,
        );
      case 1:
        if (_salonId == null) return const _CajaTab();
        return CajaScreen(salonId: _salonId!, cargarDatos: _cargarDatos);
      case 2:
        if (!_tiene('TEAM_MANAGEMENT')) {
          return LockedFeatureCard(
            titulo: 'Equipo',
            descripcion:
                'Tu plan no incluye la gestión de colaboradores de este salón.',
            capacidadRequerida: 'TEAM_MANAGEMENT',
            planActual: _plan,
            beneficio: 'Invita, cambia roles y da de baja a tu equipo.',
            onMejorarPlan: () => Navigator.pushNamed(context, '/saas/billing'),
          );
        }
        // Un solo flujo canónico para que el tab Equipo permita invitar,
        // administrar roles y revisar invitaciones desde la app del salón.
        return const TeamManagementScreen();
      case 3:
        // GlowShop para salones (antes de esta posición estaba la pestaña
        // Servicios, movida a Administración del salón).
        return const StoreScreen();
      case 4:
        // Inteligencia de Negocio — requiere AURA_BUSINESS
        if (!_tiene('AURA_BUSINESS')) {
          return LockedFeatureCard(
            titulo: 'Inteligencia',
            descripcion:
                'Tu plan no incluye Inteligencia de Negocio con Aura IA.',
            capacidadRequerida: 'AURA_BUSINESS',
            planActual: _plan,
            beneficio: 'Insights automáticos, reportes PDF y acciones 1-tap.',
            onMejorarPlan: () => Navigator.pushNamed(context, '/saas/billing'),
          );
        }
        return BusinessIntelligenceScreen(
          salonId: _salonId!,
          cargarDatos: _cargarDatos,
        );
      default:
        return _MasTab(salonId: _salonId, cargarDatos: _cargarDatos);
    }
  }

  Widget _buildNav(Token t) {
    return GlassNavigation(
      dark: t.surfaceLevel1.computeLuminance() < 0.3,
      child: BottomNavigationBar(
        currentIndex: _index,
        onTap: (i) => setState(() {
          _index = i;
          // Agenda y Caja dependen de datos que cambian en la otra pestaña:
          // marcar pagada una cita en Agenda registra un ingreso en Caja. Si la
          // pestaña destino estaba cacheada, al entrar se reconstruye y vuelve
          // a consultar la API en vez de mostrar datos viejos.
          if (i == 0 || i == 1) _construidas[i] = null;
        }),
        type: BottomNavigationBarType.fixed,
        backgroundColor: Colors.transparent,
        selectedItemColor: t.brandPrimary,
        unselectedItemColor: t.textSecondary,
        selectedFontSize: 11,
        unselectedFontSize: 11,
        elevation: 0,
        items: [
          for (final d in _destinos)
            BottomNavigationBarItem(
              icon: Icon(d.icono, size: 22),
              activeIcon: Icon(d.iconoActivo, size: 22),
              label: d.etiqueta,
            ),
        ],
      ),
    );
  }
}

class _Destino {
  final String etiqueta;
  final IconData icono;
  final IconData iconoActivo;
  const _Destino(this.etiqueta, this.icono, this.iconoActivo);
}

/// Convierte `scheduled_at` (ISO UTC que envía el backend) a la **hora civil de
/// Colombia** (UTC-5 fijo, sin horario de verano). Sin esto, una cita de las
/// 14:00 en Colombia se mostraba como 19:00 UTC, y el calendario comparaba
/// fechas en la zona del navegador.
DateTime? horaColombiaDe(Object? valor) {
  final raw = (valor ?? '').toString().trim();
  if (raw.isEmpty) return null;
  final dt = DateTime.tryParse(raw);
  if (dt == null) return null;
  return dt.toUtc().subtract(const Duration(hours: 5));
}

String _dosDigitos(int n) => n.toString().padLeft(2, '0');

String fechaHoraColombia(Object? valor) {
  final raw = (valor ?? '').toString();
  final co = horaColombiaDe(raw);
  if (co == null) return raw.replaceFirst('T', ' ').split('.').first;
  return '${co.year}-${_dosDigitos(co.month)}-${_dosDigitos(co.day)} '
      '${_dosDigitos(co.hour)}:${_dosDigitos(co.minute)}';
}

// ── Agenda ───────────────────────────────────────────────────────────────────

class _AgendaTab extends StatefulWidget {
  final bool cargar;
  final int? salonId;
  final bool? canShowOnMap;
  final String mapEligibilityMessage;
  final Future<void> Function() onMapEligibilityRefresh;
  const _AgendaTab({
    required this.cargar,
    required this.salonId,
    required this.canShowOnMap,
    required this.mapEligibilityMessage,
    required this.onMapEligibilityRefresh,
  });

  @override
  State<_AgendaTab> createState() => _AgendaTabState();
}

class _AgendaTabState extends State<_AgendaTab> {
  bool _cargando = true;
  String? _error;
  List<Map<String, dynamic>> _citas = const [];

  @override
  void initState() {
    super.initState();
    if (widget.cargar) {
      _cargar();
    } else {
      _cargando = false;
    }
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final citas = await ApiService.fetchProviderBookings(
        salonId: widget.salonId,
      );
      if (!mounted) return;
      setState(() {
        _citas = citas;
        _cargando = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'No se pudo cargar la agenda: ${mensajeHumano(e)}';
        _cargando = false;
      });
    }
  }

  // Cita AT_SALON: el propietario/recepción cobra en el punto físico y marca
  // la cita como pagada. El backend registra el ingreso en Caja.
  Future<void> _marcarPagadaEnSalon(Map<String, dynamic> c) async {
    final salonId = widget.salonId;
    final bookingId = (c['id'] ?? '').toString();
    if (salonId == null || bookingId.isEmpty) return;
    const metodos = [
      'EFECTIVO',
      'TARJETA',
      'TRANSFERENCIA',
      'NEQUI',
      'DAVIPLATA',
    ];
    final elegido = await showDialog<String>(
      context: context,
      builder: (ctx) {
        String sel = 'EFECTIVO';
        return StatefulBuilder(
          builder: (ctx, setSt) => AlertDialog(
            shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(24)),
            title: const Text('Marcar cita como pagada'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'El servicio se cobra en el salón. Al confirmar, el ingreso queda registrado en Caja.',
                  style: TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: metodos
                      .map((m) => ChoiceChip(
                            label: Text(m, style: const TextStyle(fontSize: 12)),
                            selected: sel == m,
                            onSelected: (_) => setSt(() => sel = m),
                          ))
                      .toList(),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancelar'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, sel),
                child: const Text('Confirmar pago'),
              ),
            ],
          ),
        );
      },
    );
    if (elegido == null) return;
    try {
      final res = await ApiService.patch(
        '/api/salon/$salonId/bookings/$bookingId/pay-at-salon',
        {'metodo_pago': elegido},
      );
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
                'Cita marcada como pagada. El ingreso quedó registrado en Caja.'),
          ),
        );
        _cargar();
      } else {
        final errorMsg = (res is Map
            ? (res['error'] ?? res['code'] ?? res['message'])
            : null) ??
            'No se pudo marcar la cita como pagada.';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Error: $errorMsg'),
            backgroundColor: Colors.red,
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Error de conexión: ${mensajeHumano(e)}'),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  // Cliente que llega sin reserva y hay agenda disponible: el salón crea la
  // cita AT_SALON y la cobra en Caja en el mismo paso (walk-in booking).
  Future<void> _abrirServicioSinCita() async {
    final salonId = widget.salonId;
    if (salonId == null) return;
    final res = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => _WalkInBookingDialog(salonId: salonId),
    );
    if (res == null || !mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          (res['message'] ?? 'Servicio sin cita registrado.').toString(),
        ),
      ),
    );
    await _cargar();
  }

  // Calendario del salón: día anterior / hoy / día siguiente con las citas
  // programadas de ese día (cliente, servicio, hora y profesional).
  Future<void> _abrirCalendario() async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => _CalendarioCitasDialog(citas: _citas),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    if (_cargando) {
      return Center(child: CircularProgressIndicator(color: t.brandPrimary));
    }
    if (_error != null) {
      return _Estado(
        icono: Icons.cloud_off_outlined,
        titulo: 'Agenda no disponible',
        detalle: _error!,
        accion: TextButton(onPressed: _cargar, child: const Text('Reintentar')),
      );
    }
    final Widget cuerpo;
    if (_citas.isEmpty) {
      cuerpo = _GuiaPrimeraOperacion(
        salonId: widget.salonId,
        cargar: widget.cargar,
        canShowOnMap: widget.canShowOnMap,
        mapEligibilityMessage: widget.mapEligibilityMessage,
        onMapEligibilityRefresh: widget.onMapEligibilityRefresh,
        onRefreshAgenda: _cargar,
      );
    } else {
      cuerpo = ListView.separated(
      padding: const EdgeInsets.all(Spacing.lg),
      itemCount: _citas.length,
      separatorBuilder: (_, __) => const SizedBox(height: Spacing.sm),
      itemBuilder: (context, i) {
        final c = _citas[i];
        final servicio =
            (c['service_name'] ?? c['servicio'] ?? 'Servicio').toString();
        final estado = (c['estado'] ?? '').toString();
        final fecha = (c['scheduled_at'] ?? c['fecha'] ?? '').toString();
        final cliente = (c['client_name'] ?? '').toString();
        final telefono = (c['client_phone'] ?? '').toString();
        final profesional = (c['professional_name'] ?? '').toString();
        final paymentMode =
            (c['payment_mode'] ?? 'GATEWAY').toString().toUpperCase();
        final paymentStatus =
            (c['payment_status'] ?? '').toString().toLowerCase();
        final esPagoEnSalon = paymentMode == 'AT_SALON';
        final pagoPendiente = esPagoEnSalon && paymentStatus != 'paid';
        final total = c['total_amount'] is num
            ? (c['total_amount'] as num).toDouble()
            : double.tryParse((c['total_amount'] ?? '').toString()) ?? 0;
        return Container(
          padding: const EdgeInsets.all(Spacing.lg),
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(Radii.md),
            border: Border.all(color: t.borderSubtle),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GlowIcon.resolve(
                    'calendar',
                    size: GlowIconSize.sm,
                    color: t.brandPrimary,
                  ),
                  const SizedBox(width: Spacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          servicio,
                          style: TypographyTokens.body(t)
                              .copyWith(fontWeight: FontWeight.w600),
                        ),
                        if (fecha.isNotEmpty)
                          Text(
                            fechaHoraColombia(fecha),
                            style: TypographyTokens.bodySmall(t)
                                .copyWith(color: t.textSecondary),
                          ),
                        if (cliente.isNotEmpty)
                          Text(
                            telefono.isNotEmpty
                                ? 'Cliente: $cliente · $telefono'
                                : 'Cliente: $cliente',
                            style: TypographyTokens.bodySmall(t).copyWith(
                              color: t.textPrimary,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        if (profesional.isNotEmpty)
                          Text(
                            'Profesional: $profesional',
                            style: TypographyTokens.bodySmall(t)
                                .copyWith(color: t.textSecondary),
                          ),
                        if (total > 0)
                          Text(
                            'Total: \$${total.toStringAsFixed(0)}',
                            style: TypographyTokens.bodySmall(t).copyWith(
                              color: t.textPrimary,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (estado.isNotEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: Spacing.sm,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: t.brandPrimary.withValues(alpha: 0.10),
                        borderRadius: BorderRadius.circular(Radii.sm),
                      ),
                      child: Text(
                        estado,
                        style: TypographyTokens.bodySmall(t).copyWith(
                          color: t.brandPrimary,
                          fontWeight: FontWeight.w600,
                          fontSize: 11,
                        ),
                      ),
                    ),
                ],
              ),
              if (esPagoEnSalon) ...[
                const SizedBox(height: Spacing.md),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                      horizontal: Spacing.sm, vertical: Spacing.sm),
                  decoration: BoxDecoration(
                    color: pagoPendiente
                        ? const Color(0xFFFFF8E6)
                        : const Color(0xFFECFDF5),
                    borderRadius: BorderRadius.circular(Radii.sm),
                    border: Border.all(
                      color: pagoPendiente
                          ? const Color(0xFFD4AF37).withValues(alpha: 0.45)
                          : const Color(0xFF10B981).withValues(alpha: 0.4),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        pagoPendiente
                            ? 'Pago pendiente en el salón'
                            : 'Pagado en el salón',
                        style: TypographyTokens.bodySmall(t).copyWith(
                          fontWeight: FontWeight.w700,
                          color: pagoPendiente
                              ? const Color(0xFFB45309)
                              : const Color(0xFF047857),
                        ),
                      ),
                      if (pagoPendiente &&
                          estado.toUpperCase() != 'CANCELADA' &&
                          estado.toUpperCase() != 'CANCELLED') ...[
                        const SizedBox(height: Spacing.sm),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: FilledButton.icon(
                            style: FilledButton.styleFrom(
                              backgroundColor: t.brandPrimary,
                              foregroundColor: Colors.white,
                            ),
                            onPressed: () => _marcarPagadaEnSalon(c),
                            icon: const Icon(
                                Icons.check_circle_outline,
                                size: 16),
                            label: const Text('Marcar como pagado'),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ],
          ),
        );
      },
    );
    }
    return Column(
      children: [
        if (widget.salonId != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(
                Spacing.lg, Spacing.md, Spacing.lg, 0),
            child: Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: t.brandPrimary,
                      foregroundColor: Colors.white,
                    ),
                    onPressed: _abrirServicioSinCita,
                    icon: const Icon(Icons.add_business_rounded, size: 18),
                    label: const Text(
                      'Reserva sin cita',
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 13),
                    ),
                  ),
                ),
                const SizedBox(width: Spacing.sm),
                Expanded(
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF3A2E24),
                      foregroundColor: Colors.white,
                    ),
                    onPressed: _abrirCalendario,
                    icon: const Icon(Icons.calendar_month_outlined, size: 18),
                    label: const Text(
                      'Calendario',
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 13),
                    ),
                  ),
                ),
              ],
            ),
          ),
        Expanded(child: cuerpo),
      ],
    );
  }
}

class _CalendarioCitasDialog extends StatefulWidget {
  final List<Map<String, dynamic>> citas;
  const _CalendarioCitasDialog({required this.citas});

  @override
  State<_CalendarioCitasDialog> createState() => _CalendarioCitasDialogState();
}

class _CalendarioCitasDialogState extends State<_CalendarioCitasDialog> {
  late DateTime _dia;
  late final DateTime _hoy;

  static const _meses = [
    'ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
  ];
  static const _diasSemana = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _hoy = DateTime(now.year, now.month, now.day);
    // Abrir en el día más cercano con citas: si hoy está vacío pero mañana
    // tiene citas, el calendario las muestra de una vez en vez de "Hoy" vacío.
    final dias = <DateTime>{};
    for (final c in widget.citas) {
      final dt =
          horaColombiaDe(c['scheduled_at'] ?? c['fecha']);
      if (dt == null) continue;
      dias.add(DateTime(dt.year, dt.month, dt.day));
    }
    var dia = _hoy;
    if (!dias.contains(_hoy) && dias.isNotEmpty) {
      final ordenados = dias.toList()
        ..sort((a, b) => a
            .difference(_hoy)
            .inDays
            .abs()
            .compareTo(b.difference(_hoy).inDays.abs()));
      final cercano = ordenados.first;
      if (cercano.difference(_hoy).inDays.abs() <= 31) dia = cercano;
    }
    _dia = dia;
  }

  void _mover(int dias) {
    setState(() => _dia = DateTime(_dia.year, _dia.month, _dia.day + dias));
  }

  DateTime? _fechaLocal(Map<String, dynamic> c) =>
      horaColombiaDe(c['scheduled_at'] ?? c['fecha']);

  int _conteoDia(DateTime d) => widget.citas.where((c) {
        final dt = _fechaLocal(c);
        return dt != null &&
            dt.year == d.year &&
            dt.month == d.month &&
            dt.day == d.day;
      }).length;

  Widget _chipDia(Token t, String label, int offset) {
    final d = DateTime(_hoy.year, _hoy.month, _hoy.day + offset);
    final n = _conteoDia(d);
    return ChoiceChip(
      label: Text(
        '$label${n > 0 ? ' ($n)' : ''}',
        style: const TextStyle(fontSize: 11),
      ),
      selected: d == _dia,
      visualDensity: VisualDensity.compact,
      onSelected: (_) => setState(() => _dia = d),
    );
  }

  String _hora(DateTime dt) =>
      '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';

  String get _etiquetaRelativa {
    final diff = _dia.difference(_hoy).inDays;
    if (diff == 0) return 'Hoy';
    if (diff == -1) return 'Ayer';
    if (diff == 1) return 'Mañana';
    return diff < 0 ? 'Día anterior' : 'Día siguiente';
  }

  String get _fechaTexto =>
      '${_diasSemana[_dia.weekday - 1]} ${_dia.day} ${_meses[_dia.month - 1]} ${_dia.year}';

  List<Map<String, dynamic>> get _citasDelDia {
    final lista = widget.citas.where((c) {
      final dt = _fechaLocal(c);
      if (dt == null) return false;
      return dt.year == _dia.year && dt.month == _dia.month && dt.day == _dia.day;
    }).toList();
    lista.sort((a, b) {
      final da = _fechaLocal(a);
      final db = _fechaLocal(b);
      if (da == null || db == null) return 0;
      return da.compareTo(db);
    });
    return lista;
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final citas = _citasDelDia;
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      titlePadding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
      title: Row(
        children: [
          IconButton(
            tooltip: 'Día anterior',
            onPressed: () => _mover(-1),
            icon: Icon(Icons.chevron_left, color: t.brandPrimary),
          ),
          Expanded(
            child: Column(
              children: [
                Text(
                  _etiquetaRelativa,
                  style: TypographyTokens.bodySmall(t)
                      .copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  _fechaTexto,
                  style: TypographyTokens.bodySmall(t)
                      .copyWith(color: t.textSecondary, fontSize: 11),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: 'Día siguiente',
            onPressed: () => _mover(1),
            icon: Icon(Icons.chevron_right, color: t.brandPrimary),
          ),
        ],
      ),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                _chipDia(t, 'Ayer', -1),
                const SizedBox(width: 6),
                _chipDia(t, 'Hoy', 0),
                const SizedBox(width: 6),
                _chipDia(t, 'Mañana', 1),
              ],
            ),
            const SizedBox(height: 8),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 360),
              child: citas.isEmpty
              ? Padding(
                  padding: const EdgeInsets.symmetric(vertical: 24),
                  child: Center(
                    child: Text(
                      'No hay citas programadas para este día.',
                      textAlign: TextAlign.center,
                      style: TypographyTokens.bodySmall(t)
                          .copyWith(color: t.textSecondary),
                    ),
                  ),
                )
              : ListView.separated(
                  shrinkWrap: true,
                  itemCount: citas.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final c = citas[i];
                    final dt = _fechaLocal(c);
                    final servicio =
                        (c['service_name'] ?? c['servicio'] ?? 'Servicio')
                            .toString();
                    final cliente = (c['client_name'] ?? '').toString();
                    final profesional =
                        (c['professional_name'] ?? '').toString();
                    final estado = (c['estado'] ?? c['status'] ?? '').toString();
                    return Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: t.surfaceLevel1,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: t.borderSubtle),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: t.brandPrimary.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              dt != null ? _hora(dt) : '--:--',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: t.brandPrimary,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  servicio,
                                  style: const TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                if (cliente.isNotEmpty)
                                  Text(
                                    'Cliente: $cliente',
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: t.textPrimary,
                                    ),
                                  ),
                                if (profesional.isNotEmpty)
                                  Text(
                                    'Profesional: $profesional',
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: t.textSecondary,
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          if (estado.isNotEmpty)
                            Text(
                              estado,
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w600,
                                color: t.textSecondary,
                              ),
                            ),
                        ],
                      ),
                    );
                  },
                ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cerrar'),
        ),
      ],
    );
  }
}

class _WalkInBookingDialog extends StatefulWidget {
  final int salonId;
  const _WalkInBookingDialog({required this.salonId});

  @override
  State<_WalkInBookingDialog> createState() => _WalkInBookingDialogState();
}

class _WalkInBookingDialogState extends State<_WalkInBookingDialog> {
  bool _cargando = true;
  bool _guardando = false;
  String? _error;
  /// Inicio de la atención en UTC. La UI lo muestra/edita en hora civil de
  /// Colombia (UTC-5); la API lo recibe en ISO UTC.
  late DateTime _inicioUtc;
  List<Map<String, dynamic>> _profesionales = const [];
  List<Map<String, dynamic>> _servicios = const [];
  int? _profId;
  final Set<String> _serviciosSel = {};
  String _metodo = 'EFECTIVO';
  bool _cobrarAhora = true;
  final _nombreCtrl = TextEditingController();
  final _telefonoCtrl = TextEditingController();

  static const _metodos = [
    'EFECTIVO',
    'TARJETA',
    'TRANSFERENCIA',
    'NEQUI',
    'DAVIPLATA',
  ];

  @override
  void initState() {
    super.initState();
    // Por defecto: el siguiente múltiplo de 5 minutos (hora actual), pero la
    // recepción puede elegir otra fecha/hora: el cliente en el punto no
    // siempre se atiende de inmediato.
    final ahora = DateTime.now().toUtc().add(const Duration(minutes: 4));
    _inicioUtc = DateTime.utc(
      ahora.year, ahora.month, ahora.day, ahora.hour, (ahora.minute ~/ 5) * 5,
    );
    _cargar();
  }

  @override
  void dispose() {
    _nombreCtrl.dispose();
    _telefonoCtrl.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    try {
      final res =
          await ApiService.fetchServiceProfessionals('${widget.salonId}');
      if (!mounted) return;
      final profs = ((res['professionals'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final svcs = ((res['services'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      setState(() {
        _profesionales = profs;
        _servicios = svcs;
        _profId ??= profs.isNotEmpty
            ? (profs.first['id'] as num?)?.toInt()
            : null;
        _cargando = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = mensajeHumano(e);
        _cargando = false;
      });
    }
  }

  List<Map<String, dynamic>> get _serviciosDelProf {
    final prof = _profesionales
        .where((p) => (p['id'] as num?)?.toInt() == _profId)
        .toList();
    if (prof.isEmpty) return _servicios;
    final ids = ((prof.first['service_ids'] as List?) ?? const [])
        .map((e) => e.toString())
        .toSet();
    if (ids.isEmpty) return _servicios;
    return _servicios.where((s) => ids.contains(s['id'].toString())).toList();
  }

  double get _total {
    double total = 0;
    for (final s in _serviciosDelProf) {
      if (_serviciosSel.contains(s['id'].toString())) {
        total += (s['price'] as num?)?.toDouble() ?? 0;
      }
    }
    return total;
  }

  DateTime get _inicioColombia =>
      horaColombiaDe(_inicioUtc.toIso8601String()) ?? DateTime.now();

  String get _fechaTexto {
    final co = _inicioColombia;
    return '${_dosDigitos(co.day)}/${_dosDigitos(co.month)}/${co.year}';
  }

  String get _horaTexto {
    final co = _inicioColombia;
    return '${_dosDigitos(co.hour)}:${_dosDigitos(co.minute)}';
  }

  void _fijarInicioColombia(int y, int m, int d, int h, int min) {
    setState(() {
      // Hora civil de Colombia (UTC-5) → instante UTC.
      _inicioUtc = DateTime.utc(y, m, d, h, min).add(const Duration(hours: 5));
    });
  }

  Future<void> _elegirFecha() async {
    final co = _inicioColombia;
    final ahoraCo = DateTime.now().toUtc().subtract(const Duration(hours: 5));
    final hoyCivil = DateTime(ahoraCo.year, ahoraCo.month, ahoraCo.day);
    final elegida = await showDatePicker(
      context: context,
      initialDate: DateTime(co.year, co.month, co.day),
      firstDate: hoyCivil,
      lastDate: hoyCivil.add(const Duration(days: 365)),
    );
    if (elegida == null || !mounted) return;
    _fijarInicioColombia(
        elegida.year, elegida.month, elegida.day, co.hour, co.minute);
  }

  Future<void> _elegirHora() async {
    final co = _inicioColombia;
    final elegida = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: co.hour, minute: co.minute),
    );
    if (elegida == null || !mounted) return;
    _fijarInicioColombia(
        co.year, co.month, co.day, elegida.hour, elegida.minute);
  }

  Future<void> _guardar() async {
    if (_profId == null || _serviciosSel.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Selecciona un profesional y al menos un servicio.'),
        ),
      );
      return;
    }
    if (_inicioUtc.isBefore(DateTime.now().toUtc().subtract(const Duration(minutes: 1)))) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Elige una fecha y hora actual o futura.'),
        ),
      );
      return;
    }
    setState(() => _guardando = true);
    try {
      final res = await ApiService.createWalkInBooking(
        salonId: '${widget.salonId}',
        professionalId: _profId!,
        serviceIds: _serviciosSel.toList(),
        metodoPago: _metodo,
        clientName: _nombreCtrl.text,
        clientPhone: _telefonoCtrl.text,
        cobrarAhora: _cobrarAhora,
        scheduledAt: _inicioUtc,
      );
      if (!mounted) return;
      Navigator.pop(context, res);
    } catch (e) {
      if (!mounted) return;
      setState(() => _guardando = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(mensajeHumano(e)), backgroundColor: Colors.red),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    const labelStyle = TextStyle(fontSize: 12, fontWeight: FontWeight.w600);
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      title: const Text('Servicio sin cita'),
      content: SizedBox(
        width: 420,
        child: _cargando
            ? const SizedBox(
                height: 120,
                child: Center(child: CircularProgressIndicator()),
              )
            : _error != null
                ? Text('No se pudo cargar: $_error')
                : SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Profesional', style: labelStyle),
                        const SizedBox(height: 6),
                        DropdownButtonFormField<int>(
                          value: _profId,
                          isExpanded: true,
                          items: _profesionales
                              .map((p) => DropdownMenuItem<int>(
                                    value: (p['id'] as num).toInt(),
                                    child: Text(
                                      (p['nombre'] ?? 'Profesional').toString(),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ))
                              .toList(),
                          onChanged: (v) => setState(() {
                            _profId = v;
                            final validos = _serviciosDelProf
                                .map((s) => s['id'].toString())
                                .toSet();
                            _serviciosSel.removeWhere((id) => !validos.contains(id));
                          }),
                        ),
                        const SizedBox(height: 12),
                        const Text('Fecha y hora de la cita', style: labelStyle),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Expanded(
                              child: OutlinedButton.icon(
                                style: OutlinedButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 8),
                                  minimumSize: const Size(0, 40),
                                  visualDensity: VisualDensity.compact,
                                ),
                                onPressed:
                                    _guardando ? null : _elegirFecha,
                                icon: const Icon(Icons.calendar_today_outlined,
                                    size: 16),
                                label: Text(
                                  _fechaTexto,
                                  style: const TextStyle(fontSize: 12),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: OutlinedButton.icon(
                                style: OutlinedButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 8),
                                  minimumSize: const Size(0, 40),
                                  visualDensity: VisualDensity.compact,
                                ),
                                onPressed: _guardando ? null : _elegirHora,
                                icon: const Icon(Icons.schedule_outlined,
                                    size: 16),
                                label: Text(
                                  _horaTexto,
                                  style: const TextStyle(fontSize: 12),
                                ),
                              ),
                            ),
                          ],
                        ),
                        const Padding(
                          padding: EdgeInsets.only(top: 4),
                          child: Text(
                            'El cliente puede esperar: elige cuándo empieza la atención.',
                            style: TextStyle(fontSize: 11),
                          ),
                        ),
                        const SizedBox(height: 12),
                        if (_serviciosDelProf.isEmpty)
                          const Text(
                            'Este profesional no tiene servicios configurados.',
                            style: TextStyle(fontSize: 12),
                          )
                        else
                          Container(
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: const Color(0xFF8C7E74)
                                    .withValues(alpha: 0.35),
                              ),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Theme(
                              data: Theme.of(context)
                                  .copyWith(dividerColor: Colors.transparent),
                              child: ExpansionTile(
                                key: ValueKey('walkin-serv-$_profId'),
                                tilePadding:
                                    const EdgeInsets.symmetric(horizontal: 12),
                                childrenPadding: EdgeInsets.zero,
                                title: Text(
                                  _serviciosSel.isEmpty
                                      ? 'Servicios'
                                      : 'Servicios (${_serviciosSel.length})',
                                  style: labelStyle,
                                ),
                                subtitle: Text(
                                  _serviciosSel.isEmpty
                                      ? 'Toca para elegir los servicios'
                                      : _serviciosDelProf
                                          .where((s) => _serviciosSel
                                              .contains(s['id'].toString()))
                                          .map((s) => s['name'].toString())
                                          .join(', '),
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 11),
                                ),
                                children: _serviciosDelProf.map((s) {
                                  final id = s['id'].toString();
                                  final precio =
                                      (s['price'] as num?)?.toDouble() ?? 0;
                                  return CheckboxListTile(
                                    dense: true,
                                    visualDensity: VisualDensity.compact,
                                    controlAffinity:
                                        ListTileControlAffinity.leading,
                                    value: _serviciosSel.contains(id),
                                    title: Text(
                                      (s['name'] ?? 'Servicio').toString(),
                                      style: const TextStyle(fontSize: 13),
                                    ),
                                    subtitle: Text(
                                      '\$${precio.toStringAsFixed(0)}',
                                      style: const TextStyle(fontSize: 11),
                                    ),
                                    onChanged: (sel) => setState(() {
                                      if (sel == true) {
                                        _serviciosSel.add(id);
                                      } else {
                                        _serviciosSel.remove(id);
                                      }
                                    }),
                                  );
                                }).toList(),
                              ),
                            ),
                          ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _nombreCtrl,
                          textCapitalization: TextCapitalization.words,
                          decoration: const InputDecoration(
                            labelText: 'Cliente (opcional)',
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _telefonoCtrl,
                          keyboardType: TextInputType.phone,
                          decoration: const InputDecoration(
                            labelText: 'Teléfono (opcional)',
                            isDense: true,
                          ),
                        ),
                        const SizedBox(height: 12),
                        const Text('Método de pago', style: labelStyle),
                        const SizedBox(height: 6),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: _metodos
                              .map((m) => ChoiceChip(
                                    label: Text(m,
                                        style: const TextStyle(fontSize: 12)),
                                    selected: _metodo == m,
                                    onSelected: (_) =>
                                        setState(() => _metodo = m),
                                  ))
                              .toList(),
                        ),
                        const SizedBox(height: 4),
                        SwitchListTile(
                          contentPadding: EdgeInsets.zero,
                          value: _cobrarAhora,
                          onChanged: (v) => setState(() => _cobrarAhora = v),
                          title: const Text(
                            'Cobrar ahora en Caja',
                            style: TextStyle(fontSize: 13),
                          ),
                          subtitle: const Text(
                            'Si lo desactivas, la cita queda pendiente de cobro en la Agenda.',
                            style: TextStyle(fontSize: 11),
                          ),
                        ),
                        if (_serviciosSel.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              'Total: \$${_total.toStringAsFixed(0)}',
                              style: const TextStyle(
                                  fontWeight: FontWeight.w700),
                            ),
                          ),
                      ],
                    ),
                  ),
      ),
      actions: [
        TextButton(
          onPressed: _guardando ? null : () => Navigator.pop(context),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: (_guardando || _cargando || _error != null)
              ? null
              : _guardar,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (_guardando) ...[
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(width: 8),
              ],
              Text(
                _guardando
                    ? 'Registrando…'
                    : (_cobrarAhora ? 'Registrar y cobrar' : 'Registrar'),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _GuiaPrimeraOperacion extends StatelessWidget {
  final int? salonId;
  final bool cargar;
  final bool? canShowOnMap;
  final String mapEligibilityMessage;
  final Future<void> Function() onMapEligibilityRefresh;
  final Future<void> Function()? onRefreshAgenda;

  const _GuiaPrimeraOperacion({
    required this.salonId,
    required this.cargar,
    required this.canShowOnMap,
    required this.mapEligibilityMessage,
    required this.onMapEligibilityRefresh,
    this.onRefreshAgenda,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    Widget paso({
      required String titulo,
      required String detalle,
      required String boton,
      required VoidCallback? onTap,
    }) =>
        Padding(
          padding: const EdgeInsets.only(bottom: Spacing.md),
          child: Container(
            padding: const EdgeInsets.all(Spacing.md),
            decoration: BoxDecoration(
              color: t.surfaceLevel1,
              borderRadius: BorderRadius.circular(Radii.md),
              border: Border.all(color: t.borderSubtle),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  titulo,
                  style: TypographyTokens.body(t)
                      .copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: Spacing.xs),
                Text(
                  detalle,
                  style: TypographyTokens.bodySmall(t)
                      .copyWith(color: t.textSecondary),
                ),
                const SizedBox(height: Spacing.sm),
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(onPressed: onTap, child: Text(boton)),
                ),
              ],
            ),
          ),
        );

    return ListView(
      padding: const EdgeInsets.all(Spacing.lg),
      children: [
        Text(
          'Prepara tu salón para recibir su primera reserva',
          style: TypographyTokens.h3(t),
        ),
        const SizedBox(height: Spacing.sm),
        Text(
          'Completa estos pasos y luego gestiona la atención desde tu agenda.',
          style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary),
        ),
        const SizedBox(height: Spacing.lg),
        paso(
          titulo: '1. Completa la información del salón',
          detalle: 'Revisa el nombre, la ubicación y el horario comercial.',
          boton: 'Ver perfil del salón',
          onTap: () async {
            await Navigator.pushNamed(context, '/salon/profile');
            await onMapEligibilityRefresh();
          },
        ),
        if (canShowOnMap != null)
          Container(
            margin: const EdgeInsets.only(bottom: Spacing.md),
            padding: const EdgeInsets.all(Spacing.md),
            decoration: BoxDecoration(
              color: canShowOnMap! ? t.successBg : t.warningBg,
              borderRadius: BorderRadius.circular(Radii.md),
              border: Border.all(
                color: canShowOnMap! ? t.success : t.warning,
              ),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  canShowOnMap!
                      ? Icons.location_on_outlined
                      : Icons.info_outline,
                  color: canShowOnMap! ? t.successOn : t.warningOn,
                ),
                const SizedBox(width: Spacing.sm),
                Expanded(
                  child: Text(
                    mapEligibilityMessage,
                    style: TypographyTokens.bodySmall(t).copyWith(
                      color: canShowOnMap! ? t.successOn : t.warningOn,
                    ),
                  ),
                ),
              ],
            ),
          ),
        paso(
          titulo: '2. Configura cuándo puedes atender',
          detalle:
              'Define el horario de atención de la sede en el perfil del salón.',
          boton: 'Configurar horario',
          onTap: () async {
            await Navigator.pushNamed(context, '/salon/profile');
            await onMapEligibilityRefresh();
          },
        ),
        paso(
          titulo: '3. Publica al menos un servicio',
          detalle:
              'Agrega precio y duración, y asegúrate de que esté activo para reservas.',
          boton: 'Ir a servicios',
          onTap: () => Navigator.pushNamed(context, '/provider/services'),
        ),
        paso(
          titulo: '4. Recibe una reserva desde GlowApp',
          detalle:
              'Cuando el servicio esté disponible, el cliente podrá elegirlo y solicitar una cita. La cita aparecerá aquí, en tu Agenda.',
          boton: 'Actualizar agenda',
          onTap: salonId == null || !cargar
              ? null
              : () async {
                  await onRefreshAgenda?.call();
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'Aún no tienes reservas. Cuando un cliente reserve, la cita aparecerá aquí.',
                      ),
                    ),
                  );
                },
        ),
        if (salonId == null)
          const Padding(
            padding: EdgeInsets.only(top: Spacing.sm),
            child: Text(
              'No se identificó un salón activo. Reintenta la carga de tu salón para continuar.',
            ),
          ),
      ],
    );
  }
}

// ── Caja (E-05) ──────────────────────────────────────────────────────────────

class _CajaTab extends StatelessWidget {
  const _CajaTab();

  @override
  Widget build(BuildContext context) {
    return const _Estado(
      icono: Icons.point_of_sale_outlined,
      titulo: 'Caja sin salón activo',
      detalle: 'Abre el resumen del salón para entrar a la caja. '
          'Sin salón identificado no se muestran cifras.',
    );
  }
}

// ── Servicios (placeholder para el test) ─────────────────────────────────────

class _ServiciosPlaceholder extends StatelessWidget {
  const _ServiciosPlaceholder();

  @override
  Widget build(BuildContext context) {
    return const _Estado(
      icono: Icons.content_cut_outlined,
      titulo: 'Catálogo de servicios',
      detalle: 'Se muestra al abrir la pestaña con datos.',
    );
  }
}

// ── Más ──────────────────────────────────────────────────────────────────────

class _MasTab extends StatelessWidget {
  final int? salonId;
  final bool cargarDatos;
  const _MasTab({required this.salonId, this.cargarDatos = true});

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    Widget enlace(String titulo, String ruta, {String? detalle}) => Container(
          margin: const EdgeInsets.only(bottom: Spacing.sm),
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(Radii.md),
            border: Border.all(color: t.borderSubtle),
          ),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(Radii.md),
              onTap: () => Navigator.pushNamed(context, ruta),
              child: Padding(
                padding: const EdgeInsets.all(Spacing.lg),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            titulo,
                            style: TypographyTokens.body(t)
                                .copyWith(fontWeight: FontWeight.w600),
                          ),
                          if (detalle != null)
                            Text(
                              detalle,
                              style: TypographyTokens.bodySmall(t)
                                  .copyWith(color: t.textSecondary),
                            ),
                        ],
                      ),
                    ),
                    Icon(Icons.chevron_right, color: t.textSecondary),
                  ],
                ),
              ),
            ),
          ),
        );

    Widget bloqueado(String titulo, String motivo) => Container(
          margin: const EdgeInsets.only(bottom: Spacing.sm),
          padding: const EdgeInsets.all(Spacing.lg),
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(Radii.md),
            border: Border.all(color: t.borderSubtle),
          ),
          child: Row(
            children: [
              Icon(Icons.lock_outline, size: 18, color: t.textSecondary),
              const SizedBox(width: Spacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      titulo,
                      style: TypographyTokens.body(t)
                          .copyWith(color: t.textSecondary),
                    ),
                    Text(
                      motivo,
                      style: TypographyTokens.bodySmall(t)
                          .copyWith(color: t.textSecondary),
                    ),
                  ],
                ),
              ),
            ],
          ),
        );

    Widget accion(
      String titulo,
      String detalle,
      VoidCallback? onTap,
    ) =>
        Container(
          margin: const EdgeInsets.only(bottom: Spacing.sm),
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(Radii.md),
            border: Border.all(color: t.borderSubtle),
          ),
          child: ListTile(
            title: Text(
              titulo,
              style: TypographyTokens.body(t)
                  .copyWith(fontWeight: FontWeight.w600),
            ),
            subtitle: Text(
              detalle,
              style: TypographyTokens.bodySmall(t)
                  .copyWith(color: t.textSecondary),
            ),
            trailing: Icon(Icons.chevron_right, color: t.textSecondary),
            onTap: onTap,
          ),
        );

    return ListView(
      padding: const EdgeInsets.all(Spacing.lg),
      children: [
        accion(
          'Administración del salón',
          'Resumen, perfil, servicios, plan y facturación',
          () => Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => _AdministracionSalonScreen(
                salonId: salonId,
                cargarDatos: cargarDatos,
              ),
            ),
          ),
        ),
        enlace('Configuración', '/settings'),
        enlace('Ayuda y soporte', '/support'),
        const SizedBox(height: Spacing.lg),
        Text(
          'Operación de salón',
          style: TypographyTokens.bodySmall(t).copyWith(
            color: t.textSecondary,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.4,
          ),
        ),
        const SizedBox(height: Spacing.sm),
        accion(
          'Herramientas del salón',
          'Inventario, fidelización y recursos alquilables',
          () => Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => _HerramientasSalonScreen(salonId: salonId),
            ),
          ),
        ),
        accion(
          'Recordatorios por WhatsApp',
          salonId == null
              ? 'Abre primero un salón activo'
              : 'Confirmaciones y recordatorios de citas por WhatsApp',
          salonId == null
              ? null
              : () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) =>
                          WhatsappSettingsScreen(salonId: salonId!),
                    ),
                  ),
        ),
        bloqueado('Analytics', 'Se consulta por Aura'),
        const SizedBox(height: Spacing.lg),
        Text(
          'Sesión',
          style: TypographyTokens.bodySmall(t).copyWith(
            color: t.textSecondary,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.4,
          ),
        ),
        const SizedBox(height: Spacing.sm),
        Container(
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(Radii.md),
            border: Border.all(color: t.borderSubtle),
          ),
          child: ListTile(
            leading: const Icon(Icons.logout_rounded, color: Color(0xFF9E4B3D)),
            title: Text(
              'Cerrar sesión',
              style: TypographyTokens.body(t).copyWith(
                fontWeight: FontWeight.w600,
                color: const Color(0xFF9E4B3D),
              ),
            ),
            trailing: Icon(Icons.chevron_right, color: t.textSecondary),
            onTap: () async {
              final confirm = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(24)),
                  title: const Row(
                    children: [
                      Icon(Icons.exit_to_app_rounded,
                          color: Colors.redAccent, size: 28),
                      SizedBox(width: 8),
                      Text('¿Cerrar sesión?',
                          style: TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 18)),
                    ],
                  ),
                  content: const Text(
                      '¿Estás seguro de que deseas cerrar tu sesión actual?'),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Cancelar',
                          style: TextStyle(
                              color: Colors.grey,
                              fontWeight: FontWeight.bold)),
                    ),
                    ElevatedButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFFEE2E2),
                        foregroundColor: const Color(0xFFDC2626),
                        elevation: 0,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(30)),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 16, vertical: 10),
                      ),
                      child: const Text('Cerrar Sesión',
                          style: TextStyle(fontWeight: FontWeight.bold)),
                    ),
                  ],
                ),
              );
              if (confirm == true && context.mounted) {
                final navigator = Navigator.of(context);
                await AuthService.logout();
                navigator.pushNamedAndRemoveUntil(
                    '/auth/login', (route) => false);
              }
            },
          ),
        ),
      ],
    );
  }
}

// ── Pantallas de grupo (pestaña «Más») ───────────────────────────────────────

/// Fila tipo enlace (navega por ruta con nombre).
Widget _filaEnlaceRuta(
  BuildContext context,
  Token t,
  String titulo,
  String ruta, {
  String? detalle,
}) =>
    Container(
      margin: const EdgeInsets.only(bottom: Spacing.sm),
      decoration: BoxDecoration(
        color: t.surfaceLevel1,
        borderRadius: BorderRadius.circular(Radii.md),
        border: Border.all(color: t.borderSubtle),
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(Radii.md),
          onTap: () => Navigator.pushNamed(context, ruta),
          child: Padding(
            padding: const EdgeInsets.all(Spacing.lg),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        titulo,
                        style: TypographyTokens.body(t)
                            .copyWith(fontWeight: FontWeight.w600),
                      ),
                      if (detalle != null)
                        Text(
                          detalle,
                          style: TypographyTokens.bodySmall(t)
                              .copyWith(color: t.textSecondary),
                        ),
                    ],
                  ),
                ),
                Icon(Icons.chevron_right, color: t.textSecondary),
              ],
            ),
          ),
        ),
      ),
    );

/// Fila tipo acción (empuja una pantalla o queda deshabilitada si `onTap` es null).
Widget _filaAccion(
  Token t,
  String titulo,
  String detalle,
  VoidCallback? onTap,
) =>
    Container(
      margin: const EdgeInsets.only(bottom: Spacing.sm),
      decoration: BoxDecoration(
        color: t.surfaceLevel1,
        borderRadius: BorderRadius.circular(Radii.md),
        border: Border.all(color: t.borderSubtle),
        ),
      child: ListTile(
        title: Text(
          titulo,
          style: TypographyTokens.body(t).copyWith(fontWeight: FontWeight.w600),
        ),
        subtitle: Text(
          detalle,
          style: TypographyTokens.bodySmall(t)
              .copyWith(color: t.textSecondary),
        ),
        trailing: Icon(Icons.chevron_right, color: t.textSecondary),
        onTap: onTap,
      ),
    );

Widget _scaffoldGrupo(
  BuildContext context,
  String titulo,
  List<Widget> children,
) {
  final t = Token.of(context);
  return Scaffold(
    backgroundColor: t.surfaceLevel0,
    appBar: AppBar(
      backgroundColor: t.surfaceLevel1.withValues(alpha: 0.85),
      surfaceTintColor: Colors.transparent,
      foregroundColor: t.textPrimary,
      elevation: 0,
      titleSpacing: Spacing.lg,
      title: Text(
        titulo,
        style: TypographyTokens.h3(t).copyWith(fontSize: 17),
      ),
      bottom: PreferredSize(
        preferredSize: const Size.fromHeight(1),
        child: Container(height: 1, color: t.borderSubtle),
      ),
    ),
    body: GlassBackdrop(
      dark: t.surfaceLevel0.computeLuminance() < 0.3,
      child: ListView(
        padding: const EdgeInsets.all(Spacing.lg),
        children: children,
      ),
    ),
  );
}

/// Grupo «Administración del salón»: resumen, perfil, servicios, plan,
/// facturación, uso y (si se reactiva el flag) claves de integración.
class _AdministracionSalonScreen extends StatelessWidget {
  final int? salonId;
  final bool cargarDatos;
  const _AdministracionSalonScreen({this.salonId, this.cargarDatos = true});

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return _scaffoldGrupo(context, 'Administración del salón', [
      _filaEnlaceRuta(
        context,
        t,
        'Resumen del salón',
        '/salon',
        detalle: 'KPIs, equipo y ajustes',
      ),
      _filaEnlaceRuta(
        context,
        t,
        'Perfil del salón',
        '/salon/profile',
        detalle: 'Datos, ubicación y horario comercial',
      ),
      // Servicios: antes pestaña propia en la barra inferior; ahora se entra
      // desde Administración del salón.
      _filaAccion(
        t,
        'Servicios',
        'Catálogo de servicios que ofrece el salón',
        () => Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => cargarDatos
                ? const ProviderServicesScreen()
                : const Scaffold(body: _ServiciosPlaceholder()),
          ),
        ),
      ),
      _filaAccion(
        t,
        'Servicios por profesional',
        salonId == null
            ? 'Abre primero un salón activo'
            : 'Define qué servicios presta cada profesional (el cliente elige entre ellos)',
        salonId == null
            ? null
            : () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        SalonServiceProfessionalsScreen(salonId: salonId!),
                  ),
                ),
      ),
      _filaEnlaceRuta(context, t, 'Facturación del plan', '/saas/billing'),
      _filaEnlaceRuta(context, t, 'Uso del plan', '/saas/usage'),
      // Suspendido temporalmente (no visible en el menú); la pantalla y la
      // ruta /saas/api-keys siguen intactas. Reactivar: kMostrarClavesIntegracion.
      if (kMostrarClavesIntegracion)
        _filaEnlaceRuta(context, t, 'Claves de integración', '/saas/api-keys'),
    ]);
  }
}

/// Grupo «Herramientas del salón»: inventario, fidelización y recursos alquilables.
class _HerramientasSalonScreen extends StatelessWidget {
  final int? salonId;
  const _HerramientasSalonScreen({required this.salonId});

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final sinSalon = salonId == null;
    return _scaffoldGrupo(context, 'Herramientas del salón', [
      _filaAccion(
        t,
        'Inventario',
        sinSalon
            ? 'Abre primero un salón activo'
            : 'Existencias, movimientos y alertas de stock bajo',
        sinSalon
            ? null
            : () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => InventarioScreen(salonId: salonId!),
                  ),
                ),
      ),
      _filaAccion(
        t,
        'Fidelización del salón',
        sinSalon
            ? 'Abre primero un salón activo'
            : 'Configura puntos y recompensas propios para tus clientes',
        sinSalon
            ? null
            : () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => SalonLoyaltyScreen(salonId: salonId!),
                  ),
                ),
      ),
      _filaAccion(
        t,
        'Recursos alquilables',
        sinSalon
            ? 'Abre primero un salón activo'
            : 'Disponibilidad y responsables de sillas, cabinas y puestos',
        sinSalon
            ? null
            : () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => RecursosScreen(salonId: salonId!),
                  ),
                ),
      ),
    ]);
  }
}

// ── Estado vacío / error compartido ──────────────────────────────────────────

class _Estado extends StatelessWidget {
  final IconData icono;
  final String titulo;
  final String detalle;
  final Widget? accion;

  const _Estado({
    required this.icono,
    required this.titulo,
    required this.detalle,
    this.accion,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Spacing.xxl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icono, size: 40, color: t.textSecondary),
            const SizedBox(height: Spacing.lg),
            Text(
              titulo,
              textAlign: TextAlign.center,
              style: TypographyTokens.h3(t).copyWith(fontSize: 16),
            ),
            const SizedBox(height: Spacing.sm),
            Text(
              detalle,
              textAlign: TextAlign.center,
              style: TypographyTokens.bodySmall(t)
                  .copyWith(color: t.textSecondary),
            ),
            if (accion != null) ...[
              const SizedBox(height: Spacing.md),
              accion!,
            ],
          ],
        ),
      ),
    );
  }
}
