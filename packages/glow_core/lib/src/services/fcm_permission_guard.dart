import 'package:firebase_messaging/firebase_messaging.dart';

/// Registers a push token only when notification permission is already granted.
///
/// Calling `getToken()` can trigger the platform permission prompt. Authentication
/// flows use this guard so a login does not request notifications implicitly.
Future<bool> registerFcmTokenIfAuthorized({
  required Future<AuthorizationStatus> Function() readAuthorizationStatus,
  required Future<bool> Function() registerToken,
}) async {
  try {
    final status = await readAuthorizationStatus();
    if (status != AuthorizationStatus.authorized &&
        status != AuthorizationStatus.provisional) {
      return false;
    }
    return await registerToken();
  } catch (_) {
    return false;
  }
}
