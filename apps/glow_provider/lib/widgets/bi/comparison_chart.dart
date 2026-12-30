// apps/glow_provider/lib/widgets/bi/comparison_chart.dart
// Gráfico comparativo para insights (barras, líneas, heatmap) usando fl_chart

import 'package:flutter/material.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Tipo de gráfico soportado
enum ComparisonChartType {
  barGrouped, // Barras agrupadas (actual vs anterior vs objetivo)
  line,       // Línea suave (tendencias)
  heatmap,    // Heatmap (ocupación hora x día)
  horizontalBar, // Barras horizontales (rankings)
  waterfall,  // Waterfall (caja)
  cohort,     // Cohorte (retención)
}

/// Punto de datos para series
class ChartSeries {
  final String label;
  final List<double> values;
  final Color color;
  final bool isTarget; // para línea objetivo

  const ChartSeries({
    required this.label,
    required this.values,
    required this.color,
    this.isTarget = false,
  });
}

/// Wrapper unificado para gráficos comparativos
class ComparisonChart extends StatelessWidget {
  final ComparisonChartType type;
  final List<String> xLabels; // etiquetas eje X
  final String yLabel;        // etiqueta eje Y
  final List<ChartSeries> series;
  final double? maxY;         // máximo eje Y (auto si null)
  final double height;
  final bool showLegend;
  final bool animate;

  const ComparisonChart({
    super.key,
    required this.type,
    required this.xLabels,
    required this.yLabel,
    required this.series,
    this.maxY,
    this.height = 240,
    this.showLegend = true,
    this.animate = true,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);

    switch (type) {
      case ComparisonChartType.barGrouped:
        return _buildBarGrouped(t);
      case ComparisonChartType.line:
        return _buildLine(t);
      case ComparisonChartType.heatmap:
        return _buildHeatmap(t);
      case ComparisonChartType.horizontalBar:
        return _buildHorizontalBar(t);
      case ComparisonChartType.waterfall:
        return _buildWaterfall(t);
      case ComparisonChartType.cohort:
        return _buildCohort(t);
    }
  }

  // Colores fijos marca
  static const Color colorActual = Color(0xFF1F1A15);    // negro suave
  static const Color colorAnterior = Color(0xFF8C7E74);  // gris
  static const Color _colorObjetivo = Color(0xFFC5A052);  // dorado
  static const Color _colorPositivo = Color(0xFF2E7D32);  // verde
  static const Color _colorNegativo = Color(0xFF9E4B3D);  // rojo

  Widget _buildBarGrouped(Token t) {
    final groups = <BarChartGroupData>[];
    final maxGroups = xLabels.length;
    final seriesCount = series.length;

    for (int i = 0; i < maxGroups; i++) {
      final barRods = <BarChartRodData>[];
      for (int s = 0; s < seriesCount; s++) {
        final val = i < series[s].values.length ? series[s].values[i] : 0.0;
        barRods.add(
          BarChartRodData(
            toY: val,
            color: series[s].color,
            width: 16 / seriesCount,
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(4),
              topRight: Radius.circular(4),
            ),
          ),
        );
      }
      groups.add(
        BarChartGroupData(x: i, barRods: barRods, showingTooltipIndicators: [0]),
      );
    }

