import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/screens/provider_detail_screen.dart';
import 'package:glow_core/glow_core.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const storageChannel =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async => null);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, null);
  });

  const providerPayload = <String, dynamic>{
    'success': true,
    'data': {
      'provider': {
        'id': '14',
        'profile_is_active': true,
        'user_is_active': true,
        'estado_operativo': 'EXPLORACION',
        'full_name': 'Ana Ríos',
        'business_name': 'Studio Ana',
        'description': 'Perfil QA para validar el deep link.',
        'rating_avg': '4.90',
        'rating_count': 128,
        'is_verified': true,
        'can_receive_bookings': false,
      },
      'services': [
        {
          'id': 'qa-service-14',
          'provider_id': 14,
          'name': 'Balayage',
          'description': 'Aclarado progresivo y tratamiento',
          'price': '320000.00',
          'duration_minutes': 150,
          'category': 'Cabello',
        },
      ],
      'salons': [],
      'portfolio': [],
      'reviews': [],
    },
  };

  testWidgets('renders the QA provider details returned by the API',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    ApiService.resetCachedBaseUrl();
    addTearDown(ApiService.resetCachedBaseUrl);
    final requests = <http.Request>[];

    await http.runWithClient(() async {
      await tester.pumpWidget(const MaterialApp(
        home: ProviderDetailScreen(providerId: '14'),
      ));

      await tester.pump();
      await tester.pump(const Duration(seconds: 1));

      expect(find.text('Studio Ana'), findsWidgets);
      expect(find.text('Balayage'), findsWidgets);
      expect(find.text('Aclarado progresivo y tratamiento'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(
        requests.any((request) =>
            request.url.path == '/api/providers/14' &&
            request.headers['x-app-audience'] == 'client'),
        isTrue,
      );
    },
        () => MockClient((request) async {
              requests.add(request);
              if (request.url.path == '/api/health') {
                return http.Response(
                  jsonEncode({'status': 'OK'}),
                  200,
                  headers: {'content-type': 'application/json'},
                );
              }
              if (request.url.path == '/api/providers/14') {
                return http.Response(
                  jsonEncode(providerPayload),
                  200,
                  headers: {'content-type': 'application/json'},
                );
              }
              return http.Response('not found', 404);
            }));
  });
}
