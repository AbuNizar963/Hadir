/// Time-zone primitives mirrored from backend/src/enterprise/time.ts.
library;

import 'package:timezone/timezone.dart' as tz;

const int minuteMs = 60000;
const int dayMs = 86400000;

class LocalParts {
  const LocalParts(this.year, this.month, this.day, this.hour, this.minute, this.second, this.weekday);
  final int year;
  final int month;
  final int day;
  final int hour;
  final int minute;
  final int second;
  final int weekday;
}

class LocalInstant {
  const LocalInstant(this.instant, this.resolution, this.alternatives);
  final DateTime instant;
  final String resolution;
  final List<DateTime> alternatives;
}

LocalParts partsInZone(DateTime instant, tz.Location location) {
  final local = tz.TZDateTime.from(instant.toUtc(), location);
  return LocalParts(local.year, local.month, local.day, local.hour, local.minute, local.second, local.weekday % 7);
}

int zoneOffsetMs(DateTime instant, tz.Location location) =>
    tz.TZDateTime.from(instant.toUtc(), location).timeZoneOffset.inMilliseconds;

String twoDigits(int value) => value.toString().padLeft(2, '0');

String dayKey(DateTime instant, tz.Location location) {
  final parts = partsInZone(instant, location);
  return '${parts.year.toString().padLeft(4, '0')}-${twoDigits(parts.month)}-${twoDigits(parts.day)}';
}

String formatDateKey(int year, int month, int day) =>
    '${year.toString().padLeft(4, '0')}-${twoDigits(month)}-${twoDigits(day)}';

bool isDateKey(String value) {
  final match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(value);
  if (match == null) return false;
  final year = int.parse(match.group(1)!);
  final month = int.parse(match.group(2)!);
  final day = int.parse(match.group(3)!);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  final parsed = DateTime.utc(year, month, day);
  return parsed.year == year && parsed.month == month && parsed.day == day;
}

int dayNumber(String date) => DateTime.utc(int.parse(date.substring(0, 4)), int.parse(date.substring(5, 7)), int.parse(date.substring(8, 10))).millisecondsSinceEpoch ~/ dayMs;

String addDays(String date, int days) => DateTime.fromMillisecondsSinceEpoch((dayNumber(date) + days) * dayMs, isUtc: true).toIso8601String().substring(0, 10);

int daysBetween(String from, String to) => dayNumber(to) - dayNumber(from);

int weekdayOf(String date) => DateTime.fromMillisecondsSinceEpoch(dayNumber(date) * dayMs, isUtc: true).weekday % 7;

class TimeOfDayParts {
  const TimeOfDayParts(this.hour, this.minute);
  final int hour;
  final int minute;
}

TimeOfDayParts parseTimeOfDay(String? value, [String fallback = '00:00']) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch((value ?? '').trim());
  final source = match ?? RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch(fallback)!;
  final hour = int.parse(source.group(1)!);
  final minute = int.parse(source.group(2)!);
  return TimeOfDayParts(hour.clamp(0, 23), minute.clamp(0, 59));
}

/// Resolve a local wall-clock value. Ambiguous times use the earlier instant;
/// nonexistent times move forward by the DST gap.
LocalInstant localDateTimeToInstant(String date, String time, tz.Location location) {
  final parts = parseTimeOfDay(time);
  final wall = DateTime.utc(
    int.parse(date.substring(0, 4)),
    int.parse(date.substring(5, 7)),
    int.parse(date.substring(8, 10)),
    parts.hour,
    parts.minute,
  ).millisecondsSinceEpoch;
  final offsets = <int>{};
  for (final deltaDays in const [-7, -2, -1, 0, 1, 2, 7]) {
    offsets.add(zoneOffsetMs(DateTime.fromMillisecondsSinceEpoch(wall + deltaDays * dayMs, isUtc: true), location));
  }
  final candidates = offsets.map((offset) => DateTime.fromMillisecondsSinceEpoch(wall - offset, isUtc: true)).toList()..sort((a, b) => a.compareTo(b));
  final exact = candidates.where((candidate) {
    final local = partsInZone(candidate, location);
    return DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch == wall;
  }).toList();
  if (exact.length == 1) return LocalInstant(exact.first, 'exact', exact);
  if (exact.length > 1) return LocalInstant(exact.first, 'ambiguous', exact);
  final forward = candidates
      .map((candidate) {
        final local = partsInZone(candidate, location);
        return (candidate: candidate, wall: DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch);
      })
      .where((item) => item.wall > wall)
      .toList()
    ..sort((a, b) => a.wall != b.wall ? a.wall.compareTo(b.wall) : a.candidate.compareTo(b.candidate));
  return LocalInstant(forward.isEmpty ? DateTime.fromMillisecondsSinceEpoch(wall, isUtc: true) : forward.first.candidate, 'nonexistent', forward.map((item) => item.candidate).toList());
}

