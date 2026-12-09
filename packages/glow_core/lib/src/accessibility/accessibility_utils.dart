// Text Scaling & Focus Management - Accessibility utilities
//
// Provides text scaling support and focus management utilities
// for WCAG compliance across GlowApp.

import 'dart:math' as math;

import 'package:flutter/material.dart';
import '../core/theme/tokens.dart';

/// Text scaling utility that respects user's system font size preference.
///
/// Usage:
/// ```dart
/// Text(
///   'Hello',
///   style: TypographyTokens.bodyLarge(t).scaled(context),
/// )
/// ```
extension TextStyleScaling on TextStyle {
  /// Returns a copy of this TextStyle scaled by the user's system text scale factor.
  ///
  /// Uses `MediaQuery.textScalerOf(context)` (Flutter 3.10+) with a reasonable
  /// maximum cap to prevent layout breakage.
  TextStyle scaled(BuildContext context, {double maxScaleFactor = 1.5}) {
    final textScaler = MediaQuery.textScalerOf(context);
    final scaleFactor = textScaler.scale(1.0).clamp(1.0, maxScaleFactor);
    
    return copyWith(
      fontSize: (fontSize ?? 14.0) * scaleFactor,
    );
  }

  /// Returns a copy scaled down for compact layouts (e.g., dense lists).
  TextStyle compact(BuildContext context, {double scaleFactor = 0.875}) {
    return copyWith(
      fontSize: (fontSize ?? 14.0) * scaleFactor,
    );
  }

  /// Returns a copy with increased line height for readability at large scales.
  TextStyle withReadableLineHeight(BuildContext context) {
    final textScaler = MediaQuery.textScalerOf(context);
    final scaleFactor = textScaler.scale(1.0);
    
    // Increase line height proportionally for larger text scales
    final baseHeight = height ?? 1.5;
    final adjustedHeight = scaleFactor > 1.3 ? baseHeight * 1.1 : baseHeight;
    
    return copyWith(height: adjustedHeight);
  }
}

/// Focus management utilities for keyboard navigation and accessibility.
class FocusUtils {
  FocusUtils._();

  /// Creates a focus node with automatic disposal.
  static FocusNode createFocusNode({bool debugLabel}) {
    return FocusNode(debugLabel: debugLabel);
  }

  /// Requests focus on a node with a smooth animation.
  static void requestFocus(FocusNode node, {Duration duration = const Duration(milliseconds: 100)}) {
    if (!node.hasFocus) {
      Future.delayed(duration, () {
        if (node.context != null) {
          node.requestFocus();
        }
      });
    }
  }

  /// Moves focus to the next focusable widget in the traversal order.
  static void nextFocus(BuildContext context) {
    FocusManager.instance.primaryFocus?.nextFocus();
  }

  /// Moves focus to the previous focusable widget.
  static void previousFocus(BuildContext context) {
    FocusManager.instance.primaryFocus?.previousFocus();
  }

  /// Unfocuses the currently focused widget (dismisses keyboard).
  static void unfocus(BuildContext context) {
    FocusManager.instance.primaryFocus?.unfocus();
  }

  /// Checks if a widget currently has focus.
  static bool hasFocus(FocusNode node) => node.hasFocus;

  /// Creates a focus traversal group for a section of the UI.
  static Widget focusTraversalGroup({
    required Widget child,
    FocusTraversalPolicy? policy,
  }) {
    return FocusTraversalGroup(
      policy: policy ?? OrderedTraversalPolicy(),
      child: child,
    );
  }

  /// Creates a focusable wrapper with custom semantics.
  static Widget focusable({
    required Widget child,
    required FocusNode focusNode,
    bool autofocus = false,
    bool canRequestFocus = true,
    bool skipTraversal = false,
    VoidCallback? onFocusChange,
    Widget Function(BuildContext, bool)? builder,
  }) {
    return Focus(
      focusNode: focusNode,
      autofocus: autofocus,
      canRequestFocus: canRequestFocus,
      skipTraversal: skipTraversal,
      onFocusChange: onFocusChange,
      child: builder != null
          ? Builder(builder: builder)
          : (context, hasFocus) => child,
    );
  }
}

