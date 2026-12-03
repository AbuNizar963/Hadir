import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import '../../../core/hadir_brand.dart';
import '../../../core/session.dart';

class ManagerRequestsPage extends StatefulWidget {
  const ManagerRequestsPage({super.key});

  @override
  State<ManagerRequestsPage> createState() => _ManagerRequestsPageState();
}

class _ManagerRequestsPageState extends State<ManagerRequestsPage> {
  static const _baseUrl = 'https://hadir-api.abunizar963.workers.dev';
  final _session = HadirSession();
  late final Dio _dio;
  bool _loading = true;
  String? _error;
  String? _busy;
  List<Map<String, dynamic>> _requests = [];

  @override
  void initState() {
    super.initState();
    _dio = Dio(BaseOptions(
      baseUrl: _baseUrl,
      connectTimeout: const Duration(seconds: 20),
      receiveTimeout: const Duration(seconds: 20),
      sendTimeout: const Duration(seconds: 20),
    ));
    _load();
  }

  Future<void> _load() async {
    if (mounted) setState(() { _loading = true; _error = null; });
    try {
      final token = await _session.adminToken();
      if (token == null || token.isEmpty) throw Exception('انتهت جلسة الإدارة.');
      _dio.options.headers['Authorization'] = 'Bearer $token';
      final responses = await Future.wait<Response<dynamic>>([
        _dio.get('/api/requests'),
        _dio.get('/api/device-rebind-requests'),
        _dio.get('/api/hr/leave-requests'),
      ]);
      final legacy = _asList(responses[0].data).map((row) => _normalize(row, 'request')).toList();
      final rebind = _asList(responses[1].data).map((row) => _normalize(row, 'device-rebind')).toList();
      final hrLeaves = _asList(responses[2].data).map((row) => _normalize(row, 'hr-leave')).toList();
      final merged = [...legacy, ...rebind, ...hrLeaves]
        ..sort((a, b) => _date(b['createdAt']).compareTo(_date(a['createdAt'])));
      if (!mounted) return;
      setState(() { _requests = merged; _loading = false; });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e is DioException
            ? 'تعذر تحميل الطلبات (${e.response?.statusCode ?? 'شبكة'}).'
            : e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  List<dynamic> _asList(dynamic data) {
    if (data is List) return data;
    if (data is Map && data['requests'] is List) return data['requests'] as List;
    return const [];
  }

  Map<String, dynamic> _normalize(dynamic raw, String type) {
    final row = raw is Map ? Map<String, dynamic>.from(raw) : <String, dynamic>{};
    return {
      'id': '${row['id'] ?? ''}',
      'type': type == 'device-rebind'
          ? 'device-rebind'
          : type == 'hr-leave'
              ? 'hr-leave'
              : '${row['type'] ?? 'request'}',
      'employeeName': '${row['employee_name'] ?? row['employeeName'] ?? row['name'] ?? 'موظف'}',
      'jobNumber': '${row['job_number'] ?? row['jobNumber'] ?? '—'}',
      'reason': '${row['reason'] ?? row['note'] ?? 'بدون سبب'}',
      'deviceLabel': row['device_label'] ?? row['deviceLabel'],
      'startAt': row['start_at'] ?? row['startAt'],
      'endAt': row['end_at'] ?? row['endAt'],
      'status': row['completed_at'] != null
          ? 'completed'
          : '${row['status'] ?? 'pending'}' == 'returned'
              ? (row['actual_return_at'] != null ? 'returned-early' : 'returned-for-edit')
              : '${row['status'] ?? 'pending'}',
      'actualReturnAt': row['actual_return_at'],
      'completedAt': row['completed_at'],
      'createdAt': '${row['created_at'] ?? row['createdAt'] ?? DateTime.now().toIso8601String()}',
    };
  }

  DateTime _date(dynamic value) => DateTime.tryParse('$value') ?? DateTime.fromMillisecondsSinceEpoch(0);

  String _shortDate(dynamic value) {
    final text = '${value ?? ''}';
    return text.length > 10 ? text.substring(0, 10) : text;
  }

  Future<void> _review(Map<String, dynamic> request, String status) async {
    final id = '${request['id']}';
    final type = '${request['type']}';
    if (id.isEmpty) return;
    setState(() => _busy = id);
    try {
      final token = await _session.adminToken();
      if (token == null || token.isEmpty) throw Exception('انتهت جلسة الإدارة.');
      _dio.options.headers['Authorization'] = 'Bearer $token';
      if (type == 'device-rebind') {
        await _dio.patch('/api/device-rebind-requests', data: {'id': id, 'status': status});
      } else if (type == 'hr-leave') {
        await _dio.patch('/api/hr/leave-requests/${Uri.encodeComponent(id)}', data: {'status': status});
      } else {
        await _dio.patch('/api/requests/${Uri.encodeComponent(id)}', data: {'status': status});
      }
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e is DioException ? 'تعذر تحديث الطلب.' : e.toString().replaceFirst('Exception: ', ''))));
      setState(() => _busy = null);
    }
  }

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  Future<String?> _ask(String title, {String hint = ""}) async {
    final controller = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(title),
        content: TextField(controller: controller, autofocus: true, decoration: InputDecoration(hintText: hint), maxLines: 2),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text("إلغاء")),
          FilledButton(onPressed: () => Navigator.pop(dialogContext, controller.text.trim()), child: const Text("تأكيد")),
        ],
      ),
    );
    controller.dispose();
    return result;
  }

  Future<void> _manageApproval(Map<String, dynamic> request, String action) async {
    if (request["type"] != "hr-leave" || _busy != null) return;
    final reason = await _ask(action == "delegate" ? "سبب التفويض" : action == "escalate" ? "سبب التصعيد" : "سبب الإرجاع للتعديل");
    if (!mounted || reason == null || reason.isEmpty) return;
    final payload = <String, dynamic>{"action": action, "reason": reason};
    if (action == "delegate") {
      List<Map<String, dynamic>> candidates;
      try {
        final response = await _dio.get("/api/admins");
        candidates = (response.data as List)
            .whereType<Map>()
            .map((item) => Map<String, dynamic>.from(item))
            .where((item) =>
              (item["active"] == true || item["active"] == 1 || item["active"] == "1") &&
              item["role"] == "manager",
            )
            .toList();
      } catch (_) {
        _snack("تعذر تحميل قائمة المديرين للتفويض.");
        return;
      }
      if (!mounted || candidates.isEmpty) {
        _snack("لا يوجد مدير نشط متاح للتفويض.");
        return;
      }
      final choices = candidates
          .map(
            (item) =>
                '${item["id"]} — ${item["name"]} (${item["username"]})',
          )
          .join('\n');
      final target = await _ask('اختر رقم حساب المدير من القائمة:\n$choices');
      if (!mounted ||
          target == null ||
          !candidates.any((item) => item["id"].toString() == target)) {
        _snack("اختر مديراً نشطاً من القائمة.");
        return;
      }
      final endsAt = await _ask("نهاية التفويض بصيغة ISO 8601", hint: "2026-12-10T16:00:00Z");
      if (!mounted || endsAt == null || DateTime.tryParse(endsAt) == null) { _snack("أدخل نهاية تفويض صحيحة."); return; }
      payload["toApproverId"] = target;
      payload["startsAt"] = DateTime.now().toUtc().toIso8601String();
      payload["endsAt"] = DateTime.parse(endsAt).toUtc().toIso8601String();
    }
    if (action == "escalate") payload["toRole"] = "owner";
    final id = request["id"]?.toString() ?? "";
    if (id.isEmpty) return;
    setState(() => _busy = id);
    try {
      await _dio.patch("/api/hr/leave-requests/${Uri.encodeComponent(id)}", data: payload);
      await _load();
    } catch (error) {
      if (mounted) _snack(error is DioException ? "تعذر تنفيذ إجراء الموافقة." : error.toString());
    } finally { if (mounted) setState(() => _busy = null); }
  }

  Future<void> _runLifecycle(Map<String, dynamic> request, String action) async {
    if (request["type"] != "hr-leave" || _busy != null) return;
    if (action == "cancel") {
      final confirmed = await showDialog<bool>(context: context, builder: (dialogContext) => AlertDialog(
        title: const Text("إلغاء الإجازة"),
        content: const Text("سيتم استعادة الرصيد وفق سجل الإجازة. هل تريد المتابعة؟"),
        actions: [TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text("تراجع")), FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text("تأكيد"))],
      ));
      if (!mounted || confirmed != true) return;
    }
    String? value;
    if (action != "cancel") {
      value = await _ask(action == "extend" ? "النهاية الجديدة بصيغة ISO" : action == "split" ? "وقت التقسيم بصيغة ISO" : "وقت العودة الفعلية بصيغة ISO", hint: "2026-12-10T16:00:00Z");
      if (!mounted || value == null || DateTime.tryParse(value) == null) { _snack("أدخل تاريخاً ووقتاً صحيحين بصيغة ISO."); return; }
    }
    final reason = await _ask("سبب الإجراء الإداري");
    if (!mounted || reason == null || reason.isEmpty) return;
    final start = DateTime.tryParse((request["startAt"] ?? request["start_at"] ?? "").toString());
    final end = DateTime.tryParse((request["endAt"] ?? request["end_at"] ?? "").toString());
    final boundary = value == null ? null : DateTime.tryParse(value);
    if (action != "cancel") {
      final valid = start != null && end != null && boundary != null && (action == "extend" ? boundary.isAfter(end) : boundary.isAfter(start) && boundary.isBefore(end));
      if (!valid) { _snack(action == "extend" ? "يجب أن تتجاوز النهاية الجديدة نهاية الإجازة." : "يجب أن يقع الوقت داخل فترة الإجازة."); return; }
    }
    final id = request["id"]?.toString() ?? "";
    if (id.isEmpty) return;
    final payload = <String, dynamic>{
      "action": action,
      "idempotencyKey": "flutter-manager-leave-$action-${DateTime.now().microsecondsSinceEpoch}",
      "reason": reason,
      if (action == "extend") "newEndAt": DateTime.parse(value!).toUtc().toIso8601String(),
      if (action == "split") "splitAt": DateTime.parse(value!).toUtc().toIso8601String(),
      if (action == "early_return") "actualReturnAt": DateTime.parse(value!).toUtc().toIso8601String(),
    };
    setState(() => _busy = id);
    try {
      await _dio.patch("/api/hr/leave-requests/${Uri.encodeComponent(id)}", data: payload);
      await _load();
    } catch (error) {
      if (mounted) _snack(error is DioException ? "تعذر تحديث دورة حياة الإجازة." : error.toString());
    } finally { if (mounted) setState(() => _busy = null); }
  }
  String _typeLabel(String type) {
    switch (type) {
      case 'permission': return 'استئذان';
      case 'leave': return 'إجازة';
      case 'hr-leave': return 'إجازة مؤسسية';
      case 'device-rebind': return 'فك ربط الهاتف';
      case 'checkout': return 'انصراف';
      default: return 'طلب موظف';
    }
  }

  String _statusLabel(String status) {
    switch (status) {
      case 'pending': return 'قيد المراجعة';
      case 'approved': return 'موافق عليه';
      case 'rejected': return 'مرفوض';
      case 'confirmed': return 'تم التأكيد';
      case 'completed': return 'انتهت الإجازة';
      case 'returned-early': return 'عاد مبكرًا';
      case 'returned-for-edit': return 'معاد للتعديل';
      default: return status;
    }
  }

  @override
  Widget build(BuildContext context) {
    final pending = _requests.where((r) => r['status'] == 'pending').toList();
    final history = _requests.where((r) => r['status'] != 'pending').take(50).toList();
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('طلبات الموظفين', style: TextStyle(fontWeight: FontWeight.w900)),
          actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh_rounded))],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? _errorView()
                : RefreshIndicator(onRefresh: _load, child: ListView(padding: const EdgeInsets.all(18), children: [
                    _hero(pending.length),
                    const SizedBox(height: 16),
                    if (pending.isEmpty)
                      const _Empty(text: 'لا توجد طلبات بانتظار المراجعة.')
                    else ...[
                      Text('الطلبات الجديدة  ${pending.length}', style: const TextStyle(fontWeight: FontWeight.w900)),
                      const SizedBox(height: 8),
                      ...pending.map(_pendingCard),
                    ],
                    if (history.isNotEmpty) ...[
                      const SizedBox(height: 18),
                      const Text('السجل السابق', style: TextStyle(fontWeight: FontWeight.w900)),
                      const SizedBox(height: 8),
                      ...history.map(_historyCard),
                    ],
                  ])),
      ),
    );
  }

  Widget _hero(int pending) => Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          gradient: const LinearGradient(begin: Alignment.topRight, end: Alignment.bottomLeft, colors: [HadirBrand.primary, HadirBrand.primaryDark]),
          borderRadius: BorderRadius.circular(HadirBrand.radiusXl),
        ),
        child: Row(children: [
          const Icon(Icons.inbox_rounded, color: Colors.white, size: 32),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('طلبات بانتظار المراجعة', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900)),
            const SizedBox(height: 5),
            Text('$pending طلب يحتاج إلى إجراء إداري.', style: const TextStyle(color: Colors.white70, fontSize: 12)),
          ])),
          Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), decoration: BoxDecoration(color: Colors.white24, borderRadius: BorderRadius.circular(14)), child: Text('$pending', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900))),
        ]),
      );

  Widget _pendingCard(Map<String, dynamic> request) {
    final id = '${request['id']}';
    final busy = _busy == id;
    final rebind = request['type'] == 'device-rebind';
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(padding: const EdgeInsets.all(15), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('${request['employeeName']} · ${request['jobNumber']}', style: const TextStyle(fontWeight: FontWeight.w900))),
          Text(_typeLabel('${request['type']}'), style: TextStyle(color: rebind ? HadirBrand.warning : HadirBrand.primary, fontWeight: FontWeight.w800, fontSize: 12)),
        ]),
        const SizedBox(height: 7),
        Text('${request['reason']}', style: const TextStyle(fontSize: 12, color: HadirBrand.muted)),
        if (request['type'] == 'hr-leave' && (request['startAt'] != null || request['endAt'] != null))
          Padding(padding: const EdgeInsets.only(top: 5), child: Text('الفترة: ${_shortDate(request['startAt'])} → ${_shortDate(request['endAt'])}', style: const TextStyle(fontSize: 11, color: HadirBrand.muted))),
        if (rebind && request['deviceLabel'] != null) ...[const SizedBox(height: 5), Text('الهاتف المطلوب: ${request['deviceLabel']}', style: const TextStyle(fontSize: 11))],
        const SizedBox(height: 5),
        Text(_date(request['createdAt']).toLocal().toString(), style: const TextStyle(fontSize: 10, color: HadirBrand.muted)),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: FilledButton(onPressed: busy ? null : () => _review(request, 'approved'), child: Text(busy ? 'جاري…' : 'موافقة'))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton(onPressed: busy ? null : () => _review(request, 'rejected'), child: const Text('رفض'))),
        ]),
        if (request['type'] == 'hr-leave') ...[
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            OutlinedButton(onPressed: busy ? null : () => _manageApproval(request, 'delegate'), child: const Text('تفويض')),
            OutlinedButton(onPressed: busy ? null : () => _manageApproval(request, 'escalate'), child: const Text('تصعيد للمالك')),
            OutlinedButton(onPressed: busy ? null : () => _manageApproval(request, 'return_for_edit'), child: const Text('إرجاع للتعديل')),
          ]),
        ],
      ])),
    );
  }

  Widget _historyCard(Map<String, dynamic> request) => Card(
        margin: const EdgeInsets.only(bottom: 7),
        child: Padding(
          padding: const EdgeInsets.all(8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ListTile(
              title: Text('${request['employeeName']} · ${request['jobNumber']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
              subtitle: Text('طلب ${_typeLabel('${request['type']}')} · ${request['reason']}', style: const TextStyle(fontSize: 11)),
              trailing: Text(_statusLabel('${request['status']}'), style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w800)),
            ),
            if (request['type'] == 'hr-leave' && (request['status'] == 'approved' || request['status'] == 'extended'))
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Wrap(spacing: 6, runSpacing: 6, children: [
                  OutlinedButton(onPressed: _busy != null ? null : () => _runLifecycle(request, 'cancel'), child: const Text('إلغاء الإجازة')),
                  OutlinedButton(onPressed: _busy != null ? null : () => _runLifecycle(request, 'extend'), child: const Text('تمديد')),
                  OutlinedButton(onPressed: _busy != null ? null : () => _runLifecycle(request, 'early_return'), child: const Text('عودة مبكرة')),
                  OutlinedButton(onPressed: _busy != null ? null : () => _runLifecycle(request, 'split'), child: const Text('تقسيم')),
                ]),
              ),
          ]),
        ),
      );

  Widget _errorView() => Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.cloud_off_rounded, size: 48),
        const SizedBox(height: 12),
        Text(_error!, textAlign: TextAlign.center),
        const SizedBox(height: 12),
        FilledButton(onPressed: _load, child: const Text('إعادة المحاولة')),
      ])));
}

class _Empty extends StatelessWidget {
  final String text;
  const _Empty({required this.text});
  @override
  Widget build(BuildContext context) => Card(child: Padding(padding: const EdgeInsets.all(24), child: Center(child: Text(text, style: const TextStyle(color: HadirBrand.muted)))));
}
