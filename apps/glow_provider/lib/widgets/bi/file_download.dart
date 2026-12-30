// Descarga de archivos binarios (PDF) — implementación condicional:
// en web usa Blob + anchor; en plataformas nativas usa Printing.sharePdf.
export 'file_download_stub.dart'
    if (dart.library.html) 'file_download_web.dart';
