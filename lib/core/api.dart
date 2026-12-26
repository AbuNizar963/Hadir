import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:http_parser/http_parser.dart';
import 'package:flutter_image_compress/flutter_image_compress.dart';

class HadirApi {
  static const baseUrl = 'https://hadir-api.abunizar963.workers.dev';

  final Dio dio;

  HadirApi({String? token, Dio? client})
      : dio = client ??
            Dio(
              BaseOptions(
                baseUrl: baseUrl,
                connectTimeout: const Duration(seconds: 20),
                receiveTimeout: const Duration(seconds: 20),
                sendTimeout: const Duration(seconds: 20),
                headers: const {'Accept': 'application/json'},
              ),
            ) {
    if (token != null && token.isNotEmpty) {
      dio.options.headers['Authorization'] = 'Bearer $token';
    }
  }

  static String errorMessage(Object error) {
    if (error is DioException) {
      final data = error.response?.data;

      if (data is Map && data['error'] is String) {
        return data['error'] as String;
      }

      if (error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.connectionTimeout) {
        return 'تعذر الاتصال بخادم حاضر. تحقق من الإنترنت ثم حاول مرة أخرى.';
      }

      return 'تعذر إكمال العملية (${error.response?.statusCode ?? 'شبكة'}).';
    }

    return error.toString();
  }

  String employeeAvatarUrl(String employeeId) {
    return '$baseUrl/api/employees/${Uri.encodeComponent(employeeId)}/avatar';
  }

  Map<String, dynamic> _asMap(dynamic value) {
    if (value is Map) {
      return Map<String, dynamic>.from(value);
    }

    return <String, dynamic>{};
  }

  List<dynamic> _asList(dynamic value) {
    if (value is List) {
      return List<dynamic>.from(value);
    }

    if (value is Map) {
      for (final key in const [
        'data',
        'items',
        'employees',
        'requests',
        'notifications',
        'locations',
        'attendance',
        'audit',
        'entries',
      ]) {
        final nested = value[key];
        if (nested is List) {
          return List<dynamic>.from(nested);
        }
      }
    }

    return <dynamic>[];
  }

  Future<Map<String, dynamic>> login(
    String username,
    String password, {
    required String deviceId,
    required String deviceLabel,
    required String fingerprint,
  }) async {
    final full = <String, dynamic>{
      'username': username.trim(),
      'password': password,
      'deviceId': deviceId,
      'deviceLabel': deviceLabel,
      'deviceFingerprint': fingerprint,
    };

    try {
      return _asMap(
        (await dio.post(
          '/api/auth/login',
          data: jsonEncode(full),
          options: Options(contentType: Headers.jsonContentType),
        ))
            .data,
      );
    } on DioException catch (error) {
      if (error.response?.statusCode != 400) {
        rethrow;
      }

      final legacy = <String, dynamic>{
        'username': username.trim(),
        'password': password,
        'deviceId': deviceId,
        'deviceLabel': deviceLabel,
      };

      return _asMap(
        (await dio.post(
          '/api/auth/login',
          data: jsonEncode(legacy),
          options: Options(contentType: Headers.jsonContentType),
        ))
            .data,
      );
    }
  }

  Future<Map<String, dynamic>> adminLogin(
    String username,
    String password, {
    String? deviceId,
    String? deviceLabel,
    String? fingerprint,
  }) async {
    final full = <String, dynamic>{
      'username': username.trim(),
      'password': password,
    };

    if (deviceId != null && deviceId.trim().isNotEmpty) {
      full['deviceId'] = deviceId.trim();
    }

    if (deviceLabel != null && deviceLabel.trim().isNotEmpty) {
      full['deviceLabel'] = deviceLabel.trim();
    }

    if (fingerprint != null && fingerprint.trim().isNotEmpty) {
      full['deviceFingerprint'] = fingerprint.trim();
    }

    try {
      return _asMap(
        (await dio.post(
          '/api/auth/login',
          data: jsonEncode(full),
          options: Options(contentType: Headers.jsonContentType),
        ))
            .data,
      );
    } on DioException catch (error) {
      if (error.response?.statusCode != 400 || full.length == 2) {
        rethrow;
      }

      final legacy = <String, dynamic>{
        'username': username.trim(),
        'password': password,
      };

      return _asMap(
        (await dio.post(
          '/api/auth/login',
          data: jsonEncode(legacy),
          options: Options(contentType: Headers.jsonContentType),
        ))
            .data,
      );
    }
  }

