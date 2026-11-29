import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('password recovery requests have bounded network waits', () {
    final source = File('lib/src/services/auth_service.dart').readAsStringSync();

    final forgotStart = source.indexOf('static Future<Map<String, dynamic>> forgotPassword');
    final resetStart = source.indexOf('static Future<Map<String, dynamic>> resetPassword', forgotStart);
    final oauthStart = source.indexOf('static Future<Map<String, dynamic>?> loginWithGoogle', resetStart);

    expect(forgotStart, greaterThanOrEqualTo(0));
    expect(resetStart, greaterThan(forgotStart));
    expect(oauthStart, greaterThan(resetStart));

    final forgotMethod = source.substring(forgotStart, resetStart);
    final resetMethod = source.substring(resetStart, oauthStart);

    expect(forgotMethod, contains(".timeout(const Duration(seconds: 25))"));
    expect(resetMethod, contains(".timeout(const Duration(seconds: 25))"));
  });
}
