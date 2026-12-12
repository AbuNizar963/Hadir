import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart' show Options, ResponseType;
import 'package:excel/excel.dart' hide Border;
import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';
import '../attendance_report_presentation.dart';

/// Read-only reporting surface shared by the web site and Flutter.
/// Attendance mutations remain exclusively in the central attendance engine.
class AdminGlobalReportsPage extends StatefulWidget {
  const AdminGlobalReportsPage({super.key});

  @override
  State<AdminGlobalReportsPage> createState() => _AdminGlobalReportsPageState();
}

class _AdminGlobalReportsPageState extends State<AdminGlobalReportsPage> {
  HadirApi? _api;
  DateTime _from = DateTime(HadirTime.now().year, HadirTime.now().month, 1);
  DateTime _to = DateTime(
    HadirTime.now().year,
    HadirTime.now().month,
    HadirTime.now().day,
  );
  String _employeeId = '';
  String _status = 'ALL';
  bool _exceptionsOnly = false;
  int _tab = 0;
  bool _loading = true;
  bool _exporting = false;
  String? _error;
  List<Map<String, dynamic>> _employees = <Map<String, dynamic>>[];
  Map<String, dynamic> _report = <String, dynamic>{};
  Map<String, dynamic>? _detail;

  String _date(DateTime value) =>
      '${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-${value.day.toString().padLeft(2, '0')}';

  Map<String, dynamic> _map(dynamic value) =>
      value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

  List<Map<String, dynamic>> _list(dynamic value) {
    if (value is! List) return <Map<String, dynamic>>[];
    return value
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();
  }

  int _int(dynamic value) =>
      value is num ? value.toInt() : int.tryParse('$value') ?? 0;

  String _minutes(dynamic value) {
    final minutes = _int(value) < 0 ? 0 : _int(value);
    return '${minutes ~/ 60}س ${minutes % 60}د';
  }

  String _displayStatus(Map<String, dynamic> row) =>
      attendanceReportStatusLabel(row);

  String _note(Map<String, dynamic> row) => attendanceReportNote(row);

  String _exceptionLabel(Map<String, dynamic> row) =>
      attendanceReportExceptionLabel(row);

  String _sourceLabel(dynamic value) => attendanceReportSourceLabel(value);

  int _sumRows(List<Map<String, dynamic>> rows, String key) =>
      rows.fold<int>(0, (sum, row) => sum + _int(row[key]));

  String _rowNote(Map<String, dynamic> row) {
    final notes = '${row['notes'] ?? ''}'.trim();
    return notes.isEmpty ? _note(row) : notes;
  }

  String _clock(dynamic value) {
    if (value == null || '$value'.trim().isEmpty) return '—';
    final date = HadirTime.fromTimestamp(value);
    if (date == null) return '$value';
    return '${date.hour.toString().padLeft(2, '0')}:${date.minute.toString().padLeft(2, '0')}';
  }

  List<Map<String, dynamic>> get _allRows => _list(_report['rows']);

  List<Map<String, dynamic>> get _rows {
    return _allRows.where((row) {
      final status = attendanceReportStatus(row);
      if (_status != 'ALL' && status != _status) return false;
      if (!_exceptionsOnly) return true;
      return const <String>{
            'LATE',
            'ABSENT',
            'ESCAPED',
            'MISSING_CHECKOUT',
          }.contains(status) ||
          _int(row['lateMinutes']) > 0 ||
          _int(row['earlyLeaveMinutes']) > 0 ||
          _int(row['overtimeMinutes']) > 0 ||
          '${row['exceptionCode'] ?? ''}'.trim().isNotEmpty;
    }).toList();
  }

