import 'package:glow_core/glow_core.dart' show mensajeHumano;
import 'package:flutter/material.dart';
import 'package:glow_core/services/auth_service.dart';
import 'package:glow_core/services/secure_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Claves para reanudar la invitación tras iniciar sesión o crear cuenta.
const String pendingInvitationTokenKey = 'pending_invitation_token';
const String pendingInvitationEmailKey = 'pending_invitation_email';

/// Pantalla de aceptación de invitación a un salón.
///
/// Flujo simplificado (sin fricción):
///  1. Muestra el salón, el rol y el correo invitado (vista previa pública con
///     el token del enlace, sin necesitar sesión).
///  2. Si no hay sesión: explica con qué correo entrar y ofrece «Iniciar
///     sesión» o «Crear cuenta», guardando el token para volver aquí después.
///  3. Si la sesión es de otro correo: ofrece cerrar sesión y entrar con la
///     cuenta correcta en un toque.
///  4. Si el correo coincide: un solo botón «Aceptar invitación» y listo.
class AcceptInvitationScreen extends StatefulWidget {
  final String? token;
  const AcceptInvitationScreen({super.key, this.token});

  @override
  State<AcceptInvitationScreen> createState() => _AcceptInvitationScreenState();
}

class _AcceptInvitationScreenState extends State<AcceptInvitationScreen> {
  bool _loadingPreview = false;
  bool _isLoading = false;
  String? _error;
  String? _successMessage;
  Map<String, dynamic>? _preview;
  bool _hasSession = false;
  String? _sessionEmail;

