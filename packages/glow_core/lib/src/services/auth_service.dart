import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'api_service.dart';
import 'secure_storage_service.dart';
import 'fcm_service.dart';
import 'audience_service.dart';
import 'analytics_service.dart';
import 'crash_reporting_service.dart';

class AuthLogoutResult {
  const AuthLogoutResult({
    required this.logoutRequestSucceeded,
    required this.localCleanupSucceeded,
  });

  final bool logoutRequestSucceeded;
  final bool localCleanupSucceeded;
}

class FirebaseApiAuthException implements Exception {
  const FirebaseApiAuthException({required this.statusCode, required this.code});

  final int statusCode;
  final String code;

  @override
  String toString() => 'FirebaseApiAuthException($statusCode, $code)';
}

class AuthService {
  /// Estado de sesión cacheado en memoria.
  ///
  /// En web, leer el almacén cifrado (IndexedDB + WebCrypto) puede tardar más de
  /// un segundo en el primer acceso. Consultarlo en cada toque hacía que una
  /// lectura lenta se interpretara como «sin sesión» y mandara a login a un
  /// usuario autenticado. Se hidrata una vez y se mantiene al día en login/logout.
  static bool? _sesionActiva;

  /// true solo si ya se confirmó una sesión desde el arranque o el login.
  static bool get sesionActivaEnMemoria => _sesionActiva == true;

  /// Marca el estado en memoria (login, logout, o comprobación definitiva).
  static void marcarSesion(bool activa) => _sesionActiva = activa;

  static const _identityKeys = [
    'userId',
    'userName',
    'userEmail',
    'userRole',
    'activeBusinessProfileId',
  ];

  static Future<void> _persistUserIdentity(dynamic user) async {
    final values = <String, String?>{
      'userId': user is Map && user['id'] != null ? user['id'].toString() : null,
      'userName': user is Map ? user['full_name']?.toString() : null,
      'userEmail': user is Map ? user['email']?.toString() : null,
      'userRole': user is Map ? user['role']?.toString() : null,
    };
    final storage = SecureStorageService();
    for (final entry in values.entries) {
      try {
        final value = entry.value?.trim();
        if (value == null || value.isEmpty) {
          await storage.delete(entry.key);
        } else {
          await storage.write(entry.key, value);
        }
      } catch (_) {
        // Identity cache is optional; never fail authentication for its write.
      }
    }
    try {
      await storage.delete('activeBusinessProfileId');
    } catch (_) {}
    await _removeLegacyIdentityCache();
  }

