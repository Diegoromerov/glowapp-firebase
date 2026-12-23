// frontend/lib/screens/providers_screen.dart
import 'package:flutter/material.dart';
import 'invite_welcome_screen.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter_map/flutter_map.dart';
import '../services/map_tile_config.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:ui';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

import 'package:glow_core/glow_core.dart';
import '../services/address_geocoder.dart';
import '../services/ubicacion_controller.dart';
import '../utils/distancias_mapa.dart';
import '../utils/home_ranking.dart';
import '../utils/map_clustering.dart';
import '../widgets/home_results_sheet.dart';
import '../widgets/auth_gate.dart';
import '../widgets/osm_attribution_layer.dart';
import '../services/deep_link_service.dart';
import 'package:glow_core/glowguide/config/client_guide.dart';
import '../widgets/chip_club.dart';
import '../arranque_ruta.dart';

enum _LocationHelpChoice { dismiss, openSettings, enterAddress }

class ProvidersScreen extends StatefulWidget {
  const ProvidersScreen({super.key});

  @override
  State<ProvidersScreen> createState() => _ProvidersScreenState();
}

class _ProvidersScreenState extends State<ProvidersScreen>
    with TickerProviderStateMixin, WidgetsBindingObserver
    implements NavigationDelegate {
  late final MapController _mapController;
  List<ProviderModel> _allProviders = [];
  List<ProviderModel> _filteredProviders = [];
  ProviderModel? _selectedProvider;
  List<ProviderModel>? _clusterProviders;
  String _selectedCategory = 'all';
  bool _isLoading = true;
  String? _errorMessage;

  // ignore: unused_field
  bool _hasToken = false;
  // ignore: unused_field
  String? _userRole;

  // ignore: unused_field
  bool _showTutorial = false;
  // ignore: unused_field
  int _tutorialStep = 0;
  // ignore: unused_field
  bool _isMapMenuOpen = false;

  // GlowGuide Integration (I1)
  // El engine y sus dependencias son unicos: viven en GlowGuideService
  // (inicializado en main.dart) para sobrevivir a la navegacion que el propio
  // guide dispara al ejecutar `navigate(route:)`.
  late final GlowGuideEngine _glowGuideEngine;

  // Legacy Mutex state
  // ignore: unused_field
  bool _enableGlowGuide = false;
  // ignore: unused_field
  bool _enableLegacy = false;

  // Start trigger idempotency guard (I3-START)
  // ignore: unused_field
  bool _glowGuideStartScheduled = false;

  final TextEditingController _searchController = TextEditingController();
  final LatLng _bogotaCenter = const LatLng(4.6735, -74.1422);
  LatLng? _userLocation;
  bool _locationLoading = false;
  late final UbicacionController _ubicacion;
  bool _siguiendoUsuario = false;
  double _precisionMetros = 0;
  String _filtroTipo = 'todos'; // todos | salones | prestadores
  Timer? _debounceUbicacion;
  String _claveOrigen = '';
  // Zoom con el que se agruparon los pines: si cambia la escala hay que
  // reagrupar, o el número del círculo miente.
  double _zoomRender = 13.5;
  bool _soloLista = false;
  int _radioMetros = 20000;
  static const double _zoomMinimoMapa = 2;
  static const double _zoomMaximoMapa = 18;
  String _cacheClavePines = '';
  List<PinPunto> _pinesCoincidentesSeparados = const [];

  @override
  void initState() {
    super.initState();
    _mapController = MapController();
    // Arranque SIN diálogo de permisos: el controlador solo lee la ubicación
    // si el permiso ya está concedido y luego mantiene el punto azul en vivo.
    // El permiso se pide cuando toca «Mi ubicación» (ítem 11).
    _ubicacion = UbicacionController.instance;
    _ubicacion.addListener(_onUbicacionCambio);
    WidgetsBinding.instance.addObserver(this);
    _loadProviders();
    _loadUserRole();
    _ubicacion.iniciar();
    _resolveGuideMutex();
    AudienceService.currentAudience.addListener(_onAudienceChanged);

    // Motor compartido de la app (creado en main.dart). Si esta pantalla se
    // monta sin pasar por main() —por ejemplo en un test de widget— se crea
    // aqui; createEngine es idempotente por el guard de abajo.
    if (GlowGuideService.instance.engine == null) {
      GlowGuideService.instance.initialize();
      GlowGuideService.instance.createEngine(
        steps: ClientGuide.steps,
        guideId: ClientGuide.guideId,
      );
    }
    _glowGuideEngine = GlowGuideService.instance.engine!;
    _glowGuideEngine.addListener(_onGlowGuideStateChanged);
  }



  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _ubicacion.alVolverAlFrente();
    }
  }

  @override
  void dispose() {
    _debounceUbicacion?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _ubicacion.removeListener(_onUbicacionCambio);
    AudienceService.currentAudience.removeListener(_onAudienceChanged);
    _glowGuideEngine.removeListener(_onGlowGuideStateChanged);
    _searchController.dispose();
    super.dispose();
  }

  /// Mantiene sincronizados el punto azul, la cámara y la búsqueda con la
  /// única fuente de verdad (UbicacionController).
  void _onUbicacionCambio() {
    if (!mounted) return;
    final pos = _ubicacion.miUbicacion;
    final origen = _ubicacion.origenBusqueda;
    final centro = _ubicacion.centroBusqueda;

    final LatLng? nuevaPos = pos == null ? null : LatLng(pos.lat, pos.lon);
    final teniaPos = _userLocation != null;
    final cambioPos = nuevaPos == null ||
        _userLocation == null ||
        const Distance().distance(_userLocation!, nuevaPos) > 5;

    setState(() {
      _locationLoading = _ubicacion.cargando;
      if (nuevaPos != null && pos != null) {
        _userLocation = nuevaPos;
        _precisionMetros = pos.precisionMetros;
      }
    });

    // La cámara sigue al punto azul mientras el usuario no arrastre el mapa.
    if (_siguiendoUsuario && nuevaPos != null && cambioPos) {
      if (!teniaPos ||
          const Distance().distance(_mapController.camera.center, nuevaPos) >
              30) {
        _mapController.move(nuevaPos, _mapController.camera.zoom);
      }
    }

    // Nueva búsqueda si cambió el origen (manual↔gps o se movió > ~200 m).
    final clave = _claveDeOrigen(centro, origen);
    if (clave != _claveOrigen && centro != null) {
      _claveOrigen = clave;
      _debounceUbicacion?.cancel();
      _debounceUbicacion = Timer(const Duration(milliseconds: 500), () {
        if (mounted) _loadProviders();
      });
    }
  }

  String _claveDeOrigen(LatLng? centro, String origen) {
    if (centro == null) return '';
    final lat = (centro.latitude * 500).round();
    final lon = (centro.longitude * 500).round();
    return '$origen:$lat:$lon';
  }

  void _onGlowGuideStateChanged(GlowGuideState state) {
    if (!mounted) return;
    final isStep08 = state.currentStepId == 'step_08_despedida';
    if (_isMapMenuOpen != isStep08) {
      setState(() {
        _isMapMenuOpen = isStep08;
      });
    }
  }

  // ===== NavigationDelegate implementation (I1) =====

  @override
  Future<NavigationResult> navigate({
    required String routeName,
    Map<String, dynamic>? arguments,
    required Duration timeout,
  }) async {
    try {
      if (!mounted) {
        return NavigationResult.cancelled(routeName);
      }
      await Navigator.of(context).pushNamed(routeName, arguments: arguments);
      return NavigationResult.success(routeName);
    } catch (e) {
      return NavigationResult.failure(routeName, e.toString());
    }
  }

  @override
  Future<NavigationResult> returnToHome({required Duration timeout}) async {
    try {
      if (!mounted) {
        return NavigationResult.cancelled('/home');
      }
      Navigator.of(context).popUntil((route) => route.settings.name == '/home');
      return NavigationResult.success('/home');
    } catch (e) {
      return NavigationResult.failure('/home', e.toString());
    }
  }

  @override
  void cancelPending() {
    // No-op: navigation operations are short-lived and don't hold pending state
    // beyond the single push call. The ScreenVisibilityObserver handles
    // pending visibility waits separately.
  }

  @override
  void _onAudienceChanged() {
    if (mounted) {
      _filterProviders();
    }
  }

  /// Legacy Mutex: resuelve qué guía mostrar (GlowGuide o Legacy), nunca ambos.
  Future<void> _resolveGuideMutex() async {
    // Si la app se abrió desde un enlace compartido, el tour no arranca: su
    // primera acción hace `returnToHome()` (popUntil '/home') y echaba al
    // visitante de la ficha que el enlace acababa de abrir.
    if (DeepLinkService.huboEnlaceProfundo) {
      debugPrint('[GUIDE] tour omitido: la entrada fue un enlace compartido');
      return;
    }

    final prefs = await SharedPreferences.getInstance();

    // 1. New completion key = true → no guide
    final glowguideCompleted = prefs.getBool(
          PersistenceEngine.completionKeyFor(ClientGuide.guideId),
        ) ??
        false;
    if (glowguideCompleted) {
      if (mounted) {
        setState(() {
          _enableGlowGuide = false;
          _enableLegacy = false;
        });
      }
      return;
    }

    // 2. Legacy seen = true → migrate new completion → no guide
    final legacySeen = prefs.getBool(PersistenceEngine.legacyKey) ?? false;
    if (legacySeen) {
      await prefs.setBool(
        PersistenceEngine.completionKeyFor(ClientGuide.guideId),
        true,
      );
      if (mounted) {
        setState(() {
          _enableGlowGuide = false;
          _enableLegacy = false;
        });
      }
      return;
    }

    // 3. Neither completed → allow GlowGuide
    if (mounted) {
      setState(() {
        _enableGlowGuide = true;
        _enableLegacy = false;
      });
      // I3-START: programar inicio del Engine solo si corresponde
      _startGlowGuideWhenReady();
    }
  }

  /// I3-START: programa el inicio de GlowGuide de forma idempotente,
  /// después de que Home haya renderizado su primer frame.
  /// Solo consume el resultado del mutex (_enableGlowGuide); no re-resuelve
  /// persistencia ni legacy.
  void _startGlowGuideWhenReady() {
    // Guardia local contra doble scheduling
    if (_glowGuideStartScheduled) return;
    if (!_enableGlowGuide || _enableLegacy) return;

    _glowGuideStartScheduled = true;

    // Post-frame: garantizar que Home ya renderizó antes de iniciar.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // Revalidar guards en el momento real del frame
      if (!mounted) return;
      if (!_enableGlowGuide) return;
      // El tour cuenta el mapa. Si la app abrió en otra pantalla por un enlace
      // (/auth/login, una ficha compartida), se pinta encima y tapa el
      // contenido: se vio con el formulario de acceso detrás de la tarjeta.
      final rutaUrl = rutaInicialDeLaUrl;
      if (rutaUrl != null && rutaUrl != '/home') return;
      if (_glowGuideEngine.isActive ||
          _glowGuideEngine.isCompleted ||
          _glowGuideEngine.isDismissed) {
        return;
      }
      _glowGuideEngine.start();
    });
  }

  Future<void> _checkTutorial() async {
    final prefs = await SharedPreferences.getInstance();
    final seen = prefs.getBool('seen_aura_tutorial') ?? false;
    if (!seen && mounted) {
      setState(() {
        _showTutorial = true;
        _tutorialStep = 0;
      });
    }
  }

  Future<void> _completeTutorial() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('seen_aura_tutorial', true);
    if (mounted) {
      setState(() {
        _showTutorial = false;
      });
      _searchController.clear();
      _animatedMapMove(_ubicacion.centroBusqueda ?? _bogotaCenter, 13.5);
    }
  }

  /// Movimiento reducido (ítem 59): la preferencia del sistema se consulta en
  /// cada uso, no se cachea, porque el usuario puede cambiarla en caliente.
  bool get _movimientoReducido =>
      MediaQuery.maybeOf(context)?.disableAnimations ?? false;

  void _animatedMapMove(LatLng destLocation, double destZoom) {
    // Sin animación cuando el sistema pide movimiento reducido: se salta el
    // AnimationController completo en vez de animar con duración cero, para no
    // encadenar 60 fps de `move()` sobre el mapa.
    if (_movimientoReducido) {
      _mapController.move(destLocation, destZoom);
      return;
    }

    // Animate map movement smoothly over 1000 milliseconds
    final latTween = Tween<double>(
        begin: _mapController.camera.center.latitude,
        end: destLocation.latitude);
    final lngTween = Tween<double>(
        begin: _mapController.camera.center.longitude,
        end: destLocation.longitude);
    final zoomTween =
        Tween<double>(begin: _mapController.camera.zoom, end: destZoom);

    final controller = AnimationController(
        duration: const Duration(milliseconds: 1000), vsync: this);
    final animation =
        CurvedAnimation(parent: controller, curve: Curves.fastOutSlowIn);

    controller.addListener(() {
      if (mounted) {
        _mapController.move(
          LatLng(latTween.evaluate(animation), lngTween.evaluate(animation)),
          zoomTween.evaluate(animation),
        );
      }
    });

    animation.addStatusListener((status) {
      if (status == AnimationStatus.completed ||
          status == AnimationStatus.dismissed) {
        controller.dispose();
      }
    });

    controller.forward();
  }

  void _handleTutorialStepChange(int newStep) {
    setState(() {
      _tutorialStep = newStep;
    });

    if (_tutorialStep == 1 && _filteredProviders.isNotEmpty) {
      final firstProv = _filteredProviders.first;
      _animatedMapMove(LatLng(firstProv.latitude, firstProv.longitude), 15.0);
    } else {
      _animatedMapMove(_ubicacion.centroBusqueda ?? _bogotaCenter, 13.5);
    }
  }

  /// Acción del botón «Mi ubicación»: aquí sí se pide el permiso, porque hay un
  /// gesto del usuario. Cada negativa se explica y, si es definitiva, se ofrece
  /// abrir los ajustes. (ítem 11)
  Future<void> _irAMiUbicacion() async {
    setState(() => _locationLoading = true);
    final ok = await _ubicacion.activar();
    if (!mounted) return;
    setState(() => _locationLoading = false);

    if (ok) {
      final pos = _ubicacion.miUbicacion;
      if (pos != null) {
        _siguiendoUsuario = true;
        _ubicacion.siguiendoAlUsuario = true;
        _animatedMapMove(LatLng(pos.lat, pos.lon), 15.0);
      }
      return;
    }

    switch (_ubicacion.ultimoEstado) {
      case EstadoUbicacion.servicioApagado:
        await _explicarUbicacion(
          titulo: 'La ubicación del teléfono está apagada',
          mensaje:
              'Activa la ubicación para ver los prestadores que tienes cerca. '
              'Mientras tanto puedes escribir tu dirección o barrio.',
          textoAccion: 'Abrir ajustes',
          alAccionar: Geolocator.openLocationSettings,
        );
        break;
      case EstadoUbicacion.denegadaParaSiempre:
        await _explicarUbicacion(
          titulo: 'Permiso de ubicación bloqueado',
          mensaje:
              'GlowApp ya no puede pedirte la ubicación: la bloqueaste antes. '
              'Puedes habilitarla en los ajustes de la app o seguir buscando '
              'por dirección.',
          textoAccion: 'Abrir ajustes',
          alAccionar: Geolocator.openAppSettings,
        );
        break;

      case EstadoUbicacion.denegada:
      default:
        if (_ubicacion.ultimoEstado == EstadoUbicacion.denegada) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'Sin acceso a tu ubicación. Puedes escribir tu dirección para '
                'buscar cerca de ti.',
              ),
              action: SnackBarAction(
                label: 'Escribir dirección',
                onPressed: _showManualLocationPicker,
              ),
            ),
          );
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'No pudimos obtener tu ubicación. Busca por dirección o barrio.',
              ),
              action: SnackBarAction(
                label: 'Escribir dirección',
                onPressed: _showManualLocationPicker,
              ),
            ),
          );
        }
        break;
    }
  }

  /// Chips para filtrar el mapa por tipo: todos, salones o prestadores.
  Widget _buildFiltroTipo({Color? fondo}) {
    Widget chip(String valor, String texto, IconData icono) {
      final activo = _filtroTipo == valor;
      return Padding(
        padding: const EdgeInsets.only(right: 8),
        child: Material(
          color: activo
              ? const Color(0xFFD4AF37).withValues(alpha: 0.9)
              : (fondo ?? Colors.white).withValues(alpha: 0.95),
          borderRadius: BorderRadius.circular(20),
          elevation: 2,
          child: InkWell(
            borderRadius: BorderRadius.circular(20),
            onTap: () {
              setState(() {
                _filtroTipo = valor;
                _clusterProviders = null;
                _filterProviders();
              });
              AnalyticsService().logEvent(
                eventType: 'TIPO_FILTER_SELECTED',
                screenName: '/home',
                elementId: 'tipo_chip_$valor',
                metadata: {'tipo': valor},
              );
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icono,
                      size: 14,
                      color: activo ? Colors.white : const Color(0xFF6B5E55)),
                  const SizedBox(width: 4),
                  Text(
                    texto,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: activo ? Colors.white : const Color(0xFF3D2E1E),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          chip('todos', 'Todos', Icons.auto_awesome_outlined),
          chip('salones', 'Salones', Icons.storefront_rounded),
          chip('prestadores', 'Prestadores', Icons.person_outline),
        ],
      ),
    );
  }

  /// Construye el indicador de ubicación (arriba a la derecha)
  Widget _buildLocationIndicator() {
    final origen = _ubicacion.origenBusqueda;
    IconData sourceIcon;
    Color sourceColor;
    String sourceLabel;
    switch (origen) {
      case 'gps':
        sourceIcon = Icons.gps_fixed;
        sourceColor = Colors.green;
        sourceLabel = _ubicacion.desactualizado ? 'GPS (sin señal)' : 'GPS en vivo';
        break;
      case 'manual':
        sourceIcon = Icons.location_on;
        sourceColor = Colors.blue;
        sourceLabel = 'Manual';
        break;
      default:
        sourceIcon = Icons.location_off;
        sourceColor = Colors.orange;
        sourceLabel = 'Sin permiso';
    }

    final centro = _ubicacion.centroBusqueda ?? _bogotaCenter;
    final lat = centro.latitude;
    final lon = centro.longitude;

    final tarjeta = Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.95),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0xFFD4AF37).withValues(alpha: 0.5), width: 1.5),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.1),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_locationLoading)
            const Padding(
              padding: EdgeInsets.only(right: 8),
              child: SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            )
          else
            Icon(sourceIcon, color: sourceColor, size: 20),
          const SizedBox(width: 8),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'Ubicación: $sourceLabel',
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.bold,
                  color: Color(0xFF1F1A15),
                ),
              ),
              Text(
                '${lat.toStringAsFixed(4)}, ${lon.toStringAsFixed(4)}',
                style: const TextStyle(
                  fontSize: 10,
                  color: Colors.grey,
                ),
              ),
            ],
          ),
          const SizedBox(width: 8),
          if (!_locationLoading)
            InkWell(
              onTap: _locationLoading ? null : _refreshLocation,
              borderRadius: BorderRadius.circular(20),
              child: const Padding(
                padding: EdgeInsets.all(8),
                child: Icon(Icons.refresh, size: 20, color: Color(0xFFC5A052)),
              ),
            ),
        ],
      ),
    );
    // Tocar el indicador sin GPS pide la ubicación (gesto explícito).
    return GestureDetector(
      onTap: origen == 'gps' ? null : _irAMiUbicacion,
      child: tarjeta,
    );
  }

  /// Refresca la ubicación forzando una nueva lectura y reanudando el stream
  Future<void> _refreshLocation() async {
    setState(() => _locationLoading = true);
    final ok = await _ubicacion.activar();
    if (!mounted) return;
    setState(() => _locationLoading = false);

    if (ok) {
      final centro = _ubicacion.centroBusqueda;
      if (centro != null) _mapController.move(centro, 13.5);
      _loadProviders();
    } else {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('No se pudo actualizar la ubicación: ${_ubicacion.aviso ?? 'sin señal'}')),
        );
      }
    }
  }

  /// Diálogo reutilizable para explicar un permiso denegado y ofrecer ajustes.
  Future<void> _explicarUbicacion({
    required String titulo,
    required String mensaje,
    required String textoAccion,
    required Future<bool> Function() alAccionar,
  }) async {
    final decision = await showDialog<_LocationHelpChoice>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(titulo),
        content: Text(mensaje),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, _LocationHelpChoice.dismiss),
            child: const Text('Ahora no'),
          ),
          TextButton(
            onPressed: () =>
                Navigator.pop(ctx, _LocationHelpChoice.enterAddress),
            child: const Text('Escribir dirección'),
          ),
          ElevatedButton(
            onPressed: () =>
                Navigator.pop(ctx, _LocationHelpChoice.openSettings),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary),
            child: Text(textoAccion),
          ),
        ],
      ),
    );

    if (decision == _LocationHelpChoice.openSettings) {
      await alAccionar();
    } else if (decision == _LocationHelpChoice.enterAddress) {
      _showManualLocationPicker();
    }
  }

  void _showManualLocationPicker() {
    final addressController = TextEditingController(text: "Bogota, Colombia");
    bool resolving = false;

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) {
        return StatefulBuilder(builder: (context, setStateModal) {
          return AlertDialog(
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
            title: Row(
              children: [
                Icon(Icons.location_off, color: AppTheme.primary, size: 28),
                SizedBox(width: 8),
                Text(
                  'Ingresa tu Ubicación',
                  style: TextStyle(fontWeight: FontWeight.bold),
                ),
              ],
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'No pudimos acceder a tu GPS. Por favor escribe tu dirección, barrio o ciudad:',
                  style: TextStyle(fontSize: 14, color: Colors.black54),
                ),
                const SizedBox(height: 8),
                const Text(
                  'La búsqueda consulta OpenStreetMap (Nominatim) con el texto ingresado; no necesita acceder al GPS.',
                  style: TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: addressController,
                  decoration: const InputDecoration(
                    labelText: 'Dirección o Barrio',
                    hintText: 'Ej. Bogota, Colombia',
                    border: OutlineInputBorder(),
                  ),
                  enabled: !resolving,
                ),
                if (resolving) ...[
                  const SizedBox(height: 16),
                  Center(
                    child: CircularProgressIndicator(color: AppTheme.primary),
                  )
                ]
              ],
            ),
            actions: [
              TextButton(
                onPressed: resolving
                    ? null
                    : () {
                        Navigator.pop(context);
                        _ubicacion.fijarDireccionManual(
                            _bogotaCenter.latitude, _bogotaCenter.longitude);
                        _mapController.move(_bogotaCenter, 13.5);
                        _loadProviders();
                      },
                child: const Text('Usar Bogotá (Defecto)',
                    style: TextStyle(color: Color(0xFF6F5F4E))),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(20)),
                ),
                onPressed: resolving
                    ? null
                    : () async {
                        final address = addressController.text.trim();
                        if (address.isEmpty) return;

                        setStateModal(() {
                          resolving = true;
                        });

                        try {
                          final position =
                              await geocodeColombianAddress(address);
                          if (context.mounted) {
                            Navigator.pop(context);
                            _ubicacion.fijarDireccionManual(
                                position.latitude, position.longitude);
                            if (!mounted) return;
                            _mapController.move(position, 13.5);
                            _loadProviders();
                          }
                        } catch (e) {
                          setStateModal(() {
                            resolving = false;
                          });
                          if (!context.mounted) return;
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text(e.toString())),
                          );
                        }
                      },
                child: const Text('Buscar',
                    style: TextStyle(fontWeight: FontWeight.bold)),
              ),
            ],
          );
        });
      },
    );
  }

  Future<void> _loadProviders() async {
    if (!mounted) return;
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    final origen = _ubicacion.centroBusqueda;
    _claveOrigen = _claveDeOrigen(origen, _ubicacion.origenBusqueda);

    // 1. Cargar datos cacheados localmente de SecureStorage para visualización inmediata
    try {
      final String? cachedJson =
          await SecureStorageService().read('cached_providers');
      if (cachedJson != null) {
        final List<dynamic> decoded = json.decode(cachedJson);
        final cachedProviders = recalcularDistancias(
          decoded.map((jsonObj) => ProviderModel.fromJson(jsonObj)).toList(),
          origen,
        );
        if (mounted) {
          setState(() {
            _allProviders = cachedProviders;
            _filterProviders();
            _isLoading = false;
          });
        }
      }
    } catch (_) {
      // FormatException puede incluir fragmentos del JSON cacheado (nombres y
      // ubicación de prestadores); no enviar ese contenido a los logs.
      debugPrint('No se pudo leer la caché local de prestadores.');
    }

    // 2. Realizar la petición asíncrona de red para actualizar la información (con reintentos y retroceso exponencial)
    int retries = 0;
    const int maxRetries = 3;
    int delayMs = 1000;
    List<ProviderModel>? providers;

    while (retries < maxRetries) {
      try {
        providers = await ApiService.fetchProvidersSecured(
          latitude: origen?.latitude,
          longitude: origen?.longitude,
          radiusMetros: _radioMetros,
        );
        break;
      } catch (e) {
        retries++;
        if (retries >= maxRetries) {
          if (!mounted) return;
          // Si ya cargó del caché no pisamos los datos con un error
          if (_allProviders.isEmpty) {
            setState(() {
              _errorMessage = mensajeHumano(e);
              _isLoading = false;
            });
          } else {
            setState(() {
              _isLoading = false;
            });
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text('Sin conexión. Mostrando datos sin conexión.'),
                backgroundColor: AppTheme.primary,
              ),
            );
          }
          return;
        }
        debugPrint(
            'Fallo al cargar prestadores. Reintentando en ${delayMs}ms (Intento $retries de $maxRetries)...');
        await Future.delayed(Duration(milliseconds: delayMs));
        delayMs *= 2; // Retroceso exponencial
      }
    }

    if (providers != null) {
      if (!mounted) return;
      final ordenados = recalcularDistancias(providers!, origen);
      setState(() {
        _allProviders = ordenados;
        _filterProviders();
        _isLoading = false;
      });

      // 3. Guardar en caché el nuevo listado usando SecureStorage
      try {
        final rawList = providers.map((p) => p.toJson()).toList();
        await SecureStorageService()
            .write('cached_providers', json.encode(rawList));
      } catch (cacheErr) {
        debugPrint('Error guardando en caché segura: $cacheErr');
      }
    }
  }

  // Cache del agrupado: se pide una vez por pin y por cluster en cada build, y
  // recalcularlo en cada llamada sería O(n^3) con 50 prestadores.
  List<GrupoPines>? _cacheGrupos;
  String _cacheClave = '';

  /// Pines agrupados con el zoom actual.
  List<GrupoPines> _gruposPines() {
    final clave =
        '$_zoomRender|${_filteredProviders.map((p) => '${p.id}:${p.latitude},${p.longitude}').join(";")}';
    if (_cacheClave == clave && _cacheGrupos != null) return _cacheGrupos!;

    final puntos = _zoomRender >= _zoomMaximoMapa
        ? _pinesSeparados()
        : _filteredProviders
            .map((p) => PinPunto(
                  id: p.id,
                  posicion: LatLng(p.latitude, p.longitude),
                ))
            .toList();
    _cacheGrupos = agruparPines(puntos, zoom: _zoomRender);
    _cacheClave = clave;
    return _cacheGrupos!;
  }

  List<PinPunto> _pinesSeparados() {
    final clave = _filteredProviders
        .map((p) => '${p.id}:${p.latitude},${p.longitude}')
        .join(';');
    if (_cacheClavePines != clave) {
      _pinesCoincidentesSeparados = separarPinesCoincidentes(
        _filteredProviders
            .map((p) => PinPunto(
                  id: p.id,
                  posicion: LatLng(p.latitude, p.longitude),
                ))
            .toList(),
      );
      _cacheClavePines = clave;
    }
    return _pinesCoincidentesSeparados;
  }

  void _abrirAgrupacion(GrupoPines grupo) {
    final providers = _filteredProviders
        .where((p) => grupo.ids.contains(p.id))
        .toList();
    if (providers.isEmpty) return;
    setState(() => _clusterProviders = providers);
    final zoom = (_zoomRender + 2).clamp(_zoomMinimoMapa, _zoomMaximoMapa);
    if (zoom > _zoomRender) _mapController.move(grupo.centro, zoom);
  }

  void _abrirPerfilDesdeResultados(ProviderModel p) {
    setState(() {
      _selectedProvider = p;
      _soloLista = false;
      _clusterProviders = null;
    });
    AnalyticsService().logEvent(
      eventType: 'PROVIDER_CARD_TAP',
      screenName: '/home',
      elementId: p.id,
      metadata: {'metros': p.distanceMeters},
    );
    Navigator.pushNamed(context, '/provider-detail', arguments: {
      'providerId': p.id,
      'isSalon': p.isSalon,
      'providerName': p.businessName.isNotEmpty ? p.businessName : p.fullName,
      'avatarUrl': p.avatarUrl,
    });
  }

  /// Ids que se pintan como pin suelto (el resto están en un cluster).
  Set<String> _idsSueltos() =>
      _gruposPines().where((g) => !g.esCluster).expand((g) => g.ids).toSet();

  /// Sube el radio y vuelve a buscar: un mapa vacío no puede ser la respuesta.
  void _ampliarRadio() {
    if (_radioMetros >= 100000) return;
    setState(() => _radioMetros = (_radioMetros * 2).clamp(1000, 100000));
    _loadProviders();
  }

  /// Tarjeta compacta de la lista: lo justo para decidir en un vistazo.
  Widget _buildTarjetaResultado(ProviderModel p) {
    final nombre = p.businessName.isNotEmpty ? p.businessName : p.fullName;
    final km = (p.distanceMeters / 1000).toStringAsFixed(1);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFEFE8DE)),
      ),
      child: Row(
        children: [
          CircleAvatar(
            radius: 26,
            backgroundColor: const Color(0xFFF5EBE6),
            backgroundImage:
                p.avatarUrl.isNotEmpty ? NetworkImage(p.avatarUrl) : null,
            child: p.avatarUrl.isEmpty
                ? Text(
                    nombre.isNotEmpty ? nombre[0].toUpperCase() : '?',
                    style: const TextStyle(
                        fontWeight: FontWeight.bold, color: Color(0xFF8A6A2F)),
                  )
                : null,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(nombre,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: Color(0xFF1F1A15))),
                const SizedBox(height: 3),
                Row(
                  children: [
                    const Icon(Icons.star_rounded,
                        size: 13, color: Color(0xFFFBBF24)),
                    const SizedBox(width: 3),
                    Text(
                      p.ratingCount == 0
                          ? 'Nuevo'
                          : p.ratingAvg.toStringAsFixed(1),
                      style: const TextStyle(
                          fontSize: 12, color: Color(0xFF4A4036)),
                    ),
                    const SizedBox(width: 8),
                    Text('$km km',
                        style: const TextStyle(
                            fontSize: 12, color: Color(0xFF8A7F72))),
                  ],
                ),
                const SizedBox(height: 6),
                ChipDisponibilidad(proveedor: p),
              ],
            ),
          ),
          const Icon(Icons.chevron_right, color: Color(0xFFC5A052)),
        ],
      ),
    );
  }

  void _filterProviders() {
    final audience = AudienceService.currentAudience.value;

    setState(() {
      _filteredProviders = _allProviders.where((p) {
        final matchesCat = _providerMatchesCategory(p, _selectedCategory);

        bool matchesAudience = true;
        final desc = p.description.toLowerCase();
        final biz = p.businessName.toLowerCase();
        final name = p.fullName.toLowerCase();

        if (audience == AudienceMode.men) {
          final isMakeupOrNails = desc.contains('maquillaje') ||
              desc.contains('manicura') ||
              desc.contains('pedicura') ||
              desc.contains('uñas');
          final isBarberOrMen = desc.contains('barber') ||
              desc.contains('hombres') ||
              desc.contains('corte masculino') ||
              desc.contains('barba') ||
              biz.contains('barber') ||
              biz.contains('hombres') ||
              biz.contains('barba');

          matchesAudience = isBarberOrMen && !isMakeupOrNails;
        } else if (audience == AudienceMode.women) {
          matchesAudience = !desc.contains('exclusivo hombres') &&
              !biz.contains('barberia masculina');
        }

        final bool matchesTipo;
        if (_filtroTipo == 'salones') {
          matchesTipo = p.isSalon;
        } else if (_filtroTipo == 'prestadores') {
          matchesTipo = !p.isSalon;
        } else {
          matchesTipo = true;
        }

        return matchesCat && matchesAudience && matchesTipo;
      }).toList();
    });

    // Orden de producto: quien puede atender HOY primero, después franja de
    // 1 km y nota. El backend ya lo manda así; se replica aquí porque los
    // filtros de categoría y audiencia se aplican en el cliente.
    _filteredProviders = ordenarParaHome(_filteredProviders);
  }

  bool _providerMatchesCategory(ProviderModel provider, String category) {
    if (category == 'all') return true;
    final desc = provider.description.toLowerCase();
    final biz = provider.businessName.toLowerCase();
    final name = provider.fullName.toLowerCase();

    if (category == 'hair') {
      return desc.contains('hair') ||
          desc.contains('corte') ||
          desc.contains('balayage') ||
          biz.contains('hair') ||
          biz.contains('corte') ||
          name.contains('mari');
    }
    if (category == 'nails') {
      return desc.contains('nails') ||
          desc.contains('manicur') ||
          desc.contains('uña') ||
          biz.contains('nails') ||
          biz.contains('manicur') ||
          name.contains('carlos');
    }
    if (category == 'makeup') {
      return desc.contains('makeup') ||
          desc.contains('maquillaj') ||
          biz.contains('makeup') ||
          biz.contains('maquillaj');
    }
    return true;
  }

  Future<void> _loadUserRole() async {
    final token = await AuthService.getToken();
    if (mounted) {
      setState(() {
        _hasToken = token != null;
      });
    }
    if (token != null) {
      try {
        final parts = token.split('.');
        if (parts.length >= 2) {
          String payload = parts[1].replaceAll('-', '+').replaceAll('_', '/');
          while (payload.length % 4 != 0) {
            payload += '=';
          }
          final decoded = utf8.decode(base64.decode(payload));
          final data = json.decode(decoded);
          if (mounted) {
            setState(() => _userRole = data['role']);
          }
        }
      } catch (_) {}
    }
  }

  /// Navegación con puerta de sesión por acción. La home es explorable sin
  /// cuenta: solo se pide identificación cuando el destino la necesita, y se
  /// retoma la navegación después de autenticarse (antes el usuario caía en
  /// /auth/login y perdía lo que había tocado).
  Future<void> _checkAuthAndNavigate(
    String routeName, {
    bool requiereSesion = true,
  }) async {
    final accion = switch (routeName) {
      '/store' => 'comprar en GlowShop',
      '/ideas/welcome' => 'usar Glow IA+',
      '/my-bookings' => 'ver tus reservas',
      '/profile' => 'entrar a tu perfil',
      '/chat' => 'abrir tus conversaciones',
      _ => 'continuar',
    };

    // Navegar es libre en GlowShop y Glow IA+: la cuenta se pide en la accion
    // que escribe en la base (pagar, analizar la foto), no al abrir la pantalla.
    if (requiereSesion && !await AuthGate.requerir(context, accion: accion))
      return;
    if (!mounted) return;

    final result = await Navigator.pushNamed(context, routeName);
    if (result != null && result is Map<String, dynamic>) {
      if (result['action'] == 'filter_map') {
        final category = result['category'] ?? 'all';
        setState(() {
          _selectedCategory = category;
          _filterProviders();
        });
        // Auto scroll or zoom to filtered providers if needed
        if (_filteredProviders.isNotEmpty) {
          _mapController.move(
            LatLng(_filteredProviders.first.latitude,
                _filteredProviders.first.longitude),
            14.5,
          );
        }
      }
    }
  }

  void _navigateToAIChat(String message) {
    Navigator.pushNamed(
      context,
      '/chat/detail',
      arguments: {
        'partnerId': '00000000-0000-0000-0000-000000000000',
        'partnerName': 'Asistente de Belleza & Tips IA',
        'partnerRole': 'admin',
        'partnerAvatar': '',
        'initialMessage': message.trim().isNotEmpty ? message.trim() : null,
      },
    );
  }

  /*
  void _showSOSConfirmationDialog() {
    showDialog(
      context: context,
      builder: (context) {
        return AlertDialog(
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
          title: Row(
            children: [
              Icon(Icons.warning_amber_rounded,
                  color: Color(0xFFDC2626), size: 28),
              SizedBox(width: 8),
              Text(
                '🚨 ALERTA SOS',
                style: TextStyle(
                    fontWeight: FontWeight.bold, color: Color(0xFFDC2626)),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '¿Estás en peligro o necesitas asistencia inmediata?',
                style: TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                    color: Colors.black87),
              ),
              SizedBox(height: 12),
              Text(
                'Al confirmar, se enviará una alerta silenciosa con tu ubicación actual a la central de seguridad de la plataforma y te daremos la opción de llamar directamente al número de emergencias (123).',
                style: TextStyle(
                    fontSize: 13.5, height: 1.4, color: Colors.black54),
              ),
            ],
          ),
          actionsAlignment: MainAxisAlignment.spaceBetween,
          actionsPadding:
              const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(
                'Cancelar',
                style:
                    TextStyle(color: Color(0xFF6F5F4E), fontWeight: FontWeight.bold),
              ),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFDC2626),
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(20)),
                elevation: 0,
                padding:
                    const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
              ),
              onPressed: () async {
                Navigator.pop(context); // Cerrar diálogo primero
                await _triggerSOSAlert();
              },
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.security, size: 18),
                  SizedBox(width: 6),
                  Text('SÍ, ENVIAR SOS',
                      style: TextStyle(fontWeight: FontWeight.bold)),
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _triggerSOSAlert() async {
    // Decision de producto: el SOS NO pide cuenta ni sesion, nunca. Crear la
    // alerta escribe en la base, pero la regla general admite esta excepcion
    // explicita: en una emergencia cada paso extra cuesta tiempo. No agregar
    // AuthGate aqui.
    setState(() {
      _isLoading = true;
    });

    try {
      String? activeBookingId;
      // El SOS no pide cuenta, pero tampoco tiene por qué consultar un endpoint
      // privado cuando no hay sesión: sin token el 401 solo ensuciaba la consola.
      if (AuthService.sesionActivaEnMemoria) {
        try {
          final clientBookings = await ApiService.fetchClientBookings();
          final inProgressBooking = clientBookings.firstWhere(
            (b) => (b['status'] as String? ?? '').toUpperCase() == 'EN_PROGRESO',
          );
          activeBookingId = inProgressBooking['id']?.toString();
        } catch (_) {
          // Ignorar si no hay citas en progreso o si falla la búsqueda
        }
      }

      final LatLng? puntoSos = _userLocation ?? _ubicacion.centroBusqueda;
      if (puntoSos == null) {
        if (mounted) {
          setState(() => _isLoading = false);
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                  'No pudimos ubicarte. Activa la ubicación o escribe tu dirección para enviar el SOS.'),
              backgroundColor: Colors.redAccent,
            ),
          );
        }
        return;
      }
      final double lat = puntoSos.latitude;
      final double lon = puntoSos.longitude;

      AnalyticsService().logEvent(
        eventType: 'SOS_TRIGGERED',
        screenName: '/home',
        elementId: 'sos_client_fab',
        metadata: {
          'booking_id': activeBookingId,
          'latitude': lat,
          'longitude': lon,
        },
      );

      final res = await ApiService.triggerSOS(
        bookingId: activeBookingId,
        latitude: lat,
        longitude: lon,
      );

      if (!mounted) return;
      setState(() {
        _isLoading = false;
      });

      _showSOSTriggeredSheet(res['message'] ?? 'Alerta enviada correctamente.');
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _isLoading = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            e.toString().contains('401')
                ? 'La alerta no se envió: el SOS necesita una sesión iniciada. '
                    'Iniciá sesión e intentá de nuevo.'
                : 'No se pudo enviar la alerta. ${mensajeHumano(e)}',
          ),
          backgroundColor: Colors.redAccent,
        ),
      );
    }
  }

  void _showSOSTriggeredSheet(String message) {
    showModalBottomSheet(
      context: context,
      isDismissible: false,
      enableDrag: false,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) {
        return Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.only(
              topLeft: Radius.circular(28),
              topRight: Radius.circular(28),
            ),
          ),
          padding: EdgeInsets.only(
            left: 24,
            right: 24,
            top: 24,
            bottom: MediaQuery.of(context).viewInsets.bottom + 24,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.check_circle_outline,
                    color: Colors.green, size: 52),
                SizedBox(height: 12),
                Text(
                  'Alerta SOS Registrada',
                  style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 20,
                      color: Colors.black87),
                ),
                SizedBox(height: 8),
                Text(
                  message,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      color: Color(0xFF6F5F4E), fontSize: 14, height: 1.4),
                ),
                SizedBox(height: 16),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFFDC2626),
                    foregroundColor: Colors.white,
                    minimumSize: const Size(double.infinity, 48),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(24)),
                    elevation: 2,
                  ),
                  onPressed: () {
                    Navigator.pop(context);
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('📞 Marcando al 123 (Emergencias)...'),
                        backgroundColor: Color(0xFFDC2626),
                      ),
                    );
                  },
                  icon: Icon(Icons.phone_in_talk_rounded),
                  label: Text(
                     'LLAMAR A EMERGENCIAS (123)',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
                  ),
                ),
                SizedBox(height: 8),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(double.infinity, 44),
                    side: BorderSide(color: Color(0xFFE8D7D3), width: 1.5),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(22)),
                  ),
                  onPressed: () => Navigator.pop(context),
                  child: Text(
                    'Entendido / Cerrar',
                    style: TextStyle(
                        color: AppTheme.primary, fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
  */

  Future<void> _openBookingDirectly(
      BuildContext context, ProviderModel provider,
      [String? initialServiceId]) async {
    if (!provider.canReceiveBookings) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Este prestador aún está preparando su perfil y todavía no recibe reservas.',
          ),
        ),
      );
      return;
    }
    try {
      final details = await ApiService.fetchProviderDetails(provider.id);
      final services =
          (details['services'] as List?)?.cast<Map<String, dynamic>>() ?? [];
      // Un salón usa el flujo propio de salón (/salon-booking): profesional,
      // dirección fija, pago en punto físico y productos GlowApp. El flujo de
      // prestadores (/booking) no cambia.
      final providerMap = details['provider'];
      final esSalon = provider.isSalon ||
          provider.id.startsWith('salon_') ||
          (providerMap is Map &&
              (providerMap['is_salon'] == true ||
                  providerMap['is_salon']?.toString().toLowerCase() == 'true'));
      if (context.mounted) {
        Navigator.pushNamed(
          context,
          esSalon ? '/salon-booking' : '/booking',
          arguments: {
            'providerId': (details['provider']?['provider_id'] ?? details['provider']?['id'] ?? provider.id).toString(),
            'providerName': provider.businessName.isNotEmpty
                ? provider.businessName
                : provider.fullName,
            'services': services,
            'salonId': details['provider']?['salon_id']?.toString(),
            'salons': (details['salons'] as List? ?? const []),
            'initialServiceId': initialServiceId,
          },
        );
      }
    } catch (_) {
      if (context.mounted) {
        final esSalon = provider.isSalon || provider.id.startsWith('salon_');
        Navigator.pushNamed(
          context,
          esSalon ? '/salon-booking' : '/booking',
          arguments: {
            'providerId': provider.id,
            'providerName': provider.businessName.isNotEmpty
                ? provider.businessName
                : provider.fullName,
            'services': const [],
            'initialServiceId': initialServiceId,
          },
        );
      }
    }
  }

  void _showQuickViewSheet(ProviderModel provider) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) {
        return ClipRRect(
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(32),
            topRight: Radius.circular(32),
          ),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
            child: Container(
              decoration: BoxDecoration(
                color: const Color(0xFFFAF8F5)
                    .withValues(alpha: 0.92), // Nude Seda Satinado
                borderRadius: const BorderRadius.only(
                  topLeft: Radius.circular(32),
                  topRight: Radius.circular(32),
                ),
                border: Border.all(
                  color: const Color(0xFFC5A052)
                      .withValues(alpha: 0.35), // Oro Champán 871
                  width: 1.2,
                ),
                boxShadow: [
                  BoxShadow(
                    color: const Color(0xFFC5A052).withValues(alpha: 0.15),
                    blurRadius: 24,
                    offset: const Offset(0, -8),
                  ),
                ],
              ),
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: Container(
                      width: 44,
                      height: 4,
                      decoration: BoxDecoration(
                        color: const Color(0xFFC5A052).withValues(alpha: 0.4),
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(2),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: const Color(0xFFC5A052),
                            width: 2,
                          ),
                        ),
                        child: CircleAvatar(
                          radius: 28,
                          backgroundColor: const Color(0xFFF4EFEA),
                          backgroundImage: provider.avatarUrl.isNotEmpty
                              ? NetworkImage(provider.avatarUrl)
                              : null,
                          child: provider.avatarUrl.isEmpty
                              ? Text(
                                  provider.fullName.isNotEmpty
                                      ? provider.fullName[0].toUpperCase()
                                      : '?',
                                  style: const TextStyle(
                                      fontSize: 20,
                                      color: Color(0xFF8A6A2F),
                                      fontWeight: FontWeight.bold),
                                )
                              : null,
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    provider.businessName.isNotEmpty
                                        ? provider.businessName
                                        : provider.fullName,
                                    style: const TextStyle(
                                        fontFamily: 'Didot',
                                        fontWeight: FontWeight.bold,
                                        fontSize: 19,
                                        color: Color(0xFF1C1917),
                                        letterSpacing: -0.3),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                if (provider.isVerified) ...[
                                  const SizedBox(width: 4),
                                  const Icon(Icons.verified,
                                      color: Color(0xFFC5A052), size: 18),
                                ],
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              provider.fullName,
                              style: TextStyle(
                                  fontSize: 13,
                                  color: Colors.grey[700],
                                  fontWeight: FontWeight.w500),
                            ),
                          ],
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 6),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF4EFEA),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color:
                                const Color(0xFFC5A052).withValues(alpha: 0.3),
                            width: 1,
                          ),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.star,
                                color: Color(0xFFC5A052), size: 15),
                            const SizedBox(width: 4),
                            Text(
                              provider.ratingAvg.toStringAsFixed(1),
                              style: const TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.bold,
                                  color: Color(0xFF8A6A2F)),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Text(
                    provider.description,
                    style: TextStyle(
                        color: Color(0xFF6F5F4E), fontSize: 14, height: 1.4),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      const Icon(Icons.location_on,
                          color: Color(0xFFC5A052), size: 16),
                      const SizedBox(width: 4),
                      Text(
                        'A ${(provider.distanceMeters / 1000).toStringAsFixed(1)} km ${_ubicacion.origenBusqueda == 'manual' ? 'de tu búsqueda' : 'de ti'}',
                        style: TextStyle(
                            fontSize: 13,
                            color: Colors.grey[800],
                            fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  const Text(
                    'Galería del Profesional',
                    style: TextStyle(
                        fontFamily: 'Didot',
                        fontWeight: FontWeight.bold,
                        fontSize: 15,
                        color: Color(0xFF1C1917)),
                  ),
                  const SizedBox(height: 10),
                  FutureBuilder<Map<String, dynamic>>(
                    future: ApiService.fetchProviderDetails(provider.id),
                    builder: (context, snapshot) {
                      if (snapshot.connectionState == ConnectionState.waiting) {
                        return SizedBox(
                          height: 100,
                          child: Row(
                            children: List.generate(
                                2,
                                (index) => Expanded(
                                      child: Container(
                                        margin: const EdgeInsets.only(right: 8),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFF4EFEA),
                                          borderRadius:
                                              BorderRadius.circular(16),
                                        ),
                                        child: const Center(
                                          child: SizedBox(
                                            width: 20,
                                            height: 20,
                                            child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                                color: Color(0xFFC5A052)),
                                          ),
                                        ),
                                      ),
                                    )),
                          ),
                        );
                      }
                      final portfolio =
                          (snapshot.data?['portfolio'] as List<dynamic>?) ?? [];
                      if (portfolio.isEmpty) {
                        return Container(
                          height: 100,
                          width: double.infinity,
                          decoration: BoxDecoration(
                            color: const Color(0xFFF4EFEA),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(
                              color: const Color(0xFFE8E0D5),
                              width: 1,
                            ),
                          ),
                          child: const Center(
                            child: Text(
                              'No hay fotos cargadas en el portafolio',
                              style: TextStyle(
                                  color: Color(0xFF6F5F4E), fontSize: 13),
                            ),
                          ),
                        );
                      }
                      return SizedBox(
                        height: 110,
                        child: Row(
                          children: List.generate(
                              portfolio.length > 2 ? 2 : portfolio.length,
                              (idx) {
                            final item = portfolio[idx];
                            final imgUrl = item['image_url'] as String? ?? '';
                            return Expanded(
                              child: Container(
                                margin:
                                    EdgeInsets.only(right: idx == 0 ? 8 : 0),
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(
                                    color: const Color(0xFFC5A052)
                                        .withValues(alpha: 0.3),
                                    width: 1,
                                  ),
                                  image: imgUrl.isNotEmpty
                                      ? DecorationImage(
                                          image: NetworkImage(imgUrl),
                                          fit: BoxFit.cover,
                                        )
                                      : null,
                                  color: const Color(0xFFF4EFEA),
                                ),
                              ),
                            );
                          }),
                        ),
                      );
                    },
                  ),
                  const SizedBox(height: 24),
                  Row(
                    children: [
                      // Compartir desde el catálogo: el visitante recomienda sin
                      // tener que abrir la ficha. Mismo enlace con tarjeta y
                      // mismo registro que el botón de la ficha.
                      IconButton(
                        onPressed: () async {
                          final resultado = await compartirPrestador(
                            providerId: provider.id.toString(),
                            baseUrl: ApiService.baseUrl,
                            nombre: provider.businessName.isNotEmpty
                                ? provider.businessName
                                : provider.fullName,
                          );
                          if (!context.mounted) return;
                          final aviso = !resultado.compartido
                              ? 'No se abrió la hoja de compartir.'
                              : resultado.xpGanado > 0
                                  ? '¡Compartido! +${resultado.xpGanado} XP'
                                  : '¡Compartido! (el XP de hoy ya se otorgó)';
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                            content: Text(aviso),
                            behavior: SnackBarBehavior.floating,
                          ));
                        },
                        style: IconButton.styleFrom(
                          backgroundColor: const Color(0xFFF4EFEA),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16),
                            side: const BorderSide(color: Color(0xFFE8E0D5)),
                          ),
                          padding: const EdgeInsets.all(12),
                        ),
                        icon: const Icon(Icons.ios_share,
                            color: Color(0xFFC5A052), size: 20),
                        tooltip: 'Compartir perfil',
                      ),
                      const SizedBox(width: 8),
                      // Chat Directo
                      IconButton(
                        onPressed: () async {
                          // Se captura antes del await: si la peticion tarda y
                          // la pantalla se desmonta, usar `context` lanza y el
                          // boton queda muerto.
                          // Hoja en vez de redirect duro: el usuario ve por qué
                          // se le pide cuenta y, al autenticarse, sigue al chat
                          // (antes caía en /auth/login y perdía la acción).
                          if (!await AuthGate.requerir(context,
                              accion: 'escribirle a tu estilista')) {
                            return;
                          }
                          if (context.mounted) {
                            Navigator.pop(context);
                            Navigator.pushNamed(
                              context,
                              '/chat/detail',
                              arguments: {
                                'partnerId': provider.id,
                                'partnerName': provider.businessName.isNotEmpty
                                    ? provider.businessName
                                    : provider.fullName,
                                'partnerRole': 'provider',
                                'partnerAvatar': provider.avatarUrl,
                              },
                            );
                          }
                        },
                        style: IconButton.styleFrom(
                          backgroundColor: const Color(0xFFF4EFEA),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16),
                            side: const BorderSide(color: Color(0xFFE8E0D5)),
                          ),
                          padding: const EdgeInsets.all(12),
                        ),
                        icon: const Icon(Icons.chat_bubble_outline_rounded,
                            color: Color(0xFFC5A052), size: 20),
                        tooltip: 'Chat Directo',
                      ),
                      const SizedBox(width: 8),
                      // Ver Perfil Completo
                      Expanded(
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            side: const BorderSide(
                                color: Color(0xFFC5A052), width: 1.2),
                            foregroundColor: const Color(0xFF8C6F65),
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(18)),
                          ),
                          onPressed: () {
                            Navigator.pop(context);
                            Navigator.pushNamed(
                              context,
                              '/provider-detail',
                              arguments: {
                                'providerId': provider.id,
                                'isSalon': provider.isSalon,
                              },
                            );
                          },
                          child: const Text(
                            'Ver Perfil',
                            style: TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 14,
                              fontWeight: FontWeight.bold,
                              color: Color(0xFF1F1A15),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      // Reservar Cita Directa
                      Expanded(
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFFC5A052),
                            foregroundColor: const Color(0xFF14100C),
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(18)),
                            elevation: 2,
                          ),
                          onPressed: () {
                            Navigator.pop(context);
                            _openBookingDirectly(this.context, provider);
                          },
                          icon: const Icon(Icons.calendar_today_outlined,
                              size: 15, color: Color(0xFF14100C)),
                          label: Text(
                            provider.canReceiveBookings
                                ? 'Reservar Cita'
                                : 'En preparación',
                            style: const TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 14,
                              fontWeight: FontWeight.bold,
                              color: Color(0xFF14100C),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildCategorySelector() {
    final categories = [
      {'name': 'Cabello', 'value': 'hair', 'icon': Icons.content_cut_outlined},
      {'name': 'Uñas', 'value': 'nails', 'icon': Icons.brush_outlined},
      {
        'name': 'Maquillaje',
        'value': 'makeup',
        'icon': Icons.face_retouching_natural_outlined
      },
      {'name': 'Todos', 'value': 'all', 'icon': Icons.auto_awesome_outlined},
    ];
    return SizedBox(
      height: 75,
      child: ListView.builder(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        itemCount: categories.length,
        itemBuilder: (context, index) {
          final cat = categories[index];
          final val = cat['value'] as String;
          final isSelected = _selectedCategory == val;
          final iconData = cat['icon'] as IconData;

          return GestureDetector(
            onTap: () {
              setState(() {
                _selectedCategory = val;
                _filterProviders();
              });
              AnalyticsService().logEvent(
                eventType: 'CATEGORY_FILTER_SELECTED',
                screenName: '/home',
                elementId: 'category_chip_$val',
                metadata: {'category': val},
              );
            },
            child: AnimatedContainer(
              duration: _movimientoReducido
                  ? Duration.zero
                  : const Duration(milliseconds: 200),
              margin: const EdgeInsets.only(right: 20),
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: isSelected
                          ? AppTheme.primary.withValues(alpha: 0.15)
                          : Colors.grey.shade50,
                      border: Border.all(
                        color: isSelected
                            ? AppTheme.primary
                            : Colors.grey.shade200,
                        width: 1.2,
                      ),
                    ),
                    child: Icon(
                      iconData,
                      size: 20,
                      color:
                          isSelected ? AppTheme.primary : Colors.grey.shade600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    cat['name'] as String,
                    style: TextStyle(
                      color:
                          isSelected ? AppTheme.primary : Colors.grey.shade600,
                      fontWeight:
                          isSelected ? FontWeight.bold : FontWeight.normal,
                      fontSize: 11,
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildNavItem({
    Key? key,
    IconData? icon,
    String? assetPath,
    double? assetSize,
    required String label,
    required VoidCallback onTap,
    Color? color,
  }) {
    final resolvedColor = color ?? AppTheme.text;
    return Expanded(
      key: key,
      child: Material(
        color: Colors.transparent,
        // Ítem 56: la navegación propia no era un BottomNavigationBar, así que
        // el árbol de accesibilidad la veía como texto y no como botón: el
        // lector la leía y no podía activarla. Con Semantics cada ítem es un
        // botón con nombre.
        child: Semantics(
          button: true,
          label: label,
          excludeSemantics: true,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                assetPath != null
                    ? Image.asset(
                        assetPath,
                        width: assetSize ?? 28,
                        height: assetSize ?? 28,
                        fit: BoxFit.contain,
                      )
                    : Icon(icon ?? Icons.circle,
                        color: resolvedColor, size: 20),
                const SizedBox(height: 3),
                Text(
                  label,
                  textAlign: TextAlign.center,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 9.5,
                    fontWeight: FontWeight.bold,
                    color: resolvedColor,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildProminentCenterNavItem({
    IconData? icon,
    String? assetPath,
    List<Color>? gradientColors,
    Color? shadowColor,
    Color? borderColor,
    required String label,
    required VoidCallback onTap,
    Widget? iconWidget,
  }) {
    final colors = gradientColors ??
        const [
          Color(0xFFF4EFEA), // LuxeColors.nude100 por defecto
          Color(0xFFC5A052), // LuxeColors.gold871 por defecto
        ];
    final shadow = shadowColor ?? const Color(0xFFC5A052);
    final borderC = borderColor ?? Colors.white;

    return Expanded(
      child: Semantics(
        button: true,
        label: label,
        excludeSemantics: true,
        child: GestureDetector(
          onTap: onTap,
          child: Transform.translate(
            offset: const Offset(0, -14),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 50,
                  height: 50,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: LinearGradient(
                      colors: colors,
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: shadow.withValues(alpha: 0.4),
                        blurRadius: 10,
                        spreadRadius: 2,
                        offset: const Offset(0, 4),
                      ),
                    ],
                    border: Border.all(
                      color: borderC,
                      width: 2.5,
                    ),
                  ),
                  child: ClipOval(
                    child: iconWidget ??
                        (assetPath != null
                            ? Image.asset(
                                assetPath,
                                fit: BoxFit.cover,
                              )
                            : Icon(
                                icon ?? Icons.auto_awesome,
                                color: Colors.white,
                                size: 26,
                              )),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  label,
                  style: const TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    color: Color(0xFFB07D62),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  static const String _svgCalendarLuxury = '''
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#D4AF37" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <line x1="7" y1="2" x2="7" y2="5" />
  <line x1="10.3" y1="2" x2="10.3" y2="5" />
  <line x1="13.7" y1="2" x2="13.7" y2="5" />
  <line x1="17" y1="2" x2="17" y2="5" />
  <rect x="3.5" y="4" width="17" height="17" rx="3.5" />
  <line x1="3.5" y1="8.5" x2="20.5" y2="8.5" />
  <path d="M12 10.5 C12 12.8 10.6 14.2 8.5 14.5 C10.6 14.8 12 16.2 12 18.5 C12 16.2 13.4 14.8 15.5 14.5 C13.4 14.2 12 12.8 12 10.5 Z" />
</svg>
''';

  static const String _svgBagLuxury = '''
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#D4AF37" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M8.5 7.5 V5 C8.5 3.3 10 2 12 2 C14 2 15.5 3.3 15.5 5 V7.5" />
  <path d="M5.5 7.5 H18.5 L19.5 20.5 C19.5 21.3 18.8 22 18 22 H6 C5.2 22 4.5 21.3 4.5 20.5 L5.5 7.5 Z" />
  <path d="M9.8 13.2 C9.2 12.6 8.5 12.5 7.8 13 C7.1 13.5 7 14.8 7.8 15.6 C8.5 16.3 9.7 16.3 10 15.3 H8.8" />
  <path d="M12.2 16.5 L14 12.2 L15.8 16.5 M12.8 15.2 H15.2" />
  <path d="M16 10.5 L16.4 11.5 L17.5 11.8 L16.4 12.1 L16 13.1 L15.6 12.1 L14.5 11.8 L15.6 11.5 Z" stroke-width="0.9" />
</svg>
''';

  static const String _svgAuraLuxury = '''
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#D4AF37" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 3 C12 7.8 8.2 11.8 3.5 12 C8.2 12.2 12 16.2 12 21 C12 16.2 15.8 12.2 20.5 12 C15.8 11.8 12 7.8 12 3 Z" fill="#D4AF37" fill-opacity="0.18" />
  <circle cx="6.5" cy="6.5" r="0.9" fill="#D4AF37" />
  <circle cx="17.5" cy="6.5" r="0.9" fill="#D4AF37" />
  <circle cx="6.5" cy="17.5" r="0.9" fill="#D4AF37" />
  <circle cx="17.5" cy="17.5" r="0.9" fill="#D4AF37" />
</svg>
''';

  static const String _svgProfileLuxury = '''
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#D4AF37" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M11 4.5 C9.8 5 9.2 6.2 9.2 7.5 C9.2 8.5 8.7 9.2 8 10 L8.8 10.8 C8.2 11.4 8.5 12 8 12.5 C8.8 13.5 9 14.5 8.5 15.5 C9.5 17 10.5 18 11 20" />
  <path d="M11 4.5 C14.5 4.5 16.5 6.5 16.5 10 C17.8 9.2 19.5 10 19.5 12 C19.5 14 17.5 15 16 14 C15.5 16 14 17.5 12.5 18" />
  <path d="M13.5 11.5 C14.2 11.5 14.5 12.2 14.2 13 C13.8 13.5 13.2 13.5 13 13" />
  <path d="M13.8 15 L14.2 15.8 L15 16 L14.2 16.2 L13.8 17 L13.4 16.2 L12.6 16 L13.4 15.8 Z" stroke-width="0.8" fill="#D4AF37" />
  <path d="M10.5 10 L10.8 10.8 L11.6 11 L10.8 11.2 L10.5 12 L10.2 11.2 L9.4 11 L10.2 10.8 Z" stroke-width="0.8" fill="#D4AF37" />
</svg>
''';

  Widget _buildFlatNavItem({
    required Widget iconWidget,
    required String label,
    required VoidCallback onTap,
    bool isMen = false,
  }) {
    return Expanded(
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: () {
            HapticFeedback.selectionClick();
            onTap();
          },
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8.0),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SizedBox(
                  height: 26,
                  child: Center(child: iconWidget),
                ),
                const SizedBox(height: 4),
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.4,
                    color: isMen
                        ? const Color(0xFFE5C158)
                        : const Color(0xFF8C6F65),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildLuxuryCenterMedallion({
    required Widget iconWidget,
    required String label,
    required VoidCallback onTap,
    bool isMen = false,
  }) {
    bool isPressed = false;
    return Expanded(
      child: StatefulBuilder(
        builder: (ctx, setLocalState) {
          return GestureDetector(
            onTapDown: (_) => setLocalState(() => isPressed = true),
            onTapUp: (_) => setLocalState(() => isPressed = false),
            onTapCancel: () => setLocalState(() => isPressed = false),
            onTap: () {
              HapticFeedback.lightImpact();
              onTap();
            },
            child: AnimatedScale(
              scale: isPressed ? 0.93 : 1.0,
              duration: _movimientoReducido
                  ? Duration.zero
                  : const Duration(milliseconds: 120),
              curve: Curves.easeOutCubic,
              child: Transform.translate(
                  offset: const Offset(0, -18),
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 62,
                          height: 62,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            gradient: RadialGradient(
                              center: const Alignment(0.0, -0.25),
                              radius: 0.85,
                              colors: isMen
                                  ? const [
                                      Color(0xFF3D3228),
                                      Color(0xFF2A211A),
                                      Color(0xFF1E1712),
                                      Color(0xFF14100C),
                                    ]
                                  : const [
                                      Color(0xFFFFFFFF),
                                      Color(0xFFFDFBF7),
                                      Color(0xFFF5EBE1),
                                      Color(0xFFEADCCF),
                                    ],
                              stops: const [0.0, 0.35, 0.75, 1.0],
                            ),
                            boxShadow: [
                              BoxShadow(
                                color: const Color(0xFFD4AF37)
                                    .withValues(alpha: isMen ? 0.45 : 0.35),
                                blurRadius: 16,
                                spreadRadius: 2,
                                offset: const Offset(0, 6),
                              ),
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.08),
                                blurRadius: 8,
                                offset: const Offset(0, 3),
                              ),
                            ],
                            border: Border.all(
                              color: const Color(0xFFD4AF37),
                              width: 2.2,
                            ),
                          ),
                          child: Center(
                            child: Container(
                              width: 52,
                              height: 52,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: const Color(0xFFD4AF37)
                                      .withValues(alpha: 0.35),
                                  width: 1.0,
                                ),
                              ),
                              child: Center(
                                child: iconWidget,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          label,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 0.6,
                            color: isMen
                                ? const Color(0xFFE5C158)
                                : const Color(0xFFB8860B),
                          ),
                        ),
                      ],
                    ),
                  )),
            ),
          );
        },
      ),
    );
  }

  Widget _buildSneakPeekCard(ProviderModel p, bool isMen) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: isMen
            ? const Color(0xFF141210).withValues(alpha: 0.94)
            : const Color(0xFFFAF8F5).withValues(alpha: 0.95),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(
          color: const Color(0xFFD4AF37).withValues(alpha: isMen ? 0.6 : 0.45),
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: isMen ? 0.45 : 0.15),
            blurRadius: 20,
            offset: const Offset(0, 6),
          ),
          BoxShadow(
            color: const Color(0xFFD4AF37).withValues(alpha: isMen ? 0.2 : 0.1),
            blurRadius: 12,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        children: [
          GestureDetector(
            onTap: () {
              Navigator.pushNamed(
                context,
                '/provider-detail',
                arguments: {'providerId': p.id, 'isSalon': p.isSalon},
              );
            },
            child: Container(
              width: 54,
              height: 54,
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: const Color(0xFFD4AF37), width: 2),
              ),
              child: ClipOval(
                child: p.avatarUrl.isNotEmpty
                    ? Image.network(
                        p.avatarUrl,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => Container(
                          color: isMen
                              ? const Color(0xFF2A231C)
                              : const Color(0xFFE8DED1),
                          child: Center(
                            child: Text(
                              p.fullName.isNotEmpty
                                  ? p.fullName[0].toUpperCase()
                                  : '?',
                              style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 18,
                                  color: Color(0xFFD4AF37)),
                            ),
                          ),
                        ),
                      )
                    : Container(
                        color: isMen
                            ? const Color(0xFF2A231C)
                            : const Color(0xFFE8DED1),
                        child: Center(
                          child: Text(
                            p.fullName.isNotEmpty
                                ? p.fullName[0].toUpperCase()
                                : '?',
                            style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 18,
                                color: Color(0xFFD4AF37)),
                          ),
                        ),
                      ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                GestureDetector(
                  onTap: () {
                    Navigator.pushNamed(
                      context,
                      '/provider-detail',
                      arguments: {'providerId': p.id, 'isSalon': p.isSalon},
                    );
                  },
                  behavior: HitTestBehavior.opaque,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Text(
                              p.fullName.isNotEmpty
                                  ? p.fullName
                                  : p.businessName,
                              style: TextStyle(
                                fontFamily: 'CormorantGaramond',
                                fontSize: 18,
                                fontWeight: FontWeight.bold,
                                color: isMen
                                    ? const Color(0xFFFAF8F5)
                                    : const Color(0xFF1E1A16),
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.star_rounded,
                                  size: 14, color: Color(0xFFD4AF37)),
                              const SizedBox(width: 2),
                              Text(
                                p.rating > 0
                                    ? p.rating.toStringAsFixed(1)
                                    : '4.9',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.bold,
                                  color: isMen
                                      ? const Color(0xFFE5C158)
                                      : const Color(0xFF3D2E1E),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        p.businessName.isNotEmpty
                            ? p.businessName
                            : 'Estilista Profesional GlowApp',
                        style: TextStyle(
                          fontSize: 11.5,
                          color:
                              isMen ? Colors.white60 : const Color(0xFF6B5E55),
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    // Botón 1: Ver Perfil (Directo al Perfil Completo sin pestañas intermedias)
                    Expanded(
                      flex: 1,
                      child: SizedBox(
                        height: 34,
                        child: OutlinedButton(
                          onPressed: () {
                            Navigator.pushNamed(
                              context,
                              '/provider-detail',
                              arguments: {'providerId': p.id, 'isSalon': p.isSalon},
                            );
                          },
                          style: OutlinedButton.styleFrom(
                            side: const BorderSide(
                                color: Color(0xFFC5A052), width: 1.2),
                            foregroundColor: isMen
                                ? const Color(0xFFE5C158)
                                : const Color(0xFF8C6F65),
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(18)),
                          ),
                          child: const Text(
                            'Ver Perfil',
                            style: TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 13,
                              fontWeight: FontWeight.bold,
                              letterSpacing: 0.2,
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    // Botón 2: Reservar Ya (Acción directa en 2 toques)
                    Expanded(
                      flex: 1,
                      child: SizedBox(
                        height: 34,
                        child: ElevatedButton.icon(
                          onPressed: p.canReceiveBookings
                              ? () => _openBookingDirectly(context, p)
                              : null,
                          icon: const Icon(Icons.bolt_rounded,
                              size: 15, color: Color(0xFF14100C)),
                          label: Text(
                            p.canReceiveBookings ? 'Reservar Ya' : 'En preparación',
                            style: const TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 13,
                              fontWeight: FontWeight.bold,
                              color: Color(0xFF14100C),
                              letterSpacing: 0.2,
                            ),
                          ),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFFC5A052),
                            foregroundColor: const Color(0xFF14100C),
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(18)),
                            elevation: 2,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    InkWell(
                      onTap: () {
                        setState(() {
                          _selectedProvider = null;
                        });
                      },
                      borderRadius: BorderRadius.circular(18),
                      child: Padding(
                        padding: const EdgeInsets.all(4.0),
                        child: Icon(Icons.close_rounded,
                            size: 18,
                            color: isMen ? Colors.white54 : Colors.black45),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<AudienceMode>(
      valueListenable: AudienceService.currentAudience,
      builder: (context, audienceMode, child) {
        final isMen = audienceMode == AudienceMode.men;
        final useDarkMap = isMen || MapSettings.isDark;

        return Scaffold(
          backgroundColor:
              isMen ? MensTheme.obsidianBg : const Color(0xFFFAF8F5),
          body: Stack(
            children: [
              // Capa 0: Mapa a pantalla completa centrado en Bogotá (CartoDB Voyager / Dark Matter)
              FlutterMap(
                mapController: _mapController,
                options: MapOptions(
                  initialCenter: _bogotaCenter,
                  initialZoom: 13.5,
                  onPositionChanged: (camera, tieneGesto) {
                    // Solo cuando la escala cambia de verdad: un rebuild por
                    // frame haría temblar el mapa durante el gesto.
                    if ((camera.zoom - _zoomRender).abs() >= 0.1) {
                      setState(() => _zoomRender = camera.zoom);
                    }
                    // Si el usuario mueve el mapa, se deja de seguir el punto azul.
                    if (tieneGesto && _siguiendoUsuario) {
                      _siguiendoUsuario = false;
                      _ubicacion.siguiendoAlUsuario = false;
                    }
                  },
                ),
                children: [
                  if (MapTileConfig.enabled) ...[
                    TileLayer(
                    urlTemplate:
                        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                    userAgentPackageName: 'com.beautyapp.map',
                    tileBuilder: (context, tileWidget, tile) {
                      if (useDarkMap) {
                        return ColorFiltered(
                          colorFilter: const ColorFilter.matrix(<double>[
                            0.574,
                            -1.43,
                            -0.144,
                            0,
                            255,
                            -0.426,
                            -0.43,
                            -0.144,
                            0,
                            255,
                            -0.426,
                            -1.43,
                            0.856,
                            0,
                            255,
                            0,
                            0,
                            0,
                            1,
                            0,
                          ]),
                          child: tileWidget,
                        );
                      }
                      return ColorFiltered(
                        colorFilter: const ColorFilter.matrix(<double>[
                          0.65,
                          0.25,
                          0.10,
                          0,
                          15,
                          0.20,
                          0.65,
                          0.15,
                          0,
                          10,
                          0.15,
                          0.20,
                          0.50,
                          0,
                          0,
                          0,
                          0,
                          0,
                          1,
                          0,
                        ]),
                        child: tileWidget,
                      );
                    },
                    ),
                    const OsmAttributionLayer(),
                  ],
                  // Halo de precisión del punto propio (radio real en metros).
                  if (_userLocation != null && _precisionMetros > 0)
                    CircleLayer(
                      circles: [
                        CircleMarker(
                          point: _userLocation!,
                          radius: _precisionMetros.clamp(5.0, 200.0),
                          useRadiusInMeter: true,
                          color: const Color(0xFF2563EB).withValues(alpha: 0.12),
                          borderColor:
                              const Color(0xFF2563EB).withValues(alpha: 0.35),
                          borderStrokeWidth: 1,
                        ),
                      ],
                    ),
                  // Marcadores Joya de prestadores en el mapa + marcador de ubicación del usuario
                  MarkerLayer(
                    markers: [
                      // Solo se pinta un pin por grupo; los que caen encima de
                      // otro se sustituyen por un círculo con el número.
                      ..._filteredProviders
                          .where((p) => _idsSueltos().contains(p.id))
                          .map((p) {
                        final isSelected = _selectedProvider?.id == p.id;
                        final posicion = _zoomRender >= _zoomMaximoMapa
                            ? _pinesSeparados()
                                .firstWhere((pin) => pin.id == p.id)
                                .posicion
                            : LatLng(p.latitude, p.longitude);
                        return Marker(
                          width: 70,
                          height: 78,
                          point: posicion,
                          child: GestureDetector(
                            onTap: () {
                              setState(() {
                                _selectedProvider = p;
                              });
                            },
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  padding: const EdgeInsets.all(2.5),
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: isMen
                                        ? const Color(0xFF1E1A16)
                                        : const Color(0xFFFAF8F5),
                                    border: Border.all(
                                      color: isSelected
                                          ? (isMen
                                              ? const Color(0xFFE5C158)
                                              : const Color(0xFFD4AF37))
                                          : (p.isSalon
                                              ? const Color(0xFF7C3AED)
                                              : const Color(0xFFC5A052)),
                                      width: isSelected ? 3.0 : 2.0,
                                    ),
                                    boxShadow: [
                                      BoxShadow(
                                        color: const Color(0xFFD4AF37)
                                            .withValues(
                                                alpha: isSelected ? 0.6 : 0.35),
                                        blurRadius: isSelected ? 14 : 8,
                                        spreadRadius: isSelected ? 2 : 0,
                                        offset: const Offset(0, 3),
                                      ),
                                    ],
                                  ),
                                  child: CircleAvatar(
                                    radius: 19,
                                    backgroundColor: isMen
                                        ? const Color(0xFF2A231C)
                                        : (p.isSalon
                                            ? const Color(0xFFEDE9FE)
                                            : const Color(0xFFF5EBE6)),
                                    backgroundImage:
                                        (p.avatarUrl.isNotEmpty && !p.isSalon)
                                            ? NetworkImage(p.avatarUrl)
                                            : null,
                                    child: p.isSalon
                                        ? const Icon(
                                            Icons.storefront_rounded,
                                            size: 20,
                                            color: Color(0xFF7C3AED),
                                          )
                                        : p.avatarUrl.isEmpty
                                            ? Text(
                                                p.fullName.isNotEmpty
                                                    ? p.fullName[0].toUpperCase()
                                                    : '?',
                                                style: TextStyle(
                                                  fontSize: 14,
                                                  color: isMen
                                                      ? const Color(0xFFD4AF37)
                                                      : AppTheme.primary,
                                                  fontWeight: FontWeight.bold,
                                                ),
                                              )
                                            : null,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 5, vertical: 1.5),
                                  decoration: BoxDecoration(
                                    color: isMen
                                        ? const Color(0xFF141210)
                                        : const Color(0xFFFDFBF7),
                                    borderRadius: BorderRadius.circular(8),
                                    border: Border.all(
                                      color: const Color(0xFFD4AF37)
                                          .withValues(alpha: 0.6),
                                      width: 0.8,
                                    ),
                                    boxShadow: [
                                      BoxShadow(
                                        color:
                                            Colors.black.withValues(alpha: 0.2),
                                        blurRadius: 4,
                                        offset: const Offset(0, 1),
                                      ),
                                    ],
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      const Icon(Icons.star_rounded,
                                          size: 10, color: Color(0xFFD4AF37)),
                                      const SizedBox(width: 1.5),
                                      Text(
                                        p.rating > 0
                                            ? p.rating.toStringAsFixed(1)
                                            : '4.9',
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          fontWeight: FontWeight.bold,
                                          color: isMen
                                              ? const Color(0xFFE5C158)
                                              : const Color(0xFF3D2E1E),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }),
                      // Clusters: al tocarlos se acerca, que es lo que el usuario espera
                      ..._gruposPines()
                          .where((g) => g.esCluster)
                          .map((g) => Marker(
                                width: 58,
                                height: 58,
                                point: g.centro,
                                child: GestureDetector(
                                  onTap: () => _abrirAgrupacion(g),
                                  child: Container(
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: isMen
                                          ? const Color(0xFF1E1A16)
                                          : const Color(0xFFFAF8F5),
                                      border: Border.all(
                                          color: const Color(0xFFC5A052),
                                          width: 2),
                                      boxShadow: [
                                        BoxShadow(
                                          color: const Color(0xFFC5A052)
                                              .withValues(alpha: 0.35),
                                          blurRadius: 10,
                                          offset: const Offset(0, 3),
                                        ),
                                      ],
                                    ),
                                    child: Center(
                                      child: Text(
                                        '${g.ids.length}',
                                        style: TextStyle(
                                          fontSize: 17,
                                          fontWeight: FontWeight.bold,
                                          color: isMen
                                              ? const Color(0xFFD4AF37)
                                              : const Color(0xFF1F1A15),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              )),
                    ],
                  ),
                  // El punto propio va en su propia capa, DESPUÉS de pines y
                  // clusters, para que nunca lo tape un marcador encima.
                  if (_userLocation != null)
                    MarkerLayer(
                      markers: [
                        Marker(
                          width: 34,
                          height: 34,
                          point: _userLocation!,
                          child: Container(
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Colors.white,
                              border: Border.all(color: Colors.white, width: 3),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.3),
                                  blurRadius: 6,
                                  offset: const Offset(0, 2),
                                ),
                              ],
                            ),
                            child: Center(
                              child: Container(
                                width: 18,
                                height: 18,
                                decoration: const BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: Color(0xFF2563EB),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                ],
              ),

              // Indicador de ubicación (debajo de los chips, sobre el mapa).
              Positioned(
                top: MediaQuery.of(context).padding.top + 158,
                left: 16,
                child: _buildLocationIndicator(),
              ),

              // Capa 0.5: el Club a la vista. Va después del mapa para pintarse
              // encima y antes del buscador para no taparlo.
              Positioned(
                top: MediaQuery.of(context).padding.top + 118,
                right: 16,
                child: const ChipClub(),
              ),

              // Filtro por tipo (todos / salones / prestadores) sobre el mapa.
              Positioned(
                top: MediaQuery.of(context).padding.top + 118,
                left: 16,
                right: 96,
                child: _buildFiltroTipo(),
              ),

              // Capa 1: Floating Transaccional Search Bar with Audience Toggle
              Positioned(
                top: MediaQuery.of(context).padding.top + 12,
                left: 16,
                right: 16,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    // Selector Global de Audiencia (Hombres / Mujeres / Todos)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 8.0),
                      child: AudienceToggleWidget(compact: false),
                    ),
                    Container(
                      height: 54,
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      decoration: BoxDecoration(
                        color: isMen
                            ? const Color(0xFF141210).withValues(alpha: 0.94)
                            : const Color(0xFFFAF8F5).withValues(alpha: 0.95),
                        borderRadius: BorderRadius.circular(30),
                        border: Border.all(
                          color: const Color(0xFFD4AF37)
                              .withValues(alpha: isMen ? 0.6 : 0.45),
                          width: 1.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black
                                .withValues(alpha: isMen ? 0.4 : 0.08),
                            blurRadius: 16,
                            offset: const Offset(0, 4),
                          ),
                        ],
                      ),
                      child: Row(
                        children: [
                          InkWell(
                            onTap: () {
                              if (_searchController.text.trim().isNotEmpty) {
                                _navigateToAIChat(_searchController.text);
                              }
                            },
                            borderRadius: BorderRadius.circular(20),
                            child: const Padding(
                              padding: EdgeInsets.all(8.0),
                              child:
                                  Icon(Icons.search, color: Color(0xFFD4AF37)),
                            ),
                          ),
                          const SizedBox(width: 2),
                          Expanded(
                            child: TextField(
                              controller: _searchController,
                              textCapitalization: TextCapitalization.sentences,
                              style: TextStyle(
                                color: isMen
                                    ? Colors.white
                                    : const Color(0xFF1E1A16),
                                fontSize: 13,
                              ),
                              decoration: InputDecoration(
                                hintText: isMen
                                    ? 'Buscar estilista o servicio... ✨'
                                    : '¿Qué ritual deseas hoy? Pregunta a Aura ✨',
                                hintStyle: TextStyle(
                                  fontSize: 12.0,
                                  color: isMen
                                      ? const Color(0xFFD4AF37)
                                          .withValues(alpha: 0.75)
                                      : const Color(0xFF6B5E55)
                                          .withValues(alpha: 0.8),
                                  letterSpacing: 0.1,
                                ),
                                contentPadding:
                                    const EdgeInsets.symmetric(vertical: 10),
                                border: InputBorder.none,
                              ),
                              onSubmitted: (val) {
                                if (val.trim().isNotEmpty) {
                                  _navigateToAIChat(val);
                                }
                              },
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),

              // Modo lista: el mismo componente que la bandeja, a pantalla completa.
              // Sirve para redes lentas (no descarga tiles) y para lectores de
              // pantalla, que no pueden recorrer un mapa.
              if (_soloLista || _clusterProviders != null)
                Positioned.fill(
                  child: Container(
                    color:
                        isMen ? MensTheme.obsidianBg : const Color(0xFFFAF8F5),
                    child: HomeResultsSheet(
                      proveedores: _clusterProviders ?? _filteredProviders,
                      tamanoInicial: 0.9,
                      // Tocar la tarjeta lleva al perfil del prestador. Se marca
                      // como seleccionado para que el mapa lo destaque al volver.
                      // La ruta espera un Map: pasar el id suelto revienta el cast.
                      onSelect: _abrirPerfilDesdeResultados,
                      onPosicion: (_) {},
                      construirTarjeta: _buildTarjetaResultado,
                      mensajeVacio: 'No hay prestadores en este radio.',
                      onAmpliarRadio: _ampliarRadio,
                      header: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                        child: _buildFiltroTipo(),
                      ),
                    ),
                  ),
                ),

              // Boton para alternar mapa / lista.
              // Va sobre el dock (72 de alto + 16 de margen) y sube cuando aparece la
              // tarjeta del prestador seleccionado, que ocupa ese mismo espacio.
              // Se oculta con el menú de capas abierto: ese menú crece hacia arriba
              // y ocuparía el mismo sitio.
              // Mismo boton que el de capas (tamano completo, dorado de marca, borde
              // circular y misma elevacion) y en la misma columna: right 20, y justo
              // encima suyo (56 de alto + 12 de aire).
              if (!_isMapMenuOpen)
                Positioned(
                  right: 20,
                  bottom: MediaQuery.of(context).padding.bottom +
                      (_selectedProvider != null && !_soloLista ? 224 : 104) +
                      68,
                  child: FloatingActionButton(
                    heroTag: 'toggle_lista',
                    tooltip: _soloLista ? 'Ver mapa' : 'Ver lista',
                    backgroundColor: AppTheme.primary,
                    foregroundColor: Colors.white,
                    elevation: 4,
                    shape: const CircleBorder(),
                    onPressed: () {
                      setState(() => _soloLista = !_soloLista);
                      AnalyticsService().logEvent(
                        eventType: _soloLista ? 'MAP_MODE_OFF' : 'MAP_MODE_ON',
                        screenName: '/home',
                      );
                    },
                    child: Icon(
                      _soloLista ? Icons.map_outlined : Icons.view_list_rounded,
                      size: 24,
                    ),
                  ),
                ),

              // Capa 2: Floating Sneak-Peek Card (Selected Stylist Preview)
              if (_selectedProvider != null && !_soloLista)
                Positioned(
                  bottom: MediaQuery.of(context).padding.bottom + 98,
                  left: 16,
                  right: 16,
                  child: _buildSneakPeekCard(_selectedProvider!, isMen),
                ),

              // Capa 3: Luxury Navigation Dock (Haute Horlogerie & Quiet Luxury)
              if (!_soloLista)
                Positioned(
                  bottom: MediaQuery.of(context).padding.bottom + 16,
                  left: 16,
                  right: 16,
                  child: Container(
                    height: 72,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      color: isMen
                          ? const Color(0xFF141210).withValues(alpha: 0.95)
                          : const Color(0xFFFDFBF7),
                      borderRadius: BorderRadius.circular(36),
                      border: Border.all(
                          color: const Color(0xFFD4AF37)
                              .withValues(alpha: isMen ? 0.6 : 0.5),
                          width: 1.5),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black
                              .withValues(alpha: isMen ? 0.45 : 0.08),
                          blurRadius: 20,
                          offset: const Offset(0, 8),
                        ),
                        BoxShadow(
                          color: const Color(0xFFD4AF37)
                              .withValues(alpha: isMen ? 0.25 : 0.15),
                          blurRadius: 10,
                          offset: const Offset(0, 2),
                        ),
                      ],
                    ),
                    child: Row(
                      children: [
                        // Botón 1: Citas
                        _buildFlatNavItem(
                          iconWidget: Image.asset(
                            'assets/icons/glow/nav_citas_dock.webp',
                            width: 28,
                            height: 28,
                            fit: BoxFit.contain,
                          ),
                          label: 'Citas',
                          onTap: () => _checkAuthAndNavigate('/my-bookings'),
                          isMen: isMen,
                        ),

                        // Botón 2: GlowShop (gobernado por bandera glowstore)
                        if (FeatureFlags.instance.activo('glowstore'))
                          _buildFlatNavItem(
                            iconWidget: Image.asset(
                              'assets/icons/glow/nav_glowshop_dock.webp',
                              width: 28,
                              height: 28,
                              fit: BoxFit.contain,
                            ),
                            label: 'GlowShop',
                            onTap: () => _checkAuthAndNavigate('/store',
                                requiereSesion: false),
                            isMen: isMen,
                          ),

                        // Botón 3: Glow IA+ (Medallón Central Elevado)
                        _buildLuxuryCenterMedallion(
                          iconWidget: Image.asset(
                            'assets/icons/glow/nav_glow_ia_dock.webp',
                            width: 32,
                            height: 32,
                            fit: BoxFit.contain,
                          ),
                          label: 'Glow IA+',
                          onTap: () => _checkAuthAndNavigate('/ideas/welcome',
                              requiereSesion: false),
                          isMen: isMen,
                        ),

                        // Botón 4: Perfil
                        _buildFlatNavItem(
                          iconWidget: Image.asset(
                            'assets/icons/glow/nav_perfil_dock.webp',
                            width: 28,
                            height: 28,
                            fit: BoxFit.contain,
                          ),
                          label: 'Perfil',
                          onTap: () => _checkAuthAndNavigate('/profile'),
                          isMen: isMen,
                        ),
                      ],
                    ),
                  ),
                ),

              // Capa: Ajustes de Mapa (Speed Dial Expandible con Capas y Chat)
              Positioned(
                right: 20,
                bottom: MediaQuery.of(context).padding.bottom +
                    (_selectedProvider != null ? 224 : 104),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    // Mi Ubicación: siempre visible, sin abrir el menú de capas.
                    FloatingActionButton.small(
                      heroTag: 'my_location_fab',
                      tooltip: 'Mi ubicación',
                      onPressed: _irAMiUbicacion,
                      backgroundColor: AppTheme.surface,
                      foregroundColor: AppTheme.primary,
                      elevation: 3,
                      shape: const CircleBorder(),
                      child: const Icon(Icons.my_location, size: 20),
                    ),
                    const SizedBox(height: 10),
                    if (_isMapMenuOpen) ...[
                      // Botón 1: Chat y Asistencia
                      FloatingActionButton.small(
                        heroTag: 'home_chat_integrated_fab',
                        tooltip: 'Mensajes y Asistencia',
                        onPressed: () {
                          HapticFeedback.selectionClick();
                          showModalBottomSheet(
                            context: context,
                            backgroundColor: Colors.transparent,
                            builder: (ctx) => Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 20, vertical: 16),
                              decoration: const BoxDecoration(
                                color: Color(0xFFFAF8F5),
                                borderRadius: BorderRadius.vertical(
                                    top: Radius.circular(24)),
                                boxShadow: [
                                  BoxShadow(
                                    color: Color(0x1A000000),
                                    blurRadius: 16,
                                    offset: Offset(0, -4),
                                  ),
                                ],
                              ),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    width: 40,
                                    height: 4,
                                    decoration: BoxDecoration(
                                      color: Colors.grey[300],
                                      borderRadius: BorderRadius.circular(2),
                                    ),
                                  ),
                                  const SizedBox(height: 16),
                                  const Text(
                                    'Canales de Chat y Asistencia',
                                    style: TextStyle(
                                      fontFamily: 'CormorantGaramond',
                                      fontSize: 20,
                                      fontWeight: FontWeight.bold,
                                      color: Color(0xFF1F1A15),
                                    ),
                                  ),
                                  const SizedBox(height: 14),
                                  ListTile(
                                    shape: RoundedRectangleBorder(
                                        borderRadius:
                                            BorderRadius.circular(16)),
                                    tileColor: Colors.white,
                                    leading: Container(
                                      padding: const EdgeInsets.all(8),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFF3D59B)
                                            .withValues(alpha: 0.3),
                                        borderRadius: BorderRadius.circular(12),
                                      ),
                                      child: const Icon(
                                          Icons.chat_bubble_outline_rounded,
                                          color: Color(0xFFC5A052)),
                                    ),
                                    title: const Text(
                                      'Bandeja de Mensajes GlowApp',
                                      style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 14),
                                    ),
                                    subtitle: const Text(
                                      'Chats activos con tus estilistas y reservas',
                                      style: TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF6B5E55)),
                                    ),
                                    trailing: const Icon(
                                        Icons.arrow_forward_ios,
                                        size: 14,
                                        color: Color(0xFFC5A052)),
                                    onTap: () {
                                      Navigator.pop(ctx);
                                      _checkAuthAndNavigate('/chat');
                                    },
                                  ),
                                  const SizedBox(height: 10),
                                  ListTile(
                                    shape: RoundedRectangleBorder(
                                        borderRadius:
                                            BorderRadius.circular(16)),
                                    tileColor: Colors.white,
                                    leading: Container(
                                      padding: const EdgeInsets.all(8),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFF25D366)
                                            .withValues(alpha: 0.15),
                                        borderRadius: BorderRadius.circular(12),
                                      ),
                                      child: const Icon(
                                          Icons.support_agent_rounded,
                                          color: Color(0xFF25D366)),
                                    ),
                                    title: const Text(
                                      'ATENCIÓN VÍA WHATSAPP',
                                      style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 14),
                                    ),
                                    subtitle: const Text(
                                      'Atención personalizada (+57 350 208 5733)',
                                      style: TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF6B5E55)),
                                    ),
                                    trailing: const Icon(
                                        Icons.arrow_forward_ios,
                                        size: 14,
                                        color: Color(0xFF25D366)),
                                    onTap: () async {
                                      // Antes solo mostraba «Conectando…» y no abría
                                      // nada: el usuario quedaba esperando un chat
                                      // que nunca empezaba.
                                      Navigator.pop(ctx);
                                      final ok = await launchUrl(
                                        Uri.parse(
                                            'https://wa.me/573502085733?text='
                                            'Hola%2C%20necesito%20ayuda%20con%20GlowApp'),
                                        mode: LaunchMode.externalApplication,
                                      );
                                      if (!ok && context.mounted) {
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                          const SnackBar(
                                            content: Text(
                                                'No se pudo abrir WhatsApp. Escríbenos a soporte@glowapp.co'),
                                            backgroundColor: Color(0xFF8C6F65),
                                          ),
                                        );
                                      }
                                    },
                                  ),
                                  const SizedBox(height: 8),
                                ],
                              ),
                            ),
                          );
                        },
                        backgroundColor: AppTheme.surface,
                        foregroundColor: const Color(0xFF25D366),
                        elevation: 3,
                        shape: const CircleBorder(),
                        child: const Icon(
                          Icons.chat_bubble_outline_rounded,
                          size: 20,
                        ),
                      ),
                      const SizedBox(height: 10),
                      // Botón 2: Reiniciar Tutorial GlowGuide
                      FloatingActionButton.small(
                        heroTag: 'glowguide_tutorial_restart_fab',
                        tooltip: 'Ver Tutorial GlowGuide',
                        onPressed: () {
                          HapticFeedback.selectionClick();
                          setState(() {
                            _isMapMenuOpen = false;
                          });
                          GlowGuideService.instance.engine?.forceRestart();
                        },
                        backgroundColor: AppTheme.surface,
                        foregroundColor: const Color(0xFFC5A052),
                        elevation: 3,
                        shape: const CircleBorder(),
                        child: const Icon(
                          Icons.play_circle_fill_rounded,
                          size: 20,
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                    // Botón principal de menú expandible (Capas)
                    FloatingActionButton(
                      heroTag: 'map_settings_toggle_fab',
                      tooltip: 'Capas y Opciones',
                      onPressed: () {
                        setState(() {
                          _isMapMenuOpen = !_isMapMenuOpen;
                        });
                      },
                      backgroundColor: AppTheme.primary,
                      foregroundColor: Colors.white,
                      elevation: 4,
                      shape: const CircleBorder(),
                      child: Icon(
                        _isMapMenuOpen ? Icons.close : Icons.layers_outlined,
                        size: 24,
                      ),
                    ),
                  ],
                ),
              ),

              // Indicador de carga discreto no bloqueante
              if (_isLoading)
                Positioned(
                  top: MediaQuery.of(context).padding.top,
                  left: 0,
                  right: 0,
                  child: const LinearProgressIndicator(
                    backgroundColor: Colors.transparent,
                    color: Color(0xFFD4AF37),
                    minHeight: 3,
                  ),
                ),

              // Alerta de Error
              if (_errorMessage != null)
                Positioned(
                  bottom: 100,
                  left: 20,
                  right: 20,
                  child: Card(
                    color: Colors.red[50],
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16)),
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Row(
                        children: [
                          const Icon(Icons.error_outline, color: Colors.red),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              'No se pudo conectar: $_errorMessage',
                              style: TextStyle(
                                  color: Colors.red[800], fontSize: 13),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Actualizar',
                            icon: const Icon(Icons.refresh, color: Colors.red),
                            onPressed: _loadProviders,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              // Capa: Tutorial interactivo guiado por Aura (LEGACY)
              // Legacy Mutex: solo se renderiza cuando _enableLegacy es true.
              if (_enableLegacy && _showTutorial) _buildTutorialOverlay(),

              // El presenter de GlowGuide NO se monta aqui: vive en GlowGuideHost
              // (MaterialApp.builder), encima del Navigator, para que el video siga
              // visible mientras el guide navega a Citas, GlowShop, GlowIA, etc.
            ],
          ),
        );
      },
    );
  }

  Widget _buildTutorialOverlay() {
    final double topPadding = MediaQuery.of(context).padding.top;

    // Contenido dinámico según el paso (0 al 3)
    String stepTitle = '';
    String stepDescription = '';
    Widget? highlightWidget;
    Widget centerGraphic = const SizedBox.shrink();

    if (_tutorialStep == 0) {
      stepTitle = '¡Te doy la bienvenida! 🌸';
      stepDescription =
          'Hola, soy Aura, tu asistente personal de belleza. Permíteme guiarte en este recorrido interactivo por GlowApp.';
      centerGraphic = Container(
        width: 140,
        height: 140,
        decoration: BoxDecoration(
          color: Colors.white,
          shape: BoxShape.circle,
          border: Border.all(color: const Color(0xFFD4AF37), width: 3.5),
          image: const DecorationImage(
            image: AssetImage('assets/images/avatar_aura.webp'),
            fit: BoxFit.cover,
          ),
        ),
      );
    } else if (_tutorialStep == 1) {
      stepTitle = '1. Estilistas en el Mapa';
      stepDescription =
          'Los estilistas disponibles cerca de tu zona se muestran como círculos con sus fotos. ¡Toca el marcador de Ana Silva para ver su perfil!';
      // Destacamos un marcador del mapa (simulando un toque)
      highlightWidget = Center(
        child: IgnorePointer(
          child: Container(
            width: 70,
            height: 70,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(color: const Color(0xFFD4AF37), width: 3),
              boxShadow: [
                BoxShadow(
                  color: const Color(0xFFD4AF37).withValues(alpha: 0.6),
                  blurRadius: 20,
                  spreadRadius: 6,
                ),
              ],
            ),
            child:
                const Icon(Icons.touch_app, color: Color(0xFFD4AF37), size: 36),
          ),
        ),
      );
    } else if (_tutorialStep == 2) {
      stepTitle = '2. Perfil Profesional y Portafolio';
      stepDescription =
          'Explora la galería de fotos certificadas de trabajos anteriores, opiniones reales y su catálogo de servicios de belleza disponibles.';
      // Renderizamos el perfil detallado del proveedor simulado
      highlightWidget = Positioned(
        top: topPadding + 20,
        left: 20,
        right: 20,
        bottom: MediaQuery.of(context).size.height * 0.45,
        child: Card(
          elevation: 8,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                height: 90,
                decoration: const BoxDecoration(
                  image: DecorationImage(
                    image: AssetImage('assets/images/logo_maestro_v5.webp'),
                    fit: BoxFit.cover,
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: const BoxDecoration(
                        shape: BoxShape.circle,
                        image: DecorationImage(
                          image:
                              AssetImage('assets/images/logo_maestro_v3.webp'),
                          fit: BoxFit.cover,
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Ana Silva',
                            style: TextStyle(
                                fontWeight: FontWeight.bold,
                                color: AppTheme.text)),
                        Text('Estilista Capilar Profesional',
                            style: TextStyle(
                                fontSize: 11, color: Color(0xFF6F5F4E))),
                      ],
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Padding(
                padding: EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Text(
                  'Servicios Disponibles:',
                  style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 13,
                      color: AppTheme.text),
                ),
              ),
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  children: [
                    _buildMockServiceTile(
                        'Corte de Cabello Dama', '\$45.000 COP'),
                    _buildMockServiceTile(
                        'Peinado Especial Fiesta', '\$60.000 COP'),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    } else if (_tutorialStep == 3) {
      stepTitle = '3. Reserva y Pago Seguro';
      stepDescription =
          'Selecciona el día y la hora de tu conveniencia. El pago se procesa por Wompi Bancolombia en modo garantía: el dinero solo se libera cuando ingreses el PIN OTP al finalizar el servicio.';
      centerGraphic = Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFEAEFEA),
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: const Color(0xFF4A5D4E), width: 2),
        ),
        child: const Column(
          children: [
            Icon(Icons.security, color: Color(0xFF4A5D4E), size: 48),
            SizedBox(height: 8),
            Text(
              'Transacción Segura de Pago',
              style: TextStyle(
                  fontWeight: FontWeight.bold, color: Color(0xFF4A5D4E)),
            ),
            SizedBox(height: 4),
            Text(
              'Depósito de Garantía Wompi Activo\nMonto total: \$45.000 COP',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11, color: Color(0xFF4A5D4E)),
            ),
          ],
        ),
      );
    }

    return Stack(
      children: [
        // Fondo translúcido que bloquea clics traseros
        GestureDetector(
          onTap: () {},
          child: Container(
            color: Colors.black.withValues(alpha: 0.7),
          ),
        ),

        // Elemento destacado si aplica en el paso
        if (highlightWidget != null) highlightWidget,

        // Botón "Omitir" rápido en la esquina superior derecha
        Positioned(
          top: topPadding + 16,
          right: 16,
          child: FloatingActionButton.small(
            heroTag: 'tutorial_skip_fab',
            onPressed: _completeTutorial,
            backgroundColor: Colors.white.withValues(alpha: 0.9),
            foregroundColor: AppTheme.text,
            child: const Icon(Icons.close, size: 20),
          ),
        ),

        // Tarjeta interactiva de Aura (centrada en el paso 0, inferior en los demás)
        AnimatedPositioned(
          duration: _movimientoReducido
              ? Duration.zero
              : const Duration(milliseconds: 300),
          curve: Curves.easeInOut,
          left: 20,
          right: 20,
          bottom: _tutorialStep == 0
              ? MediaQuery.of(context).size.height * 0.25
              : 20,
          child: Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(28),
              border: Border.all(
                  color: AppTheme.accent.withValues(alpha: 0.4), width: 1.5),
              boxShadow: AppTheme.glassShadow,
            ),
            child: AnimatedSize(
              duration: _movimientoReducido
                  ? Duration.zero
                  : const Duration(milliseconds: 250),
              curve: Curves.easeInOut,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AnimatedSwitcher(
                    duration: _movimientoReducido
                        ? Duration.zero
                        : const Duration(milliseconds: 250),
                    child: centerGraphic is! SizedBox
                        ? Container(
                            key: ValueKey<int>(_tutorialStep),
                            margin: const EdgeInsets.only(bottom: 20),
                            child: centerGraphic,
                          )
                        : const SizedBox.shrink(),
                  ),
                  AnimatedSwitcher(
                    duration: _movimientoReducido
                        ? Duration.zero
                        : const Duration(milliseconds: 250),
                    child: Row(
                      key: ValueKey<int>(_tutorialStep),
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (_tutorialStep > 0) ...[
                          Container(
                            width: 58,
                            height: 58,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              border: Border.all(
                                  color: const Color(0xFFD4AF37), width: 2.0),
                              image: const DecorationImage(
                                image: AssetImage(
                                    'assets/images/avatar_aura.webp'),
                                fit: BoxFit.cover,
                              ),
                            ),
                          ),
                          const SizedBox(width: 16),
                        ],
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                stepTitle,
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.bold,
                                  color: AppTheme.text,
                                  letterSpacing: -0.5,
                                ),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                stepDescription,
                                style: TextStyle(
                                  fontSize: 14,
                                  color: Colors.grey[700],
                                  height: 1.4,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),

                  /// Indicador de progreso con 4 puntos interactivos
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: List.generate(4, (index) {
                      final bool isActive = _tutorialStep == index;
                      return AnimatedContainer(
                        duration: _movimientoReducido
                            ? Duration.zero
                            : const Duration(milliseconds: 250),
                        margin: const EdgeInsets.symmetric(horizontal: 4),
                        width: isActive ? 12 : 8,
                        height: 8,
                        decoration: BoxDecoration(
                          color: isActive
                              ? AppTheme.primary
                              : const Color(0xFFE5CECA),
                          borderRadius: BorderRadius.circular(4),
                        ),
                      );
                    }),
                  ),
                  const SizedBox(height: 20),

                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      TextButton(
                        onPressed: _completeTutorial,
                        child: Text(
                          'Saltar',
                          style: TextStyle(
                            color: Colors.grey[500],
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      Row(
                        children: [
                          if (_tutorialStep > 0)
                            Padding(
                              padding: const EdgeInsets.only(right: 8),
                              child: OutlinedButton(
                                style: OutlinedButton.styleFrom(
                                  side: BorderSide(color: AppTheme.accent),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(20),
                                  ),
                                ),
                                onPressed: () => _handleTutorialStepChange(
                                    _tutorialStep - 1),
                                child: Text(
                                  'Atrás',
                                  style: TextStyle(color: AppTheme.text),
                                ),
                              ),
                            ),
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AppTheme.primary,
                              foregroundColor: Colors.white,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(20),
                              ),
                              elevation: 0,
                            ),
                            onPressed: () {
                              if (_tutorialStep < 3) {
                                _handleTutorialStepChange(_tutorialStep + 1);
                              } else {
                                _completeTutorial();
                              }
                            },
                            child: Text(
                              _tutorialStep == 3 ? 'Finalizar' : 'Siguiente',
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  // Helpers para los Mocks Visuales del Tutorial
  Widget _buildMockServiceTile(String title, String price) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: Colors.grey[50],
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.grey[200]!),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(title,
                style:
                    const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
            Text(price,
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                    color: AppTheme.primary)),
          ],
        ),
      ),
    );
  }
}
