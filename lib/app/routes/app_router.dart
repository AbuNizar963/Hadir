import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/api.dart';
import '../../core/hadir_time.dart';
import '../../core/session.dart';
import '../../features/authentication/authentication.dart';
import '../../features/administration/administration.dart';
import '../../features/administration/widgets/admin_mobile_shell.dart';
import '../../features/employee/employee.dart';
import '../../features/employee/pages/employee_verify_page.dart';
import '../../features/employee/widgets/employee_mobile_shell.dart';
import '../../features/app_info/app_update_page.dart';

final _session = HadirSession();
String? _validatedEmployeeToken;
String? _validatedAdminToken;
String? _validatedAdminRole;

typedef _TokenValidation = ({bool valid, String? role});

/// Validates the stored session with one backend request.
///
/// The returned role is reused by the admin route guard so startup does not
/// issue a second sequential /api/me request just to discover the same role.
Future<_TokenValidation> _validateToken(
  String token, {
  required String role,
}) async {
  try {
    final api = HadirApi(token: token);
    final data = await api.me();
    final user = data['user'] is Map
        ? Map<String, dynamic>.from(data['user'] as Map)
        : data;
    final actualRole = user['role']?.toString();

    final valid = role == 'admin'
        ? const {'owner', 'manager', 'supervisor'}.contains(actualRole)
        : actualRole == 'staff';

    if (valid) {
      try {
        final clock = await api.systemClock();
        HadirTime.configure(
          clock['timezone']!,
          serverNow: clock['serverNow'],
        );
      } catch (_) {
        // A timezone endpoint outage must not invalidate an otherwise valid session.
      }
    }

    return (valid: valid, role: valid ? actualRole : null);
  } on DioException catch (error) {
    final status = error.response?.statusCode;
    if (status == 401 || status == 403) {
      return (valid: false, role: null);
    }

    // Preserve the existing offline behavior: transient API failures must not
    // discard a session that was already stored on this device.
    return (valid: true, role: null);
  } catch (_) {
    // A non-authentication failure is transient, not proof of an invalid token.
    return (valid: true, role: null);
  }
}

Set<String>? _requiredAdminRoles(String location) {
  const ownerOnly = {'owner'};
  const managerAndOwner = {'owner', 'manager'};
  const managerSupervisorOwner = {'owner', 'manager', 'supervisor'};

  if (location == '/admin/roles' ||
      location == '/manager/attendance-policies' ||
      location == '/manager/workforce') {
    return ownerOnly;
  }
  if (location == '/admin/settings' || location == '/manager/settings') {
    return ownerOnly;
  }
  if (location == '/admin/operations') return managerAndOwner;

  if (location == '/admin/manage' ||
      location == '/manager/employees' ||
      location == '/manager/employees/transfer' ||
      location == '/admin/audit' ||
      location == '/manager/audit' ||
      location == '/manager/attendance-ledger') {
    return managerSupervisorOwner;
  }

  if (location == '/admin/reports' ||
      location == '/admin/reports/archive' ||
      location == '/manager/requests' ||
      location == '/manager/reports' ||
      location == '/manager/hr-reports' ||
      location == '/manager/report-archive' ||
      location == '/manager/daily-roster') {
    return managerAndOwner;
  }

  return null;
}

String? resolveAuthenticatedRedirect({
  required String location,
  String? employeeToken,
  String? adminToken,
}) {
  const authEntryLocations = {
    '/login',
    '/employee-login',
    '/admin-login',
    '/manager/login',
  };
  const publicLocations = {
    '/',
    '/weather',
    '/prayer',
    '/ai',
    '/app/about-update',
    ...authEntryLocations,
  };
  final hasEmployeeToken = employeeToken != null && employeeToken.isNotEmpty;
  final hasAdminToken = adminToken != null && adminToken.isNotEmpty;

  if (location == '/') {
    if (hasAdminToken) return '/admin';
    if (hasEmployeeToken) return '/home';
    return null;
  }

  if (publicLocations.contains(location)) return null;

  const adminPaths = {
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
    '/manager/attendance-policies',
    '/manager/attendance-ledger',
    '/manager/report-archive',
    '/manager/daily-roster',
    '/manager/settings',
    '/manager/employees/transfer',
  };

  if (!hasAdminToken && adminPaths.contains(location)) {
    return '/admin-login';
  }

  const employeePaths = {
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
  };
  final isEmployeeScan = location.startsWith('/employee/scan/');

  if (!hasEmployeeToken &&
      (employeePaths.contains(location) || isEmployeeScan)) {
    return '/login';
  }

  return null;
}

