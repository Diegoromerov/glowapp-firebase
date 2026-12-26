// El contexto de aclaración de Aura solo debe viajar con respuestas cortas y
// vigentes; una consulta nueva o un saludo no se secuestran.
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_provider/utils/aura_contexto.dart';

void main() {
  const ctx = 'cita para 28/12/2026 5 00 pm manicure sonia herrera';
  final futuro = DateTime(2026, 12, 26, 10, 0);
  final hasta = DateTime(2026, 12, 26, 10, 3);

  test('respuesta corta y contexto vigente → se usa', () {
    expect(
      usarContextoAura(
          pregunta: 'manicure semipermanente', contexto: ctx, hasta: hasta, ahora: futuro),
      isTrue,
    );
  });

  test('consulta de negocio o saludo → no se usa', () {
    for (final q in ['cuánto ingresó hoy', '¿Qué citas hay hoy?', 'hola', 'gracias']) {
      expect(
        usarContextoAura(pregunta: q, contexto: ctx, hasta: hasta, ahora: futuro),
        isFalse,
        reason: q,
      );
    }
  });

  test('contexto vencido, vacío o pregunta larga → no se usa', () {
    expect(
      usarContextoAura(
          pregunta: 'manicure semipermanente',
          contexto: ctx,
          hasta: hasta,
          ahora: DateTime(2026, 12, 26, 10, 5)),
      isFalse,
    );
    expect(usarContextoAura(pregunta: 'manicure', contexto: null, ahora: futuro), isFalse);
    expect(
      usarContextoAura(
          pregunta:
              'manicure semipermanente con diseño francés, pedrería importada y decoración adicional en todas las uñas',
          contexto: ctx,
          hasta: hasta,
          ahora: futuro),
      isFalse,
    );
  });
}
