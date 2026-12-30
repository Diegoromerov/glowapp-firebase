import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_provider/screens/provider/business_intelligence_screen.dart';

Widget _wrapWithTheme(Widget child) {
  return MaterialApp(
    home: child,
  );
}

void main() {
  testWidgets('BusinessIntelligenceScreen monta sin errores con cargarDatos: false', (tester) async {
    await tester.pumpWidget(
      _wrapWithTheme(
        const BusinessIntelligenceScreen(salonId: 21, cargarDatos: false),
      ),
    );
    await tester.pump();
    expect(find.byType(BusinessIntelligenceScreen), findsOneWidget);
  });

  testWidgets('InsightDetailPage renderiza con fixture real y Confirmar/Descartar respetan onAccion', (tester) async {
    String? ultimaAccion;
    bool debeRetornar = true;

    final insightFixture = <String, dynamic>{
      'id': '3',
      'tipo': 'revenue',
      'severidad': 'oportunidad',
      'confianza': 0.75,
      'hallazgo': '"Balayage Cenizo + Hidratación" deja \$27k/hora pero la ocupación global es 0%',
      'accion_propuesta': {
        'tipo': 'bloquear_agenda',
        'labelBoton': 'Bloquear 2h/día para Balayage',
        'parametros': {'duracion_horas': 2},
      },
      'evidencia_json': {
        'query': 'getServiceProfitability + getOccupancyHeatmap',
        'resumen': 'Top servicio Balayage',
      },
      'impacto_estimado_cop': '1173348',
      'metadata_json': {
        'periodoAnalisis': {'desde': '2026-12-23', 'hasta': '2026-12-29'},
        'kpisClave': {'margen_hora_top': 26667, 'ocupacion_global': 0},
        'grafico': {
          'tipo': 'barGrouped',
          'xLabels': ['12-28', '12-29'],
          'series': [
            {'label': 'Ingresos (COP)', 'values': [150000, 220000]},
          ],
        },
      },
    };

    await tester.pumpWidget(
      _wrapWithTheme(
        Builder(
          builder: (context) => Scaffold(
            body: ElevatedButton(
              onPressed: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => InsightDetailPage(
                      insight: insightFixture,
                      salonId: 21,
                      onAccion: (id, accion, {parametros}) async {
                        ultimaAccion = accion;
                        return debeRetornar;
                      },
                    ),
                  ),
                );
              },
              child: const Text('Abrir'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Abrir'));
    await tester.pumpAndSettle();

    expect(find.text('Detalle del insight'), findsOneWidget);
    expect(find.text('Evidencia Visual'), findsOneWidget);
    expect(find.textContaining('Confianza 75%'), findsOneWidget);

    // Caso 1: onAccion retorna false -> NO hace pop
    debeRetornar = false;
    await tester.ensureVisible(find.text('Descartar'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Descartar'));
    await tester.pumpAndSettle();
    expect(ultimaAccion, 'descartar');
    expect(find.text('Detalle del insight'), findsOneWidget);

    // Caso 2: onAccion retorna true -> hace pop de InsightDetailPage
    debeRetornar = true;
    await tester.ensureVisible(find.text('Bloquear 2h/día para Balayage'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Bloquear 2h/día para Balayage'));
    await tester.pumpAndSettle();
    expect(ultimaAccion, 'confirmar');
    expect(find.text('Detalle del insight'), findsNothing);
    expect(find.text('Abrir'), findsOneWidget);
  });
}
