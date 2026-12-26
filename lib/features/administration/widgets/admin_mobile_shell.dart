import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/api.dart';
import '../../../core/session.dart';
import '../../../core/hadir_theme_controller.dart';
import '../../../pages/notifications_page.dart';

const adminMobileNavigationPaths = <String>[
  '/manager',
  '/manager/employees',
  '/manager/workforce',
  '/manager/requests',
  '/manager/audit',
  '/manager/reports',
  '/manager/hr-reports',
  '/manager/attendance-policies',
  '/manager/attendance-ledger',
  '/manager/report-archive',
  '/manager/daily-roster',
  '/manager/settings',
];

class _AdminNavigationItem {
  const _AdminNavigationItem(
    this.icon,
    this.activeIcon,
    this.label,
    this.subtitle,
    this.roles,
  );

  final IconData icon;
  final IconData activeIcon;
  final String label;
  final String subtitle;
  final Set<String> roles;
}

const _adminNavigationItems = <_AdminNavigationItem>[
  _AdminNavigationItem(
    Icons.dashboard_outlined,
    Icons.dashboard_rounded,
    'لوحة التحكم',
    'مؤشرات الدوام اليومية',
    {'owner', 'manager', 'supervisor'},
  ),
  _AdminNavigationItem(
    Icons.groups_outlined,
    Icons.groups_rounded,
    'الموظفون',
    'إدارة الموظفين وبياناتهم وصلاحياتهم',
    {'owner', 'manager', 'supervisor'},
  ),
  _AdminNavigationItem(
    Icons.assignment_ind_outlined,
    Icons.assignment_ind_rounded,
    'قوى العمل',
    'المناوبات والتحضير والانصراف والإجراءات التلقائية',
    {'owner'},
  ),
  _AdminNavigationItem(
    Icons.assignment_outlined,
    Icons.assignment_rounded,
    'الطلبات',
    'مراجعة طلبات الموظفين واتخاذ الإجراءات المناسبة',
    {'owner', 'manager'},
  ),
  _AdminNavigationItem(
    Icons.fact_check_outlined,
    Icons.fact_check_rounded,
    'التدقيق',
    'مراجعة العمليات والأحداث الإدارية',
    {'owner', 'manager', 'supervisor'},
  ),
  _AdminNavigationItem(
    Icons.bar_chart_outlined,
    Icons.bar_chart_rounded,
    'التقارير',
    'تقارير الحضور وتحليل بيانات العمل',
    {'owner', 'manager'},
  ),
  _AdminNavigationItem(
    Icons.assessment_outlined,
    Icons.assessment_rounded,
    'تقارير الموارد البشرية',
    'تقارير الموارد البشرية',
    {'owner', 'manager'},
  ),
  _AdminNavigationItem(
    Icons.policy_outlined,
    Icons.policy_rounded,
    'سياسات الحضور',
    'سياسات الدوام والحضور',
    {'owner'},
  ),
  _AdminNavigationItem(
    Icons.access_time_outlined,
    Icons.access_time_filled,
    'سجل الحركة',
    'الأحداث الفعلية وحالة اليوم والمناوبات والساعات',
    {'owner', 'manager', 'supervisor'},
  ),
  _AdminNavigationItem(
    Icons.archive_outlined,
    Icons.archive_rounded,
    'أرشيف التقارير',
    'التقارير المحفوظة والأرشيف',
    {'owner', 'manager'},
  ),
  _AdminNavigationItem(
    Icons.calendar_month_outlined,
    Icons.calendar_month_rounded,
    'المناوبات اليومية',
    'عرض تكليفات المناوبات حسب الشهر والاختصاص',
    {'owner', 'manager'},
  ),
  _AdminNavigationItem(
    Icons.settings_outlined,
    Icons.settings_rounded,
    'الإعدادات',
    'إعدادات النظام والإدارة',
    {'owner'},
  ),
];

int adminMobileNavigationIndexForLocation(String path) {
  if (path == '/admin' || path == '/manager') return 0;
  if (path == '/manager/employees' ||
      path == '/admin/manage' ||
      path == '/manager/employees/transfer') {
    return 1;
  }
  if (path == '/manager/workforce') return 2;
  if (path == '/manager/requests') return 3;
  if (path == '/admin/audit' || path == '/manager/audit') return 4;
  if (path == '/admin/reports' || path == '/manager/reports') return 5;
  if (path == '/manager/hr-reports') return 6;
  if (path == '/manager/attendance-policies') return 7;
  if (path == '/manager/attendance-ledger') return 8;
  if (path == '/admin/reports/archive' || path == '/manager/report-archive') {
    return 9;
  }
  if (path == '/manager/daily-roster') return 10;
  if (path == '/admin/settings' || path == '/manager/settings') return 11;
  return -1;
}

