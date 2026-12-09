// Semantics Helpers - Consistent accessibility across GlowApp
//
// Provides reusable Semantics wrappers and labels for common UI patterns
// to ensure TalkBack/VoiceOver compatibility across the app.

import 'package:flutter/material.dart';

/// Standard button semantics with label and optional hint
Widget semanticButton({
  required Widget child,
  required String label,
  String? hint,
  bool enabled = true,
  VoidCallback? onTap,
}) {
  return Semantics(
    label: label,
    hint: hint,
    button: true,
    enabled: enabled,
    onTap: enabled ? onTap : null,
    child: child,
  );
}

/// Text field semantics with label, hint, and error
Widget semanticTextField({
  required Widget child,
  required String label,
  String? hint,
  String? errorText,
  bool readOnly = false,
}) {
  return Semantics(
    label: label,
    hint: hint ?? (readOnly ? 'Campo de solo lectura' : 'Campo de texto editable'),
    textField: true,
    readOnly: readOnly,
    value: errorText,
    child: child,
  );
}

/// Card semantics with heading and description
Widget semanticCard({
  required Widget child,
  required String heading,
  String? description,
  bool isSelected = false,
  VoidCallback? onTap,
}) {
  return Semantics(
    label: heading,
    hint: description,
    container: true,
    selected: isSelected,
    onTap: onTap,
    child: child,
  );
}

/// Image semantics with description
Widget semanticImage({
  required Widget child,
  required String description,
  bool isButton = false,
  VoidCallback? onTap,
}) {
  return Semantics(
    label: description,
    image: true,
    button: isButton,
    onTap: isButton ? onTap : null,
    child: child,
  );
}

/// List item semantics with heading and trailing info
Widget semanticListTile({
  required Widget child,
  required String title,
  String? subtitle,
  String? trailing,
  bool selected = false,
  VoidCallback? onTap,
}) {
  final labelParts = <String>[title];
  if (subtitle != null) labelParts.add(subtitle);
  if (trailing != null) labelParts.add(trailing);

  return Semantics(
    label: labelParts.join(', '),
    selected: selected,
    button: onTap != null,
    onTap: onTap,
    child: child,
  );
}

/// Live region for dynamic announcements (errors, success, loading)
Widget liveRegion({
  required Widget child,
  required String message,
  LiveRegionAssertiveness assertiveness = LiveRegionAssertiveness.polite,
}) {
  return Semantics(
    liveRegion: true,
    explicitChildNodes: true,
    label: message,
    child: child,
  );
}

/// Progress indicator with accessible label
Widget semanticProgress({
  required Widget child,
  required String label,
  double? value,
}) {
  return Semantics(
    label: label,
    value: value != null ? '${(value * 100).round()}%' : 'Indeterminado',
    progressIndicator: true,
    child: child,
  );
}

/// Switch/toggle semantics
Widget semanticSwitch({
  required Widget child,
  required String label,
  required bool value,
  String? onLabel,
  String? offLabel,
  ValueChanged<bool>? onChanged,
}) {
  return Semantics(
    label: label,
    value: value ? (onLabel ?? 'Activado') : (offLabel ?? 'Desactivado'),
    toggable: true,
    checked: value,
    onToggle: onChanged,
    child: child,
  );
}

/// Checkbox semantics
Widget semanticCheckbox({
  required Widget child,
  required String label,
  required bool value,
  String? checkedLabel,
  String? uncheckedLabel,
  ValueChanged<bool>? onChanged,
}) {
  return Semantics(
    label: label,
    value: value ? (checkedLabel ?? 'Marcado') : (uncheckedLabel ?? 'Sin marcar'),
    checked: value,
    onTap: onChanged != null ? () => onChanged(!value) : null,
    child: child,
  );
}

/// Modal/dialog semantics
Widget semanticDialog({
  required Widget child,
  required String title,
  String? description,
}) {
  return Semantics(
    scopesRoute: true,
    label: title,
    hint: description,
    child: child,
  );
}

/// Bottom sheet semantics
Widget semanticBottomSheet({
  required Widget child,
  required String label,
  bool isDismissible = true,
}) {
  return Semantics(
    label: label,
    scopesRoute: true,
    explicitChildNodes: true,
    child: child,
  );
}

/// Error state semantics
Widget semanticError({
  required Widget child,
  required String message,
  String? actionLabel,
  VoidCallback? onAction,
}) {
  return Semantics(
    label: 'Error: $message',
    liveRegion: true,
    explicitChildNodes: true,
    button: actionLabel != null && onAction != null,
    onTap: actionLabel != null && onAction != null ? onAction : null,
    child: child,
  );
}

/// Success state semantics
Widget semanticSuccess({
  required Widget child,
  required String message,
}) {
  return Semantics(
    label: 'Éxito: $message',
    liveRegion: true,
    child: child,
  );
}

/// Loading state semantics
Widget semanticLoading({
  required Widget child,
  required String message,
  double? progress,
}) {
  return Semantics(
    label: 'Cargando: $message',
    value: progress != null ? '${(progress * 100).round()}%' : 'Indeterminado',
    progressIndicator: true,
    child: child,
  );
}

/// Helper to add semantics to any widget with common patterns
extension SemanticsExtension on Widget {
  /// Add button semantics
  Widget withButtonSemantics({
    required String label,
    String? hint,
    bool enabled = true,
    VoidCallback? onTap,
  }) {
    return semanticButton(
      child: this,
      label: label,
      hint: hint,
      enabled: enabled,
      onTap: onTap,
    );
  }

  /// Add text field semantics
  Widget withTextFieldSemantics({
    required String label,
    String? hint,
    String? errorText,
    bool readOnly = false,
  }) {
    return semanticTextField(
      child: this,
      label: label,
      hint: hint,
      errorText: errorText,
      readOnly: readOnly,
    );
  }

  /// Add card semantics
  Widget withCardSemantics({
    required String heading,
    String? description,
    bool isSelected = false,
    VoidCallback? onTap,
  }) {
    return semanticCard(
      child: this,
      heading: heading,
      description: description,
      isSelected: isSelected,
      onTap: onTap,
    );
  }

  /// Add live region for announcements
  Widget withLiveRegion({
    required String message,
    LiveRegionAssertiveness assertiveness = LiveRegionAssertiveness.polite,
  }) {
    return liveRegion(
      child: this,
      message: message,
      assertiveness: assertiveness,
    );
  }
}

EOF
cat /c/Users/Compu\ casa/glowapp-firebase/packages/glow_core/lib/src/accessibility/semantics_helpers.dart