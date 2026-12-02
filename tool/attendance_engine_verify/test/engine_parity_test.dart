import 'dart:convert';
import 'dart:io';

import 'package:collection/collection.dart';
import 'package:test/test.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

// The verifier lives under tool/ but exercises the application package.
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/engine.dart';
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/time.dart';

void main() {
  tzdata.initializeTimeZones();

  final scenarios = jsonDecode(File('../../contracts/attendance/v1/scenarios.json').readAsStringSync()) as Map<String, dynamic>;
  final expected = jsonDecode(File('../../contracts/attendance/v1/expected.json').readAsStringSync()) as Map<String, dynamic>;
  final policy = policyFromJson(scenarios['policy'] as Map<String, dynamic>);

  test('contract metadata matches the TypeScript engine', () {
    expect(scenarios['contractVersion'], 'hadir.attendance.v1');
    expect(scenarios['engineVersion'], 'enterprise-attendance-1.0.0');
    expect(expected['contractVersion'], scenarios['contractVersion']);
  });

  for (final scenario in scenarios['scenarios'] as List) {
    final map = scenario as Map<String, dynamic>;
    final name = map['name'] as String;
    test('parity: $name', () {
      final run = runScenario(map, policy);
      expect(
        const DeepCollectionEquality().equals(run.toJson(), expected['scenarios'][name]),
        isTrue,
        reason: 'Dart and TypeScript engines disagree for $name\nDart: ${jsonEncode(run.toJson())}',
      );
    });
  }

  test('DST gap resolves forward', () {
    final resolved = localDateTimeToInstant('2026-03-08', '02:30', tz.getLocation('America/New_York'));
    expect(resolved.resolution, 'nonexistent');
    expect(resolved.instant.toUtc().toIso8601String(), '2026-03-08T07:30:00.000Z');
  });

  test('DST overlap resolves to the earlier instant', () {
    final resolved = localDateTimeToInstant('2026-11-01', '01:30', tz.getLocation('America/New_York'));
    expect(resolved.resolution, 'ambiguous');
    expect(resolved.instant.toUtc().toIso8601String(), '2026-11-01T05:30:00.000Z');
  });

  test('Damascus keeps UTC+3', () {
    expect(zoneOffsetMs(DateTime.utc(2026, 7, 1, 12), tz.getLocation('Asia/Damascus')), 3 * 60 * 60 * 1000);
  });
}
