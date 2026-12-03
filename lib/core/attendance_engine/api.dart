/// HTTP client for the enterprise attendance reports.
///
/// The client never computes attendance locally: the server evaluation is the
/// source of truth. The pure-Dart engine in this folder is used for offline
/// previews and contract parity, and both use the same field names.
library;

import '../api.dart';

class EnterpriseAttendanceApi {
  EnterpriseAttendanceApi(this.api);
  final HadirApi api;

  Future<Map<String, dynamic>> _get(String path, Map<String, String> query) async {
    final response = await api.dio.get<dynamic>(path, queryParameters: query);
    final data = response.data;
    if (data is Map) return Map<String, dynamic>.from(data);
    return <String, dynamic>{};
  }

  Future<List<Map<String, dynamic>>> employees() async {
    final result = await _get('/api/enterprise/employees', const {});
    final rows = result['employees'];
    if (rows is! List) return <Map<String, dynamic>>[];
    return rows.whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList();
  }

  Future<Map<String, dynamic>> dayStatus(String date, {String? employeeId}) => _get(
        '/api/enterprise/reports/day-status',
        {
          'date': date,
          if (employeeId != null) 'employeeId': employeeId,
        },
      );

  Future<Map<String, dynamic>> activity(String date, {String? employeeId}) => _get(
        '/api/enterprise/reports/activity',
        {
          'date': date,
          if (employeeId != null) 'employeeId': employeeId,
        },
      );

  Future<Map<String, dynamic>> shifts(String employeeId, String from, String to) => _get(
        '/api/enterprise/reports/shifts',
        {'employeeId': employeeId, 'from': from, 'to': to},
      );

  Future<Map<String, dynamic>> hours(String from, String to, {String? employeeId}) => _get(
        '/api/enterprise/reports/hours',
        {
          'from': from,
          'to': to,
          if (employeeId != null) 'employeeId': employeeId,
        },
      );

  Future<Map<String, dynamic>> evaluations(String from, String to, {String? employeeId}) => _get(
        '/api/enterprise/evaluations',
        {
          'from': from,
          'to': to,
          if (employeeId != null) 'employeeId': employeeId,
        },
      );

  Future<Map<String, dynamic>> preview(String employeeId, String from, String to) => _get(
        '/api/enterprise/evaluations/preview',
        {'employeeId': employeeId, 'from': from, 'to': to},
      );

  Future<Map<String, dynamic>> contract() => _get('/api/enterprise/contract', const {});
}
