import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _MemoryCrashStore implements CrashReportStore {
  List<CrashReport> reports = <CrashReport>[];

  @override
  Future<List<CrashReport>> load() async => List<CrashReport>.from(reports);

  @override
  Future<void> save(List<CrashReport> reports) async {
    this.reports = List<CrashReport>.from(reports);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('crash diagnostics are denied by default and discarded on revoke',
      () async {
    final store = _MemoryCrashStore();
    var requests = 0;
    Map<String, String>? sentHeaders;
    final service = CrashReportingService(
      client: MockClient((request) async {
        requests++;
        sentHeaders = request.headers;
        return http.Response('', 201);
      }),
      baseUrl: 'https://example.invalid',
      store: store,
      correlationIdFactory: () => 'correlation-id',
      sessionIdFactory: () => 'session-id',
    );

    expect(service.isEnabled, isFalse);
    await service.init();
    await service.reportAsyncError(
        Exception('private@example.com'), StackTrace.current);
    expect(requests, 0);
    expect(service.pendingCount, 0);

    await service.setEnabled(true);
    await service.reportAsyncError(
        Exception('private@example.com'), StackTrace.current);
    expect(requests, 1);
    final sentHeaderNames = sentHeaders!.keys.map((key) => key.toLowerCase());
    expect(sentHeaderNames, contains('x-app-audience'));
    expect(sentHeaderNames, isNot(contains('authorization')));
    expect(sentHeaderNames, isNot(contains('x-active-salon-id')));
    expect(service.pendingCount, 0);

    store.reports = <CrashReport>[
      CrashReport(
        correlationId: 'pending',
        sessionId: 'session',
        type: 'ASYNC',
        message: 'error',
        stack: 'stack',
        occurredAt: DateTime.utc(2026),
      ),
    ];
    await service.setEnabled(false);
    expect(service.pendingCount, 0);
    expect(store.reports, isEmpty);
    expect(requests, 1);
  });

  test('client loads diagnostic consent before initializing crash reports', () {
    final main = File('../../apps/glow_client/lib/main.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    expect(main.indexOf('loadConsentPreference()'),
        lessThan(main.indexOf('CrashReportingService.instance.init()')));
    expect(main, contains('if (kDebugMode) FlutterError.presentError(details);'));
  });

  test('revoking consent before request start cancels a pending send',
      () async {
    final headers = Completer<Map<String, String>>();
    var requests = 0;
    final service = CrashReportingService(
      client: MockClient((request) async {
        requests++;
        return http.Response('', 201);
      }),
      baseUrl: 'https://example.invalid',
      headerProvider: () => headers.future,
      store: _MemoryCrashStore(),
    );
    await service.setEnabled(true);
    await service.init();

    final report =
        service.reportAsyncError(Exception('failure'), StackTrace.current);
    await Future<void>.delayed(Duration.zero);
    await service.setEnabled(false);
    headers.complete(<String, String>{});
    await report;

    expect(requests, 0);
    expect(service.pendingCount, 0);
  });

  test('settings shows a separate opt-in for crash diagnostics', () {
    final settings =
        File('../../apps/glow_client/lib/screens/settings_screen.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    expect(settings, contains('Diagnósticos de fallos'));
    expect(settings, contains('diagnosticsConsentPreferenceKey'));
    expect(settings, contains('setEnabled(false)'));
    expect(settings, contains('no es infalible'));
  });
}
