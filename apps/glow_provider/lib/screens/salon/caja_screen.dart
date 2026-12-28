// frontend/lib/screens/salon/caja_screen.dart
// E-05 (D-GL-027) — Caja del salón.
//
// REGLAS DE ESTA PANTALLA
//  · Todo importe que se muestra viene de la API. Aquí no se suma nada por
//    cuenta propia ni se rellenan huecos con ceros inventados.
//  · Si no hay movimientos, se dice que no hay movimientos.
//  · El alcance lo decide el backend: `SALON` para administración y recepción,
//    `PROPIO` para el colaborador. La UI sólo lo refleja.
//  · Registrar sólo aparece si la API dice `puede_registrar`.
//  · La constancia es de pago, no una factura electrónica.

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/design/icons/glow_icon.dart';
import 'package:glow_core/glow_core.dart' show mensajeHumano;
import 'package:glow_core/services/api_service.dart';

/// Formato COP sin decimales: 1.234.567
String formatearCop(num monto, {bool conSigno = false}) {
  final negativo = monto < 0;
  final entero = monto.abs().round().toString();
  final buffer = StringBuffer();
  for (var i = 0; i < entero.length; i++) {
    if (i > 0 && (entero.length - i) % 3 == 0) buffer.write('.');
    buffer.write(entero[i]);
  }
  final signo = negativo ? '−' : (conSigno ? '+' : '');
  return '$signo\$${buffer.toString()}';
}

class CajaScreen extends StatefulWidget {
  final int salonId;

  /// Punto de entrada de los widget tests: sin red.
  final bool cargarDatos;

  /// Datos inyectados para probar el render sin backend.
  final Map<String, dynamic>? resumenInicial;
  final List<Map<String, dynamic>>? movimientosIniciales;

  const CajaScreen({
    super.key,
    required this.salonId,
    this.cargarDatos = true,
    this.resumenInicial,
    this.movimientosIniciales,
  });

  @override
  State<CajaScreen> createState() => _CajaScreenState();
}

class _CajaScreenState extends State<CajaScreen> {
  Map<String, dynamic>? _resumen;
  List<Map<String, dynamic>> _movimientos = const [];
  bool _cargando = false;
  String? _error;
  bool _soloConstancias = false;

  @override
  void initState() {
    super.initState();
    _resumen = widget.resumenInicial;
    _soloConstancias =
        widget.resumenInicial?['modo_registro'] == 'CONSTANCIAS_INGRESO';
    _movimientos = widget.movimientosIniciales ?? const [];
    if (widget.cargarDatos && widget.resumenInicial == null) {
      _cargar();
    }
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final resumen = await ApiService.get(
        '/api/salon/${widget.salonId}/caja/resumen',
      );
      final lista = await ApiService.get(
        '/api/salon/${widget.salonId}/caja/movimientos?limite=50',
      );

      if (!mounted) return;
      if (resumen is Map && resumen['success'] == true) {
        setState(() {
          _resumen = Map<String, dynamic>.from(resumen);
          _soloConstancias = resumen['modo_registro'] == 'CONSTANCIAS_INGRESO';
          _movimientos = (lista is Map && lista['items'] is List)
              ? (lista['items'] as List)
                  .whereType<Map>()
                  .map((m) => Map<String, dynamic>.from(m))
                  .toList()
              : const [];
          _cargando = false;
        });
      } else {
        setState(() {
          _error = (resumen is Map ? resumen['error']?.toString() : null) ??
              'No se pudo leer la caja.';
          _cargando = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'No se pudo conectar con la caja.';
        _cargando = false;
      });
    }
  }