  Map<String, dynamic> get _summary => _map(_report['summary']);
  Map<String, dynamic> get _analytics => _map(_report['analytics']);
  List<Map<String, dynamic>> get _summaries =>
      _list(_analytics['employeeSummaries']);
  List<Map<String, dynamic>> get _exceptions => _list(_analytics['exceptions']);

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty)
        throw StateError('انتهت جلسة الإدارة.');
      final api = HadirApi(token: token);
      final response = await api.dio.get('/api/employees');
      final data = response.data;
      final raw = data is Map ? data['employees'] ?? data['data'] : data;
      if (!mounted) return;
      setState(() {
        _api = api;
        _employees = _list(raw);
      });
      await _loadReport();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(error);
      });
    }
  }

  Future<void> _loadReport() async {
    final api = _api;
    if (api == null) return;
    if (_from.isAfter(_to)) {
      setState(() => _error = 'حدد فترة زمنية صحيحة.');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
      _detail = null;
    });
    try {
      final result = await api.professionalAttendanceReport(
        from: _date(_from),
        to: _date(_to),
        employeeId: _employeeId.isEmpty ? null : _employeeId,
      );
      if (!mounted) return;
      setState(() {
        _report = result;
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

  Future<void> _loadDetail(Map<String, dynamic> row) async {
    final api = _api;
    final day = '${row['attendanceDay'] ?? ''}';
    final employeeId = '${row['employeeId'] ?? ''}';
    if (api == null || day.isEmpty || employeeId.isEmpty) return;
    setState(() {
      _loading = true;
      _detail = null;
    });
    try {
      final detail = await api.professionalAttendanceDrilldown(
        attendanceDay: day,
        employeeId: employeeId,
      );
      if (!mounted) return;
      setState(() {
        _detail = detail;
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

  void _setPeriod(String period) {
    final now = HadirTime.now();
    final today = DateTime(now.year, now.month, now.day);
    late DateTime from;
    if (period == 'today') {
      from = today;
    } else if (period == 'week') {
      final start = today.subtract(Duration(days: today.weekday - 1));
      from = DateTime(start.year, start.month, start.day);
    } else if (period == 'year') {
      from = DateTime(now.year, 1, 1);
    } else {
      from = DateTime(now.year, now.month, 1);
    }
    setState(() {
      _from = from;
      _to = today;
    });
    _loadReport();
  }

  Future<void> _pickDate(bool isFrom) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: isFrom ? _from : _to,
      firstDate: DateTime(2020),
      lastDate: HadirTime.now().add(const Duration(days: 365)),
      locale: const Locale('ar'),
    );
    if (!mounted) return;
    if (picked == null) return;
    setState(() {
      if (isFrom) {
        _from = picked;
      } else {
        _to = picked;
      }
    });
    await _loadReport();
  }

  Widget _kpi(String title, dynamic value, IconData icon) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          children: [
            Icon(icon),
            const SizedBox(width: 12),
            Expanded(child: Text(title)),
            Text(
              '$value',
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
            ),
          ],
        ),
      ),
    );
  }

  Widget _filters() {
    final employeeInitial =
        _employees.any(
          (item) => '${item['id'] ?? item['employeeId'] ?? ''}' == _employeeId,
        )
        ? _employeeId
        : '';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilterChip(
                  label: const Text('اليوم'),
                  selected: false,
                  onSelected: (_) => _setPeriod('today'),
                ),
                FilterChip(
                  label: const Text('هذا الأسبوع'),
                  selected: false,
                  onSelected: (_) => _setPeriod('week'),
                ),
                FilterChip(
                  label: const Text('هذا الشهر'),
                  selected: false,
                  onSelected: (_) => _setPeriod('month'),
                ),
                FilterChip(
                  label: const Text('هذه السنة'),
                  selected: false,
                  onSelected: (_) => _setPeriod('year'),
                ),
                FilterChip(
                  label: const Text('استثناءات فقط'),
                  selected: _exceptionsOnly,
                  onSelected: (value) =>
                      setState(() => _exceptionsOnly = value),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                OutlinedButton.icon(
                  onPressed: () => _pickDate(true),
                  icon: const Icon(Icons.date_range),
                  label: Text('من ${_date(_from)}'),
                ),
                OutlinedButton.icon(
                  onPressed: () => _pickDate(false),
                  icon: const Icon(Icons.event),
                  label: Text('إلى ${_date(_to)}'),
                ),
                SizedBox(
                  width: 280,
                  child: DropdownButtonFormField<String>(
                    initialValue: employeeInitial,
                    decoration: const InputDecoration(
                      labelText: 'الموظف',
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      const DropdownMenuItem(
                        value: '',
                        child: Text('كل الموظفين'),
                      ),
                      ..._employees.map((employee) {
                        final id =
                            '${employee['id'] ?? employee['employeeId'] ?? ''}';
                        final name =
                            '${employee['name'] ?? employee['employeeName'] ?? employee['fullName'] ?? id}';
                        return DropdownMenuItem(value: id, child: Text(name));
                      }),
                    ],
                    onChanged: (value) {
                      setState(() => _employeeId = value ?? '');
                      _loadReport();
                    },
                  ),
                ),
                SizedBox(
                  width: 220,
                  child: DropdownButtonFormField<String>(
                    initialValue: _status,
                    decoration: const InputDecoration(
                      labelText: 'الحالة',
                      border: OutlineInputBorder(),
                    ),
                    items: const [
                      DropdownMenuItem(value: 'ALL', child: Text('كل الحالات')),
                      DropdownMenuItem(value: 'PRESENT', child: Text('حاضر')),
                      DropdownMenuItem(value: 'LATE', child: Text('متأخر')),
                      DropdownMenuItem(value: 'ABSENT', child: Text('غياب')),
                      DropdownMenuItem(value: 'LEAVE', child: Text('إجازة')),
                      DropdownMenuItem(
                        value: 'PERMISSION',
                        child: Text('استئذان'),
                      ),
                      DropdownMenuItem(value: 'REST', child: Text('راحة')),
                      DropdownMenuItem(value: 'ESCAPED', child: Text('هروب')),
                      DropdownMenuItem(
                        value: 'NOT_STARTED',
                        child: Text('لم يبدأ'),
                      ),
                      DropdownMenuItem(
                        value: 'MISSING_CHECKOUT',
                        child: Text('انصراف معلق'),
                      ),
                      DropdownMenuItem(
                        value: 'INVALID',
                        child: Text('غير صالح'),
                      ),
                      DropdownMenuItem(
                        value: 'HOLIDAY',
                        child: Text('عطلة رسمية'),
                      ),
                    ],
                    onChanged: (value) =>
                        setState(() => _status = value ?? 'ALL'),
                  ),
                ),
                FilledButton.icon(
                  onPressed: _loading ? null : _loadReport,
                  icon: const Icon(Icons.refresh),
                  label: const Text('تحديث'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _overview() {
    final daily = _list(_analytics['dailySeries']);
    final employeeDays = _int(_summary['employeeDays']);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            SizedBox(
              width: 210,
              child: _kpi(
                'الموظفون',
                _summary['employees'] ?? _summaries.length,
                Icons.people_alt_outlined,
              ),
            ),
            SizedBox(
              width: 210,
              child: _kpi(
                'سجلات الموظف/اليوم',
                employeeDays,
                Icons.fact_check_outlined,
              ),
            ),
            SizedBox(
              width: 210,
              child: _kpi(
                'ساعات العمل',
                _minutes(_summary['workedMinutes']),
                Icons.schedule_outlined,
              ),
            ),
            SizedBox(
              width: 210,
              child: _kpi(
                'الاستثناءات',
                _exceptions.length,
                Icons.warning_amber_outlined,
              ),
            ),
            SizedBox(
              width: 210,
              child: _kpi(
                'الدقائق المعفاة',
                _minutes(_summary['approvedExcusedMinutes']),
                Icons.event_available_outlined,
              ),
            ),
          ],
        ),
        if (daily.isNotEmpty) ...[
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'الاتجاه اليومي',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 8),
                  ...daily.take(14).map((item) {
                    final present = _int(item['present']);
                    final late = _int(item['late']);
                    final absent = _int(item['absent']);
                    final attended = present + late;
                    final scheduled = attended + absent;
                    final attendanceRate = scheduled == 0
                        ? 0.0
                        : attended / scheduled * 100;
                    final punctualityRate = attended == 0
                        ? 0.0
                        : present / attended * 100;
                    return ListTile(
                      dense: true,
                      title: Text('${item['attendanceDay'] ?? '—'}'),
                      subtitle: Text(
                        'حاضر: $present · متأخر: $late · غياب: $absent',
                      ),
                      trailing: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            '${attendanceRate.toStringAsFixed(1)}% حضور',
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                          Text(
                            '${punctualityRate.toStringAsFixed(1)}% انضباط',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    );
                  }),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _officialLog() {
    if (_rows.isEmpty) {
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Center(child: Text('لا توجد بيانات مطابقة للفلاتر الحالية.')),
        ),
      );
    }
    return Card(
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: DataTable(
          columns: const [
            DataColumn(label: Text('التاريخ')),
            DataColumn(label: Text('الموظف')),
            DataColumn(label: Text('الحالة')),
            DataColumn(label: Text('ملاحظات')),
            DataColumn(label: Text('الحضور')),
            DataColumn(label: Text('الانصراف')),
            DataColumn(label: Text('الساعات')),
            DataColumn(label: Text('الإذن')),
            DataColumn(label: Text('الإجازة الساعية')),
            DataColumn(label: Text('الإعفاء')),
            DataColumn(label: Text('تفاصيل')),
          ],
          rows: _rows
              .map(
                (row) => DataRow(
                  cells: [
                    DataCell(Text('${row['attendanceDay'] ?? '—'}')),
                    DataCell(
                      Text(
                        '${row['employeeName'] ?? row['employeeId'] ?? '—'}',
                      ),
                    ),
                    DataCell(
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.circle,
                            size: 8,
                            color: attendanceReportStatusColor(context, row),
                          ),
                          const SizedBox(width: 7),
                          Text(
                            _displayStatus(row),
                            style: TextStyle(
                              color: attendanceReportStatusColor(context, row),
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                    DataCell(Text(_note(row))),
                    DataCell(Text(_clock(row['checkInAt']))),
                    DataCell(Text(_clock(row['checkOutAt']))),
                    DataCell(Text(_minutes(row['workedMinutes']))),
                    DataCell(Text('${row['permissionMinutes'] ?? 0} د')),
                    DataCell(Text('${row['hourlyLeaveMinutes'] ?? 0} د')),
                    DataCell(Text('${row['approvedExcusedMinutes'] ?? 0} د')),
                    DataCell(
                      IconButton(
                        onPressed: () => _loadDetail(row),
                        icon: const Icon(Icons.open_in_new),
                      ),
                    ),
                  ],
                ),
              )
              .toList(),
        ),
      ),
    );
  }

  Widget _employeesTab() {
    if (_summaries.isEmpty)
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('لا توجد ملخصات موظفين.'),
        ),
      );
    return Card(
      child: Column(
        children: _summaries
            .map(
              (row) => ListTile(
                title: Text(
                  '${row['employeeName'] ?? row['name'] ?? row['employeeId'] ?? '—'}',
                ),
                subtitle: Text(
                  'حضور: ${row['attendance'] ?? row['present'] ?? 0} · ساعات: ${_minutes(row['workedMinutes'] ?? 0)} · إذن: ${row['permissionMinutes'] ?? 0} د · إجازة ساعية: ${row['hourlyLeaveMinutes'] ?? 0} د',
                ),
                trailing: Text('${row['lateMinutes'] ?? 0} د تأخر'),
              ),
            )
            .toList(),
      ),
    );
  }

  Widget _exceptionsTab() {
    if (_exceptions.isEmpty)
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('لا توجد استثناءات في الفترة المحددة.'),
        ),
      );
    return Card(
      child: Column(
        children: _exceptions
            .map(
              (row) => ListTile(
                title: Text(
                  '${row['employeeName'] ?? row['employeeId'] ?? '—'}',
                ),
                subtitle: Text(
                  '${row['attendanceDay'] ?? row['date'] ?? '—'} · ${row['exceptionCode'] ?? row['code'] ?? 'استثناء'}',
                ),
                trailing: Text(
                  '${row['minutes'] ?? row['lateMinutes'] ?? 0} د',
                ),
              ),
            )
            .toList(),
      ),
    );
  }

  Widget _detailCard() {
    if (_detail == null) return const SizedBox.shrink();
    final report = _map(_detail!['report']);
    final data = report.isEmpty ? _detail! : report;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'تفاصيل السجل',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Icon(
                  Icons.circle,
                  size: 8,
                  color: attendanceReportStatusColor(context, data),
                ),
                const SizedBox(width: 7),
                Text(
                  'الحالة: ${_displayStatus(data)}',
                  style: TextStyle(
                    color: attendanceReportStatusColor(context, data),
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
            Text('ملاحظات: ${_note(data)}'),
            Text('الحضور: ${_clock(data['checkInAt'])}'),
            Text('الانصراف: ${_clock(data['checkOutAt'])}'),
            Text('الساعات: ${_minutes(data['workedMinutes'])}'),
            Text('الإذن: ${data['permissionMinutes'] ?? 0} د'),
            Text('الإجازة الساعية: ${data['hourlyLeaveMinutes'] ?? 0} د'),
            Text(
              'إجمالي الدقائق المعفاة: ${data['approvedExcusedMinutes'] ?? 0} د',
            ),
            Text('التأخر: ${data['lateMinutes'] ?? 0} د'),
            Text('المبكر: ${data['earlyLeaveMinutes'] ?? 0} د'),
            Text('الإضافي: ${data['overtimeMinutes'] ?? 0} د'),
            const SizedBox(height: 10),
            const Text(
              'هذا العرض للقراءة والتدقيق فقط؛ مصدر البيانات هو محرك الحضور والتقارير المركزي.',
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _shareCsv() async {
    final rows = _allRows;
    if (rows.isEmpty) return;
    setState(() => _exporting = true);
    try {
      final buffer = StringBuffer();
      String quote(dynamic value) =>
          '"${'${value ?? ''}'.replaceAll('"', '""')}"';
      buffer.writeln(
        [
          'التاريخ',
          'الموظف',
          'الرقم الوظيفي',
          'الحالة',
          'الحضور',
          'الانصراف',
          'العمل',
          'دقائق الإذن',
          'دقائق الإجازة الساعية',
          'إجمالي الدقائق المعفاة',
          'التأخر',
          'الانصراف المبكر',
          'الإضافي',
          'الملاحظات',
        ].map(quote).join(','),
      );
      for (final row in rows) {
        buffer.writeln(
          [
            row['attendanceDay'],
            row['employeeName'],
            row['jobNumber'],
            _displayStatus(row),
            row['checkInAt'] ?? '',
            row['checkOutAt'] ?? '',
            _minutes(row['workedMinutes']),
            row['permissionMinutes'] ?? 0,
            row['hourlyLeaveMinutes'] ?? 0,
            row['approvedExcusedMinutes'] ?? 0,
            row['lateMinutes'] ?? 0,
            row['earlyLeaveMinutes'] ?? 0,
            row['overtimeMinutes'] ?? 0,
            _rowNote(row),
          ].map(quote).join(','),
        );
      }
      final fileName = 'HADIR-attendance-${_date(_from)}-${_date(_to)}.csv';
      await SharePlus.instance.share(
        ShareParams(
          files: [
            XFile.fromData(
              Uint8List.fromList(utf8.encode('\uFEFF${buffer.toString()}')),
              mimeType: 'text/csv',
              name: fileName,
            ),
          ],
          text: 'تقرير حاضر ${_date(_from)} → ${_date(_to)}',
        ),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _shareExcel() async {
    final rows = _allRows;
    if (rows.isEmpty) return;
    setState(() => _exporting = true);
    try {
      final excel = Excel.createExcel();
      excel.rename('Sheet1', 'لوحة التحكم');
      final headerStyle = CellStyle(
        backgroundColorHex: ExcelColor.fromHexString('#173F5F'),
        fontColorHex: ExcelColor.fromHexString('#FFFFFF'),
        bold: true,
        horizontalAlign: HorizontalAlign.Center,
        verticalAlign: VerticalAlign.Center,
        textWrapping: TextWrapping.WrapText,
      );

      void writeSheet(String name, List<List<String>> values) {
        final sheet = excel[name];
        sheet.isRTL = true;
        for (var rowIndex = 0; rowIndex < values.length; rowIndex++) {
          for (
            var columnIndex = 0;
            columnIndex < values[rowIndex].length;
            columnIndex++
          ) {
            final cell = sheet.cell(
              CellIndex.indexByColumnRow(
                columnIndex: columnIndex,
                rowIndex: rowIndex,
              ),
            );
            cell.value = TextCellValue(values[rowIndex][columnIndex]);
            if (rowIndex == 0 || rowIndex == 2) cell.cellStyle = headerStyle;
          }
        }
      }

      final summaries = _summaries;
      final totalPresent = _sumRows(summaries, 'present');
      final totalAbsent = _sumRows(summaries, 'absent');
      final totalLate = _sumRows(summaries, 'late');
      final totalEarly = _sumRows(summaries, 'earlyLeaveMinutes');
      final totalOpen = _sumRows(summaries, 'open');
      final totalOff = _sumRows(summaries, 'rest');
      final totalWorkDays = _sumRows(summaries, 'days');
      final attendanceDenominator = totalPresent + totalLate + totalAbsent;
      final attendanceRate = attendanceDenominator == 0
          ? 0.0
          : (totalPresent + totalLate) / attendanceDenominator;
      final days = _int(_report['days']);
      final reportType = days == 1
          ? 'يومي'
          : days <= 31
          ? 'شهري'
          : 'سنوي';
      final period = '${_date(_from)} → ${_date(_to)}';
      final sourceLabel = _sourceLabel;

      writeSheet('لوحة التحكم', [
        ['HADIR / حاضر'],
        ['الفترة', period, 'نوع التقرير', reportType],
        [
          'تاريخ إنشاء التقرير',
          '${_report['generatedAt'] ?? '—'}',
          'عدد الموظفين',
          '${summaries.length}',
        ],
        [],
        ['مؤشرات الأداء الرئيسية'],
        [
          'نسبة الحضور',
          '${(attendanceRate * 100).toStringAsFixed(1)}%',
          'أيام العمل المسجلة',
          '$totalWorkDays',
        ],
        ['حاضر', '$totalPresent', 'غياب', '$totalAbsent'],
        ['تأخر', '$totalLate', 'انصراف مبكر', '$totalEarly'],
        ['انصراف معلق', '$totalOpen', 'راحة/عطلة', '$totalOff'],
        [
          'إذن معتمد (دقائق)',
          '${_sumRows(summaries, 'permissionMinutes')}',
          'إجازة ساعية (دقائق)',
          '${_sumRows(summaries, 'hourlyLeaveMinutes')}',
        ],
        [
          'إجمالي الدقائق المعفاة',
          '${_sumRows(summaries, 'approvedExcusedMinutes')}',
        ],
        [],
        [
          'ملاحظة تشغيلية',
          'هذا الملف يمثل سجل الحضور اليومي للفترة المحددة، مع فصل أيام الغياب والراحة والعطلات.',
        ],
      ]);

      final employeeRows = summaries.map((employee) {
        final present = _int(employee['present']);
        final late = _int(employee['late']);
        final absent = _int(employee['absent']);
        final denominator = present + late + absent;
        final rate = denominator == 0 ? 0.0 : (present + late) / denominator;
        return <String>[
          '${employee['employeeName'] ?? '—'}',
          '${employee['jobNumber'] ?? ''}',
          'غير محدد',
          '${employee['days'] ?? 0}',
          '$present',
          '$absent',
          '${employee['earlyLeaveMinutes'] ?? 0}',
          '$late',
          '${employee['open'] ?? 0}',
          '${employee['rest'] ?? 0}',
          _minutes(employee['workedMinutes']),
          '${employee['permissionMinutes'] ?? 0}',
          '${employee['hourlyLeaveMinutes'] ?? 0}',
          '${employee['approvedExcusedMinutes'] ?? 0}',
          '${(rate * 100).toStringAsFixed(1)}%',
        ];
      }).toList();
      writeSheet('ملخص الموظفين', [
        ['HADIR · ملخص حضور الموظفين · $period'],
        [],
        [
          'الموظف',
          'الرقم الوظيفي',
          'نوع العمل',
          'أيام العمل',
          'حاضر',
          'غياب',
          'انصراف مبكر',
          'تأخر',
          'انصراف معلق',
          'راحة/عطلة',
          'ساعات العمل',
          'دقائق الإذن',
          'دقائق الإجازة الساعية',
          'إجمالي الدقائق المعفاة',
          'نسبة الحضور',
        ],
        ...employeeRows,
      ]);

      final detailRows = rows
          .map(
            (row) => <String>[
              '${row['employeeName'] ?? '—'}',
              '${row['jobNumber'] ?? ''}',
              'غير محدد',
              sourceLabel(row['attendanceSource']),
              '${row['attendanceDay'] ?? '—'}',
              '${row['attendanceDay'] ?? '—'}',
              _displayStatus(row),
              '${row['checkInAt'] ?? '—'}',
              '${row['checkOutAt'] ?? '—'}',
              _minutes(row['workedMinutes']),
              '${row['permissionMinutes'] ?? 0}',
              '${row['hourlyLeaveMinutes'] ?? 0}',
              '${row['approvedExcusedMinutes'] ?? 0}',
              '${row['lateMinutes'] ?? 0}',
              '${row['earlyLeaveMinutes'] ?? 0}',
              _rowNote(row),
            ],
          )
          .toList();
      writeSheet('السجل اليومي', [
        ['HADIR · السجل اليومي للحضور والانصراف · $period'],
        [],
        [
          'الموظف',
          'الرقم الوظيفي',
          'نوع العمل',
          'مصدر الحضور',
          'التاريخ',
          'اليوم',
          'الحالة',
          'وقت الحضور',
          'وقت الانصراف',
          'مدة العمل',
          'دقائق الإذن',
          'دقائق الإجازة الساعية',
          'إجمالي الدقائق المعفاة',
          'دقائق التأخر',
          'دقائق الانصراف المبكر',
          'تفصيل اليوم',
        ],
        ...detailRows,
      ]);

      final absenceRows = rows
          .where((row) => '${row['status'] ?? ''}' == 'ABSENT')
          .map(
            (row) => <String>[
              '${row['employeeName'] ?? '—'}',
              '${row['jobNumber'] ?? ''}',
              'غير محدد',
              sourceLabel(row['attendanceSource']),
              '${row['attendanceDay'] ?? '—'}',
              '${row['attendanceDay'] ?? '—'}',
              'غياب',
              _exceptionLabel(row),
            ],
          )
          .toList();
      writeSheet('أيام الغياب', [
        ['HADIR · سجل أيام الغياب · $period'],
        [],
        [
          'الموظف',
          'الرقم الوظيفي',
          'نوع العمل',
          'مصدر الحضور',
          'تاريخ الغياب',
          'اليوم',
          'الحالة',
          'سبب/تفصيل',
        ],
        ...absenceRows,
      ]);

      final analysis =
          <MapEntry<String, int>>[
              MapEntry('حاضر', _int(_summary['present'])),
              MapEntry('متأخر', _int(_summary['late'])),
              MapEntry('غياب', _int(_summary['absent'])),
              MapEntry('إجازة', _int(_summary['leave'])),
              MapEntry('استئذان', _int(_summary['permission'])),
              MapEntry('راحة', _int(_summary['rest'])),
              MapEntry('هروب', _int(_summary['escaped'])),
              MapEntry('لم يبدأ', _int(_summary['notStarted'])),
              MapEntry('غير صالح', _int(_summary['invalid'])),
            ].where((item) => item.value > 0).toList()
            ..sort((a, b) => b.value.compareTo(a.value));
      final analysisTotal = analysis.fold<int>(
        0,
        (sum, item) => sum + item.value,
      );
      final maxStatus = analysis.fold<int>(
        1,
        (maxValue, item) => item.value > maxValue ? item.value : maxValue,
      );
      writeSheet('التحليل التنفيذي', [
        ['HADIR · التحليل التنفيذي للحضور · $period'],
        [],
        ['الحالة', 'العدد', 'النسبة', 'المؤشر'],
        ...analysis.map(
          (item) => <String>[
            item.key,
            '${item.value}',
            analysisTotal == 0
                ? '0.0%'
                : '${(item.value / analysisTotal * 100).toStringAsFixed(1)}%',
            List<String>.filled(
              ((item.value / maxStatus * 45).round().clamp(0, 45)).toInt(),
              '█',
            ).join(),
          ],
        ),
      ]);

      excel.setDefaultSheet('لوحة التحكم');
      final bytes = excel.encode();
      if (bytes == null) throw StateError('تعذر إنشاء ملف Excel.');
      final fileName = 'HADIR-attendance-${_date(_from)}-${_date(_to)}.xlsx';
      await SharePlus.instance.share(
        ShareParams(
          files: [
            XFile.fromData(
              Uint8List.fromList(bytes),
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              name: fileName,
            ),
          ],
          text: 'تقرير حاضر $period',
        ),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _printOfficialRoster() async {
    final api = _api;
    if (api == null) return;
    final month =
        '${_from.year.toString().padLeft(4, '0')}-${_from.month.toString().padLeft(2, '0')}';
    final specialtyController = TextEditingController();
    final specialty = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('طباعة جدول المناوبين'),
        content: TextField(
          controller: specialtyController,
          textDirection: TextDirection.rtl,
          decoration: const InputDecoration(
            labelText: 'الاختصاص (اختياري)',
            hintText: 'اتركه فارغاً لطباعة جميع الاختصاصات',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('إلغاء'),
          ),
          FilledButton(
            onPressed: () =>
                Navigator.pop(dialogContext, specialtyController.text.trim()),
            child: const Text('متابعة'),
          ),
        ],
      ),
    );
    specialtyController.dispose();
    if (specialty == null) return;
    setState(() => _exporting = true);
    try {
      final roster = await api.dailyRoster(month: month, specialty: specialty);
      final settingsResponse = await api.settings();
      final settings = _map(
        settingsResponse['settings'] ??
            settingsResponse['data'] ??
            settingsResponse,
      );
      final brandName =
          '${settings['brandName'] ?? settings['companyName'] ?? 'حاضر'}'
              .trim();
      final watermarkText = '${settings['watermarkText'] ?? brandName}'.trim();
      final organization =
          '${settings['organizationName'] ?? settings['organization'] ?? brandName}'
              .trim();
      final department =
          '${settings['departmentName'] ?? settings['department'] ?? 'قسم المناوبات'}'
              .trim();
      final reference = '${settings['rosterReference'] ?? 'بـــــلا'}'.trim();
      final signature =
          '${settings['rosterSignature'] ?? settings['managerName'] ?? 'رئيس القسم'}'
              .trim();
      final logoUrl = '${settings['brandLogo'] ?? ''}'.trim();
      final regular = await PdfGoogleFonts.cairoRegular();
      final bold = await PdfGoogleFonts.cairoBold();
      pw.MemoryImage? logo;
      if (logoUrl.isNotEmpty) {
        final response = await api.dio.get<List<int>>(
          logoUrl,
          options: Options(responseType: ResponseType.bytes),
        );
        if (response.data != null && response.data!.isNotEmpty)
          logo = pw.MemoryImage(Uint8List.fromList(response.data!));
      }
      final assignments = _list(roster['assignments']);
      final daysInMonth = DateTime(_from.year, _from.month + 1, 0).day;
      final pdf = pw.Document();
      pw.Widget text(String value, {bool strong = false, double size = 11}) =>
          pw.Text(
            value,
            textDirection: pw.TextDirection.rtl,
            textAlign: pw.TextAlign.center,
            style: pw.TextStyle(font: strong ? bold : regular, fontSize: size),
          );
      pw.Widget cell(String value, {bool header = false}) => pw.Container(
        alignment: pw.Alignment.center,
        padding: pw.EdgeInsets.symmetric(
          horizontal: 2 * PdfPageFormat.mm,
          vertical: 2.4 * PdfPageFormat.mm,
        ),
        color: header ? PdfColor.fromInt(0xffe2e8f0) : null,
        child: text(value, strong: header, size: header ? 10 : 10),
        decoration: pw.BoxDecoration(
          border: pw.Border.all(
            color: PdfColor.fromInt(0xff334155),
            width: .25 * PdfPageFormat.mm,
          ),
        ),
      );
      for (var day = 1; day <= daysInMonth; day++) {
        final date =
            '${_from.year.toString().padLeft(4, '0')}-${_from.month.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}';
        final rows = assignments
            .where((item) => '${item['rosterDate'] ?? ''}' == date)
            .toList();
        pdf.addPage(
          pw.Page(
            pageFormat: PdfPageFormat.a4,
            margin: pw.EdgeInsets.fromLTRB(
              12 * PdfPageFormat.mm,
              10 * PdfPageFormat.mm,
              12 * PdfPageFormat.mm,
              12 * PdfPageFormat.mm,
            ),
            build: (_) => pw.Directionality(
              textDirection: pw.TextDirection.rtl,
              child: pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.stretch,
                children: [
                  if (logo != null)
                    pw.Center(
                      child: pw.SizedBox(
                        width: 24 * PdfPageFormat.mm,
                        height: 24 * PdfPageFormat.mm,
                        child: pw.Image(logo, fit: pw.BoxFit.contain),
                      ),
                    ),
                  text('الجمهورية العربية السورية', strong: true, size: 13),
                  text(organization, strong: true, size: 12),
                  text(department, strong: true, size: 12),
                  if (logo != null)
                    pw.Opacity(
                      opacity: .075,
                      child: pw.SizedBox(
                        height: 18 * PdfPageFormat.mm,
                        child: pw.Image(logo, fit: pw.BoxFit.contain),
                      ),
                    ),
                  pw.SizedBox(height: 2 * PdfPageFormat.mm),
                  pw.Row(
                    children: [
                      pw.Expanded(
                        child: pw.Container(
                          height: .25 * PdfPageFormat.mm,
                          color: PdfColor.fromInt(0xff111827),
                        ),
                      ),
                      pw.Padding(
                        padding: pw.EdgeInsets.symmetric(
                          horizontal: 3 * PdfPageFormat.mm,
                        ),
                        child: text('★ ★ ★', strong: true, size: 10),
                      ),
                      pw.Expanded(
                        child: pw.Container(
                          height: .25 * PdfPageFormat.mm,
                          color: PdfColor.fromInt(0xff16824a),
                        ),
                      ),
                    ],
                  ),
                  pw.SizedBox(height: 2 * PdfPageFormat.mm),
                  pw.Center(
                    child: text('$brandName · $watermarkText', size: 8),
                  ),
                  pw.Divider(color: PdfColor.fromInt(0xff111827)),
                  pw.Row(
                    mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                    children: [
                      text('الرقم: $reference', strong: true, size: 10),
                      text('التاريخ: $date', strong: true, size: 10),
                    ],
                  ),
                  pw.SizedBox(height: 7 * PdfPageFormat.mm),
                  text(
                    'جدول بأسماء المناوبين في $department',
                    strong: true,
                    size: 14,
                  ),
                  if (specialty.isNotEmpty)
                    pw.Padding(
                      padding: pw.EdgeInsets.only(top: 2 * PdfPageFormat.mm),
                      child: text(
                        'الاختصاص: $specialty',
                        strong: true,
                        size: 11,
                      ),
                    ),
                  pw.SizedBox(height: 6 * PdfPageFormat.mm),
                  pw.Table(
                    border: pw.TableBorder.all(
                      color: PdfColor.fromInt(0xff334155),
                      width: .3 * PdfPageFormat.mm,
                    ),
                    columnWidths: const {
                      0: pw.FlexColumnWidth(2.2),
                      1: pw.FlexColumnWidth(1.8),
                      2: pw.FlexColumnWidth(1.4),
                      3: pw.FlexColumnWidth(2),
                    },
                    children: [
                      pw.TableRow(
                        children: [
                          cell('الاسم الثلاثي', header: true),
                          cell('الصفة', header: true),
                          cell('رقم الهاتف', header: true),
                          cell('ملاحظات', header: true),
                        ],
                      ),
                      ...rows.map(
                        (item) => pw.TableRow(
                          children: [
                            cell('${item['employeeName'] ?? '—'}'),
                            cell('${item['position'] ?? 'مناوب'}'),
                            cell('${item['phone'] ?? '—'}'),
                            cell('${item['notes'] ?? '—'}'),
                          ],
                        ),
                      ),
                    ],
                  ),
                  if (rows.isEmpty)
                    pw.Padding(
                      padding: pw.EdgeInsets.only(top: 8 * PdfPageFormat.mm),
                      child: text(
                        'لا يوجد مناوبون مسجلون لهذا اليوم.',
                        size: 11,
                      ),
                    ),
                  pw.Spacer(),
                  pw.Align(
                    alignment: pw.Alignment.centerLeft,
                    child: pw.Column(
                      children: [
                        text('رئيس القسم', strong: true, size: 11),
                        pw.SizedBox(height: 5 * PdfPageFormat.mm),
                        text(signature, strong: true, size: 11),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      }
      await Printing.layoutPdf(
        name: 'HADIR-roster-$month.pdf',
        onLayout: (_) => pdf.save(),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _print() async {
    final rows = _allRows;
    final api = _api;
    if (rows.isEmpty || api == null) return;
    setState(() => _exporting = true);
    try {
      final settingsResponse = await api.settings();
      final settings = _map(
        settingsResponse['settings'] ??
            settingsResponse['data'] ??
            settingsResponse,
      );
      final brandName =
          '${settings['brandName'] ?? settings['companyName'] ?? 'HADIR'}'
              .trim();
      final logoUrl = '${settings['brandLogo'] ?? ''}'.trim();
      final regular = await PdfGoogleFonts.cairoRegular();
      final bold = await PdfGoogleFonts.cairoBold();

      pw.MemoryImage? logo;
      if (logoUrl.isNotEmpty) {
        final logoResponse = await api.dio.get<List<int>>(
          logoUrl,
          options: Options(responseType: ResponseType.bytes),
        );
        final logoBytes = logoResponse.data;
        if (logoBytes == null || logoBytes.isEmpty) {
          throw StateError('تعذر تحميل شعار الجهة للطباعة.');
        }
        logo = pw.MemoryImage(Uint8List.fromList(logoBytes));
      }

      final pdf = pw.Document();
      final isDaily = _int(_report['days']) == 1;
      final reportTitle = isDaily
          ? 'سجل الحضور والانصراف اليومي'
          : 'سجل الحضور والانصراف للفترة';
      final reportDate = isDaily
          ? _date(_from)
          : '${_date(_from)} → ${_date(_to)}';

      pw.Widget cell(
        String value, {
        bool header = false,
        bool emphasize = false,
        pw.Widget? child,
      }) {
        return pw.Container(
          alignment: pw.Alignment.center,
          padding: pw.EdgeInsets.symmetric(
            horizontal: 1.4 * PdfPageFormat.mm,
            vertical: 1.6 * PdfPageFormat.mm,
          ),
          decoration: pw.BoxDecoration(
            color: header ? PdfColor.fromInt(0xffe2e8f0) : null,
            border: pw.Border.all(
              color: PdfColor.fromInt(0xff475569),
              width: 0.25 * PdfPageFormat.mm,
            ),
          ),
          child:
              child ??
              pw.Text(
                value,
                textAlign: pw.TextAlign.center,
                textDirection: pw.TextDirection.rtl,
                style: pw.TextStyle(
                  font: header || emphasize ? bold : regular,
                  fontSize: 10.5,
                  color: PdfColor.fromInt(header ? 0xff0f172a : 0xff111827),
                ),
              ),
        );
      }

      pw.Widget statusCell(Map<String, dynamic> row) {
        final accent = attendanceReportStatusColor(context, row);
        return cell(
          '',
          child: pw.Container(
            constraints: pw.BoxConstraints(minWidth: 22 * PdfPageFormat.mm),
            alignment: pw.Alignment.center,
            child: pw.Text(
              _displayStatus(row),
              textAlign: pw.TextAlign.center,
              textDirection: pw.TextDirection.rtl,
              style: pw.TextStyle(
                font: bold,
                fontSize: 10.5,
                color: PdfColor.fromInt(accent.toARGB32()),
              ),
            ),
          ),
        );
      }

      final tableRows = <pw.TableRow>[
        pw.TableRow(
          children: [
            cell('ت', header: true),
            cell('الاختصاص', header: true),
            cell('اسم الموظف', header: true),
            cell('الحالة', header: true),
            cell('الحضور', header: true),
            cell('الانصراف', header: true),
            cell('ملاحظات', header: true),
          ],
        ),
        ...rows.asMap().entries.map((entry) {
          final index = entry.key;
          final row = entry.value;
          final employeeId = '${row['employeeId'] ?? ''}';
          Map<String, dynamic>? employee;
          for (final candidate in _employees) {
            if ('${candidate['id'] ?? candidate['employeeId'] ?? ''}' ==
                employeeId) {
              employee = candidate;
              break;
            }
          }
          final specialty = employee == null
              ? '${row['specialty'] ?? row['jobTitle'] ?? '—'}'
              : '${employee['specialty'] ?? employee['jobTitle'] ?? employee['position'] ?? '—'}';
          return pw.TableRow(
            children: [
              cell('${index + 1}'),
              cell(specialty),
              cell(
                '${row['employeeName'] ?? row['name'] ?? '—'}',
                emphasize: true,
              ),
              statusCell(row),
              cell(_clock(row['checkInAt'])),
              cell(_clock(row['checkOutAt'])),
              cell(_rowNote(row)),
            ],
          );
        }),
      ];

      pdf.addPage(
        pw.MultiPage(
          pageFormat: PdfPageFormat.a4,
          margin: pw.EdgeInsets.all(6 * PdfPageFormat.mm),
          build: (_) => [
            pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.center,
              children: [
                if (logo != null)
                  pw.Container(
                    width: 31 * PdfPageFormat.mm,
                    height: 31 * PdfPageFormat.mm,
                    margin: pw.EdgeInsets.only(bottom: 2 * PdfPageFormat.mm),
                    child: pw.Image(logo, fit: pw.BoxFit.contain),
                  ),
                pw.SizedBox(
                  width: double.infinity,
                  child: pw.Text(
                    brandName.isEmpty ? 'HADIR' : brandName,
                    textAlign: pw.TextAlign.center,
                    textDirection: pw.TextDirection.rtl,
                    style: pw.TextStyle(
                      font: bold,
                      fontSize: 20,
                      color: PdfColor.fromInt(0xff111827),
                    ),
                  ),
                ),
                pw.SizedBox(height: 1.5 * PdfPageFormat.mm),
                pw.Text(
                  '$reportTitle · $reportDate',
                  textAlign: pw.TextAlign.center,
                  textDirection: pw.TextDirection.rtl,
                  style: pw.TextStyle(
                    font: bold,
                    fontSize: 15,
                    color: PdfColor.fromInt(0xff111827),
                  ),
                ),
                pw.SizedBox(height: 7 * PdfPageFormat.mm),
              ],
            ),
            pw.Container(
              decoration: pw.BoxDecoration(
                border: pw.Border.all(
                  color: PdfColor.fromInt(0xff111827),
                  width: 0.45 * PdfPageFormat.mm,
                ),
              ),
              child: pw.Table(
                defaultVerticalAlignment: pw.TableCellVerticalAlignment.middle,
                columnWidths: {
                  0: pw.FixedColumnWidth(9 * PdfPageFormat.mm),
                  1: pw.FixedColumnWidth(29 * PdfPageFormat.mm),
                  2: pw.FixedColumnWidth(42 * PdfPageFormat.mm),
                  3: pw.FixedColumnWidth(24 * PdfPageFormat.mm),
                  4: pw.FixedColumnWidth(24 * PdfPageFormat.mm),
                  5: pw.FixedColumnWidth(24 * PdfPageFormat.mm),
                  6: const pw.FlexColumnWidth(),
                },
                children: tableRows,
              ),
            ),
          ],
        ),
      );

      await Printing.layoutPdf(
        name: 'HADIR-attendance-${_date(_from)}-${_date(_to)}.pdf',
        onLayout: (_) => pdf.save(),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    const tabs = <String>[
      'نظرة تنفيذية',
      'السجل الرسمي',
      'الموظفون',
      'الاستثناءات',
    ];
    final body = <Widget>[
      _overview(),
      _officialLog(),
      _employeesTab(),
      _exceptionsTab(),
    ][_tab];
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: const Text(
            'مركز التقارير والحضور',
            style: TextStyle(fontWeight: FontWeight.w900),
          ),
          actions: [
            IconButton(
              onPressed: _exporting || _allRows.isEmpty ? null : _print,
              tooltip: 'PDF / طباعة',
              icon: const Icon(Icons.print_outlined),
            ),
            PopupMenuButton<String>(
              enabled: !_exporting,
              onSelected: (value) {
                if (value == 'excel') {
                  _shareExcel();
                } else if (value == 'csv') {
                  _shareCsv();
                } else {
                  _printOfficialRoster();
                }
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'excel', child: Text('تصدير Excel')),
                PopupMenuItem(value: 'csv', child: Text('تصدير CSV')),
                PopupMenuItem(
                  value: 'roster',
                  child: Text('طباعة جدول المناوبين الشهري'),
                ),
              ],
            ),
          ],
        ),
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) => Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1500),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _filters(),
                      if (_error != null)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          child: Text(
                            _error!,
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                        ),
                      if (_loading)
                        const Padding(
                          padding: EdgeInsets.all(12),
                          child: LinearProgressIndicator(),
                        ),
                      const SizedBox(height: 6),
                      SegmentedButton<int>(
                        segments: [
                          for (var index = 0; index < tabs.length; index++)
                            ButtonSegment(
                              value: index,
                              label: Text(tabs[index]),
                            ),
                        ],
                        selected: {_tab},
                        onSelectionChanged: (selection) =>
                            setState(() => _tab = selection.first),
                      ),
                      const SizedBox(height: 14),
                      body,
                      const SizedBox(height: 14),
                      _detailCard(),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
