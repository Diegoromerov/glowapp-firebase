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
  });

  test('authorization headers never log JWT material', () {
    final source = File('lib/src/services/api_service.dart').readAsStringSync();

    expect(source.contains('Token enviado:'), isFalse);
    expect(source.contains('token.substring'), isFalse);
    expect(source.contains(r'Requesting URI: $uri'), isFalse);
    expect(source.contains('Response Body Preview:'), isFalse);
  });
}
