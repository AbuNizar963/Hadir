import 'dart:typed_data';

import 'package:excel/excel.dart' hide Border;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';

class AdminHrReportsPage extends StatefulWidget {
  const AdminHrReportsPage({super.key});

  @override
  State<AdminHrReportsPage> createState() => _AdminHrReportsPageState();
}

class _AdminHrReportsPageState extends State<AdminHrReportsPage> {
  HadirApi? _api;
  DateTime _from = DateTime(HadirTime.now().year, HadirTime.now().month, 1);
  DateTime _to = DateTime(HadirTime.now().year, HadirTime.now().month, HadirTime.now().day);
  Map<String, dynamic> _report = <String, dynamic>{};
  List<Map<String, dynamic>> _employees = [];
  List<Map<String, dynamic>> _leaveTypes = [];
  String _employeeId = '';
  String _leaveTypeId = '';
  String _tab = 'requests';
  bool _loading = true;
  bool _exporting = false;
  String? _error;

  Map<String, dynamic> _map(dynamic value) =>
      value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

  List<Map<String, dynamic>> _rows(dynamic value) => value is List
      ? value.whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList()
      : <Map<String, dynamic>>[];

  int _int(dynamic value) => value is num ? value.toInt() : int.tryParse('$value') ?? 0;

  String _date(DateTime value) =>
      '${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-${value.day.toString().padLeft(2, '0')}';

  String _minutes(dynamic value) {
    final minutes = _int(value).abs();
    return '${minutes ~/ 60}س ${minutes % 60}د';
  }

  String _leaveStatusLabel(Map<String, dynamic> row) {
    if (row['status'] != 'returned') return _label(row['status']);
    if (row['completed_at'] != null) return 'مكتمل';
    if (row['actual_return_at'] != null) return 'عودة مبكرة';
    return 'معاد للتعديل';
  }

  String _label(dynamic value) {
    const labels = <String, String>{
      'pending': 'قيد المراجعة',
      'approved': 'معتمد',
      'extended': 'ممدد',
      'returned': 'مغلق/معاد',
      'rejected': 'مرفوض',
      'cancelled': 'ملغى',
      'partially_cancelled': 'ملغى جزئياً',
      'accrual': 'استحقاق',
      'consumption': 'استهلاك',
      'restoration': 'استعادة',
      'expiry': 'انتهاء',
      'adjustment': 'تسوية',
    };
    return labels['$value'] ?? '$value';
  }

  String _stamp(dynamic value) {
    if (value == null || '$value'.isEmpty) return '—';
    final parsed = HadirTime.fromTimestamp(value);
    if (parsed == null) return '$value';
    return '${parsed.year.toString().padLeft(4, '0')}-${parsed.month.toString().padLeft(2, '0')}-${parsed.day.toString().padLeft(2, '0')} ${parsed.hour.toString().padLeft(2, '0')}:${parsed.minute.toString().padLeft(2, '0')}';
  }

