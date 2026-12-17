// lib/providers/saas_providers.dart
/// SAAS PROVIDERS (Riverpod)
/// State management for SaaS functionality.
/// Providers for BusinessProfile, Team, Billing, Usage, API Keys.
library saas_providers;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/foundation.dart';

import '../models/saas/saas_models.dart';
import '../services/saas_api_service.dart';
import '../services/api_service.dart';

// ════════════════════════════════════════════════════════════════
// STATE CLASSES
// ═══════════════════════════════════════════════════════════════

/// Estado genérico para async operations
@immutable
class AsyncState<T> {
  final T? data;
  final Object? error;
  final bool isLoading;
  final StackTrace? stackTrace;

  const AsyncState({
    this.data,
    this.error,
    this.isLoading = false,
    this.stackTrace,
  });

  const AsyncState.loading() : this(isLoading: true);
  const AsyncState.data(T data) : this(data: data);
  const AsyncState.error(Object error, [StackTrace? stackTrace])
      : this(error: error, stackTrace: stackTrace);

  bool get hasData => data != null;
  bool get hasError => error != null;

  T get value {
    if (hasData) return data!;
    throw StateError('No data available');
  }

  @override
  String toString() {
    if (isLoading) return 'AsyncState.loading()';
    if (hasError) return 'AsyncState.error($error)';
    if (hasData) return 'AsyncState.data($data)';
    return 'AsyncState.empty()';
  }
}

/// Estado del Business Profile
@immutable
class BusinessProfileState {
  final SaasBusinessProfile? profile;
  final Membership? membership;
  final bool isLoading;
  final Object? error;

  const BusinessProfileState({
    this.profile,
    this.membership,
    this.isLoading = false,
    this.error,
  });

  BusinessProfileState copyWith({
    SaasBusinessProfile? profile,
    Membership? membership,
    bool? isLoading,
    Object? error,
  }) {
    return BusinessProfileState(
      profile: profile ?? this.profile,
      membership: membership ?? this.membership,
      isLoading: isLoading ?? this.isLoading,
      error: error ?? this.error,
    );
  }

  BusinessProfileState loading() => copyWith(isLoading: true);
  BusinessProfileState loaded(SaasBusinessProfile p, Membership m) =>
      copyWith(profile: p, membership: m, isLoading: false, error: null);
  BusinessProfileState failed(Object e) => copyWith(isLoading: false, error: e);
}

/// Estado del Team
@immutable
class TeamState {
  final List<TeamMember> members;
  final List<TeamInvitation> invitations;
  final bool isLoading;
  final Object? error;

  const TeamState({
    this.members = const [],
    this.invitations = const [],
    this.isLoading = false,
    this.error,
  });

  TeamState copyWith({
    List<TeamMember>? members,
    List<TeamInvitation>? invitations,
    bool? isLoading,
    Object? error,
    bool clearError = false,
  }) {
    return TeamState(
      members: members ?? this.members,
      invitations: invitations ?? this.invitations,
      isLoading: isLoading ?? this.isLoading,
      error: clearError ? null : error ?? this.error,
    );
  }
}

/// Estado de Billing
@immutable
class BillingState {
  final Subscription? subscription;
  final List<Invoice> invoices;
  final List<Map<String, dynamic>> paymentMethods;
  final Map<String, dynamic>? nextPayment;
  final String? currentPlan;
  final bool checkoutAvailable;
  final Map<String, dynamic>? latestBillingAttempt;
  final bool isLoading;
  final Object? error;

  const BillingState({
    this.subscription,
    this.invoices = const [],
    this.paymentMethods = const [],
    this.nextPayment,
    this.currentPlan,
    this.checkoutAvailable = false,
    this.latestBillingAttempt,
    this.isLoading = false,
    this.error,
  });

