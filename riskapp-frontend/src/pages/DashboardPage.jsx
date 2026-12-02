// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/DashboardPage.jsx — the personal dashboard, the landing page after sign-in.
// URL: /dashboard. Who: any signed-in user (plain ProtectedRoute in App.jsx).
// It shows a set of widgets chosen by the user's ACTIVE role (user.role, which
// changes when they switch role in Shell; the role switcher is not here).
// Nothing is edited on this page itself; each widget fetches its own data, and
// the API decides what each one may see. The only thing a user changes here is
// the widget layout, which DashboardGrid saves (getDashboardLayout /
// putDashboardLayout, GET/PUT on the user's dashboard layout).
// This page makes no API calls of its own.
// Built from: Shell, DashboardGrid (the draggable grid), the *Widget components
// listed in ROLE_WIDGETS, StubWidget (a placeholder), and the admin-only
// TwoFactorOffBanner and LogShippingBanner plus SignInNotice above the grid.
import { useAuth }              from '../context/AuthContext';
import { Shell }                from '../components/Shell';
import { RiskHeatmapWidget }    from '../components/RiskHeatmapWidget';
import { AnalystSignalsWidget } from '../components/AnalystSignalsWidget';
import { SiroCycleWidget }              from '../components/SiroCycleWidget';
import { SiroActionsWidget }            from '../components/SiroActionsWidget';
import { SiroImpactTablesWidget }       from '../components/SiroImpactTablesWidget';
import { ControlEffectivenessWidget }   from '../components/ControlEffectivenessWidget';
import { CisoCiaWidget }               from '../components/CisoCiaWidget';
import { AssetsWidget }                from '../components/AssetsWidget';
import { ServicesWidget }              from '../components/ServicesWidget';
import { SystemsWidget }               from '../components/SystemsWidget';
import { MyRisksWidget }               from '../components/MyRisksWidget';
import { AdminSetupWidget }            from '../components/AdminSetupWidget';
import { UserManagementWidget }        from '../components/UserManagementWidget';
import { ExceptionsWidget }            from '../components/ExceptionsWidget';
import { ExceptionBreachWidget }       from '../components/ExceptionBreachWidget';
import { VerificationStatsWidget }    from '../components/VerificationStatsWidget';
import { MyActionsWidget }            from '../components/MyActionsWidget';
import { SecretaryMeetingsWidget }       from '../components/SecretaryMeetingsWidget';
import { SecretaryAgendaPrepWidget }     from '../components/SecretaryAgendaPrepWidget';
import { SecretaryActionProgressWidget } from '../components/SecretaryActionProgressWidget';
import { SwgSummaryWidget }              from '../components/SwgSummaryWidget';
import { GoOperationalWidget }           from '../components/GoOperationalWidget';
import { DashboardGrid }                 from '../components/DashboardGrid';
import { TwoFactorOffBanner }            from '../components/TwoFactorOffBanner';
import { LogShippingBanner }             from '../components/LogShipping';
import { SignInNotice }                 from '../components/SignInNotice';
import styles from './DashboardPage.module.css';
import { HelpDot } from '../components/HelpDot';

// ── Stub widget ───────────────────────────────────────────────────────────────

// A placeholder card with a "COMING SOON" badge, for a widget not built yet.
// Props: title, description (the body text), helpKey (optional help dot),
// helpPlacement (where the help pop-up opens). No state.
function StubWidget({ title, description, helpKey, helpPlacement = 'bottom' }) {
  return (
    <div className={styles.widget}>
      <div className={styles.widgetHeader}>
        <span className={styles.widgetTitle}>{title}{helpKey && <HelpDot k={helpKey} placement={helpPlacement} />}</span>
        <span className={styles.widgetBadge}>COMING SOON</span>
      </div>
      <p className={styles.widgetBody}>{description}</p>
    </div>
  );
}

// ── Widget registry ───────────────────────────────────────────────────────────
// Replace StubWidget entries with real components as slices are built.

