// apps/glow_client/lib/utils/distancias_mapa.dart
//
// La distancia de una ficha no puede quedar congelada con la que calculó el
// backend en otra ubicación: si el usuario se mueve o busca por dirección, se
// recalcula aquí con el origen actual.

import 'package:latlong2/latlong.dart';
import 'package:glow_core/glow_core.dart';

/// Devuelve la lista con `distanceMeters` recalculada desde [origen].
/// Si [origen] es null, deja las distancias como vinieron.
List<ProviderModel> recalcularDistancias(
  List<ProviderModel> lista,
  LatLng? origen,
) {
  if (origen == null) return lista;
  const distancia = Distance();
  return lista.map((p) {
    if (p.latitude == 0 && p.longitude == 0) return p;
    final metros = distancia
        .distance(origen, LatLng(p.latitude, p.longitude))
        .round();
    return p.copyWith(distanceMeters: metros);
  }).toList();
}
