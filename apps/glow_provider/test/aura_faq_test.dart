import 'package:flutter_test/flutter_test.dart';
import 'package:glow_provider/utils/aura_faq.dart';

void main() {
  group('payloadFaq', () {
    test('arma el payload con los cuatro campos', () {
      final p = payloadFaq({
        'intencion': 'caja_hoy',
        'pregunta': '¿Cuánto ingresó hoy?',
        'fijada': true,
        'oculta': false,
      });
      expect(p, {
        'intencion': 'caja_hoy',
        'pregunta': '¿Cuánto ingresó hoy?',
        'fijada': true,
        'oculta': false,
      });
    });

    test('recorta espacios de pregunta e intención', () {
      final p = payloadFaq({
        'intencion': ' agenda_manana ',
        'pregunta': '  ¿Qué citas hay mañana?  ',
        'fijada': false,
        'oculta': true,
      });
      expect(p['intencion'], 'agenda_manana');
      expect(p['pregunta'], '¿Qué citas hay mañana?');
      expect(p['fijada'], false);
      expect(p['oculta'], true);
    });

    test('valores ausentes → cadena vacía y banderas false', () {
      final p = payloadFaq({'intencion': 'saludo'});
      expect(p['pregunta'], '');
      expect(p['fijada'], false);
      expect(p['oculta'], false);
    });

    test('banderas no booleanas se normalizan a false', () {
      final p = payloadFaq({
        'intencion': 'plan',
        'pregunta': '¿Cuál es mi plan?',
        'fijada': 1,
        'oculta': 'sí',
      });
      expect(p['fijada'], false);
      expect(p['oculta'], false);
    });
  });
}
