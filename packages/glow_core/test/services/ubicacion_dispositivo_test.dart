import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:glow_core/services/ubicacion_dispositivo.dart';

void main() {
  late GeolocatorPlatform originalPlatform;
  late _FakeGeolocatorPlatform platform;

  setUp(() {
    originalPlatform = GeolocatorPlatform.instance;
    platform = _FakeGeolocatorPlatform();
    GeolocatorPlatform.instance = platform;
  });

  tearDown(() {
    GeolocatorPlatform.instance = originalPlatform;
  });

  group('ubicacionDisponible', () {
    test('permiso pendiente no abre prompt ni solicita posición', () async {
      platform.permission = LocationPermission.denied;

      final result = await ubicacionDisponible();

      expect(result.estado, EstadoUbicacion.denegada);
      expect(platform.requestPermissionCalls, 0);
      expect(platform.getCurrentPositionCalls, 0);
    });

    test('permiso bloqueado no vuelve a solicitar ni obtiene posición',
        () async {
      platform.permission = LocationPermission.deniedForever;

      final result = await ubicacionDisponible();

      expect(result.estado, EstadoUbicacion.denegadaParaSiempre);
      expect(platform.requestPermissionCalls, 0);
      expect(platform.getCurrentPositionCalls, 0);
    });
  });

  group('solicitarUbicacion', () {
    test('solicita una sola vez tras la acción explícita y devuelve denegación',
        () async {
      platform.permission = LocationPermission.denied;
      platform.requestedPermission = LocationPermission.denied;

      final result = await solicitarUbicacion();

      expect(result.estado, EstadoUbicacion.denegada);
      expect(platform.requestPermissionCalls, 1);
      expect(platform.getCurrentPositionCalls, 0);
    });

    test('no vuelve a pedir permiso bloqueado y devuelve el estado final',
        () async {
      platform.permission = LocationPermission.deniedForever;

      final result = await solicitarUbicacion();

      expect(result.estado, EstadoUbicacion.denegadaParaSiempre);
      expect(platform.requestPermissionCalls, 0);
      expect(platform.getCurrentPositionCalls, 0);
    });

    test('servicio apagado no solicita permiso', () async {
      platform.locationServiceEnabled = false;

      final result = await solicitarUbicacion();

      expect(result.estado, EstadoUbicacion.servicioApagado);
      expect(platform.checkPermissionCalls, 0);
      expect(platform.requestPermissionCalls, 0);
    });

    test('permiso concedido entrega coordenadas del dispositivo', () async {
      platform.permission = LocationPermission.whileInUse;

      final result = await solicitarUbicacion();

      expect(result.estado, EstadoUbicacion.concedida);
      expect(result.lat, 4.61);
      expect(result.lon, -74.08);
      expect(platform.requestPermissionCalls, 0);
      expect(platform.getCurrentPositionCalls, 1);
    });
  });
}

class _FakeGeolocatorPlatform extends GeolocatorPlatform {
  LocationPermission permission = LocationPermission.denied;
  LocationPermission requestedPermission = LocationPermission.whileInUse;
  bool locationServiceEnabled = true;
  int checkPermissionCalls = 0;
  int requestPermissionCalls = 0;
  int getCurrentPositionCalls = 0;

  @override
  Future<LocationPermission> checkPermission() async {
    checkPermissionCalls++;
    return permission;
  }

  @override
  Future<LocationPermission> requestPermission() async {
    requestPermissionCalls++;
    permission = requestedPermission;
    return requestedPermission;
  }

  @override
  Future<bool> isLocationServiceEnabled() async => locationServiceEnabled;

  @override
  Future<Position> getCurrentPosition(
      {LocationSettings? locationSettings}) async {
    getCurrentPositionCalls++;
    return Position(
      latitude: 4.61,
      longitude: -74.08,
      timestamp: DateTime.utc(2026),
      accuracy: 10,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );
  }
}