String? resolveAdminRoleRedirect({
  required String location,
  required String? role,
}) {
  final requiredRoles = _requiredAdminRoles(location);
  if (requiredRoles != null &&
      (role == null || !requiredRoles.contains(role))) {
    // Role-sensitive routes fail closed when the server could not verify the
    // stored token (for example, during an offline startup).
    return '/manager';
  }
  return null;
}

GoRouter buildAppRouter() => GoRouter(
      initialLocation: '/',
      redirect: (_, state) async {
        // Read both secure-storage keys concurrently and reuse this snapshot
        // throughout the guard instead of performing additional native reads.
        final tokens = await Future.wait<String?>([
          _session.token(),
          _session.adminToken(),
        ]);
        var employeeToken = tokens[0];
        var adminToken = tokens[1];
        final location = state.matchedLocation;

        if (employeeToken == null || employeeToken.isEmpty) {
          _validatedEmployeeToken = null;
        }
        if (adminToken == null || adminToken.isEmpty) {
          _validatedAdminToken = null;
          _validatedAdminRole = null;
        }

        if (employeeToken != null &&
            employeeToken.isNotEmpty &&
            employeeToken != _validatedEmployeeToken) {
          final validation = await _validateToken(
            employeeToken,
            role: 'employee',
          );
          if (!validation.valid) {
            _validatedEmployeeToken = null;
            await _session.clearEmployee();
            employeeToken = null;
            return resolveAuthenticatedRedirect(
              location: location,
              adminToken: adminToken,
            );
          }
          _validatedEmployeeToken = employeeToken;
        }

        if (adminToken != null &&
            adminToken.isNotEmpty &&
            adminToken != _validatedAdminToken) {
          final validation = await _validateToken(
            adminToken,
            role: 'admin',
          );
          if (!validation.valid) {
            _validatedAdminToken = null;
            _validatedAdminRole = null;
            await _session.clearAdmin();
            adminToken = null;
            return resolveAuthenticatedRedirect(
              location: location,
              employeeToken: employeeToken,
            );
          }

          _validatedAdminToken = adminToken;
          _validatedAdminRole = validation.role;
        }

        final roleRedirect = resolveAdminRoleRedirect(
          location: location,
          role: _validatedAdminRole,
        );
        if (roleRedirect != null) return roleRedirect;

        return resolveAuthenticatedRedirect(
          location: location,
          employeeToken: employeeToken,
          adminToken: adminToken,
        );
      },
      errorBuilder: (_, __) => const _NotFoundPage(),
      routes: [
        GoRoute(
          path: '/',
          builder: (_, __) => const LandingPage(),
        ),
        GoRoute(
          path: '/app/about-update',
          builder: (_, __) => const SwipeBackPage(
            child: AppUpdatePage(),
          ),
        ),
        GoRoute(
          path: '/login',
          builder: (_, __) => const EmployeeLoginPage(),
        ),
        GoRoute(
          path: '/employee-login',
          builder: (_, __) => const EmployeeLoginPage(),
        ),
        GoRoute(
          path: '/admin-login',
          builder: (_, __) => const AdminLoginPage(),
        ),
        GoRoute(
          path: '/manager/login',
          builder: (_, __) => const AdminLoginPage(),
        ),
        GoRoute(
          path: '/admin',
          builder: (_, __) => const SwipeBackPage(
            child: AdminMobileHomePage(),
          ),
        ),
        GoRoute(
          path: '/admin/roles',
          builder: (_, __) => const SwipeBackPage(
            child: AdminMobileHomePage(),
          ),
        ),
        GoRoute(
          path: '/admin/manage',
          builder: (_, __) => const SwipeBackPage(
            child: AdminManagementPage(),
          ),
        ),
        GoRoute(
          path: '/admin/operations',
          builder: (_, __) => const SwipeBackPage(
            child: AdminOperationsPage(),
          ),
        ),
        GoRoute(
          path: '/admin/reports',
          builder: (_, __) => const SwipeBackPage(
            child: AdminReportsPage(),
          ),
        ),
        GoRoute(
          path: '/admin/reports/archive',
          builder: (_, __) => const SwipeBackPage(
            child: AdminReportArchivePage(),
          ),
        ),
        GoRoute(
          path: '/admin/audit',
          builder: (_, __) => const SwipeBackPage(
            child: AdminAuditPage(),
          ),
        ),
        GoRoute(
          path: '/admin/settings',
          builder: (_, __) => const SwipeBackPage(
            child: AdminMobileSettingsPage(),
          ),
        ),
        GoRoute(
          path: '/manager',
          builder: (_, __) => const SwipeBackPage(
            child: AdminMobileHomePage(),
          ),
        ),
        GoRoute(
          path: '/manager-home',
          redirect: (_, __) => '/manager',
        ),
        GoRoute(
          path: '/manager/employees',
          builder: (_, __) => const SwipeBackPage(
            child: AdminManagementPage(),
          ),
        ),
        GoRoute(
          path: '/manager/employees/transfer',
          builder: (_, __) => const SwipeBackPage(
            child: EmployeeTransferPage(),
          ),
        ),
        GoRoute(
          path: '/manager/workforce',
          builder: (_, __) => const SwipeBackPage(
            child: ManagerWorkforcePage(),
          ),
        ),
        GoRoute(
          path: '/manager/requests',
          builder: (_, __) => const SwipeBackPage(
            child: ManagerRequestsPage(),
          ),
        ),
        GoRoute(
          path: '/manager/audit',
          builder: (_, __) => const SwipeBackPage(
            child: AdminAuditPage(),
          ),
        ),
        GoRoute(
          path: '/manager/reports',
          builder: (_, __) => const SwipeBackPage(
            child: AdminReportsPage(),
          ),
        ),
        GoRoute(
          path: '/manager/attendance-policies',
          builder: (_, __) => const SwipeBackPage(
            child: AdminAttendancePoliciesPage(),
          ),
        ),
        GoRoute(
          path: '/manager/hr-reports',
          builder: (_, __) => const SwipeBackPage(
            child: AdminHrReportsPage(),
          ),
        ),
        GoRoute(
          path: '/manager/attendance-ledger',
          builder: (_, __) => const SwipeBackPage(
            child: EnterpriseAttendancePage(),
          ),
        ),
        GoRoute(
          path: '/manager/daily-roster',
          builder: (_, __) => const SwipeBackPage(
            child: AdminDailyRosterPage(),
          ),
        ),
        GoRoute(
          path: '/manager/report-archive',
          builder: (_, __) => const SwipeBackPage(
            child: AdminReportArchivePage(),
          ),
        ),
        GoRoute(
          path: '/manager/settings',
          builder: (_, __) => const SwipeBackPage(
            child: AdminMobileSettingsPage(),
          ),
        ),
        GoRoute(
          path: '/home',
          builder: (_, __) => const SwipeBackPage(
            child: HadirWorkspacePage(),
          ),
        ),
        GoRoute(
          path: '/employee/verify/:employeeId',
          builder: (_, state) => EmployeeVerifyPage(
            employeeId: state.pathParameters['employeeId'] ?? '',
          ),
        ),
        GoRoute(
          path: '/employee',
          builder: (_, __) => const SwipeBackPage(
            child: HadirWorkspacePage(),
          ),
        ),
        GoRoute(
          path: '/center',
          builder: (_, __) => const SwipeBackPage(
            child: EmployeeCenterPage(),
          ),
        ),
        GoRoute(
          path: '/employee/center',
          builder: (_, __) => const SwipeBackPage(
            child: EmployeeCenterPage(),
          ),
        ),
        GoRoute(
          path: '/employee/premium',
          redirect: (_, __) => '/employee/center',
        ),
        GoRoute(
          path: '/attendance',
          builder: (_, state) => SwipeBackPage(
            child: AttendancePage(
              type: state.uri.queryParameters['type'] ?? 'check-in',
            ),
          ),
        ),
        GoRoute(
          path: '/employee/scan/:type',
          builder: (_, state) => SwipeBackPage(
            child: AttendancePage(
              type: state.pathParameters['type'] ?? 'check-in',
            ),
          ),
        ),
        GoRoute(
          path: '/history',
          builder: (_, __) => const SwipeBackPage(
            child: AttendanceHistoryPage(),
          ),
        ),
        GoRoute(
          path: '/employee/history',
          builder: (_, __) => const SwipeBackPage(
            child: AttendanceHistoryPage(),
          ),
        ),
        GoRoute(
          path: '/insights',
          builder: (_, __) => const SwipeBackPage(
            child: AttendanceInsightsPage(),
          ),
        ),
        GoRoute(
          path: '/requests',
          builder: (_, __) => const SwipeBackPage(
            child: RequestsPage(),
          ),
        ),
        GoRoute(
          path: '/notifications',
          builder: (_, __) => const SwipeBackPage(
            child: NotificationsPage(),
          ),
        ),
        GoRoute(
          path: '/employee/notifications',
          builder: (_, __) => const SwipeBackPage(
            child: NotificationsPage(),
          ),
        ),
        GoRoute(
          path: '/profile',
          builder: (_, __) => const SwipeBackPage(
            child: ProfilePage(),
          ),
        ),
        GoRoute(
          path: '/employee/profile',
          builder: (_, __) => const SwipeBackPage(
            child: ProfilePage(),
          ),
        ),
        GoRoute(
          path: '/services',
          builder: (_, __) => const SwipeBackPage(
            child: ServicesPage(),
          ),
        ),
        GoRoute(
          path: '/weather',
          builder: (_, __) => const ServicesPage(initialTab: 0),
        ),
        GoRoute(
          path: '/prayer',
          builder: (_, __) => const ServicesPage(initialTab: 1),
        ),
        GoRoute(
          path: '/ai',
          builder: (_, __) => const AIAssistantPage(),
        ),
      ],
    );

