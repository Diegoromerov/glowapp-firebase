// apps/glow_provider/lib/screens/salon/whatsapp_settings_screen.dart
// Ajustes de recordatorios por WhatsApp del salón (F1).
//
// Todo lo que se muestra viene de la API (`GET /api/salon/:id/whatsapp`):
// estado de la cuenta, preferencias de recordatorio y consumo del mes.
// Guardar llama `PUT /api/salon/:id/whatsapp/config` y vuelve a leer el estado.

import 'package:flutter/material.dart';
import 'package:glow_core/services/api_service.dart';

class WhatsappSettingsScreen extends StatefulWidget {
  final int salonId;

  /// Punto de entrada de widget tests: sin red.
  final bool cargarDatos;

  /// Respuesta inyectada de la API para probar el render sin backend.
  final Map<String, dynamic>? inicial;

  const WhatsappSettingsScreen({
    super.key,
    required this.salonId,
    this.cargarDatos = true,
    this.inicial,
  });

  @override
  State<WhatsappSettingsScreen> createState() => _WhatsappSettingsScreenState();
}

class _WhatsappSettingsScreenState extends State<WhatsappSettingsScreen> {
  static const _ink = Color(0xFF241D18);
  static const _muted = Color(0xFF85766D);
  static const _line = Color(0xFFEDE5DB);
  static const _fondo = Color(0xFFFAF8F5);
  static const _marca = Color(0xFFC5A052);

  bool _loading = true;
  bool _saving = false;
  String? _error;

  bool _configurado = false;
  String _modo = 'SHARED';
  String? _telefonoCuenta;
  String? _estadoCuenta;
  int _mensajesMes = 0;
  int _mensajesEnviadosMes = 0;
  int _optinsActivos = 0;

  bool _notificaciones = false;
  bool _recordatorio24h = true;
  bool _recordatorio2h = true;
  bool _iaActiva = false;

  @override
  void initState() {
    super.initState();
    if (widget.inicial != null) {
      _aplicar(Map<String, dynamic>.from(widget.inicial!));
      _loading = false;
    } else if (widget.cargarDatos) {
      _cargar();
    } else {
      _loading = false;
    }
  }

  void _aplicar(Map<String, dynamic> data) {
    final settings = data['settings'] is Map
        ? Map<String, dynamic>.from(data['settings'] as Map)
        : <String, dynamic>{};
    final cuenta = data['cuenta'] is Map
        ? Map<String, dynamic>.from(data['cuenta'] as Map)
        : null;
    _configurado = data['configurado'] == true;
    _modo = (data['modo'] ?? 'SHARED').toString();
    _telefonoCuenta = cuenta?['telefono']?.toString();
    _estadoCuenta = cuenta?['estado']?.toString();
    _mensajesMes = (data['mensajes_mes'] is num)
        ? (data['mensajes_mes'] as num).toInt()
        : 0;
    _mensajesEnviadosMes = (data['mensajes_enviados_mes'] is num)
        ? (data['mensajes_enviados_mes'] as num).toInt()
        : 0;
    _optinsActivos = (data['optins_activos'] is num)
        ? (data['optins_activos'] as num).toInt()
        : 0;
    _notificaciones = settings['notificaciones_activas'] == true;
    _recordatorio24h = settings['recordatorio_24h'] != false;
    _recordatorio2h = settings['recordatorio_2h'] != false;
    _iaActiva = settings['ia_activa'] == true;
  }

