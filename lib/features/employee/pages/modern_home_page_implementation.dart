import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart' as intl;

import '../../../core/api.dart';
import '../../../core/hadir_time.dart';
import '../../../core/session.dart';

class ModernHomePage extends StatefulWidget {
  const ModernHomePage({super.key});

  @override
  State<ModernHomePage> createState() => _ModernHomePageState();
}

class _ModernHomePageState extends State<ModernHomePage> {
  ColorScheme get _colors => Theme.of(context).colorScheme;
  Color get _brand => _colors.primary;
  Color get _brandSoft => _colors.surfaceContainerHighest;
  Color get _canvas => _colors.surface;
  Color get _ink => _colors.onSurface;
  Color get _muted => _colors.onSurfaceVariant;
  Color get _line => _colors.outlineVariant;
  Color get _danger => _colors.error;

  final _session = HadirSession();
  Timer? _clockTimer;
  String _name = 'الموظف';
  List<dynamic> _attendance = const [];
  Map<String, dynamic>? _dailyStatus;
  bool _loading = true;
  String? _error;
  int _loadGeneration = 0;

  @override
  void initState() {
    super.initState();
    _load();
    _clockTimer = Timer.periodic(const Duration(minutes: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _clockTimer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final generation = ++_loadGeneration;
    try {
      final token = await _session.token();
      final api = HadirApi(token: token);
      final base = await Future.wait([api.me(), api.attendance(limit: 100)]);
      if (!mounted || generation != _loadGeneration) return;

      final me = base[0] as Map<String, dynamic>;
      final user = me['user'];
      setState(() {
        _name = user is Map ? '${user['name'] ?? 'الموظف'}' : 'الموظف';
        _attendance = base[1] as List<dynamic>;
        _dailyStatus = null;
        _loading = false;
        _error = null;
      });

      // Daily status is useful enrichment, but it is not required to render
      // the employee dashboard. Fetch it after the essential home data so a
      // slower report endpoint cannot hold the first screen hostage.
      final today = intl.DateFormat('yyyy-MM-dd').format(HadirTime.now());
      Map<String, dynamic>? daily;
      try {
        daily = await api.dailyStatus(date: today);
      } catch (_) {
        // Keep the dashboard usable with the attendance-based fallback.
      }
      if (!mounted || generation != _loadGeneration || daily == null) return;
      final dailyStatus = _extractDailyStatus(daily);
      setState(() => _dailyStatus = dailyStatus);
    } catch (e) {
      if (!mounted || generation != _loadGeneration) return;
      if (e is DioException && e.response?.statusCode == 401) {
        await _session.clear();
        if (!mounted || generation != _loadGeneration) return;
        context.go('/login');
        return;
      }
      setState(() {
        _loading = false;
        _error = HadirApi.errorMessage(e);
      });
    }
  }

  Map<String, dynamic>? _extractDailyStatus(Map<String, dynamic> response) {
    final employees = response['employees'];
    if (employees is! List) return null;
    final row =
        employees.whereType<Map>().map(Map<String, dynamic>.from).firstWhere(
              (item) => item['employeeId'] != null,
              orElse: () => <String, dynamic>{},
            );
    return row.isEmpty ? null : row;
  }

  String get _canonicalStatus {
    final value = '${_dailyStatus?['status'] ?? ''}'.trim().toUpperCase();
    if (value.isNotEmpty) return value;
    final records = _todayRecords;
    if (records.isEmpty) return '';
    final latest = records.last['type'];
    if (latest == 'check-in') return 'OPEN';
    if (latest == 'check-out') return 'PRESENT';
    return '';
  }

  String get _statusLabel {
    switch (_canonicalStatus) {
      case 'PRESENT':
        return 'حاضر';
      case 'LATE':
        return 'متأخر';
      case 'ABSENT':
        return 'غياب';
      case 'REST':
        return 'راحة';
      case 'LEAVE':
        return 'إجازة';
      case 'PERMISSION':
        return 'استئذان';
      case 'ESCAPED':
        return 'هروب من العمل';
      case 'NOT_STARTED':
        return 'لم يبدأ';
      case 'INVALID':
        return 'غير صالح';
      case 'OPEN':
        return 'انصراف معلق';
      default:
        return _clockedIn ? 'على رأس العمل' : 'خارج الدوام';
    }
  }

  // The canonical daily status describes the attendance state; the checkout
  // action must additionally require an actual open attendance session.
  bool get _clockedIn {
    final records = _todayRecords;
    return records.isNotEmpty && records.last['type'] == 'check-in';
  }

  List<Map<String, dynamic>> get _todayRecords {
    final today = HadirTime.now();
    final records = _attendance
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .where((item) {
      final value = HadirTime.fromTimestamp(item['timestamp']);
      return value != null &&
          value.year == today.year &&
          value.month == today.month &&
          value.day == today.day;
    }).toList();
    records.sort((a, b) {
      final at = DateTime.tryParse('${a['timestamp']}') ??
          DateTime.fromMillisecondsSinceEpoch(0);
      final bt = DateTime.tryParse('${b['timestamp']}') ??
          DateTime.fromMillisecondsSinceEpoch(0);
      return at.compareTo(bt);
    });
    return records;
  }

  String get _trackedHours {
    final records = _todayRecords;
    Duration total = Duration.zero;
    DateTime? checkIn;
    for (final item in records) {
      final time = HadirTime.fromTimestamp(item['timestamp']);
      if (time == null) continue;
      if (item['type'] == 'check-in') {
        checkIn = time;
      } else if (item['type'] == 'check-out' && checkIn != null) {
        final duration = time.difference(checkIn);
        if (!duration.isNegative) total += duration;
        checkIn = null;
      }
    }
    if (checkIn != null) {
      final duration = HadirTime.now().difference(checkIn);
      if (!duration.isNegative) total += duration;
    }
    final hours = total.inHours;
    final minutes = total.inMinutes.remainder(60);
    return '${hours.toString().padLeft(2, '0')}:${minutes.toString().padLeft(2, '0')}';
  }

  DateTime? get _lastActivityTime {
    final records = _todayRecords;
    if (records.isEmpty) return null;
    return HadirTime.fromTimestamp(records.last['timestamp']);
  }

  @override
  Widget build(BuildContext context) {
    final now = HadirTime.now();
    final firstName = _name.trim().split(RegExp(r'\s+')).first;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _canvas,
        body: RefreshIndicator(
          color: _brand,
          onRefresh: _load,
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              SliverAppBar(
                pinned: true,
                backgroundColor: _canvas,
                surfaceTintColor: Colors.transparent,
                elevation: 0,
                scrolledUnderElevation: 0,
                automaticallyImplyLeading: false,
                toolbarHeight: 68,
                titleSpacing: 16,
                title: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            'مرحباً $firstName',
                            style: TextStyle(
                              color: _ink,
                              fontSize: 18,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            intl.DateFormat('EEEE، d MMMM', 'ar').format(now),
                            style: TextStyle(color: _muted, fontSize: 10.5),
                          ),
                        ],
                      ),
                    ),
                    _HeaderButton(
                      icon: Icons.notifications_none_rounded,
                      onTap: () => context.push('/notifications'),
                    ),
                    const SizedBox(width: 8),
                    _HeaderAvatar(onTap: () => context.push('/profile')),
                  ],
                ),
              ),
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 28),
                sliver: SliverList(
                  delegate: SliverChildListDelegate([
                    _dashboardFilter(now),
                    const SizedBox(height: 12),
                    _timeClock(),
                    const SizedBox(height: 14),
                    _trackedHoursCard(),
                    const SizedBox(height: 14),
                    _scheduleCard(),
                    const SizedBox(height: 14),
                    _dashboardActions(),
                    const SizedBox(height: 18),
                    _sectionHeader(
                      'آخر الحركات',
                      action: TextButton(
                        onPressed: () => context.push('/history'),
                        child: Text('عرض الكل'),
                      ),
                    ),
                    const SizedBox(height: 8),
                    _recentActivity(),
                    const SizedBox(height: 14),
                    _securityNote(),
                  ]),
                ),
              ),
            ],
          ),
        ),
        bottomNavigationBar: _bottomNavigation(context),
      ),
    );
  }

  Widget _dashboardFilter(DateTime now) {
    return Row(
      children: [
        Expanded(
          child: _FilterPill(
            icon: Icons.calendar_today_outlined,
            label: 'اليوم',
            value: intl.DateFormat('d MMM', 'ar').format(now),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: _FilterPill(
            icon: Icons.person_outline_rounded,
            label: 'الموظف',
            value: _name.trim().split(RegExp(r'\s+')).first,
          ),
        ),
      ],
    );
  }

  Widget _timeClock() {
    final active = _clockedIn;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.access_time_rounded, color: _ink, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'ساعة الدوام',
                  style: TextStyle(
                    color: _ink,
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
              _StatusPill(label: _statusLabel, active: active),
            ],
          ),
          const SizedBox(height: 15),
          Text(
            _trackedHours,
            textAlign: TextAlign.center,
            style: TextStyle(
              color: _ink,
              fontSize: 32,
              height: 1,
              fontWeight: FontWeight.w900,
              letterSpacing: .3,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            active ? 'الوقت المتتبع اليوم' : 'إجمالي الوقت المتتبع اليوم',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: _muted,
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 12),
          if (_lastActivityTime != null)
            Text(
              '${active ? 'آخر دخول' : 'آخر حركة'} · ${intl.DateFormat('HH:mm', 'ar').format(_lastActivityTime!)}',
              textAlign: TextAlign.center,
              style: TextStyle(color: _muted, fontSize: 10),
            ),
          const SizedBox(height: 14),
          Text(
            active
                ? 'يمكنك تسجيل الانصراف عند انتهاء دوامك.'
                : 'استخدم الموقع والجهاز وQR لإكمال عملية التحقق.',
            textAlign: TextAlign.center,
            style: TextStyle(color: _muted, fontSize: 11, height: 1.4),
          ),
          const SizedBox(height: 16),
          SizedBox(
            height: 52,
            child: FilledButton.icon(
              onPressed: () => context.push(
                '/attendance?type=${active ? 'check-out' : 'check-in'}',
              ),
              style: FilledButton.styleFrom(
                backgroundColor: _brand,
                foregroundColor: _colors.onPrimary,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: Icon(
                active ? Icons.logout_rounded : Icons.play_arrow_rounded,
                size: 22,
              ),
              label: Text(
                active ? 'تسجيل الانصراف' : 'تسجيل الحضور',
                style: TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _trackedHoursCard() {
    return Row(
      children: [
        Expanded(
          child: _MetricCard(
            icon: Icons.timer_outlined,
            title: 'الساعات المتتبعة',
            value: _loading ? '—' : _trackedHours,
          ),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: _MetricCard(
            icon: Icons.event_available_outlined,
            title: 'حركات اليوم',
            value: '${_todayRecords.length}',
          ),
        ),
      ],
    );
  }

  Widget _scheduleCard() {
    return Container(
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: _colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _line),
      ),
      child: Row(
        children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: _brandSoft,
              borderRadius: BorderRadius.circular(13),
            ),
            child: Icon(Icons.schedule_outlined, color: _brand, size: 21),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'جدول العمل',
                  style: TextStyle(
                    color: _ink,
                    fontSize: 13,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                SizedBox(height: 3),
                Text(
                  'يتم تحديد الجدول والحالة من نظام الدوام المركزي.',
                  style: TextStyle(color: _muted, fontSize: 10.5),
                ),
              ],
            ),
          ),
          Icon(Icons.chevron_left_rounded, color: _muted),
        ],
      ),
    );
  }

  Widget _dashboardActions() {
    return Row(
      children: [
        Expanded(
          child: _ActionCard(
            icon: Icons.history_rounded,
            label: 'السجل',
            onTap: () => context.push('/history'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: _ActionCard(
            icon: Icons.description_outlined,
            label: 'الطلبات',
            onTap: () => context.push('/requests'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: _ActionCard(
            icon: Icons.insights_outlined,
            label: 'الإحصاءات',
            onTap: () => context.push('/insights'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: _ActionCard(
            icon: Icons.apps_rounded,
            label: 'الخدمات',
            onTap: () => context.push('/services'),
          ),
        ),
      ],
    );
  }

  Widget _sectionHeader(String title, {Widget? action}) => Row(
        children: [
          Expanded(
            child: Text(
              title,
              style: TextStyle(
                color: _ink,
                fontSize: 15,
                fontWeight: FontWeight.w900,
              ),
            ),
          ),
          if (action != null) action,
        ],
      );

  Widget _recentActivity() {
    if (_loading)
      return const Column(
        children: [
          _ActivitySkeleton(),
          SizedBox(height: 8),
          _ActivitySkeleton(),
        ],
      );
    if (_error != null) return _errorCard();
    if (_attendance.isEmpty)
      return _emptyCard(
        'لا توجد حركات مسجلة بعد.',
        Icons.event_available_outlined,
      );
    final recent = _attendance
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();
    recent.sort((a, b) {
      final at = DateTime.tryParse('${a['timestamp']}') ??
          DateTime.fromMillisecondsSinceEpoch(0);
      final bt = DateTime.tryParse('${b['timestamp']}') ??
          DateTime.fromMillisecondsSinceEpoch(0);
      return bt.compareTo(at);
    });
    return Column(children: recent.take(4).map(_activityTile).toList());
  }

  Widget _activityTile(dynamic item) {
    final record = Map<String, dynamic>.from(item as Map);
    final checkout = record['type'] == 'check-out';
    final time = HadirTime.fromTimestamp(record['timestamp']);
    final distance = double.tryParse('${record['distanceMeters']}');
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
      decoration: BoxDecoration(
        color: _colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(17),
        border: Border.all(color: _line),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: _brandSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(
              checkout ? Icons.logout_rounded : Icons.login_rounded,
              color: checkout ? _danger : _brand,
              size: 20,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  checkout ? 'تسجيل الانصراف' : 'تسجيل الحضور',
                  style: TextStyle(
                    color: _ink,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  time == null
                      ? 'وقت غير معروف'
                      : intl.DateFormat('EEEE · HH:mm', 'ar').format(time),
                  style: TextStyle(color: _muted, fontSize: 10),
                ),
              ],
            ),
          ),
          if (distance != null)
            Text(
              '${distance.toStringAsFixed(0)} م',
              style: TextStyle(
                color: _muted,
                fontSize: 9.5,
                fontWeight: FontWeight.w800,
              ),
            ),
        ],
      ),
    );
  }

  Widget _errorCard() => _emptyCard(
        _error ?? 'تعذر تحميل البيانات.',
        Icons.cloud_off_rounded,
        action: TextButton(onPressed: _load, child: Text('إعادة')),
      );

  Widget _emptyCard(String text, IconData icon, {Widget? action}) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: _colors.surfaceContainerLow,
          borderRadius: BorderRadius.circular(17),
          border: Border.all(color: _line),
        ),
        child: Row(
          children: [
            Icon(icon, color: _brand),
            const SizedBox(width: 10),
            Expanded(
              child: Text(text, style: TextStyle(color: _muted, fontSize: 11)),
            ),
            if (action != null) action,
          ],
        ),
      );

  Widget _securityNote() => Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          color: _brandSoft,
          borderRadius: BorderRadius.circular(17),
        ),
        child: Row(
          children: [
            Icon(Icons.verified_user_outlined, color: _brand, size: 20),
            SizedBox(width: 9),
            Expanded(
              child: Text(
                'الحضور في HADIR يعتمد على التحقق من الموقع والجهاز ورمز QR قبل اعتماد الحركة.',
                style: TextStyle(
                  color: _colors.onSurface,
                  fontSize: 10,
                  height: 1.45,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      );

  Widget _bottomNavigation(BuildContext context) => NavigationBar(
        height: 70,
        backgroundColor: _colors.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 6,
        selectedIndex: 0,
        onDestinationSelected: (index) {
          if (index == 1) context.push('/history');
          if (index == 2) context.push('/requests');
          if (index == 3) context.push('/profile');
        },
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home_rounded),
            label: 'الرئيسية',
          ),
          NavigationDestination(
            icon: Icon(Icons.access_time_outlined),
            selectedIcon: Icon(Icons.access_time_filled),
            label: 'السجل',
          ),
          NavigationDestination(
            icon: Icon(Icons.description_outlined),
            selectedIcon: Icon(Icons.description_rounded),
            label: 'الطلبات',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline_rounded),
            selectedIcon: Icon(Icons.person_rounded),
            label: 'حسابي',
          ),
        ],
      );
}

