// apps/glow_provider/lib/utils/aura_textos.dart
//
// Traduce los errores de la barra «Aura en el salón» a mensajes para el
// usuario. El backend responde códigos (AURA_ENTITLEMENT_REQUIRED, …) cuando
// falta plan, cuota o contexto; antes la hoja mostraba el código crudo.

/// Mensaje legible para el cuerpo de error de `/aura/ask` o `/aura/confirm`.
String mensajeErrorAura(dynamic res) {
  if (res is Map) {
    final code = (res['error'] ?? '').toString().trim();
    final msg = (res['message'] ?? '').toString().trim();
    switch (code) {
      case 'AURA_ENTITLEMENT_REQUIRED':
        return msg.isNotEmpty
            ? msg
            : 'Tu plan actual no incluye Aura para el negocio.';
      case 'AURA_QUOTA_EXCEEDED':
        return msg.isNotEmpty
            ? msg
            : 'Alcanzaste el límite mensual de consultas de Aura.';
      case 'AURA_QUOTA_UNAVAILABLE':
        return 'No pude validar tu acceso a Aura. Inténtalo de nuevo.';
      case 'AURA_SAAS_CONTEXT':
        return msg.isNotEmpty
            ? msg
            : 'Selecciona un salón activo con acceso a Aura para el negocio.';
      case '':
        break;
      default:
        // Errores con texto ya legible (p. ej. "La propuesta ya fue resuelta.")
        // no son códigos en MAYÚSCULAS: se muestran tal cual.
        if (RegExp(r'^[A-Z0-9_]+$').hasMatch(code)) break;
        return code;
    }
  }
  return 'Aura no pudo responder.';
}
