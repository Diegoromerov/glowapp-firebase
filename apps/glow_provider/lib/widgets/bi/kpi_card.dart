// apps/glow_provider/lib/widgets/bi/kpi_card.dart
// KPI Card para dashboard ejecutivo - muestra valor, delta vs período anterior y tendencia

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Tarjeta de KPI individual para el dashboard ejecutivo
class KPICard extends StatelessWidget {
  final String label;
  final String value;
  final String? delta;
  final String? deltaLabel;
  final IconData icon;
  final Color? trendColor;
  final VoidCallback? onTap;

  const KPICard({
    super.key,
    required this.label,
    required this.value,
    this.delta,
    this.deltaLabel,
    required this.icon,
    this.trendColor,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final hasDelta = delta != null && delta!.isNotEmpty;
    final isPositive = trendColor == Colors.green || (trendColor != Colors.red && trendColor != Colors.orange);

    return Material(
      color: t.surfaceLevel1,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(Spacing.md),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: t.borderSubtle),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: t.brandPrimary.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(icon, size: 20, color: t.brandPrimary),
                  ),
                  const Spacer(),
                  if (hasDelta)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: (trendColor ?? t.textSecondary).withOpacity(0.1),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            isPositive ? Icons.trending_up : Icons.trending_down,
                            size: 12,
                            color: trendColor ?? t.textSecondary,
                          ),
                          const SizedBox(width: 3),
                          Text(
                            delta!,
                            style: TypographyTokens.bodySmall(t).copyWith(
                              color: trendColor ?? t.textSecondary,
                              fontWeight: FontWeight.w600,
                              fontSize: 11,
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
              const SizedBox(height: Spacing.md),
              Text(
                value,
                style: TypographyTokens.h3(t).copyWith(
                  fontSize: 24,
                  fontWeight: FontWeight.w700,
                  color: t.textPrimary,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 2),
              Text(
                label,
                style: TypographyTokens.bodySmall(t).copyWith(
                  color: t.textSecondary,
                  fontSize: 12,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              if (hasDelta && deltaLabel != null) ...[
                const SizedBox(height: 4),
                Text(
                  deltaLabel!,
                  style: TypographyTokens.bodySmall(t).copyWith(
                    color: t.textSecondary.withOpacity(0.7),
                    fontSize: 10,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Helper para formatear números estilo COP
String formatCOP(num value) {
  final s = value.abs().toStringAsFixed(0).replaceAllMapped(
    RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'),
    (m) => '${m[1]}.',
  );
  return '${value < 0 ? '-' : ''}\$${s}';
}

/// Helper para formatear porcentajes
String formatPct(num value, {int decimals = 1}) {
  final sign = value >= 0 ? '+' : '';
  return '$sign${value.toStringAsFixed(decimals)}%';
}