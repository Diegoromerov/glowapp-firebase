// apps/glow_provider/lib/widgets/bi/market_benchmark_card.dart
// Tarjeta "Comparación con tu mercado" (percentiles anónimos p25/p50/p75)

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

import 'kpi_card.dart' show formatCOP;

class MarketBenchmarkCard extends StatelessWidget {
  final Map<String, dynamic> benchmarks;

  const MarketBenchmarkCard({
    super.key,
    required this.benchmarks,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final disponible = benchmarks['disponible'] == true;
    final ciudad = benchmarks['ciudad']?.toString() ?? 'tu ciudad';

    if (!disponible) {
      return Container(
        padding: const EdgeInsets.all(Spacing.md),
        decoration: BoxDecoration(
          color: t.surfaceLevel1,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: t.borderSubtle),
        ),
        child: Row(
          children: [
            Icon(Icons.public_outlined, color: t.textSecondary, size: 22),
            const SizedBox(width: Spacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Comparación con tu mercado ($ciudad)',
                    style: TypographyTokens.body(t).copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    benchmarks['mensaje']?.toString() ??
                        'Aún no hay suficientes salones comparables en tu ciudad',
                    style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    final pct = benchmarks['percentiles'] is Map
        ? Map<String, dynamic>.from(benchmarks['percentiles'] as Map)
        : <String, dynamic>{};
    final ticket = pct['ticket_medio'] is Map ? pct['ticket_medio'] as Map : const {};
    final ingHora = pct['ingreso_hora'] is Map ? pct['ingreso_hora'] as Map : const {};
    final totalSalones = benchmarks['total_salones'] ?? 0;
    final topServicios = (benchmarks['servicios_top'] as List?) ?? const [];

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
          Row(
            children: [
              Icon(Icons.public, size: 20, color: t.brandPrimary),
              const SizedBox(width: Spacing.sm),
              Expanded(
                child: Text(
                  'Comparación con tu mercado ($ciudad)',
                  style: TypographyTokens.h3(t).copyWith(fontSize: 15),
                ),
              ),
              Text(
                '$totalSalones salones',
                style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary),
              ),
            ],
          ),
          const SizedBox(height: Spacing.md),
          _BenchmarkRow(
            titulo: 'Ticket medio',
            p25: formatCOP(_toNum(ticket['p25'])),
            p50: formatCOP(_toNum(ticket['p50'])),
            p75: formatCOP(_toNum(ticket['p75'])),
          ),
          const SizedBox(height: Spacing.sm),
          _BenchmarkRow(
            titulo: 'Ingreso / hora',
            p25: formatCOP(_toNum(ingHora['p25'])),
            p50: formatCOP(_toNum(ingHora['p50'])),
            p75: formatCOP(_toNum(ingHora['p75'])),
          ),
          if (topServicios.isNotEmpty) ...[
            const SizedBox(height: Spacing.md),
            Text(
              'Más demandados en $ciudad:',
              style: TypographyTokens.bodySmall(t).copyWith(
                color: t.textSecondary,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: topServicios.take(5).map((s) {
                final m = s is Map ? s : const {};
                return Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: t.brandPrimary.withOpacity(0.1),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '${m['servicio'] ?? ''}',
                    style: TypographyTokens.bodySmall(t).copyWith(
                      color: t.brandPrimary,
                      fontSize: 11,
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
        ],
      ),
    );
  }

  double _toNum(dynamic v) =>
      v is num ? v.toDouble() : (double.tryParse(v?.toString() ?? '') ?? 0.0);
}

class _BenchmarkRow extends StatelessWidget {
  final String titulo;
  final String p25;
  final String p50;
  final String p75;

  const _BenchmarkRow({
    required this.titulo,
    required this.p25,
    required this.p50,
    required this.p75,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Row(
      children: [
        Expanded(
          flex: 3,
          child: Text(titulo, style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary)),
        ),
        Expanded(
          flex: 2,
          child: Text('P25 $p25', style: TypographyTokens.bodySmall(t).copyWith(fontSize: 11)),
        ),
        Expanded(
          flex: 2,
          child: Text(
            'P50 $p50',
            style: TypographyTokens.bodySmall(t).copyWith(fontSize: 11, fontWeight: FontWeight.w700),
          ),
        ),
        Expanded(
          flex: 2,
          child: Text('P75 $p75', style: TypographyTokens.bodySmall(t).copyWith(fontSize: 11)),
        ),
      ],
    );
  }
}
