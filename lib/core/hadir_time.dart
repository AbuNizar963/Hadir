import 'package:timezone/timezone.dart' as tz;

/// HADIR business clock.
///
/// All business-day calculations and user-facing attendance timestamps must
/// use the organization timezone, regardless of the device's local timezone.
class HadirTime {
  static String zoneName = 'Asia/Damascus';
  static DateTime? _serverUtcAtSync;
  static Stopwatch? _serverClock;

  static tz.Location get _location => tz.getLocation(zoneName);

  /// Applies the organization timezone returned by the authenticated API.
  /// Invalid or unavailable values never replace the last known good zone.
  static bool configure(String value, {Object? serverNow}) {
    final candidate = value.trim();
    if (candidate.isEmpty) return false;
    try {
      tz.getLocation(candidate);
      zoneName = candidate;
      final parsedServerTime = DateTime.tryParse(serverNow?.toString() ?? '');
      if (parsedServerTime != null) {
        _serverUtcAtSync = parsedServerTime.toUtc();
        _serverClock = Stopwatch()..start();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Current wall-clock time in the HADIR business timezone.
  static DateTime now() {
    final serverTime = _serverUtcAtSync;
    final clock = _serverClock;
    if (serverTime != null && clock != null) {
      return tz.TZDateTime.from(serverTime.add(clock.elapsed), _location);
    }
    return tz.TZDateTime.now(_location);
  }

  /// Constructs a date/time in the HADIR business timezone.
  static DateTime date(int year, int month, [int day = 1, int hour = 0, int minute = 0]) => tz.TZDateTime(_location, year, month, day, hour, minute);

  /// Converts an API timestamp (an absolute instant) to organization wall time.
  /// API timestamps are expected to carry an explicit UTC/offset designator.
  static DateTime? fromTimestamp(Object? raw) {
    if (raw == null) return null;
    final parsed = DateTime.tryParse('$raw');
    if (parsed == null) return null;
    return tz.TZDateTime.from(parsed, _location);
  }

  /// Stable business-date key for an absolute instant.
  static String dateKey(DateTime instant) {
    final local = tz.TZDateTime.from(instant, _location);
    final month = local.month.toString().padLeft(2, '0');
    final day = local.day.toString().padLeft(2, '0');
    return '${local.year.toString().padLeft(4, '0')}-$month-$day';
  }
}