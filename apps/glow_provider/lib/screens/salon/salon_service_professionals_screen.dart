// frontend/lib/screens/salon/salon_service_professionals_screen.dart
//
// Configuración de "qué servicios presta cada profesional" del salón.
//
// REGLAS
//  · La verdad está en el backend (`salon_service_professionals`): esta pantalla
//    sólo pinta lo que devuelve `GET /api/salon/:salonId/service-professionals`
//    y guarda con `PUT` el conjunto exacto de servicios del profesional.
//  · Si un profesional no tiene configuración (`configurado == false`), el
//    backend aplica el fallback acordado: presta todos los servicios activos.
//  · El dueño también aparece como profesional (si es elegible para reservas).
//  · Solo propietario/administrador pueden guardar (lo exige la ruta); si la
//    API responde 403 se muestra el mensaje tal cual.

import 'package:flutter/material.dart';

import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/glow_core.dart' show mensajeHumano;
import 'package:glow_core/services/api_service.dart';

class SalonServiceProfessionalsScreen extends StatefulWidget {
  final int salonId;

  /// Punto de entrada de los widget tests: sin red.
  final bool cargarDatos;

  const SalonServiceProfessionalsScreen({
    super.key,
    required this.salonId,
    this.cargarDatos = true,
  });

  @override
  State<SalonServiceProfessionalsScreen> createState() =>
      _SalonServiceProfessionalsScreenState();
}

