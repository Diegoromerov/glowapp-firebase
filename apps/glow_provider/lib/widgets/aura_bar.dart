// lib/widgets/aura_bar.dart
// Aura en el salón — barra de consulta que reemplaza el icono «?» del AppBar.
//
//  F1: hoja con «Preguntas frecuentes de tu salón», respuestas de lectura
//      (caja, agenda, liquidaciones) y campo de texto.
//  F2: dictado por voz (tocar para iniciar / tocar para detener y enviar),
//      lectura en voz alta de la respuesta (con detener / repetir), chips de
//      acción (Ver en Caja / Abrir Agenda / Ver Liquidaciones) y curaduría de
//      las preguntas frecuentes para dueño/admin (fijar / ocultar).
//  F3: propuestas de escritura con tarjeta de confirmación (movimiento de caja,
//      servicio sin cita, adelanto) y botón «Abrir chat completo» (Copilot).

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;

import 'package:glow_core/core/theme/tokens.dart';
import 'package:glow_core/glow_core.dart'
    show ApiService, PermissionRationaleService, mensajeHumano;

import '../screens/provider/provider_ai_copilot_screen.dart';
import '../utils/aura_contexto.dart';
import '../utils/aura_faq.dart';
import '../utils/aura_textos.dart';

/// Barra compacta del AppBar: lupa + «Pregúntale a Aura» + micrófono.
/// En pantallas angostas muestra sólo los iconos.
class AuraBar extends StatelessWidget {
  final int? salonId;

  /// Acción de navegación pedida por los chips de la respuesta
  /// ('abrir_caja', 'abrir_agenda', 'abrir_liquidaciones').
  final void Function(String accion)? onAccion;

  /// Si el plan del salón incluye Aura para el negocio (AURA_BUSINESS). Cuando
  /// es false la barra explica el plan y lleva a Plan y facturación.
  final bool permitido;

  /// Navegación a Plan y facturación (upsell de Aura).
  final VoidCallback? onAbrirPlanes;

  const AuraBar({
    super.key,
    required this.salonId,
    this.onAccion,
    this.permitido = true,
    this.onAbrirPlanes,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final ancho = MediaQuery.of(context).size.width;
    final mostrarTexto = ancho >= 430;
    final activo = salonId != null;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: Material(
        color: t.surfaceLevel1,
        shape: const StadiumBorder(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: activo
              ? () => permitido ? _abrir(context) : _mostrarUpsell(context)
              : null,
          child: Container(
            height: 34,
            padding: EdgeInsets.symmetric(horizontal: mostrarTexto ? 10 : 8),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: t.borderSubtle),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.search_rounded,
                    size: 18,
                    color: activo ? t.textPrimary : t.textSecondary),
                if (mostrarTexto) ...[
                  const SizedBox(width: 6),
                  Text(
                    'Pregúntale a Aura',
                    style: TypographyTokens.bodySmall(t).copyWith(
                      fontSize: 12,
                      color: t.textSecondary,
                    ),
                  ),
                ],
                const SizedBox(width: 6),
                Icon(
                  Icons.mic_none_rounded,
                  size: 18,
                  color: activo ? t.brandPrimary : t.textSecondary,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// El plan no incluye Aura para el negocio: se explica y se ofrece ir a
  /// Plan y facturación en vez de mandar la consulta al backend.
  Future<void> _mostrarUpsell(BuildContext context) async {
    final ir = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape:
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        title: const Row(
          children: [
            Icon(Icons.auto_awesome, size: 20, color: Color(0xFFC5A052)),
            SizedBox(width: 8),
            Expanded(child: Text('Aura para el negocio')),
          ],
        ),
        content: const Text(
          'Tu plan actual no incluye Aura para el negocio. '
          'Puedes activarla desde Plan y facturación.',
          style: TextStyle(fontSize: 13),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cerrar'),
          ),
          if (onAbrirPlanes != null)
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: const Color(0xFF3A2E24),
                foregroundColor: Colors.white,
              ),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Ver planes'),
            ),
        ],
      ),
    );
    if (ir == true) onAbrirPlanes?.call();
  }

  Future<void> _abrir(BuildContext context) async {
    final id = salonId;
    if (id == null) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        final mq = MediaQuery.of(ctx);
        return Padding(
          padding: EdgeInsets.only(bottom: mq.viewInsets.bottom),
          child: SizedBox(
            height: mq.size.height * 0.75,
            child: AuraSheet(
                salonId: id, onAccion: onAccion, onAbrirPlanes: onAbrirPlanes),
          ),
        );
      },
    );
  }
}

/// Hoja de conversación con Aura: preguntas frecuentes, respuestas, voz y
/// chips de acción.
class AuraSheet extends StatefulWidget {
  final int salonId;
  final void Function(String accion)? onAccion;
  final VoidCallback? onAbrirPlanes;

  const AuraSheet({
    super.key,
    required this.salonId,
    this.onAccion,
    this.onAbrirPlanes,
  });

  @override
  State<AuraSheet> createState() => _AuraSheetState();
}

class _AuraSheetState extends State<AuraSheet> {
  static const List<String> _sugerenciasBase = [
    '¿Cuánto ingresó hoy?',
    '¿Qué citas hay hoy?',
    '¿Qué citas hay mañana?',
    '¿Cuánto debo liquidar este periodo?',
    '¿Hay stock bajo?',
    '¿Quiénes son mis clientes más frecuentes?',
    '¿Cuál es mi plan?',
  ];

