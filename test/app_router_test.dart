import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:hadir/app/routes/app_router.dart';
import 'package:hadir/features/administration/widgets/admin_mobile_shell.dart';

void main() {
  group('resolveAuthenticatedRedirect', () {
    test('opens employee login directly at /login when signed out', () {
      expect(
        resolveAuthenticatedRedirect(location: '/login'),
        isNull,
      );
    });

    test('redirects the root to employee home for an employee session', () {
      expect(
        resolveAuthenticatedRedirect(
          location: '/',
          employeeToken: 'employee-token',
        ),
        '/home',
      );
    });

    test('redirects the root to admin home for an admin session', () {
      expect(
        resolveAuthenticatedRedirect(
          location: '/',
          adminToken: 'admin-token',
        ),
        '/admin',
      );
    });

    test('keeps web public service routes reachable without a session', () {
      for (final location in ['/weather', '/prayer', '/ai']) {
        expect(
          resolveAuthenticatedRedirect(location: location),
          isNull,
          reason: location,
        );
      }
    });

    test('keeps public employee verification reachable without a session', () {
      expect(resolveAuthenticatedRedirect(location: '/employee/verify/employee-123'), isNull);
    });

    test('protects employee routes', () {
      expect(
        resolveAuthenticatedRedirect(location: '/employee/history'),
        '/login',
      );
      expect(
        resolveAuthenticatedRedirect(location: '/employee/scan/check-in'),
        '/login',
      );
    });

    test('protects admin routes', () {
      expect(
        resolveAuthenticatedRedirect(location: '/manager/reports'),
        '/admin-login',
      );
    });

    test('does not turn an unknown route into the landing page', () {
      expect(
        resolveAuthenticatedRedirect(location: '/this-route-does-not-exist'),
        isNull,
      );
    });
  });

  test('admin mobile navigation exposes the attendance ledger as its own destination', () {
    expect(adminMobileNavigationPaths[6], '/manager/hr-reports');
    expect(adminMobileNavigationPaths[7], '/manager/attendance-policies');
    expect(adminMobileNavigationIndexForLocation('/manager/hr-reports'), 6);
    expect(adminMobileNavigationIndexForLocation('/manager/attendance-policies'), 7);
    expect(adminMobileNavigationIndexForLocation('/manager/attendance-ledger'), 8);
    expect(adminMobileNavigationIndexForLocation('/manager/report-archive'), 9);
    expect(adminMobileNavigationIndexForLocation('/manager/daily-roster'), 10);
    expect(adminMobileNavigationIndexForLocation('/manager/settings'), 11);

    final router = buildAppRouter();
    final paths = router.configuration.routes
        .whereType<GoRoute>()
        .map((route) => route.path)
        .toSet();

    for (final target in adminMobileNavigationPaths) {
      expect(paths, contains(target), reason: 'Missing admin navigation route: $target');
    }
  });

  test('all primary mobile navigation destinations are registered routes', () {
    final router = buildAppRouter();
    final paths = router.configuration.routes
        .whereType<GoRoute>()
        .map((route) => route.path)
        .toSet();

    const navigationTargets = [
      '/app/about-update',
      '/login',
      '/employee-login',
      '/admin-login',
      '/manager/login',
      '/admin',
      '/admin/roles',
      '/admin/manage',
      '/admin/operations',
      '/admin/reports',
      '/admin/reports/archive',
      '/admin/audit',
      '/admin/settings',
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
      '/employee',
      '/employee/verify/:employeeId',
      '/employee/center',
      '/employee/history',
      '/employee/profile',
      '/employee/notifications',
      '/attendance',
      '/requests',
      '/notifications',
      '/weather',
      '/prayer',
      '/ai',
    ];

    for (final target in navigationTargets) {
      expect(paths, contains(target), reason: 'Missing route: $target');
    }
  });

  test('every protected route alias redirects signed-out users to the correct login', () {
    const adminTargets = [
      '/admin',
      '/admin/roles',
      '/admin/manage',
      '/admin/operations',
      '/admin/reports',
      '/admin/reports/archive',
      '/admin/audit',
      '/admin/settings',
      '/manager',
      '/manager-home',
      '/manager/employees',
      '/manager/workforce',
      '/manager/requests',
      '/manager/audit',
      '/manager/reports',
      '/manager/hr-reports',
      '/manager/attendance-ledger',
      '/manager/report-archive',
      '/manager/settings',
      '/manager/employees/transfer',
    ];
    const employeeTargets = [
      '/home',
      '/employee',
      '/center',
      '/employee/center',
      '/employee/premium',
      '/attendance',
      '/history',
      '/employee/history',
      '/insights',
      '/requests',
      '/notifications',
      '/employee/notifications',
      '/profile',
      '/employee/profile',
      '/services',
      '/employee/scan/:type',
    ];

    for (final target in adminTargets) {
      expect(
        resolveAuthenticatedRedirect(location: target),
        '/admin-login',
        reason: 'Unprotected admin route: $target',
      );
    }
    for (final target in employeeTargets) {
      expect(
        resolveAuthenticatedRedirect(location: target),
        '/login',
        reason: 'Unprotected employee route: $target',
      );
    }
  });

  test('role-restricted admin routes fail closed when the role cannot be verified', () {
    expect(
      resolveAdminRoleRedirect(location: '/admin/settings', role: null),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/reports', role: null),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/daily-roster', role: null),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/hr-reports', role: null),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/attendance-policies', role: null),
      '/manager',
    );
  });

  test('role-restricted admin routes redirect roles outside their scope', () {
    expect(
      resolveAdminRoleRedirect(location: '/admin/settings', role: 'manager'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/reports', role: 'supervisor'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/daily-roster', role: 'supervisor'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/daily-roster', role: 'manager'),
      isNull,
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/hr-reports', role: 'supervisor'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/attendance-policies', role: 'manager'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/admin/settings', role: 'owner'),
      isNull,
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/employees/transfer', role: 'supervisor'),
      isNull,
    );
  });

  test('workforce controls are owner-only, matching the web navigation', () {
    expect(
      resolveAdminRoleRedirect(location: '/manager/workforce', role: 'manager'),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(
        location: '/manager/workforce',
        role: 'supervisor',
      ),
      '/manager',
    );
    expect(
      resolveAdminRoleRedirect(location: '/manager/workforce', role: 'owner'),
      isNull,
    );
  });

  test('routes premium to the employee center', () {
    final router = buildAppRouter();
    final premiumRoute = router.configuration.routes
        .whereType<GoRoute>()
        .firstWhere((route) => route.path == '/employee/premium');

    expect(premiumRoute.redirect, isNotNull);
  });
}
