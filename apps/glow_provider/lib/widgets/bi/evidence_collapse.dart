// apps/glow_provider/lib/widgets/bi/evidence_collapse.dart
// Panel colapsable para mostrar evidencia SQL del insight

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Panel colapsable con evidencia técnica del insight
class EvidenceCollapse extends StatefulWidget {
  final String? sql;
  final List<dynamic>? params;
  final List<Map<String, dynamic>>? rows;
  final String? resumen;
  final bool initiallyExpanded;

  const EvidenceCollapse({
    super.key,
    this.sql,
    this.params,
    this.rows,
    this.resumen,
    this.initiallyExpanded = false,
  });

  @override
  State<EvidenceCollapse> createState() => _EvidenceCollapseState();
}

class _EvidenceCollapseState extends State<EvidenceCollapse> {
  late bool _expanded;

  @override
  void initState() {
    super.initState();
    _expanded = widget.initiallyExpanded;
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final hasData = (widget.sql != null && widget.sql!.isNotEmpty) ||
        (widget.rows != null && widget.rows!.isNotEmpty) ||
        (widget.resumen != null && widget.resumen!.isNotEmpty);

    if (!hasData) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: Spacing.md),
        Material(
          color: t.surfaceLevel2,
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            onTap: () => setState(() => _expanded = !_expanded),
            borderRadius: BorderRadius.circular(12),
            child: Container(
              padding: const EdgeInsets.all(Spacing.md),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: t.borderSubtle),
              ),
              child: Row(
                children: [
                  Icon(
                    _expanded ? Icons.expand_less : Icons.expand_more,
                    size: 20,
                    color: t.textSecondary,
                  ),
                  const SizedBox(width: Spacing.sm),
                  Text(
                    'Ver evidencia técnica',
                    style: TypographyTokens.bodyMedium(t).copyWith(
                      color: t.textSecondary,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  const Spacer(),
                  if (widget.resumen != null)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        color: t.brandPrimary.withOpacity(0.1),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        'SQL + ${widget.rows?.length ?? 0} filas',
                        style: TypographyTokens.bodySmall(t).copyWith(
                          color: t.brandPrimary,
                          fontSize: 10,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        AnimatedCrossFade(
          firstChild: const SizedBox.shrink(),
          secondChild: _buildExpandedContent(t),
          crossFadeState: _expanded ? CrossFadeState.showSecond : CrossFadeState.showFirst,
          duration: const Duration(milliseconds: 250),
          sizeCurve: Curves.easeInOut,
        ),
      ],
    );
  }

  Widget _buildExpandedContent(Token t) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: Spacing.md),
      padding: const EdgeInsets.all(Spacing.md),
      decoration: BoxDecoration(
        color: t.surfaceLevel0,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: t.borderSubtle),
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (widget.resumen != null) ...[
              Text('Resumen', style: TypographyTokens.labelLarge(t).copyWith(color: t.textPrimary)),
              const SizedBox(height: 4),
              Text(
                widget.resumen!,
                style: TypographyTokens.bodySmall(t).copyWith(color: t.textSecondary, fontSize: 12),
              ),
              const SizedBox(height: Spacing.md),
            ],
            if (widget.sql != null && widget.sql!.isNotEmpty) ...[
              Text('Query SQL', style: TypographyTokens.labelLarge(t).copyWith(color: t.textPrimary)),
              const SizedBox(height: 4),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(Spacing.md),
                decoration: BoxDecoration(
                  color: const Color(0xFF1E1E1E),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: SelectableText(
                  widget.sql!,
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontSize: 11,
                    color: Color(0xFFD4D4D4),
                    height: 1.4,
                  ),
                ),
              ),
              const SizedBox(height: Spacing.md),
            ],
            if (widget.params != null && widget.params!.isNotEmpty) ...[
              Text('Parámetros', style: TypographyTokens.labelLarge(t).copyWith(color: t.textPrimary)),
              const SizedBox(height: 4),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: widget.params!.map((p) => Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: t.brandPrimary.withOpacity(0.1),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    p.toString(),
                    style: TypographyTokens.bodySmall(t).copyWith(
                      fontFamily: 'monospace',
                      fontSize: 11,
                      color: t.brandPrimary,
                    ),
                  ),
                )).toList(),
              ),
              const SizedBox(height: Spacing.md),
            ],
            if (widget.rows != null && widget.rows!.isNotEmpty) ...[
              Text('Resultados (primeras 10 filas)', style: TypographyTokens.labelLarge(t).copyWith(color: t.textPrimary)),
              const SizedBox(height: 4),
              _buildDataTable(t),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildDataTable(Token t) {
    if (widget.rows == null || widget.rows!.isEmpty) return const SizedBox();

    final displayRows = widget.rows!.take(10).toList();
    final columns = displayRows.first.keys.toList();

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: DataTable(
        headingRowColor: WidgetStateProperty.resolveWith((states) => t.surfaceLevel2),
        headingTextStyle: TypographyTokens.bodySmall(t).copyWith(
          fontWeight: FontWeight.w600,
          color: t.textPrimary,
          fontSize: 11,
        ),
        dataTextStyle: TypographyTokens.bodySmall(t).copyWith(
          color: t.textSecondary,
          fontSize: 11,
        ),
        columnSpacing: 16,
        horizontalMargin: 0,
        columns: columns.map((c) => DataColumn(
          label: Text(c, style: TypographyTokens.bodySmall(t).copyWith(fontSize: 10)),
        )).toList(),
        rows: displayRows.map((row) => DataRow(
          cells: columns.map((col) => DataCell(
            Text(
              row[col]?.toString() ?? '—',
              style: const TextStyle(fontFamily: 'monospace', fontSize: 11),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          )).toList(),
        )).toList(),
      ),
    );
  }
}