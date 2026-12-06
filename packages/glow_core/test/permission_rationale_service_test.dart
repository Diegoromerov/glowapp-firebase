import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_core/src/services/permission_rationale_service.dart';
import 'package:permission_handler/permission_handler.dart';

void main() {
  testWidgets('microphone rationale explains the use before continuing',
      (tester) async {
    bool? accepted;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async {
              accepted = await PermissionRationaleService.showRationaleDialog(
                context,
                Permission.microphone,
              );
            },
            child: const Text('Abrir explicación'),
          ),
        ),
      ),
    ));

    await tester.tap(find.text('Abrir explicación'));
    await tester.pumpAndSettle();

    expect(find.text('Permiso de micrófono'), findsOneWidget);
    expect(find.textContaining('dictar mensajes y buscar por voz'),
        findsOneWidget);
    expect(find.text('Cancelar'), findsOneWidget);
    expect(find.text('Continuar'), findsOneWidget);

    await tester.tap(find.text('Continuar'));
    await tester.pumpAndSettle();
    expect(accepted, isTrue);
  });

  testWidgets('cancelling microphone rationale returns false', (tester) async {
    bool? accepted;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async {
              accepted = await PermissionRationaleService.showRationaleDialog(
                context,
                Permission.microphone,
              );
            },
            child: const Text('Abrir explicación'),
          ),
        ),
      ),
    ));

    await tester.tap(find.text('Abrir explicación'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancelar'));
    await tester.pumpAndSettle();

    expect(accepted, isFalse);
  });
}
