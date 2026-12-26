import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:hadir/core/hadir_brand.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('HadirBrand theme parity', () {
    test('shared controls match the website 40px minimum height', () {
      expect(HadirBrand.controlHeight, 40.0);
    });

    test('light theme exposes readable light surfaces and controls', () {
      final theme = HadirBrand.theme(brightness: Brightness.light, loadRemoteFonts: false);

      expect(theme.brightness, Brightness.light);
      expect(theme.scaffoldBackgroundColor, HadirBrand.lightBackground);
      expect(theme.colorScheme.surface, HadirBrand.lightCard);
      expect(theme.colorScheme.onSurface, HadirBrand.lightText);
      expect(theme.appBarTheme.foregroundColor, HadirBrand.lightText);
      expect(theme.cardTheme.color, isNot(HadirBrand.darkCard));
      expect(theme.inputDecorationTheme.fillColor, isNot(HadirBrand.darkInput));
    });

    test('dark theme exposes readable dark surfaces and controls', () {
      final theme = HadirBrand.theme(brightness: Brightness.dark, loadRemoteFonts: false);

      expect(theme.brightness, Brightness.dark);
      expect(theme.scaffoldBackgroundColor, HadirBrand.darkBackground);
      expect(theme.colorScheme.surface, HadirBrand.darkCard);
      expect(theme.colorScheme.onSurface, HadirBrand.darkText);
      expect(theme.appBarTheme.foregroundColor, HadirBrand.darkText);
      expect(theme.cardTheme.color, isNot(HadirBrand.lightCard));
      expect(theme.inputDecorationTheme.fillColor, isNot(HadirBrand.lightPanel));
    });

    test('status colors remain distinct across both appearances', () {
      expect(HadirBrand.lightStatusPresent, isNot(HadirBrand.lightStatusAbsent));
      expect(HadirBrand.darkStatusPresent, isNot(HadirBrand.darkStatusAbsent));
      expect(HadirBrand.lightStatusLate, isNot(HadirBrand.lightStatusLeave));
      expect(HadirBrand.darkStatusLate, isNot(HadirBrand.darkStatusLeave));
    });

    test('both themes define accessible foreground and background pairs', () {
      for (final brightness in Brightness.values) {
        final theme = HadirBrand.theme(brightness: brightness, loadRemoteFonts: false);
        final scheme = theme.colorScheme;

        expect(
          ThemeData.estimateBrightnessForColor(scheme.surface),
          brightness,
        );
        expect(scheme.onSurface, isNot(scheme.surface));
        expect(scheme.primary, isNot(scheme.surface));
        expect(theme.textTheme.bodyMedium?.color, scheme.onSurface);
      }
    });
  });
}
