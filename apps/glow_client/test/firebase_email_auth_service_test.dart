HAS CONFLICT
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/services/firebase_email_auth_service.dart';
import 'package:glow_core/glow_core.dart';

class _FakeGateway implements FirebaseEmailAuthGateway {
  FirebaseEmailUser user;
  bool failCreateAsExisting = false;
  bool failSignOut = false;
  bool failSignIn = false;
  int verificationEmails = 0;
  int signOutCalls = 0;
  int passwordResetEmails = 0;

  _FakeGateway(this.user);

  @override
  String? get currentEmail => user.email;

  @override
  Future<FirebaseEmailUser> createAccount(String email, String password) async {
    if (failCreateAsExisting) {
      throw FirebaseAuthException(code: 'email-already-in-use');
    }
    return user;
  }

  @override
  Future<String?> idToken({required bool forceRefresh}) async =>
      'firebase-id-token';

  @override
  Future<FirebaseEmailUser?> reloadCurrentUser() async => user;

  @override
  Future<void> sendVerificationEmail() async {
    verificationEmails++;
  }

  @override
  Future<void> sendPasswordResetEmail(String email) async {
    passwordResetEmails++;
    expect(email, user.email);
  }

  @override
  Future<FirebaseEmailUser> signIn(String email, String password) async {
    if (failSignIn) {
      throw FirebaseAuthException(code: 'wrong-password');
    }
    return user;
  }

  @override
  Future<void> signOut() async {
    signOutCalls++;
    if (failSignOut) throw StateError('signout failed');
  }

  @override
  Future<void> updateDisplayName(String value) async {}
}

class _FakePendingStore implements FirebasePendingRegistrationStore {
  Map<String, String>? value;

  @override
  Future<void> clear() async {
    value = null;
  }

  @override
  Future<Map<String, String>?> read() async => value;

  @override
  Future<void> save(Map<String, String> registration) async {
    value = Map<String, String>.from(registration);
  }
}

