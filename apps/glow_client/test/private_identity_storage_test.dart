import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/glow_core.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('identity cache writes and reads use secure storage', () {
    final auth =
        File('../../packages/glow_core/lib/src/services/auth_service.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    final profile = File('lib/screens/user_profile.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final store = File('lib/screens/store_screen.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final tickets = File('lib/screens/ticket_chat_screen.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final biometrics =
        File('../../packages/glow_core/lib/src/services/biometric_service.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');

    expect(auth, contains('await storage.write(entry.key, value);'));
    expect(auth, contains('static Future<void> migrateLegacyIdentityCache()'));
    for (final key in [
      'userId',
      'userName',
      'userEmail',
      'userRole',
      'activeBusinessProfileId',
    ]) {
      expect(auth, isNot(contains("prefs.setString('$key'")));
      expect(auth, isNot(contains("prefs.getString('$key'")));
    }
    expect(profile, contains("storage.read('userName')"));
    expect(profile, contains("storage.read('userEmail')"));
    expect(store, contains("SecureStorageService().read('userName')"));
    expect(tickets, contains("SecureStorageService().read('userId')"));
    expect(biometrics, contains("SecureStorageService().read('userId')"));
  });

  test('logout resets account-scoped audience state in memory', () {
    final auth = File('../../packages/glow_core/lib/src/services/auth_service.dart')
        .readAsStringSync()
        .replaceAll('\r\n', '\n');
    final audience =
        File('../../packages/glow_core/lib/src/services/audience_service.dart')
            .readAsStringSync()
            .replaceAll('\r\n', '\n');
    expect(auth, contains('AudienceService.resetForLogout();'));
    expect(audience, contains('currentAudience.value = AudienceMode.all;'));
  });

  test('legacy plaintext identity is migrated and removed from preferences',
      () async {
    SharedPreferences.setMockInitialValues({
      'userId': 'qa-user-7',
      'userName': 'QA Client',
      'userEmail': 'qa@example.test',
      'userRole': 'client',
      'activeBusinessProfileId': 'business-profile-3',
    });
    final secureValues = <String, String>{};
    const channel =
        MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      final arguments = call.arguments as Map<dynamic, dynamic>;
      final key = arguments['key'] as String?;
      switch (call.method) {
        case 'read':
          return key == null ? null : secureValues[key];
        case 'write':
          secureValues[key!] = arguments['value'] as String;
          return null;
        case 'delete':
          secureValues.remove(key);
          return null;
        default:
          return null;
      }
    });

    await AuthService.migrateLegacyIdentityCache();

    final prefs = await SharedPreferences.getInstance();
    expect(secureValues['userId'], 'qa-user-7');
    expect(secureValues['userName'], 'QA Client');
    expect(secureValues['userEmail'], 'qa@example.test');
    expect(secureValues['userRole'], 'client');
    expect(secureValues['activeBusinessProfileId'], 'business-profile-3');
    for (final key in [
      'userId',
      'userName',
      'userEmail',
      'userRole',
      'activeBusinessProfileId',
    ]) {
      expect(prefs.containsKey(key), isFalse);
    }
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });
}
