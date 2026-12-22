import 'dart:ui';

import 'package:flutter/material.dart';

/// Soft background layers give translucent surfaces something to reveal.
class GlassBackdrop extends StatelessWidget {
  const GlassBackdrop({super.key, required this.child, this.dark = false});

  final Widget child;
  final bool dark;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: dark
              ? const [Color(0xFF201B30), Color(0xFF101827), Color(0xFF18302F)]
              : const [Color(0xFFFAE8D9), Color(0xFFF8F3EB), Color(0xFFE6E8F4)],
        ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: Alignment.topRight,
                  radius: 1.15,
                  colors: [
                    dark ? const Color(0x446D5A91) : const Color(0x55D6A36D),
                    Colors.transparent,
                  ],
                ),
              ),
            ),
          ),
          child,
        ],
      ),
    );
  }
}

/// A lightly tinted card. Blur is reserved for prominent surfaces.
class SalonGlassCard extends StatelessWidget {
  const SalonGlassCard({
    super.key,
    required this.child,
    this.margin,
    this.shape,
    this.color,
    this.blur = false,
  });

  final Widget child;
  final EdgeInsetsGeometry? margin;
  final ShapeBorder? shape;
  final Color? color;
  final bool blur;

  @override
  Widget build(BuildContext context) {
    final base = shape is RoundedRectangleBorder
        ? shape! as RoundedRectangleBorder
        : const RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(16)),
          );
    final card = Card(
      margin: margin,
      elevation: 1,
      color: color?.withOpacity(0.85) ?? const Color(0xDFFFFFFF),
      surfaceTintColor: Colors.transparent,
      shape: base.copyWith(side: const BorderSide(color: Color(0xBFFFFFFF))),
      child: child,
    );
    if (!blur) return card;
    return ClipRRect(
      borderRadius: base.borderRadius.resolve(Directionality.of(context)),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 8, sigmaY: 8),
        child: card,
      ),
    );
  }
}

/// Translucent navigation surface with a single background blur.
class GlassNavigation extends StatelessWidget {
  const GlassNavigation({super.key, required this.child, required this.dark});

  final Widget child;
  final bool dark;

  @override
  Widget build(BuildContext context) {
    return ClipRect(
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 12, sigmaY: 12),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: dark ? const Color(0xE6201B30) : const Color(0xDFFAF5EF),
            border: const Border(top: BorderSide(color: Color(0x66FFFFFF))),
          ),
          child: child,
        ),
      ),
    );
  }
}
