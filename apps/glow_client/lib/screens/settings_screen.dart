import 'dart:convert';
import 'package:http/http.dart' as http;
// lib/screens/profile/settings_screen.dart
import 'package:glow_core/glow_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/push_service.dart';

class SettingsScreen extends StatefulWidget {
  final String userEmail;
  final VoidCallback? onLogout;

  const SettingsScreen({
    super.key,
    required this.userEmail,
    this.onLogout,
  });

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  static const _analyticsConsentKey =
      AnalyticsService.telemetryConsentPreferenceKey;
  bool _biometricAuthEnabled = false;
  bool _analyticsEnabled = false;
  bool _analyticsConsentKnown = false;
  bool _analyticsUpdating = false;
  bool _crashDiagnosticsEnabled = false;
  bool _crashDiagnosticsKnown = false;
  bool _crashDiagnosticsUpdating = false;
  bool _marketingEmails = false;
  bool _marketingPreferenceKnown = false;
  bool _marketingUpdating = false;
  bool _whatsappOptin = false;
  bool _whatsappOptinKnown = false;
  bool _whatsappOptinUpdating = false;
  bool _isLoadingPreferences = true;
  AuthorizationStatus? _pushEstado;
  bool _pidiendoPermiso = false;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    _loadPreferences();
    _loadWhatsappOptin();
    _cargarEstadoPush();
  }

  /// El permiso de notificaciones se pide desde un gesto del usuario: Chrome
  /// ignora las peticiones automáticas y no muestra ningún diálogo.
  Future<void> _cargarEstadoPush() async {
    final e = await PushService.estadoPermiso();
    if (mounted) setState(() => _pushEstado = e);
  }

  Future<void> _activarPush() async {
    setState(() => _pidiendoPermiso = true);
    final ok = await PushService.activarDesdeBoton();
    await _cargarEstadoPush();
    if (!mounted) return;
    setState(() => _pidiendoPermiso = false);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(ok
          ? 'Notificaciones activadas.'
          : 'El navegador no concedió el permiso. Revísalo en el candado de la barra de direcciones.'),
    ));
  }

  Future<void> _loadPreferences() async {
    setState(() {
      _isLoadingPreferences = true;
      _errorMessage = null;
    });
    try {
      final localPrefs = await SharedPreferences.getInstance();
      final analyticsEnabled =
          localPrefs.getBool(_analyticsConsentKey) ?? false;
      AnalyticsService().setTelemetriaHabilitada(analyticsEnabled);
      final crashDiagnosticsEnabled = localPrefs.getBool(
            CrashReportingService.diagnosticsConsentPreferenceKey,
          ) ??
          false;
      await CrashReportingService.instance.setEnabled(crashDiagnosticsEnabled);
      final biometricEnabled = await BiometricLoginService.isEnabled;
      if (mounted) {
        setState(() {
          _biometricAuthEnabled = biometricEnabled;
          _analyticsEnabled = analyticsEnabled;
          _analyticsConsentKnown = true;
          _crashDiagnosticsEnabled = crashDiagnosticsEnabled;
          _crashDiagnosticsKnown = true;
        });
      }
      final headers = await ApiService.getAuthHeaders();
      final uri = Uri.parse('${ApiService.baseUrl}/api/users/preferences');
      final response = await http
          .get(uri, headers: headers)
          .timeout(const Duration(seconds: 10));

      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        final prefs = data['data'];
        final marketingEnabled =
            prefs is Map ? prefs['marketing_enabled'] : null;
        if (marketingEnabled is! bool) {
          throw const FormatException('Estado de preferencias no válido.');
        }
        if (mounted) {
          setState(() {
            _marketingEmails = marketingEnabled;
            _marketingPreferenceKnown = true;
            _isLoadingPreferences = false;
          });
        }
      } else {
        if (mounted) {
          setState(() {
            _errorMessage =
                'Error al cargar preferencias: ${response.statusCode}';
            _isLoadingPreferences = false;
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = mensajeHumano(e);
          _isLoadingPreferences = false;
        });
      }
    }
  }

  Future<void> _setAnalyticsConsent(bool enabled) async {
    if (!_analyticsConsentKnown || _analyticsUpdating) return;
    if (enabled) {
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Permitir analítica anónima'),
          content: const Text(
            'GlowApp podrá enviar eventos básicos de uso, como pantallas y '
            'acciones, para entender cómo mejorar la aplicación. Esta medición '
            'no incluye nombres, correos, IDs de usuario, precios ni texto '
            'ingresado. Es opcional. Al desactivarla se descartan eventos '
            'pendientes; un envío que ya empezó podría terminar.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Ahora no'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Permitir'),
            ),
          ],
        ),
      );
      if (accepted != true || !mounted) return;
    }

    setState(() => _analyticsUpdating = true);
    try {
      if (!enabled) {
        // Stop collection and clear memory before waiting for preference I/O.
        AnalyticsService().setTelemetriaHabilitada(false);
      }
      final prefs = await SharedPreferences.getInstance();
      if (enabled) {
        // Persist consent before allowing any event to enter the send queue.
        await prefs.setBool(_analyticsConsentKey, true);
        AnalyticsService().setTelemetriaHabilitada(true);
      } else {
        try {
          await prefs.setBool(_analyticsConsentKey, false);
        } catch (_) {
          await prefs.remove(_analyticsConsentKey);
          rethrow;
        }
      }
      if (mounted) setState(() => _analyticsEnabled = enabled);
    } catch (_) {
      if (!enabled) {
        // Keep the current process opted out even if persisting the choice fails.
        AnalyticsService().setTelemetriaHabilitada(false);
        try {
          final prefs = await SharedPreferences.getInstance();
          await prefs.remove(_analyticsConsentKey);
        } catch (_) {}
        if (mounted) setState(() => _analyticsEnabled = false);
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('No se pudo guardar la preferencia de analítica.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _analyticsUpdating = false);
    }
  }

  Future<void> _setCrashDiagnosticsConsent(bool enabled) async {
    if (!_crashDiagnosticsKnown || _crashDiagnosticsUpdating) return;
    if (enabled) {
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Permitir diagnósticos de fallos'),
          content: const Text(
            'Si la aplicación falla, GlowApp podrá enviar el tipo de error, '
            'un fragmento técnico del mensaje y la traza, plataforma, modo de '
            'build, fecha y un identificador aleatorio para relacionar el '
            'reporte. Se intenta redactar datos sensibles, pero la redacción '
            'no es infalible. Es opcional. Al desactivarlo se descartan los '
            'reportes pendientes; un envío ya iniciado podría terminar.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Ahora no'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Permitir'),
            ),
          ],
        ),
      );
      if (accepted != true || !mounted) return;
    }

    setState(() => _crashDiagnosticsUpdating = true);
    try {
      final prefs = await SharedPreferences.getInstance();
      if (enabled) {
        await prefs.setBool(
          CrashReportingService.diagnosticsConsentPreferenceKey,
          true,
        );
        await CrashReportingService.instance.setEnabled(true);
      } else {
        await CrashReportingService.instance.setEnabled(false);
        try {
          await prefs.setBool(
            CrashReportingService.diagnosticsConsentPreferenceKey,
            false,
          );
        } catch (_) {
          await prefs.remove(
            CrashReportingService.diagnosticsConsentPreferenceKey,
          );
          rethrow;
        }
      }
      if (mounted) setState(() => _crashDiagnosticsEnabled = enabled);
    } catch (_) {
      if (!enabled) {
        await CrashReportingService.instance.setEnabled(false);
        try {
          final prefs = await SharedPreferences.getInstance();
          await prefs.remove(
            CrashReportingService.diagnosticsConsentPreferenceKey,
          );
        } catch (_) {}
        if (mounted) setState(() => _crashDiagnosticsEnabled = false);
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('No se pudo guardar la preferencia de diagnósticos.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _crashDiagnosticsUpdating = false);
    }
  }

  Future<void> _setBiometricAuth(bool enabled) async {
    if (kIsWeb) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text(
                'El inicio biométrico está disponible en la app móvil, no en el navegador.')),
      );
      return;
    }
    try {
      if (enabled) {
        final ok = await BiometricLoginService.enable();
        if (!ok) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                  content: Text(
                      'No se habilitó: configura biometría en tu dispositivo e inténtalo de nuevo.')),
            );
          }
          return;
        }
      } else {
        await BiometricLoginService.disable();
      }
      if (mounted) setState(() => _biometricAuthEnabled = enabled);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(
                  'No se pudo actualizar el inicio biométrico: ${mensajeHumano(error)}')),
        );
      }
    }
  }

  Future<void> _loadWhatsappOptin() async {
    try {
      final headers = await ApiService.getAuthHeaders();
      final uri = Uri.parse('${ApiService.baseUrl}/api/whatsapp/optin');
      final response = await http
          .get(uri, headers: headers)
          .timeout(const Duration(seconds: 10));
      if (!mounted) return;
      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        if (data is Map) {
          setState(() {
            _whatsappOptin = data['activo'] == true;
            _whatsappOptinKnown = true;
          });
        }
      }
    } catch (_) {
      // Sin respuesta no se inventa el estado: queda como desconocido.
    }
  }

  Future<void> _setWhatsappOptin(bool enabled) async {
    if (!_whatsappOptinKnown || _whatsappOptinUpdating) return;
    if (enabled) {
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Recordatorios por WhatsApp'),
          content: const Text(
            'Autorizas a GlowApp y al salón a enviarte por WhatsApp confirmaciones, '
            'recordatorios y avisos de tus citas. Es opcional y puedes retirarlo '
            'apagando el interruptor cuando quieras.',
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Ahora no')),
            FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Autorizo')),
          ],
        ),
      );
      if (accepted != true || !mounted) return;
    }
    setState(() {
      _whatsappOptinUpdating = true;
      _whatsappOptin = enabled;
    });
    try {
      final headers = await ApiService.getAuthHeaders();
      final uri = Uri.parse('${ApiService.baseUrl}/api/whatsapp/optin');
      final response = enabled
          ? await http
              .post(uri,
                  headers: {...headers, 'Content-Type': 'application/json'},
                  body: json.encode({}))
              .timeout(const Duration(seconds: 10))
          : await http
              .delete(uri, headers: headers)
              .timeout(const Duration(seconds: 10));
      if (!mounted) return;
      if (response.statusCode >= 200 && response.statusCode < 300) {
        setState(() {
          _whatsappOptin = enabled;
          _whatsappOptinKnown = true;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(enabled
                ? 'Recordatorios por WhatsApp activados.'
                : 'Recordatorios por WhatsApp desactivados.'),
          ),
        );
      } else {
        String detalle = 'Error ${response.statusCode}';
        try {
          final body = json.decode(response.body);
          if (body is Map && body['error'] != null) {
            detalle = body['error'].toString();
          }
        } catch (_) {}
        setState(() => _whatsappOptin = !enabled);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('No se pudo guardar: $detalle'),
            backgroundColor: const Color(0xFFB00020),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() => _whatsappOptin = !enabled);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
                'No se pudo guardar la preferencia de WhatsApp: ${mensajeHumano(e)}'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _whatsappOptinUpdating = false);
    }
  }

  Future<void> _setMarketingEmails(bool enabled) async {
    if (!_marketingPreferenceKnown || _marketingUpdating) return;
    if (enabled) {
      final accepted = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Recibir novedades de GlowApp'),
          content: const Text(
            'Autorizas el envío de novedades, lanzamientos y comunicaciones promocionales al correo asociado a tu cuenta. '
            'Es opcional y puedes retirar esta autorización apagando el interruptor cuando quieras.',
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Ahora no')),
            FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Autorizo')),
          ],
        ),
      );
      if (accepted != true || !mounted) return;
    }
    await _updatePreference('marketing_enabled', enabled);
  }

  Future<void> _updatePreference(String key, bool value) async {
    if (_marketingUpdating) return;
    final previousValue = _marketingEmails;

    setState(() {
      _marketingUpdating = true;
      switch (key) {
        case 'marketing_enabled':
          _marketingEmails = value;
          break;
      }
    });

    try {
      final headers = await ApiService.getAuthHeaders();
      final uri = Uri.parse('${ApiService.baseUrl}/api/users/preferences');
      final response = await http
          .patch(
            uri,
            headers: headers,
            body: json.encode({key: value}),
          )
          .timeout(const Duration(seconds: 10));

      if (response.statusCode != 200) {
        // Revert on error
        if (mounted) {
          setState(() {
            switch (key) {
              case 'marketing_enabled':
                _marketingEmails = previousValue;
                break;
            }
          });
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content:
                  Text('Error al guardar preferencia: ${response.statusCode}'),
              backgroundColor: const Color(0xFFB00020),
            ),
          );
        }
      }
    } catch (e) {
      // Revert on error
      if (mounted) {
        setState(() {
          switch (key) {
            case 'marketing_enabled':
              _marketingEmails = previousValue;
              break;
          }
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(mensajeHumano(e)),
            backgroundColor: const Color(0xFFB00020),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _marketingUpdating = false);
    }
  }

  // DIÁLOGO DE CAMBIO DE CONTRASEÑA
  void _showChangePasswordDialog(BuildContext context) {
    final currentPasswordController = TextEditingController();
    final newPasswordController = TextEditingController();
    final confirmPasswordController = TextEditingController();
    bool obscureCurrent = true;
    bool obscureNew = true;
    bool obscureConfirm = true;
    bool isLoading = false;

    showDialog(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: LuxeColors.nude100,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(LuxeSpacing.md),
            side: const BorderSide(color: LuxeColors.nude200),
          ),
          title: const Text(
            'CAMBIAR CONTRASEÑA',
            style: TextStyle(
              fontFamily: 'Didot',
              fontSize: 16,
              fontWeight: FontWeight.bold,
              color: LuxeColors.nude900,
              letterSpacing: 1.0,
            ),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: currentPasswordController,
                  obscureText: obscureCurrent,
                  decoration: InputDecoration(
                    labelText: 'Contraseña Actual',
                    labelStyle: const TextStyle(
                        fontSize: 13, color: LuxeColors.nude600),
                    suffixIcon: IconButton(
                      tooltip: 'Mostrar contraseña actual',
                      icon: Icon(
                          obscureCurrent
                              ? Icons.visibility_off
                              : Icons.visibility,
                          size: 18),
                      onPressed: () => setDialogState(
                          () => obscureCurrent = !obscureCurrent),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: newPasswordController,
                  obscureText: obscureNew,
                  decoration: InputDecoration(
                    labelText: 'Nueva Contraseña',
                    labelStyle: const TextStyle(
                        fontSize: 13, color: LuxeColors.nude600),
                    suffixIcon: IconButton(
                      tooltip: 'Mostrar contraseña nueva',
                      icon: Icon(
                          obscureNew ? Icons.visibility_off : Icons.visibility,
                          size: 18),
                      onPressed: () =>
                          setDialogState(() => obscureNew = !obscureNew),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: confirmPasswordController,
                  obscureText: obscureConfirm,
                  decoration: InputDecoration(
                    labelText: 'Confirmar Nueva Contraseña',
                    labelStyle: const TextStyle(
                        fontSize: 13, color: LuxeColors.nude600),
                    suffixIcon: IconButton(
                      tooltip: 'Mostrar confirmación',
                      icon: Icon(
                          obscureConfirm
                              ? Icons.visibility_off
                              : Icons.visibility,
                          size: 18),
                      onPressed: () => setDialogState(
                          () => obscureConfirm = !obscureConfirm),
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: isLoading ? null : () => Navigator.pop(context),
              child: const Text('Cancelar',
                  style: TextStyle(color: LuxeColors.nude700)),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: LuxeColors.nude900,
                foregroundColor: Colors.white,
              ),
              onPressed: isLoading
                  ? null
                  : () async {
                      if (newPasswordController.text.isEmpty ||
                          newPasswordController.text !=
                              confirmPasswordController.text) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content: Text(
                                'Las contraseñas no coinciden o están vacías.'),
                            backgroundColor: Color(0xFFB00020),
                          ),
                        );
                        return;
                      }
                      if (currentPasswordController.text.isEmpty) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content:
                                Text('Debes ingresar tu contraseña actual.'),
                            backgroundColor: Color(0xFFB00020),
                          ),
                        );
                        return;
                      }
                      setDialogState(() => isLoading = true);

                      try {
                        final headers = await ApiService.getAuthHeaders();
                        final uri = Uri.parse(
                            '${ApiService.baseUrl}/api/auth/change-password');
                        final response = await http
                            .patch(
                              uri,
                              headers: headers,
                              body: json.encode({
                                'current_password':
                                    currentPasswordController.text,
                                'new_password': newPasswordController.text,
                              }),
                            )
                            .timeout(const Duration(seconds: 15));

                        if (mounted) {
                          setDialogState(() => isLoading = false);

                          if (response.statusCode == 200) {
                            Navigator.pop(context);
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                content:
                                    Text('Contraseña actualizada con éxito.'),
                                backgroundColor: LuxeColors.nude900,
                              ),
                            );
                          } else {
                            final data = json.decode(response.body);
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                content: Text(data['error'] ??
                                    'Error al cambiar contraseña'),
                                backgroundColor: const Color(0xFFB00020),
                              ),
                            );
                          }
                        }
                      } catch (e) {
                        if (mounted) {
                          setDialogState(() => isLoading = false);
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(mensajeHumano(e)),
                              backgroundColor: const Color(0xFFB00020),
                            ),
                          );
                        }
                      }
                    },
              child: isLoading
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                          strokeWidth: 2, color: Colors.white),
                    )
                  : const Text('Actualizar'),
            ),
          ],
        ),
      ),
    );
  }

  // MODAL TÉRMINOS DE SERVICIO
  void _showTermsOfServiceModal(BuildContext context) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: LuxeColors.nude50,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (context) => DraggableScrollableSheet(
        initialChildSize: 0.75,
        maxChildSize: 0.9,
        minChildSize: 0.5,
        expand: false,
        builder: (context, scrollController) => Container(
          padding: const EdgeInsets.all(LuxeSpacing.xl),
          child: ListView(
            controller: scrollController,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: LuxeColors.nude300,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              const Text(
                'TÉRMINOS DE SERVICIO CONCIERGE',
                style: TextStyle(
                  fontFamily: 'Didot',
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  color: LuxeColors.nude900,
                  letterSpacing: 1.2,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              const Text(
                '1. ACEPTACIÓN DE CONDICIONES\n'
                'Al acceder a la plataforma GlowApp Belleza Luxe y hacer uso de los servicios Concierge, el usuario acepta de forma incondicional los presentes términos de servicio.\n\n'
                '2. SERVICIOS BIOMÉTRICOS & IA\n'
                'El algoritmo de análisis facial Aura AI ofrece sugerencias de cuidado estético. Dichos análisis no constituyen un diagnóstico médico dermatológico oficial.\n\n'
                '3. POLÍTICA DE RESERVAS Y CANCELACIONES\n'
                'Las citas agendadas a través del Concierge pueden ser reprogramadas con hasta 4 horas de anticipación sin penalización.\n\n'
                '4. PROPIEDAD INTELECTUAL\n'
                'Todos los diseños, nombres, marcas y modelos de diagnóstico 3D son propiedad exclusiva del Club Glow Luxe.',
                style: TextStyle(
                  fontFamily: 'CormorantGaramond',
                  fontSize: 15,
                  color: LuxeColors.nude800,
                  height: 1.5,
                ),
              ),
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: LuxeColors.nude900,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                  ),
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Entendido & Aceptar'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // MODAL POLÍTICA DE PRIVACIDAD LEY 1581
  void _showPrivacyPolicyModal(BuildContext context) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: LuxeColors.nude50,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (context) => DraggableScrollableSheet(
        initialChildSize: 0.75,
        maxChildSize: 0.9,
        minChildSize: 0.5,
        expand: false,
        builder: (context, scrollController) => Container(
          padding: const EdgeInsets.all(LuxeSpacing.xl),
          child: ListView(
            controller: scrollController,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: LuxeColors.nude300,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              const Text(
                'POLÍTICA DE PRIVACIDAD LEY 1581 DE 2012',
                style: TextStyle(
                  fontFamily: 'Didot',
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  color: LuxeColors.nude900,
                  letterSpacing: 1.2,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              const Text(
                'TRATAMIENTO DE DATOS PERSONALES Y SENSIBLES\n'
                'GlowApp da estricto cumplimiento a la Ley Estatutaria 1581 de 2012 y al Decreto 1377 de 2013 sobre la protección de datos personales en Colombia.\n\n'
                '1. DATOS RECOPILADOS\n'
                'Recopilamos información de contacto y datos biométricos faciales necesarios para personalizar la experiencia de diagnóstico de belleza.\n\n'
                '2. FINALIDAD DE LA INFORMACIÓN\n'
                'Sus datos serán usados única y exclusivamente para la prestación de servicios estéticos, recomendaciones de productos en GlowStore y agendamiento de citas.\n\n'
                '3. DERECHOS ARCO\n'
                'Como titular, usted tiene derecho a Conocer, Actualizar, Rectificar y Solicitar la Supresión de sus datos personales en cualquier momento a través del panel de configuración de la app.',
                style: TextStyle(
                  fontFamily: 'CormorantGaramond',
                  fontSize: 15,
                  color: LuxeColors.nude800,
                  height: 1.5,
                ),
              ),
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: LuxeColors.nude900,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                  ),
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Entendido'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: LuxeColors.nude50,
      appBar: AppBar(
        backgroundColor: LuxeColors.nude50,
        elevation: 0,
        leading: IconButton(
          tooltip: 'Regresar',
          icon: const Icon(Icons.arrow_back_ios_new,
              color: LuxeColors.nude900, size: 20),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text(
          'CONFIGURACIÓN & PRIVACIDAD',
          style: TextStyle(
            fontFamily: 'Didot',
            fontSize: 15,
            fontWeight: FontWeight.bold,
            color: LuxeColors.nude900,
            letterSpacing: 1.0,
          ),
        ),
        centerTitle: true,
      ),
      body: SafeArea(
        child: _isLoadingPreferences
            ? const Center(child: CircularProgressIndicator())
            : Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 680),
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(LuxeSpacing.xl),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (_errorMessage != null) ...[
                          Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFB00020)
                                  .withValues(alpha: 0.1),
                              borderRadius: BorderRadius.circular(8),
                              border:
                                  Border.all(color: const Color(0xFFB00020)),
                            ),
                            child: Row(
                              children: [
                                const Icon(Icons.warning_amber_rounded,
                                    color: Color(0xFFB00020)),
                                const SizedBox(width: 8),
                                Expanded(
                                    child: Text(_errorMessage!,
                                        style: const TextStyle(
                                            color: Color(0xFFB00020)))),
                                IconButton(
                                  tooltip: 'Actualizar',
                                  icon: const Icon(Icons.refresh,
                                      color: Color(0xFFB00020), size: 20),
                                  onPressed: () {
                                    _loadPreferences();
                                    _loadWhatsappOptin();
                                  },
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: LuxeSpacing.xl),
                        ],
                        // SECCIÓN 1: SEGURIDAD DE SESIÓN
                        const Text(
                          'SEGURIDAD & AUTENTICACIÓN',
                          style: TextStyle(
                            fontFamily: 'JetBrainsMono',
                            fontSize: 11,
                            fontWeight: FontWeight.bold,
                            color: LuxeColors.nude500,
                            letterSpacing: 1.2,
                          ),
                        ),
                        const SizedBox(height: 12),

                        LuxeProfileTile(
                          icon: Icons.fingerprint,
                          title: 'Autenticación Biométrica',
                          subtitle: kIsWeb
                              ? 'Disponible en la app móvil con Face ID o huella'
                              : 'Usa Face ID o huella al volver a iniciar sesión en este dispositivo',
                          trailing: kIsWeb
                              ? const Icon(Icons.phone_android,
                                  color: LuxeColors.nude500)
                              : LuxeToggle(
                                  value: _biometricAuthEnabled,
                                  onChanged: _setBiometricAuth,
                                ),
                        ),
                        LuxeProfileTile(
                          icon: Icons.lock_outline,
                          title: 'Cambiar Contraseña',
                          showDivider: false,
                          onTap: () => _showChangePasswordDialog(context),
                        ),

                        const SizedBox(height: LuxeSpacing.xxl),

                        // SECCIÓN 2: NOTIFICACIONES
                        const Text(
                          'COMUNICACIÓN CONCIERGE',
                          style: TextStyle(
                            fontFamily: 'JetBrainsMono',
                            fontSize: 11,
                            fontWeight: FontWeight.bold,
                            color: LuxeColors.nude500,
                            letterSpacing: 1.2,
                          ),
                        ),
                        const SizedBox(height: 12),

                        LuxeProfileTile(
                          icon: Icons.mail_outline,
                          title: 'Novedades y Novedades Luxe',
                          subtitle:
                              'Correos opcionales de lanzamientos y novedades; puedes cancelar cuando quieras',
                          trailing: _marketingUpdating
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : _marketingPreferenceKnown
                                  ? LuxeToggle(
                                      value: _marketingEmails,
                                      onChanged: _setMarketingEmails,
                                    )
                                  : const Icon(
                                      Icons.help_outline,
                                      color: LuxeColors.nude500,
                                      semanticLabel:
                                          'Estado de autorización desconocido',
                                    ),
                          showDivider: false,
                        ),
                        LuxeProfileTile(
                          icon: Icons.insights_outlined,
                          title: 'Analítica anónima',
                          subtitle:
                              'Opcional: eventos básicos de uso sin nombres, IDs ni precios; puedes retirarlo cuando quieras',
                          trailing: _analyticsUpdating
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : _analyticsConsentKnown
                                  ? LuxeToggle(
                                      value: _analyticsEnabled,
                                      onChanged: _setAnalyticsConsent,
                                    )
                                  : const Icon(
                                      Icons.help_outline,
                                      color: LuxeColors.nude500,
                                      semanticLabel:
                                          'Estado de consentimiento desconocido',
                                    ),
                          showDivider: false,
                        ),
                        LuxeProfileTile(
                          icon: Icons.bug_report_outlined,
                          title: 'Diagnósticos de fallos',
                          subtitle:
                              'Opcional: mensaje técnico y traza redactada para investigar errores; puede incluir fragmentos sensibles',
                          trailing: _crashDiagnosticsUpdating
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : _crashDiagnosticsKnown
                                  ? LuxeToggle(
                                      value: _crashDiagnosticsEnabled,
                                      onChanged: _setCrashDiagnosticsConsent,
                                    )
                                  : const Icon(
                                      Icons.help_outline,
                                      color: LuxeColors.nude500,
                                      semanticLabel:
                                          'Estado de consentimiento desconocido',
                                    ),
                          showDivider: false,
                        ),

                        LuxeProfileTile(
                          icon: Icons.chat_outlined,
                          title: 'Recordatorios por WhatsApp',
                          subtitle: 'Opcional: confirmaciones y recordatorios de tus citas por WhatsApp; puedes retirarlo cuando quieras',
                          trailing: _whatsappOptinUpdating
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : _whatsappOptinKnown
                                  ? LuxeToggle(
                                      value: _whatsappOptin,
                                      onChanged: _setWhatsappOptin,
                                    )
                                  : const Icon(
                                      Icons.help_outline,
                                      color: LuxeColors.nude500,
                                      semanticLabel:
                                          'Estado de autorización de WhatsApp desconocido',
                                    ),
                          showDivider: false,
                        ),
                        const SizedBox(height: LuxeSpacing.xxl),

                        // SECCIÓN 4: DIRECCIONES DE ENTREGA
                        const Text(
                          'DIRECCIONES DE ENTREGA',
                          style: TextStyle(
                            fontFamily: 'JetBrainsMono',
                            fontSize: 11,
                            fontWeight: FontWeight.bold,
                            color: LuxeColors.nude500,
                            letterSpacing: 1.2,
                          ),
                        ),
                        const SizedBox(height: 12),

                        const DeliveryAddressesSection(),

                        const SizedBox(height: LuxeSpacing.xxl),

                        // NOTIFICACIONES: el permiso se pide desde aquí, con gesto
                        // del usuario. Pedirlo solo tras el login no mostraba nada en
                        // Chrome y el usuario se quedaba sin avisos de sus citas.
                        ListTile(
                          leading: const Icon(Icons.notifications_none,
                              color: LuxeColors.nude500),
                          title: const Text(
                            'Notificaciones',
                            style: TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          subtitle: Text(
                            switch (_pushEstado) {
                              AuthorizationStatus.authorized =>
                                'Activadas: te avisamos de tus citas y mensajes.',
                              AuthorizationStatus.denied =>
                                'Bloqueadas por el navegador. Actívalas en el candado de la barra de direcciones.',
                              AuthorizationStatus.provisional =>
                                'Activadas en modo silencioso.',
                              _ => 'Sin activar. Necesitamos tu permiso para avisarte.',
                            },
                            style: const TextStyle(fontSize: 12.5),
                          ),
                          trailing: _pidiendoPermiso
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : TextButton(
                                  onPressed: _activarPush,
                                  child: Text(_pushEstado ==
                                          AuthorizationStatus.authorized
                                      ? 'Reintentar'
                                      : 'Activar'),
                                ),
                        ),

                        // La eliminación directa está disponible desde Perfil.
                        // Conservamos las solicitudes ARCO en el Centro de Soporte.
                        ListTile(
                          leading: const Icon(Icons.info_outline,
                              color: LuxeColors.nude500),
                          title: const Text(
                            'Supresión de datos personales',
                            style: TextStyle(
                              fontFamily: 'CormorantGaramond',
                              fontSize: 16,
                              color: LuxeColors.nude900,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          subtitle: const Text(
                            'Para solicitudes ARCO o revisión de datos, contacta al Centro de Soporte.',
                          ),
                          onTap: () => Navigator.pushNamed(context, '/support'),
                        ),

                        const SizedBox(height: 32),

                        // INFORMACIÓN LEGAL Y VERSIÓN CON TEXTO NUDE400 Y ENLACES SUBRAYADOS
                        Center(
                          child: Column(
                            children: [
                              const Text(
                                'GlowApp Belleza Luxe • v2.4.0 (Build 2026)',
                                style: TextStyle(
                                    fontFamily: 'JetBrainsMono',
                                    fontSize: 11,
                                    color: LuxeColors.nude500),
                              ),
                              const SizedBox(height: 6),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  GestureDetector(
                                    onTap: () =>
                                        _showTermsOfServiceModal(context),
                                    child: const Text(
                                      'Términos de Servicio',
                                      style: TextStyle(
                                          fontSize: 11,
                                          color: LuxeColors.nude500,
                                          decoration: TextDecoration.underline),
                                    ),
                                  ),
                                  const Text(' • ',
                                      style:
                                          TextStyle(color: LuxeColors.nude500)),
                                  GestureDetector(
                                    onTap: () =>
                                        _showPrivacyPolicyModal(context),
                                    child: const Text(
                                      'Política de Privacidad Ley 1581',
                                      style: TextStyle(
                                          fontSize: 11,
                                          color: LuxeColors.nude500,
                                          decoration: TextDecoration.underline),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 32),
                      ],
                    ),
                  ),
                ),
              ),
      ),
    );
  }
}
