import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('FCM service logs status without token material', () {
    final source = File('lib/src/services/fcm_service.dart').readAsStringSync();

    expect(source.contains('token.substring'), isFalse);
    expect(source.contains("debugPrint('FCM token registrado')"), isTrue);
    expect(source.contains(r'deep-link pendiente guardado: $deepLink'), isFalse);
    expect(source.contains(r'deep-link pendiente consumido: $link'), isFalse);
    expect(source.contains(r'FCM Foreground: ${message.messageId}'), isFalse);
    expect(source.contains(r'FCM Background tap: ${message.messageId}'), isFalse);
    expect(source.contains(r'Error enviando FCM token al backend: $e'), isFalse);
    expect(source.contains(r'Error obteniendo/registrando FCM token: $e'), isFalse);
  });

  test('client push and chat errors never log raw exception text', () {
    final push = File('../../apps/glow_client/lib/services/push_service.dart')
        .readAsStringSync();
    final chat = File('../../apps/glow_client/lib/screens/chat_screen.dart')
        .readAsStringSync();
    expect(push.contains(r"debugPrint('PushService: $e')"), isFalse);
    expect(push.contains(r'no se pudo registrar el token: $e'), isFalse);
    expect(chat.contains(r'error leyendo el token: $e'), isFalse);
    expect(chat.contains(r"${data['error']}"), isFalse);
  });

  test('biometric diagnostics never log raw errors or stack traces', () {
    final biometric = File('lib/src/services/biometric_service.dart')
        .readAsStringSync();
    final capture = File('../../apps/glow_client/lib/screens/capture_screen.dart')
        .readAsStringSync();
    final processing =
        File('../../apps/glow_client/lib/screens/processing_screen.dart')
            .readAsStringSync();
    final consent =
        File('../../apps/glow_client/lib/screens/welcome_screen.dart')
            .readAsStringSync();
    expect(biometric.contains(r'Análisis biométrico fallido: $e'), isFalse);
    expect(biometric.contains(r'Error getting UV: $e'), isFalse);
    expect(capture.contains(r'procesamiento de imagen: $e'), isFalse);
    expect(capture.contains(r'$e'), isFalse);
    expect(capture.contains(r'$err'), isFalse);
    expect(capture.contains('cam.name'), isFalse);
    expect(capture.contains(r'$stack'), isFalse);
    expect(processing.contains(r'$stack'), isFalse);
    expect(processing.contains('e.toString()'), isFalse);
    expect(consent.contains(r'registrar el consentimiento: $e'), isFalse);
  });

  test('authorization headers never log JWT material', () {
    final source = File('lib/src/services/api_service.dart').readAsStringSync();

    expect(source.contains('Token enviado:'), isFalse);
    expect(source.contains('token.substring'), isFalse);
    expect(source.contains(r'Requesting URI: $uri'), isFalse);
    expect(source.contains('Response Body Preview:'), isFalse);
  });
}
