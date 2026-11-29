import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('account creation and federated auth requests have bounded waits', () {
    final source = File('lib/src/services/auth_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');

    void expectMethodTimeout(String startMarker, String endMarker) {
      final start = source.indexOf(startMarker);
      final end = source.indexOf(endMarker, start + startMarker.length);
      expect(start, greaterThanOrEqualTo(0), reason: startMarker);
      expect(end, greaterThan(start), reason: endMarker);
      final method = source.substring(start, end);
      expect(
        method,
        contains('.timeout(const Duration(seconds: 25))'),
        reason: '$startMarker must release the UI after a bounded wait',
      );
    }

    expectMethodTimeout(
      'static Future<bool> register(',
      'static Future<Map<String, dynamic>?> login(',
    );
    expectMethodTimeout(
      'static Future<Map<String, dynamic>?> loginOAuth(',
      'static Future<Map<String, dynamic>?> completeOnboarding(',
    );
    expectMethodTimeout(
      'static Future<Map<String, dynamic>?> loginWithGoogle(',
      'static Future<Map<String, dynamic>?> loginWithFacebook(',
    );
    expectMethodTimeout(
      'static Future<Map<String, dynamic>?> loginWithFacebook(',
      'static Future<Map<String, dynamic>?> loginWithGoogleAccessToken(',
    );
    expectMethodTimeout(
      'static Future<Map<String, dynamic>?> loginWithGoogleAccessToken(',
      'static Future<Map<String, dynamic>?> enviarRutParaRevision(',
    );
  });
}
