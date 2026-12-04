import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/utils/provider_detail_error.dart';

void main() {
  group('providerDetailLoadError', () {
    test('treats a missing provider as not found, not as lost connectivity',
        () {
      final failure = providerDetailLoadError(Exception('No encontrado'));

      expect(failure.isNotFound, isTrue);
      expect(failure.title, 'Profesional no encontrado');
      expect(failure.message, 'No encontramos este profesional.');
    });

    test('keeps transport failures as connectivity errors', () {
      final failure = providerDetailLoadError(
        const SocketException('Failed host lookup'),
      );

      expect(failure.isNotFound, isFalse);
      expect(failure.title, 'No pudimos cargar el perfil');
      expect(
        failure.message,
        'No pudimos conectar. Revisa tu internet e inténtalo de nuevo.',
      );
    });
  });
}