    return SizedBox(
      height: height,
      child: Column(
        children: [
          if (showLegend) _buildLegend(t),
          const SizedBox(height: 8),
          Expanded(
            child: BarChart(
              BarChartData(
                alignment: BarChartAlignment.spaceAround,
                maxY: maxY,
                barTouchData: BarTouchData(
                  enabled: true,
                  touchTooltipData: BarTouchTooltipData(
                    getTooltipColor: (_) => t.surfaceLevel2,
                    getTooltipItem: (group, groupIndex, rod, rodIndex) {
                      final s = series[rodIndex];
                      return BarTooltipItem(
                        '${s.label}\n${_formatValue(s.values[group.x])}',
                        TypographyTokens.bodySmall(t).copyWith(color: Colors.white, fontSize: 11),
                      );
                    },
                  ),
                ),
                titlesData: FlTitlesData(
                  show: true,
                  bottomTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 36,
                      getTitlesWidget: (value, meta) {
                        final idx = value.toInt();
                        if (idx >= 0 && idx < xLabels.length) {
                          return SideTitleWidget(
                            axisSide: meta.axisSide,
                            space: 4,
                            child: Text(
                              xLabels[idx],
                              style: TypographyTokens.bodySmall(t).copyWith(
                                fontSize: 10,
                                color: t.textSecondary,
                              ),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          );
                        }
                        return const SizedBox();
                      },
                    ),
                  ),
                  leftTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 50,
                      getTitlesWidget: (value, meta) => Text(
                        _formatAxisValue(value),
                        style: TypographyTokens.bodySmall(t).copyWith(
                          fontSize: 10,
                          color: t.textSecondary,
                        ),
                      ),
                    ),
                  ),
                  topTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  rightTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                ),
                gridData: FlGridData(
                  show: true,
                  drawVerticalLine: false,
                  getDrawingHorizontalLine: (value) =>
                      FlLine(color: t.borderSubtle.withOpacity(0.3), strokeWidth: 1),
                ),
                borderData: FlBorderData(show: false),
                groupsSpace: 12,
                barGroups: groups,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildLine(Token t) {
    final lineBarsData = <LineChartBarData>[];

    for (int s = 0; s < series.length; s++) {
      final spots = <FlSpot>[];
      for (int i = 0; i < series[s].values.length; i++) {
        spots.add(FlSpot(i.toDouble(), series[s].values[i]));
      }
      lineBarsData.add(
        LineChartBarData(
          spots: spots,
          isCurved: true,
          color: series[s].color,
          barWidth: 3,
          isStrokeCapRound: true,
          dotData: FlDotData(
            show: true,
            getDotPainter: (spot, percent, barData, index) => FlDotCirclePainter(
              radius: 4,
              color: series[s].color,
              strokeWidth: 2,
              strokeColor: t.surfaceLevel0,
            ),
          ),
          belowBarData: BarAreaData(
            show: true,
            color: series[s].color.withOpacity(0.1),
          ),
        ),
      );
    }

    return SizedBox(
      height: height,
      child: Column(
        children: [
          if (showLegend) _buildLegend(t),
          const SizedBox(height: 8),
          Expanded(
            child: LineChart(
              LineChartData(
                minX: 0,
                maxX: (xLabels.length - 1).toDouble(),
                maxY: maxY,
                lineTouchData: LineTouchData(
                  enabled: true,
                  touchTooltipData: LineTouchTooltipData(
                    getTooltipColor: (_) => t.surfaceLevel2,
                    getTooltipItems: (touchedSpots) => touchedSpots.map((spot) {
                      final s = series[spot.barIndex];
                      return LineTooltipItem(
                        '${s.label}\n${_formatValue(spot.y)}',
                        TypographyTokens.bodySmall(t).copyWith(color: Colors.white, fontSize: 11),
                      );
                    }).toList(),
                  ),
                ),
                titlesData: FlTitlesData(
                  bottomTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 36,
                      getTitlesWidget: (value, meta) {
                        final idx = value.toInt();
                        if (idx >= 0 && idx < xLabels.length) {
                          return SideTitleWidget(
                            axisSide: meta.axisSide,
                            space: 4,
                            child: Text(
                              xLabels[idx],
                              style: TypographyTokens.bodySmall(t).copyWith(
                                fontSize: 10,
                                color: t.textSecondary,
                              ),
                            ),
                          );
                        }
                        return const SizedBox();
                      },
                    ),
                  ),
                  leftTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 50,
                      getTitlesWidget: (value, meta) => Text(
                        _formatAxisValue(value),
                        style: TypographyTokens.bodySmall(t).copyWith(
                          fontSize: 10,
                          color: t.textSecondary,
                        ),
                      ),
                    ),
                  ),
                ),
                gridData: FlGridData(
                  show: true,
                  getDrawingHorizontalLine: (value) =>
                      FlLine(color: t.borderSubtle.withOpacity(0.3), strokeWidth: 1),
                  getDrawingVerticalLine: (value) =>
                      FlLine(color: t.borderSubtle.withOpacity(0.2), strokeWidth: 1),
                ),
                borderData: FlBorderData(show: false),
                lineBarsData: lineBarsData,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHeatmap(Token t) {
    // Heatmap para ocupación hora x día (7x24)
    // series[0] contiene valores 0-100 en orden [día0_hora0, día0_hora1, ..., día6_hora23]
    if (series.isEmpty) return const SizedBox();

    final data = series[0].values;
    const days = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

    return SizedBox(
      height: height,
      child: Column(
        children: [
          const SizedBox(height: 8),
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                final cellWidth = constraints.maxWidth / 24;
                final cellHeight = (constraints.maxHeight - 60) / 7;

                return SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: SizedBox(
                    width: 24 * cellWidth + 60,
                    child: Column(
                      children: [
                        // Header horas
                        SizedBox(
                          height: 30,
                          child: Row(
                            children: [
                              const SizedBox(width: 60),
                              ...List.generate(24, (h) => SizedBox(
                                width: cellWidth,
                                child: Center(
                                  child: Text(
                                    '${h.toString().padLeft(2, '0')}:00',
                                    style: TypographyTokens.bodySmall(t).copyWith(fontSize: 8),
                                  ),
                                ),
                              )),
                            ],
                          ),
                        ),
                        // Filas días
                        ...List.generate(7, (d) => SizedBox(
                          height: cellHeight,
                          child: Row(
                            children: [
                              SizedBox(
                                width: 60,
                                child: Center(
                                  child: Text(
                                    days[d],
                                    style: TypographyTokens.body(t).copyWith(
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                              ),
                              ...List.generate(24, (h) {
                                final idx = d * 24 + h;
                                final val = idx < data.length ? data[idx] : 0.0;
                                final color = _heatColor(val);
                                return Container(
                                  width: cellWidth - 2,
                                  margin: const EdgeInsets.all(1),
                                  decoration: BoxDecoration(
                                    color: color,
                                    borderRadius: BorderRadius.circular(3),
                                  ),
                                  child: val > 0
                                      ? Center(
                                          child: Text(
                                            '${val.toInt()}%',
                                            style: TypographyTokens.bodySmall(t).copyWith(
                                              fontSize: 8,
                                              color: val > 50 ? Colors.white : Colors.black,
                                            ),
                                          ),
                                        )
                                      : null,
                                );
                              }),
                            ],
                          ),
                        )),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Color _heatColor(double pct) {
    if (pct >= 80) return const Color(0xFF1B5E20);      // verde oscuro
    if (pct >= 60) return const Color(0xFF2E7D32);      // verde
    if (pct >= 40) return const Color(0xFF66BB6A);      // verde claro
    if (pct >= 20) return const Color(0xFFFFB74D);      // ámbar
    if (pct > 0) return const Color(0xFFFFA726);        // naranja
    return const Color(0xFFE0E0E0);                      // gris vacío
  }

  Widget _buildHorizontalBar(Token t) {
    // Para rankings (top 5-7)
    final items = series.isNotEmpty ? series[0] : ChartSeries(label: '', values: [], color: t.brandPrimary);
    final count = items.values.length;

    return SizedBox(
      height: height,
      child: BarChart(
        BarChartData(
          alignment: BarChartAlignment.spaceAround,
          maxY: maxY,
          barTouchData: BarTouchData(
            enabled: true,
            touchTooltipData: BarTouchTooltipData(
              getTooltipColor: (_) => t.surfaceLevel2,
              getTooltipItem: (group, groupIndex, rod, rodIndex) {
                return BarTooltipItem(
                  '${_formatValue(rod.toY)}',
                  TypographyTokens.bodySmall(t).copyWith(color: Colors.white, fontSize: 11),
                );
              },
            ),
          ),
          titlesData: FlTitlesData(
            show: true,
            leftTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 100,
                getTitlesWidget: (value, meta) {
                  final idx = value.toInt();
                  if (idx >= 0 && idx < xLabels.length) {
                    return SideTitleWidget(
                      axisSide: meta.axisSide,
                      space: 8,
                      child: Text(
                        xLabels[idx],
                        style: TypographyTokens.bodySmall(t).copyWith(
                          fontSize: 11,
                          color: t.textPrimary,
                        ),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.right,
                      ),
                    );
                  }
                  return const SizedBox();
                },
              ),
            ),
            bottomTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 36,
                getTitlesWidget: (value, meta) => Text(
                  _formatAxisValue(value),
                  style: TypographyTokens.bodySmall(t).copyWith(fontSize: 10, color: t.textSecondary),
                ),
              ),
            ),
            topTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
            rightTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
          ),
          gridData: FlGridData(
            show: true,
            drawHorizontalLine: false,
            getDrawingVerticalLine: (value) =>
                FlLine(color: t.borderSubtle.withOpacity(0.3), strokeWidth: 1),
          ),
          borderData: FlBorderData(show: false),
          barGroups: List.generate(count, (i) {
            return BarChartGroupData(
              x: i,
              barRods: [
                BarChartRodData(
                  toY: items.values[i],
                  color: items.color,
                  width: 20,
                  borderRadius: const BorderRadius.only(
                    topRight: Radius.circular(4),
                    bottomRight: Radius.circular(4),
                  ),
                ),
              ],
            );
          }),
        ),
      ),
    );
  }

  Widget _buildWaterfall(Token t) {
    // Waterfall: Ingresos (verde) → Egresos (rojo) → Neto (azul)
    if (series.length < 3) return const SizedBox();

    final ingresos = series[0].values.isNotEmpty ? series[0].values[0] : 0.0;
    final egresos = series[1].values.isNotEmpty ? series[1].values[0] : 0.0;
    final neto = series[2].values.isNotEmpty ? series[2].values[0] : ingresos - egresos;

    return SizedBox(
      height: height,
      child: BarChart(
        BarChartData(
          alignment: BarChartAlignment.center,
          maxY: maxY ?? (ingresos * 1.2),
          barTouchData: BarTouchData(enabled: false),
          titlesData: FlTitlesData(
            bottomTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 36,
                getTitlesWidget: (value, meta) {
                  final labels = ['Ingresos', 'Gastos', 'Neto'];
                  if (value.toInt() >= 0 && value.toInt() < labels.length) {
                    return SideTitleWidget(
                      axisSide: meta.axisSide,
                      space: 4,
                      child: Text(
                        labels[value.toInt()],
                        style: TypographyTokens.body(t).copyWith(
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    );
                  }
                  return const SizedBox();
                },
              ),
            ),
            leftTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 60,
                getTitlesWidget: (value, meta) => Text(
                  _formatAxisValue(value),
                  style: TypographyTokens.bodySmall(t).copyWith(fontSize: 10, color: t.textSecondary),
                ),
              ),
            ),
          ),
          gridData: FlGridData(
            show: true,
            getDrawingHorizontalLine: (value) =>
                FlLine(color: t.borderSubtle.withOpacity(0.3), strokeWidth: 1),
          ),
          borderData: FlBorderData(show: false),
          barGroups: [
            BarChartGroupData(x: 0, barRods: [
              BarChartRodData(toY: ingresos, color: _colorPositivo, width: 40, borderRadius: BorderRadius.circular(8)),
            ]),
            BarChartGroupData(x: 1, barRods: [
              BarChartRodData(toY: egresos, color: _colorNegativo, width: 40, borderRadius: BorderRadius.circular(8)),
            ]),
            BarChartGroupData(x: 2, barRods: [
              BarChartRodData(
                toY: neto,
                color: neto >= 0 ? _colorPositivo : _colorNegativo,
                width: 40,
                borderRadius: BorderRadius.circular(8),
              ),
            ]),
          ],
        ),
      ),
    );
  }

  Widget _buildCohort(Token t) {
    // Matriz de retención (triángulo inferior)
    if (series.isEmpty) return const SizedBox();

    final data = series[0].values; // [mes0_total, mes1_pct, mes2_pct, mes3_pct, ...]
    final total = data.isNotEmpty ? data[0].toInt() : 0;
    final pcts = data.skip(1).toList();

    return SizedBox(
      height: height,
      child: Column(
        children: [
          if (showLegend) _buildLegend(t),
          const SizedBox(height: 8),
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                final cols = pcts.length + 1; // total + meses
                final cellWidth = constraints.maxWidth / cols;
                final cellHeight = (constraints.maxHeight - 50) / 2;

                return SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: SizedBox(
                    width: cols * cellWidth + 80,
                    child: Column(
                      children: [
                        // Header
                        SizedBox(
                          height: 30,
                          child: Row(
                            children: [
                              const SizedBox(width: 80),
                              Text('Total', style: TypographyTokens.bodySmall(t).copyWith(fontWeight: FontWeight.w600), textAlign: TextAlign.center),
                              ...List.generate(pcts.length, (i) => SizedBox(
                                width: cellWidth,
                                child: Center(
                                  child: Text(
                                    'Mes ${i + 1}',
                                    style: TypographyTokens.bodySmall(t).copyWith(fontWeight: FontWeight.w600, fontSize: 10),
                                  ),
                                ),
                              )),
                            ],
                          ),
                        ),
                        // Fila valores
                        SizedBox(
                          height: cellHeight,
                          child: Row(
                            children: [
                              SizedBox(
                                width: 80,
                                child: Center(
                                  child: Text(
                                    'Cohorte',
                                    style: TypographyTokens.body(t).copyWith(fontWeight: FontWeight.w500),
                                  ),
                                ),
                              ),
                              SizedBox(
                                width: cellWidth,
                                child: Center(
                                  child: Text(
                                    total.toString(),
                                    style: TypographyTokens.h3(t).copyWith(fontSize: 16),
                                  ),
                                ),
                              ),
                              ...List.generate(pcts.length, (i) => SizedBox(
                                width: cellWidth,
                                child: Center(
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: _cohortColor(pcts[i]).withOpacity(0.2),
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      '${pcts[i].toStringAsFixed(1)}%',
                                      style: TypographyTokens.body(t).copyWith(
                                        color: _cohortColor(pcts[i]),
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              )),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Color _cohortColor(double pct) {
    if (pct >= 40) return const Color(0xFF1B5E20);
    if (pct >= 30) return const Color(0xFF2E7D32);
    if (pct >= 20) return const Color(0xFF66BB6A);
    if (pct >= 10) return const Color(0xFFFFA726);
    return const Color(0xFF9E4B3D);
  }

  Widget _buildLegend(Token t) {
    return Wrap(
      spacing: 16,
      runSpacing: 4,
      children: series.map((s) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(width: 12, height: 12, decoration: BoxDecoration(color: s.color, shape: BoxShape.circle)),
          const SizedBox(width: 6),
          Text(s.label, style: TypographyTokens.bodySmall(t).copyWith(fontSize: 11)),
        ],
      )).toList(),
    );
  }

  String _formatValue(double value) {
    if (value >= 1000000) return '${(value / 1000000).toStringAsFixed(1)}M';
    if (value >= 1000) return '${(value / 1000).toStringAsFixed(1)}k';
    return value.toStringAsFixed(value.truncateToDouble() == value ? 0 : 1);
  }

  String _formatAxisValue(double value) {
    if (value >= 1000000) return '${(value / 1000000).toStringAsFixed(1)}M';
    if (value >= 1000) return '${(value / 1000).toStringAsFixed(0)}k';
    if (value >= 100) return value.toStringAsFixed(0);
    return value.toStringAsFixed(1);
  }
}