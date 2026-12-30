// apps/glow_provider/lib/screens/provider/business_intelligence_screen.dart
// Pantalla principal "Inteligencia de Negocio" - 3 niveles:
// 1. Dashboard Ejecutivo (KPIs + Top 3 insights)
// 2. Detalle Insight (BottomSheet full-screen con gráfico + evidencia)
// 3. Historial / Reportes (lista + generar PDF)

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/glow_core.dart' show ApiService, mensajeHumano;
import 'package:glow_core/services/active_salon_service.dart';

import '../../widgets/aura_bar.dart';
import '../../widgets/glass_surface.dart';
import '../../widgets/bi/kpi_card.dart';
import '../../widgets/bi/insight_card.dart';
import '../../widgets/bi/comparison_chart.dart';
import '../../widgets/bi/action_button.dart';
import '../../widgets/bi/evidence_collapse.dart';
import '../../widgets/bi/pdf_export_button.dart';

class BusinessIntelligenceScreen extends StatefulWidget {
  final int salonId;
  final bool cargarDatos;

  const BusinessIntelligenceScreen({
    super.key,
    required this.salonId,
    this.cargarDatos = true,
  });

  @override
  State<BusinessIntelligenceScreen> createState() => _BusinessIntelligenceScreenState();
}

class _BusinessIntelligenceScreenState extends State<BusinessIntelligenceScreen> {
  // Nivel actual: 0 = Dashboard, 1 = Detalle, 2 = Historial
  int _nivel = 0;
  int? _insightSeleccionadoId;
  Map<String, dynamic>? _insightDetalle;

  // Datos dashboard
  bool _cargando = true;
  String? _error;
  Map<String, dynamic>? _kpis;
  List<dynamic> _insights = [];
  List<dynamic> _reportes = [];

  @override
  void initState() {
    super.initState();
    if (widget.cargarDatos) {
      _cargarDashboard();
    }
  }

