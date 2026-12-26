import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/api.dart';

class EmployeeVerifyPage extends StatefulWidget {
  const EmployeeVerifyPage({required this.employeeId, super.key});

  final String employeeId;

  @override
  State<EmployeeVerifyPage> createState() => _EmployeeVerifyPageState();
}

class _EmployeeVerifyPageState extends State<EmployeeVerifyPage> {
  late Future<Map<String, dynamic>> _verification;

  @override
  void initState() {
    super.initState();
    _verification = _verify();
  }

  Future<Map<String, dynamic>> _verify() {
    if (widget.employeeId.trim().isEmpty) {
      return Future.error(FormatException('رابط التحقق غير مكتمل.'));
    }
    return HadirApi().publicEmployeeVerification(widget.employeeId);
  }

  @override
  void didUpdateWidget(covariant EmployeeVerifyPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.employeeId != widget.employeeId) {
      _verification = _verify();
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        body: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: FutureBuilder<Map<String, dynamic>>(
                    future: _verification,
                    builder: (context, snapshot) {
                      if (snapshot.connectionState == ConnectionState.waiting) {
                        return const Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.business_rounded, size: 42),
                            SizedBox(height: 12),
                            Text('حاضر · التحقق من بطاقة الموظف'),
                            SizedBox(height: 24),
                            CircularProgressIndicator(),
                            SizedBox(height: 12),
                            Text('جارٍ التحقق من البطاقة…'),
                          ],
                        );
                      }
                      if (snapshot.hasError) {
                        final message = snapshot.error is FormatException
                            ? snapshot.error.toString().replaceFirst(
                                'FormatException: ',
                                '',
                              )
                            : 'تعذر الاتصال بخدمة التحقق. حاول مرة أخرى لاحقًا.';
                        return _failure(message, colors);
                      }
                      final data = snapshot.data ?? <String, dynamic>{};
                      final employee = data['employee'];
                      if (data['verified'] != true || employee is! Map) {
                        return _failure(
                          'تعذر العثور على سجل موظف مطابق لهذا الرمز.',
                          colors,
                        );
                      }
                      final row = Map<String, dynamic>.from(employee);
                      final active = row['status'] == 'active';
                      return Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.business_rounded, size: 34),
                              SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text('حاضر · التحقق من بطاقة الموظف'),
                                    Text(
                                      'بطاقة الموظف الرقمية',
                                      style: TextStyle(
                                        fontSize: 20,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 24),
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: colors.primaryContainer,
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: const Row(
                              children: [
                                Icon(Icons.verified_rounded),
                                SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    'تم العثور على سجل الموظف',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const Padding(
                            padding: EdgeInsets.only(top: 8),
                            child: Text(
                              'البيانات التالية مطابقة لسجل حاضر الحالي.',
                              style: TextStyle(fontSize: 12),
                            ),
                          ),
                          const SizedBox(height: 18),
                          Text(
                            'اسم الموظف',
                            style: TextStyle(
                              color: colors.onSurfaceVariant,
                              fontSize: 12,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            row['name']?.toString() ?? '—',
                            style: const TextStyle(
                              fontSize: 24,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          const SizedBox(height: 18),
                          Row(
                            children: [
                              Expanded(
                                child: _detail(
                                  'الرقم الوظيفي',
                                  row['jobNumber']?.toString() ?? '—',
                                  colors,
                                ),
                              ),
                              Expanded(
                                child: _detail(
                                  'حالة الحساب',
                                  active ? 'نشط' : 'غير نشط',
                                  colors,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 24),
                          OutlinedButton(
                            onPressed: () => context.go('/'),
                            child: const Text('العودة إلى حاضر'),
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _detail(String label, String value, ColorScheme colors) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        label,
        style: TextStyle(color: colors.onSurfaceVariant, fontSize: 12),
      ),
      const SizedBox(height: 4),
      Text(value, style: const TextStyle(fontWeight: FontWeight.w800)),
    ],
  );

  Widget _failure(String message, ColorScheme colors) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(Icons.error_outline_rounded, color: colors.error, size: 42),
      const SizedBox(height: 12),
      const Text(
        'لم يكتمل التحقق',
        style: TextStyle(fontWeight: FontWeight.w900, fontSize: 20),
      ),
      const SizedBox(height: 8),
      Text(message, textAlign: TextAlign.center),
      const SizedBox(height: 20),
      OutlinedButton(
        onPressed: () => setState(() {
          _verification = _verify();
        }),
        child: const Text('إعادة المحاولة'),
      ),
    ],
  );
}
