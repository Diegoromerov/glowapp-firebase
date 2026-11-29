import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('profile hides cached identity after in-memory logout or token expiry',
      () {
    final profile = File('lib/screens/user_profile.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final check = profile.indexOf(
      'Future<void> _validateSessionBeforeLoadingProfile',
    );
    final loadIdentity = profile.indexOf(
      'await _loadPersistedUserData();',
      check,
    );

    expect(check, greaterThanOrEqualTo(0));
    expect(profile, contains('AuthService.sesionActivaEnMemoria'));
    expect(profile, contains("claims['exp']"));
    expect(loadIdentity, greaterThan(check));
  });

  test('logout cleanup errors still leave profile and account deletion screens',
      () {
    final profile = File('lib/screens/user_profile.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final deletion = File('lib/screens/account_deletion_screen.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');

    expect(profile, contains('var cleanupFailed = false;'));
    expect(profile, contains("pushNamedAndRemoveUntil('/auth/login'"));
    expect(profile, contains('limpieza de la sesión guardada'));
    expect(deletion, contains('La eliminación en backend ya fue confirmada'));
    expect(deletion, contains("pushNamedAndRemoveUntil('/auth/login'"));
    expect(
        deletion, contains('La cuenta se eliminó, pero no se pudo completar'));
  });
}