class _HeaderButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback onTap;

  const _HeaderButton({required this.icon, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Material(
      color: colors.surfaceContainerLow,
      shape: const CircleBorder(),
      child: InkWell(
        onTap: onTap,
        customBorder: const CircleBorder(),
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Icon(icon, color: colors.onSurface, size: 20),
        ),
      ),
    );
  }
}

class _HeaderAvatar extends StatelessWidget {
  final VoidCallback onTap;

  const _HeaderAvatar({required this.onTap});

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Material(
      color: colors.surfaceContainerHighest,
      shape: const CircleBorder(),
      child: InkWell(
        onTap: onTap,
        customBorder: const CircleBorder(),
        child: SizedBox(
          width: 40,
          height: 40,
          child: Icon(Icons.person_rounded, color: colors.primary, size: 21),
        ),
      ),
    );
  }
}

class _FilterPill extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;

  const _FilterPill({
    required this.icon,
    required this.label,
    required this.value,
  });

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Row(
        children: [
          Icon(icon, color: colors.onSurfaceVariant, size: 17),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              style: TextStyle(color: colors.onSurfaceVariant, fontSize: 9.5),
            ),
          ),
          Text(
            value,
            style: TextStyle(
              color: colors.onSurface,
              fontSize: 10.5,
              fontWeight: FontWeight.w900,
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  final String label;
  final bool active;

  const _StatusPill({required this.label, required this.active});

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final accent = active ? colors.primary : colors.onSurfaceVariant;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: colors.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(color: accent, shape: BoxShape.circle),
          ),
          const SizedBox(width: 5),
          Text(
            label,
            style: TextStyle(
              color: accent,
              fontSize: 8.5,
              fontWeight: FontWeight.w900,
            ),
          ),
        ],
      ),
    );
  }
}

class _MetricCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String value;

  const _MetricCard({
    required this.icon,
    required this.title,
    required this.value,
  });

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: colors.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(icon, color: colors.primary, size: 19),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: colors.onSurfaceVariant,
                    fontSize: 9.5,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  value,
                  style: TextStyle(
                    color: colors.onSurface,
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ActionCard extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _ActionCard({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Material(
      color: colors.surfaceContainerLow,
      borderRadius: BorderRadius.circular(17),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(17),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 2),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(17),
            border: Border.all(color: colors.outlineVariant),
          ),
          child: Column(
            children: [
              Icon(icon, color: colors.primary, size: 20),
              const SizedBox(height: 6),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: colors.onSurface,
                  fontSize: 9.5,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ActivitySkeleton extends StatelessWidget {
  const _ActivitySkeleton();

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      height: 64,
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(17),
        border: Border.all(color: colors.outlineVariant),
      ),
    );
  }
}
