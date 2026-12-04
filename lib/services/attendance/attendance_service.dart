import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:geolocator/geolocator.dart';
import '../../core/api.dart';
import '../../core/hadir_time.dart';
import '../../core/session.dart';
import '../../features/employee/services/employee_schedule_service.dart';

class AttendanceService {
  final HadirApi api;
  final HadirSession session;
  AttendanceService(this.api, this.session);

  Future<Map<String, dynamic>> workplace() async {
    final results = await Future.wait([api.employeeProfile(), api.locations()]);
    final profile = Map<String, dynamic>.from(results[0] as Map);
    final locations = List<dynamic>.from(results[1] as List);
    final profileMap = Map<String, dynamic>.from(profile['employee'] is Map ? profile['employee'] : profile);
    final wanted = profileMap['locationId']?.toString();
    Map<String, dynamic>? selected;
    for (final item in locations) {
      final row = Map<String, dynamic>.from(item as Map);
      if (wanted != null && row['id']?.toString() == wanted) selected = row;
    }
    if (selected == null) {
      for (final item in locations) {
        final row = Map<String, dynamic>.from(item as Map);
        if (row['id']?.toString() == 'main') selected = row;
      }
    }
    selected ??= locations.isNotEmpty ? Map<String, dynamic>.from(locations.first as Map) : null;
    if (selected == null) throw Exception('لم يتم إعداد موقع العمل للموظف.');
    return selected;
  }