class AdminMobileShell extends StatefulWidget {
  const AdminMobileShell({super.key, required this.child});

  final Widget child;

  @override
  State<AdminMobileShell> createState() => _AdminMobileShellState();
}

class _AdminMobileShellState extends State<AdminMobileShell> {
  String _role = 'supervisor';

  @override
  void initState() {
    super.initState();
    _loadRole();
  }

  Future<void> _loadRole() async {
    try {
      final token = await HadirSession().adminToken();
      if (token == null || token.isEmpty) return;
      final data = await HadirApi(token: token).me();
      final user = data['user'];
      final role = (user is Map ? '${user['role'] ?? ''}' : '')
          .trim()
          .toLowerCase();
      if (!mounted ||
          !_adminNavigationItems.any((item) => item.roles.contains(role))) {
        return;
      }
      setState(() => _role = role);
    } catch (_) {
      // Keep the least-privileged menu until the verified role is available.
    }
  }

  List<int> get _visibleNavigationIndexes => [
    for (var index = 0; index < _adminNavigationItems.length; index++)
      if (_adminNavigationItems[index].roles.contains(_role)) index,
  ];

  int _selectedIndex(BuildContext context) =>
      adminMobileNavigationIndexForLocation(GoRouterState.of(context).uri.path);

  void _go(BuildContext context, int index) {
    if (index >= 0 && index < adminMobileNavigationPaths.length) {
      context.go(adminMobileNavigationPaths[index]);
    }
  }