void main() {
  const unverified = FirebaseEmailUser(
    uid: 'qa-uid',
    email: 'qa@example.invalid',
    emailVerified: false,
  );
  const verified = FirebaseEmailUser(
    uid: 'qa-uid',
    email: 'qa@example.invalid',
    emailVerified: true,
  );

  test('registers Firebase identity and requires email verification', () async {
    final gateway = _FakeGateway(unverified);
    final pending = _FakePendingStore();
    var registrations = 0;
    var exchanges = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      pendingRegistrationStore: pending,
      registerAccount: (
          {required idToken,
          required fullName,
          phone,
          ref,
          required acceptsTerms}) async {
        registrations++;
        expect(idToken, 'firebase-id-token');
        expect(fullName, 'QA User');
        expect(acceptsTerms, isTrue);
        return {'created': true};
      },
      exchangeToken: (_) async {
        exchanges++;
        return {'token': 'api-token'};
      },
    );

    final result = await service.register(
      email: unverified.email,
      password: 'fake-password',
      fullName: ' QA User ',
      acceptsTerms: true,
    );

    expect(result.verificationRequired, isFalse);
    expect(result.accountCreated, isTrue);
    expect(gateway.verificationEmails, 1);
    expect(registrations, 1);
    expect(exchanges, 1);
    expect(pending.value?['uid'], unverified.uid);
    expect(pending.value?['full_name'], 'QA User');
  });

  test('sends Firebase password reset to the trimmed address', () async {
    final gateway = _FakeGateway(verified);
    final service = FirebaseEmailAuthService(gateway: gateway);
    await service.sendPasswordResetEmail(' ${verified.email} ');
    expect(gateway.passwordResetEmails, 1);
  });

  test('does not exchange a session for an unverified login', () async {
    final gateway = _FakeGateway(unverified);
    final pending = _FakePendingStore();
    var exchanges = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      pendingRegistrationStore: pending,
      exchangeToken: (_) async {
        exchanges++;
        return {'token': 'api-token'};
      },
    );

    final result = await service.signIn(
      email: unverified.email,
      password: 'fake-password',
    );

    expect(result.emailVerificationRequired, isFalse);
    expect(result.session, {'token': 'api-token'});
    expect(exchanges, 1);
  });

  test('does not exchange a session when verification refresh is still pending',
      () async {
    final gateway = _FakeGateway(unverified);
    var exchanges = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      exchangeToken: (_) async {
        exchanges++;
        return {'token': 'api-token'};
      },
    );

    expect(await service.refreshVerificationAndExchange(), {'token': 'api-token'});
    expect(exchanges, 1);
  });

  test('requires terms before creating a Firebase identity', () async {
    final gateway = _FakeGateway(unverified);
    final service = FirebaseEmailAuthService(gateway: gateway);

    await expectLater(
      service.register(
        email: unverified.email,
        password: 'fake-password',
        fullName: 'QA User',
        acceptsTerms: false,
      ),
      throwsA(isA<FirebaseEmailAuthException>()),
    );
    expect(gateway.verificationEmails, 0);
  });

  test('maps Firebase credential errors to safe user-facing errors', () async {
    final gateway = _FakeGateway(verified)..failSignIn = true;
    final service = FirebaseEmailAuthService(gateway: gateway);

    await expectLater(
      service.signIn(email: verified.email, password: 'wrong'),
      throwsA(isA<FirebaseEmailAuthException>().having(
        (error) => error.code,
        'code',
        'invalid-credentials',
      )),
    );
  });

  test('exchanges a verified login for the GlowApp API session', () async {
    final gateway = _FakeGateway(verified);
    final pending = _FakePendingStore();
    var exchanges = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      pendingRegistrationStore: pending,
      exchangeToken: (token) async {
        exchanges++;
        expect(token, 'firebase-id-token');
        return {'token': 'api-token'};
      },
    );

    final result = await service.signIn(
      email: verified.email,
      password: 'fake-password',
    );

    expect(result.emailVerificationRequired, isFalse);
    expect(result.session, {'token': 'api-token'});
    expect(exchanges, 1);
  });

  test('keeps API session rejection distinct from Firebase bad credentials',
      () async {
    final service = FirebaseEmailAuthService(
      gateway: _FakeGateway(verified),
      pendingRegistrationStore: _FakePendingStore(),
      exchangeToken: (_) async => throw const FirebaseApiAuthException(
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
      ),
    );

    await expectLater(
      service.signIn(email: verified.email, password: 'fake-password'),
      throwsA(isA<FirebaseEmailAuthException>().having(
        (error) => error.code,
        'code',
        'api-session-rejected',
      )),
    );
  });

  test(
      'retry for an existing email authenticates before idempotent provisioning',
      () async {
    final gateway = _FakeGateway(unverified)..failCreateAsExisting = true;
    final pending = _FakePendingStore();
    var registrations = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      pendingRegistrationStore: pending,
      registerAccount: (
          {required idToken,
          required fullName,
          phone,
          ref,
          required acceptsTerms}) async {
        registrations++;
        return {'created': false};
      },
    );

    final result = await service.register(
      email: unverified.email,
      password: 'fake-password',
      fullName: 'QA User',
      acceptsTerms: true,
    );

    expect(result.accountCreated, isFalse);
    expect(result.verificationRequired, isFalse);
    expect(registrations, 1);
    expect(gateway.verificationEmails, 1);
    expect(pending.value?['uid'], unverified.uid);
  });

  test(
      'verified refresh exchanges token and logout always clears Firebase auth',
      () async {
    final gateway = _FakeGateway(verified)..failSignOut = true;
    final pending = _FakePendingStore()
      ..value = {
        'uid': verified.uid,
        'full_name': 'QA User',
        'phone': '',
        'ref': '',
        'accepts_terms': 'true',
      };
    var exchanges = 0;
    var registrations = 0;
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      pendingRegistrationStore: pending,
      registerAccount: (
          {required idToken,
          required fullName,
          phone,
          ref,
          required acceptsTerms}) async {
        registrations++;
        return {'created': false};
      },
      exchangeToken: (_) async {
        exchanges++;
        return {'token': 'api-token'};
      },
      logoutGlowApp: () async => const AuthLogoutResult(
        logoutRequestSucceeded: true,
        localCleanupSucceeded: true,
      ),
    );

    expect(
        await service.refreshVerificationAndExchange(), {'token': 'api-token'});
    final logout = await service.logout();
    expect(exchanges, 1);
    expect(registrations, 1);
    expect(pending.value, isNull);
    expect(gateway.signOutCalls, 1);
    expect(logout.apiResult.localCleanupSucceeded, isTrue);
    expect(logout.firebaseSessionCleared, isFalse);
  });

  test('logout attempts Firebase sign-out even when GlowApp logout throws',
      () async {
    final gateway = _FakeGateway(verified);
    final service = FirebaseEmailAuthService(
      gateway: gateway,
      logoutGlowApp: () async => throw StateError('API unavailable'),
    );

    final result = await service.logout();
    expect(gateway.signOutCalls, 1);
    expect(result.apiResult.logoutRequestSucceeded, isFalse);
    expect(result.firebaseSessionCleared, isTrue);
  });
}