  /// Migrates and removes legacy PII stored in SharedPreferences/localStorage.
  static Future<void> migrateLegacyIdentityCache() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final storage = SecureStorageService();
      for (final key in _identityKeys) {
        final legacyValue = prefs.getString(key);
        if (legacyValue != null && legacyValue.trim().isNotEmpty) {
          try {
            final existing = await storage.read(key);
            if (existing == null || existing.isEmpty) {
              await storage.write(key, legacyValue);
            }
          } catch (_) {
            // Prefer dropping the plaintext copy to retaining PII in localStorage.
          }
        }
        try {
          await prefs.remove(key);
        } catch (_) {}
      }
    } catch (_) {
      // Migration/cleanup must not prevent the app from starting.
    }
  }

  static Future<void> _removeLegacyIdentityCache() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      for (final key in _identityKeys) {
        try {
          await prefs.remove(key);
        } catch (_) {}
      }
    } catch (_) {}
  }

  /// Hidrata el cache leyendo el token UNA vez. Si el almacén no responde a
  /// tiempo, no se cachea nada: la próxima comprobación vuelve a intentar.
  static Future<bool> hidratarSesion({Duration timeout = const Duration(seconds: 4)}) async {
    if (_sesionActiva != null) return _sesionActiva!;
    try {
      final session = await restoreBiometricSession().timeout(timeout);
      if (session != null) return true;
      // A timeout or server error leaves the state unknown so a later action
      // can retry. A definitive rejection is marked false by the restore call.
      return _sesionActiva ?? false;
    } catch (_) {
      _sesionActiva = null;
      return false;
    }
  }

  /// Cabeceras JSON del backend.
  ///
  /// Incluye `X-App-Audience` porque el backend la exige globalmente en /api
  /// (app.use('/api', validateAppAudience({required:true})) en index.js:252,
  /// registrado ANTES de app.use('/api/auth', authRoutes)). Sin la cabecera,
  /// /api/auth/google responde 400 y el login muere antes de validar el token.
  static Map<String, String> get _jsonHeaders => {
        'Content-Type': 'application/json',
        'X-App-Audience': ApiService.appAudience,
      };

  static Future<String> getBaseUrl() async {
    await ApiService.ensureBaseUrl();
    return ApiService.baseUrl;
  }

  static Future<bool> register(String fullName, String email, String password,
      String? phone, String role,
      {String? ref, bool aceptaTerminos = false, String? versionTerminos}) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/register'),
      headers: _jsonHeaders,
      body: json.encode({
        'full_name': fullName,
        'email': email,
        'password': password,
        'phone': phone,
        'role': role,
        'acepta_terminos': aceptaTerminos,
        if (versionTerminos != null) 'version_terminos': versionTerminos,
        // Código de invitación (`?ref=`). El backend lo ignora si es inválido.
        if (ref != null && ref.trim().isNotEmpty) 'ref': ref.trim(),
      }),
    ).timeout(const Duration(seconds: 25));
    return response.statusCode == 201;
  }

  /// Creates the PostgreSQL client identity for an already authenticated
  /// Firebase UID. The API never receives or stores the Firebase password.
  static Future<Map<String, dynamic>> registerFirebaseAccount({
    required String idToken,
    required String fullName,
    String? phone,
    String? ref,
    required bool aceptaTerminos,
    String versionTerminos = '2026-11-29',
  }) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/firebase/register'),
      headers: _jsonHeaders,
      body: json.encode({
        'idToken': idToken,
        'full_name': fullName.trim(),
        'phone': phone?.trim(),
        'acepta_terminos': aceptaTerminos,
        'version_terminos': versionTerminos,
        if (ref != null && ref.trim().isNotEmpty) 'ref': ref.trim(),
      }),
    ).timeout(const Duration(seconds: 25));
    final decoded = _decodeAuthResponse(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return decoded;
    }
    throw FirebaseApiAuthException(
      statusCode: response.statusCode,
      code: decoded['error']?.toString() ?? 'AUTH_UNAVAILABLE',
    );
  }

  /// Exchanges a verified Firebase ID token for the canonical GlowApp API JWT.
  /// Only the API JWT is persisted in secure storage; the password is never
  /// stored by the client or sent to the GlowApp API.
  static Future<Map<String, dynamic>> exchangeFirebaseIdToken(
      String idToken) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/firebase/exchange'),
      headers: _jsonHeaders,
      body: json.encode({'idToken': idToken}),
    ).timeout(const Duration(seconds: 25));
    final decoded = _decodeAuthResponse(response.body);
    if (response.statusCode != 200 ||
        decoded['token'] is! String ||
        decoded['user'] is! Map) {
      throw FirebaseApiAuthException(
        statusCode: response.statusCode,
        code: decoded['error']?.toString() ?? 'AUTH_UNAVAILABLE',
      );
    }

    await SecureStorageService().write('token', decoded['token'] as String);
    marcarSesion(true);
    await _persistUserIdentity(decoded['user']);
    await FcmService.instance.registerToken();
    return decoded;
  }

  static Map<String, dynamic> _decodeAuthResponse(String body) {
    try {
      final decoded = json.decode(body);
      if (decoded is Map<String, dynamic>) return decoded;
      if (decoded is Map) return Map<String, dynamic>.from(decoded);
    } on FormatException {
      // The HTTP response is not trusted as a session unless JSON is valid.
    }
    return const <String, dynamic>{};
  }

  static Future<Map<String, dynamic>?> login(
      String email, String password) async {
    final baseUrl = await getBaseUrl();
    // Sin timeout, una API que no responde deja `_isLoading` en true para
    // siempre y el botón queda deshabilitado sin explicación.
    final response = await http
        .post(
          Uri.parse('$baseUrl/api/auth/login'),
          headers: _jsonHeaders,
          body: json.encode({'email': email, 'password': password}),
        )
        .timeout(const Duration(seconds: 25));
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      // 🛡️ FIX-FLUTTER-03: el JWT vive ÚNICAMENTE en almacenamiento cifrado.
      // Antes se duplicaba en SharedPreferences (localStorage en web, texto
      // plano) y cualquier XSS podía exfiltrarlo. Se eliminó esa copia.
      await SecureStorageService().write('token', data['token']);
      marcarSesion(true);

      await _persistUserIdentity(data['user']);

      // 🔔 Registrar token FCM tras login exitoso
      await FcmService.instance.registerToken();

      return data;
    }
    return null;
  }

  /// Restores the current server session after the local biometric prompt.
  /// It never stores a password; the encrypted JWT remains subject to server
  /// expiry/revocation checks through /api/auth/session.
  static Future<Map<String, dynamic>?> restoreBiometricSession() async {
    final token = await getToken();
    if (token == null || token.isEmpty) {
      marcarSesion(false);
      return null;
    }
    final baseUrl = await getBaseUrl();
    final response = await http.get(
      Uri.parse('$baseUrl/api/auth/session'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
    ).timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) {
      if (const {400, 401, 403, 404}.contains(response.statusCode)) {
        await _clearRejectedSession();
      } else {
        // A network/server outage is not proof that the stored session expired.
        _sesionActiva = null;
      }
      return null;
    }

    final decoded = json.decode(response.body) as Map<String, dynamic>;
    if (decoded['success'] == false || decoded['user'] is! Map) {
      _sesionActiva = null;
      return null;
    }
    final serverUser = Map<String, dynamic>.from(decoded['user'] as Map);
    final storage = SecureStorageService();
    final normalizedUser = {
      ...serverUser,
      'full_name': await storage.read('userName') ?? '',
      'email': serverUser['email'] ?? await storage.read('userEmail') ?? '',
      'role': serverUser['role'] ?? serverUser['rol'],
    };
    await _persistUserIdentity(normalizedUser);
    marcarSesion(true);
    return {
      'token': token,
      'user': normalizedUser,
    };
  }

  static Future<void> _clearRejectedSession() async {
    final storage = SecureStorageService();
    for (final key in [..._identityKeys, 'token']) {
      try {
        await storage.delete(key);
      } catch (_) {
        // A rejected server token must never be considered active in memory.
      }
    }
    marcarSesion(false);
  }

  static Future<Map<String, dynamic>?> loginOAuth({
    required String email,
    required String nombre,
    required String fotoUrl,
    required String authProvider,
    required String providerId,
  }) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/oauth'),
      headers: _jsonHeaders,
      body: json.encode({
        'email': email,
        'nombre': nombre,
        'foto_url': fotoUrl,
        'auth_provider': authProvider,
        'provider_id': providerId,
      }),
    ).timeout(const Duration(seconds: 25));
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      // 🛡️ PARCHE DE SEGURIDAD (GLOW-SEC-02): Guardar el token en almacenamiento cifrado
      await SecureStorageService().write('token', data['token']);
      marcarSesion(true);

      await _persistUserIdentity(data['user']);

      // 🔔 Registrar token FCM tras login OAuth exitoso
      await FcmService.instance.registerToken();

      return data;
    }
    return null;
  }

  static Future<Map<String, dynamic>?> completeOnboarding({
    required String role,
    String? documentoIdUrl,
    String? rutUrl,
    String? certificacionUrl,
    required bool aceptarHabeasData,
    required bool aceptarTerminos,
  }) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return null;
    final response = await http.patch(
      Uri.parse('$baseUrl/api/auth/onboarding'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({
        'rol': role,
        'documento_id_url': documentoIdUrl,
        'rut_url': rutUrl,
        'certificacion_url': certificacionUrl,
        'aceptar_habeas_data': aceptarHabeasData,
        'aceptar_terminos': aceptarTerminos,
      }),
    );
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      if (data['user'] != null && data['user']['role'] != null) {
        try {
          await SecureStorageService().write(
            'userRole',
            data['user']['role'].toString(),
          );
        } catch (_) {}
      }
      return data;
    }
    return null;
  }

  static Future<String?> getToken() async {
    // 🛡️ FIX-FLUTTER-03: el token se lee SOLO de almacenamiento cifrado.
    // Antes había un fallback a SharedPreferences (localStorage en web, texto
    // plano) que se activaba justo cuando el almacén cifrado lanzaba — es decir,
    // degradaba a lo inseguro ante el error. Si el almacén cifrado no responde,
    // se devuelve null en vez de exponer el token a un XSS.
    try {
      final token = await SecureStorageService().read('token');
      return (token != null && token.isNotEmpty) ? token : null;
    } catch (_) {
      return null;
    }
  }

  static Future<AuthLogoutResult> logout() async {
    // La sesión deja de existir en la app aunque el aviso al backend falle.
    marcarSesion(false);

    // Consentimientos locales se borran con las preferencias al cerrar sesión;
    // revocar también el estado en memoria antes de cambiar de cuenta.
    AnalyticsService().setTelemetriaHabilitada(false);
    await CrashReportingService.instance.setEnabled(false);

    // Desregistrar FCM mientras el JWT todavía es válido. El backend puede
    // rechazar el token después de que /logout lo agregue a la blacklist.
    try {
      await FcmService.instance.clearTokenOnLogout();
    } catch (_) {}

    var logoutRequestSucceeded = false;
    try {
      final baseUrl = await getBaseUrl();
      final token = await getToken();
      if (token != null) {
        final response = await http.post(
          Uri.parse('$baseUrl/api/auth/logout'),
          headers: {
            ..._jsonHeaders,
            'Authorization': 'Bearer $token',
          },
        ).timeout(const Duration(seconds: 5));
        logoutRequestSucceeded =
            response.statusCode >= 200 && response.statusCode < 300;
      }
    } catch (_) {}

    // Limpiar primero el almacén del JWT. Un fallo al limpiar preferencias
    // nunca debe saltarse este intento.
    Object? cleanupError;
    try {
      await SecureStorageService().clearAll();
    } catch (error) {
      cleanupError = error;
    }

    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.clear();
    } catch (error) {
      cleanupError ??= error;
    }
    ApiService.resetCachedBaseUrl();
    AudienceService.resetForLogout();

    return AuthLogoutResult(
      logoutRequestSucceeded: logoutRequestSucceeded,
      localCleanupSucceeded: cleanupError == null,
    );
  }

  static Future<Map<String, dynamic>> forgotPassword(String email) async {
    final baseUrl = await getBaseUrl();
    final response = await http
        .post(
          Uri.parse('$baseUrl/api/auth/forgot-password'),
          headers: _jsonHeaders,
          body: json.encode({'email': email}),
        )
        .timeout(const Duration(seconds: 25));
    final decoded = json.decode(response.body);
    if (decoded is Map<String, dynamic>) {
      if (response.statusCode >= 400) {
        return {
          'error': decoded['message'] ??
              decoded['error'] ??
              'No se pudo solicitar el código.'
        };
      }
      return decoded;
    }
    return {'error': 'Respuesta inesperada del servidor.'};
  }

  static Future<Map<String, dynamic>> resetPassword({
    required String email,
    required String otp,
    required String newPassword,
  }) async {
    final baseUrl = await getBaseUrl();
    final response = await http
        .post(
          Uri.parse('$baseUrl/api/auth/reset-password'),
          headers: _jsonHeaders,
          body: json.encode({
            'email': email,
            'otp': otp,
            'new_password': newPassword,
          }),
        )
        .timeout(const Duration(seconds: 25));
    final decoded = json.decode(response.body);
    if (decoded is Map<String, dynamic>) {
      if (response.statusCode >= 400) {
        return {
          'error': decoded['message'] ??
              decoded['error'] ??
              'No se pudo restablecer la contraseña.'
        };
      }
      return decoded;
    }
    return {'error': 'Respuesta inesperada del servidor.'};
  }

  static Future<Map<String, dynamic>?> loginWithGoogle(String idToken,
      {String? roleIntent}) async {
    final baseUrl = await getBaseUrl();
    // Se lee aquí y no se pasa por parámetro: todos los botones de Google de la
    // app entran por este método y ninguno tendría que acordarse de enviarlo.
    final prefs = await SharedPreferences.getInstance();
    final _codigoInvitacionGuardado =
        (prefs.getString('codigoInvitacionPendiente') ?? '').trim();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/google'),
      headers: _jsonHeaders,
      body: json.encode({
        'idToken': idToken,
        if (roleIntent != null) 'role_intent': roleIntent,
        // Invitación pendiente: quien entra con Google también puede venir de un
        // enlace. Sin esto, la cuenta nacía sin referente y el premio se perdía.
        if (_codigoInvitacionGuardado.isNotEmpty) 'ref': _codigoInvitacionGuardado,
      }),
    ).timeout(const Duration(seconds: 25));
    try {
      final data = json.decode(response.body);
      if (response.statusCode == 200 && data is Map<String, dynamic>) {
        // El código ya se envió al backend; no debe asociarse a otra sesión.
        await prefs.remove('codigoInvitacionPendiente');
        if (data['token'] != null) {
          await SecureStorageService().write('token', data['token']);
      marcarSesion(true);
        }
        if (data['user'] != null) {
          await _persistUserIdentity(data['user']);
        }

        // 🔔 Registrar token FCM tras login con Google exitoso
        await FcmService.instance.registerToken();

        return data;
      }
      if (data is Map<String, dynamic>) return data;
    } catch (_) {}
    return null;
  }

  /// Login con Facebook.
  ///
  /// El cliente entrega el `accessToken` que emite el SDK de Facebook; el backend
  /// lo verifica contra la Graph API y emite el JWT de GlowApp. Mismo contrato de
  /// respuesta que [loginWithGoogle], así que el llamador reutiliza el guardado de
  /// token y el registro de FCM.
  ///
  /// Requiere: app de Facebook creada (App ID) y el endpoint
  /// `POST /api/auth/facebook` en el backend.
  static Future<Map<String, dynamic>?> loginWithFacebook(String accessToken,
      {String? roleIntent}) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/facebook'),
      headers: _jsonHeaders,
      body: json.encode({
        'accessToken': accessToken,
        if (roleIntent != null) 'role_intent': roleIntent,
      }),
    ).timeout(const Duration(seconds: 25));
    try {
      final data = json.decode(response.body);
      if (response.statusCode == 200 && data is Map<String, dynamic>) {
        if (data['token'] != null) {
          await SecureStorageService().write('token', data['token']);
      marcarSesion(true);
        }
        if (data['user'] != null) {
          await _persistUserIdentity(data['user']);
        }
        await FcmService.instance.registerToken();
        return data;
      }
      if (data is Map<String, dynamic>) return data;
    } catch (_) {}
    return null;
  }

  /// Fallback para cuando google_sign_in_web devuelve accessToken pero no idToken
  /// (comportamiento de GIS en google_sign_in 6.x con popup flow)
  static Future<Map<String, dynamic>?> loginWithGoogleAccessToken(
      String accessToken) async {
    final baseUrl = await getBaseUrl();
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/google'),
      headers: _jsonHeaders,
      body: json.encode({'accessToken': accessToken}),
    ).timeout(const Duration(seconds: 25));
    try {
      final data = json.decode(response.body);
      if (response.statusCode == 200 && data is Map<String, dynamic>) {
        if (data['token'] != null) {
          await SecureStorageService().write('token', data['token']);
      marcarSesion(true);
        }
        if (data['user'] != null) {
          await _persistUserIdentity(data['user']);
        }

        // 🔔 Registrar token FCM tras login con Google (access token) exitoso
        await FcmService.instance.registerToken();

        return data;
      }
      if (data is Map<String, dynamic>) return data;
    } catch (_) {}
    return null;
  }

  /// Envía el RUT a revisión del equipo (D-GL-030).
  ///
  /// El soporte viaja como data URI porque la app no tiene bucket propio para
  /// documentos de perfil; el backend calcula el hash y NO aplica la
  /// responsabilidad de IVA hasta que la revisión quede aprobada.
  static Future<Map<String, dynamic>?> enviarRutParaRevision({
    required String rutNumero,
    required int rutResponsabilidadCodigo,
    required String soporteDataUri,
  }) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    // Sin sesión no hay nada que enviar. Devolver `null` aquí se confundía con un
    // fallo de red y la pantalla culpaba a la conexión del usuario.
    if (token == null) return {'error': 'SIN_SESION'};
    final response = await http.post(
      Uri.parse('$baseUrl/api/provider/fiscal/rut'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({
        'rut_numero': rutNumero,
        'rut_responsabilidad_codigo': rutResponsabilidadCodigo,
        'soporte_url': soporteDataUri,
      }),
    );
    try {
      final data = json.decode(response.body);
      if (data is Map<String, dynamic>) {
        // Se devuelve también el estado HTTP: un 400/409 trae el motivo real y la
        // pantalla debe mostrarlo en vez de culpar a la conexión.
        return {...data, 'status': response.statusCode, 'ok': response.statusCode < 400};
      }
    } catch (_) {}
    return {
      'error': 'RESPUESTA_INVALIDA',
      'detalle': 'El servidor respondió HTTP ${response.statusCode} sin un detalle válido.',
      'status': response.statusCode,
    };
  }

  /// Capacidades de la cuenta (D-GL-031). La app no deduce el estado: lo lee.
  ///
  /// Devuelve `null` si no hay sesión o la petición falla; la UI debe tratar el
  /// null como "no mostrar aviso", nunca como "todo permitido".
  static Future<Map<String, dynamic>?> obtenerCapacidadesProveedor() async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return null;
    try {
      final response = await http.get(
        Uri.parse('$baseUrl/api/provider/capacidades'),
        headers: {
          ..._jsonHeaders,
          'Authorization': 'Bearer $token',
        },
      );
      if (response.statusCode != 200) return null;
      final data = json.decode(response.body);
      return data is Map<String, dynamic> ? data : null;
    } catch (_) {
      return null;
    }
  }

  static Future<bool> selectRole(String role) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return false;
    final response = await http.post(
      Uri.parse('$baseUrl/api/auth/select-role'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({'role': role}),
    );
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      if (data['user'] != null && data['user']['role'] != null) {
        try {
          await SecureStorageService().write(
            'userRole',
            data['user']['role'].toString(),
          );
        } catch (_) {}
      }
      return true;
    }
    return false;
      }

      /// Obtiene el perfil del usuario autenticado desde /api/users/profile.
      /// Incluye estatus_verificacion para prestadores (PENDIENTE | APROBADO | RECHAZADO)
      /// y rechazo_verificacion_nota si está rechazado.
      static Future<Map<String, dynamic>?> fetchProfile() async {
        final baseUrl = await getBaseUrl();
        final token = await getToken();
        if (token == null) return null;
        final response = await http.get(
          Uri.parse('$baseUrl/api/users/profile'),
          headers: {
            ..._jsonHeaders,
            'Authorization': 'Bearer $token',
          },
        );
        if (response.statusCode != 200) return null;
        final data = json.decode(response.body);
        return data is Map<String, dynamic> ? data : null;
      }

      static Future<Map<String, dynamic>?> createSalon({
    required String nombreSalon,
    String? nit,
    String? direccion,
    String? telefono,
    String? ciudad,
    double? latitude,
    double? longitude,
    bool locationPublic = true,
  }) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return null;
    final response = await http.post(
      Uri.parse('$baseUrl/api/salon/create'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({
        'nombre_salon': nombreSalon,
        'nit': nit,
        'direccion': direccion,
        'telefono': telefono,
        'ciudad': ciudad,
        if (latitude != null) 'latitude': latitude,
        if (longitude != null) 'longitude': longitude,
        'location_public': locationPublic,
      }),
    );
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    return null;
  }

  static Future<Map<String, dynamic>?> inviteTeamMember({
    required int salonId,
    required String email,
    required String subRol,
  }) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return null;
    final response = await http.post(
      Uri.parse('$baseUrl/api/salon/invite'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({
        'salon_id': salonId,
        'email': email,
        'sub_rol': subRol,
      }),
    );
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    return null;
  }

  /// Vista previa pública de una invitación (sin sesión): salón, rol y correo
  /// invitado. Devuelve `null` si no hay red; el backend responde 200 con
  /// `valid:false` para invitaciones vencidas, usadas o inexistentes.
  static Future<Map<String, dynamic>?> previewInvitation(String tokenParam) async {
    try {
      final baseUrl = await getBaseUrl();
      final response = await http
          .get(
            Uri.parse('$baseUrl/api/salon/invitation/$tokenParam'),
            headers: _jsonHeaders,
          )
          .timeout(const Duration(seconds: 20));
      final body = json.decode(response.body);
      if (body is Map<String, dynamic>) return body;
      return null;
    } catch (_) {
      return null;
    }
  }

  static Future<Map<String, dynamic>?> acceptSalonInvitation(
      String tokenParam) async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null || token.isEmpty) {
      return {
        'success': false,
        'code': 'NO_SESSION',
        'error': 'Inicia sesión con el correo invitado para aceptar la invitación.',
      };
    }
    final response = await http.post(
      Uri.parse('$baseUrl/api/salon/accept-invitation'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
      body: json.encode({'token': tokenParam}),
    );
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    // El backend explica en el cuerpo POR QUÉ no se pudo aceptar (invitación de
    // otro correo, vencida, ya usada). Devolver null aquí tiraba ese mensaje y
    // dejaba al usuario con un "no se pudo procesar" genérico.
    try {
      final body = json.decode(response.body);
      if (body is Map<String, dynamic>) return body;
    } catch (_) {
      // respuesta sin cuerpo JSON: el llamador usa su mensaje por defecto
    }
    return null;
  }

  static Future<Map<String, dynamic>?> getMySalon() async {
    final baseUrl = await getBaseUrl();
    final token = await getToken();
    if (token == null) return null;
    final response = await http.get(
      Uri.parse('$baseUrl/api/salon/my-salon'),
      headers: {
        ..._jsonHeaders,
        'Authorization': 'Bearer $token',
      },
    );
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    // El backend explica en el cuerpo por qué no cargó (401, 404 sin salón, 500).
    // Devolver null aquí hacía que la pantalla no distinguiera "no tengo salón"
    // de "el servidor falló" y acabara inventando un salón.
    try {
      final body = json.decode(response.body);
      if (body is Map<String, dynamic>) return body;
    } catch (_) {
      // respuesta sin cuerpo JSON: el llamador usa su mensaje por defecto
    }
    return null;
  }

  static Future<Map<String, dynamic>?> switchContext(
      String businessProfileId) async {
    try {
      final baseUrl = await getBaseUrl();
      // 🛡️ FIX-FLUTTER-03: token solo desde almacenamiento cifrado.
      final authToken = await SecureStorageService().read('token');

      if (authToken == null) return null;

      final response = await http
          .post(
            Uri.parse('$baseUrl/api/auth/context/switch'),
            headers: {
              ..._jsonHeaders,
              'Authorization': 'Bearer $authToken',
            },
            body: json.encode({'business_profile_id': businessProfileId}),
          )
          .timeout(const Duration(seconds: 20));

      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        final newToken = data['token'] as String?;
        if (newToken != null) {
          // 🛡️ FIX-FLUTTER-03: rotación de token solo en almacenamiento cifrado.
          await SecureStorageService().write('token', newToken);
        marcarSesion(true);
        }

        if (data['active_context'] != null) {
          try {
            await SecureStorageService()
                .write('activeBusinessProfileId', businessProfileId);
          } catch (_) {}
          final activeContext = data['active_context'] as Map<String, dynamic>;
          if (activeContext['role'] != null) {
            try {
              await SecureStorageService().write(
                'userRole',
                activeContext['role'].toString(),
              );
            } catch (_) {}
          }
        }
        return data;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  /// Fase 5 · D5.3: vuelve al contexto personal (independiente), sin
  /// businessProfileId en el token. Se usa al salir de la esfera "Salón".
  static Future<Map<String, dynamic>?> switchPersonalContext() async {
    try {
      final baseUrl = await getBaseUrl();
      final authToken = await SecureStorageService().read('token');
      if (authToken == null) return null;

      final response = await http
          .post(
            Uri.parse('$baseUrl/api/auth/context/personal'),
            headers: {
              ..._jsonHeaders,
              'Authorization': 'Bearer $authToken',
            },
            body: json.encode({}),
          )
          .timeout(const Duration(seconds: 20));

      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        final newToken = data['token'] as String?;
        if (newToken != null) {
          await SecureStorageService().write('token', newToken);
          marcarSesion(true);
        }
        try {
          await SecureStorageService().delete('activeBusinessProfileId');
        } catch (_) {}
        return data is Map<String, dynamic> ? data : null;
      }
      return null;
    } catch (e) {
      return null;
    }
  }
}

