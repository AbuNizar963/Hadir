import 'package:flutter/material.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import '../../../core/api.dart';
import '../../../core/attendance_engine/api.dart';
import '../../../core/session.dart';
import '../attendance_report_presentation.dart';

bool _enterpriseZonesReady = false;

class EnterpriseAttendancePage extends StatefulWidget {
  const EnterpriseAttendancePage({super.key});

  @override
  State<EnterpriseAttendancePage> createState() =>
      _EnterpriseAttendancePageState();
}

class _EnterpriseAttendancePageState extends State<EnterpriseAttendancePage> {
  EnterpriseAttendanceApi? _reports;
  tz.Location? _location;
  String _timezone = 'Asia/Damascus';
  DateTime _date = DateTime(2026, 12, 3);
  String _employeeId = '';
  int _tab = 0;
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _employees = [];
  List<Map<String, dynamic>> _events = [];
  List<Map<String, dynamic>> _statusRows = [];
  List<Map<String, dynamic>> _shiftRows = [];
  List<Map<String, dynamic>> _hourRows = [];
  Map<String, dynamic> _counts = {};

  String _dateKey(DateTime value) =>
      "${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-${value.day.toString().padLeft(2, '0')}";

  Map<String, dynamic> _map(dynamic value) =>
      value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

  List<Map<String, dynamic>> _list(dynamic value) => value is List
      ? value
          .whereType<Map>()
          .map((row) => Map<String, dynamic>.from(row))
          .toList()
      : <Map<String, dynamic>>[];

  int _int(dynamic value) =>
      value is num ? value.toInt() : int.tryParse(value?.toString() ?? '') ?? 0;

  String _minutes(dynamic value) {
    final minutes = _int(value);
    return "${minutes ~/ 60}س ${minutes % 60}د";
  }

