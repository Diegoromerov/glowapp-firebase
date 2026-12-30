import 'dart:typed_data';

import 'package:printing/printing.dart';

/// En plataformas nativas comparte/guarda el PDF con el diálogo del sistema.
Future<void> triggerFileDownload(
  Uint8List bytes,
  String filename, {
  String mimeType = 'application/pdf',
}) async {
  await Printing.sharePdf(bytes: bytes, filename: filename);
}