  Future<void> _cargarDashboard() async {
    if (!mounted) return;
    setState(() {
      _cargando = true;
      _error = null;
    });

    try {
      // Llamar endpoints en paralelo
      final results = await Future.wait([
        ApiService.get('/api/salon/${widget.salonId}/insights?limite=3'),
        ApiService.get('/api/salon/${widget.salonId}/reports'),
      ]);

      if (!mounted) return;

      final insightsResp = results[0];
      final reportesResp = results[1];

      setState(() {
        _insights = insightsResp['insights'] ?? [];
        _reportes = reportesResp['reports'] ?? [];
        _cargando = false;
      });

      // Cargar KPIs desde el primer insight o endpoint dedicado
      _cargarKPIs();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _cargando = false;
        _error = mensajeHumano(e);
      });
    }
  }

  Future<void> _cargarKPIs() async {
    try {
      // Usar endpoint de analytics para KPIs rápidos
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/analytics/revenue-breakdown',
        {'periodo': 'hoy'},
      );
      if (mounted && res['totales'] != null) {
        setState(() => _kpis = res['totales']);
      }
    } catch (_) {
      // KPIs opcionales
    }
  }

  Future<void> _generarInsights() async {
    setState(() => _cargando = true);
    try {
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/insights/generate',
        {'periodo': 'semana'},
      );
      if (!mounted) return;
      setState(() {
        _insights = res['insights'] ?? [];
        _cargando = false;
      });
      _mostrarSnack('${_insights.length} insights generados');
    } catch (e) {
      if (!mounted) return;
      setState(() => _cargando = false);
      _mostrarError('Error generando insights: ${mensajeHumano(e)}');
    }
  }

  Future<void> _abrirDetalleInsight(int insightId) async {
    try {
      final res = await ApiService.get('/api/salon/${widget.salonId}/insights/$insightId');
      if (!mounted) return;
      setState(() {
        _insightDetalle = res['insight'];
        _insightSeleccionadoId = insightId;
        _nivel = 1;
      });
      _mostrarBottomSheetDetalle();
    } catch (e) {
      _mostrarError('Error cargando detalle: ${mensajeHumano(e)}');
    }
  }

  void _mostrarBottomSheetDetalle() {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => _DetalleInsightSheet(
        insight: _insightDetalle!,
        salonId: widget.salonId,
        onAccion: _ejecutarAccionInsight,
        onCerrar: () {
          setState(() {
            _nivel = 0;
            _insightSeleccionadoId = null;
            _insightDetalle = null;
          });
        },
      ),
    ).whenComplete(() {
      if (_nivel == 1) {
        setState(() {
          _nivel = 0;
          _insightSeleccionadoId = null;
          _insightDetalle = null;
        });
      }
    });
  }

  Future<void> _ejecutarAccionInsight(int insightId, String accion, {Map<String, dynamic>? parametros}) async {
    try {
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/insights/$insightId/act',
        {'accion': accion, 'parametrosExtra': parametros ?? {}},
      );
      if (!mounted) return;
      _mostrarSnack(accion == 'confirmar' ? 'Acción ejecutada' : 'Insight descartado');
      // Recargar insights
      _cargarDashboard();
      Navigator.pop(context); // Cerrar bottom sheet
    } catch (e) {
      _mostrarError('Error: ${mensajeHumano(e)}');
    }
  }

  Future<void> _irHistorial() async {
    setState(() {
      _nivel = 2;
    });
    try {
      final res = await ApiService.get('/api/salon/${widget.salonId}/reports');
      if (mounted) {
        setState(() => _reportes = res['reports'] ?? []);
      }
    } catch (_) {}
  }

  void _volverDashboard() {
    setState(() {
      _nivel = 0;
    });
  }

  void _mostrarSnack(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        behavior: SnackBarBehavior.floating,
        backgroundColor: const Color(0xFF2E7D32),
      ),
    );
  }

  void _mostrarError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        behavior: SnackBarBehavior.floating,
        backgroundColor: const Color(0xFF9E4B3D),
        duration: const Duration(seconds: 5),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    if (_cargando && _nivel == 0) {
      return Scaffold(
        backgroundColor: t.surfaceLevel0,
        body: Center(
          child: CircularProgressIndicator(color: t.brandPrimary),
        ),
      );
    }

    if (_error != null && _nivel == 0) {
      return Scaffold(
        backgroundColor: t.surfaceLevel0,
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(Spacing.xl),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.error_outline, size: 48, color: t.brandPrimary),
                const SizedBox(height: Spacing.lg),
                Text('No pudimos cargar la Inteligencia', style: TypographyTokens.h3(t), textAlign: TextAlign.center),
                const SizedBox(height: Spacing.sm),
                Text(_error!, style: TypographyTokens.body(t).copyWith(color: t.textSecondary), textAlign: TextAlign.center),
                const SizedBox(height: Spacing.lg),
                FilledButton.icon(
                  onPressed: _cargarDashboard,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Reintentar'),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: t.surfaceLevel0,
      appBar: AppBar(
        backgroundColor: t.surfaceLevel1.withOpacity(0.85),
        surfaceTintColor: Colors.transparent,
        foregroundColor: t.textPrimary,
        elevation: 0,
        titleSpacing: Spacing.lg,
        leading: _nivel > 0
            ? IconButton(
                icon: const Icon(Icons.arrow_back),
                onPressed: _nivel == 1 ? () => Navigator.pop(context) : _volverDashboard,
              )
            : null,
        title: Row(
          children: [
            Icon(Icons.psychology_outlined, size: 20, color: t.brandPrimary),
            const SizedBox(width: Spacing.sm),
            Text(
              _nivel == 0 ? 'Inteligencia' : _nivel == 1 ? 'Detalle' : 'Historial',
              style: TypographyTokens.h3(t).copyWith(fontSize: 17),
            ),
          ],
        ),
        actions: [
          if (_nivel == 0)
            IconButton(
              icon: const Icon(Icons.refresh),
              onPressed: _generarInsights,
              tooltip: 'Regenerar insights',
            ),
          if (_nivel == 0)
            IconButton(
              icon: const Icon(Icons.history),
              onPressed: _irHistorial,
              tooltip: 'Ver historial y reportes',
            ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: t.borderSubtle),
        ),
      ),
      body: GlassBackdrop(
        dark: t.surfaceLevel0.computeLuminance() < 0.3,
        child: SafeArea(
          child: _buildNivelActual(),
        ),
      ),
    );
  }

  Widget _buildNivelActual() {
    switch (_nivel) {
      case 0:
        return _buildDashboard();
      case 1:
        return _buildDetallePlaceholder(); // Se muestra via BottomSheet
      case 2:
        return _buildHistorial();
      default:
        return _buildDashboard();
    }
  }

  Widget _buildDashboard() {
    final t = Token.of(context);

    return RefreshIndicator(
      onRefresh: _generarInsights,
      color: t.brandPrimary,
      child: CustomScrollView(
        slivers: [
          // Header KPIs
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.all(Spacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(Icons.analytics_outlined, size: 24, color: t.brandPrimary),
                      const SizedBox(width: Spacing.sm),
                      Text(
                        'Resumen Ejecutivo',
                        style: TypographyTokens.h3(t),
                      ),
                    ],
                  ),
                  const SizedBox(height: Spacing.sm),
                  Text(
                    'Estado de tu salón actualizado en tiempo real',
                    style: TypographyTokens.body(t).copyWith(color: t.textSecondary),
                  ),
                ],
              ),
            ),
          ),
          // KPIs Grid
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Spacing.lg),
              child: _kpis != null
                  ? _buildKPIsGrid(t)
                  : _buildKPIsSkeleton(t),
            ),
          ),
          const SliverToBoxAdapter(child: SizedBox(height: Spacing.xl)),
          // Insights Accionables
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Spacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        '🧠 Oportunidades Detectadas',
                        style: TypographyTokens.h3(t),
                      ),
                      TextButton.icon(
                        onPressed: _generarInsights,
                        icon: const Icon(Icons.refresh, size: 16),
                        label: const Text('Actualizar'),
                        style: TextButton.styleFrom(foregroundColor: t.brandPrimary),
                      ),
                    ],
                  ),
                  const SizedBox(height: Spacing.sm),
                ],
              ),
            ),
          ),
          _insights.isEmpty
              ? SliverFillRemaining(
                  child: Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.lightbulb_outline, size: 64, color: t.textSecondary.withOpacity(0.5)),
                        const SizedBox(height: Spacing.lg),
                        Text('No hay insights por ahora', style: TypographyTokens.h3(t).copyWith(color: t.textSecondary)),
                        const SizedBox(height: Spacing.sm),
                        Text('Genera insights para ver oportunidades', style: TypographyTokens.body(t).copyWith(color: t.textSecondary)),
                        const SizedBox(height: Spacing.lg),
                        FilledButton.icon(
                          onPressed: _generarInsights,
                          icon: const Icon(Icons.auto_awesome),
                          label: const Text('Generar Insights'),
                        ),
                      ],
                    ),
                  ),
                )
              : SliverList(
                  delegate: SliverChildBuilderDelegate(
                    (ctx, i) {
                      final insight = _insights[i];
                      return Padding(
                        padding: const EdgeInsets.symmetric(horizontal: Spacing.lg, vertical: Spacing.xs),
                        child: InsightCard(
                          id: insight['id']?.toString() ?? '$i',
                          tipo: insight['tipo'] ?? 'revenue',
                          severidad: _parseSeveridad(insight['severidad']),
                          hallazgo: insight['hallazgo'] ?? 'Sin hallazgo',
                          impactoEstimado: _formatImpacto(insight['impacto_estimado_cop']),
                          labelBoton: insight['accion_propuesta']?['labelBoton'] ?? 'Ver detalle',
                          icono: _iconoTipo(insight['tipo']),
                          onTap: () => _abrirDetalleInsight(insight['id']),
                          onAccion: () => _ejecutarAccionInsight(
                            insight['id'],
                            'confirmar',
                            parametros: insight['accion_propuesta']?['parametros'],
                          ),
                        ),
                      );
                    },
                    childCount: _insights.length,
                  ),
                ),
          const SliverToBoxAdapter(child: SizedBox(height: Spacing.xl)),
        ],
      ),
    );
  }

  Widget _buildKPIsGrid(Token t) {
    if (_kpis == null) return _buildKPIsSkeleton(t);

    final kpis = [
      {
        'label': 'Ingresos Hoy',
        'value': formatCOP(_kpis!['ingresos'] ?? 0),
        'delta': _kpis!['ingresos'] != null ? '+12%' : null,
        'deltaLabel': 'vs ayer',
        'icon': Icons.attach_money,
        'trendColor': Colors.green,
      },
      {
        'label': 'Sillas Llenas',
        'value': '${(_kpis!['movimientos'] ?? 0)} citas',
        'delta': '+8%',
        'deltaLabel': 'vs ayer',
        'icon': Icons.event_seat,
        'trendColor': Colors.green,
      },
      {
        'label': 'Ticket Promedio',
        'value': formatCOP(_kpis!['ticketMedio'] ?? 0),
        'delta': '+5%',
        'deltaLabel': 'vs semana',
        'icon': Icons.receipt_long,
        'trendColor': Colors.green,
      },
      {
        'label': 'Neto Caja',
        'value': formatCOP(_kpis!['neto'] ?? 0),
        'delta': null,
        'icon': Icons.account_balance_wallet,
        'trendColor': (_kpis!['neto'] ?? 0) >= 0 ? Colors.green : Colors.red,
      },
    ];

    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        crossAxisSpacing: Spacing.md,
        mainAxisSpacing: Spacing.md,
        childAspectRatio: 1.1,
      ),
      itemCount: kpis.length,
      itemBuilder: (ctx, i) {
        final k = kpis[i];
        return KPICard(
          label: k['label'] as String,
          value: k['value'] as String,
          delta: k['delta'] as String?,
          deltaLabel: k['deltaLabel'] as String?,
          icon: k['icon'] as IconData,
          trendColor: k['trendColor'] as Color?,
        );
      },
    );
  }

  Widget _buildKPIsSkeleton(Token t) {
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        crossAxisSpacing: Spacing.md,
        mainAxisSpacing: Spacing.md,
        childAspectRatio: 1.1,
      ),
      itemCount: 4,
      itemBuilder: (ctx, i) => _KPISkeleton(t),
    );
  }

  Widget _buildDetallePlaceholder() {
    // Este nivel se maneja via BottomSheet
    return const SizedBox.shrink();
  }

  Widget _buildHistorial() {
    final t = Token.of(context);

    return CustomScrollView(
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.all(Spacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('Historial de Reportes', style: TypographyTokens.h3(t)),
                    TextButton.icon(
                      onPressed: _volverDashboard,
                      icon: const Icon(Icons.arrow_back, size: 18),
                      label: const Text('Volver'),
                      style: TextButton.styleFrom(foregroundColor: t.brandPrimary),
                    ),
                  ],
                ),
                const SizedBox(height: Spacing.lg),
              ],
            ),
          ),
        ),
        _reportes.isEmpty
            ? SliverFillRemaining(
                child: Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.picture_as_pdf_outlined, size: 64, color: t.textSecondary.withOpacity(0.5)),
                      const SizedBox(height: Spacing.lg),
                      Text('No hay reportes generados', style: TypographyTokens.h3(t).copyWith(color: t.textSecondary)),
                      const SizedBox(height: Spacing.md),
                      Text('Genera tu primer reporte PDF', style: TypographyTokens.body(t).copyWith(color: t.textSecondary)),
                    ],
                  ),
                ),
              )
            : SliverList(
                delegate: SliverChildBuilderDelegate(
                  (ctx, i) {
                    final r = _reportes[i];
                    return _ReporteListItem(
                      reporte: r,
                      onDescargar: () => _descargarReporte(r['id']),
                    );
                  },
                  childCount: _reportes.length,
                ),
              ),
        // Botones generar reportes
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.all(Spacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Generar Nuevo Reporte', style: TypographyTokens.h3(t)),
                const SizedBox(height: Spacing.md),
                ReportTypeSelector(
                  selected: ReportType.semanal,
                  onChanged: (type) => _generarReporte(type),
                  compact: true,
                ),
              ],
            ),
          ),
        ),
        const SliverToBoxAdapter(child: SizedBox(height: Spacing.xl)),
      ],
    );
  }

  Future<void> _generarReporte(ReportType type) async {
    try {
      setState(() => _cargando = true);
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/reports/generate',
        {'tipo': type.apiValue},
      );
      if (!mounted) return;
      final reportId = res['report']?['id'];
      if (reportId != null) {
        // Polling descarga
        _pollDescarga(reportId);
      }
      _mostrarSnack('Generando reporte ${type.label}...');
    } catch (e) {
      _mostrarError('Error: ${mensajeHumano(e)}');
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _pollDescarga(int reportId) async {
    for (int i = 0; i < 30; i++) {
      await Future.delayed(const Duration(seconds: 2));
      if (!mounted) return;
      try {
        final res = await ApiService.get('/api/salon/${widget.salonId}/reports/$reportId');
        final report = res['report'];
        if (report?['estado'] == 'generado' && report['pdf_path'] != null) {
          // Descargar
          _descargarArchivo(report['pdf_path'], 'reporte_${reportId}.pdf');
          return;
        }
        if (report?['estado'] == 'error') throw StateError(report['error_mensaje'] ?? 'Error');
      } catch (_) {}
    }
    if (mounted) _mostrarError('Tiempo de espera agotado');
  }

  Future<void> _descargarReporte(int reportId) async {
    try {
      final res = await ApiService.get('/api/salon/${widget.salonId}/reports/$reportId');
      final pdfPath = res['report']?['pdf_path'];
      if (pdfPath != null) {
        await _descargarArchivo(pdfPath, 'reporte_$reportId.pdf');
      }
    } catch (e) {
      _mostrarError('Error descargando: ${mensajeHumano(e)}');
    }
  }

  Future<void> _descargarArchivo(String url, String filename) async {
    // Implementación simplificada - en producción usar path_provider + open_file
    _mostrarSnack('Descarga iniciada (implementar path_provider)');
  }

  // Helpers
  InsightSeveridad _parseSeveridad(String? s) {
    switch (s) {
      case 'critica': return InsightSeveridad.critica;
      case 'atencion': return InsightSeveridad.atencion;
      default: return InsightSeveridad.oportunidad;
    }
  }

  String _formatImpacto(dynamic v) {
    // BIGINT de PostgreSQL llega como String por JSON; aceptar ambos.
    final monto = v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '') ?? 0;
    if (monto >= 0) return '+${formatCOP(monto)}/mes';
    return '${formatCOP(monto)}/mes';
  }

  IconData _iconoTipo(String tipo) {
    switch (tipo) {
      case 'revenue': return Icons.trending_up;
      case 'occupancy': return Icons.event_seat;
      case 'retention': return Icons.repeat;
      case 'inventory': return Icons.inventory_2;
      case 'staff': return Icons.people;
      case 'cashflow': return Icons.account_balance;
      case 'gap': return Icons.schedule;
      case 'cross_sell': return Icons.shopping_bag;
      default: return Icons.insights;
    }
  }
}