class SwipeBackPage extends StatefulWidget {
  const SwipeBackPage({super.key, required this.child});

  final Widget child;

  @override
  State<SwipeBackPage> createState() => _SwipeBackPageState();
}

class _SwipeBackPageState extends State<SwipeBackPage> {
  static const _edgeWidth = 32.0;
  static const _triggerDistance = 90.0;
  bool _tracking = false;
  bool _fromLeft = true;
  double _dragDistance = 0;

  void _start(DragStartDetails details) {
    if (!context.canPop()) return;

    final width = MediaQuery.sizeOf(context).width;
    final x = details.globalPosition.dx;

    if (x <= _edgeWidth) {
      _tracking = true;
      _fromLeft = true;
      _dragDistance = 0;
    } else if (x >= width - _edgeWidth) {
      _tracking = true;
      _fromLeft = false;
      _dragDistance = 0;
    }
  }

  void _update(DragUpdateDetails details) {
    if (!_tracking) return;

    final delta = details.primaryDelta ?? 0;
    _dragDistance += _fromLeft ? delta : -delta;

    if (_dragDistance < 0) {
      _dragDistance = 0;
    }
  }

  void _end(DragEndDetails details) {
    if (!_tracking) return;

    final velocity = details.primaryVelocity ?? 0;
    final effectiveVelocity = _fromLeft ? velocity : -velocity;
    final shouldPop =
        _dragDistance >= _triggerDistance || effectiveVelocity > 700;

    _tracking = false;
    _dragDistance = 0;

    if (shouldPop && mounted && context.canPop()) {
      context.pop();
    }
  }

