import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:glow_core/glow_core.dart';

/// Autenticación Firebase para el cliente QA. Se activa explícitamente en el
/// build aislado y deja intacto el flujo existente cuando el flag está apagado.
class FirebaseClientAuthService {
  FirebaseClientAuthService._();

  static const bool enabled = bool.fromEnvironment(
    'FIREBASE_EMAIL_AUTH_ENABLED',
  );

  static FirebaseAuth get _auth => FirebaseAuth.instance;
  static FirebaseFirestore get _db => FirebaseFirestore.instance;
  static SecureStorageService get _storage => SecureStorageService();

  static Future<Map<String, dynamic>> register({
    required String fullName,
    required String email,
    required String password,
    String? phone,
  }) async {
    if (fullName.trim().isEmpty || fullName.trim().length > 80) {
      throw ArgumentError('El nombre debe tener entre 1 y 80 caracteres.');
    }
    if (email.trim().isEmpty || email.trim().length > 254) {
      throw ArgumentError('Escribe un correo válido.');
    }
    if ((phone?.trim().length ?? 0) > 30) {
      throw ArgumentError('El teléfono no puede superar 30 caracteres.');
    }
    final credential = await _auth.createUserWithEmailAndPassword(
      email: email.trim(),
      password: password,
    );
    final user = credential.user;
    if (user == null) {
      throw StateError('Firebase no devolvió el usuario creado.');
    }

    try {
      await user.updateDisplayName(fullName.trim());
      await _writeNewProfile(
        user,
        fullName: fullName.trim(),
        phone: phone?.trim() ?? '',
      );
      return _activateSession(user, fullName: fullName.trim());
    } catch (_) {
      // Evita dejar una cuenta Auth huérfana cuando falla la creación de su
      // perfil QA. Solo borra la cuenta que se acaba de crear en este flujo.
      try {
        await user.delete();
      } catch (cleanupError) {
        debugPrint('No se pudo revertir la cuenta Firebase QA: $cleanupError');
      }
      rethrow;
    }
  }

  static Future<Map<String, dynamic>> signIn({
    required String email,
    required String password,
  }) async {
    final credential = await _auth.signInWithEmailAndPassword(
      email: email.trim(),
      password: password,
    );
    final user = credential.user;
    if (user == null) {
      throw StateError('Firebase no devolvió el usuario autenticado.');
    }

    try {
      final profile = _db.collection('users').doc(user.uid);
      final snapshot = await profile.get();
      if (!snapshot.exists) {
        await _writeNewProfile(
          user,
          fullName: user.displayName?.trim().isNotEmpty == true
              ? user.displayName!.trim()
              : (user.email?.split('@').first ?? 'Cliente'),
          phone: '',
        );
      }

      return _activateSession(
        user,
        fullName:
            snapshot.data()?['displayName'] as String? ?? user.displayName ?? '',
      );
    } catch (_) {
      await _auth.signOut();
      rethrow;
    }
  }

  static Future<void> sendPasswordReset(String email) =>
      _auth.sendPasswordResetEmail(email: email.trim());

  /// Reconcilia la sesión persistida por Firebase con el estado que consulta
  /// Glow Core al arrancar. El ID token se guarda solo en almacenamiento cifrado.
  static Future<Map<String, dynamic>?> restoreSession() async {
    final user = _auth.currentUser;
    if (user == null) {
      await _storage.delete('token');
      AuthService.marcarSesion(false);
      return null;
    }

    return _activateSession(
      user,
      fullName: await _storage.read('userName') ?? user.displayName ?? '',
    );
  }

  static String errorMessage(Object error) {
    if (error is FirebaseAuthException) {
      switch (error.code) {
        case 'email-already-in-use':
          return 'Ya existe una cuenta con ese correo.';
        case 'invalid-email':
          return 'El correo no tiene un formato válido.';
        case 'weak-password':
          return 'La contraseña debe tener al menos 6 caracteres.';
        case 'user-not-found':
        case 'wrong-password':
        case 'invalid-credential':
          return 'Correo o contraseña incorrectos.';
        case 'too-many-requests':
          return 'Hubo demasiados intentos. Espera un momento y vuelve a probar.';
        case 'network-request-failed':
          return 'No hay conexión. Revisa tu internet e inténtalo de nuevo.';
        case 'operation-not-allowed':
          return 'El acceso por correo y contraseña no está habilitado.';
      }
    }
    if (error is FirebaseException && error.plugin == 'cloud_firestore') {
      if (error.code == 'permission-denied') {
        return 'Firebase rechazó el acceso al perfil. Revisa las reglas de QA.';
      }
      return 'No se pudo guardar el perfil en Firestore. Inténtalo de nuevo.';
    }
    return mensajeHumano(error);
  }

  static Future<AuthLogoutResult> signOut() async {
    // La API QA no valida aún Firebase ID tokens; se limpia localmente sin
    // enviar ese token al endpoint de logout del backend anterior.
    final result = await AuthService.logout(skipServerRequest: true);
    await _auth.signOut();
    return result;
  }

  static Future<void> _writeNewProfile(
    User user, {
    required String fullName,
    required String phone,
  }) async {
    await _db.collection('users').doc(user.uid).set({
      'uid': user.uid,
      'email': user.email,
      'displayName': fullName,
      'role': 'client',
      'phone': phone,
      'createdAt': FieldValue.serverTimestamp(),
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  static Future<Map<String, dynamic>> _activateSession(
    User user, {
    required String fullName,
  }) async {
    final token = await user.getIdToken(true);
    if (token == null || token.isEmpty) {
      throw StateError('Firebase no pudo generar el token de sesión.');
    }

    await _storage.write('token', token);
    await _storage.write('userId', user.uid);
    await _storage.write('userName', fullName);
    await _storage.write('userEmail', user.email ?? '');
    await _storage.write('userRole', 'CLIENTE');
    await _storage.delete('activeBusinessProfileId');
    AuthService.marcarSesion(true);

    return {
      'token': token,
      'user': {
        'id': user.uid,
        'full_name': fullName,
        'email': user.email ?? '',
        'role': 'CLIENTE',
      },
    };
  }
}
