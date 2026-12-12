import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import 'package:timezone/data/latest.dart' as timezone_data;
import 'package:timezone/timezone.dart' as timezone;

import '../../../core/api.dart';
import '../../../core/hadir_brand.dart';
import '../../../core/session.dart';
import '../../../services/requests_service.dart';

bool _timezoneDatabaseReady = false;

timezone.Location _organizationTimezone(String name) {
  if (!_timezoneDatabaseReady) {
    timezone_data.initializeTimeZones();
    _timezoneDatabaseReady = true;
  }
  return timezone.getLocation(name);
}

String _zonedIso(timezone.Location location, DateTime date, TimeOfDay time) {
  return timezone.TZDateTime(
    location,
    date.year,
    date.month,
    date.day,
    time.hour,
    time.minute,
  ).toUtc().toIso8601String();
}

class RequestsPage extends StatefulWidget {
  const RequestsPage({super.key});

  @override
  State<RequestsPage> createState() => _RequestsPageState();
}

class _RequestsPageState extends State<RequestsPage> {
  RequestsService? service;
  Future<List<Map<String, dynamic>>>? future;
  List<Map<String, dynamic>> _leaveTypes = const [];
  List<Map<String, dynamic>> _leaveBalances = const [];
  String? _leaveLoadError;
  String _filter = 'all';
  String _query = '';
  String _timezoneName = 'Asia/Damascus';
  final Map<String, List<Map<String, dynamic>>> _attachments = {};
  final Set<String> _loadingAttachments = {};
  final Map<String, String> _attachmentErrors = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final token = await HadirSession().token();
    final current = RequestsService(HadirApi(token: token));
    if (!mounted) return;
    setState(() {
      service = current;
      future = current.list();
    });
    try {
      final timezoneName = await current.systemTimeZone();
      if (mounted) setState(() => _timezoneName = timezoneName);
    } catch (_) {
      // The request list remains usable; new timed requests still fetch the
      // authoritative organization timezone before opening their form.
    }
    try {
      final data = await Future.wait<List<Map<String, dynamic>>>([
        current.leaveTypes(),
        current.leaveBalances(),
      ]);
      if (!mounted) return;
      setState(() {
        _leaveTypes = data[0];
        _leaveBalances = data[1];
        _leaveLoadError = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() => _leaveLoadError = HadirApi.errorMessage(error));
    }
  }

  String label(String type) =>
      const {
        'leave': 'إجازة',
        'permission': 'استئذان',
        'checkout': 'انصراف',
      }[type] ??
      type;

  String status(String value) =>
      const {
        'pending': 'قيد المراجعة',
        'approved': 'مقبول',
        'rejected': 'مرفوض',
        'confirmed': 'مؤكد',
        'cancelled': 'ملغى',
        'extended': 'ممدد',
        'returned': 'معاد للتعديل',
        'completed': 'انتهت الإجازة',
      }[value] ??
      value;

  Color statusColor(BuildContext context, String value) {
    final scheme = Theme.of(context).colorScheme;
    if (value == 'approved' || value == 'confirmed' || value == 'completed')
      return scheme.primary;
    if (value == 'rejected' || value == 'cancelled') return HadirBrand.danger;
    return HadirBrand.warning;
  }

  IconData statusIcon(String value) {
    if (value == 'approved' || value == 'confirmed' || value == 'completed')
      return Icons.check_circle_rounded;
    if (value == 'rejected' || value == 'cancelled')
      return Icons.cancel_rounded;
    return Icons.schedule_rounded;
  }

