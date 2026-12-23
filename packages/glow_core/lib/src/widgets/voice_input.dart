import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;
import 'package:permission_handler/permission_handler.dart';
import '../design/icons/glow_icon_adapter.dart';
import '../services/permission_rationale_service.dart';

/// VoiceInput widget.
/// Calls `onTranscript` with the final recognized text.
/// No other callbacks are exposed.

class VoiceInput extends StatefulWidget {
  final Function(String) onTranscript;

  const VoiceInput({
    super.key,
    required this.onTranscript,
  });

  @override
  _VoiceInputState createState() => _VoiceInputState();
}

class _VoiceInputState extends State<VoiceInput> {
  final stt.SpeechToText _speech = stt.SpeechToText();
  bool _isListening = false;
  bool _isError = false;
  final double _iconSize = 24.0;
  final String _semanticLabel = 'Voice Input';

  @override
  void initState() {
    super.initState();
  }

  Future<void> _startListening() async {
    if (!_isListening) {
      // FIX-FLUTTER-02: rationale en UI antes del prompt del SO.
      final isWeb = kIsWeb;
      final micStatus = await Permission.microphone.status;
      if (!mounted) return;
      if (micStatus.isPermanentlyDenied || micStatus.isRestricted) {
        final openSettings = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            title: Text(
              isWeb
                  ? 'Permiso de micrófono bloqueado en el navegador'
                  : 'Permiso de micrófono bloqueado',
            ),
            content: Text(
              isWeb
                  ? 'Para usar el dictado, permite el micrófono para este '
                      'sitio desde el menú de permisos junto a la dirección '
                      'del navegador y vuelve a intentarlo. También puedes '
                      'continuar escribiendo.'
                  : 'Para usar el dictado por voz, habilita el micrófono en '
                      'los ajustes de GlowApp. También puedes continuar '
                      'escribiendo.',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(dialogContext).pop(false),
                child: const Text('Ahora no'),
              ),
              FilledButton(
                onPressed: () => Navigator.of(dialogContext).pop(true),
                child: Text(isWeb ? 'Entendido' : 'Abrir ajustes'),
              ),
            ],
          ),
        );
        if (openSettings == true && !isWeb) await openAppSettings();
        return;
      }
      if (micStatus.isDenied) {
        final accepted = await PermissionRationaleService.showRationaleDialog(
          context,
          Permission.microphone,
        );
        if (!mounted || !accepted) return;
      }
      bool available = await _speech.initialize();
      if (!mounted) return;
      if (!available) {
        const message =
            'No se pudo iniciar la voz. Revisa los permisos de micrófono y '
            'reconocimiento de voz en Ajustes, o continúa escribiendo.';
        setState(() {
          _isError = true;
        });
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          const SnackBar(content: Text(message)),
        );
        return;
      }

      setState(() {
        _isListening = true;
        _isError = false;
      });

      // Si el sistema termina el dictado (silencio, cambio de pantalla...) el
      // botón vuelve a su estado normal.
      _speech.statusListener = (status) {
        if (!mounted) return;
        if ((status == 'done' || status == 'notListening') && _isListening) {
          setState(() => _isListening = false);
        }
      };

      await _speech.listen(
        listenOptions: stt.SpeechListenOptions(localeId: 'es-ES'),
        onResult: (result) {
          if (!_isListening) return;
          if (result.finalResult) {
            final texto = result.recognizedWords.trim();
            // Se detiene el reconocimiento al recibir el resultado final para
            // que no siga escribiendo en el campo después de enviar.
            _speech.stop();
            setState(() {
              _isListening = false;
            });
            if (texto.isNotEmpty) widget.onTranscript(texto);
          }
        },
      );
    }
  }

  void _cancelListening() {
    if (_isListening) {
      _speech.stop();
      setState(() {
        _isListening = false;
        _isError = false;
      });
      // No limpiar el TextField al cancelar
    }
  }

  @override
  void dispose() {
    _speech.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: _semanticLabel,
      child: GestureDetector(
        onTap: _startListening,
        onLongPress: _startListening,
        onLongPressUp: _cancelListening,
        child: Container(
          width: 48.0,
          height: 48.0,
          padding: const EdgeInsets.all(8.0),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: _isListening ? Colors.blue[50] : Colors.grey[200],
            border: Border.all(color: Colors.grey),
          ),
          child: _isError
              ? GlowIconAdapter.fallback(Icons.mic_off,
                  size: _iconSize, color: Colors.red)
              : GlowIconAdapter.fallback(
                  _isListening ? Icons.mic : Icons.mic_off,
                  size: _iconSize,
                  color: _isListening ? Colors.blue : Colors.grey,
                ),
        ),
      ),
    );
  }
}
