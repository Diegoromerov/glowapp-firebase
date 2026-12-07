import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:glow_core/glow_core.dart' hide AppLocalizations;

class FirebaseEmailUser {
  const FirebaseEmailUser({
    required this.uid,
    required this.email,
    required this.emailVerified,
  });

  final String uid;
  final String email;
  final bool emailVerified;
}

abstract interface class FirebaseEmailAuthGateway {
  String? get currentEmail;
  Future<FirebaseEmailUser> createAccount(String email, String password);
  Future<FirebaseEmailUser> signIn(String email, String password);
  Future<FirebaseEmailUser?> reloadCurrentUser();
  Future<String?> idToken({required bool forceRefresh});
  Future<void> updateDisplayName(String value);
  Future<void> sendVerificationEmail();
  Future<void> sendPasswordResetEmail(String email);
  Future<void> signOut();
}

typedef RegisterFirebaseAccount = Future<Map<String, dynamic>> Function({
  required String idToken,
  required String fullName,
  String? phone,
  String? ref,
  required bool acceptsTerms,
});
typedef ExchangeFirebaseToken = Future<Map<String, dynamic>> Function(
  String idToken,
);
typedef LogoutGlowAppSession = Future<AuthLogoutResult> Function();

abstract interface class FirebasePendingRegistrationStore {
  Future<void> save(Map<String, String> registration);
  Future<Map<String, String>?> read();
  Future<void> clear();
}

class SecureFirebasePendingRegistrationStore
    implements FirebasePendingRegistrationStore {
  static const _key = 'firebasePendingClientRegistration';
  final SecureStorageService _storage;

  SecureFirebasePendingRegistrationStore({SecureStorageService? storage})
      : _storage = storage ?? SecureStorageService();

  @override
  Future<void> save(Map<String, String> registration) =>
      _storage.write(_key, json.encode(registration));

  @override
  Future<Map<String, String>?> read() async {
    final raw = await _storage.read(_key);
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = json.decode(raw);
      if (decoded is Map) {
        return decoded.map((key, value) => MapEntry('$key', '$value'));
      }
    } on FormatException {
      await clear();
    }
    return null;
  }

  @override
  Future<void> clear() => _storage.delete(_key);
}

class FirebaseEmailAuthException implements Exception {
  const FirebaseEmailAuthException(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => message;
}

class FirebaseEmailRegistrationResult {
  const FirebaseEmailRegistrationResult({
    required this.email,
    required this.verificationRequired,
    required this.accountCreated,
    this.session,
  });

  final String email;
  final bool verificationRequired;
  final bool accountCreated;
  final Map<String, dynamic>? session;
}

class FirebaseEmailLoginResult {
  const FirebaseEmailLoginResult({
    required this.email,
    required this.emailVerificationRequired,
    this.session,
  });

  final String email;
  final bool emailVerificationRequired;
  final Map<String, dynamic>? session;
}

class FirebaseClientLogoutResult {
  const FirebaseClientLogoutResult({
    required this.apiResult,
    required this.firebaseSessionCleared,
  });

  final AuthLogoutResult apiResult;
  final bool firebaseSessionCleared;
}

class FirebaseEmailAuthService {
  FirebaseEmailAuthService({
    FirebaseEmailAuthGateway? gateway,
    RegisterFirebaseAccount? registerAccount,
    ExchangeFirebaseToken? exchangeToken,
    LogoutGlowAppSession? logoutGlowApp,
    FirebasePendingRegistrationStore? pendingRegistrationStore,
  })  : _gateway = gateway ?? FirebaseSdkEmailAuthGateway(),
        _registerAccount = registerAccount ?? _registerThroughApi,
        _exchangeToken = exchangeToken ?? AuthService.exchangeFirebaseIdToken,
        _logoutGlowApp = logoutGlowApp ?? AuthService.logout,
        _pendingRegistrationStore = pendingRegistrationStore ??
            SecureFirebasePendingRegistrationStore();

