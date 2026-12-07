import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';

void main() {
  test('unknown biometric consent state cannot authorize capture', () {
    expect(BiometricConsentState.unknown.canStartCapture, isFalse);

    const unverifiedButPermitted = BiometricConsentState(
      granted: true,
      outdated: false,
      permitted: true,
      currentVersion: '2.3',
      known: false,
    );
    expect(unverifiedButPermitted.canScan, isTrue);
    expect(unverifiedButPermitted.canStartCapture, isFalse);
  });

  test('capture route and analysis request both fail closed', () {
    final screen =
        File('../../apps/glow_client/lib/screens/capture_screen.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    final service = File('lib/src/services/biometric_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final consentGate = screen.substring(
      screen.indexOf('Future<bool> _verificarConsentimiento()'),
      screen.indexOf('@override',
          screen.indexOf('Future<bool> _verificarConsentimiento()')),
    );
    final analyze = service.substring(
      service.indexOf('static Future<Map<String, dynamic>> analyze('),
      service.indexOf('/// Motivos que midió el backend al rechazar la foto'),
    );

    expect(consentGate, contains('if (!mounted) return false;'));
    expect(consentGate, contains('if (estado.canStartCapture) return true;'));
    expect(consentGate, contains('!estado.known'));
    expect(analyze, contains('if (!await hasConsent())'));
    expect(analyze.indexOf('if (!await hasConsent())'),
        lessThan(analyze.indexOf('_compressImageIsolate')));
    expect(analyze.indexOf('if (!await hasConsent())'),
        lessThan(analyze.indexOf("/api/biometric/analyze")));
  });

  test('camera initialization waits until current biometric consent is checked',
      () {
    final screen =
        File('../../apps/glow_client/lib/screens/capture_screen.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    final startCapture = screen.substring(
      screen.indexOf('Future<void> _arrancarCaptura()'),
      screen.indexOf('/// Devuelve `true` solo si se puede capturar.'),
    );

    expect(
      startCapture,
      contains('final autorizado = await _verificarConsentimiento();'),
    );
    expect(startCapture, contains('if (!mounted || !autorizado) return;'));
    expect(startCapture.indexOf('_verificarConsentimiento()'),
        lessThan(startCapture.indexOf('_initializeCamera()')));
  });
}
