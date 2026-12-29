// apps/glow_client/lib/screens/salon_booking_screen.dart
//
// Flujo de reserva para SALONES (lado cliente) — paralelo al de prestadores.
// El flujo de proveedores (`booking_screen.dart`) NO se modifica: esto es una
// pantalla nueva que se abre solo cuando el detalle del prestador es un salón.
//
// 5 pasos:
//   1. Servicio (se reutiliza la misma selección, filtrada a la sede)
//   2. Profesional + fecha y hora — la disponibilidad es la intersección del
//      horario del salón (`salones.horario_atencion`) con el del profesional
//      (`perfiles_prestador.weekly_schedule`), que resuelve el backend.
//   3. Dirección del salón (solo lectura: es un punto físico)
//   4. Venta cruzada GlowApp — productos de la tienda de GlowApp (no del salón),
//      vendidos y enviados por GlowApp y pagados por pasarela a domicilio.
//   5. Confirmación — resumen exacto: el servicio se paga en el salón (la
//      reserva queda CONFIRMADA con pago pendiente); los productos, si hay,
//      se pagan ahora por Wompi.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:glow_core/glow_core.dart';

class SalonBookingScreen extends StatefulWidget {
  /// Id del salón en la ficha del detalle (`p['provider_id'] ?? p['id']`).
  final String providerId;
  final String providerName;
  final List<Map<String, dynamic>> services;
  final String? salonId;
  final List<Map<String, dynamic>> salons;
  final String? initialServiceId;

  const SalonBookingScreen({
    super.key,
    required this.providerId,
    this.providerName = 'Salón',
    this.services = const [],
    this.salonId,
    this.salons = const [],
    this.initialServiceId,
  });

  @override
  State<SalonBookingScreen> createState() => _SalonBookingScreenState();
}

class _SalonBookingScreenState extends State<SalonBookingScreen> {
  static const List<String> _stepNames = [
    'Servicio',
    'Profesional y horario',
    'Dirección del salón',
    'Productos GlowApp',
    'Confirmación',
  ];

  int _currentStep = 0;

  // Servicios
  late List<Map<String, dynamic>> _servicios;
  final List<String> _selectedServiceIds = [];
  String? _selectedServiceId;
  String? _salonId;
  Map<String, dynamic>? _salonInfo;

  // Profesionales
  List<Map<String, dynamic>> _professionals = [];
  bool _isLoadingProfessionals = false;
  String? _errorProfesionales;
  String? _selectedProfessionalId;

  // Fase B · D13 — Modo itinerario (2+ servicios): un profesional por servicio
  // (o "Cualquiera disponible") y hora de inicio encadenada por el backend.
  bool get _modoItinerario => _selectedServiceIds.length >= 2;
  final Map<String, List<Map<String, dynamic>>> _prosPorServicio = {};
  final Map<String, String?> _proAsignado = {};
  List<Map<String, dynamic>> _itineraryStarts = [];
  Map<String, dynamic>? _selectedItineraryStart;
  String? _failureItinerario;

  // Fecha y hora
  DateTime? _selectedDate;
  DateTime _calendarMonth = DateTime.now();
  List<Map<String, dynamic>> _slots = [];
  bool _isLoadingSlots = false;
  String? _selectedSlotTime;
  String? _errorSlots;

  // Productos (venta cruzada GlowApp)
  List<Map<String, dynamic>> _products = [];
  bool _isLoadingProducts = false;
  bool _falloProductos = false;
  final Map<String, int> _selectedProductsQty = {};
  final TextEditingController _shippingNameController = TextEditingController();
  final TextEditingController _shippingAddressController = TextEditingController();
  final TextEditingController _shippingCityController = TextEditingController();
  Map<String, dynamic>? _shippingQuote;
  bool _isQuotingShipping = false;
  String? _errorCotizacion;

  final TextEditingController _notesController = TextEditingController();
  bool _isSubmitting = false;

