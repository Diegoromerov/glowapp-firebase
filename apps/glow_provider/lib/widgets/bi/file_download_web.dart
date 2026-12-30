import 'dart:html' as html;
import 'dart:typed_data';

/// Dispara la descarga en el navegador con Blob + anchor[download].
Future<void> triggerFileDownload(
  Uint8List bytes,
  String filename, {
  String mimeType = 'application/pdf',
}) async {
  final blob = html.Blob([bytes], mimeType);
  final url = html.Url.createObjectUrlFromBlob(blob);
  final anchor = html.AnchorElement(href: url)
    ..setAttribute('download', filename)
    ..style.display = 'none';
  html.document.body?.append(anchor);
  anchor.click();
  anchor.remove();
  // Dar tiempo al navegador a iniciar la descarga antes de revocar.
  await Future<void>.delayed(const Duration(milliseconds: 500));
  html.Url.revokeObjectUrl(url);
}
