import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('logout orders remote FCM cleanup and always attempts secure cleanup',
      () {
    final source =
        File('lib/src/services/auth_service.dart').readAsStringSync();
    final start = source.indexOf('static Future<AuthLogoutResult> logout()');
    final end = source.indexOf(
      'static Future<Map<String, dynamic>> forgotPassword',
      start,
    );
    expect(start, greaterThanOrEqualTo(0));
    expect(end, greaterThan(start));
    final logout = source.substring(start, end);

    final fcmCleanup = logout.indexOf('clearTokenOnLogout');
    final analyticsConsentReset =
        logout.indexOf('setTelemetriaHabilitada(false)');
    final crashConsentReset = logout.indexOf('setEnabled(false)');
    final serverLogout = logout.indexOf('/api/auth/logout');
    final secureCleanup = logout.indexOf('SecureStorageService().clearAll()');
    final preferencesCleanup = logout.indexOf('prefs.clear()');

    expect(fcmCleanup, greaterThanOrEqualTo(0));
    expect(analyticsConsentReset, greaterThanOrEqualTo(0));
    expect(crashConsentReset, greaterThan(analyticsConsentReset));
    expect(analyticsConsentReset, lessThan(fcmCleanup));
    expect(crashConsentReset, lessThan(fcmCleanup));
    expect(serverLogout, greaterThan(fcmCleanup));
    expect(secureCleanup, greaterThan(serverLogout));
    expect(preferencesCleanup, greaterThan(secureCleanup));
    expect(logout, contains('cleanupError ??= error'));
    expect(logout, contains('response.statusCode >= 200'));
    expect(logout, contains('localCleanupSucceeded: cleanupError == null'));
    expect(logout, contains('AudienceService.resetForLogout()'));
    expect(logout.indexOf('AudienceService.resetForLogout()'),
        greaterThan(logout.indexOf('ApiService.resetCachedBaseUrl()')));
  });
}