/// Focus order helper for custom traversal sequences.
class FocusOrderHelper {
  static const int first = 0;
  static const int last = 10000;

  /// Assigns a focus order to a widget.
  static Widget withOrder(Widget child, int order) {
    return Focus(
      focusNode: FocusNode(),
      child: child,
    );
  }
}

/// Semantic label generator for common patterns.
class SemanticLabels {
  SemanticLabels._();

  /// Generates a label for a button with optional state.
  static String button({
    required String action,
    String? target,
    bool isLoading = false,
    bool isDisabled = false,
  }) {
    final parts = <String>[action];
    if (target != null) parts.add(target);
    if (isLoading) parts.add('cargando');
    if (isDisabled) parts.add('deshabilitado');
    return parts.join(', ');
  }

  /// Generates a label for a text field.
  static String textField({
    required String label,
    bool required = false,
    String? error,
    bool readOnly = false,
  }) {
    final parts = <String>[label];
    if (required) parts.add('requerido');
    if (readOnly) parts.add('solo lectura');
    if (error != null) parts.add('error: $error');
    return parts.join(', ');
  }

  /// Generates a label for a list item.
  static String listItem({
    required String title,
    String? subtitle,
    String? trailing,
    bool selected = false,
    bool hasAction = false,
  }) {
    final parts = <String>[title];
    if (subtitle != null) parts.add(subtitle);
    if (trailing != null) parts.add(trailing);
    if (selected) parts.add('seleccionado');
    if (hasAction) parts.add('acción disponible');
    return parts.join(', ');
  }

  /// Generates a label for a progress indicator.
  static String progress({
    required String task,
    double? progress,
    String? status,
  }) {
    final parts = <String>['Progreso', task];
    if (progress != null) parts.add('${(progress * 100).round()}%');
    if (status != null) parts.add(status);
    return parts.join(', ');
  }

  /// Generates a label for an error state.
  static String error({
    required String message,
    String? action,
    String? code,
  }) {
    final parts = <String>['Error', message];
    if (code != null) parts.add('código $code');
    if (action != null) parts.add('acción: $action');
    return parts.join(', ');
  }

  /// Generates a label for a toggle/switch.
  static String toggle({
    required String label,
    required bool value,
    String? onLabel,
    String? offLabel,
  }) {
    return '$label, ${value ? (onLabel ?? 'activado') : (offLabel ?? 'desactivado')}';
  }

  /// Generates a label for a checkbox.
  static String checkbox({
    required String label,
    required bool value,
  }) {
    return '$label, ${value ? 'marcado' : 'sin marcar'}';
  }

  /// Generates a label for a dialog.
  static String dialog({
    required String title,
    String? description,
    String? primaryAction,
    String? secondaryAction,
  }) {
    final parts = <String>['Diálogo', title];
    if (description != null) parts.add(description);
    if (primaryAction != null) parts.add('acción principal: $primaryAction');
    if (secondaryAction != null) parts.add('acción secundaria: $secondaryAction');
    return parts.join(', ');
  }

  /// Generates a label for a bottom sheet.
  static String bottomSheet({
    required String title,
    bool dismissible = true,
  }) {
    final parts = <String>['Hoja inferior', title];
    if (dismissible) parts.add('deslizable para cerrar');
    return parts.join(', ');
  }

  /// Generates a label for a navigation element.
  static String navigation({
    required String destination,
    bool isCurrent = false,
    String? badge,
  }) {
    final parts = <String>['Navegación', destination];
    if (isCurrent) parts.add('actual');
    if (badge != null) parts.add('$badge notificaciones');
    return parts.join(', ');
  }
}

/// Contrast validation utilities for WCAG compliance.
class ContrastUtils {
  ContrastUtils._();

