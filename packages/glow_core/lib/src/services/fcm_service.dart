// frontend/lib/services/fcm_service.dart
// Servicio de Push Notifications (FCM) - registro de token, manejo foreground/background, deep-links.
import 'dart:async';
import 'dart:convert';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
// `debugPrint` y `defaultTargetPlatform` viven en flutter/foundation.dart, la
// MISMA librería que `kIsWeb`: por eso van en este import. Si se deja sólo
// `kIsWeb` en el `show`, el archivo no compila (10 usos de debugPrint y 2 de
// defaultTargetPlatform quedan sin resolver).
import 'package:flutter/foundation.dart'
    show kIsWeb, debugPrint, defaultTargetPlatform;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_service.dart';
import 'fcm_permission_guard.dart';
import 'secure_storage_service.dart';

/// Claves de notificación local (Android/iOS)
const String _notificationChannelId = 'glowapp_default';
const String _notificationChannelName = 'GlowApp Notificaciones';
const String _notificationChannelDescription = 'Notificaciones de citas, pagos y alertas de GlowApp';

/// Clave SharedPreferences para deep-link pendiente (push recibida con app cerrada/background)
const String _pendingDeepLinkKey = 'pending_deep_link';

/// Payload esperado del backend para deep-linking
class FcmPayload {
  final String type;
  final Map<String, dynamic> data;

  FcmPayload({required this.type, required this.data});

  factory FcmPayload.fromMap(Map<String, dynamic> map) {
    return FcmPayload(
      type: map['type']?.toString() ?? 'unknown',
      data: Map<String, dynamic>.from(map['data'] ?? {}),
    );
  }
}

/// Callbacks de navegación que la app puede sobrescribir
typedef OnPayloadTap = Future<void> Function(FcmPayload payload);

class FcmService {
  FcmService._internal();
  static final FcmService instance = FcmService._internal();

  // PEREZOSO a proposito. `FirebaseMessaging.instance` busca la app '[DEFAULT]' de
  // Firebase y lanza [core/no-app] si no existe. Evaluado como inicializador de campo
  // estalla al CONSTRUIR el singleton -- o sea al pedir FcmService.instance en main(),
  // antes de runApp -- con lo que la app entera quedaba en pantalla en blanco en un
  // build sin configuracion. Con `??=` no se toca Firebase hasta que de verdad se usa.
  FirebaseMessaging? _messagingPerezoso;
  FirebaseMessaging get _messaging =>
      _messagingPerezoso ??= FirebaseMessaging.instance;
  final FlutterLocalNotificationsPlugin _localNotifications = FlutterLocalNotificationsPlugin();

  bool _initialized = false;
  bool _permissionBlocked = false;
  OnPayloadTap? _onPayloadTap;
  StreamSubscription<RemoteMessage>? _messageSub;
  StreamSubscription<RemoteMessage>? _backgroundMessageSub;

