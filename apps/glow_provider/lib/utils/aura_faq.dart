/// Payload para PUT /api/salon/:salonId/aura/faq a partir de una fila de la
/// curaduría de preguntas frecuentes de Aura (F5).
///
/// Recorta la pregunta y normaliza las banderas a bool; `intencion` viaja
/// siempre como texto.
Map<String, Object> payloadFaq(Map entry) {
  return <String, Object>{
    'intencion': '${entry['intencion'] ?? ''}'.trim(),
    'pregunta': '${entry['pregunta'] ?? ''}'.trim(),
    'fijada': entry['fijada'] == true,
    'oculta': entry['oculta'] == true,
  };
}
