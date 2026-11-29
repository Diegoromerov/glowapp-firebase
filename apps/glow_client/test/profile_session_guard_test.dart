import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('profile validates JWT expiry before reading cached identity', () {
    final source = File('lib/screens/user_profile.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final validationStart =
        source.indexOf('Future<void> _validateSessionBeforeLoadingProfile');
    final identityLoad =
        source.indexOf('await _loadPersistedUserData();', validationStart);
    final identityClear =
        source.indexOf('await _clearCachedIdentity();', validationStart);
    final firstRender =
        source.indexOf('Widget build(BuildContext context)', identityClear);

    expect(validationStart, greaterThanOrEqualTo(0));
    expect(source, contains("claims['exp']"));
    expect(source, contains('DateTime.now().millisecondsSinceEpoch ~/ 1000'));
    expect(identityLoad, greaterThan(validationStart));
    expect(identityClear, greaterThan(validationStart));
    expect(firstRender, greaterThan(identityClear));
    expect(source, contains("prefs.remove('userEmail')"));
    expect(source, contains("Navigator.pushNamedAndRemoveUntil("));
  });
}