  String _time(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '');
    final location = _location;
    if (parsed == null || location == null) return '—';
    final local = tz.TZDateTime.from(parsed, location);
    return "${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}";
  }

  String _dateTime(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '');
    final location = _location;
    if (parsed == null || location == null) return '—';
    final local = tz.TZDateTime.from(parsed, location);
    return "${local.year.toString().padLeft(4, '0')}-${local.month.toString().padLeft(2, '0')}-${local.day.toString().padLeft(2, '0')} ${_time(value)}";
  }

  String _employeeName(String id) {
    for (final row in _employees) {
      final rowId = (row['id'] ?? row['employeeId'] ?? '').toString();
      if (rowId == id) {
        return (row['name'] ?? row['employeeName'] ?? id).toString();
      }
    }
    return id;
  }

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty) {
        throw StateError('انتهت جلسة الإدارة.');
      }
      final api = HadirApi(token: token);
      final timezone = await api.systemTimeZone();
      if (!_enterpriseZonesReady) {
        tzdata.initializeTimeZones();
        _enterpriseZonesReady = true;
      }
      final location = tz.getLocation(timezone);
      final now = tz.TZDateTime.now(location);
      final reports = EnterpriseAttendanceApi(api);
      final employees = await reports.employees();
      if (!mounted) return;
      setState(() {
        _reports = reports;
        _timezone = timezone;
        _location = location;
        _date = DateTime(now.year, now.month, now.day);
        _employees = employees;
      });
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(error);
      });
    }
  }

  Future<void> _load() async {
    final reports = _reports;
    if (reports == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final day = _dateKey(_date);
      final employeeId = _employeeId.isEmpty ? null : _employeeId;
      final status = await reports.dayStatus(day, employeeId: employeeId);
      final activity = await reports.activity(day, employeeId: employeeId);
      final hours = await reports.hours(day, day, employeeId: employeeId);
      final shifts = employeeId == null
          ? <String, dynamic>{}
          : await reports.shifts(
              employeeId,
              _dateKey(_date.subtract(const Duration(days: 1))),
              _dateKey(_date.add(const Duration(days: 1))),
            );
      final dayStart = tz.TZDateTime(
        _location!,
        _date.year,
        _date.month,
        _date.day,
      );
      final nextDay = dayStart.add(const Duration(days: 1));
      final overlappingShifts = _list(shifts['shifts']).where((row) {
        final start = DateTime.tryParse(
          row['scheduledStart']?.toString() ?? '',
        );
        final end = DateTime.tryParse(row['scheduledEnd']?.toString() ?? '');
        if (start == null || end == null) return false;
        final localStart = tz.TZDateTime.from(start, _location!);
        final localEnd = tz.TZDateTime.from(end, _location!);
        return localStart.isBefore(nextDay) && localEnd.isAfter(dayStart);
      }).toList();
      if (!mounted) return;
      setState(() {
        _counts = _map(status['counts']);
        _statusRows = _list(status['employees']);
        _events = _list(activity['events']);
        _hourRows = _list(hours['rows']);
        _shiftRows = overlappingShifts;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(error);
      });
    }
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
      locale: const Locale('ar'),
    );
    if (!mounted || picked == null) return;
    setState(() => _date = picked);
    await _load();
  }

  Widget _metric(String label, String key, IconData icon) => SizedBox(
        width: 155,
        child: Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                Icon(icon,
                    size: 20, color: Theme.of(context).colorScheme.primary),
                const SizedBox(width: 7),
                Expanded(
                    child: Text(label, style: const TextStyle(fontSize: 11))),
                Text(
                  _int(_counts[key]).toString(),
                  style: const TextStyle(
                      fontSize: 18, fontWeight: FontWeight.w900),
                ),
              ],
            ),
          ),
        ),
      );

  Widget _tabs() {
    const labels = ['حركة اليوم', 'حالة اليوم', 'المناوبات', 'الساعات'];
    const icons = [
      Icons.list_alt,
      Icons.fact_check_outlined,
      Icons.schedule,
      Icons.timer_outlined,
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: List.generate(
          labels.length,
          (index) => Padding(
            padding: const EdgeInsetsDirectional.only(end: 6),
            child: ChoiceChip(
              selected: _tab == index,
              avatar: Icon(icons[index], size: 17),
              label: Text(labels[index]),
              onSelected: (_) => setState(() => _tab = index),
            ),
          ),
        ),
      ),
    );
  }

  Widget _activityView() {
    if (_events.isEmpty)
      return const _EmptyState(message: 'لا توجد أحداث في هذا التاريخ.');
    return Column(
      children: _events.map((event) {
        final type = event['type']?.toString() ?? '';
        final label = switch (type) {
          'CHECK_IN' => 'دخول',
          'CHECK_OUT' => 'خروج',
          'BREAK_START' => 'بداية استراحة',
          'BREAK_END' => 'نهاية استراحة',
          _ => type,
        };
        final state = event['voided'] == true
            ? 'ملغى'
            : event['amended'] == true
                ? 'مصحح'
                : 'ساري';
        return Card(
          child: ListTile(
            leading: Icon(
              type == 'CHECK_IN'
                  ? Icons.login
                  : type == 'CHECK_OUT'
                      ? Icons.logout
                      : Icons.more_time,
            ),
            title: Text(_employeeName(event['employeeId']?.toString() ?? '')),
            subtitle: Text(
              "$label · ${event['source']?.toString() ?? '—'} · ${event['deviceId']?.toString() ?? '—'}",
            ),
            trailing: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  event['localTime']?.toString() ?? _time(event['occurredAt']),
                  style: const TextStyle(fontWeight: FontWeight.w900),
                ),
                Text(state, style: const TextStyle(fontSize: 10)),
              ],
            ),
          ),
        );
      }).toList(),
    );
  }

  Widget _statusView() {
    if (_statusRows.isEmpty)
      return const _EmptyState(message: 'لا توجد حالات لهذا اليوم.');
    return Column(
      children: _statusRows.map((row) {
        final minutes = _map(row['minutes']);
        final status = row['status']?.toString() ?? '';
        final label = switch (status) {
          'PRESENT' => 'حاضر',
          'LATE' => 'متأخر',
          'ABSENT' => 'غياب',
          'OPEN_SHIFT' => 'مناوبة مفتوحة',
          'LEAVE' => 'إجازة',
          'REST' => 'راحة',
          'HOLIDAY' => 'عطلة',
          'NOT_STARTED' => 'لم يبدأ',
          _ => status,
        };
        final exceptions = _list(row['exceptions']);
        return Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        row['employeeName']?.toString() ??
                            row['employeeId']?.toString() ??
                            '',
                        style: const TextStyle(fontWeight: FontWeight.w900),
                      ),
                    ),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.circle,
                          size: 8,
                          color: attendanceReportStatusColor(context, row),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          label,
                          style: TextStyle(
                            color: attendanceReportStatusColor(context, row),
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                Text(
                  'المجدول: ${_time(row['scheduledStart'])} – ${_time(row['scheduledEnd'])}',
                ),
                Text(
                  'الفعلي: ${_time(row['actualStart'])} – ${_time(row['actualEnd'])}',
                ),
                const SizedBox(height: 4),
                Wrap(
                  spacing: 10,
                  runSpacing: 5,
                  children: [
                    Text('مجدول ${_minutes(minutes['scheduled'])}'),
                    Text('فعلي ${_minutes(minutes['actual'])}'),
                    Text('متوقع ${_minutes(minutes['expected'])}'),
                    Text('مقدّر ${_minutes(minutes['estimated'])}'),
                    Text('معتمد ${_minutes(minutes['approved'])}'),
                    Text('قابل للدفع ${_minutes(minutes['payable'])}'),
                    Text('تأخير ${_int(minutes['late'])} د'),
                    Text('مبكر ${_int(minutes['earlyLeave'])} د'),
                    Text('إضافي ${_int(minutes['overtime'])} د'),
                  ],
                ),
                if (exceptions.isNotEmpty)
                  Text(
                    'الاستثناءات: ${exceptions.map((item) => item.toString()).join('، ')}',
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                      fontSize: 11,
                    ),
                  ),
              ],
            ),
          ),
        );
      }).toList(),
    );
  }

  Widget _shiftView() {
    if (_employeeId.isEmpty) {
      return const _EmptyState(
        message: 'اختر موظفاً لعرض المناوبات المرتبطة به.',
      );
    }
    if (_shiftRows.isEmpty) {
      return const _EmptyState(
        message: 'لا توجد مناوبات لهذا الموظف في التاريخ المحدد.',
      );
    }
    return Column(
      children: _shiftRows
          .map(
            (row) => Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      row['status']?.toString() ?? '',
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                    Text(
                      'البداية المجدولة: ${_dateTime(row['scheduledStart'])}',
                    ),
                    Text('النهاية المجدولة: ${_dateTime(row['scheduledEnd'])}'),
                    Text('الدخول: ${_dateTime(row['actualStart'])}'),
                    Text('الخروج: ${_dateTime(row['actualEnd'])}'),
                    Text(
                      'أيام المناوبة: ${_list(row['calendarDays']).map((item) => item.toString()).join('، ')}',
                    ),
                    Text(
                      'الاستراحة: ${_int(row['breakMinutes'])} د (مدفوعة ${_int(row['paidBreakMinutes'])}، غير مدفوعة ${_int(row['unpaidBreakMinutes'])})',
                    ),
                    Text('العمل الفعلي: ${_minutes(row['workedMinutes'])}'),
                  ],
                ),
              ),
            ),
          )
          .toList(),
    );
  }

  Widget _hoursView() {
    if (_hourRows.isEmpty)
      return const _EmptyState(
        message: 'لا توجد بيانات ساعات في الفترة المحددة.',
      );
    return Column(
      children: _hourRows.map((row) {
        final minutes = _map(row['minutes']);
        return Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  _employeeName(row['employeeId']?.toString() ?? ''),
                  style: const TextStyle(fontWeight: FontWeight.w900),
                ),
                Text(
                  "التاريخ: ${row['attendanceDay']?.toString() ?? '—'} · المناوبات: ${_int(row['shifts'])}",
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 10,
                  runSpacing: 6,
                  children: [
                    Text('مجدول ${_minutes(minutes['scheduled'])}'),
                    Text('فعلي ${_minutes(minutes['actual'])}'),
                    Text('متوقع ${_minutes(minutes['expected'])}'),
                    Text('مقدّر ${_minutes(minutes['estimated'])}'),
                    Text('معتمد ${_minutes(minutes['approved'])}'),
                    Text('قابل للدفع ${_minutes(minutes['payable'])}'),
                    Text('إضافي ${_minutes(minutes['overtime'])}'),
                    Text('ليلي ${_minutes(minutes['night'])}'),
                    Text('عطلة ${_minutes(minutes['holiday'])}'),
                  ],
                ),
              ],
            ),
          ),
        );
      }).toList(),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: Theme.of(context).scaffoldBackgroundColor,
        body: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(14),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text(
                        'محرك الحضور المؤسسي',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      const SizedBox(height: 5),
                      const Text(
                        'يعرض الأحداث الفعلية ويربط المناوبات العابرة لمنتصف الليل دون تغيير التقرير اليومي المعتمد.',
                        style: TextStyle(fontSize: 12),
                      ),
                      const SizedBox(height: 12),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          OutlinedButton.icon(
                            onPressed: _pickDate,
                            icon: const Icon(Icons.calendar_month),
                            label: Text(_dateKey(_date)),
                          ),
                          OutlinedButton.icon(
                            onPressed: _loading ? null : _load,
                            icon: const Icon(Icons.refresh),
                            label: const Text('تحديث'),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: _employeeId,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'الموظف',
                          border: OutlineInputBorder(),
                          isDense: true,
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('كل الموظفين'),
                          ),
                          ..._employees.map((employee) {
                            final id =
                                (employee['id'] ?? employee['employeeId'] ?? '')
                                    .toString();
                            final name = (employee['name'] ??
                                    employee['employeeName'] ??
                                    id)
                                .toString();
                            return DropdownMenuItem(
                              value: id,
                              child: Text(name),
                            );
                          }),
                        ],
                        onChanged: (value) {
                          setState(() => _employeeId = value ?? '');
                          _load();
                        },
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'المنطقة الزمنية المعتمدة: $_timezone',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
              ),
              if (_error != null)
                Card(
                  color: Theme.of(context).colorScheme.errorContainer,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(_error!),
                  ),
                ),
              if (_loading) const LinearProgressIndicator(),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  _metric('حاضر', 'PRESENT', Icons.check_circle_outline),
                  _metric('متأخر', 'LATE', Icons.schedule),
                  _metric('غياب', 'ABSENT', Icons.person_off_outlined),
                  _metric('مفتوحة', 'OPEN_SHIFT', Icons.pending_actions),
                ],
              ),
              const SizedBox(height: 12),
              _tabs(),
              const SizedBox(height: 8),
              if (_tab == 0) _activityView(),
              if (_tab == 1) _statusView(),
              if (_tab == 2) _shiftView(),
              if (_tab == 3) _hoursView(),
              const SizedBox(height: 28),
            ],
          ),
        ),
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(22),
          child: Center(child: Text(message, textAlign: TextAlign.center)),
        ),
      );
}
