// apps/glow_provider/lib/screens/salon/salon_today_widgets.dart
import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Elemento individual de métrica diaria para [SalonDailyKpiBar].
class SalonKpiItem {
  final String label;
  final String value;
  final IconData icon;
  final Color? accentColor;
  final String? subtitle;
  final VoidCallback? onTap;

  const SalonKpiItem({
    required this.label,
    required this.value,
    required this.icon,
    this.accentColor,
    this.subtitle,
    this.onTap,
  });
}

/// Barra horizontal de KPIs diarios con números tabulares y `Token.of(context)`.
class SalonDailyKpiBar extends StatelessWidget {
  final List<SalonKpiItem> items;
  final EdgeInsetsGeometry padding;

  const SalonDailyKpiBar({
    super.key,
    required this.items,
    this.padding = EdgeInsets.zero,
  });

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();
    final t = Token.of(context);

    return Padding(
      padding: padding,
      child: Row(
        children: [
          for (var i = 0; i < items.length; i++) ...[
            if (i > 0) const SizedBox(width: 10),
            Expanded(
              child: _SalonKpiCard(item: items[i], token: t),
            ),
          ],
        ],
      ),
    );
  }
}

class _SalonKpiCard extends StatelessWidget {
  final SalonKpiItem item;
  final Token token;

  const _SalonKpiCard({required this.item, required this.token});

  @override
  Widget build(BuildContext context) {
    final accent = item.accentColor ?? token.brandPrimary;

    final cardContent = Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: token.surfaceLevel1,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: token.borderSubtle),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(item.icon, size: 15, color: accent),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  item.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11,
                    color: token.textMuted,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              item.value,
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.bold,
                color: token.textPrimary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          if (item.subtitle != null && item.subtitle!.isNotEmpty) ...[
            const SizedBox(height: 2),
            Text(
              item.subtitle!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 10,
                color: token.textSecondary,
              ),
            ),
          ],
        ],
      ),
    );

    if (item.onTap == null) return cardContent;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: item.onTap,
        borderRadius: BorderRadius.circular(14),
        child: cardContent,
      ),
    );
  }
}

/// Acción rápida contextual para [SalonQuickActionBar].
class SalonQuickAction {
  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool highlighted;

  const SalonQuickAction({
    required this.label,
    required this.icon,
    required this.onTap,
    this.highlighted = false,
  });
}

/// Barra desplazable de acciones rápidas en formato pill usando `Token.of(context)`.
class SalonQuickActionBar extends StatelessWidget {
  final List<SalonQuickAction> actions;
  final EdgeInsetsGeometry padding;

  const SalonQuickActionBar({
    super.key,
    required this.actions,
    this.padding = EdgeInsets.zero,
  });

  @override
  Widget build(BuildContext context) {
    if (actions.isEmpty) return const SizedBox.shrink();
    final t = Token.of(context);

    return SizedBox(
      height: 40,
      child: ListView.separated(
        padding: padding,
        scrollDirection: Axis.horizontal,
        itemCount: actions.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8),
        itemBuilder: (context, index) {
          final action = actions[index];
          final bg = action.highlighted
              ? t.brandPrimary
              : t.surfaceLevel1;
          final fg = action.highlighted
              ? t.brandPrimaryOn
              : t.textPrimary;
          final border = action.highlighted
              ? t.brandPrimary
              : t.borderDefault;

          return Material(
            color: bg,
            borderRadius: BorderRadius.circular(999),
            child: InkWell(
              onTap: action.onTap,
              borderRadius: BorderRadius.circular(999),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: border),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(action.icon, size: 16, color: fg),
                    const SizedBox(width: 6),
                    Text(
                      action.label,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: fg,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