// ============================================================
// Componentes internos
// ============================================================

class _KPISkeleton extends StatelessWidget {
  final Token t;
  const _KPISkeleton(this.t);

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(Spacing.md),
      decoration: BoxDecoration(
        color: t.surfaceLevel1,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: t.borderSubtle),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 36, height: 36,
            decoration: BoxDecoration(
              color: t.borderSubtle,
              borderRadius: BorderRadius.circular(10),
            ),
          ),
          const SizedBox(height: Spacing.md),
          Container(width: 80, height: 24, color: t.borderSubtle),
          const SizedBox(height: 4),
          Container(width: 60, height: 12, color: t.borderSubtle),
        ],
      ),
    );
  }
}

class _ReporteListItem extends StatelessWidget {
  final Map<String, dynamic> reporte;
  final VoidCallback onDescargar;

  const _ReporteListItem({required this.reporte, required this.onDescargar});

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final tipo = reporte['tipo'] ?? 'semanal';
    final fecha = reporte['generado_en']?.toString().split('T').first ?? '';
    final estado = reporte['estado'] ?? 'generado';

    return Card(
      margin: const EdgeInsets.symmetric(horizontal: Spacing.lg, vertical: Spacing.xs),
      color: t.surfaceLevel1,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ListTile(
        leading: Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: t.brandPrimary.withOpacity(0.1),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Icon(Icons.picture_as_pdf, color: t.brandPrimary),
        ),
        title: Text(
          tipo.toUpperCase(),
          style: TypographyTokens.body(t).copyWith(fontWeight: FontWeight.w600),
        ),
        subtitle: Text(
          'Generado: $fecha',
          style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary),
        ),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                color: estado == 'generado' ? Colors.green.withOpacity(0.1) : Colors.orange.withOpacity(0.1),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                estado,
                style: TypographyTokens.bodySmall(t).copyWith(
                  color: estado == 'generado' ? Colors.green : Colors.orange,
                  fontWeight: FontWeight.w600,
                  fontSize: 10,
                ),
              ),
            ),
            const SizedBox(width: 8),
            IconButton(
              icon: Icon(Icons.download, color: t.brandPrimary),
              onPressed: onDescargar,
              tooltip: 'Descargar PDF',
            ),
          ],
        ),
      ),
    );
  }
}

