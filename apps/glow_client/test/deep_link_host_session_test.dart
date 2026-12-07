import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:glow_client/services/deep_link_service.dart';
import 'package:glow_client/widgets/deep_link_host.dart';
import 'package:glow_core/glow_core.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const storageChannel =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
  final navigatorKey = GlowGuideService.instance.navigatorKey;

  setUp(() {
    AuthService.marcarSesion(false);
    DeepLinkService.registrarEnlaceNativoInicial(null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async => null);
  });

  tearDown(() {
    AuthService.marcarSesion(false);
    DeepLinkService.registrarEnlaceNativoInicial(null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, null);
  });

  Future<void> mountApp(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1000);
    tester.view.devicePixelRatio = 1;
    await tester.pumpWidget(MaterialApp(
      navigatorKey: navigatorKey,
      initialRoute: '/',
      routes: {
        '/': (_) => const Scaffold(body: Text('Home QA')),
        '/auth/login': (_) => const Scaffold(body: Text('Login QA')),
        '/booking-tracking': (context) {
          final args = ModalRoute.of(context)!.settings.arguments as Map;
          final booking = args['booking'] as Map;
          return Scaffold(body: Text('Reserva ${booking['id']}'));
        },
      },
      builder: (context, child) => DeepLinkHost(
        child: child ?? const SizedBox.shrink(),
      ),
    ));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }

  testWidgets('enlace privado sin sesión redirige a login', (tester) async {
    DeepLinkService.registrarEnlaceNativoInicial(
      Uri.parse('glowapp://booking-tracking/qa-booking-1'),
    );

    await mountApp(tester);
    await tester.pumpAndSettle();

    expect(find.text('Login QA'), findsOneWidget);
    expect(find.text('Home QA'), findsNothing);
  });

  testWidgets('enlace privado con sesión abre y conserva la reserva',
      (tester) async {
    AuthService.marcarSesion(true);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async {
      if (call.method == 'read' && call.arguments['key'] == 'token') {
        return 'qa-session-token';
      }
      return null;
    });
    DeepLinkService.registrarEnlaceNativoInicial(
      Uri.parse('glowapp://booking-tracking/qa-booking-1'),
    );

    await mountApp(tester);
    await tester.pumpAndSettle();

    expect(find.text('Reserva qa-booking-1'), findsOneWidget);
    expect(find.text('Login QA'), findsNothing);
  });
}