  Future<void> _cargar() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ApiService.get('/api/salon/${widget.salonId}/whatsapp');
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        setState(() {
          _aplicar(Map<String, dynamic>.from(res));
          _loading = false;
        });
      } else {
        setState(() {
          _error = (res is Map ? res['error']?.toString() : null) ??
              'No se pudo leer la configuración de WhatsApp.';
          _loading = false;
        });
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'No se pudo conectar con la configuración de WhatsApp.';
        _loading = false;
      });
    }
  }

  Future<void> _guardar() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await ApiService.put(
        '/api/salon/${widget.salonId}/whatsapp/config',
        {
          'notificaciones_activas': _notificaciones,
          'recordatorio_24h': _recordatorio24h,
          'recordatorio_2h': _recordatorio2h,
          'ia_activa': _iaActiva,
        },
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Ajustes de WhatsApp guardados.')),
      );
      await _cargar();
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No se pudieron guardar los ajustes de WhatsApp.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _tarjeta({required Widget child}) => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: _line),
        ),
        child: child,
      );

  Widget _switch({
    required String titulo,
    required String detalle,
    required bool valor,
    required ValueChanged<bool>? onChanged,
  }) =>
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(titulo, style: const TextStyle(color: _ink, fontWeight: FontWeight.w600)),
        subtitle: Text(detalle, style: const TextStyle(color: _muted, fontSize: 12)),
        value: valor,
        activeColor: _marca,
        onChanged: onChanged,
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _fondo,
      appBar: AppBar(
        title: const Text('Recordatorios por WhatsApp'),
        backgroundColor: _fondo,
        foregroundColor: _ink,
        actions: [
          IconButton(
            tooltip: 'Actualizar',
            onPressed: _loading ? null : _cargar,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator(color: _marca))
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: _muted)),
                        const SizedBox(height: 12),
                        OutlinedButton(onPressed: _cargar, child: const Text('Intentar de nuevo')),
                      ],
                    ),
                  ),
                )
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    _tarjeta(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Canal de WhatsApp',
                            style: const TextStyle(color: _ink, fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            !_configurado
                                ? 'El envío por WhatsApp aún no está habilitado en la plataforma.'
                                : _modo == 'DEDICATED'
                                    ? 'Número propio del salón${_telefonoCuenta != null ? ' · $_telefonoCuenta' : ''}.'
                                    : 'Número compartido de GlowApp.',
                            style: const TextStyle(color: _muted, fontSize: 13),
                          ),
                          if (_estadoCuenta != null) ...[
                            const SizedBox(height: 4),
                            Text('Estado: $_estadoCuenta', style: const TextStyle(color: _muted, fontSize: 12)),
                          ],
                          const SizedBox(height: 4),
                          Text(
                            'Mensajes este mes: $_mensajesMes (entregados o en curso: $_mensajesEnviadosMes) · Clientes autorizados: $_optinsActivos',
                            style: const TextStyle(color: _muted, fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    _tarjeta(
                      child: Column(
                        children: [
                          _switch(
                            titulo: 'Recordatorios por WhatsApp',
                            detalle: 'Envía confirmación y recordatorio de las citas de tus clientes que autorizaron WhatsApp.',
                            valor: _notificaciones,
                            onChanged: _saving ? null : (v) => setState(() => _notificaciones = v),
                          ),
                          const Divider(color: _line, height: 1),
                          _switch(
                            titulo: 'Recordatorio 24 horas antes',
                            detalle: 'Mensaje con botones Confirmar / Cancelar.',
                            valor: _recordatorio24h,
                            onChanged: _saving || !_notificaciones ? null : (v) => setState(() => _recordatorio24h = v),
                          ),
                          const Divider(color: _line, height: 1),
                          _switch(
                            titulo: 'Recordatorio 2 horas antes',
                            detalle: 'Último aviso antes de la cita.',
                            valor: _recordatorio2h,
                            onChanged: _saving || !_notificaciones ? null : (v) => setState(() => _recordatorio2h = v),
                          ),
                        ],
                      ),
                    ),
                    _tarjeta(
                      child: Row(
                        children: [
                          const Icon(Icons.smart_toy_outlined, color: _muted),
                          const SizedBox(width: 12),
                          const Expanded(
                            child: Text(
                              'Aura por WhatsApp (respuestas automáticas) llegará en una próxima fase.',
                              style: TextStyle(color: _muted, fontSize: 12),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: _saving ? null : _guardar,
                      style: FilledButton.styleFrom(
                        backgroundColor: _marca,
                        minimumSize: const Size.fromHeight(48),
                      ),
                      child: _saving
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Text('Guardar ajustes'),
                    ),
                  ],
                ),
    );
  }
}