  Future<void> _abrirRegistro() async {
    final creado = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _FormularioMovimiento(
        salonId: widget.salonId,
        soloConstancias: _soloConstancias,
      ),
    );
    if (creado == true) _cargar();
  }

  // Exporta a PDF los movimientos de un rango de fechas con su total general.
  Future<void> _abrirExportarPdf() async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => _ExportarPdfDialog(salonId: widget.salonId),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    if (_cargando && _resumen == null) {
      return Center(child: CircularProgressIndicator(color: t.brandPrimary));
    }

    if (_error != null && _resumen == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Spacing.xxl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.cloud_off_rounded, color: t.textSecondary, size: 30),
              const SizedBox(height: Spacing.md),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: TypographyTokens.bodySmall(t)
                    .copyWith(color: t.textSecondary),
              ),
              const SizedBox(height: Spacing.lg),
              TextButton(onPressed: _cargar, child: const Text('Reintentar')),
            ],
          ),
        ),
      );
    }

    final r = _resumen ?? const <String, dynamic>{};
    final ingresos = (r['ingresos'] as num?) ?? 0;
    final gastos = (r['gastos'] as num?) ?? 0;
    final neto = (r['neto'] as num?) ?? 0;
    final alcance = (r['alcance'] ?? 'SALON').toString();
    final puedeRegistrar = r['puede_registrar'] == true;
    final soloConstancias = r['modo_registro'] == 'CONSTANCIAS_INGRESO';

    return Stack(
      children: [
        RefreshIndicator(
          onRefresh: _cargar,
          color: t.brandPrimary,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(
              Spacing.lg,
              Spacing.lg,
              Spacing.lg,
              Spacing.xxl + 56,
            ),
            children: [
              Row(
                children: [
                  Icon(
                    Icons.payments_outlined,
                    size: GlowIconSize.sm,
                    color: t.brandPrimary,
                  ),
                  const SizedBox(width: Spacing.sm),
                  Expanded(
                    child: Text(
                      soloConstancias
                          ? 'Constancias de pago'
                          : (alcance == 'SALON'
                              ? 'Caja del salón'
                              : 'Mis movimientos'),
                      style: TypographyTokens.h3(t).copyWith(fontSize: 16),
                    ),
                  ),
                  if (_cargando)
                    SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: t.brandPrimary,
                      ),
                    ),
                  const SizedBox(width: Spacing.sm),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF3A2E24),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 0),
                      minimumSize: const Size(0, 30),
                      visualDensity: VisualDensity.compact,
                    ),
                    onPressed: _abrirExportarPdf,
                    icon: const Icon(Icons.picture_as_pdf_outlined, size: 16),
                    label: const Text(
                      'PDF',
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: Spacing.md),
              Row(
                children: [
                  _Kpi(
                    titulo: 'Ingresos',
                    valor: formatearCop(ingresos),
                    color: t.status['success'] ?? t.textPrimary,
                    icono: 'arrow_up',
                  ),
                  const SizedBox(width: Spacing.sm),
                  _Kpi(
                    titulo: 'Gastos',
                    valor: formatearCop(gastos),
                    color: t.status['error'] ?? t.textPrimary,
                    icono: 'arrow_down',
                  ),
                  const SizedBox(width: Spacing.sm),
                  _Kpi(
                    titulo: 'Neto',
                    valor: formatearCop(neto),
                    color: neto < 0
                        ? (t.status['error'] ?? t.textPrimary)
                        : t.textPrimary,
                    icono: 'wallet',
                  ),
                ],
              ),
              if (soloConstancias) ...[
                const SizedBox(height: Spacing.md),
                Container(
                  padding: const EdgeInsets.all(Spacing.md),
                  decoration: BoxDecoration(
                    color: t.surfaceLevel2,
                    borderRadius: BorderRadius.circular(Radii.sm),
                  ),
                  child: Text(
                    'Freemium permite registrar ingresos y emitir constancias internas no fiscales. Para registrar gastos se requiere Caja completa.',
                    style: TypographyTokens.bodySmall(t)
                        .copyWith(color: t.textSecondary),
                  ),
                ),
              ],
              const SizedBox(height: Spacing.lg),
              if (alcance != 'SALON')
                Container(
                  margin: const EdgeInsets.only(bottom: Spacing.md),
                  padding: const EdgeInsets.all(Spacing.md),
                  decoration: BoxDecoration(
                    color: t.surfaceLevel2,
                    borderRadius: BorderRadius.circular(Radii.sm),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.info_outline,
                        size: 15,
                        color: t.textSecondary,
                      ),
                      const SizedBox(width: Spacing.xs),
                      Expanded(
                        child: Text(
                          'Ves sólo los movimientos a tu nombre. La caja completa '
                          'del salón la administra el dueño o su equipo.',
                          style: TypographyTokens.bodySmall(t)
                              .copyWith(color: t.textSecondary, fontSize: 11),
                        ),
                      ),
                    ],
                  ),
                ),
              Text(
                'Movimientos',
                style: TypographyTokens.body(t)
                    .copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: Spacing.sm),
              if (_movimientos.isEmpty)
                Container(
                  padding: const EdgeInsets.all(Spacing.xl),
                  decoration: BoxDecoration(
                    color: t.surfaceLevel1,
                    borderRadius: BorderRadius.circular(Radii.md),
                    border: Border.all(color: t.borderSubtle),
                  ),
                  child: Column(
                    children: [
                      Icon(
                        Icons.receipt_long_outlined,
                        color: t.textSecondary,
                        size: 26,
                      ),
                      const SizedBox(height: Spacing.sm),
                      Text(
                        'Aún no hay movimientos en este periodo.',
                        textAlign: TextAlign.center,
                        style: TypographyTokens.bodySmall(t)
                            .copyWith(color: t.textSecondary),
                      ),
                    ],
                  ),
                )
              else
                ..._movimientos.map((m) => _MovimientoTile(movimiento: m)),
              const SizedBox(height: Spacing.lg),
              Text(
                'Las constancias de pago son comprobantes del salón. '
                'No son facturas electrónicas.',
                style: TypographyTokens.bodySmall(t)
                    .copyWith(color: t.textSecondary, fontSize: 10),
              ),
            ],
          ),
        ),
        if (puedeRegistrar)
          Positioned(
            right: Spacing.lg,
            bottom: Spacing.lg,
            child: FloatingActionButton.extended(
              onPressed: _abrirRegistro,
              backgroundColor: t.brandPrimary,
              foregroundColor: t.brandPrimaryOn,
              // El tema global define CircleBorder para los FAB; un FAB extendido
              // con texto necesita forma de píldora (óvalo) para que quepa.
              shape: const StadiumBorder(),
              icon: const Icon(Icons.add),
              label: const Text('Registrar'),
            ),
          ),
      ],
    );
  }
}

