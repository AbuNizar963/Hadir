import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hadir/features/administration/attendance_report_presentation.dart';

void main() {
  group('attendance report presentation', () {
    testWidgets('uses report semantic accents with light and dark contrast', (
      tester,
    ) async {
      Future<(Color, Color)> readColours(ThemeData theme) async {
        late Color present;
        late Color lateArrival;

        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            darkTheme: theme,
            themeMode: theme.brightness == Brightness.dark
                ? ThemeMode.dark
                : ThemeMode.light,
            home: Builder(
              builder: (context) {
                present = attendanceReportStatusColor(
                  context,
                  <String, dynamic>{'status': 'PRESENT'},
                );
                lateArrival = attendanceReportStatusColor(
                  context,
                  <String, dynamic>{'status': 'LATE'},
                );
                return const SizedBox.shrink();
              },
            ),
          ),
        );

        return (present, lateArrival);
      }

      final light = await readColours(ThemeData.light());
      expect(light.$1, const Color(0xFF166534));
      expect(light.$2, const Color(0xFF92400E));
      expect(light.$1, isNot(light.$2));

      final dark = await readColours(ThemeData.dark());
      expect(dark.$1, const Color(0xFF86EFAC));
      expect(dark.$2, const Color(0xFFFCD34D));
      expect(dark.$1, isNot(dark.$2));
      expect(dark.$1, isNot(light.$1));
      expect(dark.$2, isNot(light.$2));
    });

    testWidgets('falls back to the active theme for unknown report statuses', (
      tester,
    ) async {
      late Color fallback;

      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark(),
          darkTheme: ThemeData.dark(),
          themeMode: ThemeMode.dark,
          home: Builder(
            builder: (context) {
              fallback = attendanceReportStatusColor(context, <String, dynamic>{
                'status': 'UNRECOGNIZED',
              });
              return const SizedBox.shrink();
            },
          ),
        ),
      );

      expect(fallback, ThemeData.dark().colorScheme.onSurfaceVariant);
    });

    test('treats a missing checkout as its own report status', () {
      final row = <String, dynamic>{
        'status': 'PRESENT',
        'exceptionCode': 'MISSING_CHECKOUT',
      };

      expect(attendanceReportStatus(row), 'MISSING_CHECKOUT');
      expect(attendanceReportStatusLabel(row), 'انصراف معلق');
      expect(attendanceReportNote(row), 'انصراف معلق');
    });

    test('keeps legacy OPEN rows compatible with the canonical exception', () {
      final row = <String, dynamic>{'status': 'OPEN'};

      expect(attendanceReportStatus(row), 'MISSING_CHECKOUT');
      expect(attendanceReportStatusLabel(row), 'انصراف معلق');
    });

    test('preserves canonical statuses and escaped-attendance wording', () {
      expect(
        attendanceReportStatusLabel(<String, dynamic>{'status': 'LATE'}),
        'متأخر',
      );
      expect(
        attendanceReportNote(<String, dynamic>{'status': 'ESCAPED'}),
        'هرب من العمل',
      );
    });

    test('maps attendance sources to the same labels as the web report', () {
      expect(attendanceReportSourceLabel('AUTOMATIC_VIP'), 'تلقائي VIP');
      expect(attendanceReportSourceLabel('AUTOMATIC'), 'تلقائي');
      expect(attendanceReportSourceLabel('MANUAL_OWNER'), 'إداري');
      expect(attendanceReportSourceLabel('MANUAL_EMPLOYEE'), 'الموظف');
      expect(attendanceReportSourceLabel('MIXED'), 'مختلط');
      expect(attendanceReportSourceLabel('UNKNOWN'), 'غير محدد');
    });

    test('uses the web exception description in absence exports', () {
      expect(
        attendanceReportExceptionLabel(<String, dynamic>{
          'status': 'ABSENT',
          'exceptionCode': 'ABSENT_NO_APPROVED_REASON',
        }),
        'غياب دون عذر معتمد',
      );
      expect(
        attendanceReportExceptionLabel(<String, dynamic>{'status': 'ESCAPED'}),
        'هرب من العمل',
      );
    });

    test('does not invent an exception note when no exception exists', () {
      expect(attendanceReportNote(<String, dynamic>{'status': 'PRESENT'}), '—');
    });
  });
}