  Future<Map<String, dynamic>> me() async {
    return _asMap((await dio.get('/api/me')).data);
  }

  Future<Map<String, dynamic>> publicEmployeeVerification(String employeeId) async {
    final response = await dio.get(
      '/api/public/employees/${Uri.encodeComponent(employeeId)}/verification',
      options: Options(headers: const {'Cache-Control': 'no-store'}),
    );
    return _asMap(response.data);
  }

  Future<Map<String, dynamic>> employeeProfile() async {
    return _asMap((await dio.get('/api/employee/profile')).data);
  }

  Future<Map<String, dynamic>> updateEmployeeProfile(
    Map<String, dynamic> body,
  ) async {
    return _asMap((await dio.patch('/api/workforce/live', data: body)).data);
  }

  Future<Map<String, dynamic>> employeeDeviceStatus() async {
    return _asMap((await dio.get('/api/device/status')).data);
  }

  Future<List<dynamic>> locations() async {
    return _asList((await dio.get('/api/locations')).data);
  }

  Future<List<dynamic>> attendance({int limit = 500}) async {
    return _asList(
      (await dio.get(
        '/api/attendance',
        queryParameters: {'limit': limit.clamp(1, 2000)},
      ))
          .data,
    );
  }

  Future<List<dynamic>> audit({int limit = 500}) async {
    return _asList(
      (await dio.get(
        '/api/audit',
        queryParameters: {'limit': limit.clamp(1, 2000)},
      ))
          .data,
    );
  }

  Future<List<dynamic>> escapeEvents({
    String? employeeId,
    int limit = 20,
  }) async {
    return _asList(
      (await dio.get(
        '/api/escape-events',
        queryParameters: {
          'limit': limit.clamp(1, 500),
          if (employeeId != null && employeeId.isNotEmpty)
            'employeeId': employeeId,
        },
      ))
          .data,
    );
  }

  Future<Map<String, dynamic>> createChallenge({
    required String type,
    required double lat,
    required double lng,
    required String qrCode,
    required String deviceId,
  }) async {
    return _asMap(
      (await dio.post(
        '/api/attendance/challenge',
        data: {
          'type': type,
          'lat': lat,
          'lng': lng,
          'qrCode': qrCode,
          'deviceId': deviceId,
        },
        options: Options(headers: {'x-device-id': deviceId}),
      ))
          .data,
    );
  }

  Future<Map<String, dynamic>> createAttendance(
    Map<String, dynamic> record,
  ) async {
    final deviceId = record['deviceId']?.toString().trim() ?? '';
    return _asMap((await dio.post(
      '/api/attendance',
      data: record,
      options: Options(
        headers: deviceId.isNotEmpty ? {'x-device-id': deviceId} : null,
      ),
    )).data);
  }

  Future<List<dynamic>> requests() async {
    return _asList((await dio.get('/api/requests')).data);
  }

  Future<String> systemTimeZone() async {
    final data = _asMap((await dio.get('/api/system/timezone')).data);
    final timezone = data['timezone']?.toString().trim() ?? '';
    if (timezone.isEmpty) {
      throw StateError('تعذر تحديد المنطقة الزمنية للمؤسسة.');
    }
    return timezone;
  }

  Future<Map<String, String>> systemClock() async {
    final data = _asMap((await dio.get('/api/system/timezone')).data);
    final timezone = data['timezone']?.toString().trim() ?? '';
    final serverNow = data['serverNow']?.toString().trim() ?? '';
    if (timezone.isEmpty || DateTime.tryParse(serverNow) == null) {
      throw StateError('تعذر مزامنة ساعة المؤسسة.');
    }
    return {'timezone': timezone, 'serverNow': serverNow};
  }

  Future<Map<String, dynamic>> organizationalReference() async {
    return _asMap((await dio.get('/api/organizational-reference')).data);
  }

  Future<Map<String, dynamic>> enterprisePolicies({String? date}) async {
    return _asMap((await dio.get(
      '/api/enterprise/policies',
      queryParameters: {if (date != null && date.isNotEmpty) 'date': date},
    )).data);
  }