class _Kpi extends StatelessWidget {
  final String titulo;
  final String valor;
  final Color color;
  final String icono;

  const _Kpi({
    required this.titulo,
    required this.valor,
    required this.color,
    required this.icono,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(Spacing.md),
        decoration: BoxDecoration(
          color: t.surfaceLevel1,
          borderRadius: BorderRadius.circular(Radii.md),
          border: Border.all(color: t.borderSubtle),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                GlowIcon.resolve(icono, size: GlowIconSize.xs, color: color),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    titulo,
                    style: TypographyTokens.bodySmall(t)
                        .copyWith(color: t.textSecondary, fontSize: 10),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                valor,
                style: TypographyTokens.body(t).copyWith(
                  fontWeight: FontWeight.w700,
                  color: color,
                  fontSize: 14,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MovimientoTile extends StatelessWidget {
  final Map<String, dynamic> movimiento;
  const _MovimientoTile({required this.movimiento});

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final esIngreso = (movimiento['tipo'] ?? '') == 'INGRESO';
    final monto = (movimiento['monto'] as num?) ?? 0;
    final fecha =
        DateTime.tryParse('${movimiento['fecha_movimiento']}')?.toLocal();

    return Container(
      margin: const EdgeInsets.only(bottom: Spacing.sm),
      padding: const EdgeInsets.all(Spacing.md),
      decoration: BoxDecoration(
        color: t.surfaceLevel1,
        borderRadius: BorderRadius.circular(Radii.md),
        border: Border.all(color: t.borderSubtle),
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(7),
            decoration: BoxDecoration(
              color: (esIngreso
                      ? (t.status['success'] ?? t.textPrimary)
                      : (t.status['error'] ?? t.textPrimary))
                  .withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(Radii.round),
            ),
            child: Icon(
              esIngreso
                  ? Icons.arrow_downward_rounded
                  : Icons.arrow_upward_rounded,
              size: 15,
              color: esIngreso
                  ? (t.status['success'] ?? t.textPrimary)
                  : (t.status['error'] ?? t.textPrimary),
            ),
          ),
          const SizedBox(width: Spacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${movimiento['concepto'] ?? ''}',
                  style: TypographyTokens.bodySmall(
                    t,
                  ).copyWith(fontWeight: FontWeight.w600, color: t.textPrimary),
                ),
                Text(
                  [
                    if (movimiento['metodo_pago'] != null)
                      '${movimiento['metodo_pago']}',
                    if (fecha != null)
                      '${fecha.day.toString().padLeft(2, '0')}/'
                          '${fecha.month.toString().padLeft(2, '0')}',
                    if (movimiento['constancia_ref'] != null)
                      '${movimiento['constancia_ref']}',
                  ].join(' · '),
                  style: TypographyTokens.bodySmall(t)
                      .copyWith(color: t.textSecondary, fontSize: 10),
                ),
              ],
            ),
          ),
          Text(
            formatearCop(esIngreso ? monto : -monto, conSigno: true),
            style: TypographyTokens.bodySmall(t).copyWith(
              fontWeight: FontWeight.w700,
              color: esIngreso
                  ? (t.status['success'] ?? t.textPrimary)
                  : (t.status['error'] ?? t.textPrimary),
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

/// Formulario de registro. Sólo se abre si la API dijo `puede_registrar`.
class _FormularioMovimiento extends StatefulWidget {
  final int salonId;
  final bool soloConstancias;
  const _FormularioMovimiento({
    required this.salonId,
    required this.soloConstancias,
  });

  @override
  State<_FormularioMovimiento> createState() => _FormularioMovimientoState();
}

class _FormularioMovimientoState extends State<_FormularioMovimiento> {
  late final String _idempotencyKey =
      'caja-${widget.salonId}-${DateTime.now().microsecondsSinceEpoch}';
  static const _conceptos = [
    'SERVICIO',
    'PRODUCTO',
    'PROPINA',
    'ALQUILER',
    'COMISION',
    'INSUMO',
    'NOMINA',
    'OTRO',
  ];
  static const _metodos = [
    'EFECTIVO',
    'TARJETA',
    'TRANSFERENCIA',
    'NEQUI',
    'DAVIPLATA',
    'OTRO',
  ];

  String _tipo = 'INGRESO';
  String _concepto = 'SERVICIO';
  String _metodo = 'EFECTIVO';
  final _monto = TextEditingController();
  final _descripcion = TextEditingController();
  bool _enviando = false;
  String? _error;

  @override
  void dispose() {
    _monto.dispose();
    _descripcion.dispose();
    super.dispose();
  }

  Future<void> _guardar() async {
    final monto = num.tryParse(
      _monto.text.replaceAll('.', '').replaceAll(',', '.'),
    );
    if (monto == null || monto <= 0) {
      setState(() => _error = 'Escribe un monto mayor que cero.');
      return;
    }

    setState(() {
      _enviando = true;
      _error = null;
    });

    final res = await ApiService.post(
      '/api/salon/${widget.salonId}/caja/movimientos',
      {
        'tipo': _tipo,
        'concepto': _concepto,
        'monto': monto,
        'metodo_pago': _metodo,
        'idempotency_key': _idempotencyKey,
        if (_descripcion.text.trim().isNotEmpty)
          'descripcion': _descripcion.text.trim(),
      },
    );

    if (!mounted) return;
    if (res is Map && res['success'] == true) {
      Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _enviando = false;
      _error = (res is Map ? res['error']?.toString() : null) ??
          'No se pudo registrar el movimiento.';
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: Container(
        padding: const EdgeInsets.all(Spacing.xl),
        decoration: BoxDecoration(
          color: t.surfaceLevel1,
          borderRadius: const BorderRadius.vertical(
            top: Radius.circular(Radii.lg),
          ),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Registrar movimiento',
              style: TypographyTokens.h3(t).copyWith(fontSize: 16),
            ),
            const SizedBox(height: Spacing.md),
            if (widget.soloConstancias)
              Text(
                'Registrar ingreso para emitir una constancia interna no fiscal.',
                style: TypographyTokens.bodySmall(t)
                    .copyWith(color: t.textSecondary),
              )
            else
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'INGRESO', label: Text('Ingreso')),
                  ButtonSegment(value: 'GASTO', label: Text('Gasto')),
                ],
                selected: {_tipo},
                onSelectionChanged: (s) => setState(() => _tipo = s.first),
              ),
            const SizedBox(height: Spacing.md),
            TextField(
              controller: _monto,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: 'Monto (COP)',
                hintText: '150000',
              ),
            ),
            const SizedBox(height: Spacing.md),
            DropdownButtonFormField<String>(
              value: _concepto,
              decoration: const InputDecoration(labelText: 'Concepto'),
              items: _conceptos
                  .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                  .toList(),
              onChanged: (v) => setState(() => _concepto = v ?? _concepto),
            ),
            const SizedBox(height: Spacing.md),
            DropdownButtonFormField<String>(
              value: _metodo,
              decoration: const InputDecoration(labelText: 'Método de pago'),
              items: _metodos
                  .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                  .toList(),
              onChanged: (v) => setState(() => _metodo = v ?? _metodo),
            ),
            const SizedBox(height: Spacing.md),
            TextField(
              controller: _descripcion,
              decoration: const InputDecoration(
                labelText: 'Descripción (opcional)',
                hintText: 'Corte de cabello, cliente frecuente',
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: Spacing.sm),
              Text(
                _error!,
                style: TypographyTokens.bodySmall(t)
                    .copyWith(color: t.status['error'] ?? t.textPrimary),
              ),
            ],
            const SizedBox(height: Spacing.lg),
            SizedBox(
              width: double.infinity,
              height: 46,
              child: ElevatedButton(
                onPressed: _enviando ? null : _guardar,
                style: ElevatedButton.styleFrom(
                  backgroundColor: t.brandPrimary,
                  foregroundColor: t.brandPrimaryOn,
                  elevation: 0,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(Radii.round),
                  ),
                ),
                child: _enviando
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Text(
                        'Guardar',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
              ),
            ),
            const SizedBox(height: Spacing.sm),
            Text(
              'Se emitirá una constancia de pago con número propio del salón.',
              style: TypographyTokens.bodySmall(t)
                  .copyWith(color: t.textSecondary, fontSize: 10),
            ),
          ],
        ),
      ),
    );
  }
}