  /// Almacena un deep-link para que se consuma al siguiente arranque (app terminada)
  static Future<void> storePendingDeepLink(String deepLink) async {
    await SecureStorageService().write(_pendingDeepLinkKey, deepLink);
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_pendingDeepLinkKey);
    debugPrint('FCM: deep-link pendiente guardado');
  }

  /// Consume y limpia el deep-link pendiente (se llama al arrancar la app)
  static Future<String?> consumePendingDeepLink() async {
    final secureStorage = SecureStorageService();
    var link = await secureStorage.read(_pendingDeepLinkKey);
    final prefs = await SharedPreferences.getInstance();
    link ??= prefs.getString(_pendingDeepLinkKey);
    if (link != null && link.isNotEmpty) {
      await secureStorage.delete(_pendingDeepLinkKey);
      await prefs.remove(_pendingDeepLinkKey);
      debugPrint('FCM: deep-link pendiente consumido');
      return link;
    }
    await prefs.remove(_pendingDeepLinkKey);
    return null;
  }

  /// Inicializa Firebase, solicita permisos, registra token y configura handlers.
  /// Debe llamarse **temprano** en `main()` antes de `runApp`.
  ///
  /// [firebaseConfigured] - Indica si Firebase está configurado para este build.
  /// Las apps deben pasar `true` si tienen firebase_options.dart configurado.
  Future<void> initialize({
    required OnPayloadTap onPayloadTap,
    bool firebaseConfigured = true,
  }) async {
    if (_initialized) return;

    _onPayloadTap = onPayloadTap;

    // Sin configuracion de Firebase no hay nada que inicializar.
    if (!firebaseConfigured) {
      debugPrint(
        'FCM deshabilitado: Firebase no esta configurado en este build.',
      );
      return;
    }

    // 1. Verificar que Firebase ya está inicializado (main.dart lo hace con options)
        // En web, FirebaseMessaging.instance requiere que la app DEFAULT exista.
        final apps = Firebase.apps;
        if (apps.isEmpty) {
          debugPrint('FCM: Firebase no inicializado aun. Esperando...');
          // Esperar un frame para que main.dart complete la inicializacion
          await Future.delayed(const Duration(milliseconds: 100));
          if (Firebase.apps.isEmpty) {
            debugPrint('FCM: Firebase sigue sin inicializar tras espera');
            return;
          }
        }

        // 2. Configurar notificaciones locales (Android/iOS)
        await _initLocalNotifications();

    // 3. Solicitar permisos (iOS/web)
    await _requestPermissions();

    // 4. Obtener y registrar token FCM
    final tokenRegistrado = await _registerToken();

    // 5. Listener de mensajes en foreground
    _messageSub = FirebaseMessaging.onMessage.listen(_handleForegroundMessage);

    // 6. Listener cuando la app se abre desde notification (background -> foreground)
    _backgroundMessageSub = FirebaseMessaging.onMessageOpenedApp.listen(_handleBackgroundTap);

    // 7. Si la app fue terminada y se abre por notification
    final initialMessage = await _messaging.getInitialMessage();
    if (initialMessage != null) {
      _handleBackgroundTap(initialMessage);
    }

    // 8. Refresh token callback
    _messaging.onTokenRefresh.listen(_onTokenRefresh);

    _initialized = true;
    // El mensaje debe decir la verdad: si el token no se registro, no hay push.
    debugPrint(tokenRegistrado
        ? 'FCM Service inicializado (token registrado)'
        : 'FCM Service inicializado SIN token: no llegaran notificaciones');
  }

  /// Solicita permisos de notificación (iOS, Web, Android 13+)
  Future<void> _requestPermissions() async {
    try {
      final settings = await _messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
        provisional: false,
        carPlay: false,
        criticalAlert: false,
      );
      debugPrint('Permisos FCM: ${settings.authorizationStatus}');
      _permissionBlocked = (settings.authorizationStatus == AuthorizationStatus.denied);
    } catch (e) {
      debugPrint('Error solicitando permisos FCM: $e');
    }
  }

  /// Inicializa flutter_local_notifications (canal Android, permisos iOS)
  Future<void> _initLocalNotifications() async {
    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const iosInit = DarwinInitializationSettings(
      requestAlertPermission: false, // ya pedimos con FCM
      requestBadgePermission: false,
      requestSoundPermission: false,
    );
    const initSettings = InitializationSettings(android: androidInit, iOS: iosInit);

    await _localNotifications.initialize(
      initSettings,
      onDidReceiveNotificationResponse: (details) {
        _handleLocalNotificationTap(details.payload);
      },
    );

    // Crear canal Android (requerido en Android 8+)
    const androidChannel = AndroidNotificationChannel(
      _notificationChannelId,
      _notificationChannelName,
      description: _notificationChannelDescription,
      importance: Importance.high,
      playSound: true,
    );
    await _localNotifications
        .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(androidChannel);
  }

  /// Obtiene token FCM y lo envía al backend (público para uso desde AuthService)
  Future<void> registerToken() async {
    final registered = await registerFcmTokenIfAuthorized(
      readAuthorizationStatus: () async =>
          (await _messaging.getNotificationSettings()).authorizationStatus,
      registerToken: _registerToken,
    );
    if (!registered) {
      debugPrint('FCM: registro omitido o no completado');
    }
  }

  /// Obtiene token FCM y lo envía al backend
  /// Devuelve true SOLO si el token quedo registrado: quien llame no debe
  /// cantar exito si esto devuelve false.
  Future<bool> _registerToken() async {
    try {
      if (_permissionBlocked) {
        // Si previamente fue denegado, consultar el estado actual sin disparar excepción
        try {
          final settings = await _messaging.getNotificationSettings();
          if (settings.authorizationStatus == AuthorizationStatus.denied) {
            debugPrint('FCM: Notificaciones bloqueadas en el navegador/dispositivo. Omitiendo solicitud de token.');
            return false;
          }
          _permissionBlocked = false;
        } catch (_) {
          return false;
        }
      }

      String? token;
      if (kIsWeb) {
        // Web SIEMPRE exige VAPID key (Firebase Console -> Cloud Messaging ->
        // Web configuration). Sin ella getToken() falla con un error opaco de
        // service worker, asi que se comprueba antes y se dice que falta.
        // Soporta clave genérica y claves por app (provider/client)
        const vapidKeyProvider = String.fromEnvironment('FCM_VAPID_KEY_PROVIDER');
        const vapidKeyClient = String.fromEnvironment('FCM_VAPID_KEY_CLIENT');
        const vapidKeyGeneric = String.fromEnvironment('FCM_VAPID_KEY');
        final vapidKey = vapidKeyProvider.isNotEmpty
            ? vapidKeyProvider
            : (vapidKeyClient.isNotEmpty ? vapidKeyClient : vapidKeyGeneric);
        if (vapidKey.isEmpty) {
          debugPrint('FCM web sin VAPID key (FCM_VAPID_KEY / FCM_VAPID_KEY_PROVIDER / FCM_VAPID_KEY_CLIENT): no se puede obtener token.');
          return false;
        }

        // En Web, verificar si el permiso ya fue bloqueado para evitar la excepción permission-blocked
        try {
          final currentSettings = await _messaging.getNotificationSettings();
          if (currentSettings.authorizationStatus == AuthorizationStatus.denied) {
            _permissionBlocked = true;
            debugPrint('FCM Web: El permiso de notificaciones está bloqueado. El usuario debe habilitarlo en el navegador.');
            return false;
          }
        } catch (_) {}

        token = await _messaging.getToken(vapidKey: vapidKey);
      } else {
        token = await _messaging.getToken();
      }

      if (token != null && token.isNotEmpty) {
        await _sendTokenToBackend(token);
        debugPrint('FCM token registrado');
        return true;
      }

      debugPrint('FCM Token vacío');
      return false;
    } catch (e) {
      if (e.toString().contains('permission-blocked')) {
        _permissionBlocked = true;
        debugPrint('FCM: Permiso de notificaciones bloqueado por el usuario o navegador [permission-blocked].');
      } else {
        debugPrint('Error obteniendo/registrando FCM token');
      }
      return false;
    }
  }

  /// Envía el token al backend (POST /api/auth/fcm-token)
  Future<void> _sendTokenToBackend(String token) async {
    final authToken = await SecureStorageService().read('token');
    if (authToken == null) {
      debugPrint('No hay auth token, no se puede registrar FCM token');
      return;
    }

    try {
      await ApiService.post('/api/auth/fcm-token', {
        'fcm_token': token,
        'device_os': kIsWeb ? 'web' : (defaultTargetPlatform.name), // android / ios / linux / macos / windows / fuchsia
      });
    } catch (_) {
      debugPrint('Error enviando FCM token al backend');
    }
  }

  /// Callback cuando FCM refresca el token
  void _onTokenRefresh(String newToken) {
    debugPrint('FCM Token refrescado');
    _sendTokenToBackend(newToken);
  }

  /// Maneja mensaje recibido con app en foreground
  void _handleForegroundMessage(RemoteMessage message) {
    debugPrint('FCM: notificación recibida en primer plano');

    // Mostrar notificación local (para que se vea en bandeja aunque app esté abierta)
    _showLocalNotification(message);

    // Si hay callback de navegación, NO navegar automáticamente en foreground
    // (el usuario decide si toca la notificación)
  }

  /// Maneja tap en notificación (app en background/killed -> foreground)
  void _handleBackgroundTap(RemoteMessage message) {
    debugPrint('FCM: se abrió una notificación recibida en segundo plano');
    _navigateFromPayload(message.data);
  }

  /// Maneja tap en notificación local (flutter_local_notifications)
  void _handleLocalNotificationTap(String? payloadStr) {
    if (payloadStr == null || payloadStr.isEmpty) return;
    try {
      final payload = json.decode(payloadStr) as Map<String, dynamic>;
      _navigateFromPayload(payload);
    } catch (_) {}
  }

  /// Navega según payload del mensaje
  void _navigateFromPayload(Map<String, dynamic> data) {
    final payload = FcmPayload.fromMap(data);
    // Si la app está en foreground, el callback decide si navega.
    // Si la app venía de background/terminated, navegamos directo.
    _onPayloadTap?.call(payload);
  }

  /// Muestra notificación local (flutter_local_notifications)
  Future<void> _showLocalNotification(RemoteMessage message) async {
    final title = message.notification?.title ?? 'GlowApp';
    final body = message.notification?.body ?? '';
    final payload = json.encode(message.data);

    const androidDetails = AndroidNotificationDetails(
      _notificationChannelId,
      _notificationChannelName,
      channelDescription: _notificationChannelDescription,
      importance: Importance.high,
      priority: Priority.high,
      playSound: true,
      icon: '@mipmap/ic_launcher',
    );
    const iosDetails = DarwinNotificationDetails(
      presentAlert: true,
      presentBadge: true,
      presentSound: true,
    );
    const details = NotificationDetails(android: androidDetails, iOS: iosDetails);

    await _localNotifications.show(
      message.messageId?.hashCode ?? DateTime.now().millisecondsSinceEpoch,
      title,
      body,
      details,
      payload: payload,
    );
  }

  /// Limpieza al logout
  Future<void> clearTokenOnLogout() async {
    final authToken = await SecureStorageService().read('token');
    if (authToken != null) {
      try {
        // Opcional: notificar al backend que el token ya no es válido
        await ApiService.post('/api/auth/fcm-token', {
          'fcm_token': '',
          'device_os': kIsWeb ? 'web' : defaultTargetPlatform.name,
        });
      } catch (_) {}
    }
    // El token FCM en dispositivo se invalida solo; al próximo login se registrará uno nuevo.
  }

  void dispose() {
    _messageSub?.cancel();
    _backgroundMessageSub?.cancel();
    _initialized = false;
  }
}