  Future<Map<String, dynamic>> updateOrganizationalReference({
    required String entity,
    required String id,
    String? name,
    bool? active,
    String? code,
    String? timezone,
  }) async {
    return _asMap((await dio.patch(
      '/api/organizational-reference/$entity/${Uri.encodeComponent(id)}',
      data: {
        if (name != null) 'name': name,
        if (active != null) 'active': active,
        if (code != null) 'code': code,
        if (timezone != null) 'timezone': timezone,
      },
    )).data);
  }

  Future<Map<String, dynamic>> createOrganizationalReference({
    required String entity,
    required String code,
    required String name,
    String? organizationId,
    String? branchId,
    String? timezone,
  }) async {
    return _asMap((await dio.post(
      '/api/organizational-reference',
      data: {
        'entity': entity,
        'code': code,
        'name': name,
        if (organizationId != null && organizationId.isNotEmpty) 'organizationId': organizationId,
        if (branchId != null && branchId.isNotEmpty) 'branchId': branchId,
        if (timezone != null && timezone.isNotEmpty) 'timezone': timezone,
      },
    )).data);
  }

  Future<Map<String, dynamic>> createEnterprisePolicy({
    required Map<String, dynamic> policy,
  }) async {
    return _asMap((await dio.post('/api/enterprise/policies', data: policy)).data);
  }

  Future<Map<String, dynamic>> hrLeaveReport({
    required String from,
    required String to,
    String? employeeId,
    String? leaveTypeId,
  }) async {
    return _asMap((await dio.get(
      '/api/hr/reports/leave',
      queryParameters: {
        'from': from,
        'to': to,
        if (employeeId != null && employeeId.isNotEmpty) 'employeeId': employeeId,
        if (leaveTypeId != null && leaveTypeId.isNotEmpty) 'leaveTypeId': leaveTypeId,
      },
    )).data);
  }

  Future<List<dynamic>> hrLeaveTypes() async {
    return _asList((await dio.get('/api/hr/leave-types')).data);
  }

  Future<List<dynamic>> employees() async {
    return _asList((await dio.get('/api/employees')).data);
  }

  Future<List<dynamic>> hrLeaveBalances({String? employeeId}) async {
    return _asList((await dio.get('/api/hr/leave-balances', queryParameters: {
      if (employeeId != null && employeeId.isNotEmpty) 'employeeId': employeeId,
    })).data);
  }

  Future<List<dynamic>> hrLeaveRequests({String? employeeId}) async {
    return _asList((await dio.get('/api/hr/leave-requests', queryParameters: {
      if (employeeId != null && employeeId.isNotEmpty) 'employeeId': employeeId,
    })).data);
  }

  Future<List<dynamic>> hrLeaveAttachments(String requestId) async {
    return _asList((await dio.get(
      '/api/hr/leave-requests/${Uri.encodeComponent(requestId)}/attachments',
    )).data);
  }

  Future<Map<String, dynamic>> uploadHrLeaveAttachment({
    required String requestId,
    required String fileName,
    required Uint8List bytes,
    required String contentType,
  }) async {
    final form = FormData.fromMap({
      'file': MultipartFile.fromBytes(
        bytes,
        filename: fileName,
        contentType: MediaType.parse(contentType),
      ),
    });
    return _asMap((await dio.post(
      '/api/hr/leave-requests/${Uri.encodeComponent(requestId)}/attachments',
      data: form,
    )).data);
  }

  Future<Uint8List> downloadHrLeaveAttachment({
    required String requestId,
    required String attachmentId,
  }) async {
    final response = await dio.get<List<int>>(
      '/api/hr/leave-requests/${Uri.encodeComponent(requestId)}/attachments/${Uri.encodeComponent(attachmentId)}',
      options: Options(responseType: ResponseType.bytes),
    );
    return Uint8List.fromList(response.data ?? const <int>[]);
  }

  Future<void> deleteHrLeaveAttachment({
    required String requestId,
    required String attachmentId,
  }) async {
    await dio.delete(
      '/api/hr/leave-requests/${Uri.encodeComponent(requestId)}/attachments/${Uri.encodeComponent(attachmentId)}',
    );
  }

  Future<Map<String, dynamic>> createHrLeaveRequest({
    required String leaveTypeId,
    required String startAt,
    required String endAt,
    int? requestedMinutes,
    required String reason,
    required String idempotencyKey,
  }) async {
    return _asMap((await dio.post('/api/hr/leave-requests', data: {
      'leaveTypeId': leaveTypeId,
      'startAt': startAt,
      'endAt': endAt,
      if (requestedMinutes != null) 'requestedMinutes': requestedMinutes,
      'reason': reason,
      'idempotencyKey': idempotencyKey,
    })).data);
  }