/// Código de invitación que trae la URL de arranque (`#/auth/register?ref=...`),
/// o `null`. En web se lee del fragmento; en móvil llega por el registro normal
/// y la app lo pasa explícito.
/// Normaliza un código de invitación escrito a mano.
///
/// La gente lo copia con espacios, en minúsculas o con el enlace completo
/// pegado por error. Se limpia todo eso aquí y no en el backend: el formato del
/// código es un asunto de la app.
String normalizarCodigoInvitacion(String? crudo) {
  if (crudo == null) return '';
  var limpio = crudo.trim();
  // Si pegó el enlace entero, delegar en quien ya sabe leerlo: el `ref` puede
  // venir en la query o —como en la web— dentro del fragmento (`#/register?ref=`),
  // y ahí `queryParameters` no lo ve.
  if (limpio.contains('://') || limpio.contains('ref=')) {
    final enlace = Uri.tryParse(limpio);
    final delEnlace = enlace == null ? null : codigoInvitacionDeLaUrl(enlace);
    if (delEnlace != null && delEnlace.trim().isNotEmpty) limpio = delEnlace;
  }
  limpio = limpio.toUpperCase();
  // Sólo letras y números: fuera comillas, guiones de más y saltos de línea.
  limpio = limpio.replaceAll(RegExp(r'[^A-Z0-9]'), '');
  return limpio;
}

String? codigoInvitacionDeLaUrl(Uri url) {
  final delFragmento = Uri.splitQueryString(
    url.fragment.contains('?') ? url.fragment.split('?').last : '',
  );
  final deLaQuery = url.queryParameters;
  final codigo = delFragmento['ref'] ?? deLaQuery['ref'];
  final limpio = codigo?.trim();
  return (limpio == null || limpio.isEmpty) ? null : limpio;
}