  void _cancel() {
    _tracking = false;
    _dragDistance = 0;
  }

  @override
  Widget build(BuildContext context) {
    final path = GoRouterState.of(context).uri.path;
    final isAdminArea = path == '/admin' ||
        path.startsWith('/admin/') ||
        path == '/manager' ||
        path.startsWith('/manager/');
    final isEmployeeArea = path == '/home' ||
        path == '/employee' ||
        path == '/center' ||
        path == '/employee/center' ||
        path == '/employee/premium' ||
        path == '/attendance' ||
        path == '/history' ||
        path == '/employee/history' ||
        path == '/insights' ||
        path == '/requests' ||
        path == '/notifications' ||
        path == '/employee/notifications' ||
        path == '/profile' ||
        path == '/employee/profile' ||
        path == '/services' ||
        path.startsWith('/employee/scan/');

    final content = isAdminArea
        ? AdminMobileShell(child: widget.child)
        : isEmployeeArea
            ? EmployeeMobileShell(child: widget.child)
            : widget.child;

    return GestureDetector(
      behavior: HitTestBehavior.translucent,
      onHorizontalDragStart: _start,
      onHorizontalDragUpdate: _update,
      onHorizontalDragEnd: _end,
      onHorizontalDragCancel: _cancel,
      child: content,
    );
  }
}

class _NotFoundPage extends StatelessWidget {
  const _NotFoundPage();

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      body: Directionality(
        textDirection: TextDirection.rtl,
        child: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Container(
                constraints: const BoxConstraints(maxWidth: 420),
                padding: const EdgeInsets.all(30),
                decoration: BoxDecoration(
                  color: colors.surface,
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: colors.outlineVariant),
                  boxShadow: [
                    BoxShadow(
                      color: colors.shadow.withValues(alpha: .08),
                      blurRadius: 24,
                      offset: const Offset(0, 10),
                    ),
                  ],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      Icons.error_outline_rounded,
                      color: colors.primary,
                      size: 40,
                    ),
                    const SizedBox(height: 12),
                    Text(
                      'الصفحة غير موجودة',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: colors.onSurface,
                        fontSize: 27,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 18),
                    FilledButton.icon(
                      onPressed: () => context.go('/'),
                      icon: const Icon(Icons.home_rounded),
                      label: const Text('العودة للرئيسية'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class LoginEntryPage extends StatelessWidget {
  const LoginEntryPage({super.key});

  @override
  Widget build(BuildContext context) => const EmployeeLoginPage();
}
