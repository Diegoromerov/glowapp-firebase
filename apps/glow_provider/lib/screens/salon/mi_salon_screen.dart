// apps/glow_provider/lib/screens/salon/mi_salon_screen.dart
//
// Fase 5 · T5.3 — Pantalla "Mi salón": la trabajadora (y el administrador)
// gestionan su trabajo en un salón: agenda propia con acciones (cobrar en
// efectivo, no asistió, cancelar, crear cita en sitio), ganancias de solo
// lectura, su horario EN ESTE salón, solicitudes de adelanto y —para
// administración— accesos a las pantallas del salón.

import 'package:flutter/material.dart';
import 'package:glow_core/services/api_service.dart';
import 'package:glow_core/services/secure_storage_service.dart';
import '../saas/team_management_screen.dart';
import 'caja_screen.dart';
import 'inventario_screen.dart';
import 'recursos_screen.dart';
import 'salon_advance_requests_screen.dart';
import 'salon_profile_screen.dart';

const List<String> _dias = [
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'
];

String _capitalizar(String s) =>
    s.isEmpty ? s : '${s[0].toUpperCase()}${s.substring(1)}';

String _fmtPesos(dynamic n) {
  final v = (n is num) ? n.round() : int.tryParse('${n ?? 0}') ?? 0;
  final s = v.abs().toString().replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'), (m) => '.');
  return '\$${v < 0 ? '-' : ''}$s';
}

String _fmtFecha(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final d = DateTime.tryParse(iso);
  if (d == null) return iso;
  final l = d.toLocal();
  String two(int x) => x.toString().padLeft(2, '0');
  return '${two(l.day)}/${two(l.month)}/${l.year} ${two(l.hour)}:${two(l.minute)}';
}

String _errorLegible(Object e) {
  final t = e.toString();
  return t.startsWith('Exception: ') ? t.substring('Exception: '.length) : t;
}

String _rolLegible(String rol) {
  switch (rol.trim().toUpperCase()) {
    case 'EMPLEADO':
    case 'MEMBER':
      return 'Empleado';
    case 'ADMINISTRADOR':
    case 'ADMIN':
      return 'Administrador';
    case 'RECEPCIONISTA':
    case 'MANAGER':
      return 'Recepción';
    case 'DUEÑO':
    case 'OWNER':
      return 'Dueño';
    case 'VIEWER':
      return 'Solo lectura';
    case 'PRESTADOR_INDEPENDIENTE':
      return 'Prestador independiente';
    default:
      return rol.trim().isEmpty ? 'Miembro del equipo' : rol;
  }
}

class MiSalonScreen extends StatefulWidget {
  final int salonId;
  final String nombreSalon;
  final String rol;
  final bool esAdmin;

  const MiSalonScreen({
    super.key,
    required this.salonId,
    required this.nombreSalon,
    required this.rol,
    this.esAdmin = false,
  });

  @override
  State<MiSalonScreen> createState() => _MiSalonScreenState();
}

