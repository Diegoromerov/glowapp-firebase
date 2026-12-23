// La distancia de una ficha debe seguir la ubicación actual (GPS o dirección
// manual), no quedar congelada con la que respondió el backend.
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:glow_core/glow_core.dart';
import 'package:glow_client/utils/distancias_mapa.dart';

ProviderModel prov({
  required String id,
  required double lat,
  required double lon,
  int distance = 0,
  bool salon = false,
}) =>
    ProviderModel(
      id: id,
      fullName: 'Nombre $id',
      avatarUrl: '',
      businessName: 'Negocio $id',
      description: '',
      ratingAvg: 4.5,
      ratingCount: 3,
      isVerified: true,
      distanceMeters: distance,
      latitude: lat,
      longitude: lon,
      isSalon: salon,
    );

void main() {
  test('recalcula las distancias desde el origen actual', () {
    final lista = [
      prov(id: 'a', lat: 4.6510, lon: -74.0500, distance: 99999),
      prov(id: 'b', lat: 4.7500, lon: -74.0500, distance: 99999),
    ];
    final res = recalcularDistancias(lista, const LatLng(4.6500, -74.0500));

    expect(res[0].distanceMeters, lessThan(200));
    expect(res[1].distanceMeters, greaterThan(10000));
    expect(res[0].distanceMeters, isNot(99999));
  });

  test('sin origen deja las distancias como vinieron', () {
    final lista = [prov(id: 'a', lat: 4.65, lon: -74.05, distance: 1200)];
    final res = recalcularDistancias(lista, null);
    expect(res.single.distanceMeters, 1200);
  });

  test('no toca fichas sin coordenadas (0,0)', () {
    final lista = [prov(id: 'x', lat: 0, lon: 0, distance: 777)];
    final res = recalcularDistancias(lista, const LatLng(4.65, -74.05));
    expect(res.single.distanceMeters, 777);
  });

  test('conserva el tipo (salón) y demás campos al recalcular', () {
    final lista = [prov(id: 'salon_21', lat: 4.66, lon: -74.11, salon: true)];
    final res = recalcularDistancias(lista, const LatLng(4.65, -74.05));
    expect(res.single.isSalon, isTrue);
    expect(res.single.businessName, 'Negocio salon_21');
  });
}