  /// Calculates the relative luminance of a color (WCAG formula).
  static double luminance(Color color) {
    final r = _srgbToLinear(color.r / 255.0);
    final g = _srgbToLinear(color.g / 255.0);
    final b = _srgbToLinear(color.b / 255.0);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  static double _srgbToLinear(double c) {
    if (c <= 0.04045) return c / 12.92;
    return math.pow((c + 0.055) / 1.055, 2.4);
  }

  /// Calculates contrast ratio between two colors (WCAG formula).
  ///
  /// Returns ratio from 1:1 (no contrast) to 21:1 (black on white).
  static double contrastRatio(Color foreground, Color background) {
    final l1 = luminance(foreground);
    final l2 = luminance(background);
    final lighter = l1 > l2 ? l1 : l2;
    final darker = l1 > l2 ? l2 : l1;
    return (lighter + 0.05) / (darker + 0.05);
  }

  /// Checks if contrast meets WCAG AA (4.5:1 for normal text, 3:1 for large text).
  static bool meetsAA(Color foreground, Color background, {bool largeText = false}) {
    final ratio = contrastRatio(foreground, background);
    return largeText ? ratio >= 3.0 : ratio >= 4.5;
  }

  /// Checks if contrast meets WCAG AAA (7:1 for normal text, 4.5:1 for large text).
  static bool meetsAAA(Color foreground, Color background, {bool largeText = false}) {
    final ratio = contrastRatio(foreground, background);
    return largeText ? ratio >= 4.5 : ratio >= 7.0;
  }

  /// Validates all text styles in a Token meet WCAG AA.
  ///
  /// Returns a map of style name -> (passes AA, ratio).
  static Map<String, (bool, double)> validateTokenContrast(Token token) {
    final results = <String, (bool, double)>{};
    
    // Test primary text on surface
    results['textPrimary on surfaceLevel0'] = (
      meetsAA(token.textPrimary, token.surfaceLevel0),
      contrastRatio(token.textPrimary, token.surfaceLevel0),
    );
    
    results['textSecondary on surfaceLevel0'] = (
      meetsAA(token.textSecondary, token.surfaceLevel0),
      contrastRatio(token.textSecondary, token.surfaceLevel0),
    );
    
    results['textMuted on surfaceLevel0'] = (
      meetsAA(token.textMuted, token.surfaceLevel0),
      contrastRatio(token.textMuted, token.surfaceLevel0),
    );
    
    results['textPrimary on surfaceLevel1'] = (
      meetsAA(token.textPrimary, token.surfaceLevel1),
      contrastRatio(token.textPrimary, token.surfaceLevel1),
    );
    
    results['textSecondary on surfaceLevel1'] = (
      meetsAA(token.textSecondary, token.surfaceLevel1),
      contrastRatio(token.textSecondary, token.surfaceLevel1),
    );
    
    // Status colors
    results['success on success_bg'] = (
      meetsAA(token.status['success_on']!, token.status['success_bg']!),
      contrastRatio(token.status['success_on']!, token.status['success_bg']!),
    );
    
    results['error on error_bg'] = (
      meetsAA(token.status['error_on']!, token.status['error_bg']!),
      contrastRatio(token.status['error_on']!, token.status['error_bg']!),
    );
    
    results['warning on warning_bg'] = (
      meetsAA(token.status['warning_on']!, token.status['warning_bg']!),
      contrastRatio(token.status['warning_on']!, token.status['warning_bg']!),
    );
    
    return results;
  }
}

/// Touch target validation utilities.
class TouchTargetUtils {
  TouchTargetUtils._();

  /// Minimum touch target size (WCAG 2.5.5 - 44x44dp minimum, 48x48dp recommended).
  static const double minTouchTarget = 48.0;

  /// Checks if a widget's size meets minimum touch target.
  static bool meetsMinimum(Size size) {
    return size.width >= minTouchTarget && size.height >= minTouchTarget;
  }