  Future<Map<String, dynamic>> updateHrLeaveLifecycle({
    required String id,
    required String action,
    required String idempotencyKey,
    String? newEndAt,
    String? actualReturnAt,
    String? leaveTypeId,
    String? startAt,
    String? endAt,
    String? splitAt,
    int? additionalMinutes,
    String? reason,
  }) async {
    return _asMap((await dio.patch('/api/hr/leave-requests/${Uri.encodeComponent(id)}', data: {
      'action': action,
      'idempotencyKey': idempotencyKey,
      if (newEndAt != null) 'newEndAt': newEndAt,
      if (actualReturnAt != null) 'actualReturnAt': actualReturnAt,
      if (leaveTypeId != null) 'leaveTypeId': leaveTypeId,
      if (startAt != null) 'startAt': startAt,
      if (endAt != null) 'endAt': endAt,
      if (splitAt != null) 'splitAt': splitAt,
      if (additionalMinutes != null) 'additionalMinutes': additionalMinutes,
      if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
    })).data);
  }

  Future<Map<String, dynamic>> createRequest({
    required String type,
    required String reason,
    String? startDate,
    String? endDate,
    String? startAt,
    String? endAt,
    String? timezone,
    String? employeeId,
  }) async {
    if (startAt != null || endAt != null) {
      if (startAt == null ||
          endAt == null ||
          timezone == null ||
          timezone.trim().isEmpty) {
        throw ArgumentError(
          'يجب تحديد بداية الإذن ونهايته والمنطقة الزمنية للمؤسسة.',
        );
      }
      final parsedStart = DateTime.tryParse(startAt);
      final parsedEnd = DateTime.tryParse(endAt);
      if (parsedStart == null ||
          parsedEnd == null ||
          !parsedEnd.isAfter(parsedStart)) {
        throw ArgumentError(
          'وقت نهاية الإذن يجب أن يكون بعد وقت بدايته.',
        );
      }
    }
    return _asMap(
      (await dio.post(
        '/api/requests',
        data: {
          'type': type,
          'reason': reason,
          if (startDate != null) 'startDate': startDate,
          if (endDate != null) 'endDate': endDate,
          if (startAt != null) 'startAt': startAt,
          if (endAt != null) 'endAt': endAt,
          if (timezone != null) 'timezone': timezone,
          if (employeeId != null) 'employeeId': employeeId,
        },
      ))
          .data,
    );
  }

  Future<List<dynamic>> notifications() async {
    return _asList((await dio.get('/api/notifications')).data);
  }

  Future<void> markNotificationRead({String? id}) async {
    await dio.post(
      '/api/notifications/read',
      data: {if (id != null) 'id': id},
    );
  }

  Future<void> deleteNotification({String? id}) async {
    await dio.delete(
      '/api/notifications',
      data: {if (id != null) 'id': id},
    );
  }

  Future<Map<String, dynamic>> confirmRequest(String id) async {
    return _asMap((await dio.post('/api/requests/$id/confirm')).data);
  }

  Future<void> logout() async {
    try {
      await dio.post('/api/auth/logout', data: {});
    } catch (_) {}
  }

  Future<Map<String, dynamic>> settings() async {
    return _asMap((await dio.get('/api/settings')).data);
  }

  Future<Map<String, dynamic>> updateSettings(
    Map<String, dynamic> settings,
  ) async {
    return _asMap((await dio.put('/api/settings', data: settings)).data);
  }

  Future<String> uploadCompanyLogo(String filePath) async {
    final compressed = await FlutterImageCompress.compressWithFile(
      filePath,
      minWidth: 1024,
      minHeight: 1024,
      quality: 88,
      format: CompressFormat.webp,
      autoCorrectionAngle: true,
      keepExif: false,
    );

    if (compressed == null || compressed.isEmpty) {
      throw StateError('تعذر تحويل الشعار إلى WebP.');
    }

    final tempDir = await Directory.systemTemp.createTemp(
      'hadir-company-logo-',
    );
    final webpFile = File('${tempDir.path}/company-logo.webp');

    try {
      await webpFile.writeAsBytes(compressed, flush: true);

      final response = await dio.post(
        '/api/company/logo',
        data: FormData.fromMap({
          'file': await MultipartFile.fromFile(
            webpFile.path,
            filename: 'company-logo.webp',
          ),
        }),
      );

      final data = _asMap(response.data);
      final url = data['url']?.toString();

      if (url == null || url.isEmpty) {
        throw StateError('لم يُرجع الخادم رابط شعار صالح.');
      }

      return url;
    } finally {
      await webpFile.delete().catchError((_) => webpFile);
      await tempDir.delete().catchError((_) => tempDir);
    }
  }