DateTime startOfLocalDay(String date, tz.Location location) => localDateTimeToInstant(date, '00:00', location).instant;

DateTime endOfLocalDay(String date, tz.Location location) => startOfLocalDay(addDays(date, 1), location);

int minutesBetween(DateTime from, DateTime to) => (to.millisecondsSinceEpoch - from.millisecondsSinceEpoch) ~/ minuteMs;

int overlapMinutes(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) {
  final start = aStart.isAfter(bStart) ? aStart : bStart;
  final end = aEnd.isBefore(bEnd) ? aEnd : bEnd;
  return end.isAfter(start) ? end.difference(start).inMinutes : 0;
}

String localTimeLabel(DateTime instant, tz.Location location) {
  final parts = partsInZone(instant, location);
  return '${twoDigits(parts.hour)}:${twoDigits(parts.minute)}';
}

int nightMinutes(DateTime start, DateTime end, tz.Location location, String windowStart, String windowEnd) {
  if (!end.isAfter(start)) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    final nightStart = localDateTimeToInstant(cursor, windowStart, location).instant;
    final nightEnd = localDateTimeToInstant(addDays(cursor, 1), windowEnd, location).instant;
    total += overlapMinutes(start, end, nightStart, nightEnd);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int holidayMinutes(DateTime start, DateTime end, tz.Location location, Set<String> holidayDates) {
  if (!end.isAfter(start) || holidayDates.isEmpty) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    if (holidayDates.contains(cursor)) {
      total += overlapMinutes(start, end, startOfLocalDay(cursor, location), endOfLocalDay(cursor, location));
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int roundMinutes(int minutes, String mode, int step) {
  if (mode == 'NONE' || step <= 1) return minutes < 0 ? 0 : minutes;
  final rounded = (minutes / step).round() * step;
  return rounded < 0 ? 0 : rounded;
}
).hasMatch(value)) return false;
  final year = int.parse(value.substring(0, 4));
  final month = int.parse(value.substring(5, 7));
  final day = int.parse(value.substring(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  final parsed = DateTime.utc(year, month, day);
  return parsed.year == year && parsed.month == month && parsed.day == day;
}

int dayNumber(String date) => DateTime.utc(int.parse(date.substring(0, 4)), int.parse(date.substring(5, 7)), int.parse(date.substring(8, 10))).millisecondsSinceEpoch ~/ dayMs;

String addDays(String date, int days) => DateTime.fromMillisecondsSinceEpoch((dayNumber(date) + days) * dayMs, isUtc: true).toIso8601String().substring(0, 10);

int daysBetween(String from, String to) => dayNumber(to) - dayNumber(from);

int weekdayOf(String date) => DateTime.fromMillisecondsSinceEpoch(dayNumber(date) * dayMs, isUtc: true).weekday % 7;

class TimeOfDayParts {
  const TimeOfDayParts(this.hour, this.minute);
  final int hour;
  final int minute;
}

TimeOfDayParts parseTimeOfDay(String? value, [String fallback = '00:00']) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch((value ?? '').trim());
  final source = match ?? RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch(fallback)!;
  final hour = int.parse(source.group(1)!);
  final minute = int.parse(source.group(2)!);
  return TimeOfDayParts(hour.clamp(0, 23), minute.clamp(0, 59));
}

/// Resolve a local wall-clock value. Ambiguous times use the earlier instant;
/// nonexistent times move forward by the DST gap.
LocalInstant localDateTimeToInstant(String date, String time, tz.Location location) {
  final parts = parseTimeOfDay(time);
  final wall = DateTime.utc(
    int.parse(date.substring(0, 4)),
    int.parse(date.substring(5, 7)),
    int.parse(date.substring(8, 10)),
    parts.hour,
    parts.minute,
  ).millisecondsSinceEpoch;
  final offsets = <int>{};
  for (final deltaDays in const [-7, -2, -1, 0, 1, 2, 7]) {
    offsets.add(zoneOffsetMs(DateTime.fromMillisecondsSinceEpoch(wall + deltaDays * dayMs, isUtc: true), location));
  }
  final candidates = offsets.map((offset) => DateTime.fromMillisecondsSinceEpoch(wall - offset, isUtc: true)).toList()..sort((a, b) => a.compareTo(b));
  final exact = candidates.where((candidate) {
    final local = partsInZone(candidate, location);
    return DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch == wall;
  }).toList();
  if (exact.length == 1) return LocalInstant(exact.first, 'exact', exact);
  if (exact.length > 1) return LocalInstant(exact.first, 'ambiguous', exact);
  final forward = candidates
      .map((candidate) {
        final local = partsInZone(candidate, location);
        return (candidate: candidate, wall: DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch);
      })
      .where((item) => item.wall > wall)
      .toList()
    ..sort((a, b) => a.wall != b.wall ? a.wall.compareTo(b.wall) : a.candidate.compareTo(b.candidate));
  return LocalInstant(forward.isEmpty ? DateTime.fromMillisecondsSinceEpoch(wall, isUtc: true) : forward.first.candidate, 'nonexistent', forward.map((item) => item.candidate).toList());
}

DateTime startOfLocalDay(String date, tz.Location location) => localDateTimeToInstant(date, '00:00', location).instant;

DateTime endOfLocalDay(String date, tz.Location location) => startOfLocalDay(addDays(date, 1), location);

int minutesBetween(DateTime from, DateTime to) => (to.millisecondsSinceEpoch - from.millisecondsSinceEpoch) ~/ minuteMs;

int overlapMinutes(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) {
  final start = aStart.isAfter(bStart) ? aStart : bStart;
  final end = aEnd.isBefore(bEnd) ? aEnd : bEnd;
  return end.isAfter(start) ? end.difference(start).inMinutes : 0;
}

String localTimeLabel(DateTime instant, tz.Location location) {
  final parts = partsInZone(instant, location);
  return '${twoDigits(parts.hour)}:${twoDigits(parts.minute)}';
}

int nightMinutes(DateTime start, DateTime end, tz.Location location, String windowStart, String windowEnd) {
  if (!end.isAfter(start)) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    final nightStart = localDateTimeToInstant(cursor, windowStart, location).instant;
    final nightEnd = localDateTimeToInstant(addDays(cursor, 1), windowEnd, location).instant;
    total += overlapMinutes(start, end, nightStart, nightEnd);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int holidayMinutes(DateTime start, DateTime end, tz.Location location, Set<String> holidayDates) {
  if (!end.isAfter(start) || holidayDates.isEmpty) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    if (holidayDates.contains(cursor)) {
      total += overlapMinutes(start, end, startOfLocalDay(cursor, location), endOfLocalDay(cursor, location));
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int roundMinutes(int minutes, String mode, int step) {
  if (mode == 'NONE' || step <= 1) return minutes < 0 ? 0 : minutes;
  final rounded = (minutes / step).round() * step;
  return rounded < 0 ? 0 : rounded;
}
).firstMatch(value);
  if (match == null) return false;
  final year = int.parse(match.group(1)!);
  final month = int.parse(match.group(2)!);
  final day = int.parse(match.group(3)!);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  final parsed = DateTime.utc(year, month, day);
  return parsed.year == year && parsed.month == month && parsed.day == day;
}

int dayNumber(String date) => DateTime.utc(int.parse(date.substring(0, 4)), int.parse(date.substring(5, 7)), int.parse(date.substring(8, 10))).millisecondsSinceEpoch ~/ dayMs;

String addDays(String date, int days) => DateTime.fromMillisecondsSinceEpoch((dayNumber(date) + days) * dayMs, isUtc: true).toIso8601String().substring(0, 10);

int daysBetween(String from, String to) => dayNumber(to) - dayNumber(from);

int weekdayOf(String date) => DateTime.fromMillisecondsSinceEpoch(dayNumber(date) * dayMs, isUtc: true).weekday % 7;

class TimeOfDayParts {
  const TimeOfDayParts(this.hour, this.minute);
  final int hour;
  final int minute;
}

TimeOfDayParts parseTimeOfDay(String? value, [String fallback = '00:00']) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch((value ?? '').trim());
  final source = match ?? RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch(fallback)!;
  final hour = int.parse(source.group(1)!);
  final minute = int.parse(source.group(2)!);
  return TimeOfDayParts(hour.clamp(0, 23), minute.clamp(0, 59));
}

/// Resolve a local wall-clock value. Ambiguous times use the earlier instant;
/// nonexistent times move forward by the DST gap.
LocalInstant localDateTimeToInstant(String date, String time, tz.Location location) {
  final parts = parseTimeOfDay(time);
  final wall = DateTime.utc(
    int.parse(date.substring(0, 4)),
    int.parse(date.substring(5, 7)),
    int.parse(date.substring(8, 10)),
    parts.hour,
    parts.minute,
  ).millisecondsSinceEpoch;
  final offsets = <int>{};
  for (final deltaDays in const [-7, -2, -1, 0, 1, 2, 7]) {
    offsets.add(zoneOffsetMs(DateTime.fromMillisecondsSinceEpoch(wall + deltaDays * dayMs, isUtc: true), location));
  }
  final candidates = offsets.map((offset) => DateTime.fromMillisecondsSinceEpoch(wall - offset, isUtc: true)).toList()..sort((a, b) => a.compareTo(b));
  final exact = candidates.where((candidate) {
    final local = partsInZone(candidate, location);
    return DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch == wall;
  }).toList();
  if (exact.length == 1) return LocalInstant(exact.first, 'exact', exact);
  if (exact.length > 1) return LocalInstant(exact.first, 'ambiguous', exact);
  final forward = candidates
      .map((candidate) {
        final local = partsInZone(candidate, location);
        return (candidate: candidate, wall: DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch);
      })
      .where((item) => item.wall > wall)
      .toList()
    ..sort((a, b) => a.wall != b.wall ? a.wall.compareTo(b.wall) : a.candidate.compareTo(b.candidate));
  return LocalInstant(forward.isEmpty ? DateTime.fromMillisecondsSinceEpoch(wall, isUtc: true) : forward.first.candidate, 'nonexistent', forward.map((item) => item.candidate).toList());
}

DateTime startOfLocalDay(String date, tz.Location location) => localDateTimeToInstant(date, '00:00', location).instant;

DateTime endOfLocalDay(String date, tz.Location location) => startOfLocalDay(addDays(date, 1), location);

int minutesBetween(DateTime from, DateTime to) => (to.millisecondsSinceEpoch - from.millisecondsSinceEpoch) ~/ minuteMs;

int overlapMinutes(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) {
  final start = aStart.isAfter(bStart) ? aStart : bStart;
  final end = aEnd.isBefore(bEnd) ? aEnd : bEnd;
  return end.isAfter(start) ? end.difference(start).inMinutes : 0;
}

String localTimeLabel(DateTime instant, tz.Location location) {
  final parts = partsInZone(instant, location);
  return '${twoDigits(parts.hour)}:${twoDigits(parts.minute)}';
}

int nightMinutes(DateTime start, DateTime end, tz.Location location, String windowStart, String windowEnd) {
  if (!end.isAfter(start)) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    final nightStart = localDateTimeToInstant(cursor, windowStart, location).instant;
    final nightEnd = localDateTimeToInstant(addDays(cursor, 1), windowEnd, location).instant;
    total += overlapMinutes(start, end, nightStart, nightEnd);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int holidayMinutes(DateTime start, DateTime end, tz.Location location, Set<String> holidayDates) {
  if (!end.isAfter(start) || holidayDates.isEmpty) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    if (holidayDates.contains(cursor)) {
      total += overlapMinutes(start, end, startOfLocalDay(cursor, location), endOfLocalDay(cursor, location));
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int roundMinutes(int minutes, String mode, int step) {
  if (mode == 'NONE' || step <= 1) return minutes < 0 ? 0 : minutes;
  final rounded = (minutes / step).round() * step;
  return rounded < 0 ? 0 : rounded;
}
).hasMatch(value)) return false;
  final year = int.parse(value.substring(0, 4));
  final month = int.parse(value.substring(5, 7));
  final day = int.parse(value.substring(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  final parsed = DateTime.utc(year, month, day);
  return parsed.year == year && parsed.month == month && parsed.day == day;
}

int dayNumber(String date) => DateTime.utc(int.parse(date.substring(0, 4)), int.parse(date.substring(5, 7)), int.parse(date.substring(8, 10))).millisecondsSinceEpoch ~/ dayMs;

String addDays(String date, int days) => DateTime.fromMillisecondsSinceEpoch((dayNumber(date) + days) * dayMs, isUtc: true).toIso8601String().substring(0, 10);

int daysBetween(String from, String to) => dayNumber(to) - dayNumber(from);

int weekdayOf(String date) => DateTime.fromMillisecondsSinceEpoch(dayNumber(date) * dayMs, isUtc: true).weekday % 7;

class TimeOfDayParts {
  const TimeOfDayParts(this.hour, this.minute);
  final int hour;
  final int minute;
}

TimeOfDayParts parseTimeOfDay(String? value, [String fallback = '00:00']) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch((value ?? '').trim());
  final source = match ?? RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch(fallback)!;
  final hour = int.parse(source.group(1)!);
  final minute = int.parse(source.group(2)!);
  return TimeOfDayParts(hour.clamp(0, 23), minute.clamp(0, 59));
}

/// Resolve a local wall-clock value. Ambiguous times use the earlier instant;
/// nonexistent times move forward by the DST gap.
LocalInstant localDateTimeToInstant(String date, String time, tz.Location location) {
  final parts = parseTimeOfDay(time);
  final wall = DateTime.utc(
    int.parse(date.substring(0, 4)),
    int.parse(date.substring(5, 7)),
    int.parse(date.substring(8, 10)),
    parts.hour,
    parts.minute,
  ).millisecondsSinceEpoch;
  final offsets = <int>{};
  for (final deltaDays in const [-7, -2, -1, 0, 1, 2, 7]) {
    offsets.add(zoneOffsetMs(DateTime.fromMillisecondsSinceEpoch(wall + deltaDays * dayMs, isUtc: true), location));
  }
  final candidates = offsets.map((offset) => DateTime.fromMillisecondsSinceEpoch(wall - offset, isUtc: true)).toList()..sort((a, b) => a.compareTo(b));
  final exact = candidates.where((candidate) {
    final local = partsInZone(candidate, location);
    return DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch == wall;
  }).toList();
  if (exact.length == 1) return LocalInstant(exact.first, 'exact', exact);
  if (exact.length > 1) return LocalInstant(exact.first, 'ambiguous', exact);
  final forward = candidates
      .map((candidate) {
        final local = partsInZone(candidate, location);
        return (candidate: candidate, wall: DateTime.utc(local.year, local.month, local.day, local.hour, local.minute).millisecondsSinceEpoch);
      })
      .where((item) => item.wall > wall)
      .toList()
    ..sort((a, b) => a.wall != b.wall ? a.wall.compareTo(b.wall) : a.candidate.compareTo(b.candidate));
  return LocalInstant(forward.isEmpty ? DateTime.fromMillisecondsSinceEpoch(wall, isUtc: true) : forward.first.candidate, 'nonexistent', forward.map((item) => item.candidate).toList());
}

DateTime startOfLocalDay(String date, tz.Location location) => localDateTimeToInstant(date, '00:00', location).instant;

DateTime endOfLocalDay(String date, tz.Location location) => startOfLocalDay(addDays(date, 1), location);

int minutesBetween(DateTime from, DateTime to) => (to.millisecondsSinceEpoch - from.millisecondsSinceEpoch) ~/ minuteMs;

int overlapMinutes(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) {
  final start = aStart.isAfter(bStart) ? aStart : bStart;
  final end = aEnd.isBefore(bEnd) ? aEnd : bEnd;
  return end.isAfter(start) ? end.difference(start).inMinutes : 0;
}

String localTimeLabel(DateTime instant, tz.Location location) {
  final parts = partsInZone(instant, location);
  return '${twoDigits(parts.hour)}:${twoDigits(parts.minute)}';
}

int nightMinutes(DateTime start, DateTime end, tz.Location location, String windowStart, String windowEnd) {
  if (!end.isAfter(start)) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    final nightStart = localDateTimeToInstant(cursor, windowStart, location).instant;
    final nightEnd = localDateTimeToInstant(addDays(cursor, 1), windowEnd, location).instant;
    total += overlapMinutes(start, end, nightStart, nightEnd);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int holidayMinutes(DateTime start, DateTime end, tz.Location location, Set<String> holidayDates) {
  if (!end.isAfter(start) || holidayDates.isEmpty) return 0;
  var total = 0;
  var cursor = dayKey(start, location);
  final lastDay = dayKey(end.subtract(const Duration(milliseconds: 1)), location);
  var guard = 0;
  while (cursor.compareTo(lastDay) <= 0 && guard < 400) {
    if (holidayDates.contains(cursor)) {
      total += overlapMinutes(start, end, startOfLocalDay(cursor, location), endOfLocalDay(cursor, location));
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

int roundMinutes(int minutes, String mode, int step) {
  if (mode == 'NONE' || step <= 1) return minutes < 0 ? 0 : minutes;
  final rounded = (minutes / step).round() * step;
  return rounded < 0 ? 0 : rounded;
}
