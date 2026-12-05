import 'package:glow_core/glow_core.dart' show mensajeHumano;

class ProviderDetailLoadError {
  const ProviderDetailLoadError({
    required this.title,
    required this.message,
    required this.isNotFound,
  });

  final String title;
  final String message;
  final bool isNotFound;
}

ProviderDetailLoadError providerDetailLoadError(Object error) {
  final normalized = error.toString().toLowerCase();
  final isNotFound = normalized.contains('404') ||
      normalized.contains('no encontrado') ||
      normalized.contains('not found');

  if (isNotFound) {
    return const ProviderDetailLoadError(
      title: 'Profesional no encontrado',
      message: 'No encontramos este profesional.',
      isNotFound: true,
    );
  }

  return ProviderDetailLoadError(
    title: 'No pudimos cargar el perfil',
    message: mensajeHumano(error),
    isNotFound: false,
  );
}
