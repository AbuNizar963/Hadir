import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';

/// Mobile daily-roster workspace aligned with the shared web workflow.
class AdminDailyRosterPage extends StatefulWidget {
  const AdminDailyRosterPage({super.key});

  @override
  State<AdminDailyRosterPage> createState() => _AdminDailyRosterPageState();
}

class _AdminDailyRosterPageState extends State<AdminDailyRosterPage> {
  HadirApi? _api;
  DateTime _month = DateTime(HadirTime.now().year, HadirTime.now().month);
  String _specialty = '';
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _assignments = [];
  List<Map<String, dynamic>> _templates = [];
  Map<String, dynamic>? _approval;
  List<String> _specialties = [];
  List<Map<String, dynamic>> _employees = [];
  Map<String, List<String>> _eligibleDates = {};
  List<String> _selectedSpecialties = [];
  Map<String, List<String>> _selectedEmployees = {};
  bool _isOwner = false;
  bool _saving = false;
  String? _eligibilityError;
  int _loadSequence = 0;
  int _eligibilitySequence = 0;
  Map<String, dynamic> _template = {
    'title': 'جدول المناوبات اليومية',
    'dailyPages': true,
    'watermark': true,
    'watermarkText': 'وزارة الداخلية',
  };

  String get _monthKey =>
      '${_month.year.toString().padLeft(4, '0')}-${_month.month.toString().padLeft(2, '0')}';

  List<Map<String, dynamic>> _maps(dynamic value) => value is List
      ? value
            .whereType<Map>()
            .map((row) => Map<String, dynamic>.from(row))
            .toList()
      : <Map<String, dynamic>>[];