  Future<void> deleteCompanyLogo() async {
    await dio.delete('/api/company/logo');
  }

  Future<Map<String, dynamic>> professionalAttendanceReport({
    required String from,
    required String to,
    String? employeeId,
  }) async {
    final response = await dio.get(
      '/api/manager/attendance-center',
      queryParameters: {
        'date': to,
        'from': from,
        'to': to,
        if (employeeId != null && employeeId.isNotEmpty)
          'employeeId': employeeId,
      },
    );

    final data = _asMap(response.data);
    final report = data['report'];

    if (report is! Map) {
      throw StateError('استجابة مركز التقرير غير صالحة.');
    }

    return Map<String, dynamic>.from(report);
  }

  Future<Map<String, dynamic>> professionalAttendanceDrilldown({
    required String attendanceDay,
    required String employeeId,
  }) async {
    final response = await dio.get(
      '/api/manager/attendance-center',
      queryParameters: {
        'date': attendanceDay,
        'from': attendanceDay,
        'to': attendanceDay,
        'employeeId': employeeId,
        'drilldown': '1',
      },
    );

    return _asMap(response.data);
  }

  Future<Map<String, dynamic>> dailyRoster({
    required String month,
    String specialty = '',
  }) async {
    final response = await dio.get(
      '/api/enterprise/rosters/daily',
      queryParameters: {
        'month': month,
        if (specialty.trim().isNotEmpty) 'specialty': specialty.trim(),
      },
    );
    return _asMap(response.data);
  }

  Future<Map<String, dynamic>> dailyRosterApproval({
    required String month,
    List<String> specialties = const [],
  }) async {
    final response = await dio.get(
      '/api/enterprise/rosters/daily/approval',
      queryParameters: {
        'month': month,
        if (specialties.isNotEmpty) 'specialties': jsonEncode(specialties),
      },
    );
    return _asMap(response.data);
  }

  Future<Map<String, dynamic>> saveDailyRosterAssignment({
    required String rosterDate,
    required String specialty,
    required String employeeId,
    String? id,
    String position = '',
    String phone = '',
    String notes = '',
    int sortOrder = 0,
    Map<String, dynamic>? template,
  }) async {
    final response = await dio.put(
      '/api/enterprise/rosters/daily',
      data: {
        if (id != null && id.isNotEmpty) 'id': id,
        'rosterDate': rosterDate,
        'specialty': specialty,
        'employeeId': employeeId,
        'position': position,
        'phone': phone,
        'notes': notes,
        'sortOrder': sortOrder,
        if (template != null) 'template': template,
      },
    );
    return _asMap(response.data);
  }

  /// Calculates the dates on which each employee may be rostered.
  /// Keep batches small to bound CPU time on the shared Worker.
  Future<Map<String, List<String>>> dailyRosterEligibility({
    required String month,
    required List<String> employeeIds,
  }) async {
    final ids = employeeIds.map((id) => id.trim()).where((id) => id.isNotEmpty).toSet().toList();
    final eligible = <String, List<String>>{};
    const batchSize = 4;
    const concurrency = 2;
    for (var offset = 0; offset < ids.length; offset += batchSize * concurrency) {
      final batches = <List<String>>[];
      for (var index = 0; index < concurrency; index++) {
        final start = offset + index * batchSize;
        if (start >= ids.length) break;
        final end = (start + batchSize).clamp(0, ids.length).toInt();
        batches.add(ids.sublist(start, end));
      }
      final responses = await Future.wait(batches.map((batch) async {
        final response = await dio.post(
          '/api/enterprise/rosters/daily/eligibility',
          data: {'month': month, 'employeeIds': batch},
        );
        return _asMap(response.data);
      }));
      for (final response in responses) {
        final dates = response['eligibleDates'];
        if (dates is! Map) continue;
        for (final entry in dates.entries) {
          eligible['${entry.key}'] = entry.value is List
              ? (entry.value as List).map((value) => value.toString()).toList()
              : <String>[];
        }
      }
    }
    return eligible;
  }

