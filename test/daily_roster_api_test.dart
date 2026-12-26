import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hadir/core/api.dart';

class _RosterAdapter implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  final omittedEligibilityIds = <String>{};

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    if (options.path.endsWith('/verification')) {
      return ResponseBody.fromString(
        jsonEncode({
          'verified': true,
          'employee': {
            'name': 'موظف تجريبي',
            'jobNumber': '1001',
            'status': 'active',
          },
        }),
        200,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );
    }
    if (options.path.endsWith('/eligibility')) {
      final body = options.data as Map;
      final ids = (body['employeeIds'] as List).map(
        (value) => value.toString(),
      );
      return ResponseBody.fromString(
        jsonEncode({
          'month': body['month'],
          'eligibleDates': {
            for (final id in ids)
              if (!omittedEligibilityIds.contains(id))
                id: ['2026-12-01', '2026-12-02'],
          },
        }),
        200,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );
    }
    return ResponseBody.fromString(
      jsonEncode({'ok': true}),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('public employee verification uses the public endpoint without an admin session', () async {
    final adapter = _RosterAdapter();
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final api = HadirApi(client: dio);

    final result = await api.publicEmployeeVerification('employee/123');

    expect(
      adapter.requests.single.path,
      '/api/public/employees/employee%2F123/verification',
    );
    expect(adapter.requests.single.headers['Authorization'], isNull);
    expect(result['verified'], isTrue);
    expect((result['employee'] as Map)['jobNumber'], '1001');
    dio.close();
  });

  test('daily roster eligibility is batched into bounded requests', () async {
    final adapter = _RosterAdapter();
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final api = HadirApi(client: dio);

    final result = await api.dailyRosterEligibility(
      month: '2026-12',
      employeeIds: List.generate(10, (index) => 'employee-$index'),
    );

    final eligibilityRequests = adapter.requests
        .where((request) => request.path.endsWith('/eligibility'))
        .toList();
    expect(eligibilityRequests, hasLength(3));
    expect(
      eligibilityRequests.map(
        (request) => (request.data as Map)['employeeIds'].length,
      ),
      [4, 4, 2],
    );
    expect(result, hasLength(10));
    expect(result['employee-0'], ['2026-12-01', '2026-12-02']);
    dio.close();
  });

  test(
    'daily roster eligibility rejects incomplete server responses',
    () async {
      final adapter = _RosterAdapter()
        ..omittedEligibilityIds.add('employee-missing');
      final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
        ..httpClientAdapter = adapter;
      final api = HadirApi(client: dio);

      await expectLater(
        api.dailyRosterEligibility(
          month: '2026-12',
          employeeIds: ['employee-missing'],
        ),
        throwsA(isA<FormatException>()),
      );

      dio.close();
    },
  );

  test(
    'roster template saves through the shared default-template route',
    () async {
      final adapter = _RosterAdapter();
      final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
        ..httpClientAdapter = adapter;
      final api = HadirApi(client: dio);

      await api.saveDailyRosterAssignment(
        rosterDate: '',
        specialty: '',
        employeeId: '',
        template: {'title': 'قالب اختبار'},
      );

      expect(adapter.requests.single.method, 'PUT');
      expect(adapter.requests.single.path, '/api/enterprise/rosters/daily');
      expect(
        (adapter.requests.single.data as Map)['template']['title'],
        'قالب اختبار',
      );
      expect((adapter.requests.single.data as Map)['rosterDate'], '');
      expect((adapter.requests.single.data as Map)['specialty'], '');
      expect((adapter.requests.single.data as Map)['employeeId'], '');
      dio.close();
    },
  );

  test('monthly save and approval use shared API routes', () async {
    final adapter = _RosterAdapter();
    final dio = Dio(BaseOptions(baseUrl: HadirApi.baseUrl))
      ..httpClientAdapter = adapter;
    final api = HadirApi(client: dio);

    await api.saveDailyRosterMonth(
      month: '2026-12',
      specialties: ['التمريض'],
      assignments: [
        {
          'rosterDate': '2026-12-01',
          'specialty': 'التمريض',
          'employeeId': 'employee-1',
        },
      ],
    );
    await api.submitDailyRosterForApproval(
      month: '2026-12',
      specialties: ['التمريض'],
    );
    await api.approveDailyRoster('2026-12');
    expect(adapter.requests.map((request) => request.method), [
      'PUT',
      'POST',
      'POST',
    ]);
    expect(adapter.requests[0].path, '/api/enterprise/rosters/daily');
    expect(
      adapter.requests[1].path,
      '/api/enterprise/rosters/daily/approval/submit',
    );
    expect(
      adapter.requests[2].path,
      '/api/enterprise/rosters/daily/approval/approve',
    );
    dio.close();
  });
}
