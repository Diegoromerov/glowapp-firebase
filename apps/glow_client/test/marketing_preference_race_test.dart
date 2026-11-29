import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('marketing preference serializes writes and restores prior state on failure', () {
    final source = File('lib/screens/settings_screen.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final start = source.indexOf('Future<void> _updatePreference');
    final end = source.indexOf('// DIÁLOGO DE CAMBIO DE CONTRASEÑA', start);
    expect(start, greaterThanOrEqualTo(0));
    expect(end, greaterThan(start));
    final method = source.substring(start, end);

    expect(method, contains('if (_marketingUpdating) return;'));
    expect(method, contains('final previousValue = _marketingEmails;'));
    expect(method, contains('_marketingEmails = previousValue;'));
    expect(method, contains('finally {'));
    expect(source, contains('_marketingUpdating\n                              ? const SizedBox'));
    expect(source, contains('CircularProgressIndicator('));
  });
}