  String _value(dynamic value, [String fallback = '—']) {
    final text = value?.toString().trim() ?? '';
    return text.isEmpty ? fallback : text;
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
      _api = HadirApi(token: token);
      await _loadDirectoryAndEligibility();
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
    final sequence = ++_loadSequence;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final requestedMonth = _monthKey;
      final result = await api.dailyRoster(month: requestedMonth);
      if (sequence != _loadSequence || requestedMonth != _monthKey) return;
      final rows = _maps(result['assignments']);
      final defaultTemplates = _maps(result['templates'])
          .where((row) => row['specialty'] == '__default__')
          .toList();
      final rawTemplate = defaultTemplates.isEmpty
          ? null
          : defaultTemplates.first['configJson']?.toString();
      final template = <String, dynamic>{
        'title': 'جدول المناوبات اليومية',
        'dailyPages': true,
        'watermark': true,
        'watermarkText': 'وزارة الداخلية',
        'savedSpecialties': <String>[],
        'savedEmployeesBySpecialty': <String, dynamic>{},
      };
      if (rawTemplate != null) {
        try {
          final parsed = jsonDecode(rawTemplate);
          if (parsed is Map) template.addAll(Map<String, dynamic>.from(parsed));
        } catch (_) {}
      }
      final selectedSpecialties = template['savedSpecialties'] is List
          ? (template['savedSpecialties'] as List)
                .map((value) => value.toString())
                .toList()
          : <String>[];
      final selectedEmployees = <String, List<String>>{};
      final saved = template['savedEmployeesBySpecialty'];
      if (saved is Map) {
        for (final entry in saved.entries) {
          selectedEmployees[entry.key.toString()] = entry.value is List
              ? (entry.value as List).map((value) => value.toString()).toList()
              : <String>[];
        }
      }
      if (selectedEmployees.isEmpty && rows.isNotEmpty) {
        for (final row in rows) {
          final specialty = row['specialty']?.toString().trim() ?? '';
          final employeeId = row['employeeId']?.toString().trim() ?? '';
          if (specialty.isEmpty || employeeId.isEmpty) continue;
          final ids = <String>{
            ...(selectedEmployees[specialty] ?? const <String>[]),
            employeeId,
          };
          selectedEmployees[specialty] = ids.toList();
        }
        selectedSpecialties.addAll(
          selectedEmployees.keys.where(
            (value) => !selectedSpecialties.contains(value),
          ),
        );
      }

      final configured = <String>{};
      for (final row in rows) {
        final specialty = _value(row['specialty'], '');
        if (specialty.isNotEmpty) configured.add(specialty);
      }
      final templates = _maps(result['templates']);
      Map<String, dynamic>? approval;
      try {
        approval = await api.dailyRosterApproval(
          month: requestedMonth,
          specialties: selectedSpecialties,
        );
      } catch (_) {
        // Approval availability is independent from the roster read endpoint.
      }
      if (sequence != _loadSequence || requestedMonth != _monthKey) return;
      for (final row in templates) {
        final specialty = _value(row['specialty'], '');
        if (specialty.isNotEmpty) configured.add(specialty);
      }
      if (!mounted) return;
      setState(() {
        _assignments = rows;
        _templates = templates;
        _approval = approval;
        final employeeSpecialties = <String>{};
        for (final employee in _employees) {
          final raw = employee['specialties'] ?? employee['specialtiesJson'];
          if (raw is List)
            employeeSpecialties.addAll(raw.map((value) => value.toString()));
          if (raw is String && raw.trim().isNotEmpty) {
            try {
              final decoded = jsonDecode(raw);
              if (decoded is List)
                employeeSpecialties.addAll(
                  decoded.map((value) => value.toString()),
                );
            } catch (_) {}
          }
        }
        _template = template;
        _selectedSpecialties = selectedSpecialties;
        _selectedEmployees = selectedEmployees;
        _specialties = {...configured, ...employeeSpecialties}.toList()..sort();

        _loading = false;
      });
    } catch (error) {
      if (!mounted || sequence != _loadSequence) return;
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(error);
      });
    }
  }

  bool _isActive(Map<String, dynamic> employee) =>
      employee['status']?.toString().trim().toLowerCase() == 'active';
  Future<void> _loadDirectoryAndEligibility() async {
    final api = _api;
    if (api == null) return;
    try {
      final rows = await api.employees();
      final employees = rows
          .whereType<Map>()
          .map((row) => Map<String, dynamic>.from(row))
          .toList();
      final identity = await api.me();
      final user = identity['user'];
      if (!mounted) return;
      setState(() {
        _employees = employees;
        _isOwner =
            user is Map && user['role']?.toString().toLowerCase() == 'owner';
        _eligibilityError = null;
      });
      await _loadEligibility();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _employees = [];
        _eligibleDates = {};
        _eligibilityError = HadirApi.errorMessage(error);
      });
    }
  }

  Future<void> _loadEligibility() async {
    final api = _api;
    if (api == null) return;
    final sequence = ++_eligibilitySequence;
    final requestedMonth = _monthKey;
    final ids = _employees
        .where(
          (employee) =>
              _isActive(employee) && _employeeSpecialties(employee).isNotEmpty,
        )
        .map((employee) => employee['id']?.toString().trim() ?? '')
        .where((id) => id.isNotEmpty)
        .toList();
    if (ids.isEmpty) {
      if (mounted) setState(() => _eligibleDates = {});
      return;
    }
    if (mounted)
      setState(() {
        _eligibleDates = {};
        _eligibilityError = null;
      });
    try {
      final result = await api.dailyRosterEligibility(
        month: requestedMonth,
        employeeIds: ids,
      );
      if (mounted &&
          sequence == _eligibilitySequence &&
          requestedMonth == _monthKey)
        setState(() => _eligibleDates = result);
    } catch (error) {
      if (mounted &&
          sequence == _eligibilitySequence &&
          requestedMonth == _monthKey)
        setState(() => _eligibilityError = HadirApi.errorMessage(error));
    }
  }

  List<String> _employeeSpecialties(Map<String, dynamic> employee) {
    final raw = employee['specialties'] ?? employee['specialtiesJson'];
    if (raw is List) return raw.map((value) => value.toString()).toList();
    if (raw is String && raw.trim().isNotEmpty) {
      try {
        final decoded = jsonDecode(raw);
        if (decoded is List)
          return decoded.map((value) => value.toString()).toList();
      } catch (_) {}
    }
    return const [];
  }

  bool _assignmentIsEligible(Map<String, dynamic> row) {
    final employeeId = row['employeeId']?.toString() ?? '';
    final rosterDate = row['rosterDate']?.toString() ?? '';
    final specialty = row['specialty']?.toString() ?? '';
    Map<String, dynamic>? employee;
    for (final candidate in _employees) {
      if (candidate['id']?.toString() == employeeId) {
        employee = candidate;
        break;
      }
    }
    return employee != null &&
        _isActive(employee) &&
        _employeeSpecialties(employee).contains(specialty) &&
        (_eligibleDates[employeeId] ?? const <String>[]).contains(rosterDate);
  }

  Future<void> _toggleEmployee(
    String specialty,
    String employeeId,
    bool selected,
  ) async {
    final next = <String, List<String>>{..._selectedEmployees};
    final ids = <String>{...(next[specialty] ?? const <String>[])};
    if (selected) {
      ids.add(employeeId);
    } else {
      ids.remove(employeeId);
    }
    next[specialty] = ids.toList()..sort();
    setState(() => _selectedEmployees = next);
  }

  Future<void> _saveMonth() async {
    final api = _api;
    if (api == null || _saving) return;
    if (_eligibilityError != null ||
        _eligibleDates.isEmpty ||
        _selectedSpecialties.isEmpty) {
      setState(
        () => _error = 'تعذر التحقق من أهلية الموظفين أو لم يتم اختيار اختصاص.',
      );
      return;
    }
    final availableEmployeeIds = _employees
        .map((row) => row['id'].toString())
        .toSet();
    final unresolvedEmployeeIds = _selectedSpecialties
        .expand(
          (specialty) => _selectedEmployees[specialty] ?? const <String>[],
        )
        .where((employeeId) => !availableEmployeeIds.contains(employeeId))
        .toSet();
    if (unresolvedEmployeeIds.isNotEmpty) {
      setState(
        () => _error = 'تعذر مطابقة بعض الموظفين المحددين مع دليل الموظفين؛ أوقفنا المزامنة لحماية التكليفات الحالية.',
      );
      return;
    }
    final days = DateTime(_month.year, _month.month + 1, 0).day;
    final target = <Map<String, dynamic>>[];
    final targetKeys = <String>{};
    for (final specialty in _selectedSpecialties) {
      final selected = (_selectedEmployees[specialty] ?? const <String>[])
          .toSet();
      for (final employee in _employees.where(
        (row) =>
            _isActive(row) &&
            selected.contains(row['id'].toString()) &&
            _employeeSpecialties(row).contains(specialty),
      )) {
        final employeeId = employee['id'].toString();
        for (var day = 1; day <= days; day++) {
          final date = '$_monthKey-${day.toString().padLeft(2, '0')}';
          if (!(_eligibleDates[employeeId] ?? const []).contains(date))
            continue;
          final key = '$date|$specialty|$employeeId';
          targetKeys.add(key);
          final matchingRows = _assignments
              .where(
                (row) =>
                    row['rosterDate'] == date &&
                    row['specialty'] == specialty &&
                    row['employeeId'].toString() == employeeId,
              )
              .toList();
          final old = matchingRows.isEmpty ? null : matchingRows.first;
          target.add({
            'rosterDate': date,
            'specialty': specialty,
            'employeeId': employeeId,
            'position': old?['position'] ?? specialty,
            'phone': employee['phone'] ?? '',
            'notes': old?['notes'] ?? '',
            'sortOrder': old?['sortOrder'] ?? target.length,
          });
        }
      }
    }
    final activeIds = _employees
        .where(_isActive)
        .map((row) => row['id'].toString())
        .toSet();
    final stale = _assignments
        .where(
          (row) =>
              _selectedSpecialties.contains(row['specialty']) &&
              activeIds.contains(row['employeeId'].toString()) &&
              !targetKeys.contains(
                '${row['rosterDate']}|${row['specialty']}|${row['employeeId']}',
              ),
        )
        .map(
          (row) => {
            'rosterDate': row['rosterDate'],
            'specialty': row['specialty'],
            'employeeId': row['employeeId'].toString(),
          },
        )
        .toList();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('تأكيد حفظ جدول الشهر'),
        content: Text(
          'سيتم حفظ ${target.length} تكليفاً وحذف ${stale.length} تكليفاً قديماً للموظفين النشطين ضمن الاختصاصات المحددة. لا يشمل ذلك الموظفين غير النشطين.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('مراجعة'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('تأكيد الحفظ'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await api.saveDailyRosterMonth(
        month: _monthKey,
        specialties: _selectedSpecialties,
        assignments: target,
        deleteAssignments: stale,
        template: {
          ..._template,
          'savedSpecialties': _selectedSpecialties,
          'savedEmployeesBySpecialty': _selectedEmployees,
        },
      );
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _submitRoster() async {
    if (_api == null || _selectedSpecialties.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await _api!.submitDailyRosterForApproval(
        month: _monthKey,
        specialties: _selectedSpecialties,
      );
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _decideRoster(bool approve) async {
    if (_api == null || !_isOwner) return;
    String reason = '';
    if (!approve) {
      final controller = TextEditingController();
      final answer = await showDialog<String>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('سبب رفض المناوبات'),
          content: TextField(controller: controller, maxLines: 3),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('إلغاء'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, controller.text.trim()),
              child: const Text('تأكيد'),
            ),
          ],
        ),
      );
      reason = answer ?? '';
      controller.dispose();
      if (reason.isEmpty) return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      if (approve) {
        await _api!.approveDailyRoster(_monthKey);
      } else {
        await _api!.rejectDailyRoster(month: _monthKey, reason: reason);
      }
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _editorCard() {
    final selected = _selectedSpecialties.toSet();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'اختيار الاختصاصات والموظفين',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            if (_eligibilityError != null)
              Text(
                'تعذر التحقق من الأهلية: $_eligibilityError',
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            for (final specialty in _specialties)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(specialty),
                value: selected.contains(specialty),
                onChanged: _saving
                    ? null
                    : (value) => setState(() {
                        _selectedSpecialties = value == true
                            ? [..._selectedSpecialties, specialty]
                            : _selectedSpecialties
                                  .where((item) => item != specialty)
                                  .toList();
                      }),
              ),
            for (final specialty in _selectedSpecialties)
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: Text('موظفو $specialty'),
                children: [
                  for (final employee in _employees.where(
                    (row) =>
                        _isActive(row) &&
                        _employeeSpecialties(row).contains(specialty),
                  ))
                    CheckboxListTile(
                      title: Text(
                        employee['name']?.toString() ??
                            employee['id'].toString(),
                      ),
                      value: (_selectedEmployees[specialty] ?? const [])
                          .contains(employee['id'].toString()),
                      onChanged: _saving
                          ? null
                          : (value) => _toggleEmployee(
                              specialty,
                              employee['id'].toString(),
                              value == true,
                            ),
                    ),
                ],
              ),
            OutlinedButton.icon(
              onPressed: _saving ? null : _editTemplate,
              icon: const Icon(Icons.description_outlined),
              label: const Text('إعداد قالب الوثيقة'),
            ),
            FilledButton.icon(
              onPressed:
                  _saving || _eligibilityError != null || _eligibleDates.isEmpty
                  ? null
                  : _saveMonth,
              icon: const Icon(Icons.save_rounded),
              label: const Text('حفظ المناوبات للشهر دفعة واحدة'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _editTemplate() async {
    final title = TextEditingController(
      text: _template['title']?.toString() ?? 'جدول المناوبات اليومية',
    );
    final headerRight = TextEditingController(
      text: _template['headerRight']?.toString() ?? '',
    );
    final headerLeft = TextEditingController(
      text: _template['headerLeft']?.toString() ?? '',
    );
    final recipient = TextEditingController(
      text: _template['recipient']?.toString() ?? '',
    );
    final signerRank = TextEditingController(
      text: _template['signerRank']?.toString() ?? '',
    );
    final signerName = TextEditingController(
      text: _template['signerName']?.toString() ?? '',
    );
    final signerRole = TextEditingController(
      text: _template['signerRole']?.toString() ?? '',
    );
    final signerUnit = TextEditingController(
      text: _template['signerUnit']?.toString() ?? '',
    );
    final watermarkText = TextEditingController(
      text: _template['watermarkText']?.toString() ?? 'وزارة الداخلية',
    );
    const labels = {
      'name': 'اسم الموظف',
      'jobRole': 'الرتبة - الدور',
      'position': 'الاختصاص',
      'phone': 'الهاتف',
      'notes': 'ملاحظات',
    };
    var watermarkEnabled = _template['watermark'] != false;
    var showWatermarkText = _template['showWatermarkText'] != false;
    var showLogo = _template['showLogo'] != false;
    var watermarkOpacity =
        (num.tryParse(_template['watermarkOpacity']?.toString() ?? '') ?? 12)
            .toDouble()
            .clamp(0, 30)
            .toDouble();
    var watermarkScale =
        (num.tryParse(_template['watermarkScale']?.toString() ?? '') ?? 100)
            .toDouble()
            .clamp(40, 180)
            .toDouble();
    final typography = <String, Map<String, dynamic>>{};
    final rawTypography = _template['sectionTypography'];
    if (rawTypography is Map) {
      for (final entry in rawTypography.entries) {
        if (entry.value is Map)
          typography[entry.key.toString()] = Map<String, dynamic>.from(
            entry.value as Map,
          );
      }
    }
    const sections = {
      'header': 'الترويسة',
      'table': 'الجدول',
      'text': 'النص',
      'date': 'التاريخ',
      'watermark': 'العلامة المائية',
    };
    const defaults = {
      'header': 10.0,
      'table': 10.5,
      'text': 16.0,
      'date': 14.0,
      'watermark': 11.0,
    };
    const defaultWeights = {
      'header': '700',
      'table': '400',
      'text': '700',
      'date': '700',
      'watermark': '400',
    };
    var selectedSection = 'header';
    Map<String, dynamic> styleFor(String key) => {
      'fontFamily': key == 'watermark' ? 'Aref Ruqaa' : 'Amiri',
      'fontSize': defaults[key] ?? 10.0,
      'fontWeight': defaultWeights[key] ?? '400',
      ...?typography[key],
    };
    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, refresh) {
          final style = styleFor(selectedSection);
          return AlertDialog(
            title: const Text('إعدادات قالب المناوبات'),
            content: SizedBox(
              width: 560,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: title,
                      decoration: const InputDecoration(
                        labelText: 'عنوان التقرير',
                      ),
                    ),
                    TextField(
                      controller: headerRight,
                      maxLines: 2,
                      decoration: const InputDecoration(
                        labelText: 'الترويسة العربية',
                      ),
                    ),
                    TextField(
                      controller: headerLeft,
                      maxLines: 2,
                      textDirection: TextDirection.ltr,
                      decoration: const InputDecoration(
                        labelText: 'الترويسة الإنجليزية',
                      ),
                    ),
                    TextField(
                      controller: recipient,
                      decoration: const InputDecoration(
                        labelText: 'الجهة المرسل إليها',
                      ),
                    ),
                    const Divider(),
                    const Text(
                      'التوقيع',
                      style: TextStyle(fontWeight: FontWeight.w900),
                    ),
                    TextField(
                      controller: signerRank,
                      decoration: const InputDecoration(
                        labelText: 'رتبة المسؤول',
                      ),
                    ),
                    TextField(
                      controller: signerName,
                      decoration: const InputDecoration(
                        labelText: 'اسم المسؤول',
                      ),
                    ),
                    TextField(
                      controller: signerRole,
                      decoration: const InputDecoration(
                        labelText: 'صفة المسؤول',
                      ),
                    ),
                    TextField(
                      controller: signerUnit,
                      decoration: const InputDecoration(
                        labelText: 'اسم الوحدة',
                      ),
                    ),
                    const Divider(),
                    const Divider(),
                    TextField(
                      controller: watermarkText,
                      decoration: const InputDecoration(
                        labelText: 'نص العلامة المائية',
                      ),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('تفعيل العلامة المائية'),
                      value: watermarkEnabled,
                      onChanged: (value) =>
                          refresh(() => watermarkEnabled = value),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('إظهار نص العلامة المائية'),
                      value: showWatermarkText,
                      onChanged: (value) =>
                          refresh(() => showWatermarkText = value),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('إظهار شعار المؤسسة'),
                      value: showLogo,
                      onChanged: (value) => refresh(() => showLogo = value),
                    ),
                    Text(
                      'شفافية العلامة المائية: ${watermarkOpacity.round()}%',
                    ),
                    Slider(
                      value: watermarkOpacity,
                      min: 0,
                      max: 30,
                      divisions: 30,
                      onChanged: (value) =>
                          refresh(() => watermarkOpacity = value),
                    ),
                    Text('مقياس العلامة المائية: ${watermarkScale.round()}%'),
                    Slider(
                      value: watermarkScale,
                      min: 40,
                      max: 180,
                      divisions: 28,
                      onChanged: (value) =>
                          refresh(() => watermarkScale = value),
                    ),
                    const Divider(),
                    const Text(
                      'تنسيق الخط',
                      style: TextStyle(fontWeight: FontWeight.w900),
                    ),
                    DropdownButtonFormField<String>(
                      initialValue: selectedSection,
                      decoration: const InputDecoration(labelText: 'القسم'),
                      items: sections.entries
                          .map(
                            (e) => DropdownMenuItem(
                              value: e.key,
                              child: Text(e.value),
                            ),
                          )
                          .toList(),
                      onChanged: (value) =>
                          refresh(() => selectedSection = value ?? 'header'),
                    ),
                    DropdownButtonFormField<String>(
                      initialValue:
                          style['fontFamily']?.toString() == 'Aref Ruqaa'
                          ? 'Aref Ruqaa'
                          : 'Amiri',
                      decoration: const InputDecoration(labelText: 'نوع الخط'),
                      items: const [
                        DropdownMenuItem(value: 'Amiri', child: Text('Amiri')),
                        DropdownMenuItem(
                          value: 'Aref Ruqaa',
                          child: Text('Aref Ruqaa'),
                        ),
                      ],
                      onChanged: (value) => refresh(
                        () => typography[selectedSection] = {
                          ...style,
                          'fontFamily': value ?? 'Amiri',
                        },
                      ),
                    ),
                    Text(
                      'حجم الخط: ${(num.tryParse(style['fontSize'].toString()) ?? 10).toStringAsFixed(1)} pt',
                    ),
                    Slider(
                      value: (num.tryParse(style['fontSize'].toString()) ?? 10)
                          .toDouble()
                          .clamp(8, 24)
                          .toDouble(),
                      min: 8,
                      max: 24,
                      divisions: 32,
                      onChanged: (value) => refresh(
                        () => typography[selectedSection] = {
                          ...style,
                          'fontSize': value,
                        },
                      ),
                    ),
                    DropdownButtonFormField<String>(
                      initialValue: style['fontWeight']?.toString() == '700'
                          ? '700'
                          : '400',
                      decoration: const InputDecoration(
                        labelText: 'سماكة الخط',
                      ),
                      items: const [
                        DropdownMenuItem(value: '400', child: Text('عادي')),
                        DropdownMenuItem(value: '700', child: Text('عريض')),
                      ],
                      onChanged: (value) => refresh(
                        () => typography[selectedSection] = {
                          ...style,
                          'fontWeight': value ?? '400',
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('إلغاء'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('حفظ القالب'),
              ),
            ],
          );
        },
      ),
    );
    if (saved == true && _api != null) {
      final next = {
        ..._template,
        'title': title.text.trim(),
        'headerRight': headerRight.text.trim(),
        'headerLeft': headerLeft.text.trim(),
        'recipient': recipient.text.trim(),
        'signerRank': signerRank.text.trim(),
        'signerName': signerName.text.trim(),
        'signerRole': signerRole.text.trim(),
        'signerUnit': signerUnit.text.trim(),
        'watermarkText': watermarkText.text.trim(),
        'watermark': watermarkEnabled,
        'showWatermarkText': showWatermarkText,
        'showLogo': showLogo,
        'watermarkOpacity': watermarkOpacity,
        'watermarkScale': watermarkScale,
        'columns': labels.keys.toList(),
        'sectionTypography': {
          for (final key in sections.keys) key: styleFor(key),
        },
        'dailyPages': true,
      };
      setState(() {
        _template = next;
        _saving = true;
        _error = null;
      });
      try {
        await _api!.saveDailyRosterAssignment(
          rosterDate: '',
          specialty: '',
          employeeId: '',
          template: next,
        );
      } catch (error) {
        if (mounted) setState(() => _error = HadirApi.errorMessage(error));
      } finally {
        if (mounted) setState(() => _saving = false);
      }
    }
    for (final controller in [
      title,
      headerRight,
      headerLeft,
      recipient,
      signerRank,
      signerName,
      signerRole,
      signerUnit,
      watermarkText,
    ]) {
      controller.dispose();
    }
  }

  Future<Uint8List> _buildRosterPdf() async {
    final api = _api;
    if (api == null) throw StateError('انتهت جلسة الإدارة.');
    if (_selectedSpecialties.isEmpty) {
      throw StateError('حدد اختصاصاً واحداً على الأقل لطباعة التقرير.');
    }
    final rows = _assignments
        .where(
          (row) =>
              _selectedSpecialties.contains(row['specialty']) &&
              _assignmentIsEligible(row),
        )
        .toList();
    final settings = await api.settings();
    final defaultHeader =
        [
              settings['companyName'],
              settings['departmentName'],
              settings['brandName'],
            ]
            .where(
              (value) => value != null && value.toString().trim().isNotEmpty,
            )
            .join(' · ');
    pw.MemoryImage? logo;
    final logoUrl = _template['showLogo'] == false
        ? ''
        : (settings['brandLogo'] ?? settings['logoUrl'] ?? '').toString();
    if (logoUrl.startsWith('data:image/') && logoUrl.contains(',')) {
      try {
        logo = pw.MemoryImage(
          base64Decode(logoUrl.substring(logoUrl.indexOf(',') + 1)),
        );
      } catch (_) {
        // Ignore malformed optional logo data.
      }
    } else if (logoUrl.isNotEmpty) {
      try {
        final response = await api.dio.get<List<int>>(
          logoUrl,
          options: Options(responseType: ResponseType.bytes),
        );
        final bytes = response.data;
        if (bytes != null && bytes.isNotEmpty)
          logo = pw.MemoryImage(Uint8List.fromList(bytes));
      } catch (_) {
        // The report remains printable if the optional company logo is unavailable.
      }
    }
    final amiriRegular = await PdfGoogleFonts.amiriRegular();
    final amiriBold = await PdfGoogleFonts.amiriBold();
    final ruqaaRegular = await PdfGoogleFonts.arefRuqaaRegular();
    final ruqaaBold = await PdfGoogleFonts.arefRuqaaBold();
    final pdf = pw.Document();
    final days = DateTime(_month.year, _month.month + 1, 0).day;
    const labels = {
      'name': 'اسم الموظف',
      'jobRole': 'الرتبة - الدور',
      'position': 'الاختصاص',
      'phone': 'الهاتف',
      'notes': 'ملاحظات',
    };
    const columns = ['name', 'jobRole', 'position', 'phone', 'notes'];
    final typography = _template['sectionTypography'] is Map
        ? Map<String, dynamic>.from(_template['sectionTypography'] as Map)
        : <String, dynamic>{};
    pw.Font fontFor(String section, {bool bold = false}) {
      final value = typography[section];
      final family = value is Map
          ? value['fontFamily']?.toString()
          : (section == 'watermark' ? 'Aref Ruqaa' : 'Amiri');
      const fallbackWeights = {
        'header': '700',
        'table': '400',
        'text': '700',
        'date': '700',
        'watermark': '400',
      };
      final weight = value is Map
          ? value['fontWeight']?.toString()
          : fallbackWeights[section];
      final ruqaa = family == 'Aref Ruqaa';
      final heavy = weight == null ? bold : weight == '700';
      if (ruqaa) return heavy ? ruqaaBold : ruqaaRegular;
      return heavy ? amiriBold : amiriRegular;
    }

    double fontSize(String section, double fallback) {
      final value = typography[section];
      if (value is Map) {
        final parsed = num.tryParse(value['fontSize']?.toString() ?? '');
        if (parsed != null) return parsed.toDouble().clamp(8, 24).toDouble();
      }
      return fallback;
    }

    pw.Widget cell(String value, {bool header = false}) => pw.Container(
      alignment: pw.Alignment.center,
      padding: const pw.EdgeInsets.all(5),
      color: header ? PdfColor.fromInt(0xffe2e8f0) : null,
      child: pw.Text(
        value,
        textDirection: pw.TextDirection.rtl,
        textAlign: pw.TextAlign.center,
        style: pw.TextStyle(
          font: fontFor(header ? 'header' : 'table', bold: header),
          fontSize: fontSize(header ? 'header' : 'table', 10.5),
        ),
      ),
    );
    for (var day = 1; day <= days; day++) {
      final date = '$_monthKey-${day.toString().padLeft(2, '0')}';
      final daily = rows.where((row) => row['rosterDate'] == date).toList();
      final tableRows = <pw.TableRow>[
        pw.TableRow(
          children: [
            cell('م', header: true),
            ...columns.map((column) => cell(labels[column]!, header: true)),
          ],
        ),
        if (daily.isEmpty)
          pw.TableRow(children: [cell(''), ...columns.map((_) => cell(''))]),
        ...daily.asMap().entries.map((entry) {
          final row = entry.value;
          final values = <String>[
            (entry.key + 1).toString(),
            ...columns.map((column) {
              if (column == 'name')
                return row['employeeName']?.toString() ??
                    row['employeeId'].toString();
              if (column == 'jobRole') return row['jobRole']?.toString() ?? '';
              if (column == 'position')
                return row['position']?.toString() ??
                    row['specialty']?.toString() ??
                    '';
              if (column == 'phone') return row['phone']?.toString() ?? '';
              return row['notes']?.toString() ?? '';
            }),
          ];
          return pw.TableRow(
            children: values.map((value) => cell(value)).toList(),
          );
        }),
      ];
      pdf.addPage(
        pw.Page(
          pageFormat: PdfPageFormat.a4,
          margin: const pw.EdgeInsets.all(28),
          build: (_) => pw.Stack(
            children: [
              if (_template['watermark'] != false &&
                  _template['showWatermarkText'] != false)
                pw.Positioned.fill(
                  child: pw.Center(
                    child: pw.Transform.rotate(
                      angle: -0.5,
                      child: pw.Text(
                        _template['watermarkText']?.toString() ??
                            'وزارة الداخلية',
                        style: pw.TextStyle(
                          font: fontFor('watermark'),
                          fontSize:
                              fontSize('watermark', 11) *
                              ((num.tryParse(
                                        _template['watermarkScale']
                                                ?.toString() ??
                                            '100',
                                      ) ??
                                      100) /
                                  100),
                          color: PdfColor(
                            0.94,
                            0.94,
                            0.94,
                            ((num.tryParse(
                                          _template['watermarkOpacity']
                                                  ?.toString() ??
                                              '12',
                                        ) ??
                                        12) /
                                    100)
                                .clamp(0, 1)
                                .toDouble(),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              pw.Directionality(
                textDirection: pw.TextDirection.rtl,
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.stretch,
                  children: [
                    pw.Row(
                      crossAxisAlignment: pw.CrossAxisAlignment.center,
                      children: [
                        pw.Expanded(
                          child: pw.Text(
                            (_template['headerRight']
                                        ?.toString()
                                        .trim()
                                        .isNotEmpty ??
                                    false)
                                ? _template['headerRight'].toString()
                                : (defaultHeader.isEmpty
                                      ? 'حاضر'
                                      : defaultHeader),
                            textDirection: pw.TextDirection.rtl,
                            textAlign: pw.TextAlign.center,
                            style: pw.TextStyle(
                              font: fontFor('header', bold: true),
                              fontSize: fontSize('header', 10),
                            ),
                          ),
                        ),
                        if (logo != null) pw.SizedBox(width: 8),
                        if (logo != null)
                          pw.SizedBox(
                            width: 64,
                            height: 64,
                            child: pw.Image(logo, fit: pw.BoxFit.contain),
                          ),
                        if (logo != null) pw.SizedBox(width: 8),
                        pw.Expanded(
                          child: pw.Directionality(
                            textDirection: pw.TextDirection.ltr,
                            child: pw.Text(
                              _template['headerLeft']?.toString() ?? '',
                              textAlign: pw.TextAlign.center,
                              style: pw.TextStyle(
                                font: fontFor('header'),
                                fontSize: fontSize('header', 10),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    if ((_template['recipient']?.toString() ?? '')
                        .trim()
                        .isNotEmpty)
                      pw.Text(
                        _template['recipient'].toString(),
                        textAlign: pw.TextAlign.center,
                        style: pw.TextStyle(
                          font: fontFor('text'),
                          fontSize: fontSize('text', 16),
                        ),
                      ),
                    pw.SizedBox(height: 8),
                    pw.Text(
                      _template['title']?.toString() ??
                          'جدول المناوبات اليومية',
                      textAlign: pw.TextAlign.center,
                      style: pw.TextStyle(
                        font: fontFor('text', bold: true),
                        fontSize: fontSize('text', 16),
                      ),
                    ),
                    pw.Text(
                      'يوم ${['', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'][HadirTime.date(_month.year, _month.month, day).weekday]} الموافق ${date.replaceAll('-', '/')} م',
                      textAlign: pw.TextAlign.center,
                      style: pw.TextStyle(
                        font: fontFor('date'),
                        fontSize: fontSize('date', 14),
                      ),
                    ),
                    pw.SizedBox(height: 12),
                    pw.Table(
                      border: pw.TableBorder.all(
                        color: PdfColors.blueGrey700,
                        width: .5,
                      ),
                      children: tableRows,
                    ),
                    pw.Spacer(),
                    pw.Align(
                      alignment: pw.Alignment.centerLeft,
                      child: pw.Text(
                        [
                          '${_template['signerRank'] ?? ''} ${_template['signerName'] ?? ''}'
                              .trim(),
                          '${_template['signerRole'] ?? ''} ${_template['signerUnit'] ?? ''}'
                              .trim(),
                        ].where((value) => value.trim().isNotEmpty).join('\n'),
                        textAlign: pw.TextAlign.left,
                        style: pw.TextStyle(
                          font: fontFor('text'),
                          fontSize: fontSize('text', 16),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    }
    return Uint8List.fromList(await pdf.save());
  }

  Future<void> _previewRosterPdf() async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final bytes = await _buildRosterPdf();
      await Printing.layoutPdf(onLayout: (_) async => bytes);
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _shareRosterPdf() async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final bytes = await _buildRosterPdf();
      await Printing.sharePdf(
        bytes: bytes,
        filename: 'daily-roster-$_monthKey.pdf',
      );
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _editAssignment({Map<String, dynamic>? existing}) async {
    final api = _api;
    if (api == null || _saving) return;
    final date = TextEditingController(
      text: existing?['rosterDate']?.toString() ?? '$_monthKey-01',
    );
    final notes = TextEditingController(
      text: existing?['notes']?.toString() ?? '',
    );
    var specialty =
        existing?['specialty']?.toString() ??
        (_selectedSpecialties.isNotEmpty ? _selectedSpecialties.first : '');
    var employeeId = existing?['employeeId']?.toString() ?? '';
    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, refresh) {
          final choices = _employees
              .where(
                (employee) =>
                    _isActive(employee) &&
                    _employeeSpecialties(employee).contains(specialty) &&
                    (_eligibleDates[employee['id'].toString()] ?? const [])
                        .contains(date.text),
              )
              .toList();
          return AlertDialog(
            title: Text(existing == null ? 'إضافة مناوبة' : 'تعديل مناوبة'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: date,
                  decoration: const InputDecoration(
                    labelText: 'التاريخ YYYY-MM-DD',
                  ),
                  onChanged: (_) => refresh(() {}),
                ),
                DropdownButtonFormField<String>(
                  initialValue: _specialties.contains(specialty)
                      ? specialty
                      : null,
                  decoration: const InputDecoration(labelText: 'الاختصاص'),
                  items: _specialties
                      .map(
                        (value) =>
                            DropdownMenuItem(value: value, child: Text(value)),
                      )
                      .toList(),
                  onChanged: (value) => refresh(() {
                    specialty = value ?? '';
                    employeeId = '';
                  }),
                ),
                DropdownButtonFormField<String>(
                  initialValue:
                      choices.any((row) => row['id'].toString() == employeeId)
                      ? employeeId
                      : null,
                  decoration: const InputDecoration(labelText: 'الموظف المؤهل'),
                  items: choices
                      .map(
                        (row) => DropdownMenuItem(
                          value: row['id'].toString(),
                          child: Text(
                            row['name']?.toString() ?? row['id'].toString(),
                          ),
                        ),
                      )
                      .toList(),
                  onChanged: (value) => refresh(() => employeeId = value ?? ''),
                ),
                TextField(
                  controller: notes,
                  decoration: const InputDecoration(labelText: 'ملاحظات'),
                ),
                if (choices.isEmpty)
                  const Text('لا يوجد موظف نشط ومؤهل لهذا التاريخ.'),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('إلغاء'),
              ),
              FilledButton(
                onPressed: choices.isEmpty || employeeId.isEmpty
                    ? null
                    : () => Navigator.pop(dialogContext, true),
                child: const Text('حفظ'),
              ),
            ],
          );
        },
      ),
    );
    if (saved == true) {
      setState(() {
        _saving = true;
        _error = null;
      });
      try {
        await api.saveDailyRosterAssignment(
          rosterDate: date.text.trim(),
          specialty: specialty,
          employeeId: employeeId,
          id: existing?['id']?.toString(),
          position: specialty,
          notes: notes.text.trim(),
        );
        await _load();
      } catch (error) {
        if (mounted) setState(() => _error = HadirApi.errorMessage(error));
      } finally {
        if (mounted) setState(() => _saving = false);
      }
    }
    date.dispose();
    notes.dispose();
  }

  Future<void> _deleteAssignment(Map<String, dynamic> row) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('حذف التكليف'),
        content: const Text('سيُحذف هذا التكليف فقط من جدول المناوبات.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('إلغاء'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('حذف'),
          ),
        ],
      ),
    );
    if (confirmed != true || _api == null) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await _api!.deleteDailyRosterAssignment(
        rosterDate: row['rosterDate'].toString(),
        specialty: row['specialty'].toString(),
        employeeId: row['employeeId'].toString(),
      );
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _changeMonth(int delta) {
    setState(() => _month = DateTime(_month.year, _month.month + delta));
    _load();
    _loadEligibility();
  }

  Map<String, List<Map<String, dynamic>>> get _grouped {
    final result = <String, List<Map<String, dynamic>>>{};
    for (final row in _assignments) {
      if (_specialty.isNotEmpty && row['specialty'] != _specialty) continue;
      if (!_assignmentIsEligible(row)) continue;
      final day = _value(row['rosterDate'], 'غير محدد');
      result.putIfAbsent(day, () => []).add(row);
    }
    final keys = result.keys.toList()..sort();
    return {for (final key in keys) key: result[key]!};
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final groups = _grouped;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: Theme.of(context).scaffoldBackgroundColor,
        appBar: AppBar(
          title: const Text('المناوبات اليومية'),
          actions: [
            IconButton(
              tooltip: 'تحديث',
              onPressed: _loading ? null : _load,
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        body: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          IconButton(
                            tooltip: 'الشهر السابق',
                            onPressed: _loading ? null : () => _changeMonth(-1),
                            icon: const Icon(Icons.chevron_right_rounded),
                          ),
                          Expanded(
                            child: Text(
                              _monthKey,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'الشهر التالي',
                            onPressed: _loading ? null : () => _changeMonth(1),
                            icon: const Icon(Icons.chevron_left_rounded),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: _specialty,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'الاختصاص',
                          prefixIcon: Icon(Icons.filter_list_rounded),
                        ),
                        items: [
                          const DropdownMenuItem(
                            value: '',
                            child: Text('كل الاختصاصات'),
                          ),
                          ..._specialties.map(
                            (item) => DropdownMenuItem(
                              value: item,
                              child: Text(item),
                            ),
                          ),
                        ],
                        onChanged: _loading
                            ? null
                            : (value) {
                                setState(() => _specialty = value ?? '');
                                _load();
                              },
                      ),
                      const SizedBox(height: 10),
                      Text(
                        'إجمالي التكليفات: ${_assignments.length}',
                        style: TextStyle(
                          color: colors.onSurfaceVariant,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (!_loading && _error == null) _statusCard(),
              if (!_loading && _error == null) _editorCard(),
              if (!_loading && _error == null)
                OutlinedButton.icon(
                  onPressed: _saving ? null : () => _editAssignment(),
                  icon: const Icon(Icons.add_rounded),
                  label: const Text('إضافة تكليف يدوي'),
                ),
              if (_loading)
                const Padding(
                  padding: EdgeInsets.all(36),
                  child: Center(child: CircularProgressIndicator()),
                )
              else if (_error != null)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(18),
                    child: Column(
                      children: [
                        const Icon(Icons.error_outline_rounded, size: 34),
                        const SizedBox(height: 8),
                        Text(_error!, textAlign: TextAlign.center),
                        const SizedBox(height: 10),
                        OutlinedButton.icon(
                          onPressed: _load,
                          icon: const Icon(Icons.refresh_rounded),
                          label: const Text('إعادة المحاولة'),
                        ),
                      ],
                    ),
                  ),
                )
              else if (_assignments.isEmpty)
                const Card(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(
                      child: Text('لا توجد مناوبات مسجلة لهذا الشهر.'),
                    ),
                  ),
                )
              else
                for (final entry in groups.entries)
                  _dayCard(entry.key, entry.value),
              const SizedBox(height: 12),
              Text(
                'تُطبق أهلية الموظفين والصلاحيات على الخادم، وتُحفظ تغييرات الشهر دفعة واحدة مع سجل تدقيق.',
                textAlign: TextAlign.center,
                style: TextStyle(color: colors.onSurfaceVariant, fontSize: 11),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _statusCard() {
    final colors = Theme.of(context).colorScheme;
    final status = _value(_approval?['status'], 'غير متاح');
    final statusLabel = switch (status) {
      'draft' => 'مسودة',
      'pending' => 'بانتظار الاعتماد',
      'approved' => 'معتمدة',
      'rejected' => 'مرفوضة',
      _ => status,
    };
    final stale = _approval?['stale'] == true;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.fact_check_outlined, color: colors.primary),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'حالة اعتماد المناوبات',
                    style: TextStyle(fontWeight: FontWeight.w900),
                  ),
                ),
                Chip(label: Text(statusLabel)),
              ],
            ),
            if (stale)
              const Padding(
                padding: EdgeInsets.only(top: 4),
                child: Text(
                  'تنبيه: تغيّرت التكليفات بعد آخر حالة اعتماد.',
                  style: TextStyle(color: Colors.orange),
                ),
              ),
            const SizedBox(height: 6),
            Text(
              'عدد التكليفات في الاعتماد: ${_value(_approval?['assignmentCount'], '—')}',
            ),
            Text('قوالب الاختصاصات: ${_templates.length}'),
            if (_approval?['rejectionReason'] != null &&
                '${_approval?['rejectionReason']}'.trim().isNotEmpty)
              Text('سبب الرفض: ${_approval?['rejectionReason']}'),
            Wrap(
              spacing: 8,
              children: [
                OutlinedButton(
                  onPressed: _saving || _selectedSpecialties.isEmpty
                      ? null
                      : _submitRoster,
                  child: const Text('إرسال للاعتماد'),
                ),
                OutlinedButton.icon(
                  onPressed: _saving || _selectedSpecialties.isEmpty
                      ? null
                      : _previewRosterPdf,
                  icon: const Icon(Icons.print_outlined),
                  label: const Text('معاينة وطباعة PDF'),
                ),
                OutlinedButton.icon(
                  onPressed: _saving || _selectedSpecialties.isEmpty
                      ? null
                      : _shareRosterPdf,
                  icon: const Icon(Icons.download_outlined),
                  label: const Text('تنزيل PDF'),
                ),
                if (_isOwner && status == 'pending') ...[
                  FilledButton(
                    onPressed: _saving ? null : () => _decideRoster(true),
                    child: const Text('اعتماد'),
                  ),
                  OutlinedButton(
                    onPressed: _saving ? null : () => _decideRoster(false),
                    child: const Text('رفض'),
                  ),
                ],
              ],
            ),
            if (_approval == null)
              Text(
                'تعذر تحميل حالة الاعتماد؛ ما زال عرض المناوبات متاحاً.',
                style: TextStyle(color: colors.onSurfaceVariant, fontSize: 12),
              ),
          ],
        ),
      ),
    );
  }

  Widget _dayCard(String day, List<Map<String, dynamic>> rows) {
    final colors = Theme.of(context).colorScheme;
    rows.sort((a, b) {
      final specialty = _value(
        a['specialty'],
        '',
      ).compareTo(_value(b['specialty'], ''));
      if (specialty != 0) return specialty;
      final leftOrder = int.tryParse('${a['sortOrder'] ?? 0}') ?? 0;
      final rightOrder = int.tryParse('${b['sortOrder'] ?? 0}') ?? 0;
      return leftOrder.compareTo(rightOrder);
    });
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  Icons.calendar_today_rounded,
                  color: colors.primary,
                  size: 18,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    day,
                    style: const TextStyle(fontWeight: FontWeight.w900),
                  ),
                ),
                Chip(label: Text('${rows.length}')),
              ],
            ),
            const Divider(),
            for (final row in rows)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: CircleAvatar(
                  backgroundColor: colors.primary.withValues(alpha: .12),
                  child: Icon(Icons.badge_outlined, color: colors.primary),
                ),
                title: Text(
                  _value(row['employeeName'], _value(row['employeeId'])),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                subtitle: Text(
                  [
                    _value(row['specialty'], ''),
                    _value(row['jobRole'], ''),
                    _value(row['position'], ''),
                    _value(row['phone'], ''),
                  ].where((part) => part.isNotEmpty).join(' • '),
                ),
                trailing: Wrap(
                  children: [
                    IconButton(
                      tooltip: 'تعديل',
                      onPressed: _saving
                          ? null
                          : () => _editAssignment(existing: row),
                      icon: const Icon(Icons.edit_outlined, size: 19),
                    ),
                    IconButton(
                      tooltip: 'حذف',
                      onPressed: _saving ? null : () => _deleteAssignment(row),
                      icon: const Icon(Icons.delete_outline_rounded, size: 19),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
