import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
  final secureValues = <String, String>{};

  setUp(() async {
    secureValues.clear();
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      final args = call.arguments as Map<dynamic, dynamic>;
      final key = args['key'] as String?;
      switch (call.method) {
        case 'read':
          return secureValues[key];
        case 'write':
          secureValues[key!] = args['value'] as String;
          return null;
        case 'delete':
          secureValues.remove(key);
          return null;
        default:
          return null;
      }
    });
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('booking recovery migrates its legacy plaintext cache', () async {
    SharedPreferences.setMockInitialValues({
      'pending_booking_recovery': jsonEncode({
        'bookingId': 'booking-qa',
        'serviceName': 'Service',
        'price': 12.5,
        'providerName': 'Provider',
        'timestamp': DateTime.now().millisecondsSinceEpoch,
      }),
    });
    await BookingRecoveryService.migrateLegacyPendingBooking();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.containsKey('pending_booking_recovery'), isFalse);
    expect(await BookingRecoveryService.getPendingBooking(), isNotNull);
  });

  test('crash queue migrates encrypted and redacts legacy PII before load',
      () async {
    final report = {
      'correlation_id': 'corr-1',
      'session_id': 'session-1',
      'type': 'ASYNC',
      'message': 'login failed for client@example.test password=__REDACTED_TEST_VALUE__',
      'stack': 'Authorization: Bearer abc.def.ghi',
      'screen_name': '/reset?email=client@example.test',
      'occurred_at': DateTime.now().toUtc().toIso8601String(),
    };
    SharedPreferences.setMockInitialValues({
      'pending_crash_reports_v1': jsonEncode([report]),
    });
    final loaded = await SharedPreferencesCrashReportStore().load();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.containsKey('pending_crash_reports_v1'), isFalse);
    expect(secureValues['pending_crash_reports_v1'], isNotNull);
    expect(loaded.single.message, isNot(contains('client@example.test')));
    expect(loaded.single.message, isNot(contains('__REDACTED_TEST_VALUE__')));
    expect(loaded.single.stack, isNot(contains('abc.def.ghi')));
    expect(loaded.single.screenName, 'global');
  });

  test('failed secure write drops rather than retaining plaintext crash data',
      () async {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'write') throw PlatformException(code: 'storage');
      return null;
    });
    await SharedPreferencesCrashReportStore().save([
      CrashReport(
        correlationId: 'corr',
        sessionId: 'session',
        type: 'ASYNC',
        message: 'private@example.test',
        stack: '',
        occurredAt: DateTime.now().toUtc(),
      ),
    ]);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.containsKey('pending_crash_reports_v1'), isFalse);
  });
}
