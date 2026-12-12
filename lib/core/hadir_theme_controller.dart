import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Keeps the app theme choice persistent without changing authentication data.
/// The value is intentionally limited to light, dark, or system.
class HadirThemeController extends ChangeNotifier {
  HadirThemeController._();

  static final HadirThemeController instance = HadirThemeController._();

  static const _storageKey = 'hadir_theme_mode';
  static const _storage = FlutterSecureStorage();

  // The reference web app defaults to the system theme. This keeps the Flutter
  // app aligned with the reference screenshots instead of forcing dark mode.
  ThemeMode _mode = ThemeMode.system;
  bool _loaded = false;

  ThemeMode get mode => _mode;
  bool get loaded => _loaded;

  Future<void> load() async {
    String? saved;
    try {
      saved = await _storage.read(key: _storageKey);
    } on PlatformException catch (error) {
      final message = '${error.code} ${error.message ?? ''}'.toLowerCase();
      final corrupted = message.contains('badpadding') ||
          message.contains('bad decrypt') ||
          message.contains('bad_decrypt') ||
          message.contains('invalidkey') ||
          message.contains('key permanently invalidated') ||
          message.contains('keystore');
      if (!corrupted) rethrow;

      // Theme preferences are optional. Do not clear secure storage here:
      // that store also contains authentication tokens and device identity.
      // The session layer owns recovery of corrupted session storage.
      saved = null;
    }
    if (saved == 'light') {
      _mode = ThemeMode.light;
    } else if (saved == 'dark') {
      _mode = ThemeMode.dark;
    } else {
      _mode = ThemeMode.system;
    }
    _loaded = true;
    notifyListeners();
  }

  Future<void> setMode(ThemeMode mode) async {
    if (_mode == mode && _loaded) return;
    _mode = mode;
    _loaded = true;
    notifyListeners();
    await _storage.write(key: _storageKey, value: _valueFor(mode));
  }

  String _valueFor(ThemeMode mode) {
    switch (mode) {
      case ThemeMode.light:
        return 'light';
      case ThemeMode.dark:
        return 'dark';
      case ThemeMode.system:
        return 'system';
    }
  }
}
