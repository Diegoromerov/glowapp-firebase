import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:url_launcher/url_launcher.dart';

/// Keeps OpenStreetMap attribution visible wherever its public tiles are shown.
class OsmAttributionLayer extends StatelessWidget {
  const OsmAttributionLayer({super.key});

  static final Uri _copyrightUri =
      Uri.https('www.openstreetmap.org', '/copyright');

  @override
  Widget build(BuildContext context) => SimpleAttributionWidget(
        alignment: Alignment.bottomRight,
        source: const Text('OpenStreetMap contributors'),
        onTap: () => launchUrl(
          _copyrightUri,
          mode: LaunchMode.externalApplication,
        ),
      );
}