  BillingState copyWith({
    Subscription? subscription,
    List<Invoice>? invoices,
    List<Map<String, dynamic>>? paymentMethods,
    Map<String, dynamic>? nextPayment,
    String? currentPlan,
    bool? checkoutAvailable,
    Map<String, dynamic>? latestBillingAttempt,
    bool clearLatestBillingAttempt = false,
    bool? isLoading,
    Object? error,
  }) {
    return BillingState(
      subscription: subscription ?? this.subscription,
      invoices: invoices ?? this.invoices,
      paymentMethods: paymentMethods ?? this.paymentMethods,
      nextPayment: nextPayment ?? this.nextPayment,
      currentPlan: currentPlan ?? this.currentPlan,
      checkoutAvailable: checkoutAvailable ?? this.checkoutAvailable,
      latestBillingAttempt: clearLatestBillingAttempt
          ? null
          : latestBillingAttempt ?? this.latestBillingAttempt,
      isLoading: isLoading ?? this.isLoading,
      error: error ?? this.error,
    );
  }
}

/// Estado de Usage
@immutable
class UsageState {
  final UsageSummary? summary;
  final bool isLoading;
  final Object? error;

  const UsageState({
    this.summary,
    this.isLoading = false,
    this.error,
  });

  UsageState copyWith({
    UsageSummary? summary,
    bool? isLoading,
    Object? error,
  }) {
    return UsageState(
      summary: summary ?? this.summary,
      isLoading: isLoading ?? this.isLoading,
      error: error ?? this.error,
    );
  }
}

/// Estado de API Keys
@immutable
class ApiKeysState {
  final List<ApiKey> keys;
  final bool isLoading;
  final Object? error;

  const ApiKeysState({
    this.keys = const [],
    this.isLoading = false,
    this.error,
  });

  ApiKeysState copyWith({
    List<ApiKey>? keys,
    bool? isLoading,
    Object? error,
  }) {
    return ApiKeysState(
      keys: keys ?? this.keys,
      isLoading: isLoading ?? this.isLoading,
      error: error ?? this.error,
    );
  }
}

/// Estado de Planes
@immutable
class PlansState {
  final List<SaasPlan> plans;
  final bool isLoading;
  final Object? error;

  const PlansState({
    this.plans = const [],
    this.isLoading = false,
    this.error,
  });

  PlansState copyWith({
    List<SaasPlan>? plans,
    bool? isLoading,
    Object? error,
  }) {
    return PlansState(
      plans: plans ?? this.plans,
      isLoading: isLoading ?? this.isLoading,
      error: error ?? this.error,
    );
  }
}

// ═══════════════════════════════════════════════════════════════
// NOTIFIERS
// ═══════════════════════════════════════════════════════════════

class BusinessProfileNotifier extends StateNotifier<BusinessProfileState> {
  BusinessProfileNotifier() : super(const BusinessProfileState());

  Future<void> load() async {
    state = state.loading();
    try {
      final tenant = await SaasApiService.getMyTenant();
      if (tenant != null) {
        state = state.loaded(
          tenant.profile,
          Membership(
            id: '',
            userId: '',
            businessProfileId: tenant.profile.id,
            role: tenant.role,
            joinedAt: tenant.profile.createdAt,
            isActive: true,
          ),
        );
      } else {
        state = state.copyWith(isLoading: false, profile: null);
      }
    } catch (e, st) {
      state = state.failed(e);
      if (kDebugMode) debugPrint('BusinessProfileNotifier.load error: $e\n$st');
    }
  }

  /// Provisiona el tenant desde el salón del usuario (idempotente).
  Future<SaasBusinessProfile> create(CreateBusinessProfileRequest request) async {
    state = state.loading();
    try {
      final profile = await SaasApiService.provisionTenant(plan: request.planId);
      state = state.loaded(profile, Membership(
        id: '',
        userId: '',
        businessProfileId: profile.id,
        role: MembershipRole.owner,
        joinedAt: profile.createdAt,
        isActive: true,
      ));
      return profile;
    } catch (e, st) {
      state = state.failed(e);
      if (kDebugMode) debugPrint('BusinessProfileNotifier.create error: $e\n$st');
      rethrow;
    }
  }

  Future<void> refresh() => load();
}

class TeamNotifier extends StateNotifier<TeamState> {
  TeamNotifier() : super(const TeamState());

