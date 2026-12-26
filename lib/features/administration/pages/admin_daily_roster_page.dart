import 'dart:convert';
import 'package:flutter/material.dart';

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';

/// Read-only mobile view of the shared daily roster.
///
/// Mutations are intentionally not exposed until the complete web template,
/// eligibility, approval and document-issuance workflow is ported.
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
  List<Map<String, dynamic>> _documents = [];
  List<Map<String, dynamic>> _cancelledDocuments = [];
  bool _documentsReady = false;
  bool _cancellationReady = false;
  Map<String, dynamic>? _approval;
  List<String> _specialties = [];
  List<Map<String, dynamic>> _employees = [];
  Map<String, List<String>> _eligibleDates = {};
  List<String> _selectedSpecialties = [];
  Map<String, List<String>> _selectedEmployees = {};
  bool _isOwner = false;
  bool _saving = false;
  String? _eligibilityError;
  Map<String, dynamic> _template = {'title': 'جدول المناوبات اليومية', 'dailyPages': true, 'watermark': true, 'watermarkText': 'وزارة الداخلية'};


  String get _monthKey =>
      '${_month.year.toString().padLeft(4, '0')}-${_month.month.toString().padLeft(2, '0')}';

  List<Map<String, dynamic>> _maps(dynamic value) => value is List
      ? value.whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList()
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
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await api.dailyRoster(
        month: _monthKey,
        specialty: _specialty,
      );
      final rows = _maps(result['assignments']);
      List<Map<String, dynamic>> employees = [];
      Map<String, List<String>> eligible = {};
      String? eligibilityError;
      var isOwner = false;
      try {
        employees = (await api.employees()).whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList();
        eligible = await api.dailyRosterEligibility(month: _monthKey, employeeIds: employees.map((row) => row['id'].toString()).toList());
      } catch (error) { eligibilityError = HadirApi.errorMessage(error); }
      try { isOwner = (await api.me())['role']?.toString().toLowerCase() == 'owner'; } catch (_) {}
      final rawTemplate = _maps(result['templates']).where((row) => row['specialty'] == '__default__').map((row) => row['configJson']).whereType<String>().firstOrNull;
      final template = <String, dynamic>{'title': 'جدول المناوبات اليومية', 'dailyPages': true, 'watermark': true, 'watermarkText': 'وزارة الداخلية', 'savedSpecialties': <String>[], 'savedEmployeesBySpecialty': <String, dynamic>{}};
      if (rawTemplate != null) { try { final parsed = jsonDecode(rawTemplate); if (parsed is Map) template.addAll(Map<String, dynamic>.from(parsed)); } catch (_) {} }
      final selectedSpecialties = template['savedSpecialties'] is List ? (template['savedSpecialties'] as List).map((value) => value.toString()).toList() : <String>[];
      final selectedEmployees = <String, List<String>>{};
      final saved = template['savedEmployeesBySpecialty'];
      if (saved is Map) { for (final entry in saved.entries) { selectedEmployees[entry.key.toString()] = entry.value is List ? (entry.value as List).map((value) => value.toString()).toList() : <String>[]; } }

      final configured = <String>{};
      for (final row in rows) {
        final specialty = _value(row['specialty'], '');
        if (specialty.isNotEmpty) configured.add(specialty);
      }
      final templates = _maps(result['templates']);
      final documents = _maps(result['documents']);
      final cancelledDocuments = _maps(result['cancelledDocuments']);
      Map<String, dynamic>? approval;
      try {
        approval = await api.dailyRosterApproval(
          month: _monthKey,
          specialties: _specialty.isEmpty ? const [] : [_specialty],
        );
      } catch (_) {
        // Approval availability is independent from the roster read endpoint.
      }
      for (final row in templates) {
        final specialty = _value(row['specialty'], '');
        if (specialty.isNotEmpty) configured.add(specialty);
      }
      if (!mounted) return;
      setState(() {
        _assignments = rows;
        _templates = templates;
        _documents = documents;
        _documentsReady = result['documentsReady'] == true;
        _cancellationReady = result['cancellationReady'] == true;
        _cancelledDocuments = cancelledDocuments;
        _approval = approval;
        _specialties = configured.toList()..sort();
        final employeeSpecialties = <String>{};
        for (final employee in employees) {
          final raw = employee['specialties'] ?? employee['specialtiesJson'];
          if (raw is List) employeeSpecialties.addAll(raw.map((value) => value.toString()));
          if (raw is String && raw.trim().isNotEmpty) { try { final decoded = jsonDecode(raw); if (decoded is List) employeeSpecialties.addAll(decoded.map((value) => value.toString())); } catch (_) {} }
        }
        _employees = employees;
        _eligibleDates = eligible;
        _eligibilityError = eligibilityError;
        _isOwner = isOwner;
        _template = template;
        _selectedSpecialties = selectedSpecialties;
        _selectedEmployees = selectedEmployees;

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

  void _changeMonth(int delta) {
    setState(() => _month = DateTime(_month.year, _month.month + delta));
    _load();
  }

  Map<String, List<Map<String, dynamic>>> get _grouped {
    final result = <String, List<Map<String, dynamic>>>{};
    for (final row in _assignments) {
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
                          ..._specialties.map((item) => DropdownMenuItem(
                                value: item,
                                child: Text(item),
                              )),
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
                    child: Center(child: Text('لا توجد مناوبات مسجلة لهذا الشهر.')),
                  ),
                )
              else
                for (final entry in groups.entries)
                  _dayCard(entry.key, entry.value),
              const SizedBox(height: 12),
              Text(
                'هذه الشاشة تعرض المناوبات وحالة الاعتماد والمستندات للقراءة فقط. عمليات التعديل والاعتماد وإصدار المستندات ستُفعّل بعد نقل ضوابط الموقع واختبارها.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: colors.onSurfaceVariant,
                  fontSize: 11,
                ),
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
                    'حالة الاعتماد والمستندات',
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
            Text('عدد التكليفات في الاعتماد: ${_value(_approval?['assignmentCount'], '—')}'),
            Text('قوالب الاختصاصات: ${_templates.length}'),
            Text('المستندات الصادرة: ${_documents.length}'),
            Text('حالة إصدار المستندات: ${_documentsReady ? 'متاح' : 'غير مفعّل'}'),
            Text('حالة إلغاء المستندات: ${_cancellationReady ? 'متاح' : 'غير مفعّل'}'),
            if (_cancelledDocuments.isNotEmpty)
              Text('المستندات الملغاة: ${_cancelledDocuments.length}'),
            if (_approval?['rejectionReason'] != null &&
                '${_approval?['rejectionReason']}'.trim().isNotEmpty)
              Text('سبب الرفض: ${_approval?['rejectionReason']}'),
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
      final specialty = _value(a['specialty'], '').compareTo(
        _value(b['specialty'], ''),
      );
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
                Icon(Icons.calendar_today_rounded, color: colors.primary, size: 18),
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
                trailing: row['notes'] == null || '${row['notes']}'.trim().isEmpty
                    ? null
                    : const Icon(Icons.notes_rounded, size: 18),
              ),
          ],
        ),
      ),
    );
  }
}