  static final instance = FirebaseEmailAuthService();
  static const isEnabled =
      bool.fromEnvironment('FIREBASE_EMAIL_AUTH_ENABLED', defaultValue: false);

  final FirebaseEmailAuthGateway _gateway;
  final RegisterFirebaseAccount _registerAccount;
  final ExchangeFirebaseToken _exchangeToken;
  final LogoutGlowAppSession _logoutGlowApp;
  final FirebasePendingRegistrationStore _pendingRegistrationStore;

  String? get currentEmail => _gateway.currentEmail;

  static Future<Map<String, dynamic>> _registerThroughApi({
    required String idToken,
    required String fullName,
    String? phone,
    String? ref,
    required bool acceptsTerms,
  }) =>
      AuthService.registerFirebaseAccount(
        idToken: idToken,
        fullName: fullName,
        phone: phone,
        ref: ref,
        aceptaTerminos: acceptsTerms,
      );

  Future<FirebaseEmailRegistrationResult> register({
    required String email,
    required String password,
    required String fullName,
    String? phone,
    String? referralCode,
    required bool acceptsTerms,
  }) async {
    if (!acceptsTerms) {
      throw const FirebaseEmailAuthException(
        'terms-required',
        'Debes aceptar los términos y la política de privacidad.',
      );
    }

    final cleanEmail = email.trim();
    FirebaseEmailUser user;
    try {
      try {
        user = await _gateway.createAccount(cleanEmail, password);
      } on FirebaseAuthException catch (error) {
        // A retry after a network failure proves control of the existing
        // Firebase account by re-authenticating with the supplied password.
        if (error.code != 'email-already-in-use') rethrow;
        user = await _gateway.signIn(cleanEmail, password);
      }

      await _gateway.updateDisplayName(fullName.trim());
      await _pendingRegistrationStore.save({
        'uid': user.uid,
        'full_name': fullName.trim(),
        'phone': phone?.trim() ?? '',
        'ref': referralCode?.trim() ?? '',
        'accepts_terms': 'true',
      });
      if (!user.emailVerified) await _gateway.sendVerificationEmail();

      final token = await _requiredIdToken(forceRefresh: true);
      final registration = await _registerAccount(
        idToken: token,
        fullName: fullName.trim(),
        phone: phone?.trim(),
        ref: referralCode?.trim(),
        acceptsTerms: true,
      );

      if (!user.emailVerified) {
        return FirebaseEmailRegistrationResult(
          email: user.email,
          verificationRequired: true,
          accountCreated: registration['created'] == true,
        );
      }

      await _pendingRegistrationStore.clear();
      final session = await _exchangeToken(token);
      return FirebaseEmailRegistrationResult(
        email: user.email,
        verificationRequired: false,
        accountCreated: registration['created'] == true,
        session: session,
      );
    } catch (error) {
      throw _asFlowException(error);
    }
  }

  Future<FirebaseEmailLoginResult> signIn({
    required String email,
    required String password,
  }) async {
    try {
      final user = await _gateway.signIn(email.trim(), password);
      if (!user.emailVerified) {
        return FirebaseEmailLoginResult(
          email: user.email,
          emailVerificationRequired: true,
        );
      }
      final token = await _requiredIdToken(forceRefresh: true);
      await _completePendingRegistration(user, token);
      final session = await _exchangeToken(token);
      return FirebaseEmailLoginResult(
        email: user.email,
        emailVerificationRequired: false,
        session: session,
      );
    } catch (error) {
      throw _asFlowException(error);
    }
  }

  Future<void> resendVerificationEmail() async {
    try {
      final user = await _gateway.reloadCurrentUser();
      if (user == null) {
        throw const FirebaseEmailAuthException(
          'no-current-user',
          'Inicia sesión para volver a enviar el correo.',
        );
      }
      if (!user.emailVerified) await _gateway.sendVerificationEmail();
    } catch (error) {
      throw _asFlowException(error);
    }
  }

