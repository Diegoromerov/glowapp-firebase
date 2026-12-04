import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/screens/client_bookings_screen.dart';
import 'package:glow_core/glow_core.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const storageChannel =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  setUp(() {
    AuthService.marcarSesion(false);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async => null);
  });

  tearDown(() {
    AuthService.marcarSesion(false);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, null);
  });

  testWidgets('my-bookings muestra gate de login sin consultar reservas',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final requestedPaths = <String>[];
    await http.runWithClient(
      () async {
        await tester.pumpWidget(MaterialApp(
          initialRoute: '/my-bookings',
          routes: {
            '/my-bookings': (_) => const ClientBookingsScreen(),
            '/auth/login': (_) => const Scaffold(body: Text('Login QA')),
          },
        ));
        await tester.pump();

        expect(find.text('Mis Citas'), findsOneWidget);
        expect(find.text('Inicia sesión para ver tus citas'), findsOneWidget);
        expect(find.text('Iniciar sesión'), findsOneWidget);
        expect(requestedPaths, isEmpty);
      },
      () => MockClient((request) async {
        requestedPaths.add(request.url.path);
        return http.Response('not expected', 404);
      }),
    );
  });

  testWidgets('my-bookings consulta las citas autenticadas con audience cliente',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    ApiService.resetCachedBaseUrl();
    addTearDown(ApiService.resetCachedBaseUrl);
    AuthService.marcarSesion(true);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async {
      if (call.method == 'read' && call.arguments['key'] == 'token') {
        return 'qa-session-token';
      }
      return null;
    });

    final requests = <http.Request>[];
    await http.runWithClient(
      () async {
        await tester.pumpWidget(MaterialApp(
          initialRoute: '/my-bookings',
          routes: {
            '/my-bookings': (_) => const ClientBookingsScreen(),
            '/auth/login': (_) => const Scaffold(body: Text('Login QA')),
          },
        ));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 100));

        expect(find.text('Mis Rituales y Citas'), findsOneWidget);
        expect(find.text('Inicia sesión para ver tus citas'), findsNothing);
        final bookingsRequest = requests.singleWhere(
          (request) => request.url.path == '/api/bookings/client',
        );
        expect(bookingsRequest.headers['authorization'],
            'Bearer qa-session-token');
        expect(bookingsRequest.headers['x-app-audience'], 'client');
      },
      () => MockClient((request) async {
        requests.add(request);
        if (request.url.path == '/api/bookings/client') {
          return http.Response(
            jsonEncode({'success': true, 'data': []}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (request.url.path == '/api/health') {
          return http.Response(
            jsonEncode({'status': 'OK'}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response('not found', 404);
      }),
    );
  });
}
