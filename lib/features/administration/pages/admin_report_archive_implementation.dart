import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import '../../../core/api.dart';
import '../../../core/session.dart';

class AdminReportArchivePage extends StatefulWidget {
  const AdminReportArchivePage({super.key});

  @override
  State<AdminReportArchivePage> createState() => _AdminReportArchivePageState();
}

class _AdminReportArchivePageState extends State<AdminReportArchivePage> {
  ColorScheme get _colors => Theme.of(context).colorScheme;
  HadirApi? _api;
  List<dynamic> _reports = const [];
  bool _loading = true;
  String? _error;
  String? _sharingId;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty)
        throw Exception('انتهت جلسة الإدارة.');
      final api = HadirApi(token: token);
      final reports = await api.archivedReports(limit: 100);
      if (!mounted) return;
      setState(() {
        _api = api;
        _reports = reports;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(e);
      });
    }
  }

  Future<void> _share(Map<String, dynamic> report) async {
    final id = _value(report['report_id']);
    if (id == '—' || _api == null) return;
    setState(() => _sharingId = id);
    try {
      final bytes = await _api!.downloadArchivedReport(id);
      if (bytes.isEmpty) throw Exception('ملف التقرير المؤرشف فارغ.');
      final fileName = _value(report['file_name']) == '—'
          ? 'hadir-report'
          : _value(report['file_name']);
      final mimeType = _value(report['mime_type']) == '—'
          ? 'application/octet-stream'
          : _value(report['mime_type']);
      await SharePlus.instance.share(ShareParams(
        files: [
          XFile.fromData(Uint8List.fromList(bytes),
              name: fileName, mimeType: mimeType)
        ],
        subject: 'تقرير HADIR المؤرشف',
        title: fileName,
      ));
    } catch (e) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(e));
    } finally {
      if (mounted) setState(() => _sharingId = null);
    }
  }

  Future<void> _delete(String id) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('حذف النسخة المؤرشفة؟'),
        content: Text(
            'سيتم حذف ملف التقرير المؤرشف فقط، ولن تتغير سجلات الحضور الأصلية.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text('إلغاء')),
          FilledButton.tonal(
              onPressed: () => Navigator.pop(context, true),
              child: Text('حذف')),
        ],
      ),
    );
    if (confirmed != true || _api == null) return;
    try {
      await _api!.deleteArchivedReport(id);
      await _load();
    } catch (e) {
      if (mounted) setState(() => _error = HadirApi.errorMessage(e));
    }
  }

  String _value(dynamic value) =>
      value == null || '$value'.trim().isEmpty ? '—' : '$value';

  String _size(dynamic value) {
    final bytes = double.tryParse('$value');
    if (bytes == null || bytes <= 0) return '—';
    if (bytes < 1024) return '${bytes.toStringAsFixed(0)} B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('أرشيف التقارير',
            style: TextStyle(fontWeight: FontWeight.w900)),
        actions: [
          IconButton(
              onPressed: _loading ? null : _load,
              icon: Icon(Icons.refresh_rounded))
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                    begin: Alignment.topRight,
                    end: Alignment.bottomLeft,
                    colors: [_colors.primary, _colors.primaryContainer]),
                borderRadius: BorderRadius.circular(26),
                boxShadow: [
                  BoxShadow(
                      blurRadius: 24,
                      offset: const Offset(0, 12),
                      color: _colors.shadow.withValues(alpha: .08))
                ],
              ),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Icon(Icons.inventory_2_outlined,
                          color: _colors.onPrimary),
                      SizedBox(width: 9),
                      Text('HADIR · REPORT VAULT',
                          style: TextStyle(
                              color: _colors.onPrimary.withValues(alpha: .72),
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 1.1))
                    ]),
                    SizedBox(height: 14),
                    Text('نسخ رسمية قابلة للتتبع',
                        style: TextStyle(
                            color: _colors.onPrimary,
                            fontSize: 23,
                            fontWeight: FontWeight.w900)),
                    SizedBox(height: 7),
                    Text(
                        'عرض حالة الأرشيف، الفترة، الإصدار، الحجم والبصمة دون تعديل بيانات الحضور الأصلية.',
                        style: TextStyle(
                            color: _colors.onPrimary.withValues(alpha: .72),
                            fontSize: 12,
                            height: 1.5)),
                  ]),
            ),
            const SizedBox(height: 14),
            if (_error != null)
              Card(
                  color: _colors.surfaceContainerHighest,
                  child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Row(children: [
                        Icon(Icons.error_outline_rounded, color: _colors.error),
                        const SizedBox(width: 9),
                        Expanded(
                            child: Text(_error!,
                                style: TextStyle(
                                    color: _colors.error, fontSize: 12)))
                      ]))),
            if (_loading) ...const [
              SizedBox(height: 30),
              Center(child: CircularProgressIndicator()),
              SizedBox(height: 16)
            ],
            if (!_loading && _reports.isEmpty)
              Card(
                  child: Padding(
                      padding: const EdgeInsets.symmetric(
                          vertical: 42, horizontal: 18),
                      child: Column(children: [
                        Icon(Icons.archive_outlined,
                            size: 46, color: _colors.onSurfaceVariant),
                        const SizedBox(height: 12),
                        Text('لا توجد نسخ مؤرشفة',
                            style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                                color: _colors.onSurface)),
                        const SizedBox(height: 5),
                        Text(
                            'أنشئ نسخة Excel أو CSV من شاشة التقارير لإضافتها إلى الأرشيف.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                                fontSize: 12, color: _colors.onSurfaceVariant))
                      ]))),
            ..._reports.map(
                (raw) => _archiveCard(Map<String, dynamic>.from(raw as Map))),
          ],
        ),
      ),
    );
  }

  Widget _archiveCard(Map<String, dynamic> report) {
    final id = _value(report['report_id']);
    final type = _value(report['report_type']);
    final status = _value(report['status']);
    final from = _value(report['period_from']);
    final to = _value(report['period_to']);
    final version = _value(report['report_version']);
    final hash = _value(report['data_snapshot_hash']);
    final fileName = _value(report['file_name']);
    final sharing = _sharingId == id;
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(15),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                    color: _colors.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(14)),
                child:
                    Icon(Icons.description_outlined, color: _colors.primary)),
            const SizedBox(width: 11),
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text('$from → $to',
                      style: TextStyle(
                          fontWeight: FontWeight.w900,
                          color: _colors.onSurface)),
                  const SizedBox(height: 3),
                  Text(fileName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 11, color: _colors.onSurfaceVariant))
                ])),
            PopupMenuButton<String>(
                onSelected: (action) {
                  if (action == 'share') _share(report);
                  if (action == 'delete' && id != '—') _delete(id);
                },
                itemBuilder: (_) => const [
                      PopupMenuItem(
                          value: 'share', child: Text('تنزيل ومشاركة')),
                      PopupMenuItem(value: 'delete', child: Text('حذف النسخة'))
                    ]),
          ]),
          const SizedBox(height: 13),
          Wrap(spacing: 7, runSpacing: 7, children: [
            _chip(Icons.category_outlined, type),
            _chip(Icons.verified_outlined, status),
            _chip(Icons.code_outlined, 'v$version'),
            _chip(Icons.data_usage_outlined, _size(report['file_size'])),
          ]),
          const SizedBox(height: 12),
          Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                  color: _colors.surfaceContainerLow,
                  borderRadius: BorderRadius.circular(12)),
              child:
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.fingerprint_rounded,
                    size: 18, color: _colors.primary),
                const SizedBox(width: 7),
                Expanded(
                    child: Text(hash,
                        style: TextStyle(
                            fontFamily: 'monospace',
                            fontSize: 10,
                            color: _colors.onSurfaceVariant)))
              ])),
          const SizedBox(height: 9),
          Row(children: [
            Icon(Icons.info_outline_rounded,
                size: 15, color: _colors.onSurfaceVariant),
            const SizedBox(width: 5),
            Expanded(
                child: Text('معرّف النسخة: $id',
                    style: TextStyle(
                        fontSize: 10, color: _colors.onSurfaceVariant))),
            if (sharing)
              const SizedBox(
                  width: 8,
                  height: 8,
                  child: CircularProgressIndicator(strokeWidth: 1.7)),
            TextButton(
                onPressed: sharing ? null : () => _showDetails(report),
                child: Text('التفاصيل'))
          ]),
        ]),
      ),
    );
  }

  Widget _chip(IconData icon, String label) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(
          color: _colors.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 14, color: _colors.primary),
        const SizedBox(width: 5),
        Text(label,
            style: TextStyle(
                fontSize: 10,
                color: _colors.onSurface,
                fontWeight: FontWeight.w700))
      ]));

  void _showDetails(Map<String, dynamic> report) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
          child: Padding(
              padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
              child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('تفاصيل النسخة',
                        style: TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w900,
                            color: _colors.onSurface)),
                    const SizedBox(height: 15),
                    _detail('الفترة',
                        '${_value(report['period_from'])} → ${_value(report['period_to'])}'),
                    _detail('النوع', _value(report['report_type'])),
                    _detail('الحالة', _value(report['status'])),
                    _detail('الإصدار', _value(report['report_version'])),
                    _detail('الحجم', _size(report['file_size'])),
                    _detail('تاريخ الإنشاء',
                        _value(report['created_at'] ?? report['generated_at'])),
                    _detail('البصمة', _value(report['data_snapshot_hash'])),
                  ]))),
    );
  }

  Widget _detail(String label, String value) => Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
            width: 95,
            child: Text(label,
                style:
                    TextStyle(fontSize: 11, color: _colors.onSurfaceVariant))),
        Expanded(
            child: Text(value,
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: _colors.onSurface)))
      ]));
}
