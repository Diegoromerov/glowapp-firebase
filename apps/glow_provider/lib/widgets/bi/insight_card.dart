// apps/glow_provider/lib/widgets/bi/insight_card.dart
// Tarjeta de insight accionable - muestra hallazgo, impacto y botón de acción

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Severidad del insight
enum InsightSeveridad {
  critica,
  atencion,
  oportunidad,
}

/// Tarjeta de insight para el dashboard y lista
class InsightCard extends StatelessWidget {
  final String id;
  final String tipo;
  final InsightSeveridad severidad;
  final String hallazgo;
  final String impactoEstimado; // ya formateado (ej. "+$1.2M/mes")
  final String labelBoton;
  final IconData icono;
  final VoidCallback? onTap;
  final VoidCallback? onAccion;
  final bool cargandoAccion;

  const InsightCard({
    super.key,
    required this.id,
    required this.tipo,
    required this.severidad,
    required this.hallazgo,
    required this.impactoEstimado,
    required this.labelBoton,
    required this.icono,
    this.onTap,
    this.onAccion,
    this.cargandoAccion = false,
  });

  Color _colorSeveridad(Token t) {
    switch (severidad) {
      case InsightSeveridad.critica:
        return const Color(0xFF9E4B3D); // rojo suave
      case InsightSeveridad.atencion:
        return const Color(0xFFC5A052); // dorado/ámbar
      case InsightSeveridad.oportunidad:
        return const Color(0xFF2E7D32); // verde
    }
  }

  String _labelSeveridad() {
    switch (severidad) {
      case InsightSeveridad.critica:
        return 'Crítica';
      case InsightSeveridad.atencion:
        return 'Atención';
      case InsightSeveridad.oportunidad:
        return 'Oportunidad';
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final colorSev = _colorSeveridad(t);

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
            border: Border.all(color: colorSev.withOpacity(0.3), width: 1.5),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: colorSev.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(icono, size: 20, color: colorSev),
                  ),
                  const SizedBox(width: Spacing.sm),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _labelSeveridad(),
                          style: TypographyTokens.bodySmall(t).copyWith(
                            color: colorSev,
                            fontWeight: FontWeight.w600,
                            fontSize: 11,
                          ),
                        ),
                        Text(
                          tipo.replaceAll('_', ' ').toUpperCase(),
                          style: TypographyTokens.bodySmall(t).copyWith(
                            color: t.textSecondary,
                            fontSize: 10,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.green.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      impactoEstimado,
                      style: TypographyTokens.bodySmall(t).copyWith(
                        color: Colors.green,
                        fontWeight: FontWeight.w700,
                        fontSize: 11,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: Spacing.md),
              Text(
                hallazgo,
                style: TypographyTokens.bodyMedium(t).copyWith(
                  color: t.textPrimary,
                  height: 1.4,
                ),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: Spacing.md),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: cargandoAccion ? null : onAccion,
                  icon: cargandoAccion
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Icon(icono, size: 18),
                  label: Text(labelBoton),
                  style: FilledButton.styleFrom(
                    backgroundColor: colorSev,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    textStyle: TypographyTokens.bodyMedium(t).copyWith(
                      fontWeight: FontWeight.w600,
                      color: Colors.white,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Tarjeta compacta para lista de insights (sin botón de acción principal)
class InsightCardCompact extends StatelessWidget {
  final String id;
  final String tipo;
  final InsightSeveridad severidad;
  final String hallazgo;
  final String impactoEstimado;
  final IconData icono;
  final VoidCallback? onTap;

  const InsightCardCompact({
    super.key,
    required this.id,
    required this.tipo,
    required this.severidad,
    required this.hallazgo,
    required this.impactoEstimado,
    required this.icono,
    this.onTap,
  });

  Color _colorSeveridad(Token t) {
    switch (severidad) {
      case InsightSeveridad.critica:
        return const Color(0xFF9E4B3D);
      case InsightSeveridad.atencion:
        return const Color(0xFFC5A052);
      case InsightSeveridad.oportunidad:
        return const Color(0xFF2E7D32);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final colorSev = _colorSeveridad(t);

    return Material(
      color: t.surfaceLevel1,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.all(Spacing.md),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: colorSev.withOpacity(0.2)),
          ),
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: colorSev.withOpacity(0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Icon(icono, size: 18, color: colorSev),
              ),
              const SizedBox(width: Spacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      hallazgo,
                      style: TypographyTokens.bodyMedium(t).copyWith(
                        color: t.textPrimary,
                        height: 1.3,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      tipo.replaceAll('_', ' '),
                      style: TypographyTokens.bodySmall(t).copyWith(
                        color: t.textSecondary,
                        fontSize: 11,
                      ),
                    ),
                  ],
                ),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    impactoEstimado,
                    style: TypographyTokens.bodySmall(t).copyWith(
                      color: Colors.green,
                      fontWeight: FontWeight.w600,
                      fontSize: 12,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Icon(Icons.chevron_right, color: t.textSecondary, size: 20),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}