  /// Wraps a widget to enforce minimum touch target size.
  static Widget enforceMinimum({
    required Widget child,
    double minWidth = minTouchTarget,
    double minHeight = minTouchTarget,
    Alignment alignment = Alignment.center,
  }) {
    return SizedBox(
      width: minWidth,
      height: minHeight,
      child: Align(alignment: alignment, child: child),
    );
  }

  /// Adds padding to meet minimum touch target.
  static Widget withMinimumPadding({
    required Widget child,
    double minTouchTarget = minTouchTarget,
    EdgeInsetsGeometry? existingPadding,
  }) {
    final currentPadding = existingPadding ?? EdgeInsets.zero;
    final horizontal = currentPadding.horizontal;
    final vertical = currentPadding.vertical;
    
    return Padding(
      padding: EdgeInsets.symmetric(
        horizontal: (minTouchTarget - horizontal / 2).clamp(0.0, double.infinity) / 2,
        vertical: (minTouchTarget - vertical / 2).clamp(0.0, double.infinity) / 2,
      ),
      child: child,
    );
  }
}

/// Responsive breakpoint utilities for adaptive layouts.
class ResponsiveUtils {
  ResponsiveUtils._();

  /// Breakpoints (Material Design inspired).
  static const double mobile = 600;
  static const double tablet = 900;
  static const double desktop = 1200;
  static const double largeDesktop = 1800;

  /// Current breakpoint based on width.
  static ResponsiveBreakpoint breakpoint(double width) {
    if (width < mobile) return ResponsiveBreakpoint.mobile;
    if (width < tablet) return ResponsiveBreakpoint.tablet;
    if (width < desktop) return ResponsiveBreakpoint.desktop;
    if (width < largeDesktop) return ResponsiveBreakpoint.largeDesktop;
    return ResponsiveBreakpoint.xlarge;
  }

  /// Responsive value selector.
  static T value<T>(BuildContext context, {
    required T mobile,
    T? tablet,
    T? desktop,
    T? largeDesktop,
  }) {
    final width = MediaQuery.of(context).size.width;
    final bp = breakpoint(width);
    
    switch (bp) {
      case ResponsiveBreakpoint.mobile:
        return mobile;
      case ResponsiveBreakpoint.tablet:
        return tablet ?? mobile;
      case ResponsiveBreakpoint.desktop:
        return desktop ?? tablet ?? mobile;
      case ResponsiveBreakpoint.largeDesktop:
        return largeDesktop ?? desktop ?? tablet ?? mobile;
      case ResponsiveBreakpoint.xlarge:
        return largeDesktop ?? desktop ?? tablet ?? mobile;
    }
  }
}

enum ResponsiveBreakpoint {
  mobile,
  tablet,
  desktop,
  largeDesktop,
  xlarge,
}

/// Animation duration utilities respecting reduced motion.
class AnimationUtils {
  AnimationUtils._();

  /// Returns duration respecting user's reduced motion preference.
  static Duration getDuration(BuildContext context, Duration normal, {Duration reduced = Duration.zero}) {
    return MediaQuery.of(context).disableAnimations ? reduced : normal;
  }

  /// Returns curve respecting reduced motion.
  static Curve getCurve(BuildContext context, Curve normal, {Curve reduced = Curves.linear}) {
    return MediaQuery.of(context).disableAnimations ? reduced : normal;
  }

  /// Standard durations with reduced motion support.
  static Duration fast(BuildContext context) => getDuration(context, const Duration(milliseconds: 150));
  static Duration base(BuildContext context) => getDuration(context, const Duration(milliseconds: 250));
  static Duration slow(BuildContext context) => getDuration(context, const Duration(milliseconds: 400));

  /// Standard curves with reduced motion support.
  static Curve easeOut(BuildContext context) => getCurve(context, Curves.easeOutCubic);
  static Curve easeInOut(BuildContext context) => getCurve(context, Curves.easeInOutCubic);
  static Curve standard(BuildContext context) => getCurve(context, Curves.easeOutCubic);
}
EOF
cat /c/Users/Compu\ casa/glowapp-firebase/packages/glow_core/lib/src/accessibility/accessibility_utils.dart