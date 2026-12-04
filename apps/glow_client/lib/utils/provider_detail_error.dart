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
  return const ProviderDetailLoadError(
    title: 'Sin Conexión a Internet',
    message:
        'No pudimos cargar la información del profesional. Verifica tu conexión e intenta de nuevo.',
    isNotFound: false,
  );
}