class _MiSalonScreenState extends State<MiSalonScreen> {
  bool _loading = true;
  List<Map<String, dynamic>> _agenda = [];
  Map<String, dynamic> _earnings = {};
  Map<String, dynamic> _schedule = {};
  Map<String, dynamic> _advanceResp = {};

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  Future<void> _loadAll() async {
    try {
      final results = await Future.wait([
        ApiService.fetchMyAgenda(widget.salonId).catchError((_) => <Map<String, dynamic>>[]),
        ApiService.fetchMyEarnings(widget.salonId).catchError((_) => <String, dynamic>{}),
        ApiService.fetchMySalonSchedule(widget.salonId).catchError((_) => <String, dynamic>{}),
        ApiService.fetchMyAdvanceRequests(widget.salonId).catchError((_) => <String, dynamic>{}),
      ]);
      if (!mounted) return;
      setState(() {
        _agenda = results[0] as List<Map<String, dynamic>>;
        _earnings = results[1] as Map<String, dynamic>;
        _schedule = results[2] as Map<String, dynamic>;
        _advanceResp = results[3] as Map<String, dynamic>;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  void _snack(String msg, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(msg),
      backgroundColor: error ? Colors.red.shade700 : null,
    ));
  }

  bool _esTerminal(String estado) =>
      ['CANCELADA', 'CANCELLED', 'NO_ASISTIO', 'COMPLETADA', 'COMPLETED']
          .contains(estado.toUpperCase());

  Future<void> _verDetalle(Map<String, dynamic> cita) async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text((cita['service_name'] ?? 'Servicio').toString()),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Clienta: ${cita['client_name'] ?? '—'}'),
            if ((cita['client_phone'] ?? '').toString().isNotEmpty)
              Text('Teléfono: ${cita['client_phone']}'),
            Text('Hora: ${_fmtFecha(cita['scheduled_at']?.toString())}'),
            Text('Valor: ${_fmtPesos(cita['total_amount'])}'),
            Text('Estado: ${cita['status'] ?? ''} · pago: ${cita['payment_status'] ?? ''}'),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cerrar')),
        ],
      ),
    );
  }

  Future<void> _cobrarCita(Map<String, dynamic> cita) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Marcar completada y cobrada'),
        content: Text(
            'Se registrará el cobro en efectivo de ${_fmtPesos(cita['total_amount'])} en la caja del salón y la cita quedará COMPLETADA.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Volver')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Cobrar')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiService.payBookingAtSalon(
        salonId: widget.salonId.toString(),
        bookingId: (cita['id'] ?? '').toString(),
      );
      _snack('Cita cobrada y completada.');
      await _loadAll();
    } catch (e) {
      _snack(_errorLegible(e), error: true);
    }
  }

  Future<void> _noAsistio(Map<String, dynamic> cita) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Marcar como no asistió'),
        content: const Text('El tiempo de la cita quedará libre en la agenda.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Volver')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Marcar')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      final res = await ApiService.markMySalonBookingNoShow(
          widget.salonId, (cita['id'] ?? '').toString());
      _snack(res['requiere_devolucion'] == true
          ? 'Marcada como no asistió. Estaba cobrada: pide a administración que registre la devolución en caja.'
          : 'Marcada como no asistió. El tiempo quedó libre.');
      await _loadAll();
    } catch (e) {
      _snack(_errorLegible(e), error: true);
    }
  }

  Future<void> _cancelarCita(Map<String, dynamic> cita) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancelar cita'),
        content: Text('¿Cancelar la cita de ${cita['client_name'] ?? 'la clienta'} (${cita['service_name'] ?? 'servicio'})?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('No')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Cancelar cita')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiService.cancelMySalonBooking(
          widget.salonId, (cita['id'] ?? '').toString());
      _snack('Cita cancelada.');
      await _loadAll();
    } catch (e) {
      _snack(_errorLegible(e), error: true);
    }
  }

  Future<void> _crearCitaEnSitio() async {
    final res = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => _WalkInBookingScreen(salonId: widget.salonId)),
    );
    if (res == true) await _loadAll();
  }

  Future<void> _editarHorario() async {
    final res = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => _MiHorarioScreen(
          salonId: widget.salonId,
          horario: Map<String, dynamic>.from(
              (_schedule['horario'] is Map) ? _schedule['horario'] : {}),
          horarioSalon: Map<String, dynamic>.from(
              (_schedule['horario_salon'] is Map) ? _schedule['horario_salon'] : {}),
        ),
      ),
    );
    if (res == true) await _loadAll();
  }

  Future<void> _pedirAdelanto() async {
    final montoCtl = TextEditingController();
    final motivoCtl = TextEditingController();
    final cupo = _advanceResp['cupo'];
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Pedir adelanto'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (cupo != null)
              Text('Cupo disponible: ${_fmtPesos(cupo)}',
                  style: const TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            TextField(
              controller: montoCtl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Monto (\$)'),
            ),
            TextField(
              controller: motivoCtl,
              maxLength: 200,
              decoration: const InputDecoration(labelText: 'Motivo'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Enviar solicitud')),
        ],
      ),
    );
    if (ok != true) return;
    final monto = double.tryParse(montoCtl.text.trim().replaceAll('.', ''));
    final motivo = motivoCtl.text.trim();
    if (monto == null || monto <= 0) {
      _snack('Escribe un monto válido.', error: true);
      return;
    }
    if (motivo.isEmpty) {
      _snack('Cuéntanos el motivo del adelanto.', error: true);
      return;
    }
    try {
      await ApiService.createMyAdvanceRequest(
        widget.salonId,
        monto: monto,
        motivo: motivo,
        idempotencyKey:
            'mi-${widget.salonId}-${DateTime.now().millisecondsSinceEpoch}',
      );
      _snack('Solicitud enviada. El dueño o administrador la revisará.');
      await _loadAll();
    } catch (e) {
      _snack(_errorLegible(e), error: true);
    }
  }

  Future<void> _retirarSolicitud(int requestId) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Retirar solicitud'),
        content: const Text('¿Retirar esta solicitud de adelanto?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('No')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Retirar')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiService.withdrawMyAdvanceRequest(widget.salonId, requestId);
      _snack('Solicitud retirada.');
      await _loadAll();
    } catch (e) {
      _snack(_errorLegible(e), error: true);
    }
  }

  // ── UI ──────────────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(
        title: Text(widget.nombreSalon),
        actions: [
          IconButton(
            tooltip: 'Actualizar',
            onPressed: _loading ? null : _loadAll,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadAll,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                children: [
                  _headerCard(),
                  const SizedBox(height: 12),
                  _seccionTitulo('Mi agenda del salón', Icons.event_note),
                  _agendaCard(),
                  const SizedBox(height: 12),
                  _seccionTitulo('Mis ganancias', Icons.payments_outlined),
                  _gananciasCard(),
                  const SizedBox(height: 12),
                  _seccionTitulo('Mi horario en este salón', Icons.schedule),
                  _horarioCard(),
                  const SizedBox(height: 12),
                  _seccionTitulo('Mis adelantos', Icons.request_quote_outlined),
                  _adelantosCard(),
                  if (widget.esAdmin) ...[
                    const SizedBox(height: 12),
                    _seccionTitulo('Administración del salón', Icons.storefront),
                    _adminCard(),
                  ],
                ],
              ),
            ),
    );
  }

  Widget _headerCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFEFE8DE)),
      ),
      child: Row(
        children: [
          const Icon(Icons.storefront, color: Color(0xFFC5A052)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(widget.nombreSalon,
                    style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                Text('Tu rol: ${_rolLegible(widget.rol)}',
                    style: const TextStyle(color: Color(0xFF7A6E67))),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _seccionTitulo(String t, IconData icon) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Icon(icon, size: 20, color: const Color(0xFF2C221E)),
          const SizedBox(width: 8),
          Text(t, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
        ],
      ),
    );
  }

  Widget _card({required Widget child}) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFFEFE8DE)),
        ),
        child: child,
      );

  Widget _agendaCard() {
    if (_agenda.isEmpty) {
      return _card(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('No tienes citas registradas en este salón.'),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: _crearCitaEnSitio,
              icon: const Icon(Icons.add),
              label: const Text('Registrar cita en sitio'),
            ),
          ],
        ),
      );
    }
    final proximas = _agenda.where((c) => !_esTerminal((c['status'] ?? '').toString())).toList();
    final pasadas = _agenda.where((c) => _esTerminal((c['status'] ?? '').toString())).toList();
    final orden = [...proximas, ...pasadas.reversed.take(30)];
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...orden.map(_citaTile),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: _crearCitaEnSitio,
            icon: const Icon(Icons.add),
            label: const Text('Registrar cita en sitio'),
          ),
        ],
      ),
    );
  }

  Widget _citaTile(Map<String, dynamic> cita) {
    final id = (cita['id'] ?? '').toString();
    final estado = (cita['status'] ?? '').toString().toUpperCase();
    final pagada = (cita['payment_status'] ?? '').toString() == 'paid';
    final activa = !_esTerminal(estado);
    final atSalon = (cita['payment_mode'] ?? '').toString() == 'AT_SALON';
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFAF8F5),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFEFE8DE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text('${cita['service_name'] ?? 'Servicio'} · ${cita['client_name'] ?? 'Clienta'}',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
              ),
              Text(_fmtPesos(cita['total_amount'])),
            ],
          ),
          const SizedBox(height: 4),
          Text(_fmtFecha(cita['scheduled_at']?.toString()),
              style: const TextStyle(color: Color(0xFF7A6E67), fontSize: 12)),
          const SizedBox(height: 2),
          Text('$estado${pagada ? ' · PAGADA' : (atSalon ? ' · cobro en salón' : '')}',
              style: TextStyle(
                  fontSize: 12,
                  color: pagada ? Colors.green.shade700 : const Color(0xFF7A6E67))),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              TextButton(
                onPressed: () => _verDetalle(cita),
                child: const Text('Detalle'),
              ),
              if (activa && atSalon && !pagada)
                FilledButton(
                  onPressed: () => _cobrarCita(cita),
                  child: const Text('Cobrada'),
                ),
              if (activa)
                OutlinedButton(
                  onPressed: () => _noAsistio(cita),
                  child: const Text('No asistió'),
                ),
              if (activa && !pagada)
                TextButton(
                  onPressed: () => _cancelarCita(cita),
                  style: TextButton.styleFrom(foregroundColor: Colors.red.shade700),
                  child: const Text('Cancelar'),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _gananciasCard() {
    final p = _earnings['periodo_actual'];
    final periodo = _earnings['periodo'];
    final bruto = p is Map ? p['bruto'] : null;
    final comision = p is Map ? p['comision'] : null;
    final servicios = p is Map ? p['servicios'] : null;
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (periodo is Map)
            Text('Periodo actual: ${periodo['desde']} → ${periodo['hasta']} (${periodo['tipo']})',
                style: const TextStyle(color: Color(0xFF7A6E67), fontSize: 12)),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              _metrica('Devengado del periodo', _fmtPesos(comision)),
              _metrica('Bruto en caja', _fmtPesos(bruto)),
              _metrica('Servicios', '${servicios ?? 0}'),
            ],
          ),
          const SizedBox(height: 4),
          const Text('Solo lectura. Los adelantos y liquidaciones los gestiona administración.',
              style: TextStyle(fontSize: 11, color: Color(0xFF7A6E67))),
        ],
      ),
    );
  }

  Widget _metrica(String label, String valor) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFF7A6E67))),
          Text(valor, style: const TextStyle(fontWeight: FontWeight.bold)),
        ],
      );

  Widget _horarioCard() {
    final horario = (_schedule['horario'] is Map) ? _schedule['horario'] as Map : {};
    final personalizado = _schedule['personalizado'] == true;
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(personalizado
                  ? 'Horario personalizado en este salón:'
                  : 'Tomas el horario del salón (aún no lo personalizas):',
              style: const TextStyle(color: Color(0xFF7A6E67), fontSize: 12)),
          const SizedBox(height: 6),
          ..._dias.map((d) {
            final cfg = horario[d];
            final abierto = cfg is Map && cfg['open'] == true;
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Text(
                '${_capitalizar(d)}: ${abierto ? '${cfg['start']} – ${cfg['end']}' : 'cerrado'}',
                style: TextStyle(color: abierto ? null : const Color(0xFF9E948D)),
              ),
            );
          }),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: _editarHorario,
            icon: const Icon(Icons.edit_calendar),
            label: const Text('Editar mi horario'),
          ),
        ],
      ),
    );
  }

  Widget _adelantosCard() {
    final requests = (_advanceResp['requests'] is List)
        ? List<Map<String, dynamic>>.from(_advanceResp['requests'])
        : <Map<String, dynamic>>[];
    final cupo = _advanceResp['cupo'];
    final devengado = _advanceResp['devengado_neto'];
    final pendientes = requests.where((r) => (r['estado'] ?? '') == 'SOLICITADO').toList();
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              _metrica('Cupo disponible', _fmtPesos(cupo)),
              _metrica('Devengado neto', _fmtPesos(devengado)),
            ],
          ),
          const SizedBox(height: 8),
          if (pendientes.isEmpty)
            FilledButton.icon(
              onPressed: _pedirAdelanto,
              icon: const Icon(Icons.request_quote),
              label: const Text('Pedir adelanto'),
            )
          else
            const Text('Ya tienes una solicitud pendiente de respuesta.',
                style: TextStyle(color: Color(0xFF7A6E67))),
          if (requests.isNotEmpty) ...[
            const SizedBox(height: 10),
            ...requests.take(10).map((r) {
              final estado = (r['estado'] ?? '').toString();
              final id = int.tryParse('${r['id'] ?? ''}') ?? 0;
              return ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('${_fmtPesos(r['monto'])} · $estado'),
                subtitle: Text('${r['motivo'] ?? ''}${(r['nota_resolucion'] ?? '').toString().isNotEmpty ? ' · Nota: ${r['nota_resolucion']}' : ''}'),
                trailing: estado == 'SOLICITADO' && id > 0
                    ? TextButton(
                        onPressed: () => _retirarSolicitud(id),
                        child: const Text('Retirar'),
                      )
                    : null,
              );
            }),
          ],
        ],
      ),
    );
  }

  Widget _adminCard() {
    Widget tile(IconData icon, String label, VoidCallback onTap) => ListTile(
          dense: true,
          contentPadding: EdgeInsets.zero,
          leading: Icon(icon, color: const Color(0xFFC5A052)),
          title: Text(label),
          trailing: const Icon(Icons.chevron_right),
          onTap: onTap,
        );
    return _card(
      child: Column(
        children: [
          tile(Icons.point_of_sale, 'Solicitudes de adelanto', () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => SalonAdvanceRequestsScreen(salonId: widget.salonId),
              ),
            );
          }),
          tile(Icons.account_balance_wallet_outlined, 'Caja', () {
            Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => CajaScreen(salonId: widget.salonId)),
            );
          }),
          tile(Icons.groups_outlined, 'Equipo', () {
            Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const TeamManagementScreen()),
            );
          }),
          tile(Icons.inventory_2_outlined, 'Inventario', () {
            Navigator.push(
              context,
              MaterialPageRoute(
                  builder: (_) => InventarioScreen(salonId: widget.salonId)),
            );
          }),
          tile(Icons.chair_outlined, 'Recursos', () {
            Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => RecursosScreen(salonId: widget.salonId)),
            );
          }),
          tile(Icons.store_mall_directory_outlined, 'Perfil del salón', () {
            Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const SalonProfileScreen()),
            );
          }),
        ],
      ),
    );
  }
}