class _SalonServiceProfessionalsScreenState
    extends State<SalonServiceProfessionalsScreen> {
  bool _cargando = false;
  String? _error;

  List<Map<String, dynamic>> _profesionales = const [];
  List<Map<String, dynamic>> _servicios = const [];

  /// Selección en edición por profesional (id -> set de service_id).
  final Map<int, Set<String>> _seleccion = {};
  final Map<int, bool> _configurado = {};
  final Set<int> _guardando = {};

  @override
  void initState() {
    super.initState();
    if (widget.cargarDatos) _cargar();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final res = await ApiService.get(
        '/api/salon/${widget.salonId}/service-professionals',
      );
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        final profesionales = ((res['professionals'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        final servicios = ((res['services'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();

        _seleccion.clear();
        _configurado.clear();
        for (final p in profesionales) {
          final id = (p['id'] as num?)?.toInt();
          if (id == null) continue;
          _configurado[id] = p['configurado'] == true;
          _seleccion[id] = ((p['service_ids'] as List?) ?? const [])
              .map((e) => e.toString())
              .toSet();
        }

        setState(() {
          _profesionales = profesionales;
          _servicios = servicios;
          _cargando = false;
        });
      } else {
        setState(() {
          _error = (res is Map ? res['error']?.toString() : null) ??
              'No se pudo cargar la configuración de servicios.';
          _cargando = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'No se pudo conectar con la configuración de servicios.';
        _cargando = false;
      });
    }
  }

  Future<void> _guardar(int professionalId) async {
    if (_guardando.contains(professionalId)) return;
    final ids = (_seleccion[professionalId] ?? <String>{}).toList();
    setState(() {
      _guardando.add(professionalId);
    });
    try {
      final res = await ApiService.put(
        '/api/salon/${widget.salonId}/service-professionals',
        {
          'professional_id': professionalId,
          'service_ids': ids,
        },
      );
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        setState(() {
          _guardando.remove(professionalId);
          _configurado[professionalId] = true;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Servicios del profesional guardados.')),
        );
      } else {
        setState(() => _guardando.remove(professionalId));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              (res is Map ? res['error']?.toString() : null) ??
                  'No se pudo guardar la configuración.',
            ),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _guardando.remove(professionalId));
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('No se pudo guardar: ${mensajeHumano(e)}')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Scaffold(
      backgroundColor: t.surfaceLevel0,
      appBar: AppBar(
        backgroundColor: t.surfaceLevel0,
        foregroundColor: t.textPrimary,
        elevation: 0,
        title: Text(
          'Servicios por profesional',
          style: TypographyTokens.h3(t).copyWith(fontSize: 17),
        ),
      ),
      body: _construirCuerpo(t),
    );
  }

  Widget _construirCuerpo(Token t) {
    if (_cargando) {
      return Center(child: CircularProgressIndicator(color: t.brandPrimary));
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Spacing.xxl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.error_outline, size: 40, color: t.textSecondary),
              const SizedBox(height: Spacing.md),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: TypographyTokens.bodySmall(t)
                    .copyWith(color: t.textSecondary),
              ),
              const SizedBox(height: Spacing.md),
              TextButton.icon(
                onPressed: _cargar,
                icon: const Icon(Icons.refresh),
                label: const Text('Reintentar'),
              ),
            ],
          ),
        ),
      );
    }
    if (_profesionales.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Spacing.xxl),
          child: Text(
            'El salón todavía no tiene profesionales elegibles para recibir reservas.',
            textAlign: TextAlign.center,
            style: TypographyTokens.bodySmall(t)
                .copyWith(color: t.textSecondary),
          ),
        ),
      );
    }
    if (_servicios.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Spacing.xxl),
          child: Text(
            'El salón no tiene servicios activos para configurar.',
            textAlign: TextAlign.center,
            style: TypographyTokens.bodySmall(t)
                .copyWith(color: t.textSecondary),
          ),
        ),
      );
    }

    return ListView(
      padding: const EdgeInsets.all(Spacing.lg),
      children: [
        Text(
          'Marca los servicios que cada profesional puede prestar. Si un '
          'profesional no tiene nada marcado, no aparecerá para esos servicios.',
          style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary),
        ),
        const SizedBox(height: Spacing.md),
        ..._profesionales.map((p) => _tarjetaProfesional(t, p)),
      ],
    );
  }

  Widget _tarjetaProfesional(Token t, Map<String, dynamic> p) {
    final id = (p['id'] as num?)?.toInt();
    if (id == null) return const SizedBox.shrink();
    final nombre = p['nombre']?.toString() ?? 'Profesional';
    final esDueno = p['es_dueno'] == true;
    final configurado = _configurado[id] == true;
    final seleccion = _seleccion[id] ?? <String>{};
    final guardando = _guardando.contains(id);

    return Container(
      margin: const EdgeInsets.only(bottom: Spacing.md),
      padding: const EdgeInsets.all(Spacing.md),
      decoration: BoxDecoration(
        color: t.surfaceLevel1,
        borderRadius: BorderRadius.circular(Radii.lg),
        border: Border.all(color: t.borderSubtle),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              CircleAvatar(
                radius: 18,
                backgroundColor: t.surfaceLevel0,
                child: Text(
                  nombre.isNotEmpty ? nombre[0].toUpperCase() : '?',
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    color: t.brandPrimary,
                  ),
                ),
              ),
              const SizedBox(width: Spacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      nombre,
                      style: TypographyTokens.body(t)
                          .copyWith(fontWeight: FontWeight.w700),
                    ),
                    Text(
                      esDueno
                          ? 'Dueño del salón'
                          : (configurado
                              ? 'Servicios configurados'
                              : 'Sin configurar: presta todos los servicios'),
                      style: TypographyTokens.bodySmall(t)
                          .copyWith(color: t.textSecondary),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const Divider(height: Spacing.lg),
          ..._servicios.map((s) {
            final sid = s['id']?.toString() ?? '';
            final sNombre = s['name']?.toString() ?? 'Servicio';
            final marcado = seleccion.contains(sid);
            return CheckboxListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              value: marcado,
              activeColor: t.brandPrimary,
              title: Text(sNombre, style: TypographyTokens.bodySmall(t)),
              onChanged: guardando
                  ? null
                  : (v) {
                      setState(() {
                        final set = _seleccion.putIfAbsent(id, () => <String>{});
                        if (v == true) {
                          set.add(sid);
                        } else {
                          set.remove(sid);
                        }
                      });
                    },
            );
          }),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton(
              style: FilledButton.styleFrom(backgroundColor: t.brandPrimary),
              onPressed: guardando ? null : () => _guardar(id),
              child: guardando
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text('Guardar servicios'),
            ),
          ),
        ],
      ),
    );
  }
}