  Future<void> load(String businessProfileId) async {
    state = state.copyWith(isLoading: true);
    try {
      final members = await SaasApiService.getTeamMembers(businessProfileId);
      // El backend no expone un listado aparte de invitaciones: se derivan
      // de las memberships en estado PENDING.
      final invitations = members
          .where((m) => m.invitationStatus == InvitationStatus.pending || m.invitationStatus == InvitationStatus.expired)
          .map((m) => TeamInvitation(
                id: m.id,
                businessProfileId: businessProfileId,
                email: m.email,
                role: m.role,
                invitedByUserId: '',
                status: m.invitationStatus,
                expiresAt: m.inviteExpiresAt ?? DateTime.now().add(const Duration(days: 7)),
                createdAt: m.invitedAt ?? DateTime.now(),
              ))
          .toList();
      final activeMembers = members.where((m) =>
          m.invitationStatus == InvitationStatus.accepted || m.invitationStatus == InvitationStatus.suspended).toList();
      state = state.copyWith(
        members: activeMembers,
        invitations: invitations,
        isLoading: false,
        clearError: true,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.load error: $e\n$st');
    }
  }

  Future<bool> invite(String businessProfileId, InviteMemberRequest request) async {
    state = state.copyWith(isLoading: true);
    try {
      final emailSent = await SaasApiService.inviteMember(businessProfileId, request);
      await load(businessProfileId);
      return emailSent;
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.invite error: $e\n$st');
      rethrow;
    }
  }

  Future<void> updateRole(String businessProfileId, String memberId, MembershipRole role) async {
    state = state.copyWith(isLoading: true);
    try {
      await SaasApiService.updateMemberRole(businessProfileId, memberId, role);
      await load(businessProfileId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.updateRole error: $e\n$st');
      rethrow;
    }
  }

  Future<void> remove(String businessProfileId, String memberId) async {
    state = state.copyWith(isLoading: true);
    try {
      await SaasApiService.removeMember(businessProfileId, memberId);
      state = state.copyWith(
        members: state.members.where((m) => m.id != memberId).toList(),
        isLoading: false,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.remove error: $e\n$st');
      rethrow;
    }
  }

  Future<void> setMemberStatus(String businessProfileId, String memberId, String status) async {
    state = state.copyWith(isLoading: true);
    try {
      await SaasApiService.setMemberStatus(businessProfileId, memberId, status);
      await load(businessProfileId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.setMemberStatus error: $e\\n$st');
      rethrow;
    }
  }

  Future<bool> resendInvitation(String businessProfileId, String invitationId) async {
    state = state.copyWith(isLoading: true);
    try {
      final emailSent = await SaasApiService.resendInvitation(businessProfileId, invitationId);
      await load(businessProfileId);
      return emailSent;
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('TeamNotifier.resendInvitation error: $e\n$st');
      rethrow;
    }
  }
}

class BillingNotifier extends StateNotifier<BillingState> {
  BillingNotifier() : super(const BillingState());

  Future<void> load(String businessProfileId) async {
    state = state.copyWith(isLoading: true);
    try {
      final summary = await SaasApiService.getBillingSummary();
      final rawSub = summary['subscription'];
      final subscription = rawSub is Map<String, dynamic>
          ? Subscription.fromJson(rawSub)
          : null;

      final rawInvoices = (summary['recentInvoices'] as List<dynamic>?) ?? const [];
      List<Invoice> invoices = rawInvoices
          .whereType<Map<String, dynamic>>()
          .map((j) => Invoice.fromJson(j))
          .toList();

      // El resumen trae solo las 10 recientes: pedimos la lista completa si falla no bloquea.
      try {
        invoices = await SaasApiService.getInvoices(businessProfileId);
      } catch (e) {
        if (kDebugMode) debugPrint('⚠️ BillingNotifier.getInvoices (usa recientes): $e');
      }

      List<Map<String, dynamic>> methods = const [];
      try {
        methods = await SaasApiService.getPaymentMethods(businessProfileId);
      } catch (e) {
        if (kDebugMode) debugPrint('⚠️ BillingNotifier.getPaymentMethods: $e');
      }

      final rawNext = summary['nextPayment'];
      state = state.copyWith(
        subscription: subscription,
        invoices: invoices,
        paymentMethods: methods,
        nextPayment: rawNext is Map<String, dynamic> ? rawNext : null,
        currentPlan: summary['currentPlan'] as String?,
        checkoutAvailable: summary['checkoutAvailable'] == true,
        latestBillingAttempt: summary['latestBillingAttempt'] is Map<String, dynamic>
            ? Map<String, dynamic>.from(summary['latestBillingAttempt'] as Map)
            : null,
        clearLatestBillingAttempt: summary['latestBillingAttempt'] == null,
        isLoading: false,
        error: null,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('BillingNotifier.load error: $e\n$st');
    }
  }

  Future<CheckoutSessionResponse> createCheckout(
    String businessProfileId,
    CreateCheckoutRequest request,
  ) async {
    state = state.copyWith(isLoading: true);
    try {
      final session = await SaasApiService.createCheckoutSession(businessProfileId, request);
      state = state.copyWith(isLoading: false);
      return session;
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('BillingNotifier.createCheckout error: $e\n$st');
      rethrow;
    }
  }

  /// Cambia de plan sin checkout (downgrade o upgrade interno).
  Future<void> changePlan(String businessProfileId, SaasPlanTier tier) async {
    state = state.copyWith(isLoading: true);
    try {
      await SaasApiService.changePlan(tier.code);
      await load(businessProfileId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('BillingNotifier.changePlan error: $e\n$st');
      rethrow;
    }
  }

  /// URL del Stripe Billing Portal (tarjetas, facturas). null si no hay customer Stripe.
  Future<String?> portalUrl({String? returnUrl}) =>
      SaasApiService.createPortalSession(returnUrl: returnUrl);

  Future<Subscription> cancelSubscription(String businessProfileId, {bool atPeriodEnd = true}) async {
    state = state.copyWith(isLoading: true);
    try {
      final sub = await SaasApiService.cancelSubscription(businessProfileId, atPeriodEnd: atPeriodEnd);
      state = state.copyWith(subscription: sub, isLoading: false);
      return sub;
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('BillingNotifier.cancelSubscription error: $e\n$st');
      rethrow;
    }
  }
}

class UsageNotifier extends StateNotifier<UsageState> {
  UsageNotifier() : super(const UsageState());

  Future<void> load(String businessProfileId) async {
    state = state.copyWith(isLoading: true);
    try {
      final summary = await SaasApiService.getUsageSummary(businessProfileId);
      state = state.copyWith(summary: summary, isLoading: false, error: null);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('UsageNotifier.load error: $e\n$st');
    }
  }
}

class ApiKeysNotifier extends StateNotifier<ApiKeysState> {
  ApiKeysNotifier() : super(const ApiKeysState());

  Future<void> load(String businessProfileId) async {
    state = state.copyWith(isLoading: true);
    try {
      final keys = await SaasApiService.getApiKeys(businessProfileId);
      state = state.copyWith(keys: keys, isLoading: false, error: null);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('ApiKeysNotifier.load error: $e\n$st');
    }
  }

  Future<ApiKey> create(String businessProfileId, CreateApiKeyRequest request) async {
    state = state.copyWith(isLoading: true);
    try {
      final key = await SaasApiService.createApiKey(businessProfileId, request);
      state = state.copyWith(keys: [...state.keys, key], isLoading: false);
      return key;
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('ApiKeysNotifier.create error: $e\n$st');
      rethrow;
    }
  }

  Future<void> revoke(String businessProfileId, String keyId) async {
    state = state.copyWith(isLoading: true);
    try {
      await SaasApiService.revokeApiKey(businessProfileId, keyId);
      final keys = await SaasApiService.getApiKeys(businessProfileId);
      state = state.copyWith(keys: keys, isLoading: false);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('ApiKeysNotifier.revoke error: $e\n$st');
      rethrow;
    }
  }
}

class PlansNotifier extends StateNotifier<PlansState> {
  PlansNotifier() : super(const PlansState());

  Future<void> load() async {
    state = state.copyWith(isLoading: true);
    try {
      final plans = await SaasApiService.getPlans();
      state = state.copyWith(plans: plans, isLoading: false, error: null);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('PlansNotifier.load error: $e\\n$st');
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// SALON WORKERS NOTIFIERS
// ═══════════════════════════════════════════════════════════════

class SalonWorkersConfigNotifier extends StateNotifier<SalonWorkersConfigState> {
  SalonWorkersConfigNotifier() : super(const SalonWorkersConfigState(periodoLiquidacion: null, workers: [], isLoading: false, error: null));

  Future<void> load(String salonId) async {
    state = state.copyWith(isLoading: true);
    try {
      final data = await ApiService.fetchSalonWorkerConfig(salonId);
      final workers = (data['workers'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(SalonWorkerConfig.fromJson)
          .toList();
      state = state.copyWith(
        periodoLiquidacion: data['periodo'] as String?,
        workers: workers,
        isLoading: false,
        clearError: true,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonWorkersConfigNotifier.load error: $e\\n$st');
    }
  }

  Future<void> updateWorkerConfig({
    required String salonId,
    required int workerId,
    double? comisionPorcentaje,
    bool? recibePagos,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      await ApiService.updateSalonWorkerConfig(
        salonId: salonId,
        workerId: workerId,
        comisionPorcentaje: comisionPorcentaje,
        recibePagos: recibePagos,
      );
      await load(salonId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonWorkersConfigNotifier.updateWorkerConfig error: $e\\n$st');
      rethrow;
    }
  }

  Future<void> updatePayoutPeriod({
    required String salonId,
    required String periodo,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      await ApiService.updateSalonPayoutPeriod(salonId: salonId, periodo: periodo);
      state = state.copyWith(periodoLiquidacion: periodo, isLoading: false);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonWorkersConfigNotifier.updatePayoutPeriod error: $e\\n$st');
      rethrow;
    }
  }
}

class SalonLiquidacionesNotifier extends StateNotifier<SalonLiquidacionesState> {
  SalonLiquidacionesNotifier() : super(const SalonLiquidacionesState(response: null, isLoading: false, error: null));

  Future<void> load({
    required String salonId,
    String? desde,
    String? hasta,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      final data = await ApiService.fetchSalonLiquidaciones(
        salonId: salonId,
        desde: desde,
        hasta: hasta,
      );
      state = state.copyWith(
        response: SalonLiquidacionesResponse.fromJson(data),
        isLoading: false,
        clearError: true,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonLiquidacionesNotifier.load error: $e\\n$st');
    }
  }

  Future<void> createPayout({
    required String salonId,
    required int workerId,
    required String metodoPago,
    String? periodoDesde,
    String? periodoHasta,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      await ApiService.createSalonWorkerPayout(
        salonId: salonId,
        workerId: workerId,
        metodoPago: metodoPago,
        periodoDesde: periodoDesde,
        periodoHasta: periodoHasta,
        descripcion: descripcion,
        idempotencyKey: idempotencyKey,
      );
      // Recargar liquidaciones
      final data = await ApiService.fetchSalonLiquidaciones(salonId: salonId);
      state = state.copyWith(
        response: SalonLiquidacionesResponse.fromJson(data),
        isLoading: false,
      );
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonLiquidacionesNotifier.createPayout error: $e\\n$st');
      rethrow;
    }
  }
}

class SalonAdvancesNotifier extends StateNotifier<SalonAdvancesState> {
  SalonAdvancesNotifier() : super(const SalonAdvancesState(advances: [], isLoading: false, error: null));

  Future<void> load({
    required String salonId,
    int? workerId,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      final data = await ApiService.fetchSalonWorkerAdvances(
        salonId: salonId,
        workerId: workerId,
      );
      final advances = (data['advances'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(SalonWorkerAdvance.fromJson)
          .toList();
      state = state.copyWith(advances: advances, isLoading: false, clearError: true);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonAdvancesNotifier.load error: $e\\n$st');
    }
  }

  Future<void> create({
    required String salonId,
    required int workerId,
    required double monto,
    required String metodoPago,
    String? descripcion,
    String? idempotencyKey,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      await ApiService.createSalonWorkerAdvance(
        salonId: salonId,
        workerId: workerId,
        monto: monto,
        metodoPago: metodoPago,
        descripcion: descripcion,
        idempotencyKey: idempotencyKey,
      );
      await load(salonId: salonId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonAdvancesNotifier.create error: $e\\n$st');
      rethrow;
    }
  }

  Future<void> annul({
    required String salonId,
    required int advanceId,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      await ApiService.annulSalonWorkerAdvance(salonId: salonId, advanceId: advanceId);
      await load(salonId: salonId);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonAdvancesNotifier.annul error: $e\\n$st');
      rethrow;
    }
  }
}

class SalonPayoutsNotifier extends StateNotifier<SalonPayoutsState> {
  SalonPayoutsNotifier() : super(const SalonPayoutsState(payouts: [], isLoading: false, error: null));

  Future<void> load({
    required String salonId,
    int? workerId,
  }) async {
    state = state.copyWith(isLoading: true);
    try {
      // Usar liquidaciones response que ya trae payouts
      final data = await ApiService.fetchSalonLiquidaciones(salonId: salonId);
      // Nota: el backend no expone endpoint separado de payouts por ahora
      // Se usa la info de liquidaciones (ya_liquidado) + historial
      state = state.copyWith(isLoading: false, clearError: true);
    } catch (e, st) {
      state = state.copyWith(isLoading: false, error: e);
      if (kDebugMode) debugPrint('SalonPayoutsNotifier.load error: $e\\n$st');
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// PROVIDERS
// ═══════════════════════════════════════════════════════════════

final businessProfileProvider =
    StateNotifierProvider<BusinessProfileNotifier, BusinessProfileState>((ref) {
  return BusinessProfileNotifier();
});

final teamProvider =
    StateNotifierProvider<TeamNotifier, TeamState>((ref) {
  return TeamNotifier();
});

final billingProvider =
    StateNotifierProvider<BillingNotifier, BillingState>((ref) {
  return BillingNotifier();
});

final usageProvider =
    StateNotifierProvider<UsageNotifier, UsageState>((ref) {
  return UsageNotifier();
});

final apiKeysProvider =
    StateNotifierProvider<ApiKeysNotifier, ApiKeysState>((ref) {
  return ApiKeysNotifier();
});

final plansProvider =
    StateNotifierProvider<PlansNotifier, PlansState>((ref) {
  return PlansNotifier();
});

// ═══════════════════════════════════════════════════════════════
// SALON WORKERS PROVIDERS
// ═══════════════════════════════════════════════════════════════

final salonWorkersConfigProvider =
    StateNotifierProvider<SalonWorkersConfigNotifier, SalonWorkersConfigState>((ref) {
  return SalonWorkersConfigNotifier();
});

final salonLiquidacionesProvider =
    StateNotifierProvider<SalonLiquidacionesNotifier, SalonLiquidacionesState>((ref) {
  return SalonLiquidacionesNotifier();
});

final salonAdvancesProvider =
    StateNotifierProvider<SalonAdvancesNotifier, SalonAdvancesState>((ref) {
  return SalonAdvancesNotifier();
});

final salonPayoutsProvider =
    StateNotifierProvider<SalonPayoutsNotifier, SalonPayoutsState>((ref) {
  return SalonPayoutsNotifier();
});

// Provider para obtener el businessProfileId actual
final currentBusinessProfileIdProvider = Provider<String?>((ref) {
  final profile = ref.watch(businessProfileProvider).profile;
  return profile?.id;
});

// Provider para verificar si tiene business profile
final hasBusinessProfileProvider = Provider<bool>((ref) {
  return ref.watch(businessProfileProvider).profile != null;
});

/// Estado de adelantos
@immutable
class SalonAdvancesState {
  final List<SalonWorkerAdvance> advances;
  final bool isLoading;
  final Object? error;

  const SalonAdvancesState({
    this.advances = const [],
    this.isLoading = false,
    this.error,
  });

  SalonAdvancesState copyWith({
    List<SalonWorkerAdvance>? advances,
    bool? isLoading,
    Object? error,
    bool clearError = false,
  }) {
    return SalonAdvancesState(
      advances: advances ?? this.advances,
      isLoading: isLoading ?? this.isLoading,
      error: clearError ? null : error ?? this.error,
    );
  }
}

/// Estado de payouts
@immutable
class SalonPayoutsState {
  final List<SalonWorkerPayout> payouts;
  final bool isLoading;
  final Object? error;

  const SalonPayoutsState({
    this.payouts = const [],
    this.isLoading = false,
    this.error,
  });

  SalonPayoutsState copyWith({
    List<SalonWorkerPayout>? payouts,
    bool? isLoading,
    Object? error,
    bool clearError = false,
  }) {
    return SalonPayoutsState(
      payouts: payouts ?? this.payouts,
      isLoading: isLoading ?? this.isLoading,
      error: clearError ? null : error ?? this.error,
    );
  }
}