  /// Sends Firebase's secure password-reset link for Firebase accounts.
  Future<void> sendPasswordResetEmail(String email) async {
    try {
      await _gateway.sendPasswordResetEmail(email.trim());
    } catch (error) {
      throw _asFlowException(error);
    }
  }

  /// Reloads Firebase's verified flag before asking the API for a session.
  /// Returns null while the email is still unverified.
  Future<Map<String, dynamic>?> refreshVerificationAndExchange() async {
    try {
      final user = await _gateway.reloadCurrentUser();
      if (user == null) {
        throw const FirebaseEmailAuthException(
          'no-current-user',
          'La sesión de Firebase venció. Inicia sesión otra vez.',
        );
      }
      if (!user.emailVerified) return null;
      final token = await _requiredIdToken(forceRefresh: true);
      await _completePendingRegistration(user, token);
      return await _exchangeToken(token);
    } catch (error) {
      throw _asFlowException(error);
    }
  }

  Future<FirebaseClientLogoutResult> logout() async {
    AuthLogoutResult apiResult;
    var cleared = true;
    try {
      apiResult = await _logoutGlowApp();
    } catch (_) {
      apiResult = const AuthLogoutResult(
        logoutRequestSucceeded: false,
        localCleanupSucceeded: false,
      );
    }
    try {
      await _gateway.signOut();
    } catch (_) {
      cleared = false;
    }
    return FirebaseClientLogoutResult(
      apiResult: apiResult,
      firebaseSessionCleared: cleared,
    );
  }

  Future<String> _requiredIdToken({required bool forceRefresh}) async {
    final token = await _gateway.idToken(forceRefresh: forceRefresh);
    if (token == null || token.isEmpty) {
      throw const FirebaseEmailAuthException(
        'token-unavailable',
        'No pudimos validar tu sesión. Inténtalo de nuevo.',
      );
    }
    return token;
  }

  Future<void> _completePendingRegistration(
    FirebaseEmailUser user,
    String token,
  ) async {
    final pending = await _pendingRegistrationStore.read();
    if (pending == null || pending['uid'] != user.uid) return;
    await _registerAccount(
      idToken: token,
      fullName: pending['full_name'] ?? '',
      phone: pending['phone'],
      ref: pending['ref'],
      acceptsTerms: pending['accepts_terms'] == 'true',
    );
    await _pendingRegistrationStore.clear();
  }

