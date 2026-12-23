// El controlador de ubicación es la fuente única de verdad del punto azul y
// del origen de búsqueda: estos tests fijan que el GPS no pise la dirección
// manual, que sin permiso no se suscriba nada y que el stream actualice la
// posición en vivo.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';
import 'package:glow_client/services/ubicacion_controller.dart';

void main() {
  late StreamController<PosicionDispositivo> stream;
  late UbicacionController ctrl;

  setUp(() {
    stream = StreamController<PosicionDispositivo>.broadcast();
  });

  tearDown(() {
    ctrl.dispose();
    stream.close();
  });

  UbicacionController crear({
    ResultadoUbicacion disponible =
        const ResultadoUbicacion.fallo(EstadoUbicacion.denegada),
    ResultadoUbicacion solicitar =
        const ResultadoUbicacion.fallo(EstadoUbicacion.denegada),
    Stream<PosicionDispositivo> Function()? observar,
  }) {
    return UbicacionController(
      disponible: () async => disponible,
      solicitar: () async => solicitar,
      observar: observar ?? () => stream.stream,
    );
  }

  test('iniciar() con permiso concedido fija el punto y escucha el stream', () async {
    ctrl = crear(
      disponible: const ResultadoUbicacion.concedida(4.65, -74.05,
          precisionMetros: 12),
    );
    await ctrl.iniciar();

    expect(ctrl.miUbicacion, isNotNull);
    expect(ctrl.miUbicacion!.lat, 4.65);
    expect(ctrl.miUbicacion!.precisionMetros, 12);
    expect(ctrl.origenBusqueda, 'gps');
    expect(ctrl.activo, isTrue);

    stream.add(PosicionDispositivo(
      lat: 4.66,
      lon: -74.06,
      precisionMetros: 8,
      timestamp: DateTime.now(),
    ));
    await Future<void>.delayed(Duration.zero);

    expect(ctrl.miUbicacion!.lat, 4.66);
    expect(ctrl.miUbicacion!.lon, -74.06);
  });

  test('iniciar() sin permiso no suscribe ni inventa coordenadas', () async {
    ctrl = crear(disponible: const ResultadoUbicacion.fallo(EstadoUbicacion.denegada));
    await ctrl.iniciar();

    expect(ctrl.miUbicacion, isNull);
    expect(ctrl.activo, isFalse);
    expect(ctrl.origenBusqueda, 'sin');
    expect(ctrl.centroBusqueda, isNull);
    expect(ctrl.aviso, isNotNull);
  });

  test('activar() con permiso denegado devuelve false y explica el estado', () async {
    ctrl = crear(solicitar: const ResultadoUbicacion.fallo(EstadoUbicacion.denegada));
    final ok = await ctrl.activar();

    expect(ok, isFalse);
    expect(ctrl.ultimoEstado, EstadoUbicacion.denegada);
    expect(ctrl.aviso, contains('permiso'));
    expect(ctrl.activo, isFalse);
  });

  test('activar() con permiso concedido devuelve true y empieza a observar', () async {
    ctrl = crear(
      solicitar: const ResultadoUbicacion.concedida(4.7, -74.1,
          precisionMetros: 20),
    );
    final ok = await ctrl.activar();

    expect(ok, isTrue);
    expect(ctrl.ultimoEstado, EstadoUbicacion.concedida);
    expect(ctrl.activo, isTrue);
    expect(ctrl.miUbicacion!.precisionMetros, 20);

    stream.add(PosicionDispositivo(
      lat: 4.71,
      lon: -74.11,
      precisionMetros: 6,
      timestamp: DateTime.now(),
    ));
    await Future<void>.delayed(Duration.zero);
    expect(ctrl.miUbicacion!.lat, 4.71);
  });

  test('la dirección manual cambia la búsqueda sin borrar el punto azul', () async {
    ctrl = crear(
      solicitar: const ResultadoUbicacion.concedida(4.65, -74.05),
    );
    await ctrl.activar();
    ctrl.fijarDireccionManual(4.80, -75.50);

    expect(ctrl.origenBusqueda, 'manual');
    expect(ctrl.centroBusqueda!.latitude, 4.80);
    expect(ctrl.miUbicacion!.lat, 4.65, reason: 'el GPS sigue siendo la posición propia');

    ctrl.limpiarDireccionManual();
    expect(ctrl.origenBusqueda, 'gps');
    expect(ctrl.centroBusqueda!.latitude, 4.65);
  });

  test('si el stream falla avisa y conserva el último punto conocido', () async {
    ctrl = crear(
      solicitar: const ResultadoUbicacion.concedida(4.65, -74.05),
    );
    await ctrl.activar();

    stream.addError(StateError('señal perdida'));
    await Future<void>.delayed(Duration.zero);

    expect(ctrl.miUbicacion!.lat, 4.65);
    expect(ctrl.aviso, contains('interrumpió'));
  });

  test('alVolverAlFrente reanuda el stream si se había cerrado', () async {
    var suscripciones = 0;
    ctrl = crear(
      disponible: const ResultadoUbicacion.concedida(4.65, -74.05),
      solicitar: const ResultadoUbicacion.concedida(4.65, -74.05),
      observar: () {
        suscripciones++;
        return stream.stream;
      },
    );
    await ctrl.activar();
    expect(suscripciones, 1);

    // El stream se cierra (p. ej. el sistema suspendió la app).
    await stream.close();
    await Future<void>.delayed(Duration.zero);

    stream = StreamController<PosicionDispositivo>.broadcast();
    await ctrl.alVolverAlFrente();
    expect(suscripciones, 2);
    expect(ctrl.activo, isTrue);
  });
}