  @override
  Widget build(BuildContext context) {
    final selected = _selectedIndex(context);
    final theme = Theme.of(context);

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: theme.scaffoldBackgroundColor,
        body: SafeArea(
          bottom: false,
          child: Column(
            children: [
              _header(context),
              _navigation(context, selected),
              Expanded(child: widget.child),
            ],
          ),
        ),
      ),
    );
  }

  Widget _header(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width < 390;
    final scheme = Theme.of(context).colorScheme;

    return Container(
      constraints: const BoxConstraints(minHeight: 72),
      padding: EdgeInsets.fromLTRB(compact ? 8 : 12, 7, compact ? 8 : 12, 7),
      decoration: BoxDecoration(
        color: scheme.surface.withValues(alpha: .96),
        border: Border(
          bottom: BorderSide(
            color: scheme.outlineVariant.withValues(alpha: .65),
          ),
        ),
      ),
      child: Row(
        children: [
          Expanded(
            child: Row(
              children: [
                Image.asset(
                  'assets/branding/hadir_logo_transparent.png',
                  width: compact ? 34 : 38,
                  height: compact ? 34 : 38,
                  fit: BoxFit.contain,
                ),
                const SizedBox(width: 7),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      'حاضر',
                      style: TextStyle(
                        color: scheme.onSurface,
                        fontSize: compact ? 18 : 20,
                        height: 1,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'HADIR  •  v1.1',
                      textDirection: TextDirection.ltr,
                      style: TextStyle(
                        color: scheme.onSurfaceVariant,
                        fontSize: compact ? 8 : 9,
                        fontWeight: FontWeight.w700,
                        letterSpacing: .35,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          _headerButton(
            context,
            icon: Icons.menu_rounded,
            label: 'القائمة',
            compact: compact,
            onTap: () => _showOptions(context),
          ),
          const SizedBox(width: 4),
          _headerButton(
            context,
            icon: Icons.notifications_none_rounded,
            label: 'الإشعارات',
            compact: compact,
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => const _AdminNotificationsPage(),
              ),
            ),
          ),
          const SizedBox(width: 4),
          _headerButton(
            context,
            icon: Icons.wb_sunny_outlined,
            label: 'الطقس',
            compact: compact,
            onTap: () => context.push('/weather'),
          ),
        ],
      ),
    );
  }

  Widget _navigation(BuildContext context, int selected) {
    final scheme = Theme.of(context).colorScheme;
    final visibleIndexes = _visibleNavigationIndexes;

    return Container(
      height: 54,
      decoration: BoxDecoration(
        color: scheme.surface.withValues(alpha: .98),
        border: Border(
          bottom: BorderSide(
            color: scheme.outlineVariant.withValues(alpha: .65),
          ),
        ),
      ),
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
        itemCount: visibleIndexes.length,
        separatorBuilder: (_, __) => const SizedBox(width: 3),
        itemBuilder: (context, index) {
          final routeIndex = visibleIndexes[index];
          final item = _adminNavigationItems[routeIndex];
          final active = selected == routeIndex;

          return InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () => _go(context, routeIndex),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              constraints: const BoxConstraints(minWidth: 82),
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: active
                    ? scheme.primary.withValues(alpha: .13)
                    : Colors.transparent,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: active
                      ? scheme.primary.withValues(alpha: .35)
                      : Colors.transparent,
                  width: 1.1,
                ),
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    active ? item.activeIcon : item.icon,
                    color: active ? scheme.primary : scheme.onSurfaceVariant,
                    size: 20,
                  ),
                  const SizedBox(height: 1),
                  Text(
                    item.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: active ? scheme.primary : scheme.onSurfaceVariant,
                      fontSize: 11,
                      fontWeight: active ? FontWeight.w900 : FontWeight.w700,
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

  Widget _headerButton(
    BuildContext context, {
    required IconData icon,
    required String label,
    required bool compact,
    required VoidCallback onTap,
  }) {
    final scheme = Theme.of(context).colorScheme;

    return OutlinedButton(
      onPressed: onTap,
      style: OutlinedButton.styleFrom(
        foregroundColor: scheme.onSurface,
        fixedSize: Size(compact ? 70 : 80, 48),
        padding: EdgeInsets.zero,
        minimumSize: Size.zero,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        side: BorderSide(color: scheme.outlineVariant.withValues(alpha: .85)),
        backgroundColor: scheme.surface.withValues(alpha: .55),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(icon, size: 20),
          const SizedBox(height: 2),
          Text(
            label,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              height: 1,
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _showOptions(BuildContext context) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (sheetContext) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(sheetContext).height * .86,
          ),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Align(
                  alignment: Alignment.centerRight,
                  child: Text(
                    'القائمة',
                    style: TextStyle(
                      color: Theme.of(sheetContext).colorScheme.onSurface,
                      fontSize: 19,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                _themeSelector(sheetContext),
                _optionTile(
                  sheetContext,
                  Icons.notifications_none_rounded,
                  'الإشعارات',
                  'الإشعارات الإدارية والتنبيهات',
                  '/notifications',
                ),
                for (final index in _visibleNavigationIndexes)
                  _optionTile(
                    sheetContext,
                    _adminNavigationItems[index].icon,
                    _adminNavigationItems[index].label,
                    _adminNavigationItems[index].subtitle,
                    adminMobileNavigationPaths[index],
                  ),
                _optionTile(
                  sheetContext,
                  Icons.psychology_outlined,
                  'المساعد الذكي',
                  'المساعد والتحليلات الذكية',
                  '/ai',
                ),
                _optionTile(
                  sheetContext,
                  Icons.wb_sunny_outlined,
                  'الطقس',
                  'حالة الطقس والخدمات المرتبطة بالموقع',
                  '/weather',
                ),
                _optionTile(
                  sheetContext,
                  Icons.explore_outlined,
                  'القبلة',
                  'اتجاه القبلة والخدمات المكانية',
                  '/prayer',
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _themeSelector(BuildContext context) => AnimatedBuilder(
    animation: HadirThemeController.instance,
    builder: (context, _) {
      final scheme = Theme.of(context).colorScheme;
      final controller = HadirThemeController.instance;

      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: DropdownButtonFormField<ThemeMode>(
          initialValue: controller.mode,
          decoration: InputDecoration(
            labelText: 'مظهر التطبيق',
            prefixIcon: const Icon(Icons.brightness_6_outlined),
            filled: true,
            fillColor: scheme.surfaceContainerHighest.withValues(alpha: .45),
          ),
          items: const [
            DropdownMenuItem(
              value: ThemeMode.system,
              child: Text('تلقائي حسب الجهاز'),
            ),
            DropdownMenuItem(
              value: ThemeMode.light,
              child: Text('الوضع الفاتح'),
            ),
            DropdownMenuItem(
              value: ThemeMode.dark,
              child: Text('الوضع الداكن'),
            ),
          ],
          onChanged: (mode) {
            if (mode != null) {
              controller.setMode(mode);
            }
          },
        ),
      );
    },
  );

  Widget _optionTile(
    BuildContext context,
    IconData icon,
    String title,
    String subtitle,
    String route,
  ) {
    final scheme = Theme.of(context).colorScheme;

    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 6),
      leading: Container(
        width: 44,
        height: 44,
        decoration: BoxDecoration(
          color: scheme.primary.withValues(alpha: .10),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Icon(icon, color: scheme.primary),
      ),
      title: Text(
        title,
        style: TextStyle(color: scheme.onSurface, fontWeight: FontWeight.w900),
      ),
      subtitle: Text(
        subtitle,
        style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 10.5),
      ),
      trailing: Icon(
        Icons.chevron_left_rounded,
        color: scheme.onSurfaceVariant,
      ),
      onTap: () {
        Navigator.of(context).pop();

        if (route == '/notifications') {
          Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => const _AdminNotificationsPage()),
          );
        } else {
          context.push(route);
        }
      },
    );
  }
}

class _AdminNotificationsPage extends StatelessWidget {
  const _AdminNotificationsPage();

  @override
  Widget build(BuildContext context) => const NotificationsPage();
}
