import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';

void main() {
  test('analytics default is denied before preference loading', () {
    final source = File('lib/src/services/analytics_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    expect(source, contains('bool _telemetriaHabilitada = false;'));
    expect(source, contains("telemetryConsentPreferenceKey = 'telemetry_enabled'"));
  });

  test('analytics stays off until opt-in and opt-out discards queued events', () {
    final analytics = AnalyticsService();
    analytics.setTelemetriaHabilitada(false);

    analytics.logEvent(eventType: 'SCREEN_VIEW', screenName: '/home');
    expect(analytics.pendingEventsCount, 0);

    analytics.setTelemetriaHabilitada(true);
    analytics.logEvent(eventType: 'SCREEN_VIEW', screenName: '/home');
    expect(analytics.pendingEventsCount, 1);

    analytics.setTelemetriaHabilitada(false);
    expect(analytics.pendingEventsCount, 0);
  });

  test('client settings persist consent and require explicit confirmation', () {
    final settings =
        File('../../apps/glow_client/lib/screens/settings_screen.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    expect(settings, contains('AnalyticsService.telemetryConsentPreferenceKey'));
    expect(settings, contains("getBool(_analyticsConsentKey) ?? false"));
    expect(settings, contains('Permitir analítica anónima'));
    expect(settings, contains('setTelemetriaHabilitada(true)'));
    expect(settings, contains('setTelemetriaHabilitada(false)'));

    final main = File('../../apps/glow_client/lib/main.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    expect(main.indexOf('loadConsentPreference()'),
        lessThan(main.indexOf('AnalyticsService().init()')));
  });
}
