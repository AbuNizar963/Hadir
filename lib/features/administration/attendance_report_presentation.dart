import 'package:flutter/material.dart';

const _statusLabels = <String, String>{
  'PRESENT': 'حاضر',
  'LATE': 'متأخر',
  'ABSENT': 'غياب',
  'LEAVE': 'إجازة',
  'PERMISSION': 'استئذان',
  'REST': 'راحة',
  'ESCAPED': 'هارب',
  'NOT_STARTED': 'لم يبدأ',
  'HOLIDAY': 'عطلة رسمية',
  'INVALID': 'غير صالح',
  'MISSING_CHECKOUT': 'انصراف معلق',
};

const _exceptionLabels = <String, String>{
  'MISSING_CHECKOUT': 'انصراف معلق',
  'CHECKOUT_WITHOUT_CHECKIN': 'انصراف دون حضور',
  'ABSENT_NO_APPROVED_REASON': 'غياب دون عذر معتمد',
  'LATE_ARRIVAL': 'تأخر في الحضور',
  'EARLY_LEAVE': 'انصراف مبكر',
  'OVERTIME': 'عمل إضافي',
};

String attendanceReportStatus(Map<String, dynamic> row) {
  final status = '${row['status'] ?? ''}'.trim().toUpperCase();
  final exceptionCode = '${row['exceptionCode'] ?? ''}'.trim().toUpperCase();
  if (status == 'OPEN' || exceptionCode == 'MISSING_CHECKOUT') {
    return 'MISSING_CHECKOUT';
  }
  return status;
}

String attendanceReportStatusLabel(Map<String, dynamic> row) {
  final status = attendanceReportStatus(row);
  return _statusLabels[status] ?? status;
}

String attendanceReportNote(Map<String, dynamic> row) {
  final status = '${row['status'] ?? ''}'.trim().toUpperCase();
  if (status == 'ESCAPED') return 'هرب من العمل';
  final code = '${row['exceptionCode'] ?? ''}'.trim().toUpperCase();
  if (code.isEmpty) return '—';
  return _exceptionLabels[code] ?? code;
}

String attendanceReportSourceLabel(dynamic value) {
  switch ('${value ?? ''}'.trim().toUpperCase()) {
    case 'AUTOMATIC_VIP':
      return 'تلقائي VIP';
    case 'AUTOMATIC':
      return 'تلقائي';
    case 'MANUAL_OWNER':
      return 'إداري';
    case 'MANUAL_EMPLOYEE':
      return 'الموظف';
    case 'MIXED':
      return 'مختلط';
    default:
      return 'غير محدد';
  }
}

String attendanceReportExceptionLabel(Map<String, dynamic> row) {
  final status = '${row['status'] ?? ''}'.trim().toUpperCase();
  if (status == 'ESCAPED') return 'هرب من العمل';
  final code = '${row['exceptionCode'] ?? ''}'.trim().toUpperCase();
  if (code.isEmpty) return '—';
  return _exceptionLabels[code] ?? code;
}

/// Uses the same semantic attendance palette as the web attendance reports.
/// Status colours are accents for labels and icons; card/table surfaces remain
/// controlled by the active light or dark theme.
Color attendanceReportStatusColor(
  BuildContext context,
  Map<String, dynamic> row,
) {
  final status = attendanceReportStatus(row);
  const palette = <String, Color>{
    'PRESENT': Color(0xFF166534),
    'CHECKOUT_ON_TIME': Color(0xFF1D4ED8),
    'SCHEDULED_CHECKOUT': Color(0xFF3730A3),
    'LATE': Color(0xFF92400E),
    'EARLY_LEAVE': Color(0xFF9A3412),
    'ABSENT': Color(0xFF991B1B),
    'MISSING_CHECKOUT': Color(0xFF991B1B),
    'LEAVE': Color(0xFF1E40AF),
    'PERMISSION': Color(0xFF075985),
    'ESCAPED': Color(0xFFB91C1C),
    'REST': Color(0xFF64748B),
    'NOT_STARTED': Color(0xFF64748B),
    'HOLIDAY': Color(0xFF6B21A8),
    'INVALID': Color(0xFF475569),
  };
  return palette[status] ?? Theme.of(context).colorScheme.onSurfaceVariant;
}
