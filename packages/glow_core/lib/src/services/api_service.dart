// lib/services/api_service.dart
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'api_error.dart';
import 'app_update_service.dart';
import 'booking_selection.dart';
import 'payload.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
// ignore: depend_on_referenced_packages
import 'package:http_parser/http_parser.dart' as http_parser;
import '../models/provider_model.dart';
import '../models/service_model.dart';
import 'active_salon_service.dart';
import 'secure_storage_service.dart';
import 'connectivity_service.dart';

class ApiService {
  // --- CONFIGURACIÓN DE ENTORNO DE DESARROLLO / PRODUCCIÓN ---
  static const bool useStaging = false;
  static const String productionUrl =
      'https://glowapp-api-production.up.railway.app';
  // Apuntaba a belleza-app-production, el backend archivado: sus respuestas no
  // son las de esta app (y su verificación de Google es otra).
  static const String stagingUrl = 'https://glowapp-api-staging.up.railway.app';

  static String? _cachedBaseUrl;
  static final List<String> _ports = ['8080', '8082', '3000', '3001'];

  static void resetCachedBaseUrl() {
    _cachedBaseUrl = null;
  }

  static String get _host => kIsWeb ? 'localhost' : '10.0.2.2';

  static String get baseUrl {
    const envUrl = String.fromEnvironment('API_URL');
    if (envUrl.isNotEmpty) return envUrl;
    if (useStaging) return stagingUrl;
    if (_cachedBaseUrl != null) return _cachedBaseUrl!;
    if (kIsWeb) {
      final origin = Uri.base.origin;
      if (origin.isEmpty || origin.contains('localhost') || origin.contains('127.0.0.1')) {
        return 'http://$_host:8080';
      }
      if (!kDebugMode) {
        throw StateError(
          'Falta --dart-define=API_URL en una build web de release; '
          'se bloqueó el fallback al backend de producción.',
        );
      }
      // El sitio se sirve como estático y NO reescribe /api: pedir
      // https://glowapp-client.web.app/api/... devuelve el index.html con 200 y
      // cualquier respuesta muere en el json.decode. Por eso el login social
      // decía "el servidor rechazó el token" sin haber hablado con el servidor.
      return productionUrl;
    }
    return 'http://$_host:8080';
  }

  static String get _baseUrl => baseUrl;
  static String get _apiPath => '/api';

  /// Audiencia de la app: 'client' (glow_client) o 'provider' (glow_provider).
  /// Se configura al inicio en main.dart de cada app.
  static String appAudience = 'client';

  static final List<String> _candidateHosts = [
    '10.88.245.166',
    '127.0.0.1',
    'localhost',
    '10.0.2.2',
  ];

  static Future<void> ensureBaseUrl() async {
    // Un `--dart-define=API_URL` explícito manda sobre todo lo demás. Antes se
    // ignoraba aquí: la guarda de release saltaba igual y una build de release
    // servida en localhost (como se valida un bundle antes de publicarlo) moría
    // con «Falta --dart-define=API_URL» aunque el define estuviera puesto.
    const envUrl = String.fromEnvironment('API_URL');
    if (envUrl.isNotEmpty) {
      _cachedBaseUrl = envUrl;
      return;
    }
    if (useStaging) {
      _cachedBaseUrl = stagingUrl;
      return;
    }
    if (kIsWeb) {
      final origin = Uri.base.origin;
      if (origin.isNotEmpty && !origin.contains('localhost') && !origin.contains('127.0.0.1')) {
        if (!kDebugMode) {
          throw StateError(
            'Falta --dart-define=API_URL en una build web de release: '
            'se bloqueó el fallback al backend de producción.',
          );
        }
        _cachedBaseUrl = productionUrl;
        return;
      }
    }
    if (_cachedBaseUrl != null) return;

    // El sondeo de hosts y el fallback a `stagingUrl` son de desarrollo. En una
    // build de release sin `--dart-define=API_URL` esto terminaría hablando HTTP
    // plano contra una IP de LAN y, si nada responde, cayendo en silencio a un
    // backend de demostración. Mejor romper en voz alta que apuntar al sitio
    // equivocado.
    if (!kDebugMode) {
      throw StateError(
        'Falta --dart-define=API_URL en una build de release: no se sondean '
        'hosts de LAN ni se cae a un backend de demo.',
      );
    }

    for (final host in _candidateHosts) {
      for (final port in _ports) {
        final url = 'http://$host:$port';
        try {
          final response = await http
              .get(Uri.parse('$url/api/health'))
              .timeout(const Duration(milliseconds: 1200));
          if (response.statusCode == 200) {
            final contentType = response.headers['content-type'] ?? '';
            if (contentType.toLowerCase().contains('application/json')) {
              final data = json.decode(response.body);
              if (data['status'] == 'OK' ||
                  data['message']?.toString().contains('funcionando') == true) {
                _cachedBaseUrl = url;
                if (kDebugMode) {
                  debugPrint('🔌 ApiService: BaseUrl detectado y fijado en $_cachedBaseUrl');
                }
                return;
              }
            }
          }
        } catch (_) {
          // Continuar al siguiente puerto/host
        }
      }
    }

    // Fallback a staging si los hosts locales no responden en dispositivo físico
    _cachedBaseUrl = stagingUrl;
    if (kDebugMode) {
      debugPrint('🔌 ApiService: Fallback automático a staging en $_cachedBaseUrl');
    }
  }

  static String normalizeUrl(String? rawUrl) {
    if (rawUrl == null || rawUrl.isEmpty) return '';

    final activeBase = Uri.parse(_baseUrl);

    if (rawUrl.startsWith('/')) {
      return '${activeBase.toString()}$rawUrl';
    }

    final parsed = Uri.tryParse(rawUrl);
    if (parsed == null || !parsed.hasScheme) return rawUrl;

    final isLocalHost =
        parsed.host == 'localhost' || parsed.host == '127.0.0.1';
    if (!isLocalHost) return rawUrl;

    return Uri(
      scheme: activeBase.scheme,
      host: activeBase.host,
      port: activeBase.port,
      path: parsed.path,
      query: parsed.query.isEmpty ? null : parsed.query,
    ).toString();
  }

  static dynamic _normalizeDynamicUrls(dynamic value) {
    if (value is Map<String, dynamic>) {
      return value.map((key, entryValue) {
        final shouldNormalize = entryValue is String &&
            const {
              'avatar_url',
              'image_url',
              'preview_url',
              'original_image_url',
              'url',
            }.contains(key);

        return MapEntry(
          key,
          shouldNormalize
              ? normalizeUrl(entryValue)
              : _normalizeDynamicUrls(entryValue),
        );
      });
    }

    if (value is List) {
      return value.map(_normalizeDynamicUrls).toList();
    }

    return value;
  }

  // 🔹 MÉTODO CENTRALIZADO PARA OBTENER HEADERS CON TOKEN
  static Future<Map<String, String>> _getAuthHeaders() async {
    await ensureBaseUrl();
    final headers = {'Content-Type': 'application/json'};
    
    // Header X-App-Audience para audience scoping en backend (Fase 4)
    // Valor: 'client' (glow_client) o 'provider' (glow_provider)
    headers['X-App-Audience'] = appAudience;
    // Ítem 79: versión de la app en cada petición. Permite que el backend
    // aplique la política de versión mínima sobre la petición real y no solo
    // sobre lo que el cliente dice al arrancar.
    headers['X-App-Version'] = AppUpdateService.currentVersion;
    
    final token = await _getToken();
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    } else {
      if (kDebugMode) {
        debugPrint('⚠️  No hay token disponible para Authorization');
      }
    }

    try {
      final activeSalonId = ActiveSalonService.instance.activeSalonId;
      if (activeSalonId != null) {
        headers['x-active-salon-id'] = activeSalonId.toString();
      }
    } catch (e) {
      if (kDebugMode) {
        debugPrint('⚠️ Error al leer activeSalonId en _getAuthHeaders: $e');
      }
    }