  final TextEditingController _ctrl = TextEditingController();
  final ScrollController _scroll = ScrollController();
  final stt.SpeechToText _speech = stt.SpeechToText();
  final FlutterTts _tts = FlutterTts();

  final List<Map<String, dynamic>> _hilos = [];
  // Contexto de aclaración para acciones: si la respuesta anterior fue
  // accion_incompleta ("¿Cuál servicio?"), la siguiente pregunta se envía junto
  // con esta para completar la propuesta.
  String? _contextoAccion;
  DateTime? _contextoHasta;
  List<Map<String, dynamic>> _faq = const [];
  bool _puedeCurar = false;
  bool _cargandoFaq = true;
  bool _enviando = false;
  // Cuota de Aura del plan (uso_aura de la última respuesta): {usado, limite}.
  Map<String, dynamic>? _usoAura;

  bool _escuchando = false;
  bool _ttsListo = false;
  bool _leerRespuestas = true;
  bool _hablando = false;
  bool _vozAplicada = false;

  @override
  void initState() {
    super.initState();
    _cargarFaq();
    _initTts();
    _cargarPrefVoz();
  }

  // F5: la preferencia «leer respuestas en voz alta» se conserva entre
  // sesiones (SharedPreferences, default true).
  static const _prefLeer = 'leer_respuestas_aura';