/// Diálogo para exportar los movimientos de caja de un rango de fechas a PDF:
/// servicio, fecha, hora, prestador, tipo (ingreso/egreso) y monto, más el
/// total general del rango.
class _ExportarPdfDialog extends StatefulWidget {
  final int salonId;
  const _ExportarPdfDialog({required this.salonId});

  @override
  State<_ExportarPdfDialog> createState() => _ExportarPdfDialogState();
}

class _ExportarPdfDialogState extends State<_ExportarPdfDialog> {
  late DateTime _desde;
  late DateTime _hasta;
  bool _generando = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final hoy = DateTime.now();
    _hasta = DateTime(hoy.year, hoy.month, hoy.day);
    _desde = DateTime(hoy.year, hoy.month, 1);
  }

  static String _ymd(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  static String _fechaCorta(DateTime d) =>
      '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}/${d.year}';

  static String _hora(DateTime d) =>
      '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

  static String _cop(num monto) {
    final negativo = monto < 0;
    final entero = monto.abs().round().toString();
    final buffer = StringBuffer();
    for (var i = 0; i < entero.length; i++) {
      if (i > 0 && (entero.length - i) % 3 == 0) buffer.write('.');
      buffer.write(entero[i]);
    }
    return '${negativo ? '-' : ''}\$${buffer.toString()}';
  }

  void _aplicarPreset(int preset) {
    final hoy = DateTime.now();
    final h = DateTime(hoy.year, hoy.month, hoy.day);
    setState(() {
      _error = null;
      switch (preset) {
        case 0: // Hoy
          _desde = h;
          _hasta = h;
          break;
        case 1: // Últimos 7 días
          _desde = h.subtract(const Duration(days: 6));
          _hasta = h;
          break;
        default: // Este mes
          _desde = DateTime(h.year, h.month, 1);
          _hasta = h;
      }
    });
  }

  Future<void> _elegirFecha({required bool esDesde}) async {
    final actual = esDesde ? _desde : _hasta;
    final picked = await showDatePicker(
      context: context,
      initialDate: actual,
      firstDate: DateTime(2019, 1, 1),
      lastDate: DateTime.now().add(const Duration(days: 366)),
    );
    if (picked == null) return;
    setState(() {
      _error = null;
      final d = DateTime(picked.year, picked.month, picked.day);
      if (esDesde) {
        _desde = d;
      } else {
        _hasta = d;
      }
    });
  }

  Future<List<Map<String, dynamic>>> _cargarMovimientos() async {
    final desdeQ = _ymd(_desde.subtract(const Duration(days: 1)));
    final hastaQ = _ymd(_hasta.add(const Duration(days: 1)));
    final todos = <Map<String, dynamic>>[];
    const limite = 200;
    var offset = 0;
    for (var page = 0; page < 50; page++) {
      final res = await ApiService.get(
        '/api/salon/${widget.salonId}/caja/movimientos'
        '?desde=$desdeQ&hasta=$hastaQ&limite=$limite&offset=$offset',
      );
      if (res is! Map || res['success'] != true) {
        throw Exception('No se pudieron leer los movimientos del rango.');
      }
      final items = ((res['items'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      todos.addAll(items);
      if (items.length < limite) break;
      offset += limite;
    }
    final inicio = DateTime(_desde.year, _desde.month, _desde.day);
    final fin = DateTime(_hasta.year, _hasta.month, _hasta.day, 23, 59, 59, 999);
    final filtrados = todos.where((m) {
      final dt = DateTime.tryParse((m['fecha_movimiento'] ?? '').toString())
          ?.toLocal();
      if (dt == null) return false;
      return !dt.isBefore(inicio) && !dt.isAfter(fin);
    }).toList();
    filtrados.sort((a, b) {
      final da = DateTime.tryParse((a['fecha_movimiento'] ?? '').toString());
      final db = DateTime.tryParse((b['fecha_movimiento'] ?? '').toString());
      if (da == null || db == null) return 0;
      return db.compareTo(da);
    });
    return filtrados;
  }

  Future<Map<int, String>> _cargarPrestadores() async {
    try {
      final res = await ApiService.get(
        '/api/salon/${widget.salonId}/workers/config',
      );
      if (res is Map && res['success'] == true && res['workers'] is List) {
        final mapa = <int, String>{};
        for (final w in (res['workers'] as List).whereType<Map>()) {
          final uid = (w['user_id'] as num?)?.toInt();
          if (uid != null) mapa[uid] = (w['nombre'] ?? 'Trabajador').toString();
        }
        return mapa;
      }
    } catch (_) {
      // Si el rol no puede ver la configuración de trabajadores, se muestra '-'.
    }
    return const <int, String>{};
  }

  Future<Uint8List> _construirPdf(
    List<Map<String, dynamic>> movs,
    Map<int, String> nombres,
  ) async {
    final doc = pw.Document();
    num ingresos = 0;
    num egresos = 0;

    final filas = <pw.TableRow>[];
    const estiloCelda = pw.TextStyle(fontSize: 8);
    const estiloCabecera = pw.TextStyle(
      fontSize: 8,
      fontWeight: pw.FontWeight.bold,
    );

    pw.Widget celda(String texto, {pw.TextStyle? estilo}) => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 3),
          child: pw.Text(texto, style: estilo ?? estiloCelda),
        );

    filas.add(pw.TableRow(
      decoration: pw.BoxDecoration(color: PdfColors.grey300),
      children: [
        celda('Fecha', estilo: estiloCabecera),
        celda('Hora', estilo: estiloCabecera),
        celda('Servicio', estilo: estiloCabecera),
        celda('Prestador', estilo: estiloCabecera),
        celda('Tipo', estilo: estiloCabecera),
        celda('Costo', estilo: estiloCabecera),
      ],
    ));

    for (final m in movs) {
      final monto = (m['monto'] is num)
          ? m['monto'] as num
          : num.tryParse('${m['monto']}') ?? 0;
      final esIngreso = '${m['tipo']}'.toUpperCase() == 'INGRESO';
      if (esIngreso) {
        ingresos += monto;
      } else {
        egresos += monto;
      }
      final dt = DateTime.tryParse((m['fecha_movimiento'] ?? '').toString())
          ?.toLocal();
      final descripcion = (m['descripcion'] ?? '').toString().trim();
      final concepto = (m['concepto'] ?? '').toString().trim();
      final servicio = descripcion.isNotEmpty ? descripcion : concepto;
      final personaId = (m['persona_id'] is num)
          ? (m['persona_id'] as num).toInt()
          : int.tryParse('${m['persona_id']}');
      final prestador = (personaId != null ? nombres[personaId] : null) ?? '-';

      filas.add(pw.TableRow(children: [
        celda(dt != null ? _fechaCorta(dt) : '-'),
        celda(dt != null ? _hora(dt) : '-'),
        celda(servicio.isNotEmpty ? servicio : '-'),
        celda(prestador),
        celda(esIngreso ? 'INGRESO' : 'EGRESO'),
        celda(_cop(monto)),
      ]));
    }

    final total = ingresos - egresos;

    doc.addPage(pw.MultiPage(
      pageFormat: PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(28),
      build: (context) => [
        pw.Text(
          'Reporte de caja',
          style: pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold),
        ),
        pw.SizedBox(height: 4),
        pw.Text(
          'Rango: ${_fechaCorta(_desde)} - ${_fechaCorta(_hasta)}',
          style: const pw.TextStyle(fontSize: 10),
        ),
        pw.Text(
          'Generado: ${_fechaCorta(DateTime.now())} ${_hora(DateTime.now())}',
          style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700),
        ),
        pw.SizedBox(height: 12),
        if (movs.isEmpty)
          pw.Text(
            'No hay movimientos en el rango seleccionado.',
            style: const pw.TextStyle(fontSize: 10),
          )
        else
          pw.Table(
            border: pw.TableBorder.all(color: PdfColors.grey400, width: 0.5),
            columnWidths: {
              0: const pw.FlexColumnWidth(1.1),
              1: const pw.FlexColumnWidth(0.8),
              2: const pw.FlexColumnWidth(3.4),
              3: const pw.FlexColumnWidth(1.8),
              4: const pw.FlexColumnWidth(1.1),
              5: const pw.FlexColumnWidth(1.3),
            },
            children: filas,
          ),
        pw.SizedBox(height: 14),
        pw.Container(
          alignment: pw.Alignment.centerRight,
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.end,
            children: [
              pw.Text('Total ingresos: ${_cop(ingresos)}',
                  style: const pw.TextStyle(fontSize: 10)),
              pw.Text('Total egresos: ${_cop(egresos)}',
                  style: const pw.TextStyle(fontSize: 10)),
              pw.SizedBox(height: 2),
              pw.Text(
                'TOTAL GENERAL: ${_cop(total)}',
                style: pw.TextStyle(fontSize: 12, fontWeight: pw.FontWeight.bold),
              ),
            ],
          ),
        ),
        pw.SizedBox(height: 4),
        pw.Text(
          '${movs.length} movimiento(s) en el rango.',
          style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700),
        ),
      ],
    ));

    return doc.save();
  }

  Future<void> _generar() async {
    if (_desde.isAfter(_hasta)) {
      setState(() => _error =
          'La fecha inicial no puede ser mayor que la fecha final.');
      return;
    }
    setState(() {
      _generando = true;
      _error = null;
    });
    try {
      final movs = await _cargarMovimientos();
      final nombres = await _cargarPrestadores();
      final bytes = await _construirPdf(movs, nombres);
      if (!mounted) return;
      setState(() => _generando = false);
      await Printing.layoutPdf(
        name: 'caja_${_ymd(_desde)}_${_ymd(_hasta)}.pdf',
        onLayout: (_) async => bytes,
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _generando = false;
        _error = 'No se pudo generar el PDF: ${mensajeHumano(e)}';
      });
    }
  }

  Widget _campoFecha(String label, DateTime valor, bool esDesde) {
    return OutlinedButton(
      style: OutlinedButton.styleFrom(
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
      ),
      onPressed: _generando ? null : () => _elegirFecha(esDesde: esDesde),
      child: Column(
        children: [
          Text(label, style: const TextStyle(fontSize: 10)),
          const SizedBox(height: 2),
          Text(
            _fechaCorta(valor),
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      title: const Text('Exportar caja a PDF'),
      content: SizedBox(
        width: 380,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Rango de fechas',
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                ActionChip(
                  label: const Text('Hoy', style: TextStyle(fontSize: 12)),
                  onPressed: _generando ? null : () => _aplicarPreset(0),
                ),
                ActionChip(
                  label: const Text('Últimos 7 días',
                      style: TextStyle(fontSize: 12)),
                  onPressed: _generando ? null : () => _aplicarPreset(1),
                ),
                ActionChip(
                  label: const Text('Este mes', style: TextStyle(fontSize: 12)),
                  onPressed: _generando ? null : () => _aplicarPreset(2),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(child: _campoFecha('Desde', _desde, true)),
                const SizedBox(width: 8),
                Expanded(child: _campoFecha('Hasta', _hasta, false)),
              ],
            ),
            const SizedBox(height: 8),
            const Text(
              'El PDF incluye servicio, fecha, hora, prestador, tipo '
              '(ingreso/egreso), costo y el total general del rango.',
              style: TextStyle(fontSize: 11),
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: const TextStyle(fontSize: 12, color: Colors.red),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _generando ? null : () => Navigator.pop(context),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: _generando ? null : _generar,
          style: FilledButton.styleFrom(
            backgroundColor: const Color(0xFF3A2E24),
            foregroundColor: Colors.white,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (_generando) ...[
                const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(width: 8),
              ],
              Text(_generando ? 'Generando…' : 'Generar PDF'),
            ],
          ),
        ),
      ],
    );
  }
}