  FirebaseEmailAuthException _asFlowException(Object error) {
    if (error is FirebaseEmailAuthException) return error;
    if (error is FirebaseApiAuthException) {
      switch (error.code) {
        case 'ACCOUNT_CONFLICT':
          return const FirebaseEmailAuthException(
            'account-conflict',
            'No pudimos completar el registro con esos datos. Si ya tienes una cuenta, inicia sesión con ella.',
          );
        case 'INVALID_CREDENTIALS':
          return const FirebaseEmailAuthException(
            'api-session-rejected',
            'Firebase validó la cuenta, pero GlowApp no pudo completar el acceso. Inténtalo de nuevo o contacta soporte.',
          );
        case 'AUTH_UNAVAILABLE':
          return const FirebaseEmailAuthException(
            'service-unavailable',
            'El servicio no está disponible temporalmente. Inténtalo de nuevo.',
          );
        case 'EMAIL_NOT_VERIFIED':
          return const FirebaseEmailAuthException(
            'email-not-verified',
            'Verifica tu correo para continuar.',
          );
        default:
          return const FirebaseEmailAuthException(
            'request-rejected',
            'No pudimos completar la solicitud. Revisa los datos e inténtalo de nuevo.',
          );
      }
    }
    if (error is FirebaseAuthException) {
      switch (error.code) {
        case 'invalid-email':
          return const FirebaseEmailAuthException(
            'invalid-email',
            'Escribe un correo electrónico válido.',
          );
        case 'weak-password':
          return const FirebaseEmailAuthException(
            'weak-password',
            'La contraseña debe tener al menos 6 caracteres.',
          );
        case 'user-not-found':
          return const FirebaseEmailAuthException(
            'firebase-account-not-found',
            'No se pudo iniciar sesión. Revisa tu correo y contraseña.',
          );
        case 'wrong-password':
        case 'invalid-credential':
          return const FirebaseEmailAuthException(
            'invalid-credentials',
            'No se pudo iniciar sesión. Revisa tu correo y contraseña.',
          );
        case 'too-many-requests':
          return const FirebaseEmailAuthException(
            'too-many-requests',
            'Hubo demasiados intentos. Espera un momento y vuelve a intentar.',
          );
        case 'network-request-failed':
          return const FirebaseEmailAuthException(
            'network-error',
            'Revisa tu conexión e inténtalo de nuevo.',
          );
        case 'operation-not-allowed':
          return const FirebaseEmailAuthException(
            'provider-disabled',
            'El inicio por correo no está disponible en esta versión.',
          );
        case 'user-disabled':
          return const FirebaseEmailAuthException(
            'user-disabled',
            'No se pudo iniciar sesión. Revisa tu correo y contraseña.',
          );
        default:
          return const FirebaseEmailAuthException(
            'firebase-error',
            'No pudimos conectar con la autenticación. Inténtalo de nuevo.',
          );
      }
    }
    return const FirebaseEmailAuthException(
      'unexpected-error',
      'No pudimos completar la solicitud. Inténtalo de nuevo.',
    );
  }
}

class FirebaseSdkEmailAuthGateway implements FirebaseEmailAuthGateway {
  FirebaseAuth get _auth {
    if (!FirebaseEmailAuthService.isEnabled) {
      throw const FirebaseEmailAuthException(
        'provider-disabled',
        'El inicio por correo no está disponible en esta versión.',
      );
    }
    if (Firebase.apps.isEmpty) {
      throw const FirebaseEmailAuthException(
        'firebase-not-configured',
        'Firebase no está configurado en esta versión de la aplicación.',
      );
    }
    return FirebaseAuth.instance;
  }

  @override
  String? get currentEmail =>
      Firebase.apps.isEmpty ? null : FirebaseAuth.instance.currentUser?.email;

  FirebaseEmailUser _snapshot(User? user) {
    if (user == null || user.email == null) {
      throw const FirebaseEmailAuthException(
        'account-unavailable',
        'No se pudo obtener la cuenta de Firebase.',
      );
    }
    return FirebaseEmailUser(
      uid: user.uid,
      email: user.email!,
      emailVerified: user.emailVerified,
    );
  }

  @override
  Future<FirebaseEmailUser> createAccount(String email, String password) async {
    final credential = await _auth.createUserWithEmailAndPassword(
      email: email,
      password: password,
    );
    return _snapshot(credential.user);
  }

  @override
  Future<FirebaseEmailUser> signIn(String email, String password) async {
    final credential = await _auth.signInWithEmailAndPassword(
      email: email,
      password: password,
    );
    return _snapshot(credential.user);
  }

  @override
  Future<FirebaseEmailUser?> reloadCurrentUser() async {
    final user = _auth.currentUser;
    if (user == null) return null;
    await user.reload();
    return _snapshot(_auth.currentUser);
  }

  @override
  Future<String?> idToken({required bool forceRefresh}) async =>
      _auth.currentUser?.getIdToken(forceRefresh);

  @override
  Future<void> updateDisplayName(String value) async {
    final user = _auth.currentUser;
    if (user == null) throw FirebaseAuthException(code: 'user-not-found');
    await user.updateDisplayName(value);
  }

  @override
  Future<void> sendVerificationEmail() async {
    final user = _auth.currentUser;
    if (user == null) throw FirebaseAuthException(code: 'user-not-found');
    await user.sendEmailVerification();
  }

  @override
  Future<void> sendPasswordResetEmail(String email) async {
    await _auth.sendPasswordResetEmail(email: email);
  }

  @override
  Future<void> signOut() async {
    if (Firebase.apps.isEmpty) return;
    await FirebaseAuth.instance.signOut();
  }
}
