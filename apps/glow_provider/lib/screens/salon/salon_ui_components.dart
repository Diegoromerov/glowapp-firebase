// apps/glow_provider/lib/screens/salon/salon_ui_components.dart
import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Skeleton loader tonal animado usando `Token.of(context)`, sin dependencias externas.
class SalonSkeletonList extends StatefulWidget {
  final int itemCount;
  final double itemHeight;
  final EdgeInsetsGeometry padding;

  const SalonSkeletonList({
    super.key,
    this.itemCount = 4,
    this.itemHeight = 92,
    this.padding = const EdgeInsets.all(16),
  });

  @override
  State<SalonSkeletonList> createState() => _SalonSkeletonListState();
}

class _SalonSkeletonListState extends State<SalonSkeletonList>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        final pulse = 0.45 + (_controller.value * 0.45);
        final blockColor = t.surfaceVariant.withValues(alpha: pulse);

        return ListView.separated(
          padding: widget.padding,
          physics: const NeverScrollableScrollPhysics(),
          shrinkWrap: true,
          itemCount: widget.itemCount,
          separatorBuilder: (_, __) => const SizedBox(height: 12),
          itemBuilder: (context, index) {
            return Container(
              height: widget.itemHeight,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: t.surfaceLevel1,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: t.borderSubtle),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    height: 14,
                    width: index.isEven ? 180 : 140,
                    decoration: BoxDecoration(
                      color: blockColor,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Container(
                    height: 11,
                    width: double.infinity,
                    decoration: BoxDecoration(
                      color: blockColor,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Container(
                    height: 11,
                    width: index.isEven ? 210 : 160,
                    decoration: BoxDecoration(
                      color: blockColor,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }
}

/// Estado vacío o de activación unificado para los módulos `salon/` y `saas/`.
class SalonEmptyStateCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final String? ctaLabel;
  final IconData? ctaIcon;
  final VoidCallback? onCtaPressed;
  final bool busy;

  const SalonEmptyStateCard({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    this.ctaLabel,
    this.ctaIcon,
    this.onCtaPressed,
    this.busy = false,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    return Card(
      elevation: 0,
      color: t.surfaceLevel1,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: t.borderSubtle),
      ),
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: t.brandPrimary.withValues(alpha: 0.12),
                shape: BoxShape.circle,
              ),
              child: Icon(icon, size: 36, color: t.brandPrimary),
            ),
            const SizedBox(height: 14),
            Text(
              title,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.bold,
                color: t.textPrimary,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 13,
                color: t.textMuted,
                height: 1.5,
              ),
            ),
            if (ctaLabel != null && onCtaPressed != null) ...[
              const SizedBox(height: 18),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: t.brandPrimary,
                  foregroundColor: t.brandPrimaryOn,
                ),
                onPressed: busy ? null : onCtaPressed,
                icon: Icon(ctaIcon ?? Icons.arrow_forward_rounded, size: 18),
                label: Text(ctaLabel!),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