    return headers;
  }

  // Exponer headers públicos para analíticas u otros servicios externos
  static Future<Map<String, String>> getAuthHeaders() => _getAuthHeaders();

  static Future<String?> _getToken() async {
    // 🛡️ FIX-FLUTTER-03: única fuente de verdad para el token. Se elimina el
    // fallback a SharedPreferences (localStorage en web, texto plano) que un XSS
    // podía exfiltrar. Antes existía una segunda instancia de FlutterSecureStorage
    // aquí; ahora se centraliza en SecureStorageService (con config web).
    try {
      final token = await SecureStorageService().read('token');
      return (token != null && token.isNotEmpty) ? token : null;
    } catch (_) {
      return null;
    }
  }

  // ─── Resiliencia de red (FIX-FLUTTER-08) ────────────────────────
  // Antes: 50 timeouts fijos de 30s duplicados, 0 reintentos y ninguna
  // detección de conectividad. Ahora: un timeout único configurable, un motor
  // de reintentos con backoff exponencial y cortocircuito si no hay red.

  /// Timeout único para todas las peticiones HTTP.
  // 30 s de espera sin ninguna señal es abandono: a 15 s el usuario ya esta
  // mirando otra cosa o ha cerrado la app.
  static Duration requestTimeout = const Duration(seconds: 15);

  /// Reintentos tras el intento inicial (backoff 1x, 2x, 4x…).
  static const int maxRetries = 3;

  /// Retardo base del backoff exponencial.
  static const Duration baseRetryDelay = Duration(milliseconds: 400);

  /// `true` si [error] es transitorio y la petición admite reintento.
  ///
  /// Se clasifica por tipo y por mensaje para no importar `dart:io` aquí
  /// (rompería la compilación web del paquete).
  static bool isRetryableError(Object error) {
    if (error is OfflineException) return true;
    if (error is TimeoutException) return true;
    if (error is http.ClientException) return true;

    final type = error.runtimeType.toString();
    if (type == 'SocketException' ||
        type == 'HttpException' ||
        type == 'HandshakeException' ||
        type == 'WebSocketException') {
      return true;
    }

    final message = error.toString().toLowerCase();
    if (message.contains('timeout') ||
        message.contains('timed out') ||
        message.contains('connection') ||
        message.contains('socket') ||
        message.contains('network') ||
        message.contains('handshake') ||
        message.contains('temporarily unavailable')) {
      return true;
    }

    // 5xx, 408 y 429 son reintentables; el resto de 4xx no.
    return RegExp(r'\b(5\d\d|408|429)\b').hasMatch(message);
  }

  /// Ejecuta [request] con backoff exponencial (base, 2x, 4x…).
  ///
  /// - Sin conectividad no se envía la petición: se agota el presupuesto de
  ///   reintentos y se lanza [OfflineException].
  /// - Los errores no reintentables (4xx, validación) se propagan de inmediato.
  ///
  /// [isConnected] y [delay] son inyectables para pruebas deterministas.
  @visibleForTesting
  static Future<T> runWithRetry<T>(
    Future<T> Function() request, {
    int retries = ApiService.maxRetries,
    Duration baseDelay = ApiService.baseRetryDelay,
    Future<bool> Function()? isConnected,
    Future<void> Function(Duration duration)? delay,
  }) async {
    final connectivityCheck = isConnected ?? ConnectivityService.check;
    final sleep = delay ?? Future<void>.delayed;

    Object lastError = const OfflineException();
    var attempt = 0;

    while (true) {
      var online = true;
      try {
        online = await connectivityCheck();
      } catch (_) {
        online = true; // sondeo caído: preferimos intentar la petición
      }

      if (online) {
        try {
          return await request();
        } catch (error) {
          if (!isRetryableError(error)) rethrow;
          lastError = error;
        }
      } else {
        lastError = const OfflineException();
      }

      if (attempt >= retries) break;
      final wait = baseDelay * (1 << attempt); // 1x, 2x, 4x…
      if (kDebugMode) {
        debugPrint('🔁 ApiService: reintento ${attempt + 1}/$retries en ${wait.inMilliseconds}ms');
      }
      await sleep(wait);
      attempt++;
    }

    throw lastError;
  }

  /// Decodifica [response] y normaliza el error incluyendo el status code,
  /// de forma que [isRetryableError] pueda clasificarlo.
  static dynamic _decodeResponse(http.Response response) {
    final status = response.statusCode;
    if (status >= 200 && status < 300) {
      if (response.body.trim().isEmpty) return null;
      return safeJsonDecode(response.body);
    }
    var detail = 'Error $status';
    final quotaError = parseSaasQuotaExceeded(response.body);
    if (quotaError != null) throw quotaError;
    try {
      final data = jsonDecode(response.body);
      if (data is Map && data['error'] != null) {
        detail = '${data['error']}';
      }
    } catch (_) {}
    throw Exception('$status $detail');
  }

  // ─── Métodos genéricos HTTP (para nuevas funcionalidades) ───────
  /// GET autenticado para documentos binarios como comprobantes PDF.
  static Future<Uint8List> getBytes(String path) {
    return runWithRetry(() async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response = await http.get(uri, headers: headers).timeout(requestTimeout);
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return response.bodyBytes;
      }
      throw Exception('${response.statusCode} No se pudo descargar el documento');
    });
  }
  /// GET con reintentos (petición idempotente).
  static Future<dynamic> get(String path) {
    return runWithRetry(() async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response =
          await http.get(uri, headers: headers).timeout(requestTimeout);
      if (kDebugMode) {
        debugPrint('🌐 ApiService.get: Response Code: ${response.statusCode}');
      }
      return _decodeResponse(response);
    });
  }

  /// POST sin reintentos automáticos: no es idempotente y reintentarlo podría
  /// duplicar efectos (reservas, pagos). Aun así corta en seco sin red.
  static Future<dynamic> post(String path, Map<String, dynamic> body) {
    return runWithRetry(retries: 0, () async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response = await http
          .post(uri, headers: headers, body: jsonEncode(body))
          .timeout(requestTimeout);
      return _decodeResponse(response);
    });
  }

  /// PUT con reintentos (petición idempotente).
  static Future<dynamic> put(String path, Map<String, dynamic> body) {
    return runWithRetry(() async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response = await http
          .put(uri, headers: headers, body: jsonEncode(body))
          .timeout(requestTimeout);
      return _decodeResponse(response);
    });
  }

  /// PATCH con reintentos (actualización parcial idempotente).
  static Future<dynamic> patch(String path, Map<String, dynamic> body) {
    return runWithRetry(() async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response = await http
          .patch(uri, headers: headers, body: jsonEncode(body))
          .timeout(requestTimeout);
      return _decodeResponse(response);
    });
  }

  /// DELETE con reintentos (petición idempotente).
  static Future<dynamic> delete(String path) {
    return runWithRetry(() async {
      await ensureBaseUrl();
      final headers = await _getAuthHeaders();
      final uri = Uri.parse('$_baseUrl$path');
      final response = await http
          .delete(uri, headers: headers)
          .timeout(requestTimeout);
      return _decodeResponse(response);
    });
  }


  // ─────────────────────────────────────────────────────────────
  // PROVEEDORES (Públicos - sin token requerido)
  // ─────────────────────────────────────────────────────────────

  static dynamic safeJsonDecode(String rawBody) {
    final trimmed = rawBody.trim();
    if (trimmed.startsWith('<')) {
      throw Exception('Respuesta no válida del servidor (HTML en lugar de JSON).');
    }
    return json.decode(rawBody);
  }

  static Future<List<ProviderModel>> fetchProvidersSecured(
      {double? latitude, double? longitude, int? radiusMetros}) async {
    await ensureBaseUrl();
    String url = '$_baseUrl$_apiPath/providers';
    if (latitude != null && longitude != null) {
      url += '?lat=$latitude&lon=$longitude';
      // Sin radio el backend usa 50 km: el boton «ampliar la busqueda» no
      // cambiaria nada.
      if (radiusMetros != null) url += '&radius=$radiusMetros';
    }
    final headers = await _getAuthHeaders();
    final response =
        await http.get(Uri.parse(url), headers: headers).timeout(requestTimeout);
    if (response.statusCode == 200) {
      final decoded = safeJsonDecode(response.body);
      final data = _normalizeDynamicUrls(decoded);
      return (data['data'] as List<dynamic>)
          .whereType<Map<String, dynamic>>()
          .map((j) => ProviderModel.fromJson(j))
          .toList();
    }
    throw Exception('Error ${response.statusCode}');
  }

  static Future<List<Map<String, dynamic>>> fetchProductsByTag(String tag) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/products?tag=$tag'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception('Error al obtener productos');
  }

  static Future<Map<String, dynamic>> fetchProviderDetails(
      String providerId) async {
    await ensureBaseUrl();
    if (providerId.trim().isEmpty) {
      throw Exception('Falta el identificador del prestador');
    }
    // Sin `X-App-Audience` el backend responde 400 antes del handler: esta
    // llamada era la unica del servicio que iba sin cabeceras, y por eso el
    // detalle del prestador solo decia «Error 400».
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/providers/$providerId'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = _normalizeDynamicUrls(json.decode(response.body));
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(_mensajeDeError(response));
  }

  /// Mensaje legible a partir de una respuesta fallida.
  ///
  /// El backend devuelve `{success:false, error:"..."}`; mostrar solo el codigo
  /// convierte un «Falta X-App-Audience» en un inutil «Error 400».
  static String _mensajeDeError(http.Response response) {
    try {
      final data = json.decode(response.body);
      if (data is Map) {
        final detalle = data['error'] ?? data['message'];
        if (detalle != null && detalle.toString().trim().isNotEmpty) {
          return detalle.toString();
        }
      }
    } catch (_) {
      // Cuerpo no JSON (por ejemplo un 502 de HTML): se usa el codigo.
    }
    return 'Error ${response.statusCode}';
  }

  // ─────────────────────────────────────────────────────────────
  // RESERVAS (Cliente) - REQUIEREN TOKEN
  // ─────────────────────────────────────────────────────────────
  static Future<Map<String, dynamic>> createBooking({
    required String providerId,
    required String serviceId,
    List<String>? serviceIds,
    required String scheduledAt,
    required String serviceAddress,
    String? notes,
    String? salonId,
    List<Map<String, dynamic>>? productosAdicionales,
    String? productDeliveryCity,
    String? productDeliveryAddress,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings'),
          headers: headers,
          body: json.encode({
            'provider_id': providerId,
            'service_id': serviceId,
            'service_ids': serviceIds ?? [serviceId],
            'scheduled_at': scheduledAt,
            'service_address': serviceAddress,
            'notes': notes,
            if (salonId != null && salonId.trim().isNotEmpty) 'salon_id': salonId,
            'productos_adicionales': productosAdicionales,
            if (productDeliveryCity != null && productDeliveryCity.trim().isNotEmpty)
              'product_delivery_city': productDeliveryCity.trim(),
            if (productDeliveryAddress != null && productDeliveryAddress.trim().isNotEmpty)
              'product_delivery_address': productDeliveryAddress.trim(),
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    // El catálogo cambió (servicio borrado o reasignado): la pantalla sabe
    // recargar el detalle y reintentar. Cualquier otro error sigue siendo
    // un mensaje de texto.
    if (esServiciosNoEncontrados(response.statusCode, response.body)) {
      throw const ServiciosNoEncontradosException();
    }
    final quotaError = parseSaasQuotaExceeded(response.body);
    if (quotaError != null) throw quotaError;
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchClientBookings() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/bookings/client'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  /// Verifica el código de 6 dígitos que confirma el servicio.
  ///
  /// El backend valida contra `otp_validaciones` y comprueba que la reserva sea
  /// del usuario. Devolver `true` sin llamarlo dejaba la confirmación en manos
  /// del cliente, y en el backend ese mismo paso libera el pago al prestador.
  static Future<bool> confirmBookingOtp(String bookingId, String codigo) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/confirm-otp'),
          headers: headers,
          body: jsonEncode({'codigo': codigo}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return true;
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'No se pudo verificar el código'));
  }

  static Future<Map<String, dynamic>> cancelBooking(String bookingId) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/cancel'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  /// Cambia la fecha de una cita. El backend permite una sola reprogramación
  /// por reserva (D-GL-023) y responde 409 si ya se usó.
  static Future<Map<String, dynamic>> rescheduleBooking(
      String bookingId, String scheduledAtIso) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/reschedule'),
          headers: headers,
          body: json.encode({'scheduled_at': scheduledAtIso}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Enlace de pago (Web Checkout de Wompi) para una cita pendiente.
  /// La firma de integridad la calcula el backend: el secreto no viaja al cliente.
  static Future<Map<String, dynamic>> createBookingPaymentLink(
      String bookingId,
      {String? redirectUrl}) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/payment-link'),
          headers: headers,
          body: redirectUrl == null
              ? null
              : json.encode({'redirect_url': redirectUrl}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Registra el token de notificaciones del dispositivo (FCM).
  /// Sin esto el backend no tiene a quién avisar cuando el servicio termina.
  static Future<void> registerFcmToken(String token, String deviceOs) async {
    final headers = await _getAuthHeaders();
    await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/auth/fcm-token'),
          headers: headers,
          body: json.encode({'fcm_token': token, 'device_os': deviceOs}),
        )
        .timeout(requestTimeout);
  }

  /// Código de confirmación del servicio. Solo lo puede leer el cliente de la
  /// reserva: es el PIN que libera el pago y el prestador no debe conocerlo.
  static Future<Map<String, dynamic>> fetchBookingOtp(String bookingId) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/otp'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> submitReview(
      String bookingId, int rating, String comment,
      {List<String> aspectos = const <String>[]}) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/review'),
          headers: headers,
          body: json.encode({
            'rating': rating,
            'comment': comment.isNotEmpty ? comment : null,
            'aspectos': aspectos,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  /// Token de aceptación de Wompi (Habeas Data), obligatorio al crear una
  /// transacción. La app NO conoce la llave pública del comercio: se lo pide al
  /// backend, que la guarda, junto con el permalink de los términos.
  static Future<Map<String, dynamic>> fetchWompiAcceptanceToken() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/payments/wompi/acceptance-token'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  /// Llave pública de Wompi (pub_test_* / pub_prod_*) para tokenizar tarjeta
  /// en el cliente (POST /tokens/cards). La app no la guarda: la pide al
  /// backend cada vez que abre el checkout.
  static Future<String> fetchWompiPublicKey() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/payments/wompi/public-key'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return data['public_key'] as String;
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  /// Inicia el cobro de un pedido de tienda (GlowStore).
  ///
  /// Mismo contrato que `payBooking` pero para pedidos de productos:
  /// - `NEQUI` exige `phoneNumber`
  /// - `CARD` exige `paymentMethodToken` o `paymentSourceId`
  /// El backend responde 202 (transacción creada, estado PENDING); el webhook confirma.
  static Future<Map<String, dynamic>> payOrder(
      String orderId,
      String paymentMethod, {
      String? phoneNumber,
      String? paymentMethodToken,
      int? installments,
      String? paymentSourceId,
      String? acceptanceToken,
      String? personalDataAuthToken,
      String? redirectUrl,
      Map<String, dynamic>? customerData,
    }) async {
      final headers = await _getAuthHeaders();
      final body = <String, dynamic>{
        'payment_method': paymentMethod,
        if (phoneNumber != null) 'phone_number': phoneNumber,
        if (paymentMethodToken != null) 'payment_method_token': paymentMethodToken,
        if (installments != null) 'installments': installments,
        if (paymentSourceId != null) 'payment_source_id': paymentSourceId,
        if (acceptanceToken != null) 'acceptance_token': acceptanceToken,
        if (personalDataAuthToken != null) 'personal_data_auth_token': personalDataAuthToken,
        // PSE / Daviplata / Bancolombia: sin estos dos el backend responde 400.
        if (redirectUrl != null) 'redirect_url': redirectUrl,
        if (customerData != null) 'customer_data': customerData,
      };

      final response = await http
          .post(
            Uri.parse('$_baseUrl$_apiPath/store/orders/$orderId/pay'),
            headers: headers,
            body: json.encode(body),
          )
          .timeout(requestTimeout);
      if (response.statusCode == 200 || response.statusCode == 202) {
        return json.decode(response.body);
      }
      throw Exception(
          extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
    }

    /// Obtiene la lista de pedidos del usuario (GlowStore).
    static Future<List<Map<String, dynamic>>> fetchStoreOrders() async {
      final headers = await _getAuthHeaders();
      final response = await http
          .get(
            Uri.parse('$_baseUrl$_apiPath/store/orders'),
            headers: headers,
          )
          .timeout(requestTimeout);
      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        return asMapList(data['data']);
      }
      throw Exception(
          extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
    }

    /// Obtiene el detalle de un pedido específico (GlowStore).
    static Future<Map<String, dynamic>> fetchStoreOrderById(String orderId) async {
      final headers = await _getAuthHeaders();
      final response = await http
          .get(
            Uri.parse('$_baseUrl$_apiPath/store/orders/$orderId'),
            headers: headers,
          )
          .timeout(requestTimeout);
      if (response.statusCode == 200) {
        return json.decode(response.body);
      }
      throw Exception(
          extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
    }

    /// El instrumento NO es simétrico entre métodos (contrato Wompi):
  /// - `NEQUI` exige `phoneNumber`; Wompi rechaza `token` en este método.
  /// - `CARD` exige `paymentMethodToken` (tokenizado en Wompi) o
  ///   `paymentSourceId` (fuente de pago guardada).
  ///
  /// El backend responde **202** cuando la transacción quedó creada pero aún en
  /// estado PENDING: quien confirma el pago es el webhook de Wompi, no esta
  /// llamada. Tratar el 202 como error dejaría al usuario con un fallo visible
  /// en un cobro que sí se inició.
  /// D-GL-023 — propina: 100% al prestador, 0% de comisión.
  /// Se envía después del servicio, nunca en el checkout.
  static Future<Map<String, dynamic>> submitTip(
      String bookingId, double amount) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/tip'),
          headers: headers,
          body: json.encode({'monto': amount.round()}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> payBooking(
    String bookingId,
    String paymentMethod, {
    String? phoneNumber,
    String? paymentMethodToken,
    int? installments,
    String? paymentSourceId,
    String? acceptanceToken,
    String? personalDataAuthToken,
    String? redirectUrl,
    Map<String, dynamic>? customerData,
  }) async {
    final headers = await _getAuthHeaders();
    final body = <String, dynamic>{
      'payment_method': paymentMethod,
      if (phoneNumber != null) 'phone_number': phoneNumber,
      if (paymentMethodToken != null) 'payment_method_token': paymentMethodToken,
      if (installments != null) 'installments': installments,
      if (paymentSourceId != null) 'payment_source_id': paymentSourceId,
      if (acceptanceToken != null) 'acceptance_token': acceptanceToken,
      if (personalDataAuthToken != null) 'personal_data_auth_token': personalDataAuthToken,
      // PSE / Bancolombia / Daviplata: Wompi exige a dónde volver y quién paga.
      // El backend los rechaza con 400 si faltan, así que no se envían vacíos.
      if (redirectUrl != null && redirectUrl.isNotEmpty) 'redirect_url': redirectUrl,
      if (customerData != null) 'customer_data': customerData,
    };

    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/pay'),
          headers: headers,
          body: json.encode(body),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 202) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // 🔹 NUEVOS: Gestión de Servicios del Proveedor - REQUIEREN TOKEN
  // ─────────────────────────────────────────────────────────────

  static Future<List<ServiceModel>> fetchProviderServices() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/services/provider'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return (data['data'] as List<dynamic>)
          .whereType<Map<String, dynamic>>()
          .map((j) => ServiceModel.fromJson(j))
          .toList();
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<ServiceModel> createService({
    required String name,
    required double price,
    required int durationMinutes,
    String? description,
    String? category,
    bool isActive = true,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/services'),
          headers: headers,
          body: json.encode({
            'name': name,
            'price': price,
            'duration_minutes': durationMinutes,
            'description': description,
            'category': category,
            'is_active': isActive,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 201 || response.statusCode == 200) {
      final data = json.decode(response.body);
      final rawService = (data['data'] ?? data['service']) as Map<String, dynamic>?;
      if (rawService != null) {
        return ServiceModel.fromJson(rawService);
      }
      if (data is Map<String, dynamic>) {
        return ServiceModel.fromJson(data);
      }
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<ServiceModel> updateService({
    required String id,
    required String name,
    required double price,
    required int durationMinutes,
    String? description,
    String? category,
    bool? isActive,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .put(
          Uri.parse('$_baseUrl$_apiPath/services/$id'),
          headers: headers,
          body: json.encode({
            'name': name,
            'price': price,
            'duration_minutes': durationMinutes,
            'description': description,
            'category': category,
            'is_active': isActive,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      final data = json.decode(response.body);
      final rawService = (data['data'] ?? data['service']) as Map<String, dynamic>?;
      if (rawService != null) {
        return ServiceModel.fromJson(rawService);
      }
      if (data is Map<String, dynamic>) {
        return ServiceModel.fromJson(data);
      }
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> deleteService(String id) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .delete(
          Uri.parse('$_baseUrl$_apiPath/services/$id'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // 🔹 NUEVOS: Subida de Imágenes y Portafolio
  // ─────────────────────────────────────────────────────────────

  static Future<String> uploadImage(
      Uint8List imageBytes, String filename) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/upload');
    final request = http.MultipartRequest('POST', uri);
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;

    // Detectar el MIME type basado en la extensión del archivo
    // Sin esto, Flutter Web envía 'application/octet-stream' y el backend lo rechaza
    final ext = filename.toLowerCase().split('.').last;
    final mimeTypes = {
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'png': 'image/png',
      'gif': 'image/gif',
      'webp': 'image/webp',
    };
    final contentType = mimeTypes[ext] ?? 'image/jpeg';
    final mimeParts = contentType.split('/');

    request.files.add(
      http.MultipartFile.fromBytes(
        'image',
        imageBytes,
        filename: filename,
        contentType: http_parser.MediaType(mimeParts[0], mimeParts[1]),
      ),
    );
    final streamedResponse =
        await request.send().timeout(const Duration(seconds: 45));
    final response = await http.Response.fromStream(streamedResponse);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return data['url'] as String;
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> uploadPayoutAccountEvidence(
      String evidenceId, Uint8List imageBytes, String filename, String mimeType) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final request = http.MultipartRequest(
      'POST',
      Uri.parse('$_baseUrl$_apiPath/wallet/bank-account/evidence/$evidenceId'),
    );
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;
    final mimeParts = mimeType.split('/');
    request.files.add(http.MultipartFile.fromBytes(
      'file', imageBytes,
      filename: filename,
      contentType: http_parser.MediaType(mimeParts[0], mimeParts[1]),
    ));
    final streamedResponse = await request.send().timeout(const Duration(seconds: 45));
    final response = await http.Response.fromStream(streamedResponse);
    final body = response.body.isEmpty ? <String, dynamic>{} : json.decode(response.body);
    if (response.statusCode >= 200 && response.statusCode < 300 && body is Map<String, dynamic>) {
      return body;
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'No se pudo cargar el soporte de la cuenta.'));
  }

  static Future<Map<String, dynamic>> updateAvatar(String imageUrl) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/users/avatar'),
          headers: headers,
          body: json.encode({'avatar_url': imageUrl}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchProviderPortfolio() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/portfolio/provider'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = _normalizeDynamicUrls(json.decode(response.body));
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> addPortfolioItem({
    required String imageUrl,
    String? title,
    String? category,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/portfolio'),
          headers: headers,
          body: json.encode({
            'image_url': imageUrl,
            'title': title,
            'category': category,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> deletePortfolioItem(String id) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .delete(
          Uri.parse('$_baseUrl$_apiPath/portfolio/$id'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> updatePortfolioItem({
    required String id,
    String? title,
    String? category,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .put(
          Uri.parse('$_baseUrl$_apiPath/portfolio/$id'),
          headers: headers,
          body: json.encode({
            'title': title,
            'category': category,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> fetchUserProfile() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/users/profile'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = _normalizeDynamicUrls(json.decode(response.body));
      return data['user'] as Map<String, dynamic>;
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> updateUserProfile({
    required String fullName,
    required String phone,
    String? description,
    int? activeStartHour,
    int? activeEndHour,
    Map<String, dynamic>? weeklySchedule,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/users/profile'),
          headers: headers,
          body: json.encode({
            'full_name': fullName,
            'phone': phone,
            if (description != null) 'description': description,
            if (activeStartHour != null) 'active_start_hour': activeStartHour,
            if (activeEndHour != null) 'active_end_hour': activeEndHour,
            if (weeklySchedule != null) 'weekly_schedule': weeklySchedule,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> fetchProviderSchedule() async {
    final res = await get('/api/provider/schedule');
    return res as Map<String, dynamic>;
  }

  static Future<void> updateProviderSchedule({
    required Map<String, dynamic> weeklySchedule,
    required int activeStartHour,
    required int activeEndHour,
  }) async {
    await put('/api/provider/schedule', {
      'weekly_schedule': weeklySchedule,
      'active_start_hour': activeStartHour,
      'active_end_hour': activeEndHour,
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 🔹 DATOS FISCALES DEL PRESTADOR (RESPONSABILIDAD DE IVA) — REQUIEREN TOKEN
  // ─────────────────────────────────────────────────────────────

  /// GET /api/provider/fiscal — estado de la responsabilidad de IVA del
  /// prestador.
  ///
  /// Devuelve `estado` ('DECLARADA' / 'SIN_DECLARAR'), `rut_numero`,
  /// `rut_responsabilidad_codigo`, `responsable_iva`, `fuente` ('RUT' /
  /// 'MANUAL') y `actualizada_at`. El estado NO lo deduce el cliente: lo
  /// devuelve el servidor de forma explícita.
  static Future<Map<String, dynamic>> fetchProviderFiscal() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/provider/fiscal'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body));
    }
    throw _fiscalError(response);
  }

  /// PATCH /api/provider/fiscal — declara la responsabilidad de IVA a partir de
  /// la casilla de responsabilidades del RUT (48 = responsable de IVA,
  /// 49 = no responsable de IVA). El número de RUT es obligatorio para declarar.
  ///
  /// El valor se DERIVA del código en el servidor; el cliente no lo calcula.
  /// Ante un 400 lanza [FiscalApiException] conservando `error` y `detalle` tal
  /// como los devuelve la API, para que la pantalla pueda mostrarlos literales.
  static Future<Map<String, dynamic>> updateProviderFiscal({
    required String rutNumero,
    required int rutResponsabilidadCodigo,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/provider/fiscal'),
          headers: headers,
          body: json.encode({
            'rut_numero': rutNumero,
            'rut_responsabilidad_codigo': rutResponsabilidadCodigo,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body));
    }
    throw _fiscalError(response);
  }

  /// Normaliza la respuesta de error fiscal en una [FiscalApiException] que
  /// conserva `error` y `detalle` del cuerpo (p. ej. `RUT_INVALIDO`).
  static FiscalApiException _fiscalError(http.Response response) {
    String? error;
    String? detalle;
    try {
      final data = json.decode(response.body);
      if (data is Map) {
        error = data['error']?.toString();
        detalle = data['detalle']?.toString();
      }
    } catch (_) {
      // Cuerpo no-JSON: se usa el mensaje genérico de abajo.
    }
    return FiscalApiException(
      statusCode: response.statusCode,
      error: error ?? 'Error ${response.statusCode}',
      detalle: detalle,
    );
  }

  static Future<List<Map<String, dynamic>>> fetchAvailableSlots({
    required String providerId,
    required String date,
    required String serviceId,
    String? salonId,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse(
              '$_baseUrl$_apiPath/providers/$providerId/slots?date=$date&service_id=$serviceId${salonId == null || salonId.isEmpty ? '' : '&salon_id=$salonId'}'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return List<Map<String, dynamic>>.from(data['slots']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // RESERVA DE SALÓN (cliente) — flujo paralelo al de prestadores.
  // El servicio se paga en el punto físico: no hay Wompi para el servicio.
  // ─────────────────────────────────────────────────────────────

  /// Profesionales activos del salón (incluye al dueño) que pueden prestar
  /// [serviceId]. Si el servicio no tiene configuración, devuelve todos los
  /// profesionales activos del salón.
  static Future<Map<String, dynamic>> fetchSalonProfessionals(
    String salonId, {
    String? serviceId,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final query = (serviceId != null && serviceId.isNotEmpty)
        ? '?service_id=${Uri.encodeQueryComponent(serviceId)}'
        : '';
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salons/$salonId/professionals$query'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Crea la reserva de salón con pago pendiente en el punto físico
  /// (`payment_mode='AT_SALON'`, `estado='CONFIRMADA'`). El backend fija la
  /// dirección del salón: el cliente no la envía.
  static Future<Map<String, dynamic>> createSalonBooking({
    required String professionalId,
    required String salonId,
    required List<String> serviceIds,
    required String scheduledAt,
    String? notes,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/salon'),
          headers: headers,
          body: json.encode({
            'provider_id': professionalId,
            'salon_id': salonId,
            'service_ids': serviceIds,
            'scheduled_at': scheduledAt,
            if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    final quotaError = parseSaasQuotaExceeded(response.body);
    if (quotaError != null) throw quotaError;
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Fase B · D13 — Disponibilidad de un itinerario multi-profesional para una
  /// fecha: devuelve las horas de inicio posibles con el encadenado ya
  /// calculado por el backend (`starts[].itinerary`).
  static Future<Map<String, dynamic>> fetchItineraryAvailability({
    required String salonId,
    required String date,
    required List<Map<String, dynamic>> items,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final qs = Uri(queryParameters: {
      'date': date,
      'items': json.encode(items),
    }).query;
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salons/$salonId/itinerary-availability?$qs'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Fase B · D13 — Crea la reserva con itinerario (una cita por servicio y
  /// profesional, encadenadas el mismo día, con un solo PIN).
  static Future<Map<String, dynamic>> createSalonItineraryBooking({
    required String salonId,
    required String scheduledAt,
    required List<Map<String, dynamic>> items,
    String? notes,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/salon'),
          headers: headers,
          body: json.encode({
            'salon_id': salonId,
            'scheduled_at': scheduledAt,
            'items': items,
            if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Fase B · D13 — Cliente: cancelar todo el itinerario (devuelve lo cobrado
  /// de cada cita no realizada).
  static Future<Map<String, dynamic>> cancelSalonItinerary(String bookingId) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/salon/itinerary-cancel'),
          headers: headers,
          body: json.encode({'booking_id': bookingId}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Marca como pagada una cita de salón (cobro en el punto físico) y registra
  /// el ingreso en Caja. Solo propietario/administrador/recepción.
  static Future<Map<String, dynamic>> payBookingAtSalon({
    required String salonId,
    required String bookingId,
    String metodoPago = 'EFECTIVO',
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse(
              '$_baseUrl$_apiPath/salon/$salonId/bookings/$bookingId/pay-at-salon'),
          headers: headers,
          body: json.encode({'metodo_pago': metodoPago}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Configuración de servicios que presta cada profesional del salón
  /// (pantalla Equipo → profesional → servicios).
  static Future<Map<String, dynamic>> fetchServiceProfessionals(String salonId) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/service-professionals'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Registra un servicio sin cita (walk-in) desde el salón: crea la cita
  /// AT_SALON (una por servicio) y, por defecto, la cobra en Caja en el mismo
  /// paso. La cita queda en la Agenda y suma en Liquidaciones del profesional.
  static Future<Map<String, dynamic>> createWalkInBooking({
    required String salonId,
    required int professionalId,
    required List<String> serviceIds,
    String metodoPago = 'EFECTIVO',
    String? clientName,
    String? clientPhone,
    String? notes,
    bool cobrarAhora = true,
    DateTime? scheduledAt,
  }) async {
    final body = <String, dynamic>{
      'provider_id': professionalId,
      'service_ids': serviceIds,
      'metodo_pago': metodoPago,
      'cobrar_ahora': cobrarAhora,
    };
    if (scheduledAt != null) {
      body['scheduled_at'] = scheduledAt.toUtc().toIso8601String();
    }
    if (clientName != null && clientName.trim().isNotEmpty) {
      body['client_name'] = clientName.trim();
    }
    if (clientPhone != null && clientPhone.trim().isNotEmpty) {
      body['client_phone'] = clientPhone.trim();
    }
    if (notes != null && notes.trim().isNotEmpty) {
      body['notes'] = notes.trim();
    }
    final res = await post('/api/salon/$salonId/walk-in-bookings', body);
    if (res is Map && res['success'] == true) {
      return Map<String, dynamic>.from(res);
    }
    final msg = res is Map
        ? (res['error']?.toString() ?? 'No se pudo registrar el servicio sin cita.')
        : 'No se pudo registrar el servicio sin cita.';
    throw Exception(msg);
  }

  /// Reemplaza los servicios que presta un profesional del salón.
  static Future<Map<String, dynamic>> saveProfessionalServices({
    required String salonId,
    required int professionalId,
    required List<String> serviceIds,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .put(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/service-professionals'),
          headers: headers,
          body: json.encode({
            'professional_id': professionalId,
            'service_ids': serviceIds,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // 👥 TRABAJADORES DEL SALÓN: comisión, adelantos y liquidaciones
  // ─────────────────────────────────────────────────────────────

  /// Configuración de trabajadores del salón (comisión %, recibe_pagos,
  /// periodicidad de liquidación).
  static Future<Map<String, dynamic>> fetchSalonWorkerConfig(String salonId) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/config'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Actualiza la comisión y/o recibe_pagos de un trabajador.
  static Future<Map<String, dynamic>> updateSalonWorkerConfig({
    required String salonId,
    required int workerId,
    double? comisionPorcentaje,
    bool? recibePagos,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final body = <String, dynamic>{};
    if (comisionPorcentaje != null) body['comision_porcentaje'] = comisionPorcentaje;
    if (recibePagos != null) body['recibe_pagos'] = recibePagos;
    final response = await http
        .put(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/$workerId/config'),
          headers: headers,
          body: json.encode(body),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Cambia la periodicidad de liquidación del salón (SEMANA, QUINCENA, MES).
  static Future<Map<String, dynamic>> updateSalonPayoutPeriod({
    required String salonId,
    required String periodo,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .put(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/payout-period'),
          headers: headers,
          body: json.encode({'periodo': periodo}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Liquidaciones del periodo (bruto, comisión, adelantos, neto por trabajador).
  static Future<Map<String, dynamic>> fetchSalonLiquidaciones({
    required String salonId,
    String? desde,
    String? hasta,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final query = <String>[];
    if (desde != null && desde.isNotEmpty) query.add('desde=$desde');
    if (hasta != null && hasta.isNotEmpty) query.add('hasta=$hasta');
    final qs = query.isEmpty ? '' : '?${query.join('&')}';
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/liquidaciones$qs'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Ejecuta el pago de la liquidación a un trabajador (registra GASTO en Caja
  /// con concepto NOMINA o COMISION según sub_rol, descuenta adelantos).
  static Future<Map<String, dynamic>> createSalonWorkerPayout({
    required String salonId,
    required int workerId,
    required String metodoPago,
    String? periodoDesde,
    String? periodoHasta,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final body = <String, dynamic>{'metodo_pago': metodoPago};
    if (periodoDesde != null) body['periodo_desde'] = periodoDesde;
    if (periodoHasta != null) body['periodo_hasta'] = periodoHasta;
    if (descripcion != null && descripcion.isNotEmpty) body['descripcion'] = descripcion;
    if (idempotencyKey != null && idempotencyKey.isNotEmpty) {
      body['idempotency_key'] = idempotencyKey;
    }
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/$workerId/payouts'),
          headers: headers,
          body: json.encode(body),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Lista adelantos (vouchers) de un trabajador o de todos.
  static Future<Map<String, dynamic>> fetchSalonWorkerAdvances({
    required String salonId,
    int? workerId,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    // El backend espera workerId en el path; si es null usamos "all" como dummy
    // y el controlador filtra por query param worker_id.
    final pathWorkerId = workerId?.toString() ?? 'all';
    final query = workerId != null ? '?worker_id=$workerId' : '';
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/$pathWorkerId/advances$query'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Registra un adelanto (voucher) para un trabajador. NO genera movimiento
  /// de Caja; solo se descuenta en la liquidación final (decisión P1).
  static Future<Map<String, dynamic>> createSalonWorkerAdvance({
    required String salonId,
    required int workerId,
    required double monto,
    required String metodoPago,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final body = <String, dynamic>{
      'monto': monto,
      'metodo_pago': metodoPago,
      if (descripcion != null && descripcion.isNotEmpty) 'descripcion': descripcion,
      if (idempotencyKey != null && idempotencyKey.isNotEmpty)
        'idempotency_key': idempotencyKey,
    };
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/$workerId/advances'),
          headers: headers,
          body: json.encode(body),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Anula un adelanto pendiente (no descontado aún).
  static Future<Map<String, dynamic>> annulSalonWorkerAdvance({
    required String salonId,
    required int advanceId,
  }) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/workers/advances/$advanceId/anular'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // 👤 VISTA DEL TRABAJADOR (solo lo propio)
  // ─────────────────────────────────────────────────────────────

  /// Agenda del trabajador autenticado (solo sus citas del salón).
  static Future<Map<String, dynamic>> fetchMySalonAgenda(String salonId) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/me/agenda'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  /// Ganancias del trabajador autenticado: servicios del periodo actual,
  /// adelantos y liquidaciones pasadas.
  static Future<Map<String, dynamic>> fetchMySalonEarnings(String salonId) async {
    await ensureBaseUrl();
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/salon/$salonId/me/earnings'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(json.decode(response.body) as Map);
    }
    throw Exception(extractApiError(response.statusCode, response.body,
        fallback: 'Error ${response.statusCode}'));
  }

  // ─────────────────────────────────────────────────────────────
  // 🔹 NUEVOS: Sistema de Chat y Mensajería - REQUIEREN TOKEN
  // ─────────────────────────────────────────────────────────────

  static Future<List<Map<String, dynamic>>> fetchChatConversations() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/chat/conversations'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchChatMessages(
      String partnerId) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/chat/messages/$partnerId'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> sendChatMessage(
      String receiverId, String message,
      {String? imagePath}) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/chat/messages'),
          headers: headers,
          body: json.encode({
            'receiver_id': receiverId,
            'message': message,
            if (imagePath != null) 'image_path': imagePath,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> markMessagesAsRead(
      String partnerId) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/chat/messages/$partnerId/read'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<bool> updateProviderStatus(bool isActive,
      {double? latitude, double? longitude}) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/providers/status'),
          headers: headers,
          body: json.encode({
            'is_active': isActive,
            if (latitude != null) 'latitude': latitude,
            if (longitude != null) 'longitude': longitude,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return data['is_active'] as bool;
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> startBooking(String bookingId) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/start'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> completeBooking(
    String bookingId,
    String pin, {
    double? providerLat,
    double? providerLon,
    double? clientLat,
    double? clientLon,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/complete'),
          headers: headers,
          body: json.encode({
            'pin_verificacion': pin,
            if (providerLat != null) 'provider_lat': providerLat,
            if (providerLon != null) 'provider_lon': providerLon,
            if (clientLat != null) 'client_lat': clientLat,
            if (clientLon != null) 'client_lon': clientLon,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchProviderBookings({int? salonId}) async {
    final headers = await _getAuthHeaders();
    if (salonId != null && salonId > 0) {
      headers['x-active-salon-id'] = salonId.toString();
    }
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/bookings/provider'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> updateBookingStatus(
      String bookingId, String newStatus) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .patch(
          Uri.parse('$_baseUrl$_apiPath/bookings/$bookingId/status'),
          headers: headers,
          body: json.encode({'status': newStatus}),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) return json.decode(response.body);
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // 🔹 NUEVO: Enviar señal de pánico SOS
  static Future<Map<String, dynamic>> triggerSOS({
    String? bookingId,
    double? latitude,
    double? longitude,
  }) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .post(
          Uri.parse('$_baseUrl$_apiPath/sos'),
          headers: headers,
          body: json.encode({
            if (bookingId != null) 'booking_id': bookingId,
            if (latitude != null) 'latitude': latitude,
            if (longitude != null) 'longitude': longitude,
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return json.decode(response.body);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // 🔹 NUEVO: Buscar ideas de diseños de manicura (Pinterest / Google CSE)
  static Future<List<Map<String, dynamic>>> fetchDesignIdeas(String query, {String? category, bool? personalize}) async {
    final headers = await _getAuthHeaders();
    String urlSuffix = '';
    if (category != null) {
      urlSuffix += '&category=${Uri.encodeComponent(category)}';
    }
    if (personalize != null) {
      urlSuffix += '&personalize=$personalize';
    }
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/search?q=${Uri.encodeComponent(query)}$urlSuffix'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(
        extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchCuratedCollections(String category) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/collections?category=${Uri.encodeComponent(category)}'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchExclusiveCollections() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/collections/exclusive'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> generateGlowUpCard(String favoriteUrl, String track) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/glowup-card/generate');
    
    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final body = json.encode({
      'favorite_design_url': favoriteUrl,
      'track': track,
    });

    final response = await http.post(uri, headers: headers, body: body).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<List<Map<String, dynamic>>> fetchColorimetriaHistorial() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/colorimetria/historial'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // 🔹 NUEVO: Clóset e Imagen Digital (GlowStyle)
  static Future<Map<String, dynamic>> classifyGarment(Uint8List imageBytes, String filename) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/wardrobe/garment');
    final request = http.MultipartRequest('POST', uri);
    
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;
    
    request.files.add(
      http.MultipartFile.fromBytes(
        'image',
        imageBytes,
        filename: filename,
      ),
    );

    final streamedResponse = await request.send().timeout(const Duration(seconds: 40));
    final response = await http.Response.fromStream(streamedResponse);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<List<Map<String, dynamic>>> fetchWardrobe() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/wardrobe'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<void> deleteGarment(String id) async {
    final headers = await _getAuthHeaders();
    final response = await http
        .delete(
          Uri.parse('$_baseUrl$_apiPath/designs/wardrobe/garment/$id'),
          headers: headers,
        )
        .timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
    }
  }

  static Future<Map<String, dynamic>> generateOutfit(String ocasion) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/wardrobe/outfit/generate');
    
    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final body = json.encode({'ocasion': ocasion});
    final response = await http.post(uri, headers: headers, body: body).timeout(const Duration(seconds: 40));
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<List<Map<String, dynamic>>> fetchOutfitHistory() async {
    final headers = await _getAuthHeaders();
    final response = await http
        .get(
          Uri.parse('$_baseUrl$_apiPath/designs/wardrobe/outfits/history'),
          headers: headers,
        )
        .timeout(requestTimeout);
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // 🔹 NUEVO: Analizar forma del rostro por IA
  static Future<Map<String, dynamic>> analyzeFaceShape(Uint8List imageBytes, String filename) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/face-analysis');
    final request = http.MultipartRequest('POST', uri);
    
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;
    
    request.files.add(
      http.MultipartFile.fromBytes(
        'image',
        imageBytes,
        filename: filename,
      ),
    );
    
    final streamedResponse = await request.send().timeout(const Duration(seconds: 45));
    final response = await http.Response.fromStream(streamedResponse);
    
    final data = json.decode(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(data);
    }
    final errorMsg = data['details'] != null ? "${data['error']}: ${data['details']}" : (data['error'] ?? 'Error ${response.statusCode}');
    throw Exception(errorMsg);
  }

  // 🔹 NUEVO: Analizar diseño por IA (Colorimetría, Capilar, Textura, Cejas, Uñas)
  static Future<Map<String, dynamic>> analyzeDesignWithAI(Uint8List imageBytes, String filename, String type, {String? concern, String? track}) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/analyze');
    final request = http.MultipartRequest('POST', uri);
    
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;
    
    request.fields['type'] = type;
    if (concern != null) {
      request.fields['concern'] = concern;
    }
    if (track != null) {
      request.fields['track'] = track;
    }
    request.files.add(
      http.MultipartFile.fromBytes(
        'image',
        imageBytes,
        filename: filename,
      ),
    );
    
    final streamedResponse = await request.send().timeout(const Duration(seconds: 45));
    final response = await http.Response.fromStream(streamedResponse);
    
    final data = json.decode(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(data);
    }
    final errorMsg = data['details'] != null ? "${data['error']}: ${data['details']}" : (data['error'] ?? 'Error ${response.statusCode}');
    throw Exception(errorMsg);
  }

  static Future<List<Map<String, dynamic>>> fetchAIHistory({String? toolType}) async {
    await ensureBaseUrl();
    final token = await _getToken();
    String url = '$_baseUrl$_apiPath/designs/history';
    if (toolType != null) {
      url += '?tool_type=$toolType';
    }
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .get(
          Uri.parse(url),
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> compareDiagnostics({
    required Uint8List imageBefore,
    required String filenameBefore,
    required Uint8List imageAfter,
    required String filenameAfter,
    String? diagnosticId,
  }) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/compare');
    final request = http.MultipartRequest('POST', uri);
    
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.headers['X-App-Audience'] = appAudience;
    
    if (diagnosticId != null) {
      request.fields['diagnostic_id'] = diagnosticId;
    }

    request.files.add(
      http.MultipartFile.fromBytes(
        'imageBefore',
        imageBefore,
        filename: filenameBefore,
      ),
    );

    request.files.add(
      http.MultipartFile.fromBytes(
        'imageAfter',
        imageAfter,
        filename: filenameAfter,
      ),
    );

    final streamedResponse = await request.send().timeout(const Duration(seconds: 45));
    final response = await http.Response.fromStream(streamedResponse);
    
    final data = json.decode(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(data);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<Map<String, dynamic>?> fetchSkinProfile() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/profile');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .get(
          uri,
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return data['data'] != null ? Map<String, dynamic>.from(data['data']) : null;
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> subscribePremium() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/payments/glowai-premium');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .post(
          uri,
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body));
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> checkInStreak() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/streak/check-in');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .post(
          uri,
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body));
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<Map<String, dynamic>> fetchShareCode() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/share/code');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .get(
          uri,
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(json.decode(response.body));
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  static Future<List<Map<String, dynamic>>> fetchRecommendedDoctors() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/profesionales/recommend');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http
        .get(
          uri,
          headers: headers,
        )
        .timeout(requestTimeout);
        
    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return asMapList(data['data']);
    }
    throw Exception(extractApiError(response.statusCode, response.body, fallback: 'Error ${response.statusCode}'));
  }

  // 🔹 NUEVO: Evolución Premium
  static Future<List<Map<String, dynamic>>> fetchEvolutionData(String track) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/evolution/$track');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.get(uri, headers: headers).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return asMapList(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<String> fetchEvolutionInsight(String track) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/evolution/$track/insight');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.get(uri, headers: headers).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return data['insight'] ?? '';
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<String?> fetchEvolutionAttribution(String track) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/evolution/$track/attribution');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.get(uri, headers: headers).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return data['attribution'];
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  // 🔹 NUEVO: Validación Médica
  static Future<Map<String, dynamic>> requestMedicalValidation(int? diagnosticId, String profesionalId) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/validation/request');
    
    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final body = json.encode({
      'ai_diagnostic_id': diagnosticId,
      'profesional_id': profesionalId,
    });

    final response = await http.post(uri, headers: headers, body: body).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<Map<String, dynamic>> payMedicalValidation(int? diagnosticId, String profesionalId) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/validation/pay');
    
    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final body = json.encode({
      'ai_diagnostic_id': diagnosticId,
      'profesional_id': profesionalId,
    });

    final response = await http.post(uri, headers: headers, body: body).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200 || response.statusCode == 201) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<List<Map<String, dynamic>>> fetchValidationHistory() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/validation/user/history');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.get(uri, headers: headers).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return asMapList(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  static Future<Map<String, dynamic>> fetchValidationById(String id) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/designs/validation/$id');
    
    final headers = <String, String>{'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.get(uri, headers: headers).timeout(requestTimeout);
    final data = json.decode(response.body);
    if (response.statusCode == 200) {
      return Map<String, dynamic>.from(data['data']);
    }
    throw Exception(data['error'] ?? 'Error ${response.statusCode}');
  }

  // --- GLOW CYCLE ENGINE (GIA-01 / GIA-02 / GIA-03) ---
  static Future<Map<String, dynamic>> getActiveGlowCycle() async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/glow-cycle/active');

    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    try {
      final response = await http.get(uri, headers: headers).timeout(const Duration(seconds: 15));
      if (response.statusCode == 200) {
        return json.decode(response.body);
      }
      return {'hasActiveCycle': false, 'cycle': null};
    } catch (e) {
      return {'hasActiveCycle': false, 'cycle': null, 'error': e.toString()};
    }
  }

  static Future<Map<String, dynamic>> logCycleCheckin(String cycleId, {bool amCompleted = true, bool pmCompleted = true, String notes = ''}) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/glow-cycle/$cycleId/checkin');

    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.post(
      uri,
      headers: headers,
      body: json.encode({
        'amCompleted': amCompleted,
        'pmCompleted': pmCompleted,
        'notes': notes,
      }),
    ).timeout(const Duration(seconds: 15));

    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception('Error al registrar check-in: ${response.statusCode}');
  }

  static Future<Map<String, dynamic>> submitCycleRescan(String cycleId, {required int dayNumber, required Map<String, dynamic> faceScores, Map<String, dynamic>? handsDiagnosis}) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/glow-cycle/$cycleId/re-scan');

    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.post(
      uri,
      headers: headers,
      body: json.encode({
        'dayNumber': dayNumber,
        'faceScores': faceScores,
        'handsDiagnosis': handsDiagnosis ?? {},
      }),
    ).timeout(const Duration(seconds: 20));

    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception('Error en re-escaneo: ${response.statusCode}');
  }

  static Future<Map<String, dynamic>> graduateCycle(String cycleId, {String? nextGoal, String nextMetricKey = 'pores'}) async {
    await ensureBaseUrl();
    final token = await _getToken();
    final uri = Uri.parse('$_baseUrl$_apiPath/glow-cycle/$cycleId/graduate');

    final headers = <String, String>{'Content-Type': 'application/json', 'X-App-Audience': appAudience};
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }

    final response = await http.post(
      uri,
      headers: headers,
      body: json.encode({
        'nextGoal': nextGoal,
        'nextMetricKey': nextMetricKey,
      }),
    ).timeout(const Duration(seconds: 15));

    if (response.statusCode == 200) {
      return json.decode(response.body);
    }
    throw Exception('Error al graduar ciclo: ${response.statusCode}');
  }

  // 🔹 MÉTODOS DE INVENTARIO EN CONSIGNACIÓN
  static Future<List<Map<String, dynamic>>> fetchConsignmentInventory() async {
    try {
      final response = await get('/provider/inventory/consignment');
      if (response != null && response['success'] == true && response['items'] is List) {
        return List<Map<String, dynamic>>.from(response['items']);
      }
      return [];
    } catch (_) {
      rethrow;
    }
  }

  static Future<Map<String, dynamic>> consumeInventoryItem({
    required int productoId,
    required int cantidad,
  }) async {
    return await post('/provider/inventory/consume', {
      'producto_id': productoId,
      'cantidad': cantidad,
    });
  }

  // 🔹 MÉTODOS DE PROPIETARIO MULTI-SEDE (OWNER)
  static Future<Map<String, dynamic>> switchSalon(int salonId) async {
    final response = await post('/owner/switch-salon', {'salon_id': salonId});
    await ActiveSalonService.applySwitchSalonResponse(response);
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> fetchOwnerDashboardMetrics({
    int? salonId,
    String? startDate,
    String? endDate,
  }) async {
    final queryParams = <String, String>{};
    if (salonId != null && salonId > 0) {
      queryParams['salon_id'] = salonId.toString();
    }
    if (startDate != null && startDate.isNotEmpty) {
      queryParams['startDate'] = startDate;
    }
    if (endDate != null && endDate.isNotEmpty) {
      queryParams['endDate'] = endDate;
    }

    final queryString = queryParams.isNotEmpty
        ? '?${Uri(queryParameters: queryParams).query}'
        : '';
    final response = await get('/owner/dashboard-metrics$queryString');
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> fetchOwnerSalones() async {
    final response = await get('/owner/salones');
    return response ?? {'success': false};
  }

  // 🔹 TRABAJADORES DEL SALÓN: comisión, adelantos y liquidaciones
  // Configuración (dueño/admin)
  static Future<Map<String, dynamic>> fetchWorkerConfig(int salonId) async {
    final response = await get('/salon/$salonId/workers/config');
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> updateWorkerConfig(
    int salonId,
    int workerId, {
    double? comisionPorcentaje,
    bool? recibePagos,
  }) async {
    final body = <String, dynamic>{};
    if (comisionPorcentaje != null) body['comision_porcentaje'] = comisionPorcentaje;
    if (recibePagos != null) body['recibe_pagos'] = recibePagos;
    final response = await put('/salon/$salonId/workers/$workerId/config', body);
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> updatePayoutPeriod(
    int salonId,
    String periodo,
  ) async {
    final response = await put('/salon/$salonId/workers/payout-period', {
      'periodo': periodo.toUpperCase(),
    });
    return response ?? {'success': false};
  }

  // Liquidaciones (dueño/admin)
  static Future<Map<String, dynamic>> fetchLiquidaciones(
    int salonId, {
    String? desde,
    String? hasta,
  }) async {
    final query = <String, String>{};
    if (desde != null && desde.isNotEmpty) query['desde'] = desde;
    if (hasta != null && hasta.isNotEmpty) query['hasta'] = hasta;
    final qs = query.isNotEmpty ? '?${Uri(queryParameters: query).query}' : '';
    final response = await get('/salon/$salonId/workers/liquidaciones$qs');
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> createPayout(
    int salonId,
    int workerId, {
    required String metodoPago,
    String? periodoDesde,
    String? periodoHasta,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    final body = <String, dynamic>{
      'metodo_pago': metodoPago,
    };
    if (periodoDesde != null) body['periodo_desde'] = periodoDesde;
    if (periodoHasta != null) body['periodo_hasta'] = periodoHasta;
    if (descripcion != null) body['descripcion'] = descripcion;
    if (idempotencyKey != null) body['idempotency_key'] = idempotencyKey;
    final response = await post('/salon/$salonId/workers/$workerId/payouts', body);
    return response ?? {'success': false};
  }

  // Adelantos / Vouchers (dueño/admin)
  static Future<Map<String, dynamic>> fetchAdvances(int salonId, {int? workerId}) async {
    final query = <String, String>{};
    if (workerId != null) query['worker_id'] = workerId.toString();
    final qs = query.isNotEmpty ? '?${Uri(queryParameters: query).query}' : '';
    final response = await get('/salon/$salonId/workers/advances$qs');
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> createAdvance(
    int salonId,
    int workerId, {
    required double monto,
    required String metodoPago,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    final body = <String, dynamic>{
      'monto': monto,
      'metodo_pago': metodoPago,
    };
    if (descripcion != null) body['descripcion'] = descripcion;
    if (idempotencyKey != null) body['idempotency_key'] = idempotencyKey;
    final response = await post('/salon/$salonId/workers/$workerId/advances', body);
    return response ?? {'success': false};
  }

  static Future<Map<String, dynamic>> annulAdvance(int salonId, int advanceId) async {
    final response = await patch('/salon/$salonId/workers/advances/$advanceId/anular', {});
    return response ?? {'success': false};
  }

  // Vista del trabajador (solo lo propio)
  static Future<List<Map<String, dynamic>>> fetchMyAgenda(int salonId) async {
    final response = await get('/api/salon/$salonId/me/agenda');
    if (response is Map && response['success'] == true && response['data'] is List) {
      return List<Map<String, dynamic>>.from(response['data']);
    }
    return [];
  }

  static Future<Map<String, dynamic>> fetchMyEarnings(int salonId) async {
    final response = await get('/api/salon/$salonId/me/earnings');
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  // ── Fase 5 · esfera "Salón" y pantalla "Mi salón" ──────────────────────────

  /// Salones donde la persona es miembro activo sin ser dueño (esfera "Salón").
  static Future<List<Map<String, dynamic>>> fetchMySalons() async {
    try {
      final response = await get('/api/salon/my-salons');
      if (response is Map && response['success'] == true && response['salones'] is List) {
        return List<Map<String, dynamic>>.from(response['salones']);
      }
    } catch (_) {
      // Sin salones o sin red: la esfera simplemente no se muestra.
    }
    return [];
  }

  /// Avisos recientes del usuario para la bandeja en la app.
  static Future<List<Map<String, dynamic>>> fetchMyNotifications() async {
    try {
      final response = await get('/api/salon/my-notifications');
      if (response is Map && response['success'] == true && response['notifications'] is List) {
        return List<Map<String, dynamic>>.from(response['notifications']);
      }
    } catch (_) {
      // Sin red o sin avisos: la campana simplemente no muestra puntos.
    }
    return [];
  }

  static Future<Map<String, dynamic>> fetchMySalonSchedule(int salonId) async {
    final response = await get('/api/salon/$salonId/me/schedule');
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  static Future<Map<String, dynamic>> saveMySalonSchedule(
      int salonId, Map<String, dynamic> horario) async {
    final response = await put('/api/salon/$salonId/me/schedule', {'horario': horario});
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  static Future<Map<String, dynamic>> fetchMyAdvanceRequests(int salonId) async {
    final response = await get('/api/salon/$salonId/me/advance-requests');
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  static Future<Map<String, dynamic>> createMyAdvanceRequest(
    int salonId, {
    required double monto,
    required String motivo,
    required String idempotencyKey,
  }) async {
    final response = await post('/api/salon/$salonId/me/advance-requests', {
      'monto': monto,
      'motivo': motivo,
      'idempotency_key': idempotencyKey,
    });
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  static Future<Map<String, dynamic>> withdrawMyAdvanceRequest(
      int salonId, int requestId) async {
    final response = await patch(
        '/api/salon/$salonId/me/advance-requests/$requestId/withdraw', {});
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  /// Dueño/admin: solicitudes de adelanto del salón.
  static Future<Map<String, dynamic>> fetchSalonAdvanceRequests(int salonId) async {
    final response = await get('/api/salon/$salonId/advance-requests');
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  /// Dueño/admin: APROBAR o RECHAZAR una solicitud (solo el monto pedido).
  static Future<Map<String, dynamic>> resolveSalonAdvanceRequest(
    int salonId,
    int requestId, {
    required String decision,
    String? nota,
  }) async {
    final body = <String, dynamic>{'decision': decision};
    if (nota != null && nota.trim().isNotEmpty) body['nota'] = nota.trim();
    final response =
        await patch('/api/salon/$salonId/advance-requests/$requestId/resolve', body);
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  /// Trabajadora: cancelar su cita no cobrada.
  static Future<Map<String, dynamic>> cancelMySalonBooking(
      int salonId, String bookingId) async {
    final response =
        await patch('/api/salon/$salonId/bookings/$bookingId/cancel-mine', {});
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  /// Trabajadora: marcar su cita como "no asistió" (libera el tiempo).
  static Future<Map<String, dynamic>> markMySalonBookingNoShow(
      int salonId, String bookingId) async {
    final response =
        await patch('/api/salon/$salonId/bookings/$bookingId/no-show', {});
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }

  /// Dueño/admin/recepción: devolución 100% en caja de una cita cobrada.
  static Future<Map<String, dynamic>> refundSalonBooking(
      int salonId, String bookingId) async {
    final response =
        await post('/api/salon/$salonId/bookings/$bookingId/refund', {});
    return response is Map ? Map<String, dynamic>.from(response) : {'success': false};
  }
}

class MapSettings {
  static bool isDark = false;
}

/// Error de la declaración fiscal del prestador (`/api/provider/fiscal`).
///
/// Conserva `error` (código, p. ej. `RUT_INVALIDO`) y `detalle` (mensaje legible)
/// tal como los devuelve la API, para mostrarlos en la pantalla sin reconstruir
/// el texto.
class FiscalApiException implements Exception {
  final int statusCode;
  final String error;
  final String? detalle;

  const FiscalApiException({
    required this.statusCode,
    required this.error,
    this.detalle,
  });

  @override
  String toString() =>
      (detalle != null && detalle!.isNotEmpty) ? '$error: $detalle' : error;
}
