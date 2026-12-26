import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('feature parity matrix contains every shared product capability', () {
    final matrix = File('docs/FEATURE-PARITY-MATRIX.md').readAsStringSync();
    const required = <String>[
      'تسجيل الدخول والجلسات',
      'الحضور والانصراف',
      'GPS وQR',
      'المناوبات اليومية',
      'الموظفون',
      'بطاقة الموظف الرقمية',
      'الطلبات',
      'الإجازات',
      'الإشعارات',
      'التقارير',
      'الأرشيف',
      'الإعدادات',
      'إعادة الضبط',
      'الصلاحيات',
      'التحديثات',
      'العمل دون اتصال',
    ];
    for (final feature in required) {
      expect(matrix, contains('| $feature |'));
    }
    expect(matrix, contains('main'));
    expect(matrix, contains('flutter-mobile-app'));
  });
}