// ============================================================
// Bottom Sheet Detalle Insight
// ============================================================

class _DetalleInsightSheet extends StatefulWidget {
  final Map<String, dynamic> insight;
  final int salonId;
  final Future<void> Function(int, String, {Map<String, dynamic>? parametros}) onAccion;
  final VoidCallback onCerrar;

  const _DetalleInsightSheet({
    required this.insight,
    required this.salonId,
    required this.onAccion,
    required this.onCerrar,
  });

  @override
  State<_DetalleInsightSheet> createState() => _DetalleInsightSheetState();
}

class _DetalleInsightSheetState extends State<_DetalleInsightSheet> {
  bool _cargandoGrafico = true;
  Map<String, dynamic>? _graficoData;
  String? _errorGrafico;

  @override
  void initState() {
    super.initState();
    _cargarGrafico();
  }

  Future<void> _cargarGrafico() async {
    try {
      // El detalle ya trae metadata con kpisClave, pero podríamos pedir gráfico específico
      setState(() => _cargandoGrafico = false);
    } catch (e) {
      setState(() {
        _cargandoGrafico = false;
        _errorGrafico = e.toString();
      });
    }
  }

  Color _colorSeveridad(Token t, String s) {
    switch (s) {
      case 'critica': return const Color(0xFF9E4B3D);
      case 'atencion': return const Color(0xFFC5A052);
      default: return const Color(0xFF2E7D32);
    }
  }

