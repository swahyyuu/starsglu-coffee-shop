import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Circle,
  KeyRound,
  MailCheck,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  formatWibDateTime,
  validatePasswordStrength,
  type DeleteStaffResponse,
  type StaffAuditLogDto,
  type StaffRole,
  type StaffUserDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';
import { StaffOnboardingModal } from './StaffOnboardingModal';

export function AdminStaffPage() {
  const { user, logout } = useAuth();
  const [staffList, setStaffList] = useState<StaffUserDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<StaffAuditLogDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [pendingOtpStaff, setPendingOtpStaff] = useState<StaffUserDto | null>(null);

  const [resetTarget, setResetTarget] = useState<StaffUserDto | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetRetype, setResetRetype] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Item #4 & #23: Delete Staff account with confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<StaffUserDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Batch 2.5G Item #1: Reset 2FA confirmation modal
  const [reset2faTarget, setReset2faTarget] = useState<StaffUserDto | null>(null);
  const [resetting2fa, setResetting2fa] = useState(false);
  const [reset2faError, setReset2faError] = useState<string | null>(null);

  const loadStaffAndLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [staffRes, logsRes] = await Promise.all([
        apiFetch<StaffUserDto[]>('/api/v1/admin/staff'),
        apiFetch<StaffAuditLogDto[]>('/api/v1/admin/staff/audit'),
      ]);
      setStaffList(staffRes);
      setAuditLogs(logsRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaffAndLogs();
  }, [loadStaffAndLogs]);

  const handleToggleStatus = async (staff: StaffUserDto) => {
    setError(null);
    const nextStatus = staff.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE';
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${staff.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadStaffAndLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change staff status.');
    }
  };

  const handleRoleChange = async (staff: StaffUserDto, nextRole: StaffRole) => {
    setError(null);
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${staff.id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      await loadStaffAndLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update staff role.');
    }
  };

  const resetStrength = validatePasswordStrength(resetPassword);
  const resetMatches = resetPassword.length > 0 && resetPassword === resetRetype;

  const handleCloseResetModal = useCallback(() => {
    setResetTarget(null);
    setResetError(null);
  }, []);

  const handleConfirmDeleteStaff = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch<DeleteStaffResponse>(`/api/v1/admin/staff/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      await loadStaffAndLogs();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete staff account.');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmReset2fa = async () => {
    if (!reset2faTarget) return;
    setResetting2fa(true);
    setReset2faError(null);
    const targetId = reset2faTarget.id;
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${targetId}/reset-2fa`, {
        method: 'POST',
      });
      setReset2faTarget(null);
      if (targetId === user?.id) {
        await logout();
        return;
      }
      await loadStaffAndLogs();
    } catch (err) {
      setReset2faError(err instanceof Error ? err.message : 'Unable to reset 2FA.');
    } finally {
      setResetting2fa(false);
    }
  };

  const handleResetPasswordSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!resetTarget) return;
    setResetError(null);

    if (!resetStrength.valid) {
      setResetError('New password must satisfy all 5 complexity requirements.');
      return;
    }
    if (!resetMatches) {
      setResetError('Passwords do not match.');
      return;
    }

    setResetting(true);
    try {
      await apiFetch(`/api/v1/admin/staff/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({
          password: resetPassword,
          retype_password: resetRetype,
        }),
      });
      await loadStaffAndLogs();
      setResetTarget(null);
      setResetPassword('');
      setResetRetype('');
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <AdminShell
      pageTitle="Staff & Email-OTP Onboarding"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
          onClick={() => {
            setPendingOtpStaff(null);
            setOnboardingOpen(true);
          }}
        >
          Add Staff
        </Button>
      }
    >
      <div className="space-y-6">
        {error ? <ErrorBanner message={error} onRetry={() => void loadStaffAndLogs()} /> : null}

        {/* Staff Directory Table */}
        <section className="rounded-lg bg-surface border border-border-subtle overflow-hidden">
          <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-text-primary">
                Staff Accounts (3-Tier RBAC)
              </h2>
              <p className="text-xs text-text-secondary">
                DEVELOPER, ADMIN, and CASHIER roles. ADMIN cannot edit or deactivate DEVELOPER accounts; deactivation revokes active Redis sessions immediately.
              </p>
            </div>
            <UserPlus className="w-4 h-4 text-text-muted" aria-hidden="true" />
          </div>

          {loading ? (
            <Skeleton variant="table-row" count={4} />
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                    <th scope="col" className="py-3 px-4">
                      Staff Member
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Contact
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Role
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Status
                    </th>
                    <th scope="col" className="py-3 px-4">
                      2FA
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Created (WIB)
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-sm">
                  {staffList.map((staff) => {
                    const isSelf = staff.id === user?.id;
                    const isProtectedDeveloper =
                      staff.role === 'DEVELOPER' && user?.role !== 'DEVELOPER';
                    return (
                      <tr
                        key={staff.id}
                        data-testid={`staff-row-${staff.username}`}
                        className="h-[60px] hover:bg-surface-subtle/35"
                      >
                        <td className="py-3 px-4">
                          <p className="font-semibold text-text-primary">
                            {staff.full_name}
                            {isSelf ? (
                              <span className="ml-2 rounded-full bg-vivid-cyan-100 px-2 py-0.5 text-[11px] font-semibold text-accent-text">
                                You
                              </span>
                            ) : null}
                            {isProtectedDeveloper ? (
                              <span className="ml-2 rounded-full bg-surface-subtle border border-border-subtle px-2 py-0.5 text-[11px] font-semibold text-text-secondary">
                                Protected
                              </span>
                            ) : null}
                          </p>
                          <p className="font-mono text-xs text-text-muted">@{staff.username}</p>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <p className="text-text-primary">{staff.email}</p>
                          <p className="text-text-muted tabular-nums">{staff.phone_number}</p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <select
                            aria-label={`Role for ${staff.username}`}
                            disabled={isSelf || isProtectedDeveloper}
                            title={
                              isProtectedDeveloper
                                ? 'Only DEVELOPER accounts can modify DEVELOPER accounts'
                                : undefined
                            }
                            value={staff.role}
                            onChange={(e) =>
                              void handleRoleChange(staff, e.target.value as StaffRole)
                            }
                            className="h-[34px] px-2.5 rounded-sm border border-border-strong bg-surface text-xs font-semibold text-text-primary disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {user?.role === 'DEVELOPER' || staff.role === 'DEVELOPER' ? (
                              <option value="DEVELOPER">DEVELOPER</option>
                            ) : null}
                            <option value="ADMIN">ADMIN</option>
                            <option value="CASHIER">CASHIER</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <StatusPill status={staff.status} />
                        </td>
                        <td
                          data-testid={`staff-2fa-status-${staff.username}`}
                          className="py-3 px-4 whitespace-nowrap"
                        >
                          <StatusPill status={staff.totp_enabled ? '2FA_ACTIVE' : '2FA_PENDING'} />
                        </td>
                        <td className="py-3 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                          {formatWibDateTime(staff.created_at)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {staff.status === 'PENDING_EMAIL_VERIFICATION' ? (
                              <Button
                                variant="highlight"
                                size="sm"
                                disabled={isProtectedDeveloper}
                                onClick={() => {
                                  setPendingOtpStaff(staff);
                                  setOnboardingOpen(true);
                                }}
                              >
                                <MailCheck className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                                Verify OTP
                              </Button>
                            ) : null}

                            <Button
                              data-testid={`staff-reset-2fa-${staff.username}`}
                              variant="secondary"
                              size="sm"
                              disabled={isProtectedDeveloper || !staff.totp_enabled}
                              title={
                                isProtectedDeveloper
                                  ? 'Only DEVELOPER accounts can reset DEVELOPER 2FA'
                                  : !staff.totp_enabled
                                    ? '2FA is already pending setup'
                                    : `Reset Google Authenticator 2FA for @${staff.username}`
                              }
                              leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                              onClick={() => {
                                setReset2faTarget(staff);
                                setReset2faError(null);
                              }}
                            >
                              Reset 2FA
                            </Button>

                            <Button
                              data-testid={`staff-reset-password-${staff.username}`}
                              variant="secondary"
                              size="sm"
                              disabled={isProtectedDeveloper}
                              title={
                                isProtectedDeveloper
                                  ? 'Only DEVELOPER accounts can reset DEVELOPER passwords'
                                  : undefined
                              }
                              leftIcon={<KeyRound className="w-3.5 h-3.5" aria-hidden="true" />}
                              onClick={() => {
                                setResetTarget(staff);
                                setResetPassword('');
                                setResetRetype('');
                                setResetError(null);
                              }}
                            >
                              Reset Password
                            </Button>

                            {staff.status !== 'PENDING_EMAIL_VERIFICATION' ? (
                              <Button
                                data-testid={`staff-toggle-status-${staff.username}`}
                                variant={staff.status === 'ACTIVE' ? 'destructive' : 'secondary'}
                                size="sm"
                                disabled={isSelf || isProtectedDeveloper}
                                title={
                                  isSelf
                                    ? 'You cannot deactivate your own active account'
                                    : isProtectedDeveloper
                                      ? 'Only DEVELOPER accounts can deactivate DEVELOPER accounts'
                                      : undefined
                                }
                                onClick={() => void handleToggleStatus(staff)}
                              >
                                {staff.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                              </Button>
                            ) : null}

                            <Button
                              data-testid={`staff-delete-${staff.username}`}
                              variant="ghost"
                              size="sm"
                              disabled={isSelf || isProtectedDeveloper}
                              aria-label={`Delete staff ${staff.username}`}
                              title={
                                isSelf
                                  ? 'You cannot delete your own active account'
                                  : isProtectedDeveloper
                                    ? 'Only DEVELOPER accounts can delete DEVELOPER accounts'
                                    : `Delete @${staff.username}`
                              }
                              onClick={() => {
                                setDeleteTarget(staff);
                                setDeleteError(null);
                              }}
                              className="text-status-danger-text hover:bg-status-danger-bg disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Staff Security & Email-OTP Audit Ledger */}
        <section
          data-testid="staff-audit-log"
          className="rounded-lg bg-surface border border-border-subtle overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-text-primary">
                Staff Security &amp; Email-OTP Audit Log
              </h2>
              <p className="text-xs text-text-secondary">
                Tracks onboarding, OTP verifications, password resets, role changes, and revocations
              </p>
            </div>
            <ShieldCheck className="w-4 h-4 text-accent-text" aria-hidden="true" />
          </div>

          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                  <th scope="col" className="py-2.5 px-4">
                    Timestamp (WIB)
                  </th>
                  <th scope="col" className="py-2.5 px-4">
                    Actor
                  </th>
                  <th scope="col" className="py-2.5 px-4">
                    Action
                  </th>
                  <th scope="col" className="py-2.5 px-4">
                    Target &amp; Summary
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-sm">
                {auditLogs.map((entry) => (
                  <tr key={entry.id} className="h-[52px]">
                    <td className="py-2.5 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                      {formatWibDateTime(entry.created_at)}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold text-text-primary whitespace-nowrap">
                      {entry.actor_username} ({entry.actor_role})
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="inline-flex rounded-full bg-vivid-cyan-100 border border-status-info-border px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-info-text">
                        {entry.action}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-text-secondary">{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <StaffOnboardingModal
        open={onboardingOpen}
        onClose={() => {
          setOnboardingOpen(false);
          setPendingOtpStaff(null);
        }}
        pendingStaff={pendingOtpStaff}
        canCreateDeveloper={user?.role === 'DEVELOPER'}
        onCompleted={loadStaffAndLogs}
      />

      <Modal
        open={Boolean(resetTarget)}
        onClose={handleCloseResetModal}
        title={resetTarget ? `Reset Password — @${resetTarget.username}` : 'Reset Password'}
        description="Enforces 8+ chars with uppercase, lowercase, digit, and symbol."
        footer={
          <>
            <Button variant="secondary" onClick={handleCloseResetModal} disabled={resetting}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="admin-reset-pwd-form"
              variant="primary"
              disabled={!resetStrength.valid || !resetMatches}
              loading={resetting}
            >
              Update Password
            </Button>
          </>
        }
      >
        <form
          id="admin-reset-pwd-form"
          onSubmit={(e) => void handleResetPasswordSubmit(e)}
          className="space-y-3.5"
        >
          {resetError ? <ErrorBanner message={resetError} /> : null}

          <div>
            <label htmlFor="reset-pwd-input" className="block text-xs font-semibold text-text-primary mb-1">
              New Password
            </label>
            <input
              id="reset-pwd-input"
              type="password"
              required
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
            />
          </div>

          <div>
            <label htmlFor="reset-retype-input" className="block text-xs font-semibold text-text-primary mb-1">
              Retype New Password
            </label>
            <input
              id="reset-retype-input"
              type="password"
              required
              value={resetRetype}
              onChange={(e) => setResetRetype(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
            />
            {resetRetype.length > 0 && !resetMatches ? (
              <p role="alert" className="mt-1 text-xs font-medium text-status-danger-text">
                Passwords do not match.
              </p>
            ) : null}
          </div>

          <ul className="rounded-md bg-surface-subtle/60 border border-border-subtle p-3 space-y-1 text-xs">
            {[
              { label: 'At least 8 characters', ok: resetStrength.checks.minLength },
              { label: 'Uppercase + lowercase letters', ok: resetStrength.checks.hasUpper && resetStrength.checks.hasLower },
              { label: 'At least 1 digit & 1 symbol', ok: resetStrength.checks.hasDigit && resetStrength.checks.hasSymbol },
            ].map((item) => (
              <li
                key={item.label}
                className={`flex items-center gap-1.5 ${
                  item.ok ? 'text-status-success-text font-medium' : 'text-text-muted'
                }`}
              >
                {item.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        </form>
      </Modal>

      {/* Batch 2.5G Item #1: Reset 2FA Confirmation Modal */}
      <Modal
        open={Boolean(reset2faTarget)}
        onClose={() => {
          setReset2faTarget(null);
          setReset2faError(null);
        }}
        title={reset2faTarget ? `Reset 2FA — @${reset2faTarget.username}?` : 'Reset 2FA'}
        description="Clears the staff member's Google Authenticator secret and backup recovery codes, revokes active sessions, and requires re-enrollment on next login."
        maxWidthClass="max-w-[440px]"
        footer={
          reset2faTarget ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setReset2faTarget(null);
                  setReset2faError(null);
                }}
                disabled={resetting2fa}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={resetting2fa}
                onClick={() => void handleConfirmReset2fa()}
              >
                Confirm Reset 2FA
              </Button>
            </>
          ) : undefined
        }
      >
        <div data-testid="reset-2fa-modal" className="space-y-3 text-sm text-text-secondary">
          {reset2faError ? <ErrorBanner message={reset2faError} /> : null}
          {reset2faTarget ? (
            <p>
              Are you sure you want to reset Google Authenticator 2FA for{' '}
              <strong className="text-text-primary">{reset2faTarget.full_name}</strong> (
              <span className="font-mono text-text-primary">@{reset2faTarget.username}</span>,{' '}
              {reset2faTarget.role})? All active sessions will be revoked immediately and they must
              scan a new QR code at next sign-in.
            </p>
          ) : null}
        </div>
      </Modal>

      {/* Item #4 & #23: Delete Staff Account Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        title={deleteTarget ? `Delete Staff Account — @${deleteTarget.username}?` : 'Delete Staff'}
        description="Permanently removes this login while preserving historical order audits, invoices, and staff audit logs."
        maxWidthClass="max-w-[440px]"
        footer={
          deleteTarget ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={deleting}
                onClick={() => void handleConfirmDeleteStaff()}
              >
                Confirm Delete
              </Button>
            </>
          ) : undefined
        }
      >
        <div data-testid="delete-staff-modal" className="space-y-3 text-sm text-text-secondary">
          {deleteError ? <ErrorBanner message={deleteError} /> : null}
          {deleteTarget ? (
            <p>
              Are you sure you want to delete{' '}
              <strong className="text-text-primary">{deleteTarget.full_name}</strong> (
              <span className="font-mono text-text-primary">@{deleteTarget.username}</span>,{' '}
              {deleteTarget.role})? Active sessions will be revoked immediately.
            </p>
          ) : null}
        </div>
      </Modal>
    </AdminShell>
  );
}
