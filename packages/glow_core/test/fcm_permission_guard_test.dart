import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/src/services/fcm_permission_guard.dart';

void main() {
  for (final status in <AuthorizationStatus>[
    AuthorizationStatus.denied,
    AuthorizationStatus.notDetermined,
  ]) {
    test('does not register an FCM token when permission is $status', () async {
      var registerCalls = 0;

      final registered = await registerFcmTokenIfAuthorized(
        readAuthorizationStatus: () async => status,
        registerToken: () async {
          registerCalls++;
          return true;
        },
      );

      expect(registered, isFalse);
      expect(registerCalls, 0);
    });
  }

  for (final status in <AuthorizationStatus>[
    AuthorizationStatus.authorized,
    AuthorizationStatus.provisional,
  ]) {
    test('registers an FCM token when permission is $status', () async {
      var registerCalls = 0;

      final registered = await registerFcmTokenIfAuthorized(
        readAuthorizationStatus: () async => status,
        registerToken: () async {
          registerCalls++;
          return true;
        },
      );

      expect(registered, isTrue);
      expect(registerCalls, 1);
    });
  }

  test('does not register an FCM token when permission lookup fails', () async {
    var registerCalls = 0;

    final registered = await registerFcmTokenIfAuthorized(
      readAuthorizationStatus: () async =>
          throw StateError('permission status unavailable'),
      registerToken: () async {
        registerCalls++;
        return true;
      },
    );

    expect(registered, isFalse);
    expect(registerCalls, 0);
  });
}
