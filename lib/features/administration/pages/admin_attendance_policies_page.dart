import 'package:flutter/material.dart';

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';

class AdminAttendancePoliciesPage extends StatefulWidget {
  const AdminAttendancePoliciesPage({super.key});

  @override
  State<AdminAttendancePoliciesPage> createState() => _AdminAttendancePoliciesPageState();
}

class _AdminAttendancePoliciesPageState extends State<AdminAttendancePoliciesPage> {
  HadirApi? _api;
  Map<String, dynamic> _references = <String, dynamic>{};
  List<Map<String, dynamic>> _policies = <Map<String, dynamic>>[];
  String? _organizationId;
  String? _branchId;
  String? _departmentId;
  bool _loading = true;
  bool _saving = false;
  String? _error;
  String? _success;
  String _newEntityType = 'branch';

  final _version = TextEditingController();
  final _effectiveFrom = TextEditingController();
  final _effectiveTo = TextEditingController();
  final _reason = TextEditingController();
  final _grace = TextEditingController(text: '10');
  final _earlyGrace = TextEditingController(text: '0');
  final _overtimeGrace = TextEditingController(text: '15');
  final _minimumOvertime = TextEditingController(text: '0');
  final _maximumOvertime = TextEditingController(text: '240');
  final _maxShift = TextEditingController(text: '4320');
  final _absenceAfter = TextEditingController(text: '0');
  final _roundingStep = TextEditingController(text: '1');
  final _nightStart = TextEditingController(text: '22:00');
  final _nightEnd = TextEditingController(text: '06:00');
  final _newCode = TextEditingController();
  final _newName = TextEditingController();
  final _newTimezone = TextEditingController(text: 'Asia/Damascus');
  String _roundingMode = 'NONE';
  bool _autoApprove = true;

  List<Map<String, dynamic>> _rows(dynamic value) => value is List
      ? value.whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList()
      : <Map<String, dynamic>>[];

  String _date(DateTime value) =>
      '${value.year.toString().padLeft(4, '0')}-${value.month.toString().padLeft(2, '0')}-${value.day.toString().padLeft(2, '0')}';

  int _number(TextEditingController controller) => int.tryParse(controller.text.trim()) ?? -1;

  @override
  void initState() {
    super.initState();
    final now = HadirTime.now();
    _effectiveFrom.text = _date(now);
    _version.text = 'policy-${_date(now).replaceAll('-', '')}-v2';
    _initialize();
  }

