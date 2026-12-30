// apps/glow_provider/lib/widgets/bi/action_button.dart
// Botón de acción unificado para insights

import 'package:flutter/material.dart';
import 'package:glow_core/core/theme/tokens.dart';

/// Variante visual del botón
enum ActionButtonVariant {
  primary,   // Color severidad, acción principal
  outline,   // Borde color severidad, acción secundaria
  ghost,     // Solo texto/icono, acción terciaria
}

/// Botón de acción estandarizado para insights
class ActionButton extends StatelessWidget {
  final String label;
  final IconData? icon;
  final VoidCallback? onPressed;
  final bool loading;
  final ActionButtonVariant variant;
  final Color? color; // Color personalizado (sobrescribe severidad)
  final double? width;
  final EdgeInsetsGeometry? padding;

  const ActionButton({
    super.key,
    required this.label,
    this.icon,
    this.onPressed,
    this.loading = false,
    this.variant = ActionButtonVariant.primary,
    this.color,
    this.width,
    this.padding,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final effectiveColor = color ?? t.brandPrimary;
    final isEnabled = onPressed != null && !loading;

    Widget child = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (loading)
          const SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
          )
        else if (icon != null) ...[
          Icon(icon, size: 18),
          const SizedBox(width: 8),
        ],
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TypographyTokens.body(t).copyWith(
              fontWeight: FontWeight.w600,
              fontSize: 13,
            ),
          ),
        ),
      ],
    );

    switch (variant) {
      case ActionButtonVariant.primary:
        return SizedBox(
          width: width,
          child: FilledButton(
            onPressed: isEnabled ? onPressed : null,
            style: FilledButton.styleFrom(
              backgroundColor: effectiveColor,
              foregroundColor: Colors.white,
              padding: padding ?? const EdgeInsets.symmetric(vertical: 14, horizontal: 20),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              elevation: 0,
              disabledBackgroundColor: effectiveColor.withOpacity(0.4),
            ),
            child: child,
          ),
        );
      case ActionButtonVariant.outline:
        return SizedBox(
          width: width,
          child: OutlinedButton(
            onPressed: isEnabled ? onPressed : null,
            style: OutlinedButton.styleFrom(
              foregroundColor: effectiveColor,
              side: BorderSide(color: effectiveColor, width: 1.5),
              padding: padding ?? const EdgeInsets.symmetric(vertical: 14, horizontal: 20),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              disabledForegroundColor: effectiveColor.withOpacity(0.4),
            ),
            child: child,
          ),
        );
      case ActionButtonVariant.ghost:
        return SizedBox(
          width: width,
          child: TextButton(
            onPressed: isEnabled ? onPressed : null,
            style: TextButton.styleFrom(
              foregroundColor: effectiveColor,
              padding: padding ?? const EdgeInsets.symmetric(vertical: 10, horizontal: 16),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              disabledForegroundColor: effectiveColor.withOpacity(0.4),
            ),
            child: child,
          ),
        );
    }
  }
}

/// Botón de acción con ícono de estado (check, close, schedule)
class ActionButtonWithState extends StatelessWidget {
  final String label;
  final IconData icon;
  final VoidCallback? onPressed;
  final bool loading;
  final ActionButtonVariant variant;
  final Color? color;
  final Widget? trailing; // widget extra a la derecha (ej. badge)

  const ActionButtonWithState({
    super.key,
    required this.label,
    required this.icon,
    this.onPressed,
    this.loading = false,
    this.variant = ActionButtonVariant.primary,
    this.color,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    final t = Token.of(context);
    final effectiveColor = color ?? t.brandPrimary;
    final isEnabled = onPressed != null && !loading;

    return SizedBox(
      width: double.infinity,
      child: ActionButton(
        label: label,
        icon: icon,
        onPressed: onPressed,
        loading: loading,
        variant: variant,
        color: effectiveColor,
        padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 20),
      ),
    );
  }
}