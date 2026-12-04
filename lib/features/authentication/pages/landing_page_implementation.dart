import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

class LandingPage extends StatelessWidget {
  const LandingPage({super.key});

  static const _verificationLayers = <(String, String, String)>[
    ('01', 'ربط الحساب بالجهاز', 'لا يمكن تسجيل حضور موظف من هاتف زميله.'),
    ('02', 'التحقق من الموقع (GPS)', 'داخل النطاق المسموح حول مقر العمل فقط.'),
    ('03', 'رمز QR ثابت داخل الموقع', 'لا يعمل QR وحده — يُستخدم مع باقي الطبقات.'),
    ('04', 'سجل تدقيق دائم', 'كل عملية ناجحة أو مرفوضة تُسجَّل.'),
  ];

  static const _workflow = <String>[
    'تسجيل الدخول',
    'التحقق من الجهاز',
    'الحصول على GPS',
    'التأكد من النطاق',
    'مسح QR الثابت',
    'تسجيل العملية',
  ];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: theme.scaffoldBackgroundColor,
        body: Stack(
          children: [
            Positioned(
              top: -130,
              right: -100,
              child: _ambientGlow(scheme.primary),
            ),
            Positioned(
              bottom: 120,
              left: -150,
              child: _ambientGlow(scheme.tertiary),
            ),
            SafeArea(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final wide = constraints.maxWidth >= 760;
                  final contentWidth = constraints.maxWidth > 1120
                      ? 1120.0
                      : constraints.maxWidth;

                  return SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(18, 12, 18, 32),
                    child: Center(
                      child: SizedBox(
                        width: contentWidth,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            _brandHeader(context),
                            const SizedBox(height: 18),
                            if (wide)
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Expanded(flex: 3, child: _introCard(context)),
                                  const SizedBox(width: 16),
                                  Expanded(
                                    flex: 2,
                                    child: _verificationCard(context),
                                  ),
                                ],
                              )
                            else ...[
                              _introCard(context),
                              const SizedBox(height: 14),
                              _verificationCard(context),
                            ],
                            const SizedBox(height: 14),
                            _metrics(context, wide),
                            const SizedBox(height: 14),
                            _workflowCard(context, contentWidth),
                            const SizedBox(height: 18),
                            Text(
                              'Developed by AbuNizar963',
                              textAlign: TextAlign.center,
                              style: theme.textTheme.bodySmall?.copyWith(
                                fontSize: 11,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _ambientGlow(Color color) => IgnorePointer(
        child: Container(
          width: 340,
          height: 340,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: RadialGradient(
              colors: [color.withValues(alpha: .12), color.withValues(alpha: 0)],
            ),
          ),
        ),
      );

  Widget _brandHeader(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxWidth < 520;
        return Row(
          children: [
            Image.asset(
              'assets/branding/hadir_logo_transparent.png',
              width: compact ? 42 : 48,
              height: compact ? 42 : 48,
              fit: BoxFit.contain,
              errorBuilder: (_, __, ___) => Icon(
                Icons.how_to_reg_rounded,
                size: 38,
                color: scheme.primary,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'حاضر',
                    style: Theme.of(context).textTheme.titleLarge?.copyWith(
                          fontSize: 22,
                          fontWeight: FontWeight.w900,
                        ),
                  ),
                  Text(
                    compact
                        ? 'نظام آمن · تحقق متعدد الطبقات'
                        : 'نظام آمن · مبني على التحقق متعدد الطبقات',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 10,
                        ),
                  ),
                ],
              ),
            ),
            if (!compact) ...[
              const SizedBox(width: 12),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                decoration: BoxDecoration(
                  color: scheme.primary.withValues(alpha: .10),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: scheme.primary.withValues(alpha: .20)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.circle, size: 7, color: scheme.primary),
                    const SizedBox(width: 6),
                    Text(
                      'جاهز للاستخدام',
                      style: TextStyle(
                        color: scheme.primary,
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _introCard(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return _surfaceCard(
      context,
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: scheme.primary.withValues(alpha: .12),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  'حضور وانصراف موثّق',
                  style: TextStyle(
                    color: scheme.primary,
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Text.rich(
                TextSpan(
                  style: TextStyle(
                    color: scheme.onSurface,
                    fontSize: 29,
                    height: 1.22,
                    fontWeight: FontWeight.w900,
                  ),
                  children: [
                    const TextSpan(text: 'حضور وانصراف موثّق\n'),
                    TextSpan(
                      text: 'من الجهاز الصحيح، وفي المكان الصحيح.',
                      style: TextStyle(color: scheme.primary),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'نظام إلكتروني يمنع الغش عبر ربط كل حساب بجهاز واحد، والتحقق من الموقع الجغرافي داخل نطاق مقر العمل، مع رمز QR ثابت وسجل تدقيق غير قابل للتعديل.',
                style: TextStyle(
                  color: scheme.onSurfaceVariant,
                  fontSize: 13,
                  height: 1.65,
                ),
              ),
            ],
          ),
          const SizedBox(height: 22),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              FilledButton.icon(
                onPressed: () => context.go('/employee-login'),
                icon: const Icon(Icons.login_rounded, size: 18),
                label: const Text('دخول الموظفين'),
              ),
              OutlinedButton(
                onPressed: () => context.go('/manager/login'),
                child: const Text('لوحة المدير'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _verificationCard(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return _surfaceCard(
      context,
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'STATUS · طبقات التحقق',
            textDirection: TextDirection.ltr,
            style: TextStyle(
              color: scheme.onSurfaceVariant,
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: .7,
            ),
          ),
          const SizedBox(height: 10),
          for (var index = 0; index < _verificationLayers.length; index++) ...[
            _verificationLayer(context, _verificationLayers[index]),
            if (index != _verificationLayers.length - 1)
              const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }

  Widget _verificationLayer(
    BuildContext context,
    (String, String, String) layer,
  ) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: .45),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: scheme.outlineVariant.withValues(alpha: .65)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            layer.$1,
            textDirection: TextDirection.ltr,
            style: TextStyle(
              color: scheme.primary,
              fontSize: 11,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  layer.$2,
                  style: TextStyle(
                    color: scheme.onSurface,
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  layer.$3,
                  style: TextStyle(
                    color: scheme.onSurfaceVariant,
                    fontSize: 10,
                    height: 1.4,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _metrics(BuildContext context, bool wide) {
    final metrics = <(String, String, String)>[
      ('سرعة العملية', '< 5 ث', 'من فتح الرابط حتى تأكيد الحضور'),
      ('دقة الموقع', '~10 م', 'عبر GPS عالي الدقة في الجهاز'),
      ('طبقات الحماية', '4', 'جهاز · موقع · QR · سجل'),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        final gap = 10.0;
        final itemWidth = wide
            ? (constraints.maxWidth - gap * 2) / 3
            : (constraints.maxWidth - gap) / 2;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final metric in metrics)
              SizedBox(
                width: wide ? itemWidth : itemWidth,
                child: _surfaceCard(
                  context,
                  padding: const EdgeInsets.all(15),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        metric.$1,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        metric.$2,
                        textDirection: TextDirection.ltr,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.onSurface,
                          fontSize: 26,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      Text(
                        metric.$3,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                          fontSize: 9,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }

  Widget _workflowCard(BuildContext context, double maxWidth) {
    final scheme = Theme.of(context).colorScheme;
    final columns = maxWidth >= 980 ? 6 : maxWidth >= 620 ? 3 : 2;
    return _surfaceCard(
      context,
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'FLOW · تسلسل التحقق',
            textDirection: TextDirection.ltr,
            style: TextStyle(
              color: scheme.onSurfaceVariant,
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: .7,
            ),
          ),
          const SizedBox(height: 12),
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: _workflow.length,
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: columns,
              crossAxisSpacing: 8,
              mainAxisSpacing: 8,
              mainAxisExtent: 76,
            ),
            itemBuilder: (context, index) => Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerHighest.withValues(alpha: .38),
                borderRadius: BorderRadius.circular(13),
                border: Border.all(
                  color: scheme.outlineVariant.withValues(alpha: .58),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'STEP ${('${index + 1}').padLeft(2, '0')}',
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                      color: scheme.primary,
                      fontSize: 9,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    _workflow[index],
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: scheme.onSurface,
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _surfaceCard(
    BuildContext context, {
    required Widget child,
    EdgeInsets padding = const EdgeInsets.all(16),
  }) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: scheme.surface.withValues(alpha: .94),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: scheme.outlineVariant.withValues(alpha: .70)),
        boxShadow: [
          BoxShadow(
            color: scheme.shadow.withValues(alpha: .07),
            blurRadius: 24,
            offset: const Offset(0, 9),
          ),
        ],
      ),
      child: child,
    );
  }
}
