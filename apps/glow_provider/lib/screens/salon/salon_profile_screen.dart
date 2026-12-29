import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:http/http.dart' as http;
import 'package:glow_core/services/auth_service.dart';
import 'package:glow_core/services/saas_api_service.dart';
import 'package:glow_core/widgets/profile/colombian_address_builder.dart';

import 'salon_business_hours_editor.dart';

class SalonProfileScreen extends StatefulWidget {
  const SalonProfileScreen({super.key});

  @override
  State<SalonProfileScreen> createState() => _SalonProfileScreenState();
}

class _SalonProfileScreenState extends State<SalonProfileScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _nit = TextEditingController();
  final _address = TextEditingController();
  final _city = TextEditingController();
  final _phone = TextEditingController();
  final MapController _mapController = MapController();
  LatLng _salonLocation = const LatLng(4.6735, -74.1422);

  int? _salonId;
  Map<String, dynamic>? _hours;
  Map<String, dynamic>? _nameChange;
  bool _loading = true;
  bool _saving = false;
  bool _locationConfirmed = false;
  bool _locationPublic = false;
  bool _locationChanged = false;
  bool _findingAddress = false;
  String? _error;
  String _loadedAddress = '';
  String _loadedCity = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _name.dispose();
    _nit.dispose();
    _address.dispose();
    _city.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final salonResult = await AuthService.getMySalon();
      final rawSalon = salonResult?['salon'];
      final id = rawSalon is Map ? (rawSalon['id'] as num?)?.toInt() : null;
      if (id == null) throw StateError('No encontramos una sede vinculada.');

      final salon = await SaasApiService.getSalonProfile(id);
      _salonId = id;
      _name.text = (salon['nombre_salon'] ?? '').toString();
      _nit.text = (salon['nit'] ?? '').toString();
      _address.text = (salon['direccion'] ?? '').toString();
      _city.text = (salon['ciudad'] ?? '').toString();
      _phone.text = (salon['telefono'] ?? '').toString();
      _loadedAddress = _address.text.trim();
      _loadedCity = _city.text.trim();
      final latitude = double.tryParse((salon['latitude'] ?? '').toString());
      final longitude = double.tryParse((salon['longitude'] ?? '').toString());
      _locationConfirmed = salon['location_enabled'] == true &&
          latitude != null &&
          longitude != null &&
          latitude >= -90 &&
          latitude <= 90 &&
          longitude >= -180 &&
          longitude <= 180;
      if (_locationConfirmed) {
        _salonLocation = LatLng(latitude!, longitude!);
      }
      _locationPublic = salon['location_public'] == true && _locationConfirmed;
      _locationChanged = false;
      final rawHours = salon['horario_atencion'];
      _hours = rawHours is Map ? Map<String, dynamic>.from(rawHours) : null;
      final rawNameChange = salon['name_change'];
      _nameChange = rawNameChange is Map
          ? Map<String, dynamic>.from(rawNameChange)
          : null;
    } catch (error) {
      _error = error.toString().replaceFirst('Exception: ', '');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  // Nominatim no resuelve bien cuando la consulta lleva tildes (p. ej. "Bogotá"
  // devuelve vacío, "Bogota" sí encuentra la vía). Se pliega a ASCII para buscar.
  String _asciiFold(String input) {
    const accents = {
      'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'Á': 'A', 'À': 'A', 'Ä': 'A', 'Â': 'A',
      'é': 'e', 'è': 'e', 'ë': 'e', 'ê': 'e', 'É': 'E', 'È': 'E', 'Ë': 'E', 'Ê': 'E',
      'í': 'i', 'ì': 'i', 'ï': 'i', 'î': 'i', 'Í': 'I', 'Ì': 'I', 'Ï': 'I', 'Î': 'I',
      'ó': 'o', 'ò': 'o', 'ö': 'o', 'ô': 'o', 'Ó': 'O', 'Ò': 'O', 'Ö': 'O', 'Ô': 'O',
      'ú': 'u', 'ù': 'u', 'ü': 'u', 'û': 'u', 'Ú': 'U', 'Ù': 'U', 'Ü': 'U', 'Û': 'U',
      'ñ': 'n', 'Ñ': 'N', 'ç': 'c', 'Ç': 'C',
    };
    final buffer = StringBuffer();
    for (final rune in input.runes) {
      final ch = String.fromCharCode(rune);
      buffer.write(accents[ch] ?? ch);
    }
    return buffer.toString();
  }

  Future<void> _locateAddress() async {
    final address = _address.text.trim();
    final city = _city.text.trim();
    if (address.isEmpty && city.isEmpty) {
      setState(() => _error =
          'Ingresa la dirección y la ciudad antes de ubicar el salón.');
      return;
    }

    setState(() {
      _findingAddress = true;
      _error = null;
    });
    try {
      // Limpieza: quita paréntesis (p. ej. "Bogotá D.C. (Cundinamarca)"),
      // normaliza espacios y arma consultas cada vez más simples para que
      // Nominatim resuelva. La calle va primero.
      final cleanCity = _asciiFold(city
          .replaceAll(RegExp(r'\(.*?\)'), '')
          .replaceAll(RegExp(r'\s+'), ' ')
          .trim());
      final cleanAddress = _asciiFold(address.replaceAll(RegExp(r'\s+'), ' ').trim());
      final street = cleanAddress.split(',').first.trim();
      final candidates = <String>{
        [street, cleanCity, 'Colombia']
            .where((part) => part.isNotEmpty)
            .join(', '),
        [cleanAddress, cleanCity, 'Colombia']
            .where((part) => part.isNotEmpty)
            .join(', '),
      }.where((q) => q.trim().length >= 3).toList();

      Future<Map?> search(Uri uri) async {
        final response = await http.get(uri, headers: {
          'User-Agent': 'GlowAppBeauty/1.0 (contacto@glowapp.com)',
        }).timeout(const Duration(seconds: 8));
        if (response.statusCode != 200) return null;
        final decoded = jsonDecode(response.body);
        if (decoded is List && decoded.isNotEmpty && decoded.first is Map) {
          return decoded.first as Map;
        }
        return null;
      }

      Map? first;
      // 1) Búsqueda estructurada (calle + ciudad): más fiable en Nominatim.
      if (street.isNotEmpty && cleanCity.isNotEmpty) {
        first = await search(Uri.https('nominatim.openstreetmap.org', '/search', {
          'format': 'json',
          'street': street,
          'city': cleanCity,
          'country': 'Colombia',
          'limit': '1',
          'countrycodes': 'co',
        }));
      }
      // 2) Texto libre con variantes de respaldo.
      if (first == null) {
        for (final q in candidates) {
          first = await search(Uri.https('nominatim.openstreetmap.org', '/search', {
            'format': 'json',
            'q': q,
            'limit': '1',
            'countrycodes': 'co',
          }));
          if (first != null) break;
        }
      }
      if (first == null) {
        throw StateError(
            'No encontramos esa dirección. Puedes seleccionar el punto en el mapa.');
      }
      final latitude = double.tryParse(first['lat']?.toString() ?? '');
      final longitude = double.tryParse(first['lon']?.toString() ?? '');
      if (latitude == null ||
          longitude == null ||
          latitude < -90 ||
          latitude > 90 ||
          longitude < -180 ||
          longitude > 180) {
        throw StateError('El mapa devolvió una ubicación inválida.');
      }
      final point = LatLng(latitude, longitude);
      if (!mounted) return;
      setState(() {
        _salonLocation = point;
        _locationConfirmed = true;
        _locationChanged = true;
        _locationPublic = false;
      });
      _mapController.move(point, 16);
    } catch (error) {
      if (mounted) {
        setState(
            () => _error = error.toString().replaceFirst('Bad state: ', ''));
      }
    } finally {
      if (mounted) setState(() => _findingAddress = false);
    }
  }

  Future<void> _save() async {
    final formState = _formKey.currentState;
    if (formState != null && !formState.validate()) return;
    if (_name.text.trim().isEmpty) {
      setState(() => _error = 'El nombre del salón es obligatorio.');
      return;
    }
    final salonId = _salonId;
    if (salonId == null) return;

    // D10.1: el horario de atención es obligatorio (al menos un día abierto).
    final tieneHorario = _hours != null &&
        _hours!.values.any((d) => d is Map && d['open'] == true);
    if (!tieneHorario) {
      setState(() => _error = 'El horario de atención es obligatorio: abre al menos un día.');
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final addressChanged = _address.text.trim() != _loadedAddress ||
          _city.text.trim() != _loadedCity;
      if (addressChanged && !_locationChanged) {
        throw StateError(
          'Actualizaste la dirección o la ciudad. Vuelve a ubicar y confirmar el punto del mapa antes de guardar.',
        );
      }
      final updates = <String, dynamic>{
        'nombre_salon': _name.text.trim(),
        'nit': _nit.text.trim(),
        'direccion': _address.text.trim(),
        'ciudad': _city.text.trim(),
        'telefono': _phone.text.trim(),
        'horario_atencion': _hours,
      };
      if (_locationChanged) {
        if (_locationConfirmed) {
          updates['latitude'] = _salonLocation.latitude;
          updates['longitude'] = _salonLocation.longitude;
        }
        updates['location_public'] = _locationPublic;
      }
      final saved = await SaasApiService.updateSalonProfile(salonId, updates);
      _loadedAddress = _address.text.trim();
      _loadedCity = _city.text.trim();
      final savedLat = double.tryParse((saved['latitude'] ?? '').toString());
      final savedLon = double.tryParse((saved['longitude'] ?? '').toString());
      _locationConfirmed = saved['location_enabled'] == true &&
          savedLat != null &&
          savedLon != null;
      if (_locationConfirmed) _salonLocation = LatLng(savedLat!, savedLon!);
      _locationPublic = saved['location_public'] == true && _locationConfirmed;
      _locationChanged = false;
      final rawNameChange = saved['name_change'];
      if (rawNameChange is Map) {
        _nameChange = Map<String, dynamic>.from(rawNameChange);
      }
      final nameStatus = (saved['name_status'] ?? '').toString();
      _name.text = (saved['nombre_salon'] ?? _name.text).toString();
      if (!mounted) return;
      final nameMessage = (saved['name_message'] ?? '').toString();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            nameStatus == 'pendiente' && nameMessage.isNotEmpty
                ? nameMessage
                : (nameStatus == 'aprobado' && nameMessage.isNotEmpty
                    ? nameMessage
                    : 'Perfil del salón actualizado.'),
          ),
        ),
      );
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = error
              .toString()
              .replaceFirst('Bad state: ', '')
              .replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  // Reutiliza el selector de direcciones colombiano de GlowShop para el campo
  // de dirección de la sede. Devuelve los componentes estructurados y aquí se
  // componen en una sola línea legible para `direccion` del salón.
  String _formatColombianAddress(Map<String, dynamic> addr) {
    String s(String key) => (addr[key] ?? '').toString().trim();
    final parts = <String>[];
    if (s('tipo_via').isNotEmpty) parts.add(s('tipo_via'));
    if (s('numero_principal').isNotEmpty) parts.add(s('numero_principal'));
    if (s('letra_principal').isNotEmpty) parts.add(s('letra_principal'));
    if (s('numero_secundario').isNotEmpty) {
      var sec = '#${s('numero_secundario')}';
      if (s('letra_secundaria').isNotEmpty) sec += '-${s('letra_secundaria')}';
      parts.add(sec);
    }
    if (s('complemento').isNotEmpty) parts.add(s('complemento'));
    if (s('barrio').isNotEmpty) parts.add(s('barrio'));
    return parts.join(', ');
  }

  Future<void> _openAddressSelector() async {
    Map<String, dynamic>? picked;
    final initial = <String, dynamic>{
      if (_city.text.trim().isNotEmpty) 'ciudad': _city.text.trim(),
    };
    await showColombianAddressBuilder(
      context: context,
      initialAddress: initial.isEmpty ? null : initial,
      onSave: (addr) => picked = addr,
    );
    if (picked == null || !mounted) return;
    final formatted = _formatColombianAddress(picked!);
    final city = (picked!['ciudad'] ?? '').toString().trim();
    setState(() {
      if (formatted.isNotEmpty) _address.text = formatted;
      if (city.isNotEmpty) {
        _city.text = city;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Perfil del salón')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: SingleChildScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(20),
                child: Column(
                  children: [
                  Text(
                    'Información del establecimiento',
                    style: theme.textTheme.titleLarge,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Mantén actualizados los datos de tu sede. Estos cambios no crean otro salón.',
                    style: theme.textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 20),
                  Form(
                    key: _formKey,
                    child: Column(
                      children: [
                        _field(
                          _name,
                          'Nombre del salón',
                          required: true,
                          maxLength: 60,
                          enabled: _nombreEditable,
                          helperText: _nombreAyuda,
                        ),
                        _field(_nit, 'NIT o documento tributario'),
                        _field(_city, 'Ciudad o municipio'),
                        _addressField(),
                        _field(
                          _phone,
                          'Teléfono',
                          keyboardType: TextInputType.phone,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 8),
                  _buildLocationEditor(theme),
                  const SizedBox(height: 18),
                  SalonBusinessHoursEditor(
                    key: ValueKey('salon-hours-$_salonId'),
                    initialValue: _hours,
                    onChanged: (value) => _hours = value,
                    title: 'Horario comercial',
                    description:
                        'Este horario corresponde a la sede. La disponibilidad de cada profesional se administra en Agenda.',
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 16),
                    Text(
                      _error!,
                      style: TextStyle(color: theme.colorScheme.error),
                    ),
                  ],
                  const SizedBox(height: 24),
                  FilledButton.icon(
                    onPressed: _saving ? null : _save,
                    icon: _saving
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.save_outlined),
                    label: Text(_saving ? 'Guardando…' : 'Guardar cambios'),
                  ),
                  const SizedBox(height: 16),
                  ],
                ),
              ),
            ),
    );
  }

  Widget _buildLocationEditor(ThemeData theme) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Ubicación de la sede', style: theme.textTheme.titleMedium),
              const SizedBox(height: 6),
              Text(
                'La dirección del formulario no fija por sí sola el punto del mapa. Busca la dirección o toca el mapa y confirma que el marcador señale el salón.',
                style: theme.textTheme.bodySmall,
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _findingAddress || _saving ? null : _locateAddress,
                icon: _findingAddress
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.search),
                label: Text(_findingAddress
                    ? 'Buscando dirección…'
                    : 'Ubicar dirección en el mapa'),
              ),
              const SizedBox(height: 8),
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: SizedBox(
                  height: 220,
                  child: Stack(
                    children: [
                      FlutterMap(
                        mapController: _mapController,
                        options: MapOptions(
                          initialCenter: _salonLocation,
                          initialZoom: _locationConfirmed ? 16 : 5,
                          onTap: (tapPosition, point) {
                            setState(() {
                              _salonLocation = point;
                              _locationConfirmed = true;
                              _locationChanged = true;
                              _locationPublic = false;
                            });
                          },
                        ),
                        children: [
                          TileLayer(
                            urlTemplate:
                                'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                            userAgentPackageName: 'com.glowapp.beauty_app',
                          ),
                          if (_locationConfirmed)
                            MarkerLayer(markers: [
                              Marker(
                                point: _salonLocation,
                                width: 44,
                                height: 44,
                                child: Icon(Icons.location_on,
                                    size: 42, color: theme.colorScheme.primary),
                              ),
                            ]),
                        ],
                      ),
                      if (!_locationConfirmed)
                        Align(
                          alignment: Alignment.center,
                          child: IgnorePointer(
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: theme.colorScheme.surface
                                    .withValues(alpha: 0.92),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: const Padding(
                                padding: EdgeInsets.symmetric(
                                    horizontal: 10, vertical: 6),
                                child: Text(
                                    'Selecciona la ubicación real del salón'),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              if (_locationConfirmed) ...[
                const SizedBox(height: 6),
                Text(
                  'Punto seleccionado: ${_salonLocation.latitude.toStringAsFixed(5)}, ${_salonLocation.longitude.toStringAsFixed(5)}',
                  style: theme.textTheme.bodySmall,
                ),
              ],
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: _locationPublic,
                onChanged: _saving || !_locationConfirmed
                    ? null
                    : (value) => setState(() {
                          _locationPublic = value;
                          _locationChanged = true;
                        }),
                title:
                    const Text('Mostrar esta ubicación en el mapa de GlowApp'),
                subtitle: Text(_locationConfirmed
                    ? 'La ubicación exacta será visible para clientes si el plan y los requisitos operativos lo permiten.'
                    : 'Primero selecciona y confirma el punto real del salón.'),
              ),
              Text(
                'La búsqueda de dirección consulta OpenStreetMap (Nominatim). La ubicación solo se guarda al pulsar “Guardar cambios”.',
                style: theme.textTheme.bodySmall,
              ),
            ],
          ),
        ),
      );

  Widget _addressField() => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: _address,
          readOnly: true,
          onTap: _saving ? null : _openAddressSelector,
          decoration: const InputDecoration(
            labelText: 'Dirección',
            border: OutlineInputBorder(),
            suffixIcon: Icon(Icons.location_on_outlined),
            helperText: 'Toca para seleccionar la dirección',
          ),
        ),
      );

  bool get _nombreEditable {
    final nc = _nameChange;
    if (nc == null) return true;
    if (nc['solicitud_pendiente'] is Map) return false;
    final rest = nc['cambios_restantes'];
    return rest is! num || rest > 0;
  }

  String get _nombreAyuda {
    final nc = _nameChange;
    if (nc == null) {
      return 'Máximo 60 caracteres. Hasta 2 cambios al año; no puede repetirse el nombre de otro salón.';
    }
    final pend = nc['solicitud_pendiente'];
    if (pend is Map) {
      final pedido = (pend['nombre_nuevo'] ?? '').toString();
      return 'Tu cambio${pedido.isNotEmpty ? ' a "$pedido"' : ''} está en revisión; se muestra el nombre actual.';
    }
    final rest = nc['cambios_restantes'];
    if (rest is num && rest <= 0) {
      final prox = (nc['proximo_cambio_permitido'] ?? '').toString();
      final fecha = prox.length >= 10 ? prox.substring(0, 10) : '';
      return 'Ya usaste los cambios permitidos. Podrás cambiar el nombre'
          '${fecha.isNotEmpty ? ' el $fecha' : ' más adelante'}.';
    }
    final max = nc['max_cambios_por_anio'] ?? 2;
    return 'Cambios disponibles este año: ${rest ?? max} de $max · máximo 60 caracteres · no puede repetirse el nombre de otro salón.';
  }

  Widget _field(
    TextEditingController controller,
    String label, {
    bool required = false,
    TextInputType? keyboardType,
    int? maxLength,
    bool enabled = true,
    String? helperText,
  }) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: controller,
          keyboardType: keyboardType,
          enabled: enabled,
          maxLength: maxLength,
          textCapitalization: TextCapitalization.sentences,
          decoration: InputDecoration(
            labelText: label,
            helperText: helperText,
            helperMaxLines: 3,
            counterText: '',
            border: const OutlineInputBorder(),
          ),
          validator: required
              ? (value) => value == null || value.trim().isEmpty
                  ? 'Ingresa el nombre del salón.'
                  : null
              : null,
        ),
      );
}