// ── Editor de horario en este salón ──────────────────────────────────────────

class _MiHorarioScreen extends StatefulWidget {
  final int salonId;
  final Map<String, dynamic> horario;
  final Map<String, dynamic> horarioSalon;

  const _MiHorarioScreen({
    required this.salonId,
    required this.horario,
    required this.horarioSalon,
  });

  @override
  State<_MiHorarioScreen> createState() => _MiHorarioScreenState();
}

class _MiHorarioScreenState extends State<_MiHorarioScreen> {
  bool _saving = false;
  late Map<String, Map<String, dynamic>> _diasCfg;

  @override
  void initState() {
    super.initState();
    _diasCfg = {};
    for (final d in _dias) {
      final base = widget.horario[d];
      final delSalon = widget.horarioSalon[d];
      final open = base is Map && base['open'] == true;
      final start = (base is Map && base['start'] != null)
          ? base['start'].toString()
          : ((delSalon is Map && delSalon['start'] != null) ? delSalon['start'].toString() : '08:00');
      final end = (base is Map && base['end'] != null)
          ? base['end'].toString()
          : ((delSalon is Map && delSalon['end'] != null) ? delSalon['end'].toString() : '18:00');
      _diasCfg[d] = {'open': open, 'start': start, 'end': end};
    }
  }

