import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import 'secure_storage_service.dart';

class BookingRecoveryService {
  static const String _key = 'pending_booking_recovery';

  static Future<void> savePendingBooking({
    required String bookingId,
    required String serviceName,
    required double price,
    required String providerName,
  }) async {
    try {
      final data = {
        'bookingId': bookingId,
        'serviceName': serviceName,
        'price': price,
        'providerName': providerName,
        'timestamp': DateTime.now().millisecondsSinceEpoch,
      };
      await SecureStorageService().write(_key, jsonEncode(data));
      await _removeLegacyCopy();
    } catch (_) {}
  }

  static Future<void> migrateLegacyPendingBooking() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final legacy = prefs.getString(_key);
      if (legacy != null && legacy.isNotEmpty) {
        try {
          final secure = SecureStorageService();
          final existing = await secure.read(_key);
          if (existing == null || existing.isEmpty) {
            await secure.write(_key, legacy);
          }
        } catch (_) {}
      }
      await prefs.remove(_key);
    } catch (_) {}
  }

  static Future<Map<String, dynamic>?> getPendingBooking() async {
    try {
      final raw = await SecureStorageService().read(_key);
      if (raw == null) return null;

      final data = jsonDecode(raw) as Map<String, dynamic>;
      final timestamp = data['timestamp'] as int? ?? 0;
      final diff = DateTime.now().millisecondsSinceEpoch - timestamp;

      // Expirar después de 30 minutos (1800000 ms)
      if (diff > 1800000) {
        await clearPendingBooking();
        return null;
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  static Future<void> clearPendingBooking() async {
    try {
      await SecureStorageService().delete(_key);
    } catch (_) {}
    await _removeLegacyCopy();
  }

  static Future<void> _removeLegacyCopy() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_key);
    } catch (_) {}
  }
}
