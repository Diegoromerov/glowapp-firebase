// Los errores de plan/cuota de la barra Aura deben explicarse en español; antes
// la hoja pintaba el código crudo (AURA_ENTITLEMENT_REQUIRED).
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_provider/utils/aura_textos.dart';

void main() {
  test('AURA_ENTITLEMENT_REQUIRED usa el mensaje del backend si viene', () {
    expect(
      mensajeErrorAura({
        'error': 'AURA_ENTITLEMENT_REQUIRED',
        'message': 'Tu plan actual no incluye Aura para el negocio.',
      }),
      'Tu plan actual no incluye Aura para el negocio.',
    );
    expect(
      mensajeErrorAura({'error': 'AURA_ENTITLEMENT_REQUIRED'}),
      contains('no incluye Aura'),
    );
  });

  test('AURA_QUOTA_EXCEEDED explica el límite', () {
    final msg = mensajeErrorAura({
      'error': 'AURA_QUOTA_EXCEEDED',
      'message': 'Alcanzaste el límite mensual de consultas de Aura (10).',
      'limit': 10,
    });
    expect(msg, contains('límite mensual'));
    expect(msg, contains('10'));
  });

  test('AURA_QUOTA_UNAVAILABLE y AURA_SAAS_CONTEXT tienen mensaje propio', () {
    expect(mensajeErrorAura({'error': 'AURA_QUOTA_UNAVAILABLE'}),
        contains('No pude validar'));
    expect(mensajeErrorAura({'error': 'AURA_SAAS_CONTEXT'}),
        contains('salón activo'));
  });

  test('errores legibles no se reemplazan; desconocidos usan genérico', () {
    expect(
      mensajeErrorAura({'success': false, 'error': 'La propuesta ya fue resuelta.'}),
      'La propuesta ya fue resuelta.',
    );
    expect(mensajeErrorAura({'error': 'OTRO_CODIGO_RARO'}),
        'Aura no pudo responder.');
    expect(mensajeErrorAura(null), 'Aura no pudo responder.');
  });
}
