import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:timezone/data/latest.dart' as tz;

import 'package:hadir/core/api.dart';
import 'package:hadir/core/hadir_time.dart';
import 'package:hadir/core/session.dart';
import 'package:hadir/services/attendance/attendance_service.dart';

class _MemorySession extends HadirSession {
  String? pending;

  @override
  Future<String?> pendingAttendance() async => pending;

  @override
  Future<void> clearPendingAttendance() async {
    pending = null;
  }
}

class _EmployeeProfileAdapter implements HttpClientAdapter {
  _EmployeeProfileAdapter({this.employeeId = 'employee-current'});

  final String? employeeId;
  int attendanceRequests = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (options.path == '/api/attendance') attendanceRequests++;
    return ResponseBody.fromString(
      jsonEncode({if (employeeId != null) 'employee': {'id': employeeId}}),
      200,
      headers: {Headers.contentTypeHeader: [Headers.jsonContentType]},
    );
  }

  @override
  void close({bool force = false}) {}
}

class _RecordingAdapter implements HttpClientAdapter {
  RequestOptions? lastRequest;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    lastRequest = options;
    return ResponseBody.fromString(
      '{"ok":true,"challengeId":"challenge-1","expiresAt":"2026-12-03T00:01:00.000Z","timezone":"Asia/Damascus","serverNow":"2026-12-03T00:00:00.000Z"}',
      201,
      headers: {Headers.contentTypeHeader: [Headers.jsonContentType]},
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  setUpAll(tz.initializeTimeZones);

  group('AttendanceService pending replay ownership', () {
    test('preserves an uncertain attempt when a different employee is signed in', () async {
      final session = _MemorySession()
        ..pending = jsonEncode({
          'employeeId': 'employee-original',
          'type': 'check-in',
          'challengeId': 'challenge-original',
        });
      final adapter = _EmployeeProfileAdapter();
      final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
        ..httpClientAdapter = adapter;
      final service = AttendanceService(HadirApi(client: dio), session);

      await expectLater(
        service.syncPendingAttendance(),
        throwsA(isA<StateError>().having(
          (error) => error.message,
          'message',
          contains('الحساب الأصلي'),
        )),
      );

      expect(session.pending, isNotNull);
      expect(jsonDecode(session.pending!)['employeeId'], 'employee-original');
      expect(adapter.attendanceRequests, 0);
      dio.close();
    });
  });

  test('preserves a pending attempt when the current employee identity is unavailable', () async {
    final session = _MemorySession()
      ..pending = jsonEncode({
        'employeeId': 'employee-original',
        'type': 'check-in',
        'challengeId': 'challenge-original',
      });
    final adapter = _EmployeeProfileAdapter(employeeId: null);
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final service = AttendanceService(HadirApi(client: dio), session);

    await expectLater(
      service.syncPendingAttendance(),
      throwsA(isA<StateError>().having(
        (error) => error.message,
        'message',
        contains('تعذر التحقق من هوية الحساب الحالي'),
      )),
    );

    expect(session.pending, isNotNull);
    expect(adapter.attendanceRequests, 0);
    dio.close();
  });

  test('preserves a pending attempt when its employee identity is missing', () async {
    final session = _MemorySession()
      ..pending = jsonEncode({
        'type': 'check-in',
        'challengeId': 'challenge-legacy',
      });
    final adapter = _EmployeeProfileAdapter();
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final service = AttendanceService(HadirApi(client: dio), session);

    await expectLater(
      service.syncPendingAttendance(),
      throwsA(isA<StateError>().having(
        (error) => error.message,
        'message',
        contains('تعذر التحقق من ملكية'),
      )),
    );

    expect(session.pending, isNotNull);
    expect(adapter.attendanceRequests, 0);
    dio.close();
  });

  group('AttendanceService', () {
    late AttendanceService service;

    setUp(() {
      service = AttendanceService(HadirApi(), HadirSession());
    });

    test('calculates zero distance for the same coordinates', () {
      expect(service.distanceMeters(33.5138, 36.2765, 33.5138, 36.2765), 0);
    });

    test('calculates a positive distance for different coordinates', () {
      final distance = service.distanceMeters(33.5138, 36.2765, 33.5148, 36.2765);
      expect(distance, greaterThan(0));
      expect(distance, closeTo(111.2, 2.0));
    });
  });

  group('HadirTime organization timezone', () {
    test('uses a valid server timezone and retains the last valid value on bad input', () {
      expect(
        HadirTime.configure(
          'Europe/London',
          serverNow: '2026-12-03T00:00:00.000Z',
        ),
        isTrue,
      );
      expect(HadirTime.zoneName, 'Europe/London');
      expect(HadirTime.fromTimestamp('2026-12-03T00:00:00.000Z')!.hour, 0);
      expect(HadirTime.now().hour, 0);

      expect(HadirTime.configure('Not/A_Real_Zone'), isFalse);
      expect(HadirTime.zoneName, 'Europe/London');
      HadirTime.configure(
        'Asia/Damascus',
        serverNow: DateTime.now().toUtc().toIso8601String(),
      );
    });
  });

  group('AttendanceService.checkInWindowOpen', () {
    test('keeps administrative check-in closed before the shift starts', () {
      final employee = {
        'scheduleType': 'ADMIN',
        'workDays': [0, 1, 2, 3, 4],
        'workStartTime': '08:30',
        'workEndTime': '16:00',
      };

      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 13, 8, 29),
        ),
        isFalse,
      );
      expect(
        AttendanceService.checkInWindowError(
          employee,
          target: HadirTime.date(2026, 9, 13, 8, 29),
        ),
        contains('08:30'),
      );
    });

