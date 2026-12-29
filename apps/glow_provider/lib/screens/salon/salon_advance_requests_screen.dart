// apps/glow_provider/lib/screens/salon/salon_advance_requests_screen.dart
//
// Fase 3 · Fase 5 — Solicitudes de adelanto del salón (dueño/administrador):
// aprobar (crea el adelanto real por el monto pedido) o rechazar con nota.

import 'package:flutter/material.dart';
import 'package:glow_core/services/api_service.dart';

String _fmtPesos(dynamic n) {
  final v = (n is num) ? n.round() : int.tryParse('${n ?? 0}') ?? 0;
  final s = v.abs().toString().replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'), (m) => '.');
  return '\$${v < 0 ? '-' : ''}$s';
}

String _errorLegible(Object e) {
  final t = e.toString();
  return t.startsWith('Exception: ') ? t.substring('Exception: '.length) : t;
}

class SalonAdvanceRequestsScreen extends StatefulWidget {
  final int salonId;
  const SalonAdvanceRequestsScreen({super.key, required this.salonId});

  @override
  State<SalonAdvanceRequestsScreen> createState() =>
      _SalonAdvanceRequestsScreenState();
}

class _SalonAdvanceRequestsScreenState
    extends State<SalonAdvanceRequestsScreen> {
  bool _loading = true;
  List<Map<String, dynamic>> _requests = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await ApiService.fetchSalonAdvanceRequests(widget.salonId);
      final lista = (res['requests'] is List)
          ? List<Map<String, dynamic>>.from(res['requests'])
          : <Map<String, dynamic>>[];
      if (!mounted) return;
      setState(() {
        _requests = lista;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  Future<void> _resolver(Map<String, dynamic> r, String decision) async {
    final id = int.tryParse('${r['id'] ?? ''}') ?? 0;
    if (id <= 0) return;
    final notaCtl = TextEditingController();
    final aprobar = decision == 'APROBAR';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(aprobar ? 'Aprobar adelanto' : 'Rechazar solicitud'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(aprobar
                ? 'Se creará el adelanto por ${_fmtPesos(r['monto'])} para ${r['worker_nombre'] ?? 'la trabajadora'}.'
                : 'Se rechazará la solicitud de ${_fmtPesos(r['monto'])} de ${r['worker_nombre'] ?? 'la trabajadora'}.'),
            const SizedBox(height: 8),
            TextField(
              controller: notaCtl,
              maxLength: 200,
              decoration: InputDecoration(
                  labelText: aprobar ? 'Nota (opcional)' : 'Motivo del rechazo (opcional)'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Volver')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(aprobar ? 'Aprobar' : 'Rechazar')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiService.resolveSalonAdvanceRequest(
        widget.salonId,
        id,
        decision: decision,
        nota: notaCtl.text.trim(),
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(aprobar ? 'Adelanto aprobado.' : 'Solicitud rechazada.')));
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(_errorLegible(e)), backgroundColor: Colors.red.shade700));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(title: const Text('Solicitudes de adelanto')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: _requests.isEmpty
                  ? ListView(
                      children: const [
                        Padding(
                          padding: EdgeInsets.all(24),
                          child: Text('No hay solicitudes de adelanto.'),
                        ),
                      ],
                    )
                  : ListView.builder(
                      padding: const EdgeInsets.all(16),
                      itemCount: _requests.length,
                      itemBuilder: (_, i) {
                        final r = _requests[i];
                        final estado = (r['estado'] ?? '').toString();
                        final pendiente = estado == 'SOLICITADO';
                        return Card(
                          elevation: 0,
                          margin: const EdgeInsets.only(bottom: 10),
                          child: Padding(
                            padding: const EdgeInsets.all(12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        '${r['worker_nombre'] ?? 'Trabajadora'} · ${_fmtPesos(r['monto'])}',
                                        style: const TextStyle(fontWeight: FontWeight.w600),
                                      ),
                                    ),
                                    Text(estado,
                                        style: TextStyle(
                                            fontWeight: FontWeight.w600,
                                            color: pendiente
                                                ? const Color(0xFFC5A052)
                                                : (estado == 'APROBADO'
                                                    ? Colors.green.shade700
                                                    : const Color(0xFF7A6E67)))),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Text('Motivo: ${r['motivo'] ?? ''}'),
                                if ((r['nota_resolucion'] ?? '').toString().isNotEmpty)
                                  Text('Nota: ${r['nota_resolucion']}',
                                      style: const TextStyle(color: Color(0xFF7A6E67))),
                                if (pendiente) ...[
                                  const SizedBox(height: 8),
                                  Row(
                                    mainAxisAlignment: MainAxisAlignment.end,
                                    children: [
                                      TextButton(
                                        onPressed: () => _resolver(r, 'RECHAZAR'),
                                        style: TextButton.styleFrom(
                                            foregroundColor: Colors.red.shade700),
                                        child: const Text('Rechazar'),
                                      ),
                                      const SizedBox(width: 8),
                                      FilledButton(
                                        onPressed: () => _resolver(r, 'APROBAR'),
                                        child: const Text('Aprobar'),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
    );
  }
}
