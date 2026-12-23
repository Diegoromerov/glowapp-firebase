// apps/glow_client/lib/services/ubicacion_controller.dart
//
// Fuente única de verdad de la ubicación en la app cliente:
//   · `miUbicacion`     → GPS del dispositivo (punto azul del mapa), en vivo.
//   · `direccionManual` → dirección que el usuario escribió para buscar.
// El GPS nunca pisa la dirección manual y la dirección manual nunca borra el
// punto azul. Si el stream falla o no hay permiso, se avisa sin borrar el último
// punto conocido.

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:latlong2/latlong.dart';
import 'package:glow_core/glow_core.dart';

typedef FuenteDisponible = Future<ResultadoUbicacion> Function();
typedef FuenteSolicitar = Future<ResultadoUbicacion> Function();
typedef FuenteObservar = Stream<PosicionDispositivo> Function();

class UbicacionController extends ChangeNotifier {
  UbicacionController({
    FuenteDisponible? disponible,
    FuenteSolicitar? solicitar,
    FuenteObservar? observar,
  })  : _disponible = disponible ?? ubicacionDisponible,
        _solicitar = solicitar ?? solicitarUbicacion,
        _observar = observar ?? observarUbicacion;

  /// Instancia compartida por la app (patrón de GlowGuideService).
  static final UbicacionController instance = UbicacionController();

  final FuenteDisponible _disponible;
  final FuenteSolicitar _solicitar;
  final FuenteObservar _observar;

  PosicionDispositivo? _miUbicacion;
  LatLng? _direccionManual;
  bool _siguiendo = false;
  bool _activo = false;
  bool _cargando = false;
  bool _permisoConcedido = false;
  EstadoUbicacion? _ultimoEstado;
  String? _aviso;
  StreamSubscription<PosicionDispositivo>? _sub;
  Timer? _reloj;

  PosicionDispositivo? get miUbicacion => _miUbicacion;
  LatLng? get direccionManual => _direccionManual;
  bool get siguiendoAlUsuario => _siguiendo;
  bool get cargando => _cargando;
  bool get permisoConcedido => _permisoConcedido;
  String? get aviso => _aviso;

  /// Último estado devuelto por el plugin (para explicar permisos en la UI).
  EstadoUbicacion? get ultimoEstado => _ultimoEstado;
  bool get activo => _activo;
  DateTime? get ultimaActualizacion => _miUbicacion?.timestamp;

  /// True si el último fix tiene más de 30 s.
  bool get desactualizado {
    final t = _miUbicacion?.timestamp;
    if (t == null) return false;
    return DateTime.now().difference(t).inSeconds > 30;
  }

  /// Origen de la búsqueda actual: 'manual' | 'gps' | 'sin'.
  String get origenBusqueda {
    if (_direccionManual != null) return 'manual';
    if (_miUbicacion != null) return 'gps';
    return 'sin';
  }

  /// Punto desde el que se busca y se miden distancias (manual o GPS).
  LatLng? get centroBusqueda =>
      _direccionManual ??
      (_miUbicacion != null ? LatLng(_miUbicacion!.lat, _miUbicacion!.lon) : null);

  set siguiendoAlUsuario(bool valor) {
    if (_siguiendo == valor) return;
    _siguiendo = valor;
    notifyListeners();
  }

  /// Lectura inicial: solo usa el GPS si el permiso ya está concedido.
  /// Nunca abre el diálogo de permisos.
  Future<void> iniciar() async {
    try {
      final res = await _disponible();
      _ultimoEstado = res.estado;
      if (res.ok) {
        _permisoConcedido = true;
        _aviso = null;
        _fijarPosicion(PosicionDispositivo(
          lat: res.lat!,
          lon: res.lon!,
          precisionMetros: res.precisionMetros,
          timestamp: DateTime.now(),
        ));
        _suscribir();
      } else {
        _aviso = _mensaje(res.estado);
      }
    } catch (_) {
      _aviso = 'No pudimos leer tu ubicación.';
    }
    notifyListeners();
  }

  /// Gesto explícito del usuario («Mi ubicación»): pide permiso y arranca el
  /// stream. Devuelve true si quedó con coordenadas.
  Future<bool> activar() async {
    _cargando = true;
    notifyListeners();
    ResultadoUbicacion res;
    try {
      res = await _solicitar();
    } catch (_) {
      res = const ResultadoUbicacion.fallo(EstadoUbicacion.noDisponible);
    }
    _cargando = false;
    _ultimoEstado = res.estado;
    if (!res.ok) {
      _aviso = _mensaje(res.estado);
      notifyListeners();
      return false;
    }
    _permisoConcedido = true;
    _aviso = null;
    _fijarPosicion(PosicionDispositivo(
      lat: res.lat!,
      lon: res.lon!,
      precisionMetros: res.precisionMetros,
      timestamp: DateTime.now(),
    ));
    _suscribir();
    notifyListeners();
    return true;
  }

  void fijarDireccionManual(double lat, double lon) {
    _direccionManual = LatLng(lat, lon);
    notifyListeners();
  }

  void limpiarDireccionManual() {
    if (_direccionManual == null) return;
    _direccionManual = null;
    notifyListeners();
  }

  /// Al volver la app al frente: si el stream no está vivo, lo reanuda (o
  /// refresca la lectura si hay permiso).
  Future<void> alVolverAlFrente() async {
    if (_activo) return;
    if (!_permisoConcedido) return;
    try {
      final res = await _disponible();
      if (res.ok) {
        _fijarPosicion(PosicionDispositivo(
          lat: res.lat!,
          lon: res.lon!,
          precisionMetros: res.precisionMetros,
          timestamp: DateTime.now(),
        ));
        _suscribir();
        notifyListeners();
      }
    } catch (_) {}
  }

  void _fijarPosicion(PosicionDispositivo pos) {
    _miUbicacion = pos;
    _asegurarReloj();
  }

  void _suscribir() {
    if (_activo) return;
    try {
      _sub = _observar().listen(
        (pos) {
          _fijarPosicion(pos);
          notifyListeners();
        },
        onError: (_) {
          _activo = false;
          _aviso = 'La señal de ubicación se interrumpió.';
          notifyListeners();
        },
        onDone: () {
          _activo = false;
        },
        cancelOnError: false,
      );
      _activo = true;
    } catch (_) {
      _activo = false;
    }
  }

  /// Notifica cada 10 s para que la UI pueda mostrar «desactualizado».
  void _asegurarReloj() {
    _reloj ??= Timer.periodic(const Duration(seconds: 10), (_) {
      if (desactualizado) notifyListeners();
    });
  }

  String _mensaje(EstadoUbicacion estado) {
    switch (estado) {
      case EstadoUbicacion.denegada:
      case EstadoUbicacion.denegadaParaSiempre:
        return 'Sin permiso de ubicación. Puedes buscar escribiendo tu dirección.';
      case EstadoUbicacion.servicioApagado:
        return 'La ubicación del teléfono está apagada.';
      case EstadoUbicacion.noDisponible:
        return 'No pudimos obtener tu ubicación.';
      case EstadoUbicacion.concedida:
        return '';
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    _reloj?.cancel();
    super.dispose();
  }
}
