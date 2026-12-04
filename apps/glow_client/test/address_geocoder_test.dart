import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/services/address_geocoder.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';

class _ResponseClient extends http.BaseClient {
  _ResponseClient(this.response);

  final http.Response response;
  Uri? requestedUri;
  Map<String, String>? requestHeaders;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requestedUri = request.url;
    requestHeaders = request.headers;
    return http.StreamedResponse(
      Stream.value(utf8.encode(response.body)),
      response.statusCode,
      headers: response.headers,
    );
  }
}

void main() {
  test('geocodifica el texto ingresado y restringe el resultado a Colombia',
      () async {
    final client = _ResponseClient(
      http.Response('[{"lat":"4.7110","lon":"-74.0721"}]', 200),
    );

    final point = await geocodeColombianAddress(
      '  Chapinero, Bogotá  ',
      client: client,
    );

    expect(point, const LatLng(4.7110, -74.0721));
    expect(client.requestedUri!.host, 'nominatim.openstreetmap.org');
    expect(client.requestedUri!.queryParameters['q'],
        'Chapinero, Bogotá, Colombia');
    expect(client.requestedUri!.queryParameters['countrycodes'], 'co');
    expect(client.requestHeaders!['user-agent'], contains('GlowAppBeauty'));
  });

  test('no envía una consulta vacía', () async {
    final client = _ResponseClient(http.Response('[]', 200));

    await expectLater(
      geocodeColombianAddress('  ', client: client),
      throwsA(isA<AddressGeocodingException>()),
    );
    expect(client.requestedUri, isNull);
  });

  test('informa cuando Nominatim no encuentra una dirección', () async {
    final client = _ResponseClient(http.Response('[]', 200));

    await expectLater(
      geocodeColombianAddress('Barrio inexistente', client: client),
      throwsA(isA<AddressGeocodingException>().having(
        (error) => error.message,
        'message',
        contains('No encontramos'),
      )),
    );
  });

  test('rechaza coordenadas fuera de rango', () async {
    final client = _ResponseClient(
      http.Response('[{"lat":"123","lon":"-74"}]', 200),
    );

    await expectLater(
      geocodeColombianAddress('Dirección de prueba', client: client),
      throwsA(isA<AddressGeocodingException>()),
    );
  });

  test('rechaza respuestas HTTP fallidas', () async {
    final client = _ResponseClient(http.Response('error', 503));

    await expectLater(
      geocodeColombianAddress('Chapinero', client: client),
      throwsA(isA<AddressGeocodingException>()),
    );
  });
}
