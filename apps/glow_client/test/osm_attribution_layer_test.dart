import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/widgets/osm_attribution_layer.dart';

void main() {
  testWidgets('OpenStreetMap attribution stays visible in the map overlay',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SizedBox.expand(
            child: Stack(children: [OsmAttributionLayer()]),
          ),
        ),
      ),
    );

    expect(find.text('OpenStreetMap contributors'), findsOneWidget);
  });
}