  Future<Position> currentPosition() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw Exception('فعّل خدمة الموقع/GPS ثم حاول مرة أخرى.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
    if (permission == LocationPermission.denied) {
      throw Exception('تم رفض إذن الموقع. اسمح للتطبيق بالوصول إلى موقعك.');
    }
    if (permission == LocationPermission.deniedForever) {
      throw Exception('إذن الموقع محظور. افتح إعدادات التطبيق واسمح بالموقع.');
    }
    final position = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 25),
      ),
    );
    // Preserve the native Android integrity check: mocked locations are not accepted.
    if (position.isMocked) {
      throw Exception('تم اكتشاف موقع وهمي. عطّل أدوات تغيير الموقع ثم حاول مرة أخرى.');
    }
    return position;
  }

  double distanceMeters(double lat1, double lon1, double lat2, double lon2) {
    return Geolocator.distanceBetween(lat1, lon1, lat2, lon2);
  }

  /// Keeps direct attendance routes subject to the same schedule window as
  /// the employee workspace. Check-out remains allowed for an already-open
  /// session even after the scheduled end time.
  static bool checkInWindowOpen(
    Map<String, dynamic>? employee, {
    DateTime? target,
  }) {
    final now = target ?? HadirTime.now();
    final schedule = const EmployeeScheduleService().resolve(employee, target: now);
    if (!schedule.isWorkDay || schedule.kind == 'INVALID' || schedule.kind == 'NOT_STARTED') {
      return false;
    }
    final start = schedule.start;
    final end = schedule.end;
    return start != null && end != null && !now.isBefore(start) && now.isBefore(end);
  }

  static String checkInWindowError(
    Map<String, dynamic>? employee, {
    DateTime? target,
  }) {
    final now = target ?? HadirTime.now();
    final schedule = const EmployeeScheduleService().resolve(employee, target: now);
    if (schedule.kind == 'INVALID') {
      return schedule.detail ?? 'جدول الدوام غير صالح.';
    }
    if (schedule.kind == 'NOT_STARTED') {
      return schedule.detail ?? 'لم تبدأ المناوبة بعد.';
    }
    if (!schedule.isWorkDay) {
      return 'لا يمكن تسجيل الحضور أثناء فترة الراحة.';
    }
    if (schedule.start != null && now.isBefore(schedule.start!)) {
      return 'لم يبدأ وقت تسجيل الحضور بعد. يبدأ ${_formatTime(schedule.start!)}.';
    }
    if (schedule.end != null && !now.isBefore(schedule.end!)) {
      return 'انتهى وقت تسجيل الحضور لهذه الفترة.';
    }
    return 'تسجيل الحضور غير متاح حاليًا.';
  }

  static String _formatTime(DateTime value) =>
      '${value.hour.toString().padLeft(2, '0')}:${value.minute.toString().padLeft(2, '0')}';


  Future<bool> hasPendingAttendance() async {
    final value = await session.pendingAttendance();
    return value != null && value.isNotEmpty;
  }

  /// Reconciles a previously submitted challenge using its server-issued ID.
  /// The backend returns the original event if the first response was lost.
  Future<AttendanceResult?> syncPendingAttendance({String? expectedType}) async {
    final raw = await session.pendingAttendance();
    if (raw == null || raw.isEmpty) return null;

    dynamic decoded;
    try {
      decoded = jsonDecode(raw);
    } catch (_) {
      await session.clearPendingAttendance();
      throw StateError('تعذر قراءة محاولة الحضور المحفوظة؛ أعد تسجيل الحضور.');
    }
    if (decoded is! Map) {
      await session.clearPendingAttendance();
      throw StateError('تعذر قراءة محاولة الحضور المحفوظة؛ أعد تسجيل الحضور.');
    }
    final payload = Map<String, dynamic>.from(decoded);
    final pendingEmployeeId = payload['employeeId']?.toString().trim() ?? '';
    if (pendingEmployeeId.isEmpty) {
      // Ownership cannot be established for legacy or malformed pending data.
      // Fail closed: retain it for manual reconciliation instead of replaying
      // it under whichever employee happens to be signed in.
      throw StateError(
        'تعذر التحقق من ملكية محاولة الحضور المحفوظة. '
        'لم تُرسل المحاولة ولم تُحذف؛ يلزم التحقق منها قبل المتابعة.',
      );
    }
    // A device may be shared by multiple employees. Never submit or discard
    // one employee's uncertain attendance under another employee's session.
    final profile = await api.employeeProfile();
    final currentEmployee = Map<String, dynamic>.from(
      profile['employee'] is Map ? profile['employee'] : profile,
    );
    final currentEmployeeId = currentEmployee['id']?.toString().trim() ?? '';
    if (currentEmployeeId.isEmpty) {
      throw StateError(
        'تعذر التحقق من هوية الحساب الحالي. '
        'لم تُرسل المحاولة المحفوظة ولم تُحذف؛ أعد المحاولة بعد التحقق من الحساب.',
      );
    }
    if (currentEmployeeId != pendingEmployeeId) {
      throw StateError(
        'توجد محاولة حضور غير مؤكدة لحساب موظف آخر على هذا الجهاز. '
        'سجّل الدخول بالحساب الأصلي لمزامنتها قبل متابعة التسجيل.',
      );
    }
    final pendingType = payload['type']?.toString();
    if (expectedType != null && pendingType != expectedType) {
      final pendingLabel = pendingType == 'check-in' ? 'الحضور' : 'الانصراف';
      throw StateError('توجد محاولة محفوظة لتسجيل $pendingLabel؛ افتح شاشة العملية نفسها لمزامنتها.');
    }
    try {
      final response = await api.createAttendance(payload);
      final record = response['record'] is Map
          ? Map<String, dynamic>.from(response['record'] as Map)
          : <String, dynamic>{};
      final recordedAt = HadirTime.fromTimestamp(record['timestamp']);
      if (recordedAt == null) {
        throw StateError('لم يؤكد الخادم نتيجة محاولة الحضور المحفوظة.');
      }
      await session.clearPendingAttendance();
      final distance =
          double.tryParse('${record['distanceMeters'] ?? ''}') ?? 0;
      return AttendanceResult(recordedAt, distance);
    } on DioException catch (error) {
      final status = error.response?.statusCode;
      if (status != null && status >= 400 && status < 500) {
        final responseError = error.response?.data is Map
            ? (error.response!.data as Map)['error']?.toString() ?? ''
            : '';
        final authenticationFailure =
            status == 401 || (status == 403 && responseError.contains('غير مصرح'));
        final retryableStatus = const {408, 425, 429}.contains(status);
        if (authenticationFailure || retryableStatus) rethrow;
        await session.clearPendingAttendance();
        throw StateError(
          'لم يقبل الخادم محاولة الحضور السابقة: ${HadirApi.errorMessage(error)}',
        );
      }
      rethrow;
    }
  }

  Future<AttendanceChallenge> prepareChallenge({required String type, required String qrCode}) async {
    final code = qrCode.trim();
    if (code.isEmpty) throw Exception('امسح رمز QR أو أدخله يدويًا.');

    final place = await workplace();
    final lat = double.tryParse('${place['lat']}');
    final lng = double.tryParse('${place['lng']}');
    final radius = double.tryParse('${place['radiusMeters']}');
    if (lat == null || lng == null || radius == null || radius <= 0) {
      throw Exception('بيانات موقع العمل غير صالحة.');
    }
    final position = await currentPosition();
    final distance = distanceMeters(position.latitude, position.longitude, lat, lng);
    if (distance > radius) {
      throw Exception('أنت خارج نطاق العمل. المسافة الحالية ${distance.toStringAsFixed(1)} م، والحد ${radius.toStringAsFixed(0)} م.');
    }
    final deviceId = await session.deviceId();
    final challenge = await api.createChallenge(
      type: type,
      lat: position.latitude,
      lng: position.longitude,
      qrCode: code,
      deviceId: deviceId,
    );
    final challengeId = challenge['challengeId']?.toString();
    final expiresAt = DateTime.tryParse('${challenge['expiresAt'] ?? ''}');
    final expiresInSeconds =
        int.tryParse('${challenge['expiresInSeconds'] ?? 60}') ?? 60;
    if (challengeId == null || challengeId.isEmpty || expiresAt == null) {
      throw Exception('لم يكتمل التحقق من الحضور على الخادم.');
    }
    return AttendanceChallenge(
      challengeId: challengeId,
      expiresAt: expiresAt.toUtc(),
      expiresInSeconds: expiresInSeconds.clamp(1, 60).toInt(),
      distance: distance,
      accuracyMeters: position.accuracy,
      locationName: '${place['name'] ?? 'موقع العمل'}',
      radiusMeters: radius,
      latitude: position.latitude,
      longitude: position.longitude,
      locationId: '${place['id'] ?? 'main'}',
    );
  }

  Future<AttendanceResult> completeChallenge({required String type, required String qrCode, required AttendanceChallenge challenge}) async {
    final profile = await api.employeeProfile();
    final employee = Map<String, dynamic>.from(profile['employee'] is Map ? profile['employee'] : profile);
    if (await hasPendingAttendance()) {
      throw StateError('هناك محاولة حضور سابقة محفوظة؛ أعد مزامنتها قبل تسجيل محاولة جديدة.');
    }
    final payload = <String, dynamic>{
      'employeeId': employee['id'],
      'jobNumber': employee['jobNumber'] ?? employee['job_number'],
      'employeeName': employee['name'],
      'type': type,
      'lat': challenge.latitude,
      'lng': challenge.longitude,
      'distanceMeters': challenge.distance,
      'deviceId': await session.deviceId(),
      'qrCode': qrCode.trim(),
      'locationId': challenge.locationId,
      'challengeId': challenge.challengeId,
    };
    Map<String, dynamic> response;
    try {
      response = await api.createAttendance(payload);
    } on DioException catch (error) {
      final status = error.response?.statusCode;
      if (status == null || status >= 500 || const {408, 425, 429}.contains(status)) {
        await session.savePendingAttendance(jsonEncode(payload));
        throw StateError(
          'تعذر استلام تأكيد الخادم. حُفظت المحاولة بأمان وستتم مزامنتها عند عودة الاتصال.',
        );
      }
      rethrow;
    }
    final record = response['record'] is Map
        ? Map<String, dynamic>.from(response['record'] as Map)
        : <String, dynamic>{};
    final recordedAt = HadirTime.fromTimestamp(record['timestamp']);
    if (recordedAt == null) {
      await session.savePendingAttendance(jsonEncode(payload));
      throw StateError(
        'لم يصل تأكيد مكتمل من الخادم. حُفظت المحاولة بأمان لمراجعتها عند عودة الاتصال.',
      );
    }
    return AttendanceResult(
      recordedAt,
      challenge.distance,
      accuracyMeters: challenge.accuracyMeters,
    );
  }

  Future<AttendanceResult> record({required String type, required String qrCode}) async {
    final challenge = await prepareChallenge(type: type, qrCode: qrCode);
    return completeChallenge(type: type, qrCode: qrCode, challenge: challenge);
  }
}

class AttendanceChallenge {
  final String challengeId;
  final DateTime expiresAt;
  final int expiresInSeconds;
  final double distance;
  final double accuracyMeters;
  final String locationName;
  final double radiusMeters;
  final double latitude;
  final double longitude;
  final String locationId;

  const AttendanceChallenge({
    required this.challengeId,
    required this.expiresAt,
    required this.expiresInSeconds,
    required this.distance,
    required this.accuracyMeters,
    required this.locationName,
    required this.radiusMeters,
    this.latitude = 0,
    this.longitude = 0,
    this.locationId = 'main',
  });
}

class AttendanceResult {
  final DateTime time;
  final double distance;
  final double accuracyMeters;

  const AttendanceResult(this.time, this.distance, {this.accuracyMeters = 0});
}