  List<Map<String, dynamic>> _visible(List<Map<String, dynamic>> rows) {
    final q = _query.trim().toLowerCase();
    return rows.where((row) {
      final rawState = '${row['status'] ?? 'pending'}';
      final state = row['completed_at'] != null
          ? 'completed'
          : rawState == 'returned' && row['actual_return_at'] != null
              ? 'returned-early'
              : rawState == 'returned'
                  ? 'returned-for-edit'
                  : rawState;
      if (_filter != 'all' && state != _filter) return false;
      if (q.isEmpty) return true;
      final haystack = [
        row['type'],
        row['reason'],
        row['status'],
        row['employeeName'],
        row['employeeId'],
        row['startDate'],
        row['endDate'],
      ].map((e) => '$e').join(' ').toLowerCase();
      return haystack.contains(q);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: const Text(
            'الطلبات',
            style: TextStyle(fontWeight: FontWeight.w900),
          ),
          actions: [
            IconButton(
              onPressed: _load,
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: service == null ? null : _newRequest,
          icon: const Icon(Icons.add_rounded),
          label: const Text(
            'طلب جديد',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
        ),
        body: future == null
            ? const Center(child: CircularProgressIndicator())
            : FutureBuilder<List<Map<String, dynamic>>>(
                future: future,
                builder: (context, snapshot) {
                  if (snapshot.connectionState != ConnectionState.done) {
                    return const _RequestSkeleton();
                  }
                  if (snapshot.hasError) {
                    return _ErrorState(
                      message: HadirApi.errorMessage(snapshot.error!),
                      onRetry: _load,
                    );
                  }
                  final all = snapshot.data ?? <Map<String, dynamic>>[];
                  final rows = _visible(all);
                  final pending =
                      all.where((e) => e['status'] == 'pending').length;
                  return RefreshIndicator(
                    onRefresh: _load,
                    child: ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
                      children: [
                        _SummaryStrip(total: all.length, pending: pending),
                        if (_leaveLoadError != null) ...[
                          const SizedBox(height: 10),
                          _InlineError(message: _leaveLoadError!),
                        ],
                        if (_leaveBalances.isNotEmpty) ...[
                          const SizedBox(height: 14),
                          _LeaveBalanceStrip(
                            types: _leaveTypes,
                            balances: _leaveBalances,
                          ),
                        ],
                        const SizedBox(height: 14),
                        TextField(
                          onChanged: (value) => setState(() => _query = value),
                          decoration: const InputDecoration(
                            hintText: 'بحث في الطلبات…',
                            prefixIcon: Icon(Icons.search_rounded),
                          ),
                        ),
                        const SizedBox(height: 10),
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: Row(
                            children: [
                              _filterChip('all', 'الكل'),
                              _filterChip('pending', 'قيد المراجعة'),
                              _filterChip('approved', 'مقبول'),
                              _filterChip('confirmed', 'مؤكد'),
                              _filterChip('rejected', 'مرفوض'),
                              _filterChip('cancelled', 'ملغى'),
                              _filterChip('returned-for-edit', 'معاد للتعديل'),
                              _filterChip('returned-early', 'عاد مبكرًا'),
                              _filterChip('completed', 'انتهت الإجازة'),
                            ],
                          ),
                        ),
                        const SizedBox(height: 14),
                        if (rows.isEmpty)
                          const _EmptyRequests()
                        else
                          ...rows.map(_requestCard),
                      ],
                    ),
                  );
                },
              ),
      ),
    );
  }

  Widget _filterChip(String value, String text) {
    return Padding(
      padding: const EdgeInsets.only(left: 7),
      child: ChoiceChip(
        selected: _filter == value,
        label: Text(text),
        onSelected: (_) => setState(() => _filter = value),
      ),
    );
  }

  String _attachmentContentType(String name) {
    switch (name.split('.').last.toLowerCase()) {
      case 'pdf':
        return 'application/pdf';
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'png':
        return 'image/png';
      case 'webp':
        return 'image/webp';
      case 'docx':
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      default:
        return '';
    }
  }

  Future<void> _loadAttachments(String requestId) async {
    final current = service;
    if (current == null || _attachments.containsKey(requestId)) return;
    setState(() {
      _loadingAttachments.add(requestId);
      _attachmentErrors.remove(requestId);
    });
    try {
      final rows = await current.leaveAttachments(requestId);
      if (!mounted) return;
      setState(() => _attachments[requestId] = rows);
    } catch (error) {
      if (!mounted) return;
      setState(
        () => _attachmentErrors[requestId] = HadirApi.errorMessage(error),
      );
    } finally {
      if (mounted) setState(() => _loadingAttachments.remove(requestId));
    }
  }

