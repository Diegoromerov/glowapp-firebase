import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_provider/widgets/bi/insight_card.dart';

void main() {
  testWidgets('InsightCard: tap en tarjeta llama onTap y tap en botón llama onAccion', (tester) async {
    bool tappedCard = false;
    bool tappedAction = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: InsightCard(
            id: '3',
            tipo: 'revenue',
            severidad: InsightSeveridad.oportunidad,
            hallazgo: 'Balayage deja \$27k/hora',
            impactoEstimado: '+\$1.173.348/mes',
            labelBoton: 'Bloquear 2h/día',
            icono: Icons.trending_up,
            onTap: () => tappedCard = true,
            onAccion: () => tappedAction = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('Balayage deja \$27k/hora'));
    await tester.pump();
    expect(tappedCard, isTrue);
    expect(tappedAction, isFalse);

    await tester.tap(find.text('Bloquear 2h/día'));
    await tester.pump();
    expect(tappedAction, isTrue);
  });
}