  @override
  void dispose() {
    for (final controller in [
      _version, _effectiveFrom, _effectiveTo, _reason, _grace, _earlyGrace,
      _overtimeGrace, _minimumOvertime, _maximumOvertime, _maxShift,
      _absenceAfter, _roundingStep, _nightStart, _nightEnd, _newCode, _newName, _newTimezone,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _initialize() async {
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty) throw StateError('انتهت جلسة الإدارة.');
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
      final values = await Future.wait([
        api.organizationalReference(),
        api.enterprisePolicies(),
      ]);
      if (!mounted) return;
      final references = values[0];
      final organizations = _rows(references['organizations']);
      setState(() {
        _references = references;
        _policies = _rows(values[1]['policies']);
        _organizationId ??= organizations.isNotEmpty ? '${organizations.first['id']}' : null;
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

  List<Map<String, dynamic>> get _organizations => _rows(_references['organizations']);
  List<Map<String, dynamic>> get _branches => _rows(_references['branches'])
      .where((row) => row['organizationId'] == _organizationId).toList();
  List<Map<String, dynamic>> get _departments => _rows(_references['departments'])
      .where((row) => row['organizationId'] == _organizationId &&
          (_branchId == null || row['branchId'] == null || row['branchId'] == _branchId)).toList();

  Future<void> _createReference() async {
    final api = _api;
    if (api == null) return;
    if (_newCode.text.trim().length < 2 || _newName.text.trim().isEmpty ||
        (_newEntityType != 'organization' && _organizationId == null)) {
      setState(() => _error = 'أدخل الرمز والاسم وحدد المؤسسة عند إضافة فرع أو قسم.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
      _success = null;
    });
    try {
      final created = await api.createOrganizationalReference(
        entity: _newEntityType,
        code: _newCode.text.trim(),
        name: _newName.text.trim(),
        organizationId: _newEntityType == 'organization' ? null : _organizationId,
        branchId: _newEntityType == 'department' ? _branchId : null,
        timezone: _newEntityType == 'organization' ? _newTimezone.text.trim() : null,
      );
      if (!mounted) return;
      setState(() {
        if (_newEntityType == 'organization') _organizationId = '${created['id']}';
        if (_newEntityType == 'branch') _branchId = '${created['id']}';
        if (_newEntityType == 'department') _departmentId = '${created['id']}';
        _success = 'تمت إضافة العنصر إلى الهيكل التنظيمي.';
        _newCode.clear();
        _newName.clear();
      });
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _renameReference(String entity, Map<String, dynamic> row) async {
    final controller = TextEditingController(text: '${row['name'] ?? ''}');
    final name = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('تعديل الاسم'),
        content: TextField(controller: controller, autofocus: true, decoration: const InputDecoration(labelText: 'الاسم')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, controller.text.trim()), child: const Text('حفظ')),
        ],
      ),
    );
    controller.dispose();
    if (name == null || name.trim().isEmpty || name.trim() == row['name']) return;
    final api = _api;
    if (api == null) return;
    setState(() { _saving = true; _error = null; });
    try {
      await api.updateOrganizationalReference(entity: entity, id: '${row['id']}', name: name.trim());
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _archiveReference(String entity, Map<String, dynamic> row) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('أرشفة العنصر'),
        content: const Text('سيتم إيقاف العنصر دون حذف سجلاته. لا يمكن أرشفته إذا كان مرتبطاً بموظفين أو عناصر تابعة نشطة.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('أرشفة')),
        ],
      ),
    );
    if (confirmed != true) return;
    final api = _api;
    if (api == null) return;
    setState(() { _saving = true; _error = null; });
    try {
      await api.updateOrganizationalReference(entity: entity, id: '${row['id']}', active: false);
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _referenceTile(String entity, Map<String, dynamic> row) => ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text('${row['name'] ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${row['code'] ?? ''} · ${row['id'] ?? ''}'),
        trailing: Wrap(
          spacing: 0,
          children: [
            IconButton(onPressed: _saving ? null : () => _renameReference(entity, row), icon: const Icon(Icons.edit_outlined), tooltip: 'تعديل الاسم'),
            IconButton(onPressed: _saving ? null : () => _archiveReference(entity, row), icon: const Icon(Icons.archive_outlined), tooltip: 'أرشفة'),
          ],
        ),
      );

  Future<void> _save() async {
    final api = _api;
    if (api == null || _organizationId == null) return;
    final numbers = [
      _number(_grace), _number(_earlyGrace), _number(_overtimeGrace),
      _number(_minimumOvertime), _number(_maximumOvertime), _number(_maxShift),
      _number(_absenceAfter), _number(_roundingStep),
    ];
    if (_version.text.trim().length < 3 || _reason.text.trim().isEmpty ||
        _effectiveFrom.text.trim().isEmpty || numbers.any((value) => value < 0) ||
        numbers[5] < 60 || numbers[7] < 1 || numbers[3] > numbers[4] ||
        !RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(_nightStart.text) ||
        !RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(_nightEnd.text) ||
        (_effectiveTo.text.isNotEmpty && _effectiveTo.text.compareTo(_effectiveFrom.text) < 0)) {
      setState(() => _error = 'تحقق من الإصدار والتواريخ والقيم الرقمية وسبب التغيير.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
      _success = null;
    });
    try {
      await api.createEnterprisePolicy(policy: {
        'organizationId': _organizationId,
        'branchId': _branchId,
        'departmentId': _departmentId,
        'version': _version.text.trim(),
        'effectiveFrom': _effectiveFrom.text.trim(),
        'effectiveTo': _effectiveTo.text.trim().isEmpty ? null : _effectiveTo.text.trim(),
        'reason': _reason.text.trim(),
        'policy': {
          'version': _version.text.trim(),
          'graceMinutes': numbers[0],
          'earlyLeaveGraceMinutes': numbers[1],
          'overtimeGraceMinutes': numbers[2],
          'minimumOvertimeMinutes': numbers[3],
          'maximumOvertimeMinutes': numbers[4],
          'maxShiftMinutes': numbers[5],
          'absenceAfterMinutes': numbers[6],
          'rounding': {'mode': _roundingMode, 'stepMinutes': numbers[7]},
          'nightWindow': {'start': _nightStart.text.trim(), 'end': _nightEnd.text.trim()},
          'autoApprove': _autoApprove,
        },
      });
      if (!mounted) return;
      setState(() {
        _success = 'تم حفظ نسخة السياسة الجديدة وإغلاق النسخة السابقة عند الحاجة.';
        _reason.clear();
      });
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = HadirApi.errorMessage(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _numberField(String label, TextEditingController controller) => SizedBox(
        width: 190,
        child: TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: label, border: const OutlineInputBorder()),
        ),
      );

  Widget _textField(String label, TextEditingController controller, {bool required = false}) => SizedBox(
        width: 240,
        child: TextField(
          controller: controller,
          decoration: InputDecoration(labelText: required ? '$label *' : label, border: const OutlineInputBorder()),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('سياسات الحضور المؤسسية'),
        actions: [IconButton(onPressed: _loading ? null : _load, icon: const Icon(Icons.refresh), tooltip: 'تحديث')],
      ),
      body: Directionality(
        textDirection: TextDirection.rtl,
        child: _loading && _references.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(12),
                children: [
                  if (_error != null) Card(color: theme.colorScheme.errorContainer, child: Padding(padding: const EdgeInsets.all(12), child: Text(_error!))),
                  if (_success != null) Card(color: theme.colorScheme.secondaryContainer, child: Padding(padding: const EdgeInsets.all(12), child: Text(_success!))),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('إصدار سياسة جديدة', style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                          const SizedBox(height: 12),
                          Wrap(spacing: 10, runSpacing: 10, children: [
                            SizedBox(width: 260, child: DropdownButtonFormField<String>(
                              initialValue: _organizationId,
                              decoration: const InputDecoration(labelText: 'المؤسسة', border: OutlineInputBorder()),
                              items: _organizations.map((row) => DropdownMenuItem(value: '${row['id']}', child: Text('${row['name']}'))).toList(),
                              onChanged: (value) => setState(() { _organizationId = value; _branchId = null; _departmentId = null; }),
                            )),
                            SizedBox(width: 260, child: DropdownButtonFormField<String>(
                              initialValue: _branchId,
                              decoration: const InputDecoration(labelText: 'الفرع (اختياري)', border: OutlineInputBorder()),
                              items: [const DropdownMenuItem<String>(value: null, child: Text('كل الفروع')), ..._branches.map((row) => DropdownMenuItem(value: '${row['id']}', child: Text('${row['name']}')))],
                              onChanged: (value) => setState(() { _branchId = value; _departmentId = null; }),
                            )),
                            SizedBox(width: 260, child: DropdownButtonFormField<String>(
                              initialValue: _departmentId,
                              decoration: const InputDecoration(labelText: 'القسم (اختياري)', border: OutlineInputBorder()),
                              items: [const DropdownMenuItem<String>(value: null, child: Text('كل الأقسام')), ..._departments.map((row) => DropdownMenuItem(value: '${row['id']}', child: Text('${row['name']}')))],
                              onChanged: (value) => setState(() => _departmentId = value),
                            )),
                            _textField('الإصدار', _version, required: true),
                            _textField('تاريخ السريان YYYY-MM-DD', _effectiveFrom, required: true),
                            _textField('تاريخ الانتهاء (اختياري)', _effectiveTo),
                          ]),
                          const SizedBox(height: 14),
                          Wrap(spacing: 10, runSpacing: 10, children: [
                            _numberField('سماح التأخير بالدقائق', _grace),
                            _numberField('سماح الانصراف المبكر', _earlyGrace),
                            _numberField('سماح الإضافي', _overtimeGrace),
                            _numberField('أقل إضافي مستحق', _minimumOvertime),
                            _numberField('أقصى إضافي بالدقائق', _maximumOvertime),
                            _numberField('أقصى طول مناوبة', _maxShift),
                            _numberField('دقائق الغياب بعد البداية', _absenceAfter),
                            _numberField('خطوة التقريب بالدقائق', _roundingStep),
                            _textField('بداية الفترة الليلية HH:MM', _nightStart),
                            _textField('نهاية الفترة الليلية HH:MM', _nightEnd),
                            SizedBox(width: 190, child: DropdownButtonFormField<String>(
                              initialValue: _roundingMode,
                              decoration: const InputDecoration(labelText: 'التقريب', border: OutlineInputBorder()),
                              items: const [DropdownMenuItem(value: 'NONE', child: Text('بدون تقريب')), DropdownMenuItem(value: 'NEAREST', child: Text('الأقرب'))],
                              onChanged: (value) => setState(() => _roundingMode = value ?? 'NONE'),
                            )),
                          ]),
                          const SizedBox(height: 12),
                          SwitchListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('السماح بالاعتماد الآلي عند استيفاء الشروط'),
                            value: _autoApprove,
                            onChanged: (value) => setState(() => _autoApprove = value),
                          ),
                          _textField('سبب إصدار السياسة', _reason, required: true),
                          const SizedBox(height: 12),
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: FilledButton.icon(
                              onPressed: _saving ? null : _save,
                              icon: const Icon(Icons.save_outlined),
                              label: Text(_saving ? 'جارٍ الحفظ…' : 'حفظ نسخة السياسة'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('إضافة عنصر إلى الهيكل التنظيمي', style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                          const SizedBox(height: 12),
                          Wrap(spacing: 10, runSpacing: 10, children: [
                            SizedBox(width: 220, child: DropdownButtonFormField<String>(
                              initialValue: _newEntityType,
                              decoration: const InputDecoration(labelText: 'نوع العنصر', border: OutlineInputBorder()),
                              items: const [
                                DropdownMenuItem(value: 'organization', child: Text('مؤسسة')),
                                DropdownMenuItem(value: 'branch', child: Text('فرع')),
                                DropdownMenuItem(value: 'department', child: Text('قسم')),
                              ],
                              onChanged: (value) => setState(() => _newEntityType = value ?? 'branch'),
                            )),
                            if (_newEntityType != 'organization')
                              SizedBox(width: 250, child: DropdownButtonFormField<String>(
                                initialValue: _organizationId,
                                decoration: const InputDecoration(labelText: 'المؤسسة', border: OutlineInputBorder()),
                                items: _organizations.map((row) => DropdownMenuItem(value: '${row['id']}', child: Text('${row['name']}'))).toList(),
                                onChanged: (value) => setState(() { _organizationId = value; _branchId = null; _departmentId = null; }),
                              )),
                            if (_newEntityType == 'department')
                              SizedBox(width: 240, child: DropdownButtonFormField<String>(
                                initialValue: _branchId,
                                decoration: const InputDecoration(labelText: 'الفرع (اختياري)', border: OutlineInputBorder()),
                                items: [const DropdownMenuItem<String>(value: null, child: Text('دون فرع محدد')), ..._branches.map((row) => DropdownMenuItem(value: '${row['id']}', child: Text('${row['name']}')))],
                                onChanged: (value) => setState(() => _branchId = value),
                              )),
                            _textField('الرمز', _newCode, required: true),
                            _textField('الاسم', _newName, required: true),
                            if (_newEntityType == 'organization') _textField('المنطقة الزمنية', _newTimezone, required: true),
                          ]),
                          const SizedBox(height: 12),
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: OutlinedButton.icon(
                              onPressed: _saving ? null : _createReference,
                              icon: const Icon(Icons.add_business_outlined),
                              label: const Text('إضافة إلى الهيكل'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('تعديل وأرشفة الهيكل التنظيمي', style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                          const SizedBox(height: 8),
                          const Text('المؤسسات'),
                          for (final row in _organizations) _referenceTile('organization', row),
                          const Divider(),
                          const Text('الفروع'),
                          for (final row in _rows(_references['branches'])) _referenceTile('branch', row),
                          const Divider(),
                          const Text('الأقسام'),
                          for (final row in _rows(_references['departments'])) _referenceTile('department', row),
                        ],
                      ),
                    ),
                  ),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('سجل نسخ السياسات', style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900)),
                          const SizedBox(height: 10),
                          if (_policies.isEmpty) const Text('لا توجد سياسات مسجلة.')
                          else for (final policy in _policies)
                            ListTile(
                              contentPadding: EdgeInsets.zero,
                              leading: const Icon(Icons.policy_outlined),
                              title: Text('${policy['version'] ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w800)),
                              subtitle: Text('${policy['organizationId'] ?? ''} · ${policy['branchId'] ?? 'كل الفروع'} · ${policy['departmentId'] ?? 'كل الأقسام'}\n${policy['effectiveFrom'] ?? ''} – ${policy['effectiveTo'] ?? 'مستمر'}'),
                              trailing: Wrap(
                                spacing: 2,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  Text('${policy['policy'] is Map ? (policy['policy'] as Map)['graceMinutes'] ?? '—' : '—'} د'),
                                  IconButton(
                                    tooltip: 'استعادة هذه النسخة كإصدار جديد',
                                    icon: const Icon(Icons.restore_outlined),
                                    onPressed: _saving ? null : () {
                                      final values = policy['policy'] is Map ? Map<String, dynamic>.from(policy['policy'] as Map) : <String, dynamic>{};
                                      if (values.isEmpty) return;
                                      final rounding = values['rounding'] is Map ? Map<String, dynamic>.from(values['rounding'] as Map) : <String, dynamic>{};
                                      final night = values['nightWindow'] is Map ? Map<String, dynamic>.from(values['nightWindow'] as Map) : <String, dynamic>{};
                                      setState(() {
                                        _organizationId = '${policy['organizationId']}';
                                        _branchId = policy['branchId']?.toString();
                                        _departmentId = policy['departmentId']?.toString();
                                        _version.text = 'policy-restore-${_date(HadirTime.now()).replaceAll('-', '')}-v${_policies.length + 1}';
                                        _effectiveFrom.text = _date(HadirTime.now());
                                        _effectiveTo.clear();
                                        _reason.text = 'استعادة إعدادات النسخة ${policy['version']} مع حفظها كنسخة جديدة';
                                        _grace.text = '${values['graceMinutes'] ?? 10}';
                                        _earlyGrace.text = '${values['earlyLeaveGraceMinutes'] ?? 0}';
                                        _overtimeGrace.text = '${values['overtimeGraceMinutes'] ?? 15}';
                                        _minimumOvertime.text = '${values['minimumOvertimeMinutes'] ?? 0}';
                                        _maximumOvertime.text = '${values['maximumOvertimeMinutes'] ?? 240}';
                                        _maxShift.text = '${values['maxShiftMinutes'] ?? 4320}';
                                        _absenceAfter.text = '${values['absenceAfterMinutes'] ?? 0}';
                                        _roundingMode = rounding['mode']?.toString() ?? 'NONE';
                                        _roundingStep.text = '${rounding['stepMinutes'] ?? 1}';
                                        _nightStart.text = night['start']?.toString() ?? '22:00';
                                        _nightEnd.text = night['end']?.toString() ?? '06:00';
                                        _autoApprove = values['autoApprove'] == true;
                                        _success = 'تم تحميل النسخة كقالب. احفظ لإنشاء نسخة جديدة مؤرخة دون تعديل السجل التاريخي.';
                                      });
                                    },
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  const Padding(
                    padding: EdgeInsets.all(8),
                    child: Text('تُطبّق السياسة الأكثر تخصيصاً حسب القسم ثم الفرع ثم المؤسسة، وتُختار وفق تاريخ المناوبة المحلي. إنشاء نسخة جديدة يغلق السابقة في اليوم السابق للسريان ولا يعيد كتابة التقييمات التاريخية تلقائياً.'),
                  ),
                ],
              ),
      ),
    );
  }
}