  Future<void> _uploadLeaveAttachment(String requestId) async {
    final current = service;
    if (current == null) return;
    try {
      final result = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'docx'],
        allowMultiple: false,
        withData: true,
      );
      if (result == null || result.files.isEmpty) return;
      final file = result.files.single;
      final bytes = file.bytes;
      if (bytes == null || bytes.isEmpty) {
        _snack('تعذر قراءة الملف المحدد.');
        return;
      }
      if (bytes.lengthInBytes > 10 * 1024 * 1024) {
        _snack('حجم الملف يتجاوز 10 ميغابايت.');
        return;
      }
      final contentType = _attachmentContentType(file.name);
      if (contentType.isEmpty) {
        _snack('نوع الملف غير مدعوم.');
        return;
      }
      setState(() {
        _loadingAttachments.add(requestId);
        _attachmentErrors.remove(requestId);
      });
      await current.uploadLeaveAttachment(
        requestId: requestId,
        fileName: file.name,
        bytes: bytes,
        contentType: contentType,
      );
      _attachments.remove(requestId);
      await _loadAttachments(requestId);
      _snack('تم رفع المرفق بنجاح.');
    } catch (error) {
      if (mounted) {
        setState(
          () => _attachmentErrors[requestId] = HadirApi.errorMessage(error),
        );
      }
    } finally {
      if (mounted) setState(() => _loadingAttachments.remove(requestId));
    }
  }

  Future<void> _downloadLeaveAttachment(
    String requestId,
    Map<String, dynamic> attachment,
  ) async {
    final current = service;
    if (current == null) return;
    try {
      final bytes = await current.downloadLeaveAttachment(
        requestId: requestId,
        attachmentId: '${attachment['id']}',
      );
      await FilePicker.saveFile(
        fileName: '${attachment['fileName'] ?? 'leave-attachment'}',
        bytes: bytes,
      );
      if (!mounted) return;
      _snack('تم تجهيز الملف للتنزيل.');
    } catch (error) {
      if (!mounted) return;
      _snack(HadirApi.errorMessage(error));
    }
  }

  Future<void> _previewLeavePdf(
    String requestId,
    Map<String, dynamic> attachment,
  ) async {
    final current = service;
    if (current == null) return;
    try {
      final bytes = await current.downloadLeaveAttachment(
        requestId: requestId,
        attachmentId: '${attachment['id']}',
      );
      if (!mounted) return;
      final rawName = attachment['fileName']?.toString() ?? 'leave-document';
      final fileName =
          rawName.toLowerCase().endsWith('.pdf') ? rawName : '$rawName.pdf';
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => Dialog(
          insetPadding: const EdgeInsets.all(12),
          child: SizedBox(
            width: 900,
            height: MediaQuery.sizeOf(dialogContext).height * .82,
            child: PdfPreview(
              build: (_) async => bytes,
              pdfFileName: fileName,
              allowPrinting: true,
              allowSharing: true,
              canChangePageFormat: false,
              canChangeOrientation: false,
            ),
          ),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      _snack(HadirApi.errorMessage(error));
    }
  }

  Future<void> _previewLeaveImage(
    String requestId,
    Map<String, dynamic> attachment,
  ) async {
    final current = service;
    if (current == null) return;
    try {
      final bytes = await current.downloadLeaveAttachment(
        requestId: requestId,
        attachmentId: '${attachment['id']}',
      );
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => Dialog(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: InteractiveViewer(
              child: Image.memory(bytes, fit: BoxFit.contain),
            ),
          ),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      _snack(HadirApi.errorMessage(error));
    }
  }

  Future<void> _deleteLeaveAttachment(
    String requestId,
    Map<String, dynamic> attachment,
  ) async {
    final current = service;
    if (current == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('حذف المرفق'),
        content: Text('هل تريد حذف «${attachment['fileName']}»؟'),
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
    if (!mounted || confirmed != true) return;
    try {
      await current.deleteLeaveAttachment(
        requestId: requestId,
        attachmentId: '${attachment['id']}',
      );
      if (!mounted) return;
      _attachments.remove(requestId);
      await _loadAttachments(requestId);
      if (!mounted) return;
      _snack('تم حذف المرفق.');
    } catch (error) {
      if (!mounted) return;
      _snack(HadirApi.errorMessage(error));
    }
  }

  Widget _requestCard(Map<String, dynamic> row) {
    final requestId = '${row['id']}';
    final state = row['completed_at'] != null
        ? 'completed'
        : '${row['status'] ?? 'pending'}' == 'returned' &&
                row['actual_return_at'] != null
            ? 'returned-early'
            : '${row['status'] ?? 'pending'}';
    final stateLabel = state == 'returned-early' ? 'عاد مبكرًا' : status(state);
    final start = '${row['startDate'] ?? ''}';
    final end = '${row['endDate'] ?? ''}';
    final date = start.isEmpty
        ? 'بدون تاريخ'
        : '$start${end.isNotEmpty && end != start ? '  →  $end' : ''}';
    final color = statusColor(context, state);
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: ListTile(
        contentPadding: const EdgeInsets.all(14),
        leading: Container(
          width: 48,
          height: 48,
          decoration: BoxDecoration(
            color: color.withValues(alpha: .10),
            borderRadius: BorderRadius.circular(HadirBrand.radiusMd),
          ),
          child: Icon(statusIcon(state), color: color),
        ),
        title: Row(
          children: [
            Expanded(
              child: Text(
                label('${row['type'] ?? ''}'),
                style: const TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
            _StatusPill(text: stateLabel, color: color),
          ],
        ),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 7),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if ('${row['reason'] ?? ''}'.isNotEmpty)
                Text(
                  '${row['reason']}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              const SizedBox(height: 7),
              Text(date, style: Theme.of(context).textTheme.bodySmall),
              if (row['type'] == 'permission' &&
                  row['startAt'] != null &&
                  row['endAt'] != null)
                Padding(
                  padding: const EdgeInsets.only(top: 5),
                  child: Text(
                    'وقت الإذن: ${_formatZonedInterval(row['startAt'], row['endAt'])}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
              if (row['type'] == 'hr-leave' &&
                  state == 'returned' &&
                  row['actual_return_at'] == null &&
                  row['completed_at'] == null) ...[
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerRight,
                  child: OutlinedButton.icon(
                    onPressed: () => _newRequest(editing: row),
                    icon: const Icon(Icons.edit_rounded, size: 16),
                    label: const Text('تعديل وإعادة الإرسال'),
                  ),
                ),
              ],
              if (row['type'] == 'hr-leave' &&
                  (state == 'approved' || state == 'extended')) ...[
                const SizedBox(height: 8),
                const Text(
                  'لإلغاء الإجازة أو تمديدها أو تعديل موعد العودة، يرجى التواصل مع الإدارة.',
                  style: TextStyle(fontSize: 11, color: HadirBrand.muted),
                ),
              ],
              if (row['type'] == 'hr-leave') ...[
                const SizedBox(height: 8),
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  childrenPadding: const EdgeInsets.only(bottom: 8),
                  title: Text(
                    'المرفقات (${_attachments[requestId]?.length ?? 0})',
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  onExpansionChanged: (expanded) {
                    if (expanded) _loadAttachments(requestId);
                  },
                  children: [
                    Align(
                      alignment: Alignment.centerRight,
                      child: OutlinedButton.icon(
                        onPressed: _loadingAttachments.contains(requestId)
                            ? null
                            : () => _uploadLeaveAttachment(requestId),
                        icon: const Icon(Icons.attach_file_rounded, size: 16),
                        label: const Text('إرفاق ملف'),
                      ),
                    ),
                    if (_loadingAttachments.contains(requestId))
                      const Padding(
                        padding: EdgeInsets.all(8),
                        child: LinearProgressIndicator(),
                      ),
                    if (_attachmentErrors[requestId] != null)
                      Text(
                        _attachmentErrors[requestId]!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                          fontSize: 12,
                        ),
                      ),
                    ...(_attachments[requestId] ??
                            const <Map<String, dynamic>>[])
                        .map((attachment) {
                      final contentType = '${attachment['contentType'] ?? ''}';
                      final isImage = contentType.startsWith('image/');
                      final size =
                          (attachment['sizeBytes'] as num?)?.toInt() ?? 0;
                      final expiresAt = DateTime.tryParse(
                        attachment['expiresAt']?.toString() ?? '',
                      );
                      final expiryLabel = expiresAt == null
                          ? ''
                          : ' · تنتهي ${expiresAt.toLocal().toString().split(' ').first}';
                      return ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: Icon(
                          isImage
                              ? Icons.image_outlined
                              : Icons.description_outlined,
                        ),
                        title: Text(
                          '${attachment['fileName'] ?? 'مرفق'}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        subtitle: Text(
                          '${(size / 1024).ceil()} KB$expiryLabel',
                        ),
                        trailing: Wrap(
                          spacing: 0,
                          children: [
                            if (isImage)
                              IconButton(
                                tooltip: 'معاينة الصورة',
                                onPressed: () => _previewLeaveImage(
                                  requestId,
                                  attachment,
                                ),
                                icon: const Icon(Icons.visibility_outlined),
                              )
                            else if (contentType == 'application/pdf')
                              IconButton(
                                tooltip: 'معاينة PDF',
                                onPressed: () =>
                                    _previewLeavePdf(requestId, attachment),
                                icon: const Icon(
                                  Icons.picture_as_pdf_outlined,
                                ),
                              ),
                            IconButton(
                              tooltip: 'تنزيل',
                              onPressed: () => _downloadLeaveAttachment(
                                requestId,
                                attachment,
                              ),
                              icon: const Icon(Icons.download_outlined),
                            ),
                            IconButton(
                              tooltip: 'حذف',
                              onPressed: () => _deleteLeaveAttachment(
                                requestId,
                                attachment,
                              ),
                              icon: const Icon(Icons.delete_outline),
                            ),
                          ],
                        ),
                      );
                    }),
                    if (!_loadingAttachments.contains(requestId) &&
                        (_attachments[requestId]?.isEmpty ?? true) &&
                        _attachmentErrors[requestId] == null)
                      const Padding(
                        padding: EdgeInsets.all(8),
                        child: Text(
                          'لا توجد مرفقات لهذا الطلب.',
                          style: TextStyle(fontSize: 12),
                        ),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _newRequest({Map<String, dynamic>? editing}) async {
    final current = service;
    if (current == null) return;
    timezone.Location location;
    try {
      location = _organizationTimezone(await current.systemTimeZone());
    } catch (error) {
      _snack(HadirApi.errorMessage(error));
      return;
    }
    final type = ValueNotifier<String>('leave');
    String leaveTypeId = editing != null
        ? '${editing['leave_type_id'] ?? ''}'
        : (_leaveTypes.isEmpty ? '' : '${_leaveTypes.first['id'] ?? ''}');
    final reason = TextEditingController(
      text: editing?['reason']?.toString() ?? '',
    );
    final parsedStart = editing == null || editing['start_at'] == null
        ? null
        : DateTime.tryParse('${editing['start_at']}');
    final parsedEnd = editing == null || editing['end_at'] == null
        ? null
        : DateTime.tryParse('${editing['end_at']}');
    final initialStart = parsedStart == null
        ? timezone.TZDateTime.now(location)
        : timezone.TZDateTime.from(parsedStart, location);
    final initialEnd = parsedEnd == null
        ? initialStart.add(const Duration(hours: 8))
        : timezone.TZDateTime.from(parsedEnd, location);
    DateTime start = DateTime(
      initialStart.year,
      initialStart.month,
      initialStart.day,
    );
    DateTime end = DateTime(initialEnd.year, initialEnd.month, initialEnd.day);
    TimeOfDay startTime = TimeOfDay(
      hour: initialStart.hour,
      minute: initialStart.minute,
    );
    TimeOfDay endTime = TimeOfDay(
      hour: initialEnd.hour,
      minute: initialEnd.minute,
    );
    if (!mounted) return;
    final submitted = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialog) => Padding(
          padding: EdgeInsets.only(
            bottom: MediaQuery.viewInsetsOf(dialogContext).bottom,
          ),
          child: Material(
            color: Theme.of(dialogContext).colorScheme.surface,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 14, 20, 22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 42,
                      height: 4,
                      decoration: BoxDecoration(
                        color: HadirBrand.border,
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Text(
                    editing == null ? 'إنشاء طلب' : 'تعديل طلب الإجازة المعاد',
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  const SizedBox(height: 6),
                  const Text('أدخل التفاصيل ثم أرسل الطلب للمراجعة.'),
                  const SizedBox(height: 18),
                  ValueListenableBuilder<String>(
                    valueListenable: type,
                    builder: (_, value, __) => DropdownButtonFormField<String>(
                      initialValue: value,
                      items: const [
                        DropdownMenuItem(value: 'leave', child: Text('إجازة')),
                        DropdownMenuItem(
                          value: 'permission',
                          child: Text('استئذان'),
                        ),
                        DropdownMenuItem(
                          value: 'checkout',
                          child: Text('انصراف'),
                        ),
                      ],
                      // A returned HR leave can only be edited as that same leave request.
                      // Do not let the edit form silently create a separate legacy request.
                      onChanged: editing == null
                          ? (v) {
                              if (v != null) {
                                type.value = v;
                                if (v == 'permission') {
                                  startTime = const TimeOfDay(
                                    hour: 9,
                                    minute: 0,
                                  );
                                  endTime = const TimeOfDay(
                                    hour: 10,
                                    minute: 0,
                                  );
                                  setDialog(() {});
                                }
                              }
                            }
                          : null,
                      decoration: const InputDecoration(
                        labelText: 'نوع الطلب',
                        prefixIcon: Icon(Icons.category_outlined),
                      ),
                    ),
                  ),
                  if (_leaveTypes.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    ValueListenableBuilder<String>(
                      valueListenable: type,
                      builder: (_, value, __) => value != 'leave'
                          ? const SizedBox.shrink()
                          : StatefulBuilder(
                              builder: (_, setLeaveType) =>
                                  DropdownButtonFormField<String>(
                                initialValue:
                                    leaveTypeId.isEmpty ? null : leaveTypeId,
                                items: _leaveTypes
                                    .map(
                                      (row) => DropdownMenuItem<String>(
                                        value: '${row['id']}',
                                        child: Text(
                                          '${row['name'] ?? 'إجازة'}',
                                        ),
                                      ),
                                    )
                                    .toList(),
                                onChanged: (v) {
                                  if (v != null) {
                                    setLeaveType(() => leaveTypeId = v);
                                    setDialog(() {});
                                  }
                                },
                                decoration: const InputDecoration(
                                  labelText: 'سياسة الإجازة',
                                  prefixIcon: Icon(Icons.policy_outlined),
                                ),
                              ),
                            ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: _dateButton(
                          dialogContext,
                          'من',
                          start,
                          () async {
                            final d = await showDatePicker(
                              context: dialogContext,
                              initialDate: start,
                              firstDate: DateTime.now().subtract(
                                const Duration(days: 365),
                              ),
                              lastDate: DateTime.now().add(
                                const Duration(days: 365),
                              ),
                            );
                            if (!dialogContext.mounted) return;
                            if (d != null) setDialog(() => start = d);
                          },
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _dateButton(dialogContext, 'إلى', end, () async {
                          final d = await showDatePicker(
                            context: dialogContext,
                            initialDate: end.isBefore(start) ? start : end,
                            firstDate: start,
                            lastDate: DateTime.now().add(
                              const Duration(days: 365),
                            ),
                          );
                          if (!dialogContext.mounted) return;
                          if (d != null) setDialog(() => end = d);
                        }),
                      ),
                    ],
                  ),
                  ValueListenableBuilder<String>(
                    valueListenable: type,
                    builder: (_, requestType, __) {
                      final selectedLeaveType = _leaveTypes.firstWhere(
                        (row) => '${row['id']}' == leaveTypeId,
                        orElse: () => const <String, dynamic>{},
                      );
                      final permission = requestType == 'permission';
                      final hourlyLeave = requestType == 'leave' &&
                          selectedLeaveType['unit'] == 'hour';
                      if (!permission && !hourlyLeave) {
                        return const SizedBox.shrink();
                      }
                      return Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Row(
                          children: [
                            Expanded(
                              child: OutlinedButton.icon(
                                onPressed: () async {
                                  final picked = await showTimePicker(
                                    context: dialogContext,
                                    initialTime: startTime,
                                  );
                                  if (dialogContext.mounted && picked != null)
                                    setDialog(() => startTime = picked);
                                },
                                icon: const Icon(Icons.login_rounded, size: 17),
                                label: Text(
                                  'من ${startTime.format(dialogContext)}',
                                ),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: OutlinedButton.icon(
                                onPressed: () async {
                                  final picked = await showTimePicker(
                                    context: dialogContext,
                                    initialTime: endTime,
                                  );
                                  if (dialogContext.mounted && picked != null)
                                    setDialog(() => endTime = picked);
                                },
                                icon: const Icon(
                                  Icons.logout_rounded,
                                  size: 17,
                                ),
                                label: Text(
                                  'إلى ${endTime.format(dialogContext)}',
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'المنطقة الزمنية المعتمدة: ${location.name}. سيحتسب الخادم الفترة وفق الوردية وأيام العمل.',
                    style: const TextStyle(
                      fontSize: 12,
                      color: HadirBrand.muted,
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: reason,
                    maxLines: 4,
                    decoration: const InputDecoration(
                      labelText: 'السبب',
                      prefixIcon: Icon(Icons.notes_rounded),
                    ),
                  ),
                  const SizedBox(height: 18),
                  FilledButton(
                    onPressed: () => Navigator.pop(dialogContext, true),
                    child: Text(
                      editing == null
                          ? 'إرسال الطلب'
                          : 'حفظ التعديل وإعادة الإرسال',
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ),
                  TextButton(
                    onPressed: () => Navigator.pop(dialogContext, false),
                    child: const Text('إلغاء'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    if (submitted == true) {
      if (reason.text.trim().isEmpty) {
        _snack('اكتب سبب الطلب.');
      } else if (end.isBefore(start)) {
        _snack('تاريخ النهاية غير صحيح.');
      } else {
        String fmt(DateTime d) =>
            '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
        try {
          if (type.value == 'leave') {
            if (leaveTypeId.isEmpty)
              throw StateError('لا توجد سياسة إجازة متاحة لهذا الحساب.');
            final selectedLeaveType = _leaveTypes.firstWhere(
              (row) => '${row['id']}' == leaveTypeId,
              orElse: () => const <String, dynamic>{},
            );
            final hourly = selectedLeaveType['unit'] == 'hour';
            final startAt = _zonedIso(
              location,
              start,
              hourly ? startTime : const TimeOfDay(hour: 0, minute: 0),
            );
            final endAt = _zonedIso(
              location,
              end,
              hourly ? endTime : const TimeOfDay(hour: 23, minute: 59),
            );
            if (!DateTime.parse(endAt).isAfter(DateTime.parse(startAt))) {
              throw StateError(
                'وقت نهاية الإجازة يجب أن يكون بعد وقت بدايتها.',
              );
            }
            if (editing != null) {
              await current.updateLeaveLifecycle(
                id: '${editing['id']}',
                action: 'edit',
                leaveTypeId: leaveTypeId,
                startAt: startAt,
                endAt: endAt,
                reason: reason.text.trim(),
              );
            } else {
              await current.createLeave(
                leaveTypeId: leaveTypeId,
                startAt: startAt,
                endAt: endAt,
                reason: reason.text.trim(),
              );
            }
          } else if (type.value == 'permission') {
            final startAt = _zonedIso(location, start, startTime);
            final endAt = _zonedIso(location, end, endTime);
            if (!DateTime.parse(endAt).isAfter(DateTime.parse(startAt))) {
              throw StateError('وقت نهاية الإذن يجب أن يكون بعد وقت بدايته.');
            }
            await current.create(
              type: 'permission',
              reason: reason.text.trim(),
              startDate: fmt(start),
              endDate: fmt(end),
              startAt: startAt,
              endAt: endAt,
              timezone: location.name,
            );
          } else {
            await current.create(
              type: type.value,
              reason: reason.text.trim(),
              startDate: fmt(start),
              endDate: fmt(end),
            );
          }
          if (mounted) {
            _snack('تم إرسال الطلب بنجاح.');
            await _load();
          }
        } catch (e) {
          _snack(HadirApi.errorMessage(e));
        }
      }
    }
    reason.dispose();
    type.dispose();
  }

  String _formatZonedInterval(dynamic startValue, dynamic endValue) {
    try {
      final location = _organizationTimezone(_timezoneName);
      final start = timezone.TZDateTime.from(
        DateTime.parse('$startValue'),
        location,
      );
      final end = timezone.TZDateTime.from(
        DateTime.parse('$endValue'),
        location,
      );
      String two(int value) => value.toString().padLeft(2, '0');
      String stamp(timezone.TZDateTime value) =>
          '${value.year}/${two(value.month)}/${two(value.day)} ${two(value.hour)}:${two(value.minute)}';
      return '${stamp(start)} → ${stamp(end)}';
    } catch (_) {
      return 'تعذر عرض الفترة الزمنية';
    }
  }

  Widget _dateButton(
    BuildContext c,
    String title,
    DateTime date,
    VoidCallback onTap,
  ) =>
      OutlinedButton.icon(
        onPressed: onTap,
        icon: const Icon(Icons.calendar_month_rounded, size: 18),
        label: Text('$title: ${date.year}/${date.month}/${date.day}'),
      );
  void _snack(String text) {
    if (mounted)
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }
}

class _SummaryStrip extends StatelessWidget {
  final int total;
  final int pending;
  const _SummaryStrip({required this.total, required this.pending});
  @override
  Widget build(BuildContext context) => Row(
        children: [
          Expanded(
            child: _Metric(
              value: '$total',
              label: 'كل الطلبات',
              icon: Icons.list_alt_rounded,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: _Metric(
              value: '$pending',
              label: 'قيد المراجعة',
              icon: Icons.pending_actions_rounded,
            ),
          ),
        ],
      );
}

class _LeaveBalanceStrip extends StatelessWidget {
  final List<Map<String, dynamic>> types;
  final List<Map<String, dynamic>> balances;
  const _LeaveBalanceStrip({required this.types, required this.balances});

  @override
  Widget build(BuildContext context) {
    String nameFor(String id) =>
        '${types.firstWhere((row) => '${row['id']}' == id, orElse: () => const <String, dynamic>{})['name'] ?? 'رصيد إجازة'}';
    return SizedBox(
      height: 86,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: balances.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8),
        itemBuilder: (_, index) {
          final row = balances[index];
          final minutes = int.tryParse('${row['closing_minutes'] ?? 0}') ?? 0;
          return Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    nameFor('${row['leave_type_id'] ?? ''}'),
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${(minutes / 480).floor()} يوم متاح',
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

class _InlineError extends StatelessWidget {
  final String message;
  const _InlineError({required this.message});
  @override
  Widget build(BuildContext context) => Card(
        color: Theme.of(context).colorScheme.errorContainer,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Icon(
                Icons.error_outline_rounded,
                color: Theme.of(context).colorScheme.error,
              ),
              const SizedBox(width: 8),
              Expanded(child: Text(message)),
            ],
          ),
        ),
      );
}

class _Metric extends StatelessWidget {
  final String value;
  final String label;
  final IconData icon;
  const _Metric({required this.value, required this.label, required this.icon});
  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Icon(icon, color: Theme.of(context).colorScheme.primary),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    value,
                    style: const TextStyle(
                      fontSize: 21,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(label, style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ],
          ),
        ),
      );
}

class _StatusPill extends StatelessWidget {
  final String text;
  final Color color;
  const _StatusPill({required this.text, required this.color});
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
        decoration: BoxDecoration(
          color: color.withValues(alpha: .10),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(
          text,
          style: TextStyle(
              color: color, fontSize: 11, fontWeight: FontWeight.w900),
        ),
      );
}

class _EmptyRequests extends StatelessWidget {
  const _EmptyRequests();
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 70),
        child: Column(
          children: [
            Icon(
              Icons.inbox_rounded,
              size: 54,
              color: Theme.of(context).colorScheme.primary,
            ),
            const SizedBox(height: 14),
            const Text(
              'لا توجد طلبات مطابقة',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 5),
            const Text('جرّب تغيير البحث أو الفلتر.'),
          ],
        ),
      );
}

class _RequestSkeleton extends StatelessWidget {
  const _RequestSkeleton();
  @override
  Widget build(BuildContext context) => ListView.builder(
        padding: const EdgeInsets.all(18),
        itemCount: 5,
        itemBuilder: (_, __) => const Card(child: SizedBox(height: 105)),
      );
}

class _ErrorState extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  const _ErrorState({required this.message, required this.onRetry});
  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.cloud_off_rounded, size: 48),
              const SizedBox(height: 12),
              Text(message, textAlign: TextAlign.center),
              const SizedBox(height: 14),
              FilledButton(
                  onPressed: onRetry, child: const Text('إعادة المحاولة')),
            ],
          ),
        ),
      );
}
