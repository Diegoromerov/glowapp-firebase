// Diálogo reutilizable para verificar el correo de una cuenta LOCAL cuando una
// operación devuelve 403 EMAIL_NOT_VERIFIED (compras en GlowShop, reservas…).
// Pide un código OTP de 6 dígitos al backend y lo confirma.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/api_service.dart';

/// Muestra el diálogo de verificación. Devuelve `true` si el correo quedó
/// verificado (o ya lo estaba) y `false` si el usuario canceló.
Future<bool> showEmailVerificationDialog(BuildContext context) async {
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => const _EmailVerificationDialog(),
  );
  return result == true;
}

String _mensajeVerificacion(Object error) {
  final raw = error.toString().replaceFirst('Exception: ', '');
  if (raw.contains('EMAIL_VERIFICATION_COOLDOWN')) {
    return 'Espera un momento antes de pedir otro código.';
  }
  if (raw.contains('EMAIL_DELIVERY_FAILED')) {
    return 'No pudimos enviar el correo. Revisa tu conexión e intenta de nuevo.';
  }
  if (raw.contains('EMAIL_VERIFICATION_EXPIRED')) {
    return 'El código venció o ya se usó. Pide uno nuevo.';
  }
  if (raw.contains('EMAIL_VERIFICATION_TOO_MANY')) {
    return 'Demasiados intentos fallidos. Pide un código nuevo.';
  }
  if (raw.contains('EMAIL_VERIFICATION_INVALID')) {
    return 'Código incorrecto. Revísalo e intenta de nuevo.';
  }
  if (raw.contains('EMAIL_VERIFICATION_INVALID_FORMAT')) {
    return 'Escribe el código de 6 dígitos que llegó a tu correo.';
  }
  if (raw.contains('VERIFICATION_UNAVAILABLE')) {
    return 'El servicio de verificación no está disponible. Intenta más tarde.';
  }
  return 'No pudimos verificar tu correo. Intenta de nuevo.';
}

class _EmailVerificationDialog extends StatefulWidget {
  const _EmailVerificationDialog();

  @override
  State<_EmailVerificationDialog> createState() => _EmailVerificationDialogState();
}

class _EmailVerificationDialogState extends State<_EmailVerificationDialog> {
  final _codigoCtrl = TextEditingController();
  bool _enviando = true;
  bool _verificando = false;
  String? _error;
  String? _info;
  int _reenvioEn = 0;

  @override
  void initState() {
    super.initState();
    _solicitarCodigo();
  }

  @override
  void dispose() {
    _codigoCtrl.dispose();
    super.dispose();
  }

  void _iniciarCuentaRegresiva() {
    setState(() => _reenvioEn = 60);
    Future.doWhile(() async {
      await Future.delayed(const Duration(seconds: 1));
      if (!mounted || _reenvioEn <= 0) return false;
      setState(() => _reenvioEn -= 1);
      return _reenvioEn > 0;
    });
  }

  Future<void> _solicitarCodigo() async {
    setState(() {
      _enviando = true;
      _error = null;
    });
    try {
      final res = await ApiService.post('/api/auth/email-verification/request', {});
      if (!mounted) return;
      if (res is Map && res['alreadyVerified'] == true) {
        Navigator.pop(context, true);
        return;
      }
      setState(() {
        _enviando = false;
        _info = 'Te enviamos un código de 6 dígitos a tu correo. Vence en 10 minutos.';
      });
      _iniciarCuentaRegresiva();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _enviando = false;
        _error = _mensajeVerificacion(e);
      });
      _iniciarCuentaRegresiva();
    }
  }

  Future<void> _confirmar() async {
    final codigo = _codigoCtrl.text.trim();
    if (!RegExp(r'^\d{6}$').hasMatch(codigo)) {
      setState(() => _error = 'Escribe el código de 6 dígitos que llegó a tu correo.');
      return;
    }
    setState(() {
      _verificando = true;
      _error = null;
    });
    try {
      await ApiService.post('/api/auth/email-verification/confirm', {'codigo': codigo});
      if (!mounted) return;
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _verificando = false;
        _error = _mensajeVerificacion(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final ocupado = _enviando || _verificando;
    return AlertDialog(
      title: const Text('Verifica tu correo'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Para comprar y reservar necesitamos confirmar el correo de tu cuenta. '
              'Te enviaremos un código de 6 dígitos.',
            ),
            const SizedBox(height: 12),
            if (_enviando)
              const Row(
                children: [
                  SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                  SizedBox(width: 10),
                  Expanded(child: Text('Enviando código a tu correo…')),
                ],
              ),
            if (_info != null && !_enviando)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(_info!, style: const TextStyle(fontSize: 13)),
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 13),
                ),
              ),
            TextField(
              controller: _codigoCtrl,
              enabled: !ocupado,
              keyboardType: TextInputType.number,
              maxLength: 6,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(
                labelText: 'Código de 6 dígitos',
                border: OutlineInputBorder(),
                counterText: '',
              ),
              onChanged: (_) {
                if (_error != null) setState(() => _error = null);
              },
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: ocupado ? null : () => Navigator.pop(context, false),
          child: const Text('Cancelar'),
        ),
        TextButton(
          onPressed: (ocupado || _reenvioEn > 0) ? null : _solicitarCodigo,
          child: Text(_reenvioEn > 0 ? 'Reenviar ($_reenvioEn s)' : 'Reenviar código'),
        ),
        FilledButton(
          onPressed: ocupado ? null : _confirmar,
          child: _verificando
              ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Verificar'),
        ),
      ],
    );
  }
}
