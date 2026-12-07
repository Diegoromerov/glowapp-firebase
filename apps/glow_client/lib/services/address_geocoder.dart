import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';

final http.Client _addressGeocoderClient = http.Client();

/// Convierte la dirección introducida por la persona en coordenadas de mapa.
/// Esta búsqueda usa OpenStreetMap Nominatim; no consulta el GPS del dispositivo.
Future<LatLng> geocodeColombianAddress(
  String address, {
  http.Client? client,
}) async {
  final query = address.trim();
  if (query.isEmpty) {
    throw const AddressGeocodingException('Ingresa una dirección o barrio.');
  }

  final uri = Uri.https('nominatim.openstreetmap.org', '/search', {
    'format': 'jsonv2',
    'q': '$query, Colombia',
    'limit': '1',
    'countrycodes': 'co',
  });

  final response = await (client ?? _addressGeocoderClient).get(uri, headers: {
    'User-Agent': 'GlowApp/1.0 (Flutter mobile client)',
  }).timeout(const Duration(seconds: 8));

  if (response.statusCode != 200) {
    throw const AddressGeocodingException(
      'No pudimos buscar esa dirección en el mapa.',
    );
  }

  final decoded = jsonDecode(response.body);
  if (decoded is! List || decoded.isEmpty || decoded.first is! Map) {
    throw const AddressGeocodingException(
      'No encontramos esa dirección. Prueba con un barrio o una ciudad.',
    );
  }

  final first = decoded.first as Map;
  final latitude = double.tryParse(first['lat']?.toString() ?? '');
  final longitude = double.tryParse(first['lon']?.toString() ?? '');
  if (latitude == null ||
      longitude == null ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180) {
    throw const AddressGeocodingException(
      'El mapa devolvió una ubicación inválida.',
    );
  }

  return LatLng(latitude, longitude);
}

class AddressGeocodingException implements Exception {
  final String message;

  const AddressGeocodingException(this.message);

  @override
  String toString() => message;
}