  @override
  void initState() {
    super.initState();
    _servicios = List<Map<String, dynamic>>.of(widget.services);

    // Sede del flujo: la del detalle, la única de `salons`, o la del servicio.
    String? sid = widget.salonId?.trim();
    if ((sid == null || sid.isEmpty) && widget.salons.length == 1) {
      sid = widget.salons.first['id']?.toString();
    }
    if (sid == null || sid.isEmpty) {
      for (final s in _servicios) {
        final ss = s['salon_id']?.toString();
        if (ss != null && ss.isNotEmpty) {
          sid = ss;
          break;
        }
      }
    }
    _salonId = (sid != null && sid.isNotEmpty) ? sid : null;

    final now = DateTime.now();
    _selectedDate = DateTime(now.year, now.month, now.day + 1);
    _calendarMonth = _selectedDate!;

    final inicial = widget.initialServiceId;
    if (inicial != null && _servicios.any((s) => s['id']?.toString() == inicial)) {
      _selectedServiceIds.add(inicial);
    } else if (_servicios.isNotEmpty) {
      _selectedServiceIds.add(_servicios.first['id'].toString());
    }
    _selectedServiceId = _selectedServiceIds.isNotEmpty ? _selectedServiceIds.first : null;

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_salonId != null) {
        _loadProfessionals();
        _loadRecommendedProducts();
      }
    });
  }

  @override
  void dispose() {
    _shippingNameController.dispose();
    _shippingAddressController.dispose();
    _shippingCityController.dispose();
    _notesController.dispose();
    super.dispose();
  }

  // ── utilidades ───────────────────────────────────────────────────────────

  double _asDouble(dynamic v) {
    if (v is num) return v.toDouble();
    return double.tryParse(v?.toString() ?? '') ?? 0.0;
  }

  String _getMonthNameLong(int month) {
    const names = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
    ];
    return names[(month - 1).clamp(0, 11)];
  }

  String _formatCOP(double v) {
    final raw = v.round().toString();
    final buf = StringBuffer();
    for (int i = 0; i < raw.length; i++) {
      final rest = raw.length - i;
      buf.write(raw[i]);
      if (rest > 1 && rest % 3 == 1) buf.write('.');
    }
    return '\$$buf';
  }

  String _mapServiceToTag(String category, String name) {
    final cat = category.toLowerCase();
    final nm = name.toLowerCase();
    if (nm.contains('ceja') || nm.contains('eyebrow') || cat.contains('eyebrow')) {
      return 'Maquillaje';
    }
    if (nm.contains('facial') || nm.contains('limpieza') || nm.contains('skin') ||
        cat.contains('skin') || cat.contains('facial')) {
      return 'Estética';
    }
    if (cat.contains('nails') || cat.contains('uñas') || nm.contains('manicura') ||
        nm.contains('pedicura') || nm.contains('nails')) {
      return 'Uñas';
    }
    if (cat.contains('hair') || cat.contains('cabello') || nm.contains('corte') ||
        nm.contains('balayage') || nm.contains('peinado') || nm.contains('tinte')) {
      return 'Cabello';
    }
    return 'Uñas';
  }

  List<Map<String, dynamic>> get _serviciosDeLaSede {
    return _servicios.where((s) {
      final ss = s['salon_id']?.toString();
      return ss == null || ss.isEmpty || ss == _salonId;
    }).toList();
  }

  List<Map<String, dynamic>> get _serviciosSeleccionados {
    return _serviciosDeLaSede
        .where((s) => _selectedServiceIds.contains(s['id']?.toString()))
        .toList();
  }

  double get _totalServicios {
    double total = 0;
    for (final s in _serviciosSeleccionados) {
      total += _asDouble(s['price'] ?? s['precio']);
    }
    return total;
  }

  bool get _hayProductos => _selectedProductsQty.isNotEmpty;

  double get _totalProductos {
    double total = 0;
    for (final entry in _selectedProductsQty.entries) {
      final p = _products.firstWhere(
        (x) => x['id']?.toString() == entry.key,
        orElse: () => <String, dynamic>{},
      );
      if (p.isEmpty) continue;
      total += _asDouble(p['precio'] ?? p['precio_final'] ?? p['price']) * entry.value;
    }
    return total;
  }

  // ── carga de datos ───────────────────────────────────────────────────────

  Future<void> _loadProfessionals() async {
    if (_salonId == null || _selectedServiceIds.isEmpty) return;
    setState(() {
      _isLoadingProfessionals = true;
      _errorProfesionales = null;
    });
    try {
      if (_modoItinerario) {
        // Itinerario: profesionales permitidos POR SERVICIO (sin intersección).
        final Map<String, List<Map<String, dynamic>>> porServicio = {};
        Map<String, dynamic>? salon;
        for (final id in _selectedServiceIds) {
          final res = await ApiService.fetchSalonProfessionals(_salonId!, serviceId: id);
          if (salon == null && res['salon'] is Map) {
            salon = Map<String, dynamic>.from(res['salon'] as Map);
          }
          porServicio[id] = ((res['professionals'] as List?) ?? const [])
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
        }
        if (!mounted) return;
        setState(() {
          if (salon != null) _salonInfo = salon;
          _prosPorServicio
            ..clear()
            ..addAll(porServicio);
          _proAsignado.removeWhere((k, _) => !_selectedServiceIds.contains(k));
          for (final id in _selectedServiceIds) {
            final actual = _proAsignado[id];
            final lista = porServicio[id] ?? const <Map<String, dynamic>>[];
            if (actual != null && !lista.any((p) => p['id']?.toString() == actual)) {
              _proAsignado[id] = null;
            }
          }
          _professionals = [];
          _selectedProfessionalId = null;
          _slots = [];
          _selectedSlotTime = null;
          _itineraryStarts = [];
          _selectedItineraryStart = null;
          _failureItinerario = null;
          _isLoadingProfessionals = false;
        });
        return;
      }
      _prosPorServicio.clear();
      _proAsignado.clear();
      _itineraryStarts = [];
      _selectedItineraryStart = null;
      _failureItinerario = null;
      List<Map<String, dynamic>>? comunes;
      Map<String, dynamic>? salon;
      for (final id in _selectedServiceIds) {
        final res = await ApiService.fetchSalonProfessionals(_salonId!, serviceId: id);
        if (salon == null && res['salon'] is Map) {
          salon = Map<String, dynamic>.from(res['salon'] as Map);
        }
        final lista = ((res['professionals'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        if (comunes == null) {
          comunes = lista;
        } else {
          comunes = comunes
              .where((p) => lista.any((q) => q['id']?.toString() == p['id']?.toString()))
              .toList();
        }
      }
      if (!mounted) return;
      final profesionales = comunes ?? <Map<String, dynamic>>[];
      setState(() {
        if (salon != null) _salonInfo = salon;
        _professionals = profesionales;
        _isLoadingProfessionals = false;
        if (_selectedProfessionalId != null &&
            !profesionales.any((p) => p['id']?.toString() == _selectedProfessionalId)) {
          _selectedProfessionalId = null;
          _slots = [];
          _selectedSlotTime = null;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _isLoadingProfessionals = false;
        _errorProfesionales = mensajeHumano(e);
      });
    }
  }

  Future<void> _loadSlots() async {
    if (_modoItinerario) {
      // Itinerario: la clienta elige la HORA DE INICIO; el backend encadena.
      if (_salonId == null || _selectedDate == null) return;
      setState(() {
        _isLoadingSlots = true;
        _itineraryStarts = [];
        _selectedItineraryStart = null;
        _failureItinerario = null;
        _errorSlots = null;
      });
      try {
        final dateStr =
            '${_selectedDate!.year}-${_selectedDate!.month.toString().padLeft(2, '0')}-${_selectedDate!.day.toString().padLeft(2, '0')}';
        final items = _selectedServiceIds.map((id) {
          final pro = _proAsignado[id];
          return <String, dynamic>{
            'service_id': id,
            'professional_id': (pro == null || pro.isEmpty) ? null : int.tryParse(pro),
          };
        }).toList();
        final res = await ApiService.fetchItineraryAvailability(
          salonId: _salonId!,
          date: dateStr,
          items: items,
        );
        if (!mounted) return;
        setState(() {
          _itineraryStarts = ((res['starts'] as List?) ?? const [])
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
          final fail = res['failure'];
          _failureItinerario = fail is Map ? fail['error']?.toString() : null;
          _slots = [];
          _selectedSlotTime = null;
          _isLoadingSlots = false;
        });
      } catch (e) {
        if (!mounted) return;
        setState(() {
          _itineraryStarts = [];
          _isLoadingSlots = false;
          _errorSlots = mensajeHumano(e);
        });
      }
      return;
    }
    if (_selectedProfessionalId == null ||
        _selectedDate == null ||
        _selectedServiceIds.isEmpty) {
      return;
    }
    setState(() {
      _isLoadingSlots = true;
      _slots = [];
      _selectedSlotTime = null;
      _errorSlots = null;
    });
    try {
      final dateStr =
          '${_selectedDate!.year}-${_selectedDate!.month.toString().padLeft(2, '0')}-${_selectedDate!.day.toString().padLeft(2, '0')}';
      final data = await ApiService.fetchAvailableSlots(
        providerId: _selectedProfessionalId!,
        date: dateStr,
        serviceId: _selectedServiceIds.join(','),
        salonId: _salonId,
      );
      if (!mounted) return;
      setState(() {
        _slots = data;
        _isLoadingSlots = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _slots = [];
        _isLoadingSlots = false;
        _errorSlots = mensajeHumano(e);
      });
    }
  }

  Future<void> _loadRecommendedProducts() async {
    final sel = _serviciosSeleccionados;
    if (sel.isEmpty) return;
    final first = sel.first;
    final tag = _mapServiceToTag(
      first['category']?.toString() ?? '',
      first['name']?.toString() ?? '',
    );
    setState(() {
      _isLoadingProducts = true;
      _products = [];
      _falloProductos = false;
      _selectedProductsQty.clear();
      _shippingQuote = null;
      _errorCotizacion = null;
    });
    try {
      final products = await ApiService.fetchProductsByTag(tag);
      if (!mounted) return;
      setState(() {
        _products = products;
        _isLoadingProducts = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _isLoadingProducts = false;
        _falloProductos = true;
      });
    }
  }

  void _resetShippingQuote() {
    if (_shippingQuote != null || _errorCotizacion != null) {
      setState(() {
        _shippingQuote = null;
        _errorCotizacion = null;
      });
    }
  }

  Future<void> _cotizarEnvio() async {
    if (_selectedProductsQty.isEmpty) return;
    final direccion = _shippingAddressController.text.trim();
    final ciudad = _shippingCityController.text.trim();
    if (direccion.isEmpty || ciudad.isEmpty) {
      setState(() => _errorCotizacion = 'Completa la dirección y la ciudad de entrega.');
      return;
    }
    setState(() {
      _isQuotingShipping = true;
      _errorCotizacion = null;
    });
    try {
      final items = _selectedProductsQty.entries
          .map((e) => {'producto_id': int.parse(e.key), 'cantidad': e.value})
          .toList();
      final res = await ApiService.post('/api/store/envio/cotizacion', {
        'items': items,
        'direccion_entrega': direccion,
        'ciudad_entrega': ciudad,
      });
      if (!mounted) return;
      if (res is Map && res['success'] == true && res['data'] is Map) {
        setState(() {
          _shippingQuote = Map<String, dynamic>.from(res['data'] as Map);
          _isQuotingShipping = false;
        });
      } else {
        setState(() {
          _errorCotizacion = 'No se pudo calcular el envío.';
          _isQuotingShipping = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _errorCotizacion = mensajeHumano(e);
        _isQuotingShipping = false;
      });
    }
  }

  // ── navegación entre pasos ───────────────────────────────────────────────

  bool _puedeAvanzar() {
    switch (_currentStep) {
      case 0:
        return _selectedServiceIds.isNotEmpty && _salonId != null;
      case 1:
        if (_modoItinerario) {
          return _selectedDate != null && _selectedItineraryStart != null;
        }
        return _selectedProfessionalId != null &&
            _selectedDate != null &&
            _selectedSlotTime != null;
      case 2:
        return true;
      case 3:
        if (!_hayProductos) return true;
        if (_shippingNameController.text.trim().isEmpty ||
            _shippingAddressController.text.trim().isEmpty ||
            _shippingCityController.text.trim().isEmpty) {
          return false;
        }
        return _shippingQuote != null && !_isQuotingShipping;
      default:
        return !_isSubmitting;
    }
  }

  void _irAPaso(int paso) {
    if (paso < 0 || paso > 4) return;
    setState(() => _currentStep = paso);
  }

  void _siguiente() {
    if (!_puedeAvanzar()) {
      if (_currentStep == 0) {
        _aviso('Selecciona al menos un servicio.');
      } else if (_currentStep == 1) {
        _aviso(_modoItinerario
            ? 'Selecciona la fecha y una hora de inicio para tu itinerario.'
            : (_selectedProfessionalId == null
                ? 'Selecciona un profesional.'
                : 'Selecciona fecha y hora.'));
      } else if (_currentStep == 3) {
        _aviso(_shippingQuote == null
            ? 'Completa la entrega y cotiza el envío de los productos.'
            : 'Completa los datos de entrega.');
      }
      return;
    }
    if (_currentStep == 0) {
      // Al cambiar servicios hay que recalcular profesionales y productos.
      setState(() {
        _selectedProfessionalId = null;
        _slots = [];
        _selectedSlotTime = null;
        _itineraryStarts = [];
        _selectedItineraryStart = null;
        _failureItinerario = null;
      });
      _loadProfessionals();
      _loadRecommendedProducts();
    }
    _irAPaso(_currentStep + 1);
  }

  void _atras() {
    if (_currentStep == 0) {
      Navigator.of(context).pop();
      return;
    }
    _irAPaso(_currentStep - 1);
  }

  void _aviso(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: const Color(0xFFB54708)),
    );
  }

  // ── confirmación ─────────────────────────────────────────────────────────

  Future<void> _confirmar() async {
    if (_isSubmitting) return;
    if (_modoItinerario) {
      if (_selectedItineraryStart == null || _selectedDate == null) {
        _aviso('Falta elegir fecha y hora de inicio del itinerario.');
        return;
      }
    } else if (_selectedProfessionalId == null || _selectedSlotTime == null || _selectedDate == null) {
      _aviso('Falta elegir profesional, fecha y hora.');
      return;
    }
    String scheduledAt;
    if (_modoItinerario) {
      scheduledAt = _selectedItineraryStart!['scheduled_at']?.toString() ?? '';
      if (scheduledAt.isEmpty) {
        _aviso('Selecciona una hora de inicio.');
        return;
      }
    } else {
      final timeParts = _selectedSlotTime!.split(':');
      final hour = int.parse(timeParts[0]);
      final minute = int.parse(timeParts[1]);
      final localDate = [
        _selectedDate!.year.toString().padLeft(4, '0'),
        _selectedDate!.month.toString().padLeft(2, '0'),
        _selectedDate!.day.toString().padLeft(2, '0'),
      ].join('-');
      final localTime =
          '${hour.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')}';
      // Hora civil de Colombia con offset explícito (igual que el flujo de
      // proveedores): el backend no debe interpretarla como UTC.
      scheduledAt = '${localDate}T${localTime}:00-05:00';
    }

    final productsSnapshot = Map<String, int>.from(_selectedProductsQty);
    final nombreEntrega = _shippingNameController.text.trim();
    final direccionEntrega = _shippingAddressController.text.trim();
    final ciudadEntrega = _shippingCityController.text.trim();

    setState(() => _isSubmitting = true);
    try {
      final Map<String, dynamic> res;
      if (_modoItinerario) {
        final items = _selectedServiceIds.map((id) {
          final pro = _proAsignado[id];
          return <String, dynamic>{
            'service_id': id,
            'professional_id': (pro == null || pro.isEmpty) ? null : int.tryParse(pro),
          };
        }).toList();
        res = await ApiService.createSalonItineraryBooking(
          salonId: _salonId!,
          scheduledAt: scheduledAt,
          items: items,
          notes: _notesController.text,
        );
      } else {
        res = await ApiService.createSalonBooking(
          professionalId: _selectedProfessionalId!,
          salonId: _salonId!,
          serviceIds: _selectedServiceIds.toList(),
          scheduledAt: scheduledAt,
          notes: _notesController.text,
        );
      }
      final bookingId = res['booking_id']?.toString() ?? '';
      final pin = res['pin_verificacion']?.toString() ?? '';

      bool productosPagados = false;
      String? avisoProductos;

      if (productsSnapshot.isNotEmpty) {
        try {
          final items = productsSnapshot.entries
              .map((e) => {'producto_id': int.parse(e.key), 'cantidad': e.value})
              .toList();
          final orderRes = await ApiService.post('/api/store/checkout', {
            'nombre_entrega': nombreEntrega,
            'direccion_entrega': direccionEntrega,
            'ciudad_entrega': ciudadEntrega,
            'items': items,
          });
          final orderId = orderRes?['data']?['order']?['id'] ?? orderRes?['order']?['id'];
          final totalServidor = _asDouble(
            orderRes?['data']?['order']?['total'] ??
                orderRes?['order']?['total'] ??
                _shippingQuote?['total'],
          );
          if (orderId == null) {
            throw Exception('No se recibió el pedido de productos.');
          }
          if (!mounted) return;
          final pagado = await showWompiCheckoutSheet(
            context: context,
            bookingId: orderId.toString(),
            serviceName: 'Productos GlowApp',
            price: totalServidor,
            providerName: 'GlowApp Oficial',
            itemType: 'product',
          );
          productosPagados = pagado == true;
          if (!productosPagados) {
            avisoProductos =
                'Tu reserva quedó confirmada. El pedido de productos GlowApp quedó pendiente de pago.';
          }
        } catch (e) {
          avisoProductos =
              'Tu reserva quedó confirmada. No se pudo iniciar el pago de los productos: ${mensajeHumano(e)}';
        }
      }

      if (!mounted) return;
      await _mostrarExito(
        bookingId: bookingId,
        pin: pin,
        productosPagados: productosPagados,
        avisoProductos: avisoProductos,
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSubmitting = false);
      _aviso(mensajeHumano(e));
    }
  }

  Future<void> _mostrarExito({
    required String bookingId,
    required String pin,
    required bool productosPagados,
    String? avisoProductos,
  }) async {
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        title: const Row(
          children: [
            Icon(Icons.check_circle, color: Color(0xFF0E9F6E)),
            SizedBox(width: 8),
            Expanded(
              child: Text(
                'Reserva confirmada',
                style: TextStyle(
                  fontFamily: 'CormorantGaramond',
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Tu cita quedó confirmada. El pago del servicio se realiza en el punto físico del salón.',
            ),
            if (pin.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text(
                'Código de la cita: $pin',
                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
              ),
            ],
            if (productosPagados) ...[
              const SizedBox(height: 10),
              const Text(
                'Los productos GlowApp se pagan por la pasarela y llegan a tu domicilio.',
              ),
            ],
            if (avisoProductos != null) ...[
              const SizedBox(height: 10),
              Text(
                avisoProductos,
                style: const TextStyle(color: Color(0xFFB54708), fontSize: 12.5),
              ),
            ],
          ],
        ),
        actions: [
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC5A052)),
            onPressed: () {
              Navigator.of(dialogContext).pop();
              if (mounted) Navigator.of(context).pop();
            },
            child: const Text('Listo'),
          ),
        ],
      ),
    );
  }

  // ── UI ───────────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    final body = _salonId == null
        ? const Center(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text('No se encontró la sede de este salón.'),
            ),
          )
        : Column(
            children: [
              _buildProgressBar(),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 680),
                    child: _buildStep(),
                  ),
                ),
              ),
            ],
          );

    return Scaffold(
      backgroundColor: const Color(0xFFFAF8F5),
      appBar: AppBar(
        backgroundColor: const Color(0xFFFAF8F5),
        foregroundColor: const Color(0xFF1F1A15),
        elevation: 0,
        scrolledUnderElevation: 0,
        title: Text(
          widget.providerName,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontFamily: 'CormorantGaramond',
            fontSize: 21,
            fontWeight: FontWeight.bold,
            color: Color(0xFF1F1A15),
          ),
        ),
      ),
      bottomNavigationBar: _salonId == null ? null : _buildBottomBar(),
      body: body,
    );
  }

  Widget _buildStep() {
    switch (_currentStep) {
      case 0:
        return _buildStepServicio();
      case 1:
        return _buildStepProfesionalYHorario();
      case 2:
        return _buildStepDireccion();
      case 3:
        return _buildStepProductos();
      default:
        return _buildStepConfirmacion();
    }
  }

  Widget _buildProgressBar() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Paso ${_currentStep + 1} de 5 · ${_stepNames[_currentStep]}',
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: Color(0xFF8A6A2F),
            ),
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: LinearProgressIndicator(
              value: (_currentStep + 1) / 5,
              minHeight: 5,
              backgroundColor: const Color(0xFFF3EAE8),
              valueColor: const AlwaysStoppedAnimation(Color(0xFFC5A052)),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBottomBar() {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Row(
          children: [
            if (_currentStep > 0)
              TextButton(
                onPressed: _isSubmitting ? null : _atras,
                child: const Text('Atrás'),
              ),
            const Spacer(),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: const Color(0xFFC5A052),
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                ),
              ),
              onPressed: _isSubmitting
                  ? null
                  : (_currentStep == 4 ? _confirmar : _siguiente),
              child: _isSubmitting
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : Text(_currentStep == 4 ? 'Confirmar reserva' : 'Continuar'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _sectionTitle(String title) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(
          title,
          style: const TextStyle(
            fontFamily: 'CormorantGaramond',
            fontSize: 19,
            fontWeight: FontWeight.bold,
            color: Color(0xFF1F1A15),
          ),
        ),
      );

  Widget _card({required Widget child}) => Container(
        margin: const EdgeInsets.only(bottom: 14),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: const Color(0xFFF3EAE8)),
        ),
        child: child,
      );

  // Paso 1 — servicio(s)
  Widget _buildStepServicio() {
    final servicios = _serviciosDeLaSede;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('¿Qué servicio vas a tomar?'),
        if (servicios.isEmpty)
          _card(
            child: const Text(
              'Este salón no tiene servicios disponibles en este momento.',
            ),
          )
        else
          ...servicios.map((service) {
            final price = _asDouble(service['price'] ?? service['precio']);
            final name = service['name']?.toString() ?? 'Sin nombre';
            final id = service['id']?.toString() ?? '';
            final description = service['description']?.toString() ?? '';
            final duration = service['duration_minutes'];
            final isSelected = _selectedServiceIds.contains(id);
            return GestureDetector(
              onTap: () {
                setState(() {
                  if (_selectedServiceIds.contains(id)) {
                    if (_selectedServiceIds.length > 1) {
                      _selectedServiceIds.remove(id);
                    }
                  } else {
                    _selectedServiceIds.add(id);
                  }
                  _selectedServiceId =
                      _selectedServiceIds.isNotEmpty ? _selectedServiceIds.first : null;
                  // Cambian servicios: profesionales y productos se recalculan.
                  _selectedProfessionalId = null;
                  _slots = [];
                  _selectedSlotTime = null;
                  _itineraryStarts = [];
                  _selectedItineraryStart = null;
                  _failureItinerario = null;
                });
              },
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: isSelected ? const Color(0xFFF5EBE6) : Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: isSelected
                        ? const Color(0xFFC5A052)
                        : const Color(0xFFF3EAE8),
                    width: isSelected ? 2 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      isSelected
                          ? Icons.radio_button_checked
                          : Icons.radio_button_off,
                      color: const Color(0xFFC5A052),
                      size: 20,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            name,
                            style: const TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 14,
                              color: Color(0xFF1F1A15),
                            ),
                          ),
                          if (description.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              description,
                              style: const TextStyle(
                                color: Color(0xFF6F5F4E),
                                fontSize: 12,
                              ),
                            ),
                          ],
                          if (duration != null) ...[
                            const SizedBox(height: 4),
                            Text(
                              '$duration min',
                              style: const TextStyle(
                                color: Color(0xFF8C7E74),
                                fontSize: 11.5,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    Text(
                      _formatCOP(price),
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        color: Color(0xFF8A6A2F),
                        fontSize: 14,
                      ),
                    ),
                  ],
                ),
              ),
            );
          }),
        if (_selectedServiceIds.isNotEmpty)
          Text(
            'Puedes elegir más de un servicio: se agendan consecutivos.',
            style: const TextStyle(fontSize: 12, color: Color(0xFF8C7E74)),
          ),
      ],
    );
  }

  // Paso 2 — profesional + fecha/hora
  Widget _buildStepProfesionalYHorario() {
    if (_modoItinerario) return _buildStepItinerario();
    return _buildStepProfesionalIndividual();
  }

  /// Fase B · D13 — Itinerario: profesional por servicio + fecha + hora de
  /// inicio + vista previa del encadenado calculado por el backend.
  String _hhmmCol(dynamic iso) {
    if (iso == null) return '';
    final d = DateTime.tryParse(iso.toString());
    if (d == null) return iso.toString();
    final col = d.toUtc().subtract(const Duration(hours: 5));
    return '${col.hour.toString().padLeft(2, '0')}:${col.minute.toString().padLeft(2, '0')}';
  }

  Widget _buildStepItinerario() {
    if (_isLoadingProfessionals) {
      return const Center(
        child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator()),
      );
    }
    if (_errorProfesionales != null) {
      return _card(child: Text(_errorProfesionales!, style: const TextStyle(color: Color(0xFFB42318))));
    }
    final seleccionados =
        _servicios.where((s) => _selectedServiceIds.contains(s['id']?.toString())).toList();
    final ahora = DateTime.now();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('¿Quién hace cada servicio?'),
        const Text(
          'Elige un profesional por servicio o deja "Cualquiera disponible": el sistema toma uno con cupo y encadena los horarios el mismo día.',
          style: TextStyle(fontSize: 12, color: Color(0xFF8C7E74)),
        ),
        const SizedBox(height: 10),
        ...seleccionados.map((s) {
          final id = s['id']?.toString() ?? '';
          final nombre = s['name']?.toString() ?? 'Servicio';
          final lista = _prosPorServicio[id] ?? const <Map<String, dynamic>>[];
          final actual = _proAsignado[id];
          final valor = (actual != null && lista.any((p) => p['id']?.toString() == actual)) ? actual : '';
          return _card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(nombre, style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 6),
                DropdownButtonFormField<String>(
                  value: valor,
                  isExpanded: true,
                  items: [
                    const DropdownMenuItem<String>(
                      value: '',
                      child: Text('Cualquiera disponible'),
                    ),
                    ...lista.map((p) => DropdownMenuItem<String>(
                          value: p['id']?.toString() ?? '',
                          child: Text(
                            (p['nombre'] ?? 'Profesional').toString() +
                                ((p['es_dueno'] == true) ? ' (dueño)' : ''),
                          ),
                        )),
                  ],
                  onChanged: (v) => setState(() {
                    _proAsignado[id] = (v == null || v.isEmpty) ? null : v;
                    _itineraryStarts = [];
                    _selectedItineraryStart = null;
                    _failureItinerario = null;
                  }),
                  decoration: const InputDecoration(
                    labelText: 'Profesional',
                    border: OutlineInputBorder(),
                  ),
                ),
                if (lista.isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 6),
                    child: Text(
                      'Ningún profesional de este salón tiene configurado este servicio.',
                      style: TextStyle(fontSize: 11.5, color: Color(0xFFB42318)),
                    ),
                  ),
              ],
            ),
          );
        }),
        const SizedBox(height: 6),
        _sectionTitle('Fecha y hora de inicio'),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: List.generate(14, (i) {
            final d = DateTime(ahora.year, ahora.month, ahora.day + 1 + i);
            final sel = _selectedDate != null &&
                _selectedDate!.year == d.year &&
                _selectedDate!.month == d.month &&
                _selectedDate!.day == d.day;
            final etiqueta =
                '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}';
            return GestureDetector(
              onTap: () {
                setState(() {
                  _selectedDate = d;
                  _selectedSlotTime = null;
                  _selectedItineraryStart = null;
                  _itineraryStarts = [];
                  _failureItinerario = null;
                });
                _loadSlots();
              },
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                decoration: BoxDecoration(
                  color: sel ? const Color(0xFFC5A052) : const Color(0xFFF5EBE6).withValues(alpha: 0.4),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: sel ? const Color(0xFFC5A052) : const Color(0xFFC5A052).withValues(alpha: 0.3),
                  ),
                ),
                child: Text(
                  etiqueta,
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 13,
                    color: sel ? Colors.white : Colors.black87,
                  ),
                ),
              ),
            );
          }),
        ),
        const SizedBox(height: 10),
        if (_isLoadingSlots)
          const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator())),
        if (_errorSlots != null) ...[
          Text(_errorSlots!, style: const TextStyle(color: Color(0xFFB42318), fontSize: 12.5)),
          TextButton(onPressed: _loadSlots, child: const Text('Reintentar horarios')),
        ],
        if (!_isLoadingSlots &&
            _errorSlots == null &&
            _selectedDate != null &&
            _itineraryStarts.isEmpty &&
            _failureItinerario != null) ...[
          _card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(_failureItinerario!, style: const TextStyle(color: Color(0xFFB42318), fontSize: 12.5)),
                const SizedBox(height: 6),
                const Text(
                  'Puedes cambiar el profesional de algún servicio o elegir otro día.',
                  style: TextStyle(fontSize: 12, color: Color(0xFF8C7E74)),
                ),
                TextButton(onPressed: _loadSlots, child: const Text('Reintentar')),
              ],
            ),
          ),
        ],
        if (_itineraryStarts.isNotEmpty) ...[
          const Text('Elige la hora de inicio:', style: TextStyle(fontWeight: FontWeight.bold)),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: _itineraryStarts.map((start) {
              final iso = start['scheduled_at']?.toString() ?? '';
              final hora = _hhmmCol(iso);
              final sel = _selectedItineraryStart != null &&
                  _selectedItineraryStart!['scheduled_at']?.toString() == iso;
              return GestureDetector(
                onTap: () => setState(() => _selectedItineraryStart = start),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(
                    color: sel ? const Color(0xFFC5A052) : const Color(0xFFF5EBE6).withValues(alpha: 0.4),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: sel ? const Color(0xFFC5A052) : const Color(0xFFC5A052).withValues(alpha: 0.3),
                      width: sel ? 2 : 1,
                    ),
                  ),
                  child: Text(
                    hora,
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 13,
                      color: sel ? Colors.white : Colors.black87,
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
          if (_selectedItineraryStart != null) ...[
            const SizedBox(height: 12),
            _card(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Tu itinerario', style: TextStyle(fontWeight: FontWeight.bold)),
                  const SizedBox(height: 6),
                  ...(((_selectedItineraryStart!['itinerary'] as List?) ?? const [])
                      .whereType<Map>()
                      .map((p) => Map<String, dynamic>.from(p))
                      .map((p) => Padding(
                            padding: const EdgeInsets.symmetric(vertical: 3),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SizedBox(
                                  width: 96,
                                  child: Text(
                                    '${_hhmmCol(p['scheduled_at'])}–${_hhmmCol(p['ends_at'])}',
                                    style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5),
                                  ),
                                ),
                                Expanded(
                                  child: Text(
                                    '${p['service_name']} · ${p['professional_name']}',
                                    style: const TextStyle(fontSize: 12.5),
                                  ),
                                ),
                              ],
                            ),
                          ))),
                ],
              ),
            ),
          ],
        ],
      ],
    );
  }

  Widget _buildStepProfesionalIndividual() {
    if (_isLoadingProfessionals) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: CircularProgressIndicator(color: Color(0xFFC5A052)),
        ),
      );
    }
    if (_errorProfesionales != null) {
      return _card(
        child: Column(
          children: [
            Text(
              _errorProfesionales!,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Color(0xFFB42318)),
            ),
            const SizedBox(height: 8),
            TextButton.icon(
              onPressed: _loadProfessionals,
              icon: const Icon(Icons.refresh, size: 16),
              label: const Text('Reintentar'),
            ),
          ],
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('Elige tu profesional'),
        if (_professionals.isEmpty)
          _card(
            child: const Text(
              'No hay profesionales disponibles para este servicio en el salón.',
            ),
          )
        else
          ..._professionals.map((p) {
            final pid = p['id']?.toString() ?? '';
            final isSelected = _selectedProfessionalId == pid;
            final nombre = p['nombre']?.toString() ?? 'Profesional';
            final avatar = p['avatar_url']?.toString();
            final esDueno = p['es_dueno'] == true;
            return GestureDetector(
              onTap: () {
                if (_selectedProfessionalId == pid) return;
                setState(() {
                  _selectedProfessionalId = pid;
                  _slots = [];
                  _selectedSlotTime = null;
                });
                _loadSlots();
              },
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 180),
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: isSelected ? const Color(0xFFF5EBE6) : Colors.white,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(
                    color: isSelected
                        ? const Color(0xFFC5A052)
                        : const Color(0xFFF3EAE8),
                    width: isSelected ? 2 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      radius: 22,
                      backgroundColor: const Color(0xFFFAF4EB),
                      backgroundImage: (avatar != null && avatar.isNotEmpty)
                          ? NetworkImage(avatar)
                          : null,
                      child: (avatar == null || avatar.isEmpty)
                          ? Text(
                              nombre.isNotEmpty ? nombre[0].toUpperCase() : '?',
                              style: const TextStyle(
                                color: Color(0xFFC5A052),
                                fontWeight: FontWeight.bold,
                              ),
                            )
                          : null,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            nombre,
                            style: const TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 15,
                              color: Color(0xFF1F1A15),
                            ),
                          ),
                          if (esDueno)
                            const Text(
                              'Dueño del salón',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: Color(0xFF8A6A2F),
                              ),
                            ),
                        ],
                      ),
                    ),
                    Icon(
                      isSelected
                          ? Icons.radio_button_checked
                          : Icons.radio_button_off,
                      color: const Color(0xFFC5A052),
                      size: 20,
                    ),
                  ],
                ),
              ),
            );
          }),
        const SizedBox(height: 8),
        if (_selectedProfessionalId == null)
          const Text(
            'Selecciona un profesional para ver su disponibilidad. Su horario es la intersección de su agenda con el horario del salón.',
            style: TextStyle(fontSize: 12.5, color: Color(0xFF8C7E74)),
          )
        else ...[
          _sectionTitle('Fecha'),
          _buildCalendarCard(),
          const SizedBox(height: 8),
          _sectionTitle('Hora disponible'),
          _buildTimeSelector(),
        ],
      ],
    );
  }

  Widget _buildCalendarCard() {
    const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    final firstDayOfMonth =
        DateTime(_calendarMonth.year, _calendarMonth.month, 1);
    final startOffset = firstDayOfMonth.weekday - 1;
    final daysCount =
        DateTime(_calendarMonth.year, _calendarMonth.month + 1, 0).day;
    final totalCells = startOffset + daysCount;

    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        side: const BorderSide(color: Color(0xFFF3EAE8)),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16.0),
        child: Column(
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                IconButton(
                  tooltip: 'Mes anterior',
                  icon: const Icon(Icons.chevron_left),
                  onPressed: () {
                    setState(() {
                      _calendarMonth = DateTime(
                          _calendarMonth.year, _calendarMonth.month - 1);
                    });
                  },
                ),
                Flexible(
                  child: Text(
                    '${_getMonthNameLong(_calendarMonth.month)} ${_calendarMonth.year}',
                    style: const TextStyle(
                        fontWeight: FontWeight.bold, fontSize: 16),
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                  ),
                ),
                IconButton(
                  tooltip: 'Mes siguiente',
                  icon: const Icon(Icons.chevron_right),
                  onPressed: () {
                    setState(() {
                      _calendarMonth = DateTime(
                          _calendarMonth.year, _calendarMonth.month + 1);
                    });
                  },
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: weekdays
                  .map((day) => Expanded(
                        child: Center(
                          child: Text(
                            day,
                            style: const TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.bold,
                                color: Colors.grey),
                          ),
                        ),
                      ))
                  .toList(),
            ),
            const SizedBox(height: 8),
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 7,
                mainAxisSpacing: 6,
                crossAxisSpacing: 6,
                childAspectRatio: 1.0,
              ),
              itemCount: totalCells,
              itemBuilder: (context, index) {
                if (index < startOffset) {
                  return const SizedBox.shrink();
                }
                final day = index - startOffset + 1;
                final cellDate =
                    DateTime(_calendarMonth.year, _calendarMonth.month, day);
                final now = DateTime.now();
                final today = DateTime(now.year, now.month, now.day);
                final isPast = cellDate.isBefore(today);
                final isSelected = _selectedDate != null &&
                    _selectedDate!.year == cellDate.year &&
                    _selectedDate!.month == cellDate.month &&
                    _selectedDate!.day == cellDate.day;

                return GestureDetector(
                  onTap: isPast
                      ? null
                      : () {
                          setState(() {
                            _selectedDate = cellDate;
                            _selectedSlotTime = null;
                          });
                          _loadSlots();
                        },
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 150),
                    decoration: BoxDecoration(
                      color: isSelected
                          ? const Color(0xFFC5A052)
                          : Colors.transparent,
                      shape: BoxShape.circle,
                      border: (cellDate.year == today.year &&
                              cellDate.month == today.month &&
                              cellDate.day == today.day)
                          ? Border.all(
                              color: const Color(0xFFC5A052), width: 1.5)
                          : null,
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      '$day',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.bold,
                        color: isSelected
                            ? Colors.white
                            : isPast
                                ? Colors.grey[300]
                                : Colors.black87,
                      ),
                    ),
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTimeSelector() {
    if (_isLoadingSlots) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(16.0),
          child: CircularProgressIndicator(color: Color(0xFFC5A052)),
        ),
      );
    }
    if (_errorSlots != null) {
      return Container(
        padding: const EdgeInsets.all(16.0),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF3F2),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Column(
          children: [
            Text(
              _errorSlots!,
              style: const TextStyle(color: Color(0xFFB42318), fontSize: 12.5),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 6),
            TextButton.icon(
              onPressed: _loadSlots,
              icon: const Icon(Icons.refresh, size: 16),
              label: const Text('Reintentar horarios'),
              style: TextButton.styleFrom(
                  foregroundColor: const Color(0xFF8A6A2F)),
            ),
          ],
        ),
      );
    }
    if (_slots.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF3F2),
          borderRadius: BorderRadius.circular(20),
        ),
        child: const Text(
          'No hay horarios disponibles para esta fecha con este profesional.',
          textAlign: TextAlign.center,
          style: TextStyle(color: Color(0xFFB42318), fontSize: 12.5),
        ),
      );
    }
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: _slots.map((slot) {
        final time = slot['time']?.toString() ?? '';
        final isAvailable = slot['is_available'] == true;
        final isSelected = _selectedSlotTime == time;
        return GestureDetector(
          onTap: isAvailable
              ? () {
                  setState(() => _selectedSlotTime = time);
                }
              : null,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: isSelected
                  ? const Color(0xFFC5A052)
                  : isAvailable
                      ? const Color(0xFFF5EBE6).withValues(alpha: 0.4)
                      : const Color(0xFFF3F4F6),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: isSelected
                    ? const Color(0xFFC5A052)
                    : isAvailable
                        ? const Color(0xFFC5A052).withValues(alpha: 0.3)
                        : const Color(0xFFE5E7EB),
                width: isSelected ? 2 : 1,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.access_time_filled,
                  size: 14,
                  color: isSelected
                      ? Colors.white
                      : isAvailable
                          ? const Color(0xFFC5A052)
                          : Colors.grey[400],
                ),
                const SizedBox(width: 6),
                Text(
                  time,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.bold,
                    color: isSelected
                        ? Colors.white
                        : isAvailable
                            ? Colors.black87
                            : Colors.grey[400],
                    decoration: isAvailable
                        ? TextDecoration.none
                        : TextDecoration.lineThrough,
                  ),
                ),
              ],
            ),
          ),
        );
      }).toList(),
    );
  }

  // Paso 3 — dirección del salón (solo lectura)
  Widget _buildStepDireccion() {
    final nombreSalon =
        (_salonInfo?['name'] ?? widget.providerName).toString();
    final direccion = (_salonInfo?['address'] ?? '').toString();
    final ciudad = (_salonInfo?['city'] ?? '').toString();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('¿Dónde te atienden?'),
        _card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(Icons.storefront_outlined,
                      color: Color(0xFFC5A052)),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      nombreSalon,
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 16,
                        color: Color(0xFF1F1A15),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(Icons.location_on_outlined,
                      color: Color(0xFF8C7E74), size: 20),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      direccion.isNotEmpty
                          ? [direccion, ciudad].where((s) => s.isNotEmpty).join(', ')
                          : 'La dirección del salón no está registrada.',
                      style: const TextStyle(fontSize: 14, color: Color(0xFF1F1A15)),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              const Text(
                'El salón es un punto físico: tu cita se atiende en esta dirección. No necesitas ingresar otra dirección.',
                style: TextStyle(fontSize: 12.5, color: Color(0xFF8C7E74)),
              ),
            ],
          ),
        ),
        if (!_hayProductos)
          _card(
            child: Row(
              children: [
                const Icon(Icons.delivery_dining_outlined,
                    color: Color(0xFF8C7E74)),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '¿Quieres sumar productos? En el siguiente paso puedes agregar productos de GlowApp (se envían a tu domicilio).',
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: Color(0xFF8C7E74),
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  // Paso 4 — venta cruzada GlowApp
  Widget _buildStepProductos() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('Productos GlowApp'),
        Container(
          padding: const EdgeInsets.all(14),
          margin: const EdgeInsets.only(bottom: 14),
          decoration: BoxDecoration(
            color: const Color(0xFFF5EBE6),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: const Color(0xFFC5A052).withValues(alpha: 0.4)),
          ),
          child: const Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.shopping_bag_outlined, color: Color(0xFF8A6A2F)),
              SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Estos productos son vendidos y enviados por GlowApp, no por tu salón. Se pagan por la pasarela y llegan a tu domicilio.',
                  style: TextStyle(fontSize: 12.5, color: Color(0xFF4A4036)),
                ),
              ),
            ],
          ),
        ),
        if (_isLoadingProducts)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: CircularProgressIndicator(color: Color(0xFFC5A052)),
            ),
          )
        else if (_falloProductos)
          _card(
            child: Row(
              children: [
                const Expanded(
                  child: Text(
                    'No pudimos cargar los productos sugeridos. Puedes continuar sin productos.',
                    style: TextStyle(fontSize: 12.5, color: Color(0xFF8C7E74)),
                  ),
                ),
                TextButton(
                  onPressed: _loadRecommendedProducts,
                  child: const Text('Reintentar'),
                ),
              ],
            ),
          )
        else if (_products.isEmpty)
          _card(
            child: const Text(
              'No hay productos sugeridos para tu servicio. Puedes continuar sin productos.',
              style: TextStyle(fontSize: 12.5, color: Color(0xFF8C7E74)),
            ),
          )
        else
          ..._products.map((product) {
            final pid = product['id']?.toString() ?? '';
            final qty = _selectedProductsQty[pid] ?? 0;
            final nombre = product['nombre']?.toString() ??
                product['name']?.toString() ??
                'Producto';
            final precio = _asDouble(product['precio_final'] ?? product['precio'] ?? product['price']);
            return Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFF3EAE8)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          nombre,
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 13.5,
                            color: Color(0xFF1F1A15),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          _formatCOP(precio),
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            color: Color(0xFF8A6A2F),
                            fontSize: 13,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Row(
                    children: [
                      IconButton(
                        tooltip: 'Quitar uno',
                        icon: const Icon(Icons.remove_circle_outline),
                        onPressed: qty > 0
                            ? () {
                                setState(() {
                                  if (qty == 1) {
                                    _selectedProductsQty.remove(pid);
                                  } else {
                                    _selectedProductsQty[pid] = qty - 1;
                                  }
                                });
                                _resetShippingQuote();
                              }
                            : null,
                      ),
                      Text(
                        '$qty',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      IconButton(
                        tooltip: 'Agregar uno',
                        icon: const Icon(Icons.add_circle_outline),
                        onPressed: () {
                          setState(() {
                            _selectedProductsQty[pid] = qty + 1;
                          });
                          _resetShippingQuote();
                        },
                      ),
                    ],
                  ),
                ],
              ),
            );
          }),
        if (_hayProductos) ...[
          const SizedBox(height: 10),
          _sectionTitle('Envío a tu domicilio'),
          _card(
            child: Column(
              children: [
                TextField(
                  controller: _shippingNameController,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: '¿Quién recibe?',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (_) => _resetShippingQuote(),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _shippingAddressController,
                  decoration: const InputDecoration(
                    labelText: 'Dirección de entrega',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (_) => _resetShippingQuote(),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _shippingCityController,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: 'Ciudad',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (_) => _resetShippingQuote(),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: _isQuotingShipping ? null : _cotizarEnvio,
                    icon: _isQuotingShipping
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.local_shipping_outlined),
                    label: Text(
                      _shippingQuote == null
                          ? 'Cotizar envío'
                          : 'Recotizar envío',
                    ),
                  ),
                ),
                if (_errorCotizacion != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    _errorCotizacion!,
                    style: const TextStyle(
                        color: Color(0xFFB42318), fontSize: 12.5),
                  ),
                ],
                if (_shippingQuote != null) ...[
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Productos',
                          style: TextStyle(fontSize: 13, color: Color(0xFF4A4036))),
                      Text(
                        _formatCOP(_asDouble(_shippingQuote!['subtotal'] ?? _totalProductos)),
                        style: const TextStyle(fontSize: 13),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Envío',
                          style: TextStyle(fontSize: 13, color: Color(0xFF4A4036))),
                      Text(
                        _formatCOP(_asDouble(_shippingQuote!['envio'])),
                        style: const TextStyle(fontSize: 13),
                      ),
                    ],
                  ),
                  if (_asDouble(_shippingQuote!['iva']) > 0) ...[
                    const SizedBox(height: 4),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('IVA',
                            style: TextStyle(
                                fontSize: 13, color: Color(0xFF4A4036))),
                        Text(
                          _formatCOP(_asDouble(_shippingQuote!['iva'])),
                          style: const TextStyle(fontSize: 13),
                        ),
                      ],
                    ),
                  ],
                  const Divider(height: 20),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Total productos a pagar ahora',
                        style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                      ),
                      Text(
                        _formatCOP(_asDouble(_shippingQuote!['total'])),
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 14,
                          color: Color(0xFF8A6A2F),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }

  // Paso 5 — confirmación
  Widget _buildStepConfirmacion() {
    final seleccionados = _serviciosSeleccionados;
    final profesional = _professionals.firstWhere(
      (p) => p['id']?.toString() == _selectedProfessionalId,
      orElse: () => <String, dynamic>{},
    );
    final nombreProfesional = _modoItinerario
        ? 'Un profesional por servicio (encadenado)'
        : (profesional['nombre']?.toString() ?? 'Profesional');
    final nombreSalon = (_salonInfo?['name'] ?? widget.providerName).toString();
    final direccion = (_salonInfo?['address'] ?? '').toString();
    final ciudad = (_salonInfo?['city'] ?? '').toString();
    final fecha = _selectedDate == null
        ? ''
        : '${_selectedDate!.day.toString().padLeft(2, '0')}/${_selectedDate!.month.toString().padLeft(2, '0')}/${_selectedDate!.year}';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _sectionTitle('Revisa tu reserva'),
        _card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _summaryRow(Icons.storefront_outlined, 'Salón', nombreSalon),
              _summaryRow(Icons.person_outline, 'Profesional', nombreProfesional),
              _summaryRow(Icons.calendar_month_outlined, 'Fecha', fecha),
              _summaryRow(Icons.access_time_outlined, 'Hora', _selectedSlotTime ?? ''),
              _summaryRow(
                Icons.location_on_outlined,
                'Dirección',
                [direccion, ciudad].where((s) => s.isNotEmpty).join(', '),
              ),
            ],
          ),
        ),
        _sectionTitle('Servicios'),
        _card(
          child: Column(
            children: [
              ...seleccionados.map((s) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(
                            s['name']?.toString() ?? 'Servicio',
                            style: const TextStyle(fontSize: 13.5),
                          ),
                        ),
                        Text(
                          _formatCOP(_asDouble(s['price'] ?? s['precio'])),
                          style: const TextStyle(fontSize: 13.5),
                        ),
                      ],
                    ),
                  )),
              const Divider(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Total a pagar en el salón',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                  ),
                  Text(
                    _formatCOP(_totalServicios),
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                      color: Color(0xFF1F1A15),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFFFFF8E6),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.info_outline, size: 18, color: Color(0xFF8A6A2F)),
                    SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'El pago del servicio se realiza en el punto físico del salón. La reserva queda confirmada y pagas al atenderte.',
                        style: TextStyle(fontSize: 12.5, color: Color(0xFF4A4036)),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (_hayProductos) ...[
          _sectionTitle('Productos GlowApp (se pagan ahora)'),
          _card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ..._selectedProductsQty.entries.map((entry) {
                  final p = _products.firstWhere(
                    (x) => x['id']?.toString() == entry.key,
                    orElse: () => <String, dynamic>{},
                  );
                  if (p.isEmpty) return const SizedBox.shrink();
                  final nombre = p['nombre']?.toString() ??
                      p['name']?.toString() ??
                      'Producto';
                  final precio = _asDouble(p['precio_final'] ?? p['precio'] ?? p['price']);
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(
                            '${entry.value} × $nombre',
                            style: const TextStyle(fontSize: 13),
                          ),
                        ),
                        Text(
                          _formatCOP(precio * entry.value),
                          style: const TextStyle(fontSize: 13),
                        ),
                      ],
                    ),
                  );
                }),
                const Divider(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'Envío',
                      style: TextStyle(fontSize: 13),
                    ),
                    Text(
                      _formatCOP(_asDouble(_shippingQuote?['envio'])),
                      style: const TextStyle(fontSize: 13),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'Total a pagar ahora (GlowApp)',
                      style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                    ),
                    Text(
                      _formatCOP(_asDouble(_shippingQuote?['total'])),
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 15,
                        color: Color(0xFF8A6A2F),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                const Text(
                  'Vendido y enviado por GlowApp (no por el salón). Se cobra por la pasarela de pago y llega a tu domicilio.',
                  style: TextStyle(fontSize: 12, color: Color(0xFF8C7E74)),
                ),
              ],
            ),
          ),
        ],
        _sectionTitle('Notas (opcional)'),
        _card(
          child: TextField(
            controller: _notesController,
            maxLines: 2,
            decoration: const InputDecoration(
              hintText: 'Ej.: preferencias, alergias, indicaciones…',
              border: OutlineInputBorder(),
            ),
          ),
        ),
      ],
    );
  }

  Widget _summaryRow(IconData icon, String label, String value) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: const Color(0xFF8C7E74)),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(fontSize: 11.5, color: Color(0xFF8C7E74)),
                ),
                Text(
                  value,
                  style: const TextStyle(
                    fontSize: 14,
                    color: Color(0xFF1F1A15),
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
