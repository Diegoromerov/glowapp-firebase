import 'package:flutter/material.dart';
import 'package:glow_core/glow_core.dart' hide AppLocalizations;

import '../../services/firebase_email_auth_service.dart';

class EmailVerificationScreen extends StatefulWidget {
  const EmailVerificationScreen({super.key});

  @override
  State<EmailVerificationScreen> createState() =>
      _EmailVerificationScreenState();
}

class _EmailVerificationScreenState extends State<EmailVerificationScreen> {
  final _auth = FirebaseEmailAuthService.instance;
  bool _checking = false;
  bool _resending = false;
  String? _message;
  String? _error;

  Future<void> _checkVerification() async {
    setState(() {
      _checking = true;
      _error = null;
      _message = null;
    });
    try {
      final session = await _auth.refreshVerificationAndExchange();
      if (!mounted) return;
      if (session == null) {
        setState(() => _error =
            'Todavía no aparece la verificación. Abre el enlace del correo y vuelve a intentarlo.');
      } else {
        Navigator.of(context).pushNamedAndRemoveUntil('/home', (_) => false);
      }
    } on FirebaseEmailAuthException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted) {
        setState(() => _error =
            'No pudimos confirmar la verificación. Inténtalo de nuevo.');
      }
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _resendVerification() async {
    setState(() {
      _resending = true;
      _error = null;
      _message = null;
    });
    try {
      await _auth.resendVerificationEmail();
      if (mounted) {
        setState(() => _message = 'Enviamos otro enlace de verificación.');
      }
    } on FirebaseEmailAuthException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'No pudimos enviar el correo.');
    } finally {
      if (mounted) setState(() => _resending = false);
    }
  }

  Future<void> _logout() async {
    final result = await _auth.logout();
    if (!mounted) return;
    Navigator.of(context).pushNamedAndRemoveUntil('/auth/login', (_) => false);
    final api = result.apiResult;
    if (!api.localCleanupSucceeded ||
        !api.logoutRequestSucceeded ||
        !result.firebaseSessionCleared) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
              'Se cerró la sesión local; alguna limpieza remota no se confirmó.'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final email = _auth.currentEmail;
    final tokens = Token.of(context);
    return Scaffold(
      backgroundColor: tokens.surface,
      appBar: AppBar(
        backgroundColor: tokens.surface,
        elevation: 0,
        leading: IconButton(
          tooltip: 'Volver',
          icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.of(context).pushNamedAndRemoveUntil(
            '/auth/login',
            (_) => false,
          ),
        ),
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(
                    Icons.mark_email_unread_outlined,
                    size: 64,
                    color: tokens.brandPrimary,
                  ),
                  const SizedBox(height: 24),
                  Text(
                    'Verifica tu correo',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          color: tokens.textPrimary,
                        ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    email == null
                        ? 'Abre el enlace que enviamos y vuelve para confirmar tu cuenta.'
                        : 'Enviamos un enlace a $email. Abre ese mensaje para activar tu cuenta.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                          color: tokens.textSecondary,
                          height: 1.5,
                        ),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 18),
                    Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: TextStyle(color: tokens.error),
                    ),
                  ],
                  if (_message != null) ...[
                    const SizedBox(height: 18),
                    Text(
                      _message!,
                      textAlign: TextAlign.center,
                      style: TextStyle(color: tokens.textSecondary),
                    ),
                  ],
                  const SizedBox(height: 28),
                  FilledButton(
                    onPressed: _checking ? null : _checkVerification,
                    child: _checking
                        ? const SizedBox(
                            height: 20,
                            width: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Ya verifiqué mi correo'),
                  ),
                  const SizedBox(height: 10),
                  TextButton(
                    onPressed: _resending ? null : _resendVerification,
                    child: Text(
                        _resending ? 'Enviando…' : 'Volver a enviar el enlace'),
                  ),
                  TextButton.icon(
                    onPressed: _logout,
                    icon: const Icon(Icons.logout),
                    label: const Text('Cerrar sesión'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
