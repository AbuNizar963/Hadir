import 'package:flutter_test/flutter_test.dart';
import 'package:hadir/services/notifications_service.dart';

void main() {
  group('HadirNotification API contract', () {
    test('parses scheduled attendance reminders returned by the API', () {
      final notification = HadirNotification.fromJson({
        'id': 'notification-shift-1',
        'title': 'تذكير بموعد الدوام',
        'body': 'يبدأ دوامك في 09:20.',
        'type': 'shift_reminder',
        'readAt': null,
        'createdAt': '2026-12-18T09:00:00.000Z',
      });

      expect(notification.id, 'notification-shift-1');
      expect(notification.title, 'تذكير بموعد الدوام');
      expect(notification.body, 'يبدأ دوامك في 09:20.');
      expect(notification.createdAt, DateTime.parse('2026-12-18T09:00:00.000Z'));
      expect(notification.read, isFalse);
    });

    test('accepts the API message fallback and camel-case read timestamp', () {
      final notification = HadirNotification.fromJson({
        'id': 'notification-absence-1',
        'title': 'غياب موظف',
        'message': 'لم يُسجل حضور الموظف للمناوبة المجدولة.',
        'type': 'employee_absence',
        'readAt': '2026-12-18T09:05:00.000Z',
        'createdAt': '2026-12-18T09:00:00.000Z',
      });

      expect(notification.body, 'لم يُسجل حضور الموظف للمناوبة المجدولة.');
      expect(notification.read, isTrue);
    });
  });
}
