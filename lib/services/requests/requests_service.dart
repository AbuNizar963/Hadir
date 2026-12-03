import 'dart:typed_data';

import '../../core/api.dart';

class RequestsService {
  final HadirApi api;
  RequestsService(this.api);

  Future<List<Map<String, dynamic>>> list() async {
    final rows = await api.requests();
    final legacy = rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final leaveRows = await api.hrLeaveRequests();
    final leaves = leaveRows.map((e) {
      final row = Map<String, dynamic>.from(e as Map);
      return <String, dynamic>{
        ...row,
        'type': 'hr-leave',
        'startDate': row['start_at'],
        'endDate': row['end_at'],
        'employeeName': row['employee_name'],
      };
    });
    return [...legacy, ...leaves];
  }

  Future<String> systemTimeZone() => api.systemTimeZone();

  Future<List<Map<String, dynamic>>> leaveTypes() async {
    final rows = await api.hrLeaveTypes();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> leaveBalances() async {
    final rows = await api.hrLeaveBalances();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> leaveAttachments(String requestId) async {
    final rows = await api.hrLeaveAttachments(requestId);
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> uploadLeaveAttachment({
    required String requestId,
    required String fileName,
    required Uint8List bytes,
    required String contentType,
  }) {
    return api.uploadHrLeaveAttachment(
      requestId: requestId,
      fileName: fileName,
      bytes: bytes,
      contentType: contentType,
    );
  }

  Future<Uint8List> downloadLeaveAttachment({
    required String requestId,
    required String attachmentId,
  }) {
    return api.downloadHrLeaveAttachment(
      requestId: requestId,
      attachmentId: attachmentId,
    );
  }

  Future<void> deleteLeaveAttachment({
    required String requestId,
    required String attachmentId,
  }) {
    return api.deleteHrLeaveAttachment(
      requestId: requestId,
      attachmentId: attachmentId,
    );
  }

  Future<List<Map<String, dynamic>>> leaveRequests() async {
    final rows = await api.hrLeaveRequests();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> createLeave({
    required String leaveTypeId,
    required String startAt,
    required String endAt,
    required String reason,
  }) {
    return api.createHrLeaveRequest(
      leaveTypeId: leaveTypeId,
      startAt: startAt,
      endAt: endAt,
      reason: reason,
      idempotencyKey: 'flutter-leave-${DateTime.now().microsecondsSinceEpoch}',
    );
  }

  Future<Map<String, dynamic>> updateLeaveLifecycle({
    required String id,
    required String action,
    String? newEndAt,
    String? actualReturnAt,
    String? reason,
    String? leaveTypeId,
    String? startAt,
    String? endAt,
    String? splitAt,
  }) {
    return api.updateHrLeaveLifecycle(
      id: id,
      action: action,
      idempotencyKey: 'flutter-leave-$action-${DateTime.now().microsecondsSinceEpoch}',
      newEndAt: newEndAt,
      actualReturnAt: actualReturnAt,
      reason: reason,
      leaveTypeId: leaveTypeId,
      startAt: startAt,
      endAt: endAt,
      splitAt: splitAt,
    );
  }

  Future<Map<String, dynamic>> create({
    required String type,
    required String reason,
    String? startDate,
    String? endDate,
    String? startAt,
    String? endAt,
    String? timezone,
  }) =>
      api.createRequest(
        type: type,
        reason: reason,
        startDate: startDate,
        endDate: endDate,
        startAt: startAt,
        endAt: endAt,
        timezone: timezone,
      );
  Future<Map<String, dynamic>> confirm(String id) => api.confirmRequest(id);
}
