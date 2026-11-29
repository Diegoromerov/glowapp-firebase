import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('la pantalla nunca muestra ni autocompleta el OTP devuelto por API', () {
    final source = File('lib/screens/auth/forgot_password_screen.dart')
        .readAsStringSync();

    expect(source.contains("res['otp']"), isFalse);
    expect(source.contains('localOtp'), isFalse);
    expect(source.contains('_otpController.text ='), isFalse);
  });
}