  List<Map<String, dynamic>> get _currentRows {
    switch (_tab) {
      case 'balances':
        return _rows(_report['balances']);
      case 'movements':
        return _rows(_report['movements']);
      case 'permissions':
        return _rows(_report['permissions']);
      default:
        return _rows(_report['requests']);
    }
  }

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty) throw StateError('انتهت جلسة الإدارة.');
      _api = HadirApi(token: token);
      try {
        final results = await Future.wait([_api!.employees(), _api!.hrLeaveTypes()]);
        if (!mounted) return;
        setState(() {
          _employees = results[0].whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList();
          _leaveTypes = results[1].whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList();
        });
      } catch (_) {
        // Report access remains available if optional filter lists are unavailable.
      }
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
    final api = _api;
    if (api == null) return;
    if (_from.isAfter(_to)) {
      setState(() => _error = 'حدد فترة زمنية صحيحة.');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final report = await api.hrLeaveReport(from: _date(_from), to: _date(_to), employeeId: _employeeId, leaveTypeId: _leaveTypeId);
      if (!mounted) return;
      setState(() {
        _report = report;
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

  Future<void> _pickDate(bool start) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: start ? _from : _to,
      firstDate: DateTime(2020),
      lastDate: HadirTime.now().add(const Duration(days: 365)),
      locale: const Locale('ar'),
    );
    if (!mounted || picked == null) return;
    setState(() {
      if (start) {
        _from = picked;
      } else {
        _to = picked;
      }
    });
    await _load();
  }

  Future<void> _exportExcel() async {
    if (_currentRows.isEmpty) return;
    setState(() => _exporting = true);
    try {
      final excel = Excel.createExcel();
      excel.rename('Sheet1', 'تقرير الموارد البشرية');
      final sheet = excel['تقرير الموارد البشرية'];
      sheet.isRTL = true;
      final rows = <List<String>>[];
      switch (_tab) {
        case 'balances':
          rows.add(['الموظف', 'الرقم الوظيفي', 'نوع الإجازة', 'بداية الفترة', 'نهاية الفترة', 'الافتتاحي', 'المستحق', 'المستهلك', 'المعاد', 'الختامي']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['jobNumber'] ?? ''}', '${row['leaveTypeName'] ?? ''}', '${row['periodStart'] ?? ''}', '${row['periodEnd'] ?? ''}', '${row['openingMinutes'] ?? 0}', '${row['accruedMinutes'] ?? 0}', '${row['consumedMinutes'] ?? 0}', '${row['restoredMinutes'] ?? 0}', '${row['closingMinutes'] ?? 0}']);
          }
          break;
        case 'movements':
          rows.add(['الموظف', 'نوع الإجازة', 'الحركة', 'المقدار بالدقائق', 'الرصيد بعدها', 'التاريخ', 'السبب', 'المنفذ']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['leaveTypeName'] ?? ''}', _label(row['eventType']), '${row['amountMinutes'] ?? 0}', '${row['balanceAfterMinutes'] ?? 0}', '${row['occurredAt'] ?? ''}', '${row['reason'] ?? ''}', '${row['actorId'] ?? ''}']);
          }
          break;
        case 'permissions':
          rows.add(['الموظف', 'معرف الطلب', 'البداية', 'النهاية', 'المنطقة الزمنية', 'القرار', 'المراجع', 'تاريخ المراجعة']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['requestId'] ?? ''}', '${row['startAt'] ?? ''}', '${row['endAt'] ?? ''}', '${row['timezone'] ?? ''}', _label(row['decision'] ?? 'pending'), '${row['reviewerId'] ?? ''}', '${row['reviewedAt'] ?? ''}']);
          }
          break;
        default:
          rows.add(['الموظف', 'الرقم الوظيفي', 'نوع الإجازة', 'البداية', 'النهاية', 'الدقائق المطلوبة', 'الحالة', 'السبب']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['jobNumber'] ?? ''}', '${row['leaveTypeName'] ?? ''}', '${row['start_at'] ?? ''}', '${row['effective_end_at'] ?? row['end_at'] ?? ''}', '${row['requested_minutes'] ?? 0}', _leaveStatusLabel(row), '${row['reason'] ?? ''}']);
          }
      }
      final header = CellStyle(
        bold: true,
        backgroundColorHex: ExcelColor.fromHexString('#173F5F'),
        fontColorHex: ExcelColor.fromHexString('#FFFFFF'),
        horizontalAlign: HorizontalAlign.Center,
        verticalAlign: VerticalAlign.Center,
        textWrapping: TextWrapping.WrapText,
      );
      for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        for (var columnIndex = 0; columnIndex < rows[rowIndex].length; columnIndex++) {
          final cell = sheet.cell(CellIndex.indexByColumnRow(columnIndex: columnIndex, rowIndex: rowIndex));
          cell.value = TextCellValue(rows[rowIndex][columnIndex]);
          if (rowIndex == 0) cell.cellStyle = header;
        }
      }
      final bytes = excel.encode();
      if (bytes == null) throw StateError('تعذر إنشاء ملف Excel.');
      final fileName = 'HADIR-HR-$_tab-${_date(_from)}-${_date(_to)}.xlsx';
      await SharePlus.instance.share(ShareParams(
        files: [XFile.fromData(Uint8List.fromList(bytes), mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: fileName)],
        text: 'تقرير الموارد البشرية ${_date(_from)} → ${_date(_to)}',
      ));
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(HadirApi.errorMessage(error))));
      }
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _exportPdf() async {
    if (_currentRows.isEmpty) return;
    setState(() => _exporting = true);
    try {
      final regular = await PdfGoogleFonts.cairoRegular();
      final bold = await PdfGoogleFonts.cairoBold();
      final headers = <String>[];
      final rows = <List<String>>[];
      switch (_tab) {
        case 'balances':
          headers.addAll(['الموظف', 'الرقم الوظيفي', 'نوع الإجازة', 'الفترة', 'الافتتاحي', 'المستحق', 'المستهلك', 'المعاد', 'الختامي']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['jobNumber'] ?? ''}', '${row['leaveTypeName'] ?? ''}', '${row['periodStart'] ?? ''} – ${row['periodEnd'] ?? ''}', _minutes(row['openingMinutes']), _minutes(row['accruedMinutes']), _minutes(row['consumedMinutes']), _minutes(row['restoredMinutes']), _minutes(row['closingMinutes'])]);
          }
          break;
        case 'movements':
          headers.addAll(['الموظف', 'نوع الإجازة', 'الحركة', 'المقدار', 'الرصيد بعدها', 'التاريخ', 'السبب']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['leaveTypeName'] ?? ''}', _label(row['eventType']), _minutes(row['amountMinutes']), _minutes(row['balanceAfterMinutes']), '${row['occurredAt'] ?? ''}', '${row['reason'] ?? ''}']);
          }
          break;
        case 'permissions':
          headers.addAll(['الموظف', 'الفترة', 'المنطقة الزمنية', 'القرار', 'المراجع', 'تاريخ المراجعة']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['startAt'] ?? ''} – ${row['endAt'] ?? ''}', '${row['timezone'] ?? ''}', _label(row['decision'] ?? 'pending'), '${row['reviewerId'] ?? ''}', '${row['reviewedAt'] ?? ''}']);
          }
          break;
        default:
          headers.addAll(['الموظف', 'الرقم الوظيفي', 'نوع الإجازة', 'البداية', 'النهاية', 'المدة', 'الحالة', 'السبب']);
          for (final row in _currentRows) {
            rows.add(['${row['employeeName'] ?? ''}', '${row['jobNumber'] ?? ''}', '${row['leaveTypeName'] ?? ''}', '${row['start_at'] ?? ''}', '${row['effective_end_at'] ?? row['end_at'] ?? ''}', _minutes(row['requested_minutes']), _leaveStatusLabel(row), '${row['reason'] ?? ''}']);
          }
      }
      final pdf = pw.Document();
      pdf.addPage(pw.MultiPage(
        pageFormat: PdfPageFormat.a4.landscape,
        margin: const pw.EdgeInsets.all(18),
        theme: pw.ThemeData.withFont(base: regular, bold: bold),
        textDirection: pw.TextDirection.rtl,
        build: (context) => [
          pw.Text('حاضر — تقرير الموارد البشرية', style: pw.TextStyle(font: bold, fontSize: 20)),
          pw.SizedBox(height: 5),
          pw.Text('القسم: ${_tab == 'requests' ? 'طلبات الإجازات' : _tab == 'balances' ? 'الأرصدة' : _tab == 'movements' ? 'حركات الرصيد' : 'الأذونات الزمنية'}'),
          pw.Text('الفترة: ${_date(_from)} – ${_date(_to)}'),
          pw.SizedBox(height: 12),
          pw.Table(
            border: pw.TableBorder.all(color: PdfColors.blueGrey200, width: .35),
            defaultVerticalAlignment: pw.TableCellVerticalAlignment.middle,
            children: [
              pw.TableRow(
                decoration: pw.BoxDecoration(color: PdfColor.fromInt(0xff173f5f)),
                children: headers.map((header) => pw.Padding(
                  padding: const pw.EdgeInsets.all(4),
                  child: pw.Text(header, textAlign: pw.TextAlign.right, style: pw.TextStyle(font: bold, fontSize: 8, color: PdfColors.white)),
                )).toList(),
              ),
              ...rows.map((row) => pw.TableRow(
                children: row.map((cell) => pw.Padding(
                  padding: const pw.EdgeInsets.all(4),
                  child: pw.Text(cell, textAlign: pw.TextAlign.right, style: pw.TextStyle(font: regular, fontSize: 7)),
                )).toList(),
              )),
            ],
          ),
        ],
      ));
      await Printing.layoutPdf(
        name: 'HADIR-HR-$_tab-${_date(_from)}-${_date(_to)}.pdf',
        onLayout: (_) => pdf.save(),
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(HadirApi.errorMessage(error))));
      }
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Widget _metric(String title, dynamic value) => Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: Theme.of(context).textTheme.bodySmall),
              const SizedBox(height: 8),
              Text('$value', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
            ],
          ),
        ),
      );

  Widget _rowCard(Map<String, dynamic> row) {
    final title = '${row['employeeName'] ?? '—'}';
    String subtitle;
    String detail;
    switch (_tab) {
      case 'balances':
        subtitle = '${row['leaveTypeName'] ?? '—'} · ${row['periodStart'] ?? ''} – ${row['periodEnd'] ?? ''}';
        detail = 'الرصيد: ${_minutes(row['closingMinutes'])} · المستحق: ${_minutes(row['accruedMinutes'])} · المستهلك: ${_minutes(row['consumedMinutes'])}';
        break;
      case 'movements':
        subtitle = '${row['leaveTypeName'] ?? '—'} · ${_label(row['eventType'])}';
        detail = '${_minutes(row['amountMinutes'])} · الرصيد بعدها: ${_minutes(row['balanceAfterMinutes'])} · ${row['reason'] ?? ''}';
        break;
      case 'permissions':
        subtitle = '${_stamp(row['startAt'])} – ${_stamp(row['endAt'])}';
        detail = '${row['timezone'] ?? ''} · ${_label(row['decision'] ?? 'pending')} · ${row['reviewerId'] ?? '—'}';
        break;
      default:
        subtitle = '${row['leaveTypeName'] ?? '—'} · ${_stamp(row['start_at'])} – ${_stamp(row['effective_end_at'] ?? row['end_at'])}';
        detail = '${_leaveStatusLabel(row)} · ${_minutes(row['requested_minutes'])} · ${row['reason'] ?? ''}';
    }
    return Card(
      child: ListTile(
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 5),
          child: Text('$subtitle\n$detail'),
        ),
        isThreeLine: true,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final summary = _map(_report['summary']);
    final tabs = <(String, String)>[
      ('requests', 'الطلبات'),
      ('balances', 'الأرصدة'),
      ('movements', 'الحركات'),
      ('permissions', 'الأذونات'),
    ];
    return Scaffold(
      appBar: AppBar(
        title: const Text('تقارير الموارد البشرية'),
        actions: [
          IconButton(onPressed: _loading ? null : _load, icon: const Icon(Icons.refresh), tooltip: 'تحديث'),
          IconButton(onPressed: _exporting || _currentRows.isEmpty ? null : _exportExcel, icon: const Icon(Icons.file_download_outlined), tooltip: 'تصدير Excel'),
          IconButton(onPressed: _exporting || _currentRows.isEmpty ? null : _exportPdf, icon: const Icon(Icons.picture_as_pdf_outlined), tooltip: 'تصدير PDF'),
        ],
      ),
      body: Directionality(
        textDirection: TextDirection.rtl,
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(12),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      OutlinedButton.icon(onPressed: () => _pickDate(true), icon: const Icon(Icons.calendar_today), label: Text('من ${_date(_from)}')),
                      OutlinedButton.icon(onPressed: () => _pickDate(false), icon: const Icon(Icons.event), label: Text('إلى ${_date(_to)}')),
                      SizedBox(
                        width: 220,
                        child: DropdownButtonFormField<String>(
                          initialValue: _employeeId,
                          isExpanded: true,
                          decoration: const InputDecoration(labelText: 'الموظف', border: OutlineInputBorder(), isDense: true),
                          items: [
                            const DropdownMenuItem(value: '', child: Text('جميع الموظفين')),
                            ..._employees.map((row) => DropdownMenuItem(
                              value: '${row['id']}',
                              child: Text('${row['name'] ?? row['id']} · ${row['job_number'] ?? row['jobNumber'] ?? ''}', overflow: TextOverflow.ellipsis),
                            )),
                          ],
                          onChanged: _loading ? null : (value) {
                            setState(() => _employeeId = value ?? '');
                            _load();
                          },
                        ),
                      ),
                      SizedBox(
                        width: 220,
                        child: DropdownButtonFormField<String>(
                          initialValue: _leaveTypeId,
                          isExpanded: true,
                          decoration: const InputDecoration(labelText: 'نوع الإجازة', border: OutlineInputBorder(), isDense: true),
                          items: [
                            const DropdownMenuItem(value: '', child: Text('جميع الأنواع')),
                            ..._leaveTypes.map((row) => DropdownMenuItem(
                              value: '${row['id']}',
                              child: Text('${row['name'] ?? row['id']}', overflow: TextOverflow.ellipsis),
                            )),
                          ],
                          onChanged: _loading ? null : (value) {
                            setState(() => _leaveTypeId = value ?? '');
                            _load();
                          },
                        ),
                      ),
                      FilledButton.icon(onPressed: _loading ? null : _load, icon: const Icon(Icons.search), label: const Text('عرض التقرير')),
                    ],
                  ),
                ),
              ),
              if (_error != null)
                Card(color: Theme.of(context).colorScheme.errorContainer, child: Padding(padding: const EdgeInsets.all(12), child: Text(_error!))),
              if (_report['truncated'] == true)
                Card(
                  color: Theme.of(context).colorScheme.tertiaryContainer,
                  child: const Padding(
                    padding: EdgeInsets.all(12),
                    child: Text('تم بلوغ حد السجلات المعروضة؛ هذه النتائج جزئية وليست إجمالي الفترة. ضيّق الفترة أو حدّد موظفاً أو نوع إجازة للحصول على نتائج أدق.'),
                  ),
                ),
              if (summary.isNotEmpty) ...[
                GridView.count(
                  crossAxisCount: MediaQuery.sizeOf(context).width > 650 ? 4 : 2,
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  childAspectRatio: 1.8,
                  children: [
                    _metric('طلبات الإجازة', summary['requests'] ?? 0),
                    _metric('قيد المراجعة', summary['pending'] ?? 0),
                    _metric('معتمد', summary['approved'] ?? 0),
                    _metric('مكتمل', summary['completed'] ?? 0),
                    _metric('عودة مبكرة', summary['earlyReturned'] ?? 0),
                    _metric('معاد للتعديل', summary['returnedForEdit'] ?? 0),
                    _metric('مرفوض', summary['rejected'] ?? 0),
                    _metric('الرصيد الختامي', _minutes(summary['closingBalanceMinutes'])),
                    _metric('المستحق', _minutes(summary['accruedMinutes'])),
                    _metric('المستهلك', _minutes(summary['consumedMinutes'])),
                    _metric('دقائق الأذونات المعتمدة', _minutes(summary['permissionMinutes'])),
                    _metric('الأذونات المعتمدة', summary['approvedPermissionIntervals'] ?? 0),
                    _metric('الأذونات قيد المراجعة', summary['pendingPermissionIntervals'] ?? 0),
                    _metric('الأذونات المرفوضة', summary['rejectedPermissionIntervals'] ?? 0),
                  ],
                ),
              ],
              const SizedBox(height: 8),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (final tab in tabs)
                      Padding(
                        padding: const EdgeInsetsDirectional.only(end: 6),
                        child: ChoiceChip(
                          label: Text(tab.$2),
                          selected: _tab == tab.$1,
                          onSelected: (_) => setState(() => _tab = tab.$1),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              if (_loading)
                const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
              else if (_currentRows.isEmpty)
                const Padding(padding: EdgeInsets.all(24), child: Center(child: Text('لا توجد سجلات في الفترة المحددة.')))
              else
                for (final row in _currentRows) _rowCard(row),
              if (_map(_report['period']).isNotEmpty)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Text('الفترة ${_date(_from)} – ${_date(_to)} · ${_currentRows.length} سجل', textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