// Role key (as in user.role) → that role's widgets in their default order.
// Each element's key is the widget's identity in DashboardGrid: a user's saved
// layout is stored against these keys, so renaming one loses that widget's
// saved position. A key need only be unique within its role's list.
const ROLE_WIDGETS = {
  ciso: [
    <MyActionsWidget            key="my-actions" />,
    <CisoCiaWidget              key="cia" />,
    <VerificationStatsWidget    key="sap" />,
    <ExceptionBreachWidget      key="exception-breach" role="ciso" />,
    <ExceptionsWidget           key="exceptions" role="ciso" />,
    <SwgSummaryWidget           key="swg" />,
    <RiskHeatmapWidget          key="heatmap" />,
  ],
  risk_analyst: [
    <MyActionsWidget              key="my-actions" />,
    <AnalystSignalsWidget         key="signals" />,
    <VerificationStatsWidget      key="verification" />,
    <ExceptionsWidget             key="exceptions" role="risk_analyst" />,
    <SwgSummaryWidget             key="swg" />,
    <RiskHeatmapWidget            key="heatmap" />,
    <ControlEffectivenessWidget   key="controls" />,
  ],
  siro: [
    <MyActionsWidget          key="my-actions" />,
    <SiroCycleWidget          key="cycle"  />,
    <SiroActionsWidget        key="sap"    />,
    <SiroImpactTablesWidget   key="tables" />,
    <ExceptionBreachWidget    key="exception-breach" role="siro" />,
    <ExceptionsWidget         key="exceptions" role="siro" />,
    <SwgSummaryWidget         key="swg" />,
  ],
  information_asset_manager: [
    <MyActionsWidget   key="my-actions" />,
    <MyRisksWidget     key="my-risks" />,
    <AssetsWidget      key="assets" />,
    <ServicesWidget    key="services" />,
    <SystemsWidget     key="systems" />,
    <ExceptionsWidget  key="exceptions" role="information_asset_manager" />,
    <SwgSummaryWidget  key="swg" />,
  ],
  information_asset_owner: [
    <MyActionsWidget   key="my-actions" />,
    <MyRisksWidget     key="my-risks" />,
    <AssetsWidget      key="assets" />,
    <ServicesWidget    key="services" />,
    <SystemsWidget     key="systems" />,
    <ExceptionsWidget  key="exceptions" role="information_asset_owner" />,
    <SwgSummaryWidget  key="swg" />,
  ],
  meeting_secretary: [
    <MyActionsWidget                key="my-actions" />,
    <SecretaryMeetingsWidget        key="meetings"  />,
    <SecretaryAgendaPrepWidget      key="prep"      />,
    <SecretaryActionProgressWidget  key="progress"  />,
  ],
  security_consultant: [
    <MyActionsWidget key="my-actions" />,
    <GoOperationalWidget key="handover" />,
    <StubWidget key="controls" title="Control Set" helpKey="widget.control_set_stub"           description="Seed and manage the control library." />,
    <SwgSummaryWidget key="swg" />,
  ],
  security_architect: [
    <MyActionsWidget   key="my-actions" />,
    <SystemsWidget     key="systems" />,
    <SwgSummaryWidget  key="swg" />,
  ],
  admin: [
    <MyActionsWidget       key="my-actions" />,
    <AdminSetupWidget      key="setup" />,
    <UserManagementWidget  key="users" />,
    <SwgSummaryWidget      key="swg" />,
  ],
};

// The widgets for a role; a role missing from ROLE_WIDGETS (or no role yet)
// gets a single placeholder card.
function getWidgets(role) {
  return ROLE_WIDGETS[role] ?? [
    <StubWidget key="default" title="Dashboard" helpKey="widget.dashboard_stub" description="Your widgets will appear here." />,
  ];
}

// ── Role display label ────────────────────────────────────────────────────────

// The heading under the user's name: the role's display name (or the raw role
// key if it has none), followed by the user's department if they have one.
function roleLabel(role, user) {
  const labels = {
    ciso:                      'CISO',
    risk_analyst:              'Risk Analyst',
    siro:                      'SIRO',
    information_asset_manager: 'Information Asset Manager',
    information_asset_owner:   'Information Asset Owner',
    meeting_secretary:         'Meeting Secretary',
    security_consultant:       'Security Consultant',
    security_architect:        'Security Architect',
    admin:                     'Administrator',
  };
  const base = labels[role] ?? role;
  // Append department for any role that has one (IAO, IAM, dept-scoped analysts, etc.)
  if (user?.department_name) {
    return `${base} — ${user.department_name}`;
  }
  return base;
}

// ── Page ─────────────────────────────────────────────────────────────────────

// The page. No props, no state of its own: everything comes from the signed-in
// user in AuthContext. Re-renders with a new widget set when the active role changes.
export function DashboardPage() {
  const { user } = useAuth();

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <div className={styles.greeting}>
            <h1 className={styles.greetingName}>
              {user?.full_name ?? user?.email} <HelpDot k="dashboard.title" placement="bottom" />
            </h1>
            <span className={styles.greetingRole}>
              {roleLabel(user?.role, user)}
            </span>
          </div>
        </div>

        <SignInNotice />
        {/* Until two-factor sign-in is required (H-05, v187). */}
        {user?.role === 'admin' && <TwoFactorOffBanner />}
        {user?.role === 'admin' && <LogShippingBanner />}

        <DashboardGrid widgets={getWidgets(user?.role)} />
      </div>
    </Shell>
  );
}