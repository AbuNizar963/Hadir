import '../../core/api.dart';

class RequestsService {
  final HadirApi api;
  RequestsService(this.api);

  Future<List<Map<String, dynamic>>> list() async {
    final rows = await api.requests();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> leaveTypes() async {
    final rows = await api.hrLeaveTypes();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> leaveBalances() async {
    final rows = await api.hrLeaveBalances();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> leaveRequests() async {
    final rows = await api.hrLeaveRequests();
    return rows.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> createLeave({
    required String leaveTypeId,
    required String startAt,
    required String endAt,
    required int requestedMinutes,
    required String reason,
  }) {
    return api.createHrLeaveRequest(
      leaveTypeId: leaveTypeId,
      startAt: startAt,
      endAt: endAt,
      requestedMinutes: requestedMinutes,
      reason: reason,
      idempotencyKey: 'flutter-leave-${DateTime.now().microsecondsSinceEpoch}',
    );
  }

  Future<Map<String, dynamic>> create({required String type, required String reason, String? startDate, String? endDate}) => api.createRequest(type: type, reason: reason, startDate: startDate, endDate: endDate);
  Future<Map<String, dynamic>> confirm(String id) => api.confirmRequest(id);
}
