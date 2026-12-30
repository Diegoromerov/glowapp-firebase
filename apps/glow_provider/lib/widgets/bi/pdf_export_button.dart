// apps/glow_provider/lib/widgets/bi/pdf_export_button.dart
// Botón para generar y descargar reportes PDF

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/glow_core.dart' show ApiService, mensajeHumano;

import 'file_download.dart';

/// Tipo de reporte disponible
enum ReportType {
  diario('diario', 'Diario', Icons.today, 'Reporte de hoy'),
  semanal('semanal', 'Semanal', Icons.date_range, 'Resumen de la semana'),
  mensual('mensual', 'Mensual', Icons.calendar_month, 'Análisis del mes'),
  personalizado('personalizado', 'Personalizado', Icons.tune, 'Rango a elección');

  final String apiValue;
  final String label;
  final IconData icon;
  final String descripcion;

  const ReportType(this.apiValue, this.label, this.icon, this.descripcion);
}

/// Botón para generar y descargar reportes PDF
class PDFExportButton extends StatefulWidget {
  final int salonId;
  final ReportType reportType;
  final DateTime? desde;
  final DateTime? hasta;
  final VoidCallback? onGenerated;
  final VoidCallback? onError;

  const PDFExportButton({
    super.key,
    required this.salonId,
    required this.reportType,
    this.desde,
    this.hasta,
    this.onGenerated,
    this.onError,
  });

  @override
  State<PDFExportButton> createState() => _PDFExportButtonState();
}

class _PDFExportButtonState extends State<PDFExportButton> {
  bool _generando = false;
  String? _progreso;

  Future<void> _generarYDescargar() async {
    setState(() {
      _generando = true;
      _progreso = 'Preparando reporte...';
    });

    try {
      // 1. Solicitar generación al backend
      final response = await ApiService.post(
        '/api/salon/${widget.salonId}/reports/generate',
        {
          'tipo': widget.reportType.apiValue,
          if (widget.desde != null) 'desde': widget.desde!.toIso8601String().split('T').first,
          if (widget.hasta != null) 'hasta': widget.hasta!.toIso8601String().split('T').first,
        },
      );

      if (!mounted) return;

      final reportId = response['report']?['id'] ?? response['reportId'];
      if (reportId == null) {
        throw StateError('No se recibió ID de reporte');
      }

      setState(() => _progreso = 'Generando PDF...');

      // 2. Polling hasta que esté listo
      String? pdfPath;
      for (int i = 0; i < 30; i++) {
        await Future.delayed(const Duration(seconds: 2));
        if (!mounted) return;

        setState(() => _progreso = 'Procesando... ${i * 2}s');

        final statusResponse = await ApiService.get(
          '/api/salon/${widget.salonId}/reports/$reportId',
        );

        final report = statusResponse['report'];
        if (report?['estado'] == 'generado' && report['pdf_path'] != null) {
          pdfPath = report['pdf_path'];
          break;
        }
        if (report?['estado'] == 'error') {
          throw StateError(report['error_mensaje'] ?? 'Error generando PDF');
        }
      }

      if (!mounted) return;

      if (pdfPath == null) {
        throw StateError('Tiempo de espera agotado');
      }

      setState(() => _progreso = 'Descargando...');

      // 3. Descargar PDF
      final downloadUrl = '/api/salon/${widget.salonId}/reports/$reportId/download';
      await _descargarArchivo(downloadUrl, 'reporte_${widget.reportType.label}_${DateTime.now().toIso8601String().split('T').first}.pdf');

      if (!mounted) return;

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Row(
            children: [
              const Icon(Icons.check_circle, color: Colors.white),
              const SizedBox(width: 8),
              Text('Reporte ${widget.reportType.label} descargado'),
            ],
          ),
          backgroundColor: const Color(0xFF2E7D32),
          behavior: SnackBarBehavior.floating,
        ),
      );