    test('opens administrative check-in at the configured start time', () {
      final employee = {
        'scheduleType': 'ADMIN',
        'workDays': [0, 1, 2, 3, 4],
        'workStartTime': '08:30',
        'workEndTime': '16:00',
      };

      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 13, 8, 30),
        ),
        isTrue,
      );
    });

    test('closes administrative check-in at the configured end time', () {
      final employee = {
        'scheduleType': 'ADMIN',
        'workDays': [0, 1, 2, 3, 4],
        'workStartTime': '08:30',
        'workEndTime': '16:00',
      };

      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 13, 16),
        ),
        isFalse,
      );
      expect(
        AttendanceService.checkInWindowError(
          employee,
          target: HadirTime.date(2026, 9, 13, 16),
        ),
        contains('انتهى'),
      );
    });

    test('blocks rotation rest days and pre-start cycles', () {
      final employee = {
        'scheduleType': 'ROTATION',
        'rotationStartDate': '2026-09-01',
        'rotationDaysOn': 4,
        'rotationDaysOff': 4,
        'workStartTime': '07:00',
      };

      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 5, 10),
        ),
        isFalse,
      );
      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 9, 6, 59),
        ),
        isFalse,
      );
      expect(
        AttendanceService.checkInWindowOpen(
          employee,
          target: HadirTime.date(2026, 9, 9, 7),
        ),
        isTrue,
      );
    });
  });

  test('sends the registered device identity header for challenge and attendance', () async {
    final adapter = _RecordingAdapter();
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final api = HadirApi(client: dio);

    await api.createChallenge(
      type: 'check-in',
      lat: 33.5,
      lng: 36.2,
      qrCode: 'qr-test',
      deviceId: 'device-1',
    );
    expect(adapter.lastRequest?.path, '/api/attendance/challenge');
    expect(adapter.lastRequest?.headers['x-device-id'], 'device-1');

    await api.createAttendance({
      'type': 'check-in',
      'deviceId': 'device-1',
      'challengeId': 'challenge-1',
    });
    expect(adapter.lastRequest?.path, '/api/attendance');
    expect(adapter.lastRequest?.headers['x-device-id'], 'device-1');

    final clock = await api.systemClock();
    expect(adapter.lastRequest?.path, '/api/system/timezone');
    expect(clock['timezone'], 'Asia/Damascus');
    expect(clock['serverNow'], '2026-12-03T00:00:00.000Z');

    dio.close();
  });

  group('HadirApi.errorMessage', () {
    test('uses the server error message when available', () {
      final error = DioException(
        requestOptions: RequestOptions(path: '/api/attendance'),
        response: Response(
          requestOptions: RequestOptions(path: '/api/attendance'),
          statusCode: 400,
          data: {'error': 'بيانات الحضور غير صالحة'},
        ),
      );

      expect(HadirApi.errorMessage(error), 'بيانات الحضور غير صالحة');
    });
  });
}