  Future<Map<String, dynamic>> saveDailyRosterMonth({
    required String month,
    String? specialty,
    List<String>? specialties,
    required List<Map<String, dynamic>> assignments,
    List<Map<String, dynamic>> deleteAssignments = const [],
    Map<String, dynamic>? template,
  }) async {
    return _asMap((await dio.put(
      '/api/enterprise/rosters/daily',
      data: {
        'month': month,
        if (specialty != null) 'specialty': specialty,
        if (specialties != null) 'specialties': specialties,
        'assignments': assignments,
        if (deleteAssignments.isNotEmpty) 'deleteAssignments': deleteAssignments,
        if (template != null) 'template': template,
      },
    )).data);
  }

  Future<void> deleteDailyRosterAssignment({
    required String rosterDate,
    required String specialty,
    required String employeeId,
  }) async {
    await dio.delete(
      '/api/enterprise/rosters/daily',
      queryParameters: {
        'rosterDate': rosterDate,
        'specialty': specialty,
        'employeeId': employeeId,
      },
    );
  }

  Future<Map<String, dynamic>> submitDailyRosterForApproval({
    required String month,
    required List<String> specialties,
  }) async {
    return _asMap((await dio.post(
      '/api/enterprise/rosters/daily/approval/submit',
      data: {'month': month, 'specialties': specialties},
    )).data);
  }

  Future<Map<String, dynamic>> approveDailyRoster(String month) async {
    return _asMap((await dio.post(
      '/api/enterprise/rosters/daily/approval/approve',
      data: {'month': month},
    )).data);
  }

  Future<Map<String, dynamic>> rejectDailyRoster({
    required String month,
    required String reason,
  }) async {
    return _asMap((await dio.post(
      '/api/enterprise/rosters/daily/approval/reject',
      data: {'month': month, 'reason': reason},
    )).data);
  }

  Future<Map<String, dynamic>> issueDailyRosterDocument({
    required String month,
    required Map<String, dynamic> template,
    required Map<String, dynamic> branding,
    List<String>? specialties,
    List<Map<String, dynamic>>? assignments,
    bool dailyPages = true,
  }) async {
    return _asMap((await dio.post(
      '/api/enterprise/rosters/daily/documents',
      data: {
        'month': month,
        if (specialties != null) 'specialties': specialties,
        if (assignments != null) 'assignments': assignments,
        'dailyPages': dailyPages,
        'template': template,
        'branding': branding,
      },
    )).data);
  }

  Future<void> cancelDailyRosterDocument(int documentId, {String reason = ''}) async {
    await dio.post(
      '/api/enterprise/rosters/daily/documents/${Uri.encodeComponent('$documentId')}/cancel',
      data: {'reason': reason},
    );
  }

  Future<List<dynamic>> archivedReports({int limit = 25}) async {
    final data = _asMap(
      (await dio.get(
        '/api/reports/archive',
        queryParameters: {'limit': limit.clamp(1, 100)},
      ))
          .data,
    );

    return _asList(data['reports']);
  }

  Future<List<int>> downloadArchivedReport(String reportId) async {
    final response = await dio.get<List<int>>(
      '/api/reports/archive/${Uri.encodeComponent(reportId)}',
      options: Options(responseType: ResponseType.bytes),
    );

    return List<int>.from(response.data ?? const <int>[]);
  }

  Future<void> deleteArchivedReport(String reportId) async {
    await dio.delete(
      '/api/reports/archive/${Uri.encodeComponent(reportId)}',
    );
  }

  Future<Map<String, dynamic>> workforceLive() async {
    return _asMap((await dio.get('/api/workforce/live')).data);
  }

  Future<List<dynamic>> violations({int limit = 100}) async {
    return _asList(
      (await dio.get(
        '/api/violations',
        queryParameters: {'limit': limit.clamp(1, 500)},
      ))
          .data,
    );
  }

  Future<List<dynamic>> deviceRebindRequests() async {
    return _asList((await dio.get('/api/device-rebind-requests')).data);
  }

  Future<Map<String, dynamic>> dailyStatus({required String date}) async {
    return _asMap(
      (await dio.get(
        '/api/manager/daily-status',
        queryParameters: {'date': date},
      ))
          .data,
    );
  }

  Future<Map<String, dynamic>> health() async {
    return _asMap((await dio.get('/api/health')).data);
  }
}