  final _tokenCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    final inicial = (widget.token ?? '').trim().toLowerCase();
    _tokenCtrl.text = inicial;
    if (inicial.isNotEmpty) {
      _cargarContexto();
    }
  }

  @override
  void dispose() {
    _tokenCtrl.dispose();
    super.dispose();
  }

  Future<void> _cargarContexto() async {
    final token = _tokenCtrl.text.trim().toLowerCase();
    if (token.isEmpty) return;
    setState(() {
      _loadingPreview = true;
      _error = null;
      _preview = null;
    });

    // 1. ¿Hay sesión iniciada y con qué correo?
    bool hasSession = false;
    String? email;
    try {
      final tok = await AuthService.getToken();
      if (tok != null && tok.isNotEmpty) {
        hasSession = true;
        try {
          email =
              (await SecureStorageService().read('userEmail'))?.trim().toLowerCase();
        } catch (_) {}
      }
    } catch (_) {}

    // 2. Vista previa pública de la invitación.
    Map<String, dynamic>? preview;
    try {
      preview = await AuthService.previewInvitation(token);
    } catch (_) {
      preview = null;
    }

    if (!mounted) return;
    setState(() {
      _hasSession = hasSession;
      _sessionEmail = (email != null && email.isNotEmpty) ? email : null;
      _preview = preview;
      _loadingPreview = false;
    });
  }

  Future<void> _guardarPendiente(String token) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(pendingInvitationTokenKey, token);
      final invited =
          (_preview?['invited_email'] ?? '').toString().trim().toLowerCase();
      if (invited.isNotEmpty) {
        await prefs.setString(pendingInvitationEmailKey, invited);
      }
    } catch (_) {}
  }

  Future<void> _limpiarPendiente() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(pendingInvitationTokenKey);
      await prefs.remove(pendingInvitationEmailKey);
    } catch (_) {}
  }

  Future<void> _irALogin() async {
    await _guardarPendiente(_tokenCtrl.text.trim().toLowerCase());
    if (!mounted) return;
    Navigator.pushReplacementNamed(context, '/auth/login');
  }

  Future<void> _irARegistro() async {
    await _guardarPendiente(_tokenCtrl.text.trim().toLowerCase());
    if (!mounted) return;
    Navigator.pushReplacementNamed(context, '/auth/register');
  }

  Future<void> _cambiarCuenta() async {
    await _guardarPendiente(_tokenCtrl.text.trim().toLowerCase());
    try {
      await AuthService.logout();
    } catch (_) {}
    if (!mounted) return;
    Navigator.pushReplacementNamed(context, '/auth/login');
  }

  Future<void> _handleAccept() async {
    final effectiveToken = _tokenCtrl.text.trim().toLowerCase();
    if (effectiveToken.isEmpty) {
      setState(() => _error = 'Escribe el código de invitación.');
      return;
    }
    if (!RegExp(r'^[0-9a-f]{32}$').hasMatch(effectiveToken)) {
      setState(
          () => _error = 'El código debe tener 32 caracteres hexadecimales.');
      return;
    }
    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      final res = await AuthService.acceptSalonInvitation(effectiveToken);
      if (res != null && res['success'] == true) {
        await _limpiarPendiente();
        final salon = (res['salon_nombre'] ??
                _preview?['salon_nombre'] ??
                'tu salón')
            .toString();
        final rol =
            (res['sub_rol_label'] ?? _preview?['role_label'] ?? '').toString();
        if (!mounted) return;
        setState(() {
          _successMessage = rol.isNotEmpty
              ? '¡Listo! Ya haces parte de $salon como $rol.'
              : '¡Listo! Ya haces parte de $salon.';
          _error = null;
        });
        Future.delayed(const Duration(seconds: 2), () {
          if (mounted) {
            Navigator.pushReplacementNamed(context, '/home');
          }
        });
      } else {
        final message = res?['error'] ?? res?['message'];
        if (!mounted) return;
        setState(() {
          _error = (message != null && message.toString().trim().isNotEmpty)
              ? message.toString()
              : 'No se pudo procesar la invitación.';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _error = 'Error de conexión: ${mensajeHumano(e)}');
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  // ── UI ──────────────────────────────────────────────────────────────────────

  Widget _caja({required Color color, required Widget child}) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: color,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withOpacity(0.75)),
        ),
        child: child,
      );

  Widget _botonPrimario(String label, VoidCallback? onPressed) =>
      ElevatedButton(
        onPressed: _isLoading ? null : onPressed,
        style: ElevatedButton.styleFrom(
          backgroundColor: const Color(0xFFE91E63),
          padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
        child: _isLoading
            ? const SizedBox(
                width: 20,
                height: 20,
                child:
                    CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
              )
            : Text(label,
                style: const TextStyle(
                    fontSize: 16,
                    color: Colors.white,
                    fontWeight: FontWeight.bold)),
      );

  Widget _botonSecundario(String label, VoidCallback? onPressed) =>
      OutlinedButton(
        onPressed: _isLoading ? null : onPressed,
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
        child: Text(label),
      );

  Widget _camposCodigo() => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: _tokenCtrl,
            textAlign: TextAlign.center,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(
              labelText: 'Código de invitación',
              hintText: '32 caracteres hexadecimales',
              border: OutlineInputBorder(),
            ),
            style: const TextStyle(fontSize: 14, letterSpacing: 1.2),
            onSubmitted: (_) => _cargarContexto(),
          ),
          const SizedBox(height: 16),
          _botonPrimario('Revisar código', _cargarContexto),
        ],
      );

  Widget _cuerpoInvitacion() {
    final token = _tokenCtrl.text.trim();
    if (token.isEmpty) {
      return _camposCodigo();
    }
    if (_loadingPreview) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 24),
        child: Center(child: CircularProgressIndicator()),
      );
    }

    final preview = _preview;
    final valida = preview != null && preview['valid'] == true;
    final invitado =
        (preview?['invited_email'] ?? '').toString().trim().toLowerCase();
    final salon = (preview?['salon_nombre'] ?? 'tu salón').toString();
    final rol = (preview?['role_label'] ?? '').toString();
    final mascara =
        (preview?['invited_email_masked'] ?? preview?['invited_email'] ?? '')
            .toString();
    final mismoCorreo = _hasSession &&
        (invitado.isEmpty ||
            (_sessionEmail != null && _sessionEmail == invitado));

    if (valida) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFFAF4EB),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFE8DFD8)),
            ),
            child: Column(
              children: [
                Text(salon,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        fontSize: 18, fontWeight: FontWeight.bold)),
                const SizedBox(height: 6),
                if (rol.isNotEmpty)
                  Text('Te invitaron como $rol',
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Color(0xFF7A6E67))),
                const SizedBox(height: 6),
                Text('Invitación enviada a $mascara',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        fontSize: 12, color: Color(0xFF9E948D))),
              ],
            ),
          ),
          const SizedBox(height: 20),
          if (!_hasSession) ...[
            const Text(
              'Para aceptar, inicia sesión o crea tu cuenta con ese correo. '
              'Te traeremos de vuelta a esta invitación.',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.grey),
            ),
            const SizedBox(height: 16),
            _botonPrimario('Iniciar sesión', _irALogin),
            const SizedBox(height: 10),
            _botonSecundario('Crear cuenta', _irARegistro),
          ] else if (mismoCorreo) ...[
            if (_sessionEmail != null && _sessionEmail!.isNotEmpty)
              Text('Sesión: $_sessionEmail',
                  textAlign: TextAlign.center,
                  style:
                      const TextStyle(fontSize: 12, color: Color(0xFF9E948D))),
            const SizedBox(height: 10),
            _botonPrimario('Aceptar invitación', _handleAccept),
            const SizedBox(height: 8),
            TextButton(
              onPressed: _isLoading ? null : _cambiarCuenta,
              child: const Text('No soy yo: cambiar de cuenta'),
            ),
          ] else ...[
            _caja(
              color: Colors.orange.shade50,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Esta invitación es para otro correo.',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text('Estás conectado como ${_sessionEmail ?? 'otra cuenta'}. '
                      'Entra con $mascara para aceptarla.'),
                ],
              ),
            ),
            const SizedBox(height: 16),
            _botonPrimario(
                'Cerrar sesión y entrar con otra cuenta', _cambiarCuenta),
          ],
        ],
      );
    }

    if (preview != null && preview['valid'] == false) {
      final status = (preview['status'] ?? '').toString();
      final msg = status == 'expired'
          ? 'Esta invitación venció. Pide al salón que te envíe una nueva.'
          : status == 'invalid'
              ? (preview['error'] ?? 'El código de invitación no es válido.')
              : 'La invitación no existe, venció o ya fue aceptada. Si ya eres parte del salón, inicia sesión para entrar.';
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _caja(color: Colors.orange.shade50, child: Text(msg.toString())),
          const SizedBox(height: 12),
          if (_hasSession)
            _botonPrimario('Ir a mi inicio', () {
              Navigator.pushReplacementNamed(context, '/home');
            }),
          const SizedBox(height: 12),
          TextButton(
            onPressed: () => setState(() {
              _preview = null;
              _tokenCtrl.clear();
            }),
            child: const Text('Tengo otro código de invitación'),
          ),
        ],
      );
    }

    // Sin vista previa (sin red o código aún no revisado): flujo manual.
    return _camposCodigo();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Invitación de Salón')),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24.0),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.storefront,
                    size: 72, color: Color(0xFFE91E63)),
                const SizedBox(height: 20),
                const Text(
                  'Invitación de Equipo de Salón',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 12),
                const Text(
                  'Has sido invitado a unirte al equipo de trabajo de un salón registrado en GlowApp.',
                  style: TextStyle(fontSize: 14, color: Colors.grey),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 24),
                if (_successMessage != null)
                  _caja(
                    color: Colors.green.shade50,
                    child: Text(_successMessage!,
                        style: const TextStyle(
                            color: Colors.green,
                            fontWeight: FontWeight.bold)),
                  )
                else ...[
                  if (_error != null) ...[
                    _caja(
                      color: Colors.red.shade50,
                      child: Text(_error!,
                          style: const TextStyle(color: Colors.red)),
                    ),
                    const SizedBox(height: 16),
                  ],
                  _cuerpoInvitacion(),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
