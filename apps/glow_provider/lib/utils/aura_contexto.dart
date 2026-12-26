// apps/glow_provider/lib/utils/aura_contexto.dart
//
// ¿Debe la barra Aura enviar el contexto de aclaración pendiente con el
// mensaje nuevo? Solo si el contexto no expiró y el mensaje parece una
// respuesta corta (no una consulta de negocio ni un saludo). Misma regla que
// el backend (auraSalonController.askAura), espejo en el cliente.

final _consultaNueva = RegExp(
  r'^(cuanto|cuantos|cuantas|que|como|quien|cual|muestra|muestrame|lista|listar|hay|tengo|tenemos|debo|hola|buenas|buenos|gracias)\b',
  caseSensitive: false,
);

String _normalizar(String s) {
  const con = 'áàäâãéèëêíìïîóòöôõúùüûñç';
  const sin = 'aaaaaeeeeiiiiooooouuuunc';
  final b = StringBuffer();
  for (final r in s.toLowerCase().runes) {
    final ch = String.fromCharCode(r);
    final i = con.indexOf(ch);
    b.write(i >= 0 ? sin[i] : ch);
  }
  return b
      .toString()
      .replaceAll(RegExp(r'[^a-z0-9\s]'), ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
}

bool usarContextoAura({
  required String pregunta,
  String? contexto,
  DateTime? hasta,
  DateTime? ahora,
}) {
  final ctx = (contexto ?? '').trim();
  if (ctx.isEmpty) return false;
  final ahoraReal = ahora ?? DateTime.now();
  if (hasta != null && ahoraReal.isAfter(hasta)) return false;
  final q = pregunta.trim();
  if (q.isEmpty || q.length > 80) return false;
  if (_consultaNueva.hasMatch(_normalizar(q))) return false;
  return true;
}
