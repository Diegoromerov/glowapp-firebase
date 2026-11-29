import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Google login consumes a pending invite only after server success', () {
    final source = File('lib/src/services/auth_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final start = source.indexOf('static Future<Map<String, dynamic>?> loginWithGoogle(');
    final end = source.indexOf('/// Login con Facebook.', start);
    expect(start, greaterThanOrEqualTo(0));
    expect(end, greaterThan(start));
    final method = source.substring(start, end);
    final success = method.indexOf('response.statusCode == 200');
    final consume = method.indexOf("prefs.remove('codigoInvitacionPendiente')");
    expect(method, contains("prefs.getString('codigoInvitacionPendiente')"));
    expect(success, greaterThanOrEqualTo(0));
    expect(consume, greaterThan(success));
  });
}