  Future<void> _pick(String dia, bool esInicio) async {
    final actual = (_diasCfg[dia]![esInicio ? 'start' : 'end'] ?? '08:00').toString();
    final parts = actual.split(':');
    final inicial = TimeOfDay(
      hour: int.tryParse(parts.isNotEmpty ? parts[0] : '8') ?? 8,
      minute: int.tryParse(parts.length > 1 ? parts[1] : '0') ?? 0,
    );
    final picked = await showTimePicker(context: context, initialTime: inicial);
    if (picked == null) return;
    setState(() {
      final hh = picked.hour.toString().padLeft(2, '0');
      final mm = picked.minute.toString().padLeft(2, '0');
      _diasCfg[dia]![esInicio ? 'start' : 'end'] = '$hh:$mm';
    });
  }

  Future<void> _guardar() async {
    setState(() => _saving = true);
    final horario = <String, dynamic>{};
    for (final d in _dias) {
      final cfg = _diasCfg[d]!;
      if (cfg['open'] == true) {
        horario[d] = {'open': true, 'start': cfg['start'], 'end': cfg['end']};
      } else {
        horario[d] = {'open': false};
      }
    }
    try {
      await ApiService.saveMySalonSchedule(widget.salonId, horario);
      if (!mounted) return;
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(_errorLegible(e)),
        backgroundColor: Colors.red.shade700,
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(title: const Text('Mi horario en este salón')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Tu horario debe estar dentro del horario de atención del salón. Solo puedes acotarlo.',
            style: TextStyle(color: Color(0xFF7A6E67)),
          ),
          const SizedBox(height: 12),
          ..._dias.map((d) {
            final cfg = _diasCfg[d]!;
            final abierto = cfg['open'] == true;
            final salonCfg = widget.horarioSalon[d];
            final salonAbierto = salonCfg is Map && salonCfg['open'] == true;
            return Card(
              elevation: 0,
              margin: const EdgeInsets.only(bottom: 8),
              child: Column(
                children: [
                  SwitchListTile(
                    title: Text(_capitalizar(d)),
                    subtitle: salonAbierto
                        ? Text('Salón: ${salonCfg['start']} – ${salonCfg['end']}',
                            style: const TextStyle(fontSize: 11))
                        : const Text('El salón no atiende este día',
                            style: TextStyle(fontSize: 11, color: Color(0xFF9E948D))),
                    value: abierto,
                    onChanged: salonAbierto
                        ? (v) => setState(() => _diasCfg[d]!['open'] = v)
                        : null,
                  ),
                  if (abierto)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                      child: Row(
                        children: [
                          Expanded(
                            child: OutlinedButton(
                              onPressed: () => _pick(d, true),
                              child: Text('Desde ${cfg['start']}'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton(
                              onPressed: () => _pick(d, false),
                              child: Text('Hasta ${cfg['end']}'),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            );
          }),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: _saving ? null : _guardar,
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Text('Guardar mi horario'),
          ),
        ],
      ),
    );
  }
}

// ── Registrar cita en sitio (walk-in) para mí ────────────────────────────────

class _WalkInBookingScreen extends StatefulWidget {
  final int salonId;
  const _WalkInBookingScreen({required this.salonId});

  @override
  State<_WalkInBookingScreen> createState() => _WalkInBookingScreenState();
}

class _WalkInBookingScreenState extends State<_WalkInBookingScreen> {
  bool _loading = true;
  bool _saving = false;
  String? _error;
  List<Map<String, dynamic>> _services = [];
  String? _serviceId;
  final _nombreCtl = TextEditingController();
  final _telefonoCtl = TextEditingController();
  bool _cobrar = true;

  @override
  void initState() {
    super.initState();
    _cargarServicios();
  }

  Future<void> _cargarServicios() async {
    try {
      final res = await ApiService.fetchServiceProfessionals(widget.salonId.toString());
      final lista = (res['services'] is List)
          ? List<Map<String, dynamic>>.from(res['services'])
          : <Map<String, dynamic>>[];
      if (!mounted) return;
      setState(() {
        _services = lista;
        _serviceId = lista.isNotEmpty ? lista.first['id'].toString() : null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = _errorLegible(e);
        _loading = false;
      });
    }
  }

  Future<void> _guardar() async {
    if (_serviceId == null) return;
    setState(() => _saving = true);
    try {
      final userIdRaw = await SecureStorageService().read('userId');
      final myId = int.tryParse('${userIdRaw ?? ''}') ?? 0;
      if (myId <= 0) throw Exception('No se pudo identificar tu usuario.');
      await ApiService.createWalkInBooking(
        salonId: widget.salonId.toString(),
        professionalId: myId,
        serviceIds: [_serviceId!],
        clientName: _nombreCtl.text.trim(),
        clientPhone: _telefonoCtl.text.trim(),
        cobrarAhora: _cobrar,
      );
      if (!mounted) return;
      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(_errorLegible(e)),
        backgroundColor: Colors.red.shade700,
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(title: const Text('Cita en sitio')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(_error!, style: const TextStyle(color: Colors.red)),
                )
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    const Text('Cliente que llega al salón sin reserva (para ti).',
                        style: TextStyle(color: Color(0xFF7A6E67))),
                    const SizedBox(height: 12),
                    if (_services.isEmpty)
                      const Text('No se encontraron servicios del salón.')
                    else
                      DropdownButtonFormField<String>(
                        value: _serviceId,
                        items: _services
                            .map((s) => DropdownMenuItem<String>(
                                  value: s['id'].toString(),
                                  child: Text(
                                      '${s['name']} · ${_fmtPesos(s['price'])}'),
                                ))
                            .toList(),
                        onChanged: (v) => setState(() => _serviceId = v),
                        decoration: const InputDecoration(labelText: 'Servicio'),
                      ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _nombreCtl,
                      decoration: const InputDecoration(labelText: 'Nombre de la clienta'),
                    ),
                    TextField(
                      controller: _telefonoCtl,
                      keyboardType: TextInputType.phone,
                      decoration: const InputDecoration(labelText: 'Teléfono (opcional)'),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Cobrar ahora en efectivo'),
                      value: _cobrar,
                      onChanged: (v) => setState(() => _cobrar = v),
                    ),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: _saving || _serviceId == null ? null : _guardar,
                      child: _saving
                          ? const SizedBox(
                              width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                          : const Text('Registrar cita'),
                    ),
                  ],
                ),
    );
  }
}
