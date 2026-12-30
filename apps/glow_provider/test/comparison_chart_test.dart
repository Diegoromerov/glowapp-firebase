import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_provider/widgets/bi/comparison_chart.dart';

void main() {
  Widget wrap(Widget child) => MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(body: SingleChildScrollView(child: child)),
      );

  testWidgets('ComparisonChart renderiza todos los tipos sin excepciones', (tester) async {
    final heatmapValues = List<double>.generate(7 * 24, (i) => (i % 50).toDouble());
    final configs = [
      ComparisonChart(
        type: ComparisonChartType.barGrouped,
        xLabels: const ['Lun', 'Mar', 'Mié'],
        yLabel: 'COP',
        series: const [ChartSeries(label: 'Actual', values: [100, 200, 150], color: Colors.black)],
      ),
      ComparisonChart(
        type: ComparisonChartType.line,
        xLabels: const ['Lun', 'Mar', 'Mié'],
        yLabel: 'COP',
        series: const [ChartSeries(label: 'Tendencia', values: [10, 20, 30], color: Colors.blue)],
      ),
      ComparisonChart(
        type: ComparisonChartType.heatmap,
        xLabels: List.generate(24, (h) => '$h:00'),
        yLabel: 'Ocupación %',
        series: [ChartSeries(label: 'Ocupación', values: heatmapValues, color: Colors.purple)],
      ),
      ComparisonChart(
        type: ComparisonChartType.horizontalBar,
        xLabels: const ['Prod A', 'Prod B'],
        yLabel: 'Stock',
        series: const [ChartSeries(label: 'Stock', values: [2, 5], color: Colors.orange)],
      ),
      ComparisonChart(
        type: ComparisonChartType.waterfall,
        xLabels: const ['Ingresos', 'Gastos', 'Neto'],
        yLabel: 'COP',
        series: const [
          ChartSeries(label: 'Ingresos', values: [300], color: Colors.green),
          ChartSeries(label: 'Gastos', values: [100], color: Colors.red),
          ChartSeries(label: 'Neto', values: [200], color: Colors.black),
        ],
      ),
      ComparisonChart(
        type: ComparisonChartType.cohort,
        xLabels: const ['Total', 'Mes 1', 'Mes 2'],
        yLabel: 'Retención %',
        series: const [ChartSeries(label: 'Cohorte', values: [40, 30, 20], color: Colors.teal)],
      ),
    ];

    for (final chart in configs) {
      await tester.pumpWidget(wrap(chart));
      await tester.pump();
      expect(tester.takeException(), isNull);
    }
  });
}
