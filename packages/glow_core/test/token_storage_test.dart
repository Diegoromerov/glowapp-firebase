// Invariante de seguridad: el token de sesión vive en el almacenamiento seguro.
//
// El token y la identidad de cuenta se guardan en SecureStorageService. Las
// claves heredadas en SharedPreferences/localStorage se migran y eliminan.
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('auth_service no guarda credenciales en SharedPreferences', () {
    final texto = File('lib/src/services/auth_service.dart').readAsStringSync();

    final escrituras = RegExp(r"prefs\.set(?:String|Bool)\(\s*'([^']+)'")
        .allMatches(texto)
        .map((m) => m.group(1)!)
        .where((clave) =>
            RegExp(r'token|jwt|refresh|password|secret', caseSensitive: false)
                .hasMatch(clave))
        .toList();

    expect(escrituras, isEmpty,
        reason: 'las credenciales van a SecureStorageService, no a prefs');
  });

  test('el token se escribe en el almacenamiento seguro', () {
    final texto = File('lib/src/services/auth_service.dart').readAsStringSync();
    expect(texto.contains("SecureStorageService().write('token'"), isTrue);
  });

  test('la identidad no se escribe en SharedPreferences', () {
    final texto = File('lib/src/services/auth_service.dart').readAsStringSync();
    final clavesPrivadas = [
      'userId',
      'userName',
      'userEmail',
      'userRole',
      'activeBusinessProfileId',
    ];
    for (final clave in clavesPrivadas) {
      expect(texto.contains("prefs.setString('$clave'"), isFalse);
    }
    expect(texto.contains('migrateLegacyIdentityCache()'), isTrue);
    expect(texto.contains('await storage.write(entry.key, value);'), isTrue);
    expect(texto.contains("storage.delete('activeBusinessProfileId')"), isTrue);
  });
}
