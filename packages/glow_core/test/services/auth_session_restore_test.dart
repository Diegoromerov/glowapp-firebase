import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const storageChannel =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
  final storage = <String, String>{};

  setUp(() {
    storage
      ..clear()
      ..['token'] = 'qa-token'
      ..['userName'] = 'QA Client';
    AuthService.marcarSesion(false);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async {
      final args =
          Map<String, dynamic>.from(call.arguments as Map? ?? const {});
      final key = args['key'] as String?;
      switch (call.method) {
        case 'read':
          return key == null ? null : storage[key];
        case 'write':
          storage[key!] = args['value'] as String;
          return null;
        case 'delete':
          storage.remove(key);
          return null;
        case 'deleteAll':
          storage.clear();
          return null;
        default:
          return null;
      }
    });
  });

  tearDown(() {
    AuthService.marcarSesion(false);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, null);
  });

  test('confirma sesión con el API y actualiza identidad local', () async {
    late http.Request sentRequest;
    await http.runWithClient(() async {
      final result = await AuthService.restoreBiometricSession();

      expect(result, isNotNull);
      expect(result!['user']['id'], 17);
      expect(result['user']['role'], 'CLIENTE');
      expect(result['user']['full_name'], 'QA Client');
      expect(AuthService.sesionActivaEnMemoria, isTrue);
      expect(sentRequest.url.path, '/api/auth/session');
      expect(sentRequest.headers['authorization'], 'Bearer qa-token');
      expect(sentRequest.headers['x-app-audience'], 'client');
      expect(storage['userRole'], 'CLIENTE');
    },
        () => MockClient((request) async {
              sentRequest = request;
              return http.Response(
                '{"success":true,"user":{"id":17,"email":"qa@example.invalid","rol":"CLIENTE"}}',
                200,
              );
            }));
  });

  test('rechazo definitivo borra el token y no confirma sesión', () async {
    await http.runWithClient(() async {
      expect(await AuthService.restoreBiometricSession(), isNull);
      expect(storage.containsKey('token'), isFalse);
      expect(storage.containsKey('userEmail'), isFalse);
      expect(AuthService.sesionActivaEnMemoria, isFalse);
    },
        () => MockClient(
            (_) async => http.Response('{"error":"UNAUTHORIZED"}', 401)));
  });

  test('error temporal del API conserva el token para un nuevo intento',
      () async {
    await http.runWithClient(() async {
      expect(await AuthService.restoreBiometricSession(), isNull);
      expect(storage['token'], 'qa-token');
      expect(AuthService.sesionActivaEnMemoria, isFalse);
    },
        () => MockClient(
            (_) async => http.Response('{"error":"unavailable"}', 503)));
  });
}
