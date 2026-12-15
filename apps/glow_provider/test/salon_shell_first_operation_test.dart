import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_provider/screens/salon/salon_shell.dart';

void main() {
  testWidgets('agenda vacía guía al salón por los pasos de primera operación',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: const SalonShell(
          cargarDatos: false,
          entitlements: <String>[],
          canShowOnMap: false,
        ),
        onGenerateRoute: (settings) => MaterialPageRoute<void>(
          builder: (_) => Scaffold(body: Text(settings.name ?? 'sin ruta')),
        ),
      ),
    );

    expect(find.text('Prepara tu salón para recibir su primera reserva'),
        findsOneWidget);
    expect(find.text('1. Completa la información del salón'), findsOneWidget);
    expect(find.text('2. Configura cuándo puedes atender'), findsOneWidget);
    expect(
      find.textContaining('El plan actual no incluye visibilidad en el mapa'),
      findsOneWidget,
    );
    await tester.tap(find.text('Ver perfil del salón'));
    await tester.pumpAndSettle();
    expect(find.text('/salon/profile'), findsOneWidget);
  });

  testWidgets('la guía indica que falta fijar el punto real del salón',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SalonShell(
          cargarDatos: false,
          entitlements: <String>['MAP_VISIBILITY'],
          canShowOnMap: false,
        ),
      ),
    );

    expect(
      find.textContaining('Selecciona y guarda el punto real del salón'),
      findsOneWidget,
    );
  });

  testWidgets('la guía comunica configuración de mapa sin afirmar publicación',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SalonShell(
          cargarDatos: false,
          entitlements: <String>[],
          canShowOnMap: true,
        ),
      ),
    );

    expect(
      find.textContaining(
          'La ubicación y el plan cumplen los requisitos de mapa'),
      findsOneWidget,
    );
    expect(find.textContaining('servicios activos'), findsOneWidget);
  });

  testWidgets('sin salón activo la guía no abre agenda de otro tenant',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SalonShell(cargarDatos: false, entitlements: <String>[]),
      ),
    );

    await tester.scrollUntilVisible(
      find.text('4. Recibe una reserva desde GlowApp'),
      300,
      scrollable: find.byType(Scrollable).first,
    );

    final boton = tester.widget<TextButton>(
      find.widgetWithText(TextButton, 'Actualizar agenda'),
    );
    expect(boton.onPressed, isNull);
    // El paso 4 ya no navega a la interfaz del prestador (ProviderDashboardScreen).
    expect(find.text('Ver cómo atender citas'), findsNothing);
    await tester.scrollUntilVisible(
      find.textContaining('No se identificó un salón activo'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.textContaining('No se identificó un salón activo'),
        findsOneWidget);
  });

  testWidgets('el paso de disponibilidad abre el perfil del salón, no el del prestador',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: const SalonShell(
          cargarDatos: false,
          entitlements: <String>[],
          canShowOnMap: false,
        ),
        onGenerateRoute: (settings) => MaterialPageRoute<void>(
          builder: (_) => Scaffold(body: Text(settings.name ?? 'sin ruta')),
        ),
      ),
    );

    await tester.scrollUntilVisible(
      find.text('Configurar horario'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Configurar horario'));
    await tester.pumpAndSettle();
    expect(find.text('/salon/profile'), findsOneWidget);
  });
}
