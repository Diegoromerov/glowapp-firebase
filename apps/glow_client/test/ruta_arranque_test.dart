import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/main.dart';

void main() {
  group('rutaDeArranque', () {
    test('el enlace de invitación abre el registro', () {
      expect(
        rutaDeArranque(Uri.parse('https://x.app/#/register?ref=GLOW927E')),
        '/register?ref=GLOW927E',
      );
    });

    test('una ficha compartida abre su detalle', () {
      expect(
        rutaDeArranque(Uri.parse('https://x.app/#/provider-detail/7')),
        '/provider-detail/7',
      );
    });

    test('ruta limpia: /register?ref= abre el registro', () {
      expect(
        rutaDeArranque(Uri.parse('https://x.app/register?ref=GLOW6DF8')),
        '/register',
      );
    });

    test('la ruta limpia manda sobre el #/home que añade Flutter', () {
      expect(
        rutaDeArranque(Uri.parse('https://x.app/register?ref=GLOW6DF8#/home')),
        '/register',
      );
    });

    test('sin ruta en la URL, abre el inicio', () {
      expect(rutaDeArranque(Uri.parse('https://x.app/')), '/home');
      expect(rutaDeArranque(Uri.parse('https://x.app')), '/home');
    });

    test('el enlace limpio de invitación conserva el código inicial', () {
      expect(
        argumentosDeRutaDeArranque(
          Uri.parse('https://x.app/bienvenida-invitacion?codigo=QA123'),
        ),
        {'codigoInicial': 'QA123'},
      );
    });

    test('el enlace con fragmento entrega código/ref a la bienvenida', () {
      expect(
        argumentosDeRutaDeArranque(
          Uri.parse('https://x.app/#/bienvenida-invitacion?codigo=QA123'),
        ),
        {'codigoInicial': 'QA123'},
      );
      expect(
        argumentosDeRutaDeArranque(
          Uri.parse('https://x.app/#/bienvenida-invitacion?ref=QA456'),
        ),
        {'codigoInicial': 'QA456'},
      );
    });

    test('un fragmento vacío no rompe el arranque', () {
      expect(rutaDeArranque(Uri.parse('https://x.app/#')), '/home');
    });
  });

  group('esRutaDetallePrestador', () {
    test('acepta la ruta exacta y sus subrutas', () {
      expect(esRutaDetallePrestador('/provider-detail'), isTrue);
      expect(esRutaDetallePrestador('/provider-detail/14'), isTrue);
    });

    test('no confunde rutas desconocidas con el detalle del prestador', () {
      expect(esRutaDetallePrestador('/provider-detailing'), isFalse);
      expect(esRutaDetallePrestador('/provider-detail-14'), isFalse);
      expect(esRutaDetallePrestador('/provider-details/14'), isFalse);
    });
  });
}
