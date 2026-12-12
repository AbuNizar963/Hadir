import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:go_router/go_router.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../../core/api.dart';
import '../../../core/hadir_theme_controller.dart';
import '../../../core/session.dart';

enum SettingsRefView { home, identity, locations, security, diagnostics }

class AdminMobileSettingsReferencePage extends StatefulWidget {
  const AdminMobileSettingsReferencePage({super.key});

  @override
  State<AdminMobileSettingsReferencePage> createState() =>
      _AdminMobileSettingsReferencePageState();
}

class _AdminMobileSettingsReferencePageState
    extends State<AdminMobileSettingsReferencePage> {
  ColorScheme get _colors => Theme.of(context).colorScheme;
  Color get bg => Theme.of(context).scaffoldBackgroundColor;
  Color get card => _colors.surface;
  Color get inner => _colors.surfaceContainerHighest;
  Color get green => _colors.primary;
  Color get cyan => _colors.tertiary;
  Color get muted => _colors.onSurfaceVariant;
  Color get line => _colors.outlineVariant;
  Color get red => _colors.error;

  final session = HadirSession();
  final ownerName = TextEditingController();
  final ownerUsername = TextEditingController();
  final ownerPassword = TextEditingController();
  final specialty = TextEditingController();
  final bulkMinutes = TextEditingController(text: '10');
  final locationName = TextEditingController();
  final locationLat = TextEditingController();
  final locationLng = TextEditingController();
  final locationRadius = TextEditingController(text: '100');

  SettingsRefView view = SettingsRefView.home;
  Map<String, dynamic> settings = {};
  List<dynamic> locations = [];
  List<dynamic> admins = [];
  bool loading = true;
  bool busy = false;
  String? error;
  String? editingLocation;
  bool addingLocation = false;
  bool logoBusy = false;
  String? pendingLogoPath;
  String bulkAction = '';

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    for (final controller in [
      ownerName,
      ownerUsername,
      ownerPassword,
      specialty,
      bulkMinutes,
      locationName,
      locationLat,
      locationLng,
      locationRadius,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<HadirApi?> api() async {
    final token = await session.adminToken();
    if (token == null || token.isEmpty) {
      if (mounted) {
        setState(() => error = 'انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.');
      }
      return null;
    }
    return HadirApi(token: token);
  }

  List<dynamic> asList(dynamic value) {
    if (value is List) return List<dynamic>.from(value);
    if (value is Map && value['admins'] is List) {
      return List<dynamic>.from(value['admins']);
    }
    return const <dynamic>[];
  }

  Future<void> load({bool withAdmins = false}) async {
    if (mounted) setState(() => loading = true);
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      final results = await Future.wait<dynamic>([
        apiClient.settings(),
        apiClient.locations(),
        if (withAdmins) apiClient.dio.get('/api/admins'),
      ]);
      if (!mounted) return;
      setState(() {
        settings = Map<String, dynamic>.from(results[0] as Map);
        locations = List<dynamic>.from(results[1] as List);
        if (withAdmins) admins = asList(results[2]);
        loading = false;
        error = null;
      });
      ownerName.text = '${settings['ownerName'] ?? ''}';
      ownerUsername.text = '${settings['ownerUsername'] ?? ''}';
    } catch (e) {
      if (mounted) {
        setState(() {
          loading = false;
          error = HadirApi.errorMessage(e);
        });
      }
    }
  }

  Future<void> save(Map<String, dynamic> patch) async {
    if (busy || patch.isEmpty) return;
    setState(() => busy = true);
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      final updated = await apiClient.updateSettings(patch);
      if (!mounted) return;
      setState(() => settings = {...settings, ...patch, ...updated});
      toast('تم حفظ الإعدادات');
    } catch (e) {
      if (mounted) setState(() => error = HadirApi.errorMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> pickCompanyLogo() async {
    if (busy || logoBusy) return;
    try {
      final picker = ImagePicker();
      final image = await picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: 1024,
        maxHeight: 1024,
        imageQuality: 88,
      );
      if (image == null || !mounted) return;
      setState(() => pendingLogoPath = image.path);
    } catch (e) {
      if (mounted)
        toast('تعذر اختيار الشعار: ${HadirApi.errorMessage(e)}', danger: true);
    }
  }

  Future<void> saveCompanyLogo() async {
    final path = pendingLogoPath;
    if (path == null || logoBusy) return;
    setState(() => logoBusy = true);
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.uploadCompanyLogo(path);
      final remote = await apiClient.settings();
      if (!mounted) return;
      setState(() {
        settings = Map<String, dynamic>.from(remote);
        pendingLogoPath = null;
      });
      toast('تم حفظ شعار الشركة مركزيًا');
    } catch (e) {
      if (mounted)
        toast('تعذر حفظ الشعار: ${HadirApi.errorMessage(e)}', danger: true);
    } finally {
      if (mounted) setState(() => logoBusy = false);
    }
  }

  Future<void> removeCompanyLogo() async {
    if (logoBusy) return;
    final confirmed = await confirm(
      'إزالة شعار الشركة',
      'سيتم إزالة الشعار المركزي من R2 وإخفاؤه من هوية الجهة.',
    );
    if (!confirmed) return;
    setState(() => logoBusy = true);
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.deleteCompanyLogo();
      final remote = await apiClient.settings();
      if (!mounted) return;
      setState(() {
        settings = Map<String, dynamic>.from(remote);
        pendingLogoPath = null;
      });
      toast('تمت إزالة شعار الشركة');
    } catch (e) {
      if (mounted)
        toast('تعذر إزالة الشعار: ${HadirApi.errorMessage(e)}', danger: true);
    } finally {
      if (mounted) setState(() => logoBusy = false);
    }
  }

  void toast(String message, {bool danger = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: danger ? red : green,
        content: Text(
          message,
          style: TextStyle(
            color: danger ? _colors.onError : _colors.onPrimary,
            fontWeight: FontWeight.w800,
          ),
        ),
      ),
    );
  }

  Future<bool> confirm(String title, String message) async {
    final result = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: inner,
        title: Text(
          title,
          style: TextStyle(
            color: _colors.onSurface,
            fontWeight: FontWeight.w900,
          ),
        ),
        content: Text(message, style: TextStyle(color: muted)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text('إلغاء'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text('متابعة'),
          ),
        ],
      ),
    );
    return result == true;
  }

  InputDecoration input(String hint) => InputDecoration(
        hintText: hint,
        hintStyle: TextStyle(color: muted),
        filled: true,
        fillColor: inner.withValues(alpha: .55),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(12)),
          borderSide: BorderSide(color: line),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(12)),
          borderSide: BorderSide(color: line),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(12)),
          borderSide: BorderSide(color: green),
        ),
      );

  Widget eyebrow(String text, {Color? color}) => Text(
        text,
        style: TextStyle(
          color: color ?? green,
          fontSize: 10,
          fontWeight: FontWeight.w900,
          letterSpacing: 1.2,
          fontFamily: 'monospace',
        ),
      );

  Widget iconBox(IconData icon, {Color? color}) {
    final iconColor = color ?? green;
    return Container(
      width: 42,
      height: 42,
      decoration: BoxDecoration(
        color: iconColor.withValues(alpha: .10),
        borderRadius: BorderRadius.circular(13),
      ),
      child: Icon(icon, color: iconColor, size: 21),
    );
  }

  Widget box(Widget child, {Color? border}) => Container(
        padding: const EdgeInsets.all(15),
        decoration: BoxDecoration(
          color: card,
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: border ?? line),
        ),
        child: child,
      );

  Widget sectionHead(
    String title,
    String subtitle,
    IconData icon, {
    Color? color,
  }) =>
      Row(
        children: [
          iconBox(icon, color: color ?? green),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    color: _colors.onSurface,
                    fontSize: 14,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(subtitle, style: TextStyle(color: muted, fontSize: 9.5)),
              ],
            ),
          ),
        ],
      );

  Widget pageHeader(String title, String subtitle, IconData icon) => Row(
        children: [
          IconButton(
            onPressed: () => setState(() => view = SettingsRefView.home),
            icon: Icon(Icons.chevron_right_rounded, color: muted),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    color: _colors.onSurface,
                    fontSize: 19,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(subtitle, style: TextStyle(color: muted, fontSize: 10)),
              ],
            ),
          ),
          const SizedBox(width: 9),
          iconBox(icon),
        ],
      );

  Widget _appearanceCard() {
    final controller = HadirThemeController.instance;
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final scheme = Theme.of(context).colorScheme;
        return Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: scheme.outlineVariant),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(Icons.contrast_rounded, color: scheme.primary),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Text(
                      'مظهر التطبيق',
                      style: TextStyle(
                        color: scheme.onSurface,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              SegmentedButton<ThemeMode>(
                segments: const [
                  ButtonSegment(
                    value: ThemeMode.light,
                    icon: Icon(Icons.light_mode_outlined),
                    label: Text('فاتح'),
                  ),
                  ButtonSegment(
                    value: ThemeMode.dark,
                    icon: Icon(Icons.dark_mode_outlined),
                    label: Text('داكن'),
                  ),
                  ButtonSegment(
                    value: ThemeMode.system,
                    icon: Icon(Icons.settings_brightness_outlined),
                    label: Text('تلقائي'),
                  ),
                ],
                selected: {controller.mode},
                showSelectedIcon: false,
                onSelectionChanged: (selection) {
                  if (selection.isEmpty) return;
                  controller.setMode(selection.first).catchError((_) {
                    if (mounted) toast('تعذر حفظ إعداد المظهر', danger: true);
                  });
                },
              ),
              const SizedBox(height: 6),
              Text(
                'يُطبّق الاختيار على واجهات التطبيق ويحفظ على هذا الجهاز.',
                style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 11),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _modernHome() {
    final scheme = Theme.of(context).colorScheme;
    final brandName = '${settings['brandName'] ?? 'HADIR'}'.trim();
    final categories = <({
      String code,
      String title,
      String subtitle,
      IconData icon,
      SettingsRefView target,
    })>[
      (
        code: '01',
        title: 'الملف الشخصي للشركة',
        subtitle: 'الهوية والتخصصات والمنطقة الزمنية والعطل',
        icon: Icons.business_outlined,
        target: SettingsRefView.identity,
      ),
      (
        code: '02',
        title: 'مواقع الدوام',
        subtitle: 'المقر والفروع ونطاق GPS ورموز QR',
        icon: Icons.location_on_outlined,
        target: SettingsRefView.locations,
      ),
      (
        code: '03',
        title: 'إدارة الموظفين',
        subtitle: 'الصلاحيات والسياسات والعمليات الجماعية',
        icon: Icons.groups_outlined,
        target: SettingsRefView.security,
      ),
      (
        code: '05',
        title: 'صيانة النظام',
        subtitle: 'التشخيص وإعادة التهيئة وحالة الخادم',
        icon: Icons.health_and_safety_outlined,
        target: SettingsRefView.diagnostics,
      ),
    ];
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 92),
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(
              color: scheme.outlineVariant.withValues(alpha: .72),
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 58,
                height: 58,
                padding: const EdgeInsets.all(9),
                decoration: BoxDecoration(
                  color: scheme.surfaceContainerHighest,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: (settings['brandLogo']?.toString().trim().isNotEmpty ??
                          false)
                      ? Image.network(
                          settings['brandLogo'].toString(),
                          fit: BoxFit.contain,
                          errorBuilder: (_, __, ___) => Image.asset(
                            'assets/branding/hadir_logo_transparent.png',
                          ),
                        )
                      : Image.asset(
                          'assets/branding/hadir_logo_transparent.png',
                        ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'HADIR · OWNER',
                      style: TextStyle(
                        color: scheme.primary,
                        fontSize: 10,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 1.1,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'الإعدادات',
                      style: TextStyle(
                        color: scheme.onSurface,
                        fontSize: 25,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      brandName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: scheme.onSurfaceVariant,
                        fontSize: 11,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: loading ? null : () => load(withAdmins: true),
                icon: Icon(
                  Icons.refresh_rounded,
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _appearanceCard(),
        const SizedBox(height: 14),
        Text(
          'تنظيم النظام',
          style: TextStyle(
            color: scheme.onSurfaceVariant,
            fontSize: 11,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 7),
        Text(
          'اختر قسمًا لإدارة إعدادات حاضر',
          style: TextStyle(
            color: scheme.onSurface,
            fontSize: 18,
            fontWeight: FontWeight.w900,
          ),
        ),
        const SizedBox(height: 10),
        for (final category in categories) ...[
          _modernCategoryCard(category, scheme),
          const SizedBox(height: 9),
        ],
        _appUpdateCard(scheme),
        const SizedBox(height: 9),
        Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            color: scheme.primary.withValues(alpha: .08),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: scheme.primary.withValues(alpha: .18)),
          ),
          child: Row(
            children: [
              Icon(Icons.info_outline_rounded, color: scheme.primary, size: 19),
              const SizedBox(width: 9),
              Expanded(
                child: Text(
                  'تُحفظ التغييرات من زر الحفظ الثابت أسفل الشاشة. '
                  'بعض الأقسام تحتوي على حفظ مستقل.',
                  style: TextStyle(
                    color: scheme.onSurfaceVariant,
                    fontSize: 10.5,
                    height: 1.5,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _appUpdateCard(ColorScheme scheme) {
    return InkWell(
      onTap: () => context.push('/app/about-update'),
      borderRadius: BorderRadius.circular(18),
      child: Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: scheme.primary.withValues(alpha: .28)),
        ),
        child: Row(
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: scheme.primary.withValues(alpha: .12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(
                Icons.system_update_alt_rounded,
                color: scheme.primary,
                size: 21,
              ),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'التحديثات والإصدارات',
                    style: TextStyle(
                      color: scheme.onSurface,
                      fontSize: 13,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    'معلومات الإصدار والتحقق من أحدث نسخة رسمية',
                    style: TextStyle(
                      color: scheme.onSurfaceVariant,
                      fontSize: 10,
                      height: 1.35,
                    ),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_left_rounded, color: scheme.onSurfaceVariant),
          ],
        ),
      ),
    );
  }

  Widget _modernCategoryCard(
    ({
      String code,
      String title,
      String subtitle,
      IconData icon,
      SettingsRefView target,
    }) category,
    ColorScheme scheme,
  ) {
    return InkWell(
      onTap: () {
        setState(() => view = category.target);
        if (category.target == SettingsRefView.identity) load(withAdmins: true);
      },
      borderRadius: BorderRadius.circular(18),
      child: Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: scheme.outlineVariant.withValues(alpha: .72),
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: scheme.primary.withValues(alpha: .12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(category.icon, color: scheme.primary, size: 21),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${category.code} · ${category.title}',
                    style: TextStyle(
                      color: scheme.onSurface,
                      fontSize: 13,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    category.subtitle,
                    style: TextStyle(
                      color: scheme.onSurfaceVariant,
                      fontSize: 10,
                      height: 1.35,
                    ),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_left_rounded, color: scheme.onSurfaceVariant),
          ],
        ),
      ),
    );
  }

  Widget home() => ListView(
        padding: const EdgeInsets.fromLTRB(18, 15, 18, 86),
        children: [
          box(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                eyebrow('HADIR · OWNER'),
                const SizedBox(height: 3),
                Text(
                  'الإعدادات',
                  textAlign: TextAlign.right,
                  style: TextStyle(
                    color: _colors.onSurface,
                    fontSize: 27,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(
                  'إدارة النظام والهوية والمواقع والحسابات والأمان',
                  textAlign: TextAlign.right,
                  style: TextStyle(color: muted, fontSize: 10.5),
                ),
                const SizedBox(height: 15),
                brand(),
              ],
            ),
            border: green.withValues(alpha: .22),
          ),
          const SizedBox(height: 10),
          box(
            Column(
              children: [
                sectionHead(
                  'الإعدادات',
                  'اختر القسم المطلوب لفتح صفحته',
                  Icons.settings_outlined,
                ),
                homeRow(
                  'الهوية والحسابات',
                  'هوية الشركة وحسابات الإدارة',
                  Icons.person_outline_rounded,
                  SettingsRefView.identity,
                ),
                homeRow(
                  'المواقع و QR',
                  'مواقع العمل ورموز الحضور',
                  Icons.location_on_outlined,
                  SettingsRefView.locations,
                ),
                homeRow(
                  'الأمان والصلاحيات',
                  'الحسابات والعمليات الجماعية',
                  Icons.person_add_alt_1_outlined,
                  SettingsRefView.security,
                ),
                homeRow(
                  'التشخيص وإعادة التهيئة',
                  'التشخيص وإعادة ضبط البيانات',
                  Icons.gps_fixed_outlined,
                  SettingsRefView.diagnostics,
                ),
              ],
            ),
          ),
        ],
      );

  Widget brand() => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: inner,
          borderRadius: BorderRadius.circular(21),
          border: Border.all(color: green.withValues(alpha: .18)),
        ),
        child: Column(
          children: [
            Container(
              width: 96,
              height: 96,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: _colors.surfaceContainerHighest,
                shape: BoxShape.circle,
                border:
                    Border.all(color: green.withValues(alpha: .25), width: 2),
              ),
              child: ClipOval(
                child: (settings['brandLogo']?.toString().trim().isNotEmpty ??
                        false)
                    ? Image.network(
                        settings['brandLogo'].toString(),
                        fit: BoxFit.contain,
                        errorBuilder: (_, __, ___) => Image.asset(
                          'assets/branding/hadir_logo_transparent.png',
                        ),
                      )
                    : Image.asset('assets/branding/hadir_logo_transparent.png'),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              '${settings['brandName'] ?? 'قسم شرطة الشهباء'}',
              style: TextStyle(
                color: _colors.onSurface,
                fontSize: 20,
                fontWeight: FontWeight.w900,
              ),
            ),
            Text(
              'هوية الشركة · الإعدادات المركزية',
              style: TextStyle(color: muted, fontSize: 9.5),
            ),
            TextButton(
              onPressed: () => setState(() => view = SettingsRefView.identity),
              child: Text(
                'إدارة الهوية',
                style: TextStyle(
                  color: red,
                  fontSize: 10,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ),
          ],
        ),
      );

  Widget homeRow(
    String title,
    String subtitle,
    IconData icon,
    SettingsRefView target,
  ) =>
      InkWell(
        onTap: () {
          setState(() => view = target);
          if (target == SettingsRefView.identity) load(withAdmins: true);
        },
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: line)),
          ),
          child: Row(
            children: [
              iconBox(icon),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        color: _colors.onSurface,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    Text(subtitle,
                        style: TextStyle(color: muted, fontSize: 9.5)),
                  ],
                ),
              ),
              Icon(Icons.chevron_left_rounded, color: muted),
            ],
          ),
        ),
      );

  Widget identity() {
    final specialtyItems = specialties();
    return ListView(
      padding: const EdgeInsets.fromLTRB(18, 10, 18, 86),
      children: [
        pageHeader(
          'الهوية والحسابات',
          'هوية الشركة والحسابات الإدارية',
          Icons.badge_outlined,
        ),
        const SizedBox(height: 9),
        box(
          Column(
            children: [
              sectionHead(
                'هوية الشركة والجهة',
                'الاسم والشعار وتخصصات العمل',
                Icons.business_outlined,
              ),
              const SizedBox(height: 10),
              const SizedBox(height: 14),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: inner,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: green.withValues(alpha: .18)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        iconBox(Icons.image_outlined),
                        const SizedBox(width: 9),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'الشعار الرسمي',
                                style: TextStyle(
                                  color: _colors.onSurface,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                              Text(
                                'الشعار الذي يظهر كهوية الشركة داخل النظام',
                                style: TextStyle(color: muted, fontSize: 9.5),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Container(
                          width: 72,
                          height: 72,
                          padding: const EdgeInsets.all(8),
                          decoration: BoxDecoration(
                            color: _colors.surfaceContainerHighest,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: line),
                          ),
                          child: pendingLogoPath != null
                              ? Image.file(
                                  File(pendingLogoPath!),
                                  fit: BoxFit.contain,
                                )
                              : ((settings['brandLogo']
                                          ?.toString()
                                          .trim()
                                          .isNotEmpty ??
                                      false)
                                  ? Image.network(
                                      settings['brandLogo'].toString(),
                                      fit: BoxFit.contain,
                                      errorBuilder: (_, __, ___) => Image.asset(
                                        'assets/branding/hadir_logo_transparent.png',
                                      ),
                                    )
                                  : Image.asset(
                                      'assets/branding/hadir_logo_transparent.png',
                                    )),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Wrap(
                            spacing: 7,
                            runSpacing: 7,
                            children: [
                              OutlinedButton.icon(
                                onPressed: logoBusy ? null : pickCompanyLogo,
                                icon: Icon(
                                  Icons.add_photo_alternate_outlined,
                                  size: 17,
                                ),
                                label: Text(
                                  settings['brandLogo']
                                              ?.toString()
                                              .trim()
                                              .isNotEmpty ??
                                          false
                                      ? 'تغيير الشعار'
                                      : 'اختيار الشعار',
                                ),
                              ),
                              if (pendingLogoPath != null)
                                FilledButton.icon(
                                  onPressed: logoBusy ? null : saveCompanyLogo,
                                  icon: Icon(Icons.check_rounded, size: 17),
                                  label: Text('حفظ الشعار'),
                                  style: FilledButton.styleFrom(
                                    backgroundColor: green,
                                    foregroundColor: _colors.onPrimary,
                                  ),
                                ),
                              if (settings['brandLogo']
                                      ?.toString()
                                      .trim()
                                      .isNotEmpty ??
                                  false)
                                TextButton.icon(
                                  onPressed:
                                      logoBusy ? null : removeCompanyLogo,
                                  icon: Icon(
                                    Icons.delete_outline_rounded,
                                    size: 17,
                                  ),
                                  label: Text('إزالة'),
                                  style: TextButton.styleFrom(
                                    foregroundColor: red,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    if (pendingLogoPath != null)
                      Padding(
                        padding: EdgeInsets.only(top: 8),
                        child: Text(
                          'تم تجهيز صورة جديدة. اضغط «حفظ الشعار» لرفعها إلى R2.',
                          textAlign: TextAlign.right,
                          style: TextStyle(color: cyan, fontSize: 9.5),
                        ),
                      ),
                  ],
                ),
              ),
              field(
                'اسم الشركة / الجهة',
                settings['brandName']?.toString() ?? '',
                onSave: (value) => save({'brandName': value}),
              ),
              const SizedBox(height: 10),
              Align(
                alignment: Alignment.centerRight,
                child: Text(
                  'تخصصات العمل',
                  style: TextStyle(
                    color: muted,
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: specialty,
                      textDirection: TextDirection.rtl,
                      style: TextStyle(color: _colors.onSurface, fontSize: 11),
                      decoration: input('إضافة تخصص جديد'),
                    ),
                  ),
                  const SizedBox(width: 6),
                  FilledButton(
                    onPressed: addSpecialty,
                    style: FilledButton.styleFrom(
                      backgroundColor: green,
                      foregroundColor: _colors.onPrimary,
                    ),
                    child: Text('+ إضافة'),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              for (final entry in specialtyItems.asMap().entries)
                Container(
                  margin: const EdgeInsets.only(top: 4),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 6,
                  ),
                  decoration: BoxDecoration(
                    color: inner,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    children: [
                      IconButton(
                        onPressed: () => removeSpecialty(entry.value),
                        icon: Icon(Icons.delete_outline, color: red, size: 16),
                      ),
                      Expanded(
                        child: Text(
                          '${entry.key + 1}. ${entry.value}',
                          textAlign: TextAlign.right,
                          style: TextStyle(
                            color: _colors.onSurface,
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                      Icon(
                        Icons.drag_indicator_rounded,
                        color: muted,
                        size: 15,
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 9),
        box(
          Column(
            children: [
              sectionHead(
                'حساب المالك',
                'بيانات المالك وتحديث كلمة المرور',
                Icons.person_outline_rounded,
                color: cyan,
              ),
              const SizedBox(height: 10),
              fieldController('اسم المالك', ownerName),
              const SizedBox(height: 7),
              fieldController('اسم المستخدم', ownerUsername),
              const SizedBox(height: 7),
              fieldController('كلمة مرور جديدة', ownerPassword, obscure: true),
              const SizedBox(height: 9),
              Align(
                alignment: Alignment.centerLeft,
                child: FilledButton(
                  onPressed: saveOwner,
                  style: FilledButton.styleFrom(
                    backgroundColor: green,
                    foregroundColor: _colors.onPrimary,
                  ),
                  child: Text('حفظ بيانات المالك'),
                ),
              ),
            ],
          ),
          border: cyan.withValues(alpha: .25),
        ),
        const SizedBox(height: 9),
        accounts(),
      ],
    );
  }

  List<String> specialties() {
    final value = settings['specialties'];
    return value is List
        ? List<String>.from(value.map((e) => '$e'))
        : <String>[];
  }

  Future<void> addSpecialty() async {
    final value = specialty.text.trim();
    if (value.isEmpty) return;
    final items = specialties();
    if (!items.contains(value)) items.add(value);
    specialty.clear();
    await save({'specialties': items});
  }

  Future<void> removeSpecialty(String value) async {
    final items = specialties()..remove(value);
    await save({'specialties': items});
  }

  Widget field(String hint, String initial, {ValueChanged<String>? onSave}) {
    final controller = TextEditingController(text: initial);
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: controller,
            textDirection: TextDirection.rtl,
            style: TextStyle(color: _colors.onSurface, fontSize: 12),
            decoration: input(hint),
            onSubmitted: onSave,
          ),
        ),
        if (onSave != null)
          IconButton(
            onPressed: () {
              final value = controller.text.trim();
              if (value.isNotEmpty) onSave(value);
            },
            icon: Icon(Icons.save_outlined, color: green, size: 19),
          ),
      ],
    );
  }

  Widget fieldController(
    String hint,
    TextEditingController controller, {
    bool obscure = false,
  }) =>
      TextField(
        controller: controller,
        obscureText: obscure,
        textDirection: TextDirection.rtl,
        style: TextStyle(color: _colors.onSurface, fontSize: 12),
        decoration: input(hint),
      );

  Future<void> saveOwner() async {
    final patch = <String, dynamic>{
      'ownerName': ownerName.text.trim(),
      'ownerUsername': ownerUsername.text.trim(),
    };
    if (ownerPassword.text.isNotEmpty)
      patch['ownerPassword'] = ownerPassword.text;
    await save(patch);
    ownerPassword.clear();
  }

  Widget accounts() => box(
        Column(
          children: [
            sectionHead(
              'حسابات المدراء والمشرفين',
              'إدارة حسابات الإدارة والصلاحيات',
              Icons.admin_panel_settings_outlined,
            ),
            const SizedBox(height: 7),
            Align(
              alignment: Alignment.centerLeft,
              child: FilledButton.icon(
                onPressed: createAdmin,
                icon: Icon(Icons.add, size: 16),
                label: Text('إضافة حساب'),
              ),
            ),
            if (admins.isEmpty)
              Padding(
                padding: EdgeInsets.all(12),
                child: Text(
                  'لا توجد حسابات إضافية أو لم يتم تحميلها بعد.',
                  style: TextStyle(color: muted, fontSize: 9.5),
                ),
              ),
            for (final raw in admins)
              Builder(
                builder: (context) {
                  final account = raw is Map
                      ? Map<String, dynamic>.from(raw)
                      : <String, dynamic>{};
                  final active = account['active'] != false;
                  final id = '${account['id'] ?? ''}';
                  return Container(
                    margin: const EdgeInsets.only(top: 5),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    decoration: BoxDecoration(
                      color: inner,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          active
                              ? Icons.check_circle_outline
                              : Icons.block_outlined,
                          color: active ? green : red,
                          size: 16,
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            '${account['name'] ?? account['username'] ?? 'حساب'} · '
                            '${account['role'] ?? 'manager'}',
                            style: TextStyle(
                              color: _colors.onSurface,
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                        Switch(
                          value: active,
                          onChanged: id.isEmpty
                              ? null
                              : (value) => toggleAdmin(id, value),
                        ),
                        IconButton(
                          onPressed: id.isEmpty ? null : () => deleteAdmin(id),
                          icon:
                              Icon(Icons.delete_outline, color: red, size: 17),
                        ),
                      ],
                    ),
                  );
                },
              ),
          ],
        ),
      );

  Future<void> createAdmin() async {
    final name = await prompt('اسم المدير أو المشرف');
    if (name == null || name.trim().isEmpty) return;
    final username = await prompt('اسم المستخدم');
    if (username == null || username.trim().isEmpty) return;
    final password = await prompt('كلمة المرور');
    if (password == null || password.length < 12) {
      toast('كلمة المرور يجب أن تكون 12 محرفًا على الأقل', danger: true);
      return;
    }
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.dio.post(
        '/api/admins',
        data: {
          'name': name.trim(),
          'username': username.trim(),
          'password': password,
          'role': 'manager',
        },
      );
      await load(withAdmins: true);
      toast('تمت إضافة الحساب');
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Future<String?> prompt(String hint) async {
    final controller = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: inner,
        title: Text(
          hint,
          style: TextStyle(
            color: _colors.onSurface,
            fontWeight: FontWeight.w900,
          ),
        ),
        content: TextField(
          controller: controller,
          textDirection: TextDirection.rtl,
          style: TextStyle(color: _colors.onSurface),
          decoration: input(hint),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text('إلغاء'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, controller.text),
            child: Text('حفظ'),
          ),
        ],
      ),
    );
    controller.dispose();
    return result;
  }

  Future<void> toggleAdmin(String id, bool active) async {
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.dio.patch(
        '/api/admins/${Uri.encodeComponent(id)}',
        data: {'active': active},
      );
      await load(withAdmins: true);
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Future<void> deleteAdmin(String id) async {
    if (!await confirm('حذف الحساب', 'هل تريد حذف حساب الإدارة هذا؟')) return;
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.dio.delete('/api/admins/${Uri.encodeComponent(id)}');
      await load(withAdmins: true);
      toast('تم حذف الحساب');
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Widget locationsView() => ListView(
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 86),
        children: [
          pageHeader(
            'المواقع و QR',
            'مواقع العمل ورموز الحضور',
            Icons.location_on_outlined,
          ),
          const SizedBox(height: 9),
          box(
            Column(
              children: [
                sectionHead(
                  'مواقع العمل',
                  'إدارة مواقع العمل في القائمة المستقلة',
                  Icons.location_on_outlined,
                ),
                const SizedBox(height: 7),
                for (final raw in locations)
                  Builder(
                    builder: (context) {
                      final location = raw is Map
                          ? Map<String, dynamic>.from(raw)
                          : <String, dynamic>{};
                      final id = '${location['id'] ?? ''}';
                      return Container(
                        margin: const EdgeInsets.only(top: 5),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: inner,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          children: [
                            Icon(
                              Icons.location_on_outlined,
                              color: green,
                              size: 18,
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${location['name'] ?? id}',
                                    style: TextStyle(
                                      color: _colors.onSurface,
                                      fontSize: 10.5,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  Text(
                                    '${location['lat'] ?? '—'} · '
                                    '${location['lng'] ?? '—'} · '
                                    '${location['radiusMeters'] ?? '—'} م',
                                    style: TextStyle(color: muted, fontSize: 9),
                                  ),
                                ],
                              ),
                            ),
                            IconButton(
                              onPressed: () => editLocation(location),
                              icon: Icon(
                                Icons.edit_outlined,
                                color: cyan,
                                size: 17,
                              ),
                            ),
                            if (id != 'main')
                              IconButton(
                                onPressed: () => deleteLocation(id),
                                icon: Icon(
                                  Icons.delete_outline,
                                  color: red,
                                  size: 17,
                                ),
                              ),
                          ],
                        ),
                      );
                    },
                  ),
                const SizedBox(height: 7),
                OutlinedButton.icon(
                  onPressed: () {
                    editingLocation = null;
                    clearLocation();
                    setState(() => addingLocation = true);
                  },
                  icon: Icon(Icons.add, color: green, size: 17),
                  label: Text(
                    'إضافة موقع عمل جديد',
                    style: TextStyle(color: green),
                  ),
                ),
                if (addingLocation) ...[
                  Divider(color: line, height: 20),
                  fieldController('اسم الموقع', locationName),
                  const SizedBox(height: 7),
                  fieldController('خط العرض', locationLat),
                  const SizedBox(height: 7),
                  fieldController('خط الطول', locationLng),
                  const SizedBox(height: 7),
                  fieldController('النطاق بالمتر', locationRadius),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () =>
                              setState(() => addingLocation = false),
                          child: Text('إلغاء'),
                        ),
                      ),
                      const SizedBox(width: 7),
                      Expanded(
                        child: FilledButton(
                          onPressed: saveLocation,
                          style: FilledButton.styleFrom(
                            backgroundColor: green,
                            foregroundColor: _colors.onPrimary,
                          ),
                          child: Text('حفظ الموقع'),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 9),
          box(
            Column(
              children: [
                sectionHead(
                  'رمز QR',
                  'الرمز المستخدم للتحقق من الحضور والانصراف',
                  Icons.qr_code_2_rounded,
                  color: cyan,
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerRight,
                  child: eyebrow('QR ACCESS · 04', color: cyan),
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: QrImageView(
                    data: '${settings['qrCode'] ?? 'HADIR-SITE-01-STATIC'}',
                    size: 220,
                  ),
                ),
                const SizedBox(height: 7),
                Text(
                  '${settings['qrCode'] ?? 'HADIR-SITE-01-STATIC'}',
                  style: TextStyle(
                    color: muted,
                    fontSize: 9,
                    fontFamily: 'monospace',
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => save({
                          'qrCode':
                              'HADIR-${DateTime.now().millisecondsSinceEpoch}',
                        }),
                        icon: Icon(Icons.qr_code_2, size: 16),
                        label: Text('توليد رمز جديد'),
                      ),
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () =>
                            toast('الرمز جاهز للطباعة أو المشاركة من الجهاز'),
                        icon: Icon(Icons.print_outlined, size: 16),
                        label: Text('طباعة الرمز'),
                        style: FilledButton.styleFrom(
                          backgroundColor: cyan,
                          foregroundColor: _colors.onTertiary,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      );

  void clearLocation() {
    locationName.clear();
    locationLat.text = '${settings['workSiteLat'] ?? ''}';
    locationLng.text = '${settings['workSiteLng'] ?? ''}';
    locationRadius.text = '${settings['radiusMeters'] ?? 100}';
  }

  void editLocation(Map<String, dynamic> location) {
    editingLocation = '${location['id'] ?? ''}';
    locationName.text = '${location['name'] ?? ''}';
    locationLat.text = '${location['lat'] ?? ''}';
    locationLng.text = '${location['lng'] ?? ''}';
    locationRadius.text = '${location['radiusMeters'] ?? 100}';
    setState(() => addingLocation = true);
  }

  Future<void> saveLocation() async {
    final lat = double.tryParse(locationLat.text);
    final lng = double.tryParse(locationLng.text);
    final radius = double.tryParse(locationRadius.text);
    if (locationName.text.trim().isEmpty ||
        lat == null ||
        lng == null ||
        radius == null ||
        radius <= 0) {
      toast('بيانات الموقع غير صالحة', danger: true);
      return;
    }
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.dio.put(
        '/api/locations',
        data: {
          'id':
              editingLocation ?? 'loc_${DateTime.now().millisecondsSinceEpoch}',
          'name': locationName.text.trim(),
          'lat': lat,
          'lng': lng,
          'radiusMeters': radius,
        },
      );
      setState(() => addingLocation = false);
      await load();
      toast('تم حفظ الموقع');
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Future<void> deleteLocation(String id) async {
    if (!await confirm('حذف الموقع', 'سيتم حذف الموقع من قائمة مواقع العمل.'))
      return;
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      await apiClient.dio.delete('/api/locations/${Uri.encodeComponent(id)}');
      await load();
      toast('تم حذف الموقع');
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Widget security() => ListView(
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 86),
        children: [
          pageHeader(
            'الأمان والصلاحيات',
            'حساب المالك والعمليات الجماعية للموظفين',
            Icons.shield_outlined,
          ),
          const SizedBox(height: 9),
          box(
            Column(
              children: [
                sectionHead(
                  'إدارة الموظفين دفعة واحدة',
                  'عمليات جماعية متاحة للمالك فقط',
                  Icons.manage_accounts_outlined,
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: bulkAction.isEmpty ? null : bulkAction,
                  dropdownColor: inner,
                  style: TextStyle(color: _colors.onSurface, fontSize: 11),
                  decoration: input('اختيار إعداد'),
                  items: const [
                    DropdownMenuItem(
                      value: 'password',
                      child: Text('تغيير كلمة مرور جميع الموظفين'),
                    ),
                    DropdownMenuItem(
                      value: 'avatar',
                      child: Text('تغيير الصورة الشخصية للجميع'),
                    ),
                    DropdownMenuItem(
                        value: 'grace', child: Text('مهلة التأخر')),
                    DropdownMenuItem(
                      value: 'earlyCheckout',
                      child: Text('مهلة الانصراف المبكر'),
                    ),
                    DropdownMenuItem(
                      value: 'adminWorkHours',
                      child: Text('أوقات دوام الموظفين الإداريين'),
                    ),
                    DropdownMenuItem(
                      value: 'rotationWorkHours',
                      child: Text('أوقات دوام الموظفين التناوبيين'),
                    ),
                    DropdownMenuItem(
                      value: 'rotationDays',
                      child: Text('أيام التناوب للموظفين التناوبيين'),
                    ),
                    DropdownMenuItem(
                      value: 'unlinkDevices',
                      child: Text('فك ربط جميع الأجهزة'),
                    ),
                    DropdownMenuItem(
                      value: 'revokeSessions',
                      child: Text('تسجيل خروج جميع الموظفين'),
                    ),
                  ],
                  onChanged: (value) =>
                      setState(() => bulkAction = value ?? ''),
                ),
                const SizedBox(height: 8),
                if (bulkAction == 'grace' || bulkAction == 'earlyCheckout')
                  fieldController('عدد الدقائق', bulkMinutes),
                if (bulkAction == 'adminWorkHours' ||
                    bulkAction == 'rotationWorkHours')
                  info(
                    '08:00 → 16:00',
                    'وقت البداية والنهاية يطبقان حسب نوع الدوام.',
                  ),
                if (bulkAction == 'rotationDays')
                  info(
                    '4 أيام مناوبة + 4 أيام راحة',
                    'دورة التناوب للموظفين التناوبيين.',
                  ),
                if (bulkAction == 'avatar')
                  info(
                    'الصورة الموحدة',
                    'رفع الصورة الموحدة يتم من واجهة الموظفين الذكية.',
                  ),
                if (bulkAction == 'password')
                  info(
                    'كلمة مرور جديدة',
                    'سيتم إلغاء الجلسات الحالية بعد التطبيق.',
                  ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: FilledButton(
                    onPressed: runBulk,
                    style: FilledButton.styleFrom(
                      backgroundColor: green,
                      foregroundColor: _colors.onPrimary,
                    ),
                    child: Text('تنفيذ العملية'),
                  ),
                ),
              ],
            ),
          ),
        ],
      );

  Widget info(String title, String subtitle) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color: _colors.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(13),
          border: Border.all(color: green.withValues(alpha: .17)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Text(
              title,
              style: TextStyle(
                color: _colors.onSurface,
                fontSize: 10.5,
                fontWeight: FontWeight.w800,
              ),
            ),
            Text(
              subtitle,
              textAlign: TextAlign.right,
              style: TextStyle(color: muted, fontSize: 9.5),
            ),
          ],
        ),
      );

  Future<void> runBulk() async {
    if (bulkAction.isEmpty) {
      toast('اختر إعدادًا من القائمة', danger: true);
      return;
    }
    final payload = <String, dynamic>{'action': bulkAction};
    if (bulkAction == 'grace' || bulkAction == 'earlyCheckout') {
      payload['minutes'] = int.tryParse(bulkMinutes.text) ?? 10;
    }
    if (bulkAction == 'password') {
      final password = await prompt('كلمة مرور الموظفين');
      if (password == null || password.length < 6) {
        toast('كلمة المرور يجب أن تكون 6 محارف على الأقل', danger: true);
        return;
      }
      payload['password'] = password;
    }
    if (bulkAction == 'adminWorkHours' || bulkAction == 'rotationWorkHours') {
      payload['workStartTime'] = '08:00';
      payload['workEndTime'] = '16:00';
    }
    if (bulkAction == 'rotationDays') {
      payload['rotationDaysOn'] = 4;
      payload['rotationDaysOff'] = 4;
    }
    if ((bulkAction == 'unlinkDevices' || bulkAction == 'revokeSessions') &&
        !await confirm(
          'تأكيد العملية',
          'ستؤثر هذه العملية على جميع الموظفين.',
        )) {
      return;
    }
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      final response = await apiClient.dio.post(
        '/api/owner/bulk-settings',
        data: payload,
      );
      final data = response.data is Map
          ? Map<String, dynamic>.from(response.data as Map)
          : <String, dynamic>{};
      toast(data['message']?.toString() ?? 'تم تنفيذ العملية بنجاح');
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Widget diagnostics() => ListView(
        padding: const EdgeInsets.fromLTRB(18, 10, 18, 86),
        children: [
          pageHeader(
            'التشخيص وإعادة التهيئة',
            'مراجعة صحة النظام وإجراءات المالك',
            Icons.gps_fixed_outlined,
          ),
          const SizedBox(height: 9),
          box(
            Column(
              children: [
                sectionHead(
                  'تشخيص النظام',
                  'SYSTEM HEALTH · 07',
                  Icons.gps_fixed_outlined,
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: checkHealth,
                        icon: Icon(Icons.gps_fixed_outlined, size: 16),
                        label: Text('فتح سجل التشخيص'),
                      ),
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: checkHealth,
                        icon: Icon(Icons.refresh),
                        label: Text('فحص النظام'),
                        style: FilledButton.styleFrom(
                          backgroundColor: green,
                          foregroundColor: _colors.onPrimary,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 9),
          danger(
            'DANGER ZONE · 08',
            'إعادة تهيئة النظام',
            'إجراء مسؤول للمالك لإعادة بيانات التشغيل والاختبار.',
            'إعادة تهيئة النظام',
          ),
          const SizedBox(height: 9),
          danger(
            'LOCAL RESET · 09',
            'إعادة تعيين البيانات',
            'إعادة تعيين بيانات النظام المحلية بعد التأكيد.',
            'إعادة تعيين البيانات',
          ),
        ],
      );

  Widget danger(String code, String title, String subtitle, String button) =>
      box(
        Column(
          children: [
            sectionHead(title, subtitle, Icons.security_outlined, color: red),
            const SizedBox(height: 7),
            Align(
              alignment: Alignment.centerLeft,
              child: FilledButton.icon(
                onPressed: resetData,
                icon: Icon(Icons.restart_alt, size: 16),
                label: Text(button),
                style: FilledButton.styleFrom(
                  backgroundColor: red,
                  foregroundColor: _colors.onError,
                ),
              ),
            ),
          ],
        ),
        border: red.withValues(alpha: .35),
      );

  Future<void> checkHealth() async {
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      final health = await apiClient.health();
      if (!mounted) return;
      showDialog(
        context: context,
        builder: (dialogContext) => AlertDialog(
          backgroundColor: inner,
          title: Text(
            'حالة الخادم',
            style: TextStyle(color: _colors.onSurface),
          ),
          content: Text(
            health.entries
                .map((entry) => '${entry.key}: ${entry.value}')
                .join('\n'),
            style: TextStyle(color: muted),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: Text('إغلاق'),
            ),
          ],
        ),
      );
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  Future<void> resetData() async {
    if (!await confirm(
      'إعادة التهيئة',
      'هذا الإجراء للمالك فقط وقد يحذف بيانات التشغيل والاختبار. هل تريد المتابعة؟',
    )) {
      return;
    }
    try {
      final apiClient = await api();
      if (apiClient == null) return;
      final response = await apiClient.dio.post(
        '/api/workforce/reset',
        data: {'confirmation': 'تأكيد'},
      );
      final data = response.data is Map
          ? Map<String, dynamic>.from(response.data as Map)
          : <String, dynamic>{};
      toast(data['message']?.toString() ?? 'تمت إعادة التهيئة');
      await load();
    } catch (e) {
      toast(HadirApi.errorMessage(e), danger: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    late Widget body;
    switch (view) {
      case SettingsRefView.home:
        body = _modernHome();
      case SettingsRefView.identity:
        body = identity();
      case SettingsRefView.locations:
        body = locationsView();
      case SettingsRefView.security:
        body = security();
      case SettingsRefView.diagnostics:
        body = diagnostics();
    }

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: bg,
        body: Stack(
          children: [
            if (loading)
              Center(child: CircularProgressIndicator(color: green))
            else
              body,
            if (error != null && !loading)
              Positioned(
                left: 18,
                right: 18,
                bottom: 66,
                child: Material(
                  color: red,
                  borderRadius: BorderRadius.circular(10),
                  child: Padding(
                    padding: const EdgeInsets.all(9),
                    child: Text(
                      error!,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: _colors.onSurface,
                        fontSize: 9,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
            Positioned(
              left: 18,
              right: 18,
              bottom: 12,
              child: SafeArea(
                top: false,
                child: SizedBox(
                  height: 40,
                  child: FilledButton(
                    onPressed: busy ? null : () => save(settings),
                    style: FilledButton.styleFrom(
                      backgroundColor: cyan,
                      foregroundColor: _colors.onTertiary,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: Text(
                      busy ? 'جارٍ الحفظ…' : 'حفظ الإعدادات',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
