// En release sin `--dart-define=API_URL`, la app no puede quedarse sondeando IPs
// de LAN por HTTP ni caer en silencio a `stagingUrl` (el backend de demostración):
// terminaría mostrando datos del sitio equivocado sin ningún aviso.
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('el sondeo de hosts de LAN está detrás de kDebugMode', () {
    final texto = File('lib/src/services/api_service.dart').readAsStringSync();

    final inicioMetodo = texto.indexOf('static Future<void> ensureBaseUrl');
    final iLoop = texto.indexOf('for (final host in _candidateHosts)');

    expect(inicioMetodo, greaterThan(-1));
    expect(iLoop, greaterThan(inicioMetodo),
        reason: 'el sondeo debe seguir dentro de ensureBaseUrl');

    final antes = texto.substring(inicioMetodo, iLoop);
    expect(RegExp(r'if \(!kDebugMode\)').hasMatch(antes), isTrue,
        reason: 'en release no se sondean hosts de LAN');
    expect(antes.contains('API_URL'), isTrue,
        reason: 'el error debe decir qué falta en la build');
  });

  test('una build web release sin API_URL no cae al backend productivo', () {
    final texto = File('lib/src/services/api_service.dart').readAsStringSync();

    final inicioGetter = texto.indexOf('static String get baseUrl');
    final finGetter = texto.indexOf('static String get _baseUrl', inicioGetter);
    final inicioEnsure = texto.indexOf('static Future<void> ensureBaseUrl');
    final inicioSondeo =
        texto.indexOf('for (final host in _candidateHosts)', inicioEnsure);

    expect(inicioGetter, greaterThan(-1));
    expect(finGetter, greaterThan(inicioGetter));
    expect(inicioEnsure, greaterThan(finGetter));
    expect(inicioSondeo, greaterThan(inicioEnsure));

    final getter = texto.substring(inicioGetter, finGetter);
    final ensure = texto.substring(inicioEnsure, inicioSondeo);
    for (final bloque in [getter, ensure]) {
      final guardiaRelease = bloque.indexOf('if (!kDebugMode)');
      final fallbackProduccion = bloque.indexOf(
        bloque == getter
            ? 'return productionUrl'
            : '_cachedBaseUrl = productionUrl',
      );
      expect(guardiaRelease, greaterThan(-1));
      expect(fallbackProduccion, greaterThan(guardiaRelease),
          reason: 'el release debe fallar antes del fallback productivo');
      expect(bloque.substring(guardiaRelease, fallbackProduccion),
          contains('throw StateError'));
    }
  });
}