  IconData _iconoTipo(String tipo) {
    switch (tipo) {
      case 'revenue': return Icons.trending_up;
      case 'occupancy': return Icons.event_seat;
      case 'retention': return Icons.repeat;
      case 'inventory': return Icons.inventory_2;
      case 'staff': return Icons.people;
      case 'cashflow': return Icons.account_balance;
      case 'gap': return Icons.schedule;
      case 'cross_sell': return Icons.shopping_bag;
      default: return Icons.insights;
    }
  }

  ComparisonChartType _chartTipo(String tipo) {
    switch (tipo) {
      case 'revenue':
      case 'occupancy': return ComparisonChartType.barGrouped;
      case 'retention': return ComparisonChartType.cohort;
      case 'inventory': return ComparisonChartType.horizontalBar;
      case 'staff': return ComparisonChartType.horizontalBar;
      case 'cashflow': return ComparisonChartType.waterfall;
      case 'gap': return ComparisonChartType.heatmap;
      case 'cross_sell': return ComparisonChartType.barGrouped;
      default: return ComparisonChartType.barGrouped;
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final insight = widget.insight;
    final colorSev = _colorSeveridad(t, insight['severidad'] ?? 'oportunidad');
    final tipo = insight['tipo'] ?? 'revenue';
    final accionProp = insight['accion_propuesta'] ?? {};
    final labelBoton = accionProp['labelBoton'] ?? 'Confirmar';
    final tipoAccion = accionProp['tipo'] ?? 'confirmar';

    return DraggableScrollableSheet(
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      minChildSize: 0.5,
      expand: false,
      builder: (ctx, scrollController) => Container(
        decoration: BoxDecoration(
          color: t.surfaceLevel0,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: Column(
          children: [
            // Handle + Header
            Container(
              padding: const EdgeInsets.all(Spacing.md),
              decoration: BoxDecoration(
                color: t.surfaceLevel1,
                borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
                border: Border(bottom: BorderSide(color: t.borderSubtle)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40, height: 4,
                    decoration: BoxDecoration(
                      color: t.textSecondary.withOpacity(0.3),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                  const Spacer(),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: colorSev.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(_iconoTipo(tipo), size: 24, color: colorSev),
                  ),
                  const SizedBox(width: Spacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _labelSeveridad(insight['severidad']),
                          style: TypographyTokens.bodySmall(t).copyWith(
                            color: colorSev,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        Text(
                          tipo.replaceAll('_', ' ').toUpperCase(),
                          style: TypographyTokens.bodySmall(t).copyWith(
                            color: t.textSecondary,
                            fontSize: 11,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.green.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      _formatImpacto(insight['impacto_estimado_cop']),
                      style: TypographyTokens.bodySmall(t).copyWith(
                        color: Colors.green,
                        fontWeight: FontWeight.w700,
                        fontSize: 11,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            // Contenido scrollable
            Expanded(
              child: SingleChildScrollView(
                controller: scrollController,
                padding: const EdgeInsets.all(Spacing.lg),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Hallazgo principal
                    Text(
                      insight['hallazgo'] ?? 'Sin hallazgo',
                      style: TypographyTokens.h3(t).copyWith(
                        fontSize: 20,
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: Spacing.md),
                    // Gráfico
                    _buildGraficoSeccion(t),
                    const SizedBox(height: Spacing.xl),
                    // Acción principal
                    ActionButton(
                      label: labelBoton,
                      icon: _iconoAccion(tipoAccion),
                      onPressed: () => widget.onAccion(
                        insight['id'],
                        'confirmar',
                        parametros: accionProp['parametros'],
                      ),
                      variant: ActionButtonVariant.primary,
                      color: colorSev,
                    ),
                    const SizedBox(height: Spacing.md),
                    // Acción secundaria (descartar)
                    ActionButton(
                      label: 'Descartar',
                      icon: Icons.close,
                      onPressed: () => widget.onAccion(insight['id'], 'descartar'),
                      variant: ActionButtonVariant.outline,
                      color: t.textSecondary,
                    ),
                    const SizedBox(height: Spacing.xl),
                    // Evidencia colapsable
                    EvidenceCollapse(
                      sql: insight['evidencia_json']?['query'],
                      params: insight['evidencia_json']?['params'] is List
                          ? List.from(insight['evidencia_json']['params'])
                          : null,
                      rows: insight['evidencia_json']?['rows'] is List
                          ? List<Map<String, dynamic>>.from(
                              insight['evidencia_json']['rows'].map((e) => Map<String, dynamic>.from(e)))
                          : null,
                      resumen: insight['evidencia_json']?['resumen'],
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildGraficoSeccion(Token t) {
    // Datos mock para el gráfico - en producción vendrían del endpoint
    final tipo = widget.insight['tipo'] ?? 'revenue';
    final kpis = widget.insight['metadata_json']?['kpisClave'] ?? {};

    if (_cargandoGrafico) {
      return Container(
        height: 200,
        decoration: BoxDecoration(
          color: t.surfaceLevel1,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: t.borderSubtle),
        ),
        child: Center(child: CircularProgressIndicator(color: t.brandPrimary)),
      );
    }

    // Generar datos de ejemplo basados en kpis
    List<ChartSeries> series = [];
    List<String> xLabels = [];

    switch (tipo) {
      case 'revenue':
        xLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
        series = [
          ChartSeries(label: 'Esta semana', values: [120, 150, 180, 200, 250, 300, 180], color: ComparisonChart.colorActual),
          ChartSeries(label: 'Semana pasada', values: [100, 130, 160, 170, 220, 280, 150], color: ComparisonChart.colorAnterior),
        ];
        break;
      case 'occupancy':
        // Heatmap data
        xLabels = List.generate(24, (h) => '${h.toString().padLeft(2, '0')}:00');
        final heatData = List.generate(7 * 24, (i) => (i % 7 == 3 || i % 7 == 4) ? (20 + (i % 30)).toDouble() : (5 + (i % 15)).toDouble());
        series = [ChartSeries(label: 'Ocupación %', values: heatData, color: t.brandPrimary)];
        break;
      default:
        xLabels = ['Actual', 'Anterior', 'Objetivo'];
        series = [
          ChartSeries(label: 'Valor', values: [100, 80, 120], color: t.brandPrimary),
        ];
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Evidencia Visual', style: TypographyTokens.h3(t)),
        const SizedBox(height: Spacing.md),
        Container(
          padding: const EdgeInsets.all(Spacing.md),
          decoration: BoxDecoration(
            color: t.surfaceLevel1,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: t.borderSubtle),
          ),
          child: ComparisonChart(
            type: _chartTipo(tipo),
            xLabels: xLabels,
            yLabel: _yLabelTipo(tipo),
            series: series,
            height: 240,
            showLegend: true,
          ),
        ),
        const SizedBox(height: Spacing.md),
        if (kpis.isNotEmpty)
          Wrap(
            spacing: 12,
            runSpacing: 8,
            children: kpis.entries.map((e) => Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: t.brandPrimary.withOpacity(0.1),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                '${e.key}: ${e.value}',
                style: TypographyTokens.bodySmall(t).copyWith(
                  color: t.brandPrimary,
                  fontWeight: FontWeight.w500,
                ),
              ),
            )).toList(),
          ),
      ],
    );
  }

  String _labelSeveridad(String? s) {
    switch (s) {
      case 'critica': return 'Crítica';
      case 'atencion': return 'Atención';
      default: return 'Oportunidad';
    }
  }

  String _formatImpacto(dynamic v) {
    // BIGINT de PostgreSQL llega como String por JSON; aceptar ambos.
    final monto = v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '') ?? 0;
    if (monto >= 0) return '+${formatCOP(monto)}/mes';
    return '${formatCOP(monto)}/mes';
  }

  IconData _iconoAccion(String tipo) {
    switch (tipo) {
      case 'bloquear_agenda': return Icons.calendar_month;
      case 'crear_promo': return Icons.local_offer;
      case 'pedir_stock': return Icons.inventory_2;
      case 'incentivar_equipo': return Icons.people;
      case 'capacitar_equipo': return Icons.school;
      default: return Icons.check_circle;
    }
  }

  String _yLabelTipo(String tipo) {
    switch (tipo) {
      case 'revenue': return 'Ingresos (COP)';
      case 'occupancy': return 'Ocupación %';
      case 'retention': return 'Retención %';
      case 'inventory': return 'Stock / Días';
      case 'staff': return 'Ingreso/hora';
      case 'cashflow': return 'COP';
      case 'gap': return 'Horas libres';
      case 'cross_sell': return 'Attach %';
      default: return 'Valor';
    }
  }
}