  Future<void> _cargarPrefVoz() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final v = prefs.getBool(_prefLeer);
      if (!mounted || v == null) return;
      setState(() => _leerRespuestas = v);
    } catch (_) {}
  }

  Future<void> _guardarPrefVoz(bool valor) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefLeer, valor);
    } catch (_) {}
  }

  @override
  void dispose() {
    _speech.stop();
    _tts.stop();
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _initTts() async {
    try {
      await _tts.setLanguage('es-CO');
      // En web utterance.rate=1 es la velocidad normal (0.5 sonaría lenta y
      // robótica); en Android/iOS 0.5 ya es la velocidad natural.
      await _tts.setSpeechRate(kIsWeb ? 0.95 : 0.5);
      await _tts.setPitch(1.0);
      await _tts.setVolume(1.0);
      await _tts.awaitSpeakCompletion(false);
      _tts.setCompletionHandler(() {
        if (mounted) setState(() => _hablando = false);
      });
      _tts.setCancelHandler(() {
        if (mounted) setState(() => _hablando = false);
      });
      _tts.setErrorHandler((dynamic _) {
        if (mounted) setState(() => _hablando = false);
      });
      // Voz preferida: femenina y de español latinoamericano (no de España).
      await _elegirVozLatinaFemenina();
      if (mounted) setState(() => _ttsListo = true);
    } catch (_) {
      // Sin TTS disponible: Aura responde sólo en texto.
    }
  }

  /// Busca en las voces del dispositivo la mejor para Aura: español de
  /// Latinoamérica primero (Colombia, 419, México/EE.UU., resto de LatAm) y,
  /// dentro de esas, una voz femenina. España queda como último recurso.
  Future<void> _elegirVozLatinaFemenina() async {
    const preferidosLatam = [
      'es-co', 'es-419', 'es-mx', 'es-us', 'es-ar', 'es-cl', 'es-pe', 'es-ve',
      'es-ec', 'es-cr', 'es-pa', 'es-do', 'es-pr', 'es-gt', 'es-hn', 'es-sv',
      'es-ni', 'es-bo', 'es-py', 'es-uy', 'es-cu',
    ];
    const nombresFemeninos = [
      'paulina', 'mónica', 'monica', 'luciana', 'valentina', 'camila',
      'sofía', 'sofia', 'mariana', 'isabela', 'isabella', 'daniela',
      'carolina', 'verónica', 'veronica', 'helena', 'laura', 'karen',
      'angélica', 'angelica', 'paula', 'elena', 'lucía', 'lucia', 'ximena',
      'renata', 'alejandra', 'andrea', 'gabriela', 'fernanda', 'jimena',
      'sabina', 'matilde', 'catalina', 'beatriz', 'clara', 'irene',
    ];

    int puntuar(Map<String, dynamic> v) {
      final locale =
          (v['locale'] ?? '').toString().toLowerCase().replaceAll('_', '-');
      final name = (v['name'] ?? '').toString().toLowerCase();
      if (!locale.startsWith('es')) return -1;
      int s = 0;
      if (locale.startsWith('es-co')) {
        s += 100;
      } else if (locale.startsWith('es-419')) {
        s += 95;
      } else if (locale.startsWith('es-mx') || locale.startsWith('es-us')) {
        s += 90;
      } else if (preferidosLatam.any((l) => locale.startsWith(l))) {
        s += 70;
      } else if (locale.startsWith('es-es')) {
        s += 10; // España: último recurso
      } else {
        s += 40;
      }
      if (nombresFemeninos.any((n) => name.contains(n))) s += 50;
      if (name.contains('female') || name.contains('femenin')) s += 45;
      if (name.contains('male') || name.contains('masculin') || name.contains('hombre')) {
        s -= 25;
      }
      // Preferir la voz instalada (local, sin red) a la que requiere internet.
      if (name.contains('local')) s += 3;
      return s;
    }

    try {
      var crudas = await _tts.getVoices;
      // En web la lista de voces puede llegar vacía la primera vez
      // (speechSynthesis carga las voces de forma asíncrona): reintentar.
      for (var intento = 0; intento < 6; intento++) {
        if (crudas is List && crudas.isNotEmpty) break;
        await Future<void>.delayed(const Duration(milliseconds: 400));
        crudas = await _tts.getVoices;
      }
      final voces = <Map<String, dynamic>>[];
      if (crudas is List) {
        for (final v in crudas) {
          if (v is Map) voces.add(Map<String, dynamic>.from(v));
        }
      }
      Map<String, dynamic>? mejor;
      var mejorPuntaje = -1;
      for (final v in voces) {
        final p = puntuar(v);
        if (p > mejorPuntaje) {
          mejorPuntaje = p;
          mejor = v;
        }
      }
      if (mejor != null && mejorPuntaje > 0) {
        final locale = '${mejor['locale'] ?? 'es-CO'}';
        final nombre = '${mejor['name'] ?? ''}';
        // 1) setLanguage fija utterance.lang en español (en web setVoice solo
        //    cambia la voz, no el idioma), 2) setVoice deja la voz femenina
        //    exacta elegida (va después para no ser pisada por setLanguage).
        try {
          await _tts.setLanguage(locale);
        } catch (_) {}
        try {
          await _tts.setVoice({'name': nombre, 'locale': locale});
        } catch (_) {}
        _vozAplicada = true;
        return;
      }
      // Sin catálogo de voces: buscar cualquier idioma español disponible.
      try {
        final langs = await _tts.getLanguages;
        if (langs is List) {
          const orden = ['es-CO', 'es-419', 'es-MX', 'es-US', 'es-ES'];
          for (final preferido in orden) {
            for (final l in langs) {
              if ('$l'.toLowerCase() == preferido.toLowerCase()) {
                await _tts.setLanguage('$l');
                _vozAplicada = true;
                return;
              }
            }
          }
          for (final l in langs) {
            if ('$l'.toLowerCase().startsWith('es')) {
              await _tts.setLanguage('$l');
              _vozAplicada = true;
              return;
            }
          }
        }
      } catch (_) {}
    } catch (_) {
      // Sin catálogo de voces: queda el idioma es-CO por defecto.
    }
  }

  Future<void> _leerEnVozAlta(String texto) async {
    final limpio = texto.trim();
    if (!_ttsListo || limpio.isEmpty) return;
    try {
      // Si la voz no se pudo fijar al abrir la hoja (p. ej. en web las voces
      // cargan tarde), se reintenta justo antes de hablar.
      if (!_vozAplicada) {
        await _elegirVozLatinaFemenina();
      }
      await _tts.stop();
      await Future<void>.delayed(const Duration(milliseconds: 60));
      if (mounted) setState(() => _hablando = true);
      await _tts.speak(limpio);
    } catch (_) {
      if (mounted) setState(() => _hablando = false);
    }
  }

  Future<void> _detenerVoz() async {
    try {
      await _tts.stop();
    } catch (_) {}
    if (mounted) setState(() => _hablando = false);
  }

  // ── Lectura natural de montos en pesos colombianos ────────────────────────
  // La voz lee «$420.000» como «cuatrocientos veinte mil dólares». Para la
  // lectura en voz alta se convierte el monto a palabras + «pesos colombianos»
  // (el texto en pantalla no cambia).

  static const List<String> _unidadesPalabra = [
    'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho',
    'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis',
    'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno',
    'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis',
    'veintisiete', 'veintiocho', 'veintinueve',
  ];
  static const List<String> _decenasPalabra = [
    '', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta',
    'ochenta', 'noventa',
  ];
  static const List<String> _centenasPalabra = [
    '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
    'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
  ];

  static String _hasta999Palabras(int n) {
    if (n <= 0) return '';
    if (n == 100) return 'cien';
    final c = n ~/ 100;
    final r = n % 100;
    final partes = <String>[];
    if (c > 0) partes.add(_centenasPalabra[c]);
    if (r > 0) {
      if (r < 30) {
        partes.add(_unidadesPalabra[r]);
      } else {
        final d = r ~/ 10;
        final u = r % 10;
        partes.add(u == 0
            ? _decenasPalabra[d]
            : '${_decenasPalabra[d]} y ${_unidadesPalabra[u]}');
      }
    }
    return partes.join(' ');
  }

  /// Cardinal en español para montos de caja (0 … 999.999.999).
  static String? _numeroEnPalabras(int n) {
    if (n < 0 || n >= 1000000000) return null;
    if (n == 0) return 'cero';
    final partes = <String>[];
    final millones = n ~/ 1000000;
    final miles = (n % 1000000) ~/ 1000;
    final resto = n % 1000;
    if (millones > 0) {
      if (millones == 1) {
        partes.add('un millón');
      } else {
        partes.add('${_hasta999Palabras(millones)} millones');
      }
    }
    if (miles > 0) {
      if (miles == 1) {
        partes.add('mil');
      } else {
        // «veintiuno mil» → «veintiún mil», «treinta y uno mil» → «...ún mil»
        final t = _hasta999Palabras(miles).replaceFirst(RegExp(r'uno$'), 'ún');
        partes.add('$t mil');
      }
    }
    if (resto > 0) partes.add(_hasta999Palabras(resto));
    return partes.join(' ');
  }

  /// Reemplaza «$420.000» (y «-$50.000») por «cuatrocientos veinte mil pesos
  /// colombianos» para la lectura en voz alta.
  static String _textoParaVoz(String texto) {
    final re = RegExp(r'-?\s?\$\s?([0-9][0-9\.]*)');
    return texto.replaceAllMapped(re, (m) {
      final completo = m.group(0) ?? '';
      final negativo = completo.trimLeft().startsWith('-');
      final crudo = (m.group(1) ?? '').replaceAll('.', '');
      final numero = int.tryParse(crudo);
      if (numero == null) return completo;
      final palabras = _numeroEnPalabras(numero);
      if (palabras == null) return completo;
      return '${negativo ? 'menos ' : ''}$palabras pesos colombianos';
    });
  }

  List<String> get _preguntasVisibles {
    final visibles = <String>[];
    for (final f in _faq) {
      if (f['oculta'] == true) continue;
      final p = (f['pregunta'] ?? '').toString().trim();
      if (p.isNotEmpty) visibles.add(p);
    }
    return visibles.isEmpty ? _sugerenciasBase : visibles;
  }

  Future<void> _cargarFaq() async {
    try {
      final res = await ApiService.get('/api/salon/${widget.salonId}/aura/faq');
      if (!mounted) return;
      final lista = <Map<String, dynamic>>[];
      var puedeCurar = false;
      if (res is Map && res['success'] == true) {
        puedeCurar = res['puede_curar'] == true;
        if (res['frecuentes'] is List) {
          for (final f in (res['frecuentes'] as List)) {
            if (f is Map) lista.add(Map<String, dynamic>.from(f));
          }
        }
      }
      setState(() {
        _faq = lista;
        _puedeCurar = puedeCurar;
        _cargandoFaq = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _faq = const [];
        _cargandoFaq = false;
      });
    }
  }

  void _scrollAbajo() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _toggleEscucha() async {
    if (_escuchando) {
      await _speech.stop();
      if (!mounted) return;
      setState(() => _escuchando = false);
      final texto = _ctrl.text.trim();
      if (texto.isNotEmpty) {
        await _preguntar(texto, canal: 'voz');
      }
      return;
    }

    // Permisos de micrófono (mismo patrón que VoiceInput).
    final micStatus = await Permission.microphone.status;
    if (!mounted) return;
    if (micStatus.isPermanentlyDenied || micStatus.isRestricted) {
      final abrirAjustes = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: Text(
            kIsWeb
                ? 'Permiso de micrófono bloqueado en el navegador'
                : 'Permiso de micrófono bloqueado',
          ),
          content: Text(
            kIsWeb
                ? 'Para usar el dictado, permite el micrófono para este sitio desde el menú de permisos junto a la dirección del navegador y vuelve a intentarlo. También puedes escribir tu pregunta.'
                : 'Para usar el dictado por voz, habilita el micrófono en los ajustes de GlowApp. También puedes escribir tu pregunta.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('Ahora no'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: Text(kIsWeb ? 'Entendido' : 'Abrir ajustes'),
            ),
          ],
        ),
      );
      if (abrirAjustes == true && !kIsWeb) await openAppSettings();
      return;
    }
    if (micStatus.isDenied) {
      final aceptado = await PermissionRationaleService.showRationaleDialog(
        context,
        Permission.microphone,
      );
      if (!mounted || !aceptado) return;
    }

    final disponible = await _speech.initialize();
    if (!mounted) return;
    if (!disponible) {
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(
          content: Text(
              'No se pudo iniciar el micrófono. Revisa los permisos de voz o escribe tu pregunta.'),
        ),
      );
      return;
    }
    if (_hablando) await _detenerVoz();

    // speech_to_text 7.5: el estado llega por `statusListener` (no por listen).
    _speech.statusListener = (status) {
      if (!mounted) return;
      if (status == 'done' && _escuchando) {
        setState(() => _escuchando = false);
      }
    };

    setState(() {
      _escuchando = true;
      _ctrl.clear();
    });
    await _speech.listen(
      listenOptions: stt.SpeechListenOptions(localeId: 'es-CO'),
      onResult: (result) {
        if (!mounted || !_escuchando) return;
        setState(() => _ctrl.text = result.recognizedWords);
      },
    );
  }

  Future<void> _preguntar(String texto, {String canal = 'texto'}) async {
    final q = texto.trim();
    if (q.isEmpty || _enviando) return;
    // Si se envía mientras el dictado sigue activo (botón enviar o Enter), hay
    // que detener el micrófono antes de limpiar: si no, el siguiente resultado
    // vuelve a escribir el texto en la barra.
    if (_escuchando) {
      try {
        await _speech.stop();
      } catch (_) {}
      if (mounted) setState(() => _escuchando = false);
    }
    _ctrl.clear();
    final contextoEnviar = usarContextoAura(
      pregunta: q,
      contexto: _contextoAccion,
      hasta: _contextoHasta,
    )
        ? _contextoAccion
        : null;
    if (contextoEnviar == null) {
      _contextoAccion = null;
      _contextoHasta = null;
    }
    setState(() {
      _hilos.add({'pregunta': q, 'respuesta': null, 'error': null, 'voz': ''});
      _enviando = true;
    });
    _scrollAbajo();
    try {
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/aura/ask',
        {
          'question': q,
          'canal': canal,
          if (contextoEnviar != null) 'contexto': contextoEnviar,
        },
      );
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        final resp = Map<String, dynamic>.from(res);
        final intent = (resp['intent'] ?? '').toString();
        if (intent == 'accion_incompleta') {
          final base = _contextoAccion != null ? '$_contextoAccion ' : '';
          final acumulado = ('$base$q').trim();
          _contextoAccion = acumulado.substring(
              0, acumulado.length > 280 ? 280 : acumulado.length);
          _contextoHasta = DateTime.now().add(const Duration(minutes: 3));
        } else {
          _contextoAccion = null;
          _contextoHasta = null;
        }
        final detalle = (resp['detalle'] as List?) ?? const [];
        final vozPlano = <String>[
          (resp['texto'] ?? '').toString(),
          ...detalle.take(2).map((d) => d.toString()),
        ].where((s) => s.trim().isNotEmpty).join('. ');
        final voz = _textoParaVoz(vozPlano);
        setState(() {
          _hilos[_hilos.length - 1]['respuesta'] = resp;
          _hilos[_hilos.length - 1]['voz'] = voz;
          final uso = resp['uso_aura'];
          if (uso is Map) _usoAura = Map<String, dynamic>.from(uso);
          _enviando = false;
        });
        if (_leerRespuestas && voz.isNotEmpty) {
          _leerEnVozAlta(voz);
        }
      } else {
        setState(() {
          _hilos[_hilos.length - 1]['error'] = mensajeErrorAura(res);
          if (res is Map && res['upgradeUrl'] != null) {
            _hilos[_hilos.length - 1]['upgradeUrl'] = res['upgradeUrl'];
          }
          _enviando = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _hilos[_hilos.length - 1]['error'] =
            'No se pudo conectar con Aura: ${mensajeHumano(e)}';
        _enviando = false;
      });
    }
    _scrollAbajo();
  }

  /// F3: confirma o cancela una propuesta de acción y agrega la respuesta.
  Future<void> _confirmar(Map<String, dynamic> h, bool confirmar) async {
    final resp = h['respuesta'] as Map<String, dynamic>?;
    final prop = resp?['propuesta'];
    if (prop is! Map || _enviando) return;
    final token = (prop['token'] ?? '').toString();
    if (token.isEmpty) return;
    _detenerVoz();
    setState(() {
      h['propuestaEstado'] = 'EN_CURSO';
      _enviando = true;
    });
    try {
      final res = await ApiService.post(
        '/api/salon/${widget.salonId}/aura/confirm',
        {'token': token, 'confirmar': confirmar},
      );
      if (!mounted) return;
      if (res is Map && res['success'] == true) {
        final r = Map<String, dynamic>.from(res);
        final estado = (r['estado'] ?? '').toString();
        final detalle = (r['detalle'] as List?) ?? const [];
        final voz = _textoParaVoz(<String>[
          (r['texto'] ?? '').toString(),
          ...detalle.take(2).map((d) => d.toString()),
        ].where((s) => s.trim().isNotEmpty).join('. '));
        setState(() {
          h['propuestaEstado'] = estado;
          _hilos.add({
            'pregunta': confirmar ? 'Sí, confirmo' : 'No, cancelar',
            'respuesta': r,
            'error': null,
            'voz': voz,
          });
          _enviando = false;
        });
        if (_leerRespuestas && voz.isNotEmpty) {
          _leerEnVozAlta(voz);
        }
      } else {
        setState(() {
          h['propuestaEstado'] = 'ERROR';
          h['propuestaError'] = mensajeErrorAura(res);
          _enviando = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        h['propuestaEstado'] = 'ERROR';
        h['propuestaError'] = 'No se pudo conectar: ${mensajeHumano(e)}';
        _enviando = false;
      });
    }
    _scrollAbajo();
  }

  Future<void> _abrirCuraduriaFaq() async {
    final t = Token.of(context);
    final estado = <String, Map<String, dynamic>>{};
    for (final f in _faq) {
      final intencion = '${f['intencion'] ?? ''}';
      if (intencion.isEmpty) continue;
      estado[intencion] = {
        'intencion': intencion,
        'pregunta': '${f['pregunta'] ?? ''}',
        'fijada': f['fijada'] == true,
        'oculta': f['oculta'] == true,
      };
    }
    if (estado.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text('Aún no hay preguntas frecuentes para editar.')),
      );
      return;
    }
    final guardar = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setD) {
            return AlertDialog(
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(24)),
              title: const Text('Configuración de Aura'),
              content: SizedBox(
                width: 380,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Toca una pregunta para renombrarla; fija las que quieres arriba u oculta las que no quieras mostrar.',
                      style: TextStyle(fontSize: 12),
                    ),
                    const SizedBox(height: 8),
                    Flexible(
                      child: ListView(
                        shrinkWrap: true,
                        children: estado.entries.map((e) {
                          final v = e.value;
                          final fijada = v['fijada'] == true;
                          final oculta = v['oculta'] == true;
                          return ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: TextFormField(
                              initialValue: '${v['pregunta']}',
                              style: TextStyle(
                                fontSize: 13,
                                color: oculta ? t.textSecondary : t.textPrimary,
                              ),
                              decoration: const InputDecoration(
                                isDense: true,
                                contentPadding: EdgeInsets.symmetric(
                                    horizontal: 8, vertical: 6),
                                border: OutlineInputBorder(),
                              ),
                              onChanged: (txt) => v['pregunta'] = txt,
                            ),
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                IconButton(
                                  tooltip: fijada
                                      ? 'Quitar de fijadas'
                                      : 'Fijar arriba',
                                  visualDensity: VisualDensity.compact,
                                  icon: Icon(
                                    fijada
                                        ? Icons.push_pin
                                        : Icons.push_pin_outlined,
                                    size: 18,
                                    color: fijada
                                        ? t.brandPrimary
                                        : t.textSecondary,
                                  ),
                                  onPressed: () =>
                                      setD(() => v['fijada'] = !fijada),
                                ),
                                IconButton(
                                  tooltip: oculta ? 'Mostrar' : 'Ocultar',
                                  visualDensity: VisualDensity.compact,
                                  icon: Icon(
                                    oculta
                                        ? Icons.visibility_off
                                        : Icons.visibility,
                                    size: 18,
                                    color: oculta
                                        ? const Color(0xFF9E4B3D)
                                        : t.textSecondary,
                                  ),
                                  onPressed: () =>
                                      setD(() => v['oculta'] = !oculta),
                                ),
                              ],
                            ),
                          );
                        }).toList(),
                      ),
                    ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Cancelar'),
                ),
                FilledButton(
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xFF3A2E24),
                    foregroundColor: Colors.white,
                  ),
                  onPressed: () => Navigator.pop(ctx, true),
                  child: const Text('Guardar'),
                ),
              ],
            );
          },
        );
      },
    );
    if (guardar != true) return;
    // F5: si un PUT falla, se sigue con los demás y al final se recarga la FAQ
    // para reflejar exactamente lo que quedó aplicado; se avisa del error.
    String? primerError;
    var fallos = 0;
    for (final e in estado.entries) {
      try {
        await ApiService.put(
          '/api/salon/${widget.salonId}/aura/faq',
          payloadFaq(e.value),
        );
      } catch (err) {
        fallos += 1;
        primerError ??= mensajeHumano(err);
      }
    }
    await _cargarFaq();
    if (fallos > 0 && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(fallos == 1
              ? 'No se pudo guardar 1 pregunta: ${primerError ?? 'error'}'
              : 'No se pudieron guardar $fallos preguntas: ${primerError ?? 'error'}'),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  Widget _burbuja(Token t, Map<String, dynamic> h) {
    final pregunta = (h['pregunta'] ?? '').toString();
    final resp = h['respuesta'] as Map<String, dynamic>?;
    final error = h['error'] as String?;
    final voz = (h['voz'] ?? '').toString();
    final detalle = (resp?['detalle'] as List?) ?? const [];
    final acciones = (resp?['acciones'] as List?) ?? const [];
    final propRaw = resp?['propuesta'];
    final propMap = propRaw is Map ? Map<String, dynamic>.from(propRaw) : null;
    final propEstado = (h['propuestaEstado'] ?? '').toString();
    final periodo = resp?['periodo'];
    final fuente = resp?['fuente'];
    final meta = <String>[
      if (fuente != null) 'Fuente: $fuente',
      if (periodo is Map)
        'Periodo: ${periodo['etiqueta'] ?? ''} (${periodo['desde'] ?? ''} → ${periodo['hasta'] ?? ''})',
    ].join(' · ');

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(
            alignment: Alignment.centerRight,
            child: Container(
              margin: const EdgeInsets.only(bottom: 6, left: 40),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFF3A2E24),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Text(
                pregunta,
                style: const TextStyle(color: Colors.white, fontSize: 13),
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: t.surfaceLevel1,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: t.borderSubtle),
            ),
            child: error != null
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        error,
                        style:
                            TextStyle(fontSize: 13, color: t.textSecondary),
                      ),
                      if (h['upgradeUrl'] != null &&
                          widget.onAbrirPlanes != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: TextButton(
                            style: TextButton.styleFrom(
                              padding: EdgeInsets.zero,
                              visualDensity: VisualDensity.compact,
                            ),
                            onPressed: widget.onAbrirPlanes,
                            child: const Text('Ver planes'),
                          ),
                        ),
                    ],
                  )
                : resp == null
                    ? Row(
                        children: [
                          const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            'Aura está consultando…',
                            style: TextStyle(
                                fontSize: 12, color: t.textSecondary),
                          ),
                        ],
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Text(
                                  (resp['texto'] ?? '').toString(),
                                  style: TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                    color: t.textPrimary,
                                  ),
                                ),
                              ),
                              if (voz.isNotEmpty)
                                IconButton(
                                  tooltip: 'Repetir en voz alta',
                                  visualDensity: VisualDensity.compact,
                                  constraints: const BoxConstraints(
                                      minWidth: 30, minHeight: 30),
                                  padding: EdgeInsets.zero,
                                  icon: Icon(
                                    Icons.volume_up_rounded,
                                    size: 18,
                                    color: t.textSecondary,
                                  ),
                                  onPressed: () => _leerEnVozAlta(voz),
                                ),
                            ],
                          ),
                          if (detalle.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            ...detalle.map((d) => Padding(
                                  padding: const EdgeInsets.only(bottom: 2),
                                  child: Text(
                                    '• $d',
                                    style: TextStyle(
                                        fontSize: 12, color: t.textPrimary),
                                  ),
                                )),
                          ],
                          if (meta.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(
                              meta,
                              style: TextStyle(
                                  fontSize: 10, color: t.textSecondary),
                            ),
                          ],
                          if (acciones.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: acciones
                                  .whereType<Map>()
                                  .map((a) => ActionChip(
                                        avatar: Icon(
                                          Icons.arrow_forward_rounded,
                                          size: 14,
                                          color: t.brandPrimary,
                                        ),
                                        label: Text(
                                          (a['label'] ?? 'Abrir').toString(),
                                          style: const TextStyle(fontSize: 12),
                                        ),
                                        onPressed: () {
                                          final id =
                                              (a['id'] ?? '').toString();
                                          Navigator.pop(context);
                                          widget.onAccion?.call(id);
                                        },
                                      ))
                                  .toList(),
                            ),
                          ],
                          if (propMap != null) ...[
                            const SizedBox(height: 10),
                            _tarjetaPropuesta(t, h, propMap, propEstado),
                          ],
                        ],
                      ),
          ),
        ],
      ),
    );
  }

  /// F3: tarjeta de confirmación de una acción propuesta por Aura.
  Widget _tarjetaPropuesta(
    Token t,
    Map<String, dynamic> h,
    Map<String, dynamic> prop,
    String estado,
  ) {
    final titulo = (prop['titulo'] ?? 'Confirmar acción').toString();
    final resumen = (prop['resumen'] as List?) ?? const [];
    final resuelta = estado.isNotEmpty && estado != 'PROPUESTA';
    final ejecutada = estado == 'EJECUTADA';
    final rechazada = estado == 'RECHAZADA';
    final enCurso = estado == 'EN_CURSO';
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: t.surfaceLevel0,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: ejecutada
              ? const Color(0xFF2E7D32)
              : (rechazada || estado == 'ERROR'
                  ? const Color(0xFF9E4B3D)
                  : t.borderSubtle),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                ejecutada
                    ? Icons.check_circle_rounded
                    : (rechazada
                        ? Icons.cancel_rounded
                        : Icons.fact_check_outlined),
                size: 16,
                color: ejecutada ? const Color(0xFF2E7D32) : t.brandPrimary,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  titulo,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: t.textPrimary,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          ...resumen.map((linea) => Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: Text(
                  linea.toString(),
                  style: TextStyle(fontSize: 12, color: t.textPrimary),
                ),
              )),
          if (estado == 'ERROR' &&
              (h['propuestaError'] ?? '').toString().trim().isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              h['propuestaError'].toString(),
              style: const TextStyle(fontSize: 12, color: Color(0xFF9E4B3D)),
            ),
          ],
          const SizedBox(height: 8),
          if (!resuelta)
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF3A2E24),
                      foregroundColor: Colors.white,
                      shape: const StadiumBorder(),
                      visualDensity: VisualDensity.compact,
                    ),
                    onPressed: (enCurso || _enviando)
                        ? null
                        : () => _confirmar(h, true),
                    child: enCurso
                        ? const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                    strokeWidth: 2, color: Colors.white),
                              ),
                              SizedBox(width: 6),
                              Text('Ejecutando…'),
                            ],
                          )
                        : const Text('Confirmar'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      shape: const StadiumBorder(),
                      visualDensity: VisualDensity.compact,
                    ),
                    onPressed: (enCurso || _enviando)
                        ? null
                        : () => _confirmar(h, false),
                    child: Text(
                      'Cancelar',
                      style: TextStyle(color: t.textSecondary),
                    ),
                  ),
                ),
              ],
            )
          else
            Row(
              children: [
                Icon(
                  ejecutada
                      ? Icons.check_circle_rounded
                      : Icons.info_outline_rounded,
                  size: 14,
                  color: ejecutada
                      ? const Color(0xFF2E7D32)
                      : const Color(0xFF9E4B3D),
                ),
                const SizedBox(width: 6),
                Text(
                  ejecutada
                      ? 'Acción ejecutada'
                      : (rechazada
                          ? 'Cancelada'
                          : (estado == 'ERROR' ? 'No se ejecutó' : 'Resuelta')),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: t.textSecondary,
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final visibles = _preguntasVisibles;
    return Container(
      decoration: BoxDecoration(
        color: t.surfaceLevel0,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 8, bottom: 4),
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: t.borderSubtle,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 4, 4),
            child: Row(
              children: [
                Icon(Icons.auto_awesome, size: 18, color: t.brandPrimary),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Aura · Tu salón',
                    style: TypographyTokens.h3(t).copyWith(fontSize: 16),
                  ),
                ),
                if (_hablando)
                  IconButton(
                    tooltip: 'Detener voz',
                    visualDensity: VisualDensity.compact,
                    icon: const Icon(Icons.stop_circle_outlined,
                        color: Color(0xFF9E4B3D)),
                    onPressed: _detenerVoz,
                  ),
                IconButton(
                  tooltip: _leerRespuestas
                      ? 'No leer respuestas en voz alta'
                      : 'Leer respuestas en voz alta',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(
                    _leerRespuestas
                        ? Icons.volume_up_rounded
                        : Icons.volume_off_rounded,
                    color: _leerRespuestas ? t.brandPrimary : t.textSecondary,
                  ),
                  onPressed: () {
                    final nuevo = !_leerRespuestas;
                    setState(() => _leerRespuestas = nuevo);
                    _guardarPrefVoz(nuevo);
                  },
                ),
                IconButton(
                  tooltip: 'Abrir chat completo',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(Icons.open_in_full_rounded,
                      size: 18, color: t.textSecondary),
                  onPressed: () {
                    final nav = Navigator.of(context);
                    nav.pop();
                    nav.push(MaterialPageRoute(
                        builder: (_) => const ProviderAiCopilotScreen()));
                  },
                ),
                IconButton(
                  tooltip: 'Cerrar',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(Icons.close, color: t.textSecondary),
                  onPressed: () => Navigator.pop(context),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              controller: _scroll,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                if (_usoAura != null && _usoAura!['limite'] != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Text(
                      'Consultas de Aura este mes: ${_usoAura!['usado'] ?? 0}/${_usoAura!['limite']}',
                      style: TextStyle(fontSize: 10, color: t.textSecondary),
                    ),
                  ),
                if (_hilos.isEmpty) ...[
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Preguntas frecuentes de tu salón',
                          style: TypographyTokens.bodySmall(t).copyWith(
                            fontWeight: FontWeight.w700,
                            color: t.textSecondary,
                            letterSpacing: 0.4,
                          ),
                        ),
                      ),
                      if (_puedeCurar && !_cargandoFaq)
                        IconButton(
                          tooltip: 'Configuración de Aura',
                          visualDensity: VisualDensity.compact,
                          constraints: const BoxConstraints(
                              minWidth: 32, minHeight: 32),
                          padding: EdgeInsets.zero,
                          icon: Icon(Icons.tune_rounded,
                              size: 18, color: t.textSecondary),
                          onPressed: _abrirCuraduriaFaq,
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  if (_cargandoFaq)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  else
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: visibles
                          .map((p) => ActionChip(
                                label: Text(p,
                                    style: const TextStyle(fontSize: 12)),
                                onPressed: _enviando
                                    ? null
                                    : () => _preguntar(p),
                              ))
                          .toList(),
                    ),
                  const SizedBox(height: 12),
                  Text(
                    'Puedo consultarte la caja, la agenda y las liquidaciones de tu salón, y proponerte acciones como registrar un gasto en caja o un servicio sin cita (siempre revisas y confirmas antes de ejecutar). Toca el micrófono para preguntarme con tu voz.',
                    style: TextStyle(fontSize: 11, color: t.textSecondary),
                  ),
                ] else
                  ..._hilos.map((h) => _burbuja(t, h)),
                const SizedBox(height: 12),
              ],
            ),
          ),
          if (_escuchando)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
              child: Row(
                children: [
                  const SizedBox(
                    width: 12,
                    height: 12,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Escuchando… toca el botón para detener y enviar',
                      style: TextStyle(
                          fontSize: 11,
                          color: const Color(0xFF9E4B3D),
                          fontWeight: FontWeight.w600),
                    ),
                  ),
                ],
              ),
            ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                  Expanded(
                    child: TextField(
                      controller: _ctrl,
                      textInputAction: TextInputAction.send,
                      onSubmitted: _enviando ? null : (v) => _preguntar(v),
                      decoration: InputDecoration(
                        hintText: _escuchando
                            ? 'Habla ahora…'
                            : 'Pregúntale a Aura…',
                        isDense: true,
                        filled: true,
                        fillColor: t.surfaceLevel1,
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 10),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(22),
                          borderSide: BorderSide(color: t.borderSubtle),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(22),
                          borderSide: BorderSide(color: t.borderSubtle),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  IconButton(
                    tooltip: _escuchando
                        ? 'Detener y preguntar'
                        : 'Preguntar con tu voz',
                    onPressed: _enviando ? null : _toggleEscucha,
                    style: _escuchando
                        ? IconButton.styleFrom(
                            backgroundColor: const Color(0xFF9E4B3D),
                            foregroundColor: Colors.white,
                          )
                        : null,
                    icon: Icon(
                      _escuchando
                          ? Icons.stop_rounded
                          : Icons.mic_none_rounded,
                      color: _escuchando ? Colors.white : t.brandPrimary,
                    ),
                  ),
                  IconButton(
                    tooltip: 'Preguntar',
                    onPressed:
                        _enviando ? null : () => _preguntar(_ctrl.text),
                    style: IconButton.styleFrom(
                      backgroundColor: const Color(0xFF3A2E24),
                      foregroundColor: Colors.white,
                    ),
                    icon: const Icon(Icons.arrow_upward_rounded, size: 18),
                  ),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      'Aura registra tus preguntas para mejorar el salón.',
                      style: TextStyle(fontSize: 10, color: t.textSecondary),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
