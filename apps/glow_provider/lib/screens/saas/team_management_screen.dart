// lib/screens/saas/team_management_screen.dart
import 'package:glow_core/glow_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../widgets/glass_surface.dart';
import 'saas_quota_exceeded_dialog.dart';

class TeamManagementScreen extends ConsumerStatefulWidget {
  const TeamManagementScreen({super.key});

  @override
  ConsumerState<TeamManagementScreen> createState() =>
      _TeamManagementScreenState();
}

class _TeamManagementScreenState extends ConsumerState<TeamManagementScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;

  /// Trabajador seleccionado en la pestaña Liquidaciones (cuenta individual).
  int? _liquidacionWorkerSel;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 4, vsync: this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ref.read(businessProfileProvider.notifier).load();
    });
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final businessProfileState = ref.watch(businessProfileProvider);
    final teamState = ref.watch(teamProvider);
    final configState = ref.watch(salonWorkersConfigProvider);
    final liquidacionesState = ref.watch(salonLiquidacionesProvider);
    final advancesState = ref.watch(salonAdvancesProvider);
    final businessProfileId = ref.watch(currentBusinessProfileIdProvider);
    final businessProfile = businessProfileState.profile;
    final canManageMemberships = businessProfileState.membership?.role == MembershipRole.owner;
    // Los endpoints de trabajadores/liquidaciones usan el id numérico del salón
    // (salones.id), no el business_profile_id (UUID) del SaaS.
    final salonId = ActiveSalonService.instance.activeSalonId?.toString();

    // Carga inicial: el provider no se auto-carga al entrar a la pantalla.
    if (businessProfileId != null && teamState.members.isEmpty && !teamState.isLoading) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        ref.read(teamProvider.notifier).load(businessProfileId);
        if (salonId != null) {
          ref.read(salonWorkersConfigProvider.notifier).load(salonId);
          ref.read(salonLiquidacionesProvider.notifier).load(salonId: salonId);
          ref.read(salonAdvancesProvider.notifier).load(salonId: salonId);
        }
      });
    }

    if (businessProfile == null) {
      return Scaffold(
        appBar: AppBar(
          title: const Text('Mi Equipo'),
          backgroundColor: const Color(0xFFFAF8F5),
          foregroundColor: const Color(0xFF1F1A15),
        ),
        body: Center(
          child: businessProfileState.isLoading
              ? const CircularProgressIndicator()
              : businessProfileState.error != null
                  ? Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Text('No se pudo cargar el perfil del salón.'),
                        const SizedBox(height: 12),
                        FilledButton.icon(
                          onPressed: () =>
                              ref.read(businessProfileProvider.notifier).load(),
                          icon: const Icon(Icons.refresh),
                          label: const Text('Reintentar'),
                        ),
                      ],
                    )
                  : const Text('No hay perfil de negocio configurado'),
        ),
      );
    }

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBar(
        title: const Text('Mi Equipo'),
        backgroundColor: const Color(0xFFFAF8F5),
        foregroundColor: const Color(0xFF1F1A15),
        elevation: 0,
        bottom: TabBar(
          controller: _tabController,
          labelColor: const Color(0xFFC5A052),
          unselectedLabelColor: const Color(0xFF8C7E74),
          indicatorColor: const Color(0xFFC5A052),
          tabs: const [
            Tab(text: 'Equipo'),
            Tab(text: 'Configuración'),
            Tab(text: 'Liquidaciones'),
            Tab(text: 'Adelantos'),
          ],
        ),
        actions: [
          PopupMenuButton<String>(
            icon: const Icon(Icons.more_vert_rounded, color: Color(0xFFC5A052)),
            onSelected: (value) {
              switch (value) {
                case 'billing':
                  Navigator.pushNamed(context, '/saas/billing');
                  break;
                case 'usage':
                  Navigator.pushNamed(context, '/saas/usage');
                  break;
                case 'api_keys':
                  Navigator.pushNamed(context, '/saas/api-keys');
                  break;
              }
            },
            itemBuilder: (ctx) => [
              const PopupMenuItem(
                value: 'billing',
                child: Row(children: [Icon(Icons.receipt_long_rounded, size: 18), SizedBox(width: 8), Text('Facturación')]),
              ),
              const PopupMenuItem(
                value: 'usage',
                child: Row(children: [Icon(Icons.analytics_rounded, size: 18), SizedBox(width: 8), Text('Uso y Métricas')]),
              ),
              const PopupMenuItem(
                value: 'api_keys',
                child: Row(children: [Icon(Icons.vpn_key_rounded, size: 18), SizedBox(width: 8), Text('API Keys')]),
              ),
            ],
          ),
          IconButton(
            icon: const Icon(Icons.person_add_rounded, color: Color(0xFFC5A052)),
            onPressed: canManageMemberships ? () => _showInviteDialog(context, ref, businessProfileId) : null,
            tooltip: 'Invitar miembro',
          ),
        ],
      ),
      body: GlassBackdrop(
        child: TabBarView(
          controller: _tabController,
          children: [
            _buildEquipoTab(context, ref, businessProfileId, teamState, canManageMemberships),
            _buildConfigTab(context, ref, salonId, configState, canManageMemberships),
            _buildLiquidacionesTab(context, ref, salonId, liquidacionesState, canManageMemberships),
            _buildAdelantosTab(context, ref, salonId, advancesState, canManageMemberships),
          ],
        ),
      ),
    );
  }

  Widget _buildEquipoTab(BuildContext context, WidgetRef ref, String? businessProfileId, TeamState teamState, bool canManageMemberships) {
    final profile = ref.watch(businessProfileProvider).profile;
    return RefreshIndicator(
      onRefresh: () async {
        await ref.read(businessProfileProvider.notifier).load();
        if (businessProfileId != null) {
          await ref.read(teamProvider.notifier).load(businessProfileId);
        }
      },
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (profile != null) _buildCurrentOwnerCard(profile),
          const SizedBox(height: 16),
          if (teamState.members.isNotEmpty) ...[
            const Text(
              'Miembros del equipo',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15)),
            ),
            const SizedBox(height: 12),
            ...teamState.members.map((m) => _buildMemberTile(context, ref, businessProfileId, m, canManageMemberships)),
          ] else ...[
            _buildEmptyState(context, ref, businessProfileId, canManageMemberships),
          ],
          if (teamState.invitations.isNotEmpty) ...[
            const SizedBox(height: 24),
            const Text(
              'Invitaciones pendientes',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15)),
            ),
            const SizedBox(height: 12),
            ...teamState.invitations.map((inv) => _buildInvitationTile(context, ref, businessProfileId, inv, canManageMemberships)),
          ],
          if (teamState.isLoading) const Center(child: CircularProgressIndicator()),
          if (teamState.error != null)
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text('Error: ${mensajeHumano(teamState.error!)}', style: const TextStyle(color: Colors.red)),
            ),
        ],
      ),
    );
  }

  Widget _buildConfigTab(BuildContext context, WidgetRef ref, String? businessProfileId, SalonWorkersConfigState configState, bool canManageMemberships) {
    if (!canManageMemberships) {
      return const Center(child: Text('Solo el propietario puede configurar trabajadores.', style: TextStyle(color: Color(0xFF8C7E74))));
    }
    if (businessProfileId == null) return const SizedBox.shrink();

    return RefreshIndicator(
      onRefresh: () => ref.read(salonWorkersConfigProvider.notifier).load(businessProfileId),
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Periodicidad de liquidación
          SalonGlassCard(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Periodicidad de liquidación', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
                  const SizedBox(height: 8),
                  const Text('Define cada cuánto se calculan y pagan las comisiones.', style: TextStyle(fontSize: 13, color: Color(0xFF8C7E74))),
                  const SizedBox(height: 16),
                  DropdownButtonFormField<String>(
                    value: configState.periodoLiquidacion,
                    decoration: const InputDecoration(labelText: 'Periodo', prefixIcon: Icon(Icons.calendar_today_rounded)),
                    items: const [
                      DropdownMenuItem(value: 'SEMANA', child: Text('Semanal')),
                      DropdownMenuItem(value: 'QUINCENA', child: Text('Quincenal')),
                      DropdownMenuItem(value: 'MES', child: Text('Mensual')),
                    ],
                    onChanged: configState.isLoading ? null : (value) async {
                      if (value != null) {
                        await ref.read(salonWorkersConfigProvider.notifier).updatePayoutPeriod(salonId: businessProfileId, periodo: value);
                        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Periodo actualizado a ${value == 'SEMANA' ? 'Semanal' : value == 'QUINCENA' ? 'Quincenal' : 'Mensual'}')));
                      }
                    },
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          // Configuración por trabajador
          const Text('Comisión por trabajador', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
          const SizedBox(height: 8),
          const Text('Define el % de comisión y si recibe pagos como trabajador.', style: TextStyle(fontSize: 13, color: Color(0xFF8C7E74))),
          const SizedBox(height: 12),
          if (configState.isLoading)
            const Center(child: CircularProgressIndicator())
          else if (configState.workers.isEmpty)
            const SalonGlassCard(child: Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No hay trabajadores configurados.', style: TextStyle(color: Color(0xFF8C7E74))))))
          else
            ...configState.workers.map((w) => _buildWorkerConfigTile(context, ref, businessProfileId, w, configState.isLoading)),
        ],
      ),
    );
  }

  Widget _buildWorkerConfigTile(BuildContext context, WidgetRef ref, String businessProfileId, SalonWorkerConfig worker, bool isLoading) {
    final comisionCtrl = TextEditingController(text: worker.comisionPorcentaje?.toStringAsFixed(0) ?? '');
    final recibePagos = worker.recibePagos;

    return SalonGlassCard(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(backgroundColor: Color(0xFFC5A052).withOpacity(0.1), child: Icon(Icons.person, color: Color(0xFFC5A052))),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(worker.nombre, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                      Text('${worker.subRol} · ${worker.rol}', style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
                    ],
                  ),
                ),
                Switch(
                  value: recibePagos,
                  onChanged: isLoading ? null : (val) async {
                    await ref.read(salonWorkersConfigProvider.notifier).updateWorkerConfig(
                      salonId: businessProfileId,
                      workerId: worker.userId,
                      recibePagos: val,
                    );
                    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(val ? 'Recibe pagos activado' : 'Recibe pagos desactivado')));
                  },
                  activeColor: Color(0xFFC5A052),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: comisionCtrl,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(
                labelText: 'Comisión %',
                hintText: 'Ej: 40 (vacío = 100%)',
                prefixIcon: const Icon(Icons.percent_rounded),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              ),
              onSubmitted: isLoading ? null : (val) async {
                final pct = double.tryParse(val);
                if (pct != null && pct >= 0 && pct <= 100) {
                  await ref.read(salonWorkersConfigProvider.notifier).updateWorkerConfig(
                    salonId: businessProfileId,
                    workerId: worker.userId,
                    comisionPorcentaje: pct,
                  );
                  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Comisión actualizada a $pct%')));
                } else if (val.isEmpty) {
                  await ref.read(salonWorkersConfigProvider.notifier).updateWorkerConfig(
                    salonId: businessProfileId,
                    workerId: worker.userId,
                    comisionPorcentaje: null,
                  );
                  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Comisión restablecida a 100%')));
                } else {
                  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Ingresa un valor entre 0 y 100')));
                }
              },
            ),
            const SizedBox(height: 8),
            Text('Comisión efectiva: ${worker.comisionEfectiva.toStringAsFixed(0)}%', style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
          ],
        ),
      ),
    );
  }

  Widget _buildLiquidacionesTab(BuildContext context, WidgetRef ref, String? businessProfileId, SalonLiquidacionesState liquidacionesState, bool canManageMemberships) {
    if (!canManageMemberships) {
      return const Center(child: Text('Solo el propietario/administrador ve liquidaciones.', style: TextStyle(color: Color(0xFF8C7E74))));
    }
    if (businessProfileId == null) return const SizedBox.shrink();

    final response = liquidacionesState.response;

    return RefreshIndicator(
      onRefresh: () => ref.read(salonLiquidacionesProvider.notifier).load(salonId: businessProfileId),
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (liquidacionesState.isLoading)
            const Center(child: CircularProgressIndicator())
          else if (response == null)
            const Center(child: Text('No hay datos de liquidaciones.', style: TextStyle(color: Color(0xFF8C7E74))))
          else ...[
            // Periodo
            SalonGlassCard(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(
                  children: [
                    const Icon(Icons.calendar_today_rounded, color: Color(0xFFC5A052), size: 28),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Periodo: ${response.periodo.tipo} (${response.periodo.desde} → ${response.periodo.hasta})', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
                          const SizedBox(height: 4),
                          Text('Liquidaciones calculadas sobre servicios con pago en Caja (INGRESO/SERVICIO).', style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            // Totales
            SalonGlassCard(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Totales del periodo', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
                    const SizedBox(height: 12),
                    _buildTotalRow('Bruto (servicios)', response.totales.bruto),
                    _buildTotalRow('Comisión', response.totales.comision, isHighlight: true),
                    _buildTotalRow('Adelantos aplicados', response.totales.adelantos),
                    const Divider(height: 24),
                    _buildTotalRow('Neto a pagar', response.totales.neto, isTotal: true),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            // Selector individual por trabajador
            const Text('Trabajadores', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
            const SizedBox(height: 4),
            const Text('Toca un trabajador para ver su cuenta individual.', style: TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
            const SizedBox(height: 12),
            if (response.workers.isNotEmpty) ...[
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: response.workers.map((w) {
                  final selectedId = _liquidacionWorkerSel ?? response.workers.first.userId;
                  final selected = selectedId == w.userId;
                  return ChoiceChip(
                    label: Text(w.nombre),
                    selected: selected,
                    onSelected: (_) => setState(() => _liquidacionWorkerSel = w.userId),
                    selectedColor: const Color(0xFFC5A052),
                    backgroundColor: const Color(0xFFFAF6EE),
                    labelStyle: TextStyle(
                      color: const Color(0xFF1F1A15),
                      fontWeight: selected ? FontWeight.bold : FontWeight.normal,
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 16),
              Builder(builder: (context) {
                final selectedId = _liquidacionWorkerSel ?? response.workers.first.userId;
                final selected = response.workers.firstWhere(
                  (w) => w.userId == selectedId,
                  orElse: () => response.workers.first,
                );
                return _buildLiquidacionWorkerTile(
                    context, ref, businessProfileId, selected, liquidacionesState.isLoading);
              }),
            ] else
              const Text('No hay trabajadores con movimiento en este periodo.',
                  style: TextStyle(color: Color(0xFF8C7E74))),
          ],
        ],
      ),
    );
  }

  Widget _buildTotalRow(String label, double value, {bool isHighlight = false, bool isTotal = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(fontSize: isTotal ? 16 : 14, fontWeight: isTotal ? FontWeight.bold : FontWeight.normal, color: isHighlight ? Color(0xFFC5A052) : Color(0xFF1F1A15))),
          Text('\$${value.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP', style: TextStyle(fontSize: isTotal ? 16 : 14, fontWeight: isTotal ? FontWeight.bold : FontWeight.w600, color: isTotal ? Color(0xFF1F1A15) : Color(0xFF1F1A15))),
        ],
      ),
    );
  }

  Widget _buildLiquidacionWorkerTile(BuildContext context, WidgetRef ref, String businessProfileId, SalonWorkerLiquidacion worker, bool isLoading) {
    return SalonGlassCard(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(backgroundColor: worker.yaLiquidado ? Colors.green.withOpacity(0.1) : Color(0xFFC5A052).withOpacity(0.1), child: Icon(worker.yaLiquidado ? Icons.check_circle : Icons.person, color: worker.yaLiquidado ? Colors.green : Color(0xFFC5A052))),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(worker.nombre, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                      Text('${worker.subRol} · Comisión: ${worker.comisionPorcentaje.toStringAsFixed(0)}%', style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: worker.yaLiquidado ? Colors.green : Color(0xFFF59E0B),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Text(worker.yaLiquidado ? 'LIQUIDADO' : 'PENDIENTE', style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white)),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(child: _buildMiniStat('Servicios', worker.servicios.toString())),
                Expanded(child: _buildMiniStat('Bruto', '\$${worker.bruto.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP')),
                Expanded(child: _buildMiniStat('Comisión', '\$${worker.comision.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP')),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(child: _buildMiniStat('Adelantos pend.', '\$${worker.adelantosPendientes.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP')),
                Expanded(child: _buildMiniStat('Se descuentan', '\$${worker.adelantosAplicables.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP')),
                Expanded(child: _buildMiniStat('Neto', '\$${worker.neto.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP', isHighlight: true)),
              ],
            ),
            if (!worker.yaLiquidado && worker.neto > 0) ...[
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: isLoading ? null : () => _showPayoutDialog(context, ref, businessProfileId, worker),
                  icon: const Icon(Icons.payments_rounded),
                  label: const Text('Pagar liquidación'),
                  style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC5A052), foregroundColor: const Color(0xFF1F1A15)),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildMiniStat(String label, String value, {bool isHighlight = false}) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFF8C7E74))),
        const SizedBox(height: 2),
        Text(value, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: isHighlight ? Color(0xFFC5A052) : Color(0xFF1F1A15))),
      ],
    );
  }

  Widget _buildAdelantosTab(BuildContext context, WidgetRef ref, String? salonId, SalonAdvancesState advancesState, bool canManageMemberships) {
      if (!canManageMemberships) {
        return const Center(child: Text('Solo el propietario/administrador gestiona adelantos.', style: TextStyle(color: Color(0xFF8C7E74))));
      }
      if (salonId == null) return const SizedBox.shrink();

      return RefreshIndicator(
        onRefresh: () => ref.read(salonAdvancesProvider.notifier).load(salonId: salonId),
        child: Column(
          children: [
            // Header con botón nuevo adelanto
            Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Adelantos (vouchers)', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
                  FilledButton.icon(
                    onPressed: advancesState.isLoading ? null : () => _showCreateAdvanceDialog(context, ref, salonId),
                    icon: const Icon(Icons.add_rounded),
                    label: const Text('Nuevo adelanto'),
                  style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC5A052), foregroundColor: const Color(0xFF1F1A15)),
                ),
              ],
            ),
          ),
          // Lista
          Expanded(
            child: advancesState.isLoading
                ? const Center(child: CircularProgressIndicator())
                : advancesState.advances.isEmpty
                    ? const Center(child: Text('No hay adelantos registrados.', style: TextStyle(color: Color(0xFF8C7E74))))
                    : ListView.separated(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        itemCount: advancesState.advances.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 8),
                        itemBuilder: (_, i) => _buildAdvanceTile(context, ref, salonId, advancesState.advances[i], advancesState.isLoading),
                      ),
          ),
        ],
      ),
    );
  }

  Widget _buildAdvanceTile(BuildContext context, WidgetRef ref, String? salonId, SalonWorkerAdvance advance, bool isLoading) {
    Color estadoColor;
    IconData estadoIcon;
    switch (advance.estado) {
      case 'PENDIENTE_DESCUENTO':
        estadoColor = Colors.amber;
        estadoIcon = Icons.pending_rounded;
        break;
      case 'DESCONTADO':
        estadoColor = Colors.green;
        estadoIcon = Icons.check_circle_rounded;
        break;
      case 'ANULADO':
        estadoColor = Colors.red;
        estadoIcon = Icons.cancel_rounded;
        break;
      default:
        estadoColor = Colors.grey;
        estadoIcon = Icons.help_rounded;
    }

    return SalonGlassCard(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ListTile(
        leading: CircleAvatar(backgroundColor: estadoColor.withOpacity(0.1), child: Icon(estadoIcon, color: estadoColor)),
        title: Text(advance.workerNombre, style: const TextStyle(fontWeight: FontWeight.bold)),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('\$${advance.monto.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP · ${advance.metodoPago} · ${advance.voucherRef}'),
            if (advance.descripcion != null) Text(advance.descripcion!, style: const TextStyle(fontSize: 11, color: Color(0xFF8C7E74))),
            Text('Creado: ${advance.creadoEn.day}/${advance.creadoEn.month}/${advance.creadoEn.year}', style: const TextStyle(fontSize: 11, color: Color(0xFF8C7E74))),
          ],
        ),
        trailing: advance.isPendiente && !isLoading
            ? IconButton(
                icon: const Icon(Icons.cancel_rounded, color: Colors.red, size: 20),
                onPressed: () async {
                  final confirm = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
                    title: const Text('Anular adelanto'),
                    content: Text('¿Anular el adelanto de \$${advance.monto.toStringAsFixed(0)} a ${advance.workerNombre}?'),
                    actions: [
                          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
                          FilledButton(onPressed: () => Navigator.pop(ctx, true), style: FilledButton.styleFrom(backgroundColor: Colors.red), child: const Text('Anular')),
                        ],
                      ));
                      if (confirm == true && context.mounted) {
                        await ref.read(salonAdvancesProvider.notifier).annul(salonId: salonId!, advanceId: advance.id);
                    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Adelanto anulado')));
                  }
                },
                tooltip: 'Anular',
              )
            : Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(color: estadoColor.withOpacity(0.1), borderRadius: BorderRadius.circular(20)),
                child: Text(advance.estado, style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: estadoColor)),
              ),
      ),
    );
  }

  Future<void> _showPayoutDialog(BuildContext context, WidgetRef ref, String businessProfileId, SalonWorkerLiquidacion worker) async {
    final metodoCtrl = TextEditingController(text: 'EFECTIVO');
    final metodos = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'OTRO'];
    String selectedMetodo = 'EFECTIVO';

    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setState) => AlertDialog(
        title: Text('Pagar liquidación a ${worker.nombre}'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Neto a pagar: \$${worker.neto.toStringAsFixed(0).replaceAllMapped(RegExp(r'(\d{1,3})(?=(\d{3})+(?!\d))'), (m) => '${m[1]}.')} COP', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Color(0xFFC5A052))),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              value: selectedMetodo,
              decoration: const InputDecoration(labelText: 'Método de pago', prefixIcon: Icon(Icons.payments_rounded)),
              items: metodos.map((m) => DropdownMenuItem(value: m, child: Text(m))).toList(),
              onChanged: (v) => setState(() => selectedMetodo = v ?? 'EFECTIVO'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancelar')),
          FilledButton(
            onPressed: () async {
              Navigator.pop(ctx);
              try {
                await ref.read(salonLiquidacionesProvider.notifier).createPayout(
                  salonId: businessProfileId,
                  workerId: worker.userId,
                  metodoPago: selectedMetodo,
                );
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Liquidación pagada a ${worker.nombre}')));
              } catch (e) {
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: ${mensajeHumano(e)}')));
              }
            },
            child: const Text('Confirmar pago'),
          ),
        ],
      )),
    );
  }

  Future<void> _showCreateAdvanceDialog(BuildContext context, WidgetRef ref, String? salonId) async {
    if (salonId == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('No hay salón activo')));
      return;
    }
    final configState = ref.read(salonWorkersConfigProvider);
    final workers = configState.workers.where((w) => w.esTrabajador && w.recibePagos).toList();
    if (workers.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('No hay trabajadores configurados para recibir pagos')));
      return;
    }

    int? selectedWorkerId;
    final montoCtrl = TextEditingController();
    final descripcionCtrl = TextEditingController();
    String selectedMetodo = 'EFECTIVO';
    final metodos = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'OTRO'];

    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setState) => AlertDialog(
        title: const Text('Nuevo adelanto (voucher)'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<int>(
                value: selectedWorkerId,
                decoration: const InputDecoration(labelText: 'Trabajador', prefixIcon: Icon(Icons.person_rounded)),
                items: workers.map((w) => DropdownMenuItem(value: w.userId, child: Text(w.nombre))).toList(),
                onChanged: (v) => setState(() => selectedWorkerId = v),
                validator: (v) => v == null ? 'Selecciona un trabajador' : null,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: montoCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Monto', hintText: 'Ej: 50000', prefixIcon: Icon(Icons.monetization_on_rounded)),
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                value: selectedMetodo,
                decoration: const InputDecoration(labelText: 'Método', prefixIcon: Icon(Icons.payments_rounded)),
                items: metodos.map((m) => DropdownMenuItem(value: m, child: Text(m))).toList(),
                onChanged: (v) => setState(() => selectedMetodo = v ?? 'EFECTIVO'),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: descripcionCtrl,
                decoration: const InputDecoration(labelText: 'Descripción (opcional)', prefixIcon: Icon(Icons.description_rounded)),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancelar')),
          FilledButton(
            onPressed: () async {
              final monto = double.tryParse(montoCtrl.text);
              if (selectedWorkerId == null || monto == null || monto <= 0) {
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Completa trabajador y monto válido')));
                return;
              }
              Navigator.pop(ctx);
              try {
                await ref.read(salonAdvancesProvider.notifier).create(
                  salonId: salonId!,
                  workerId: selectedWorkerId!,
                  monto: monto,
                  metodoPago: selectedMetodo,
                  descripcion: descripcionCtrl.text.trim().isEmpty ? null : descripcionCtrl.text.trim(),
                );
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Adelanto creado')));
              } catch (e) {
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: ${mensajeHumano(e)}')));
              }
            },
            child: const Text('Crear'),
          ),
        ],
      )),
    );
  }

  Widget _buildCurrentOwnerCard(SaasBusinessProfile profile) {
    return SalonGlassCard(
      blur: true,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          children: [
            CircleAvatar(radius: 28, backgroundColor: const Color(0xFFF59E0B), child: const Icon(Icons.person, color: Colors.white, size: 28)),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(profile.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
                  const SizedBox(height: 4),
                  Text('Propietario · ${profile.currentPlan.label}', style: const TextStyle(fontSize: 13, color: Color(0xFF8C7E74))),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(color: const Color(0xFFF59E0B), borderRadius: BorderRadius.circular(20)),
              child: const Text('OWNER', style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white)),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildEmptyState(BuildContext context, WidgetRef ref, String? businessProfileId, bool canManageMemberships) {
    return SalonGlassCard(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          children: [
            const Icon(Icons.group_outlined, size: 48, color: Color(0xFFC5A052)),
            const SizedBox(height: 12),
            const Text('Aún no tienes equipo', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF1F1A15))),
            const SizedBox(height: 8),
            const Text('Invita a tus colaboradores para que gestionen el salón contigo.', textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: Color(0xFF8C7E74))),
            const SizedBox(height: 16),
            if (canManageMemberships) FilledButton.icon(
              onPressed: () => _showInviteDialog(context, ref, businessProfileId),
              icon: const Icon(Icons.person_add_rounded),
              label: const Text('Invitar primer miembro'),
              style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC5A052), foregroundColor: const Color(0xFF1F1A15)),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMemberTile(BuildContext context, WidgetRef ref, String? businessProfileId, TeamMember member, bool canManageMemberships) {
    return SalonGlassCard(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ListTile(
        leading: CircleAvatar(backgroundColor: member.role.color.withOpacity(0.1), child: Icon(Icons.person, color: member.role.color)),
        title: Text(member.fullName.isNotEmpty ? member.fullName : member.email, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(member.email, style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
        trailing: canManageMemberships ? PopupMenuButton<String>(
          onSelected: (value) async {
            switch (value) {
              case 'change_role':
                _showChangeRoleDialog(context, ref, businessProfileId, member);
                break;
              case 'resend':
                if (member.id.isNotEmpty && businessProfileId != null) {
                  await _resendInvitation(context, ref, businessProfileId, member.id);
                }
                break;
              case 'remove':
                if (member.id.isNotEmpty && businessProfileId != null) {
                  final confirm = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
                    title: const Text('Remover miembro'),
                    content: Text('¿Eliminar a ${member.fullName.isNotEmpty ? member.fullName : member.email} del equipo?'),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
                      FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Eliminar')),
                    ],
                  ));
                  if (confirm == true) {
                    await ref.read(teamProvider.notifier).remove(businessProfileId, member.id);
                    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Miembro eliminado')));
                  }
                }
                break;
              case 'suspend':
              case 'reactivate':
                if (businessProfileId != null && member.id.isNotEmpty) {
                  try {
                    await ref.read(teamProvider.notifier).setMemberStatus(
                      businessProfileId,
                      member.id,
                      value == 'suspend' ? 'SUSPENDED' : 'ACTIVE',
                    );
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                        content: Text(value == 'suspend' ? 'Miembro suspendido' : 'Miembro reactivado'),
                      ));
                    }
                  } catch (e) {
                    if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: ${mensajeHumano(e)}')));
                  }
                }
                break;
            }
          },
          itemBuilder: (ctx) => member.isOwner ? const [] : [
            if (member.invitationStatus == InvitationStatus.accepted)
              const PopupMenuItem(value: 'change_role', child: Row(children: [Icon(Icons.badge_outlined, size: 18), SizedBox(width: 8), Text('Cambiar rol')])),
            if (member.invitationStatus == InvitationStatus.accepted)
              const PopupMenuItem(value: 'suspend', child: Row(children: [Icon(Icons.pause_circle_outline, size: 18), SizedBox(width: 8), Text('Suspender')])),
            if (member.invitationStatus == InvitationStatus.suspended)
              const PopupMenuItem(value: 'reactivate', child: Row(children: [Icon(Icons.play_circle_outline, size: 18), SizedBox(width: 8), Text('Reactivar')])),
            if (member.invitationStatus == InvitationStatus.accepted || member.invitationStatus == InvitationStatus.suspended)
              const PopupMenuItem(value: 'remove', child: Row(children: [Icon(Icons.delete_outline, size: 18, color: Colors.red), SizedBox(width: 8), Text('Eliminar', style: TextStyle(color: Colors.red))])),
          ],
        ) : null,
      ),
    );
  }

  Widget _buildInvitationTile(BuildContext context, WidgetRef ref, String? businessProfileId, TeamInvitation invitation, bool canManageMemberships) {
    return SalonGlassCard(
      margin: const EdgeInsets.only(bottom: 8),
      color: const Color(0xFFFFF8E1),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ListTile(
        leading: CircleAvatar(backgroundColor: Colors.amber.withOpacity(0.2), child: Icon(Icons.pending, color: Colors.amber, size: 20)),
        title: Text(invitation.email, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text('Rol: ${invitation.role.label} · ${invitation.status.label}', style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74))),
        trailing: canManageMemberships ? Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconButton(
              key: Key('team-resend-invitation-${invitation.id}'),
              icon: const Icon(Icons.send_rounded, color: Color(0xFFC5A052), size: 20),
              onPressed: () async {
                if (businessProfileId != null) {
                  await _resendInvitation(context, ref, businessProfileId, invitation.id);
                }
              },
              tooltip: 'Reenviar',
            ),
            IconButton(
              icon: const Icon(Icons.cancel_rounded, color: Colors.red, size: 20),
              onPressed: () async {
                if (businessProfileId != null) {
                  await ref.read(teamProvider.notifier).remove(businessProfileId, invitation.id);
                  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Invitación cancelada')));
                }
              },
              tooltip: 'Cancelar',
            ),
          ],
        ) : null,
      ),
    );
  }

  Future<void> _showInviteDialog(BuildContext context, WidgetRef ref, String? businessProfileId) async {
    if (businessProfileId == null) return;
    final emailCtrl = TextEditingController();
    MembershipRole selectedRole = MembershipRole.staff;
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Invitar miembro'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: emailCtrl, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email', hintText: 'colaborador@email.com', prefixIcon: Icon(Icons.email_outlined))),
            const SizedBox(height: 8),
            const Text(
              'La persona debe tener una cuenta GlowApp registrada. Solo podrá aceptar con este correo y el enlace vence en 7 días.',
              style: TextStyle(fontSize: 12, color: Color(0xFF8C7E74)),
            ),
            const SizedBox(height: 16),
            DropdownButtonFormField<MembershipRole>(
                          value: selectedRole,
                          decoration: const InputDecoration(labelText: 'Rol', prefixIcon: Icon(Icons.badge_outlined)),
              items: [MembershipRole.admin, MembershipRole.manager, MembershipRole.staff].map((r) => DropdownMenuItem(value: r, child: Text(r.label))).toList(),
              onChanged: (v) => selectedRole = v ?? MembershipRole.staff,
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancelar')),
          FilledButton(
            onPressed: () async {
              final email = emailCtrl.text.trim();
              if (email.isNotEmpty && email.contains('@')) {
                Navigator.pop(ctx);
                try {
                  final emailSent = await ref.read(teamProvider.notifier).invite(businessProfileId, InviteMemberRequest(email: email, role: selectedRole));
                  if (context.mounted) _showInvitationResult(context, emailSent);
                } catch (e) {
                  if (!context.mounted) return;
                  if (e is SaasQuotaExceededException) {
                    _showQuotaExceeded(context, e);
                  } else {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: ${mensajeHumano(e)}')));
                  }
                }
              }
            },
            child: const Text('Invitar'),
          ),
        ],
      ),
    );
  }

  void _showInvitationResult(BuildContext context, bool emailSent, {bool isResend = false}) {
    final message = emailSent
        ? (isResend ? 'Invitación reenviada por correo' : 'Invitación enviada por correo')
        : (isResend
            ? 'La invitación se renovó, pero no se confirmó el envío del correo.'
            : 'La invitación se creó, pero no se confirmó el envío del correo.');
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _resendInvitation(
    BuildContext context,
    WidgetRef ref,
    String businessProfileId,
    String invitationId,
  ) async {
    try {
      final emailSent = await ref.read(teamProvider.notifier)
          .resendInvitation(businessProfileId, invitationId);
      if (context.mounted) {
        _showInvitationResult(context, emailSent, isResend: true);
      }
    } catch (error) {
      // The invite may have been accepted from another session. Reload so the
      // stale pending row disappears and the active member becomes visible.
      await ref.read(teamProvider.notifier).load(businessProfileId);
      if (!context.mounted) return;

      if (error is SaasQuotaExceededException) {
        _showQuotaExceeded(context, error);
        return;
      }

      final errorText = error.toString();
      final message = errorText.contains('404') ||
              errorText.contains('Invitación pendiente no encontrada')
          ? 'La invitación ya no está pendiente. Actualizamos el equipo; revisa si la persona ya se unió.'
          : 'No se pudo reenviar la invitación: ${mensajeHumano(error)}';
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    }
  }

  void _showQuotaExceeded(
    BuildContext context,
    SaasQuotaExceededException error,
  ) {
    showDialog<void>(
      context: context,
      builder: (_) => SaasQuotaExceededDialog(
        error: error,
        onViewBilling: () => Navigator.pushNamed(context, '/saas/billing'),
      ),
    );
  }

  Future<void> _showChangeRoleDialog(BuildContext context, WidgetRef ref, String? businessProfileId, TeamMember member) async {
    if (businessProfileId == null) return;
    MembershipRole selectedRole = member.role;
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Cambiar rol de ${member.fullName.isNotEmpty ? member.fullName : member.email}'),
        content: DropdownButtonFormField<MembershipRole>(
                  value: selectedRole,
                  decoration: const InputDecoration(labelText: 'Nuevo rol', prefixIcon: Icon(Icons.badge_outlined)),
          items: [MembershipRole.admin, MembershipRole.manager, MembershipRole.staff].map((r) => DropdownMenuItem(value: r, child: Text(r.label))).toList(),
          onChanged: (v) => selectedRole = v ?? MembershipRole.staff,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancelar')),
          FilledButton(
            onPressed: () async {
              Navigator.pop(ctx);
              if (selectedRole != member.role && member.id.isNotEmpty) {
                await ref.read(teamProvider.notifier).updateRole(businessProfileId, member.id, selectedRole);
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Rol actualizado')));
              }
            },
            child: const Text('Guardar'),
          ),
        ],
      ),
    );
  }
}

