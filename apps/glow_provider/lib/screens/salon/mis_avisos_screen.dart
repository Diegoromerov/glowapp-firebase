// apps/glow_provider/lib/screens/salon/mis_avisos_screen.dart
//
// Fase 5 — Bandeja de avisos en la app: adelantos (solicitado/aprobado/
// rechazado/retirado), cambios de horario y cancelaciones de cita.
// Al abrir la bandeja se marca la fecha de última lectura para apagar el
// punto de la campana del dashboard.

import 'package:flutter/material.dart';
import 'package:glow_core/services/api_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const String kAvisosLastSeenKey = 'avisos_last_seen';

String _fmtFecha(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final d = DateTime.tryParse(iso);
  if (d == null) return iso;
  final l = d.toLocal();
  String two(int x) => x.toString().padLeft(2, '0');
  return '${two(l.day)}/${two(l.month)}/${l.year} ${two(l.hour)}:${two(l.minute)}';
}

IconData _iconoEvento(String tipo) {
  if (tipo.startsWith('adelanto_')) return Icons.request_quote_outlined;
  if (tipo == 'horario_cambiado') return Icons.schedule;
  if (tipo == 'cita_cancelada') return Icons.event_busy_outlined;
  return Icons.notifications_none;
}

class MisAvisosScreen extends StatefulWidget {
  const MisAvisosScreen({super.key});

  @override
  State<MisAvisosScreen> createState() => _MisAvisosScreenState();
}

class _MisAvisosScreenState extends State<MisAvisosScreen> {
  bool _loading = true;
  List<Map<String, dynamic>> _avisos = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final avisos = await ApiService.fetchMyNotifications();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(kAvisosLastSeenKey, DateTime.now().toUtc().toIso8601String());
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      _avisos = avisos;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(
        title: const Text('Mis avisos'),
        actions: [
          IconButton(
            tooltip: 'Actualizar',
            onPressed: _loading ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: _avisos.isEmpty
                  ? ListView(
                      children: const [
                        Padding(
                          padding: EdgeInsets.all(24),
                          child: Text('No tienes avisos por ahora.'),
                        ),
                      ],
                    )
                  : ListView.builder(
                      padding: const EdgeInsets.all(16),
                      itemCount: _avisos.length,
                      itemBuilder: (_, i) {
                        final a = _avisos[i];
                        final tipo = (a['evento_tipo'] ?? '').toString();
                        return Card(
                          elevation: 0,
                          margin: const EdgeInsets.only(bottom: 10),
                          child: ListTile(
                            leading: Icon(_iconoEvento(tipo), color: const Color(0xFFC5A052)),
                            title: Text(
                              (a['asunto'] ?? 'Aviso').toString(),
                              style: const TextStyle(fontWeight: FontWeight.w600),
                            ),
                            subtitle: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                if ((a['cuerpo'] ?? '').toString().isNotEmpty)
                                  Text((a['cuerpo'] ?? '').toString()),
                                const SizedBox(height: 2),
                                Text(
                                  _fmtFecha(a['creado_en']?.toString()),
                                  style: const TextStyle(fontSize: 11, color: Color(0xFF9E948D)),
                                ),
                              ],
                            ),
                            isThreeLine: true,
                          ),
                        );
                      },
                    ),
            ),
    );
  }
}
