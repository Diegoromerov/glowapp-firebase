import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('biometric revoke, deletion and export requests are bounded', () {
    final source = File('lib/src/services/biometric_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');

    final revoke = source.substring(
      source.indexOf('static Future<void> revokeConsent()'),
      source
          .indexOf('static Future<Map<String, dynamic>> deleteBiometricData()'),
    );
    final deletion = source.substring(
      source
          .indexOf('static Future<Map<String, dynamic>> deleteBiometricData()'),
      source
          .indexOf('static Future<Map<String, dynamic>> exportBiometricData()'),
    );
    final export = source.substring(
      source
          .indexOf('static Future<Map<String, dynamic>> exportBiometricData()'),
      source.indexOf('static Future<Map<String, dynamic>> analyze('),
    );

    expect(revoke, contains(".timeout(const Duration(seconds: 20))"));
    expect(deletion, contains(".timeout(const Duration(seconds: 30))"));
    expect(deletion, contains('on TimeoutException'));
    expect(deletion, contains('BiometricDeletionPendingException'));
    expect(export, contains(".timeout(const Duration(seconds: 30))"));
  });

  test('uncertain revoke timeout makes the displayed consent state unknown',
      () {
    final source =
        File('../../apps/glow_client/lib/screens/habeas_data_screen.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    final revokeHandler = source.substring(
      source.indexOf('Future<void> _setConsent(bool value)'),
      source.indexOf('Future<void> _exportData()'),
    );

    expect(revokeHandler, contains('!value && error is TimeoutException'));
    expect(revokeHandler, contains('_consentStateKnown = false'));
  });
}