      widget.onGenerated?.call();
    } catch (e) {
      if (!mounted) return;
      final msg = mensajeHumano(e);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Row(
            children: [
              const Icon(Icons.error, color: Colors.white),
              const SizedBox(width: 8),
              Expanded(child: Text('Error: $msg')),
            ],
          ),
          backgroundColor: const Color(0xFF9E4B3D),
          behavior: SnackBarBehavior.floating,
          duration: const Duration(seconds: 5),
        ),
      );
      widget.onError?.call();
    } finally {
      if (mounted) {
        setState(() {
          _generando = false;
          _progreso = null;
        });
      }
    }
  }

  Future<void> _descargarArchivo(String url, String filename) async {
    // Descarga autenticada de bytes y dispara la descarga/guardado real
    final bytes = await ApiService.getBytes(url);
    await triggerFileDownload(bytes, filename);
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Botón principal
        FilledButton.icon(
          onPressed: _generando ? null : _generarYDescargar,
          icon: _generando
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                )
              : Icon(widget.reportType.icon, size: 20),
          label: Text(
            _generando ? (_progreso ?? 'Generando...') : 'Generar ${widget.reportType.label}',
            style: TypographyTokens.body(t).copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
          style: FilledButton.styleFrom(
            backgroundColor: t.brandPrimary,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        if (!_generando) ...[
          const SizedBox(height: Spacing.xs),
          Text(
            widget.reportType.descripcion,
            style: TypographyTokens.bodySmall(t).copyWith(
              color: t.textSecondary,
              fontSize: 11,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ],
    );
  }
}

/// Selector de tipo de reporte con botones
class ReportTypeSelector extends StatelessWidget {
  final ReportType selected;
  final ValueChanged<ReportType> onChanged;
  final bool compact;

  const ReportTypeSelector({
    super.key,
    required this.selected,
    required this.onChanged,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final types = ReportType.values;

    if (compact) {
      return Wrap(
        spacing: 8,
        runSpacing: 8,
        children: types.map((type) => ChoiceChip(
          label: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(type.icon, size: 16),
              const SizedBox(width: 6),
              Text(type.label),
            ],
          ),
          selected: selected == type,
          onSelected: (_) => onChanged(type),
          selectedColor: t.brandPrimary.withOpacity(0.2),
          labelStyle: TypographyTokens.bodySmall(t).copyWith(
            color: selected == type ? t.brandPrimary : t.textSecondary,
            fontWeight: selected == type ? FontWeight.w600 : FontWeight.normal,
          ),
          avatar: selected == type ? Icon(type.icon, size: 16, color: t.brandPrimary) : null,
        )).toList(),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: types.map((type) => Container(
        margin: const EdgeInsets.only(bottom: 8),
        child: Material(
          color: selected == type ? t.brandPrimary.withOpacity(0.1) : t.surfaceLevel1,
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            onTap: () => onChanged(type),
            borderRadius: BorderRadius.circular(12),
            child: Container(
              padding: const EdgeInsets.all(Spacing.md),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: selected == type ? t.brandPrimary : t.borderSubtle,
                  width: selected == type ? 2 : 1,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: selected == type ? t.brandPrimary : t.brandPrimary.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Icon(
                      type.icon,
                      size: 20,
                      color: selected == type ? Colors.white : t.brandPrimary,
                    ),
                  ),
                  const SizedBox(width: Spacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          type.label,
                          style: TypographyTokens.body(t).copyWith(
                            fontWeight: FontWeight.w600,
                            color: selected == type ? t.brandPrimary : t.textPrimary,
                          ),
                        ),
                        Text(
                          type.descripcion,
                          style: TypographyTokens.bodySmall(t).copyWith(
                            color: t.textSecondary,
                            fontSize: 11,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (selected == type)
                    Icon(Icons.check_circle, color: t.brandPrimary, size: 24),
                ],
              ),
            ),
          ),
        ),
      )).toList(),
    );
  }
}

/// Solicitud de reporte: tipo + rango de fechas opcional
class ReportRequest {
  final ReportType tipo;
  final DateTime? desde;
  final DateTime? hasta;

  const ReportRequest({required this.tipo, this.desde, this.hasta});

  String? get desdeYmd => desde == null
      ? null
      : '${desde!.year.toString().padLeft(4, '0')}-${desde!.month.toString().padLeft(2, '0')}-${desde!.day.toString().padLeft(2, '0')}';
  String? get hastaYmd => hasta == null
      ? null
      : '${hasta!.year.toString().padLeft(4, '0')}-${hasta!.month.toString().padLeft(2, '0')}-${hasta!.day.toString().padLeft(2, '0')}';
}

/// Dialog para generar reporte personalizado
Future<ReportRequest?> showReportGeneratorDialog(
  BuildContext context, {
  required int salonId,
  ReportType initialType = ReportType.semanal,
}) async {
  final t = Token.of(context);
  ReportType selected = initialType;
  DateTime? desde;
  DateTime? hasta;

  return showDialog<ReportRequest>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        title: const Row(
          children: [
            Icon(Icons.picture_as_pdf, size: 24, color: Color(0xFF1F1A15)),
            SizedBox(width: 8),
            Expanded(child: Text('Generar Reporte PDF')),
          ],
        ),
        content: SizedBox(
          width: 360,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ReportTypeSelector(
                selected: selected,
                onChanged: (type) => setState(() => selected = type),
                compact: true,
              ),
              const SizedBox(height: Spacing.md),
              if (selected == ReportType.personalizado) ...[
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          final date = await showDatePicker(
                            context: ctx,
                            initialDate: desde ?? DateTime.now(),
                            firstDate: DateTime(2020),
                            lastDate: DateTime.now(),
                          );
                          if (date != null) setState(() => desde = date);
                        },
                        icon: const Icon(Icons.calendar_today, size: 18),
                        label: Text(
                          desde != null ? '${desde!.day}/${desde!.month}/${desde!.year}' : 'Desde',
                          style: TypographyTokens.bodySmall(t),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          final date = await showDatePicker(
                            context: ctx,
                            initialDate: hasta ?? DateTime.now(),
                            firstDate: desde ?? DateTime(2020),
                            lastDate: DateTime.now(),
                          );
                          if (date != null) setState(() => hasta = date);
                        },
                        icon: const Icon(Icons.calendar_today, size: 18),
                        label: Text(
                          hasta != null ? '${hasta!.day}/${hasta!.month}/${hasta!.year}' : 'Hasta',
                          style: TypographyTokens.bodySmall(t),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: Spacing.md),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () {
              if (selected == ReportType.personalizado && (desde == null || hasta == null)) {
                ScaffoldMessenger.of(ctx).showSnackBar(
                  const SnackBar(content: Text('Selecciona fecha desde y hasta')),
                );
                return;
              }
              Navigator.pop(ctx, ReportRequest(tipo: selected, desde: desde, hasta: hasta));
            },
            style: FilledButton.styleFrom(
              backgroundColor: t.brandPrimary,
              foregroundColor: Colors.white,
            ),
            child: const Text('Generar'),
          ),
        ],
      ),
    ),
  );
}