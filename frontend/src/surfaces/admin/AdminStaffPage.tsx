import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Download,
  KeyRound,
  MailCheck,
  MoreVertical,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import {
  formatWibDateKey,
  formatWibDateTime,
  validatePasswordStrength,
  type AdminTotpSetupResponse,
  type AuditDateMode,
  type DeleteStaffResponse,
  type PaginatedStaffAuditResponse,
  type StaffRole,
  type StaffUserDto,
  type TotpSetupVerifyResponse,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import {
  Button,
  EmptyState,
  ErrorBanner,
  Modal,
  Skeleton,
  StatusPill,
} from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';
import { StaffOnboardingModal } from './StaffOnboardingModal';

const PHONE_ID_REGEX = /^(\+62|62|0)8[0-9]{8,13}$/;

function getTodayWibIso(): string {
  const key = formatWibDateKey(new Date());
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

function describeRoleImpact(currentRole: StaffRole, nextRole: StaffRole): string {
  if (nextRole === 'DEVELOPER') {
    return 'Grants full Developer access, including protected account controls and Developer-only Sales/Staff audit ledgers.';
  }
  if (currentRole === 'CASHIER' && nextRole === 'ADMIN') {
    return 'Elevates access from Cashier POS-only to full Cafe Admin Back-Office (Menu, Coupons, Orders Inspect, Sales Summary, Staff Management).';
  }
  if (currentRole === 'ADMIN' && nextRole === 'CASHIER') {
    return 'Restricts access from Admin Back-Office down to Cashier POS operations (/cashier/orders) only.';
  }
  return `Updates staff authorization boundaries from ${currentRole} to ${nextRole}.`;
}

interface PendingRoleChangeState {
  staff: StaffUserDto;
  nextRole: StaffRole;
  profileEdits?: {
    full_name: string;
    email: string;
    phone_number: string;
  };
  step: 1 | 2;
}

interface ActionMenuState {
  staff: StaffUserDto;
  top: number;
  right: number;
}

export function AdminStaffPage() {
  const { user, logout } = useAuth();
  const isDeveloper = user?.role === 'DEVELOPER';

  const [staffList, setStaffList] = useState<StaffUserDto[]>([]);
  const [auditData, setAuditData] = useState<PaginatedStaffAuditResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditDateMode, setAuditDateMode] = useState<AuditDateMode>('ALL');
  const [auditSpecificDate, setAuditSpecificDate] = useState<string>(() => getTodayWibIso());
  const [auditDateFrom, setAuditDateFrom] = useState<string>(() => getTodayWibIso());
  const [auditDateTo, setAuditDateTo] = useState<string>(() => getTodayWibIso());
  const [auditPage, setAuditPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [pendingOtpStaff, setPendingOtpStaff] = useState<StaffUserDto | null>(null);

  // Compact three-dots row menu state (Item #15)
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenedAtRef = useRef<number>(0);

  // Edit Account / Role modal state (Items #5 & #11)
  const [editTarget, setEditTarget] = useState<StaffUserDto | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<StaffRole>('CASHIER');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Stacked 2-step Role Change Confirmation (Item #5)
  const [pendingRoleChange, setPendingRoleChange] = useState<PendingRoleChangeState | null>(null);
  const [applyingRoleChange, setApplyingRoleChange] = useState(false);
  const [roleChangeError, setRoleChangeError] = useState<string | null>(null);

  // Password reset modal state
  const [resetTarget, setResetTarget] = useState<StaffUserDto | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetRetype, setResetRetype] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Delete staff confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<StaffUserDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Opt-in QR-only 2FA Setup modal (Item #16)
  const [totpSetupTarget, setTotpSetupTarget] = useState<StaffUserDto | null>(null);
  const [totpSetupPayload, setTotpSetupPayload] = useState<AdminTotpSetupResponse | null>(null);
  const [totpSetupLoading, setTotpSetupLoading] = useState(false);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpConfirming, setTotpConfirming] = useState(false);
  const [totpSetupError, setTotpSetupError] = useState<string | null>(null);
  const [totpBackupCodes, setTotpBackupCodes] = useState<string[] | null>(null);
  const [backupCodesCopied, setBackupCodesCopied] = useState(false);
  const [backupSavedConfirmed, setBackupSavedConfirmed] = useState(false);

  // Reset / Disable 2FA confirmation modal
  const [reset2faTarget, setReset2faTarget] = useState<StaffUserDto | null>(null);
  const [resetting2fa, setResetting2fa] = useState(false);
  const [reset2faError, setReset2faError] = useState<string | null>(null);

  const loadStaffDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const staffRes = await apiFetch<StaffUserDto[]>('/api/v1/admin/staff');
      setStaffList(staffRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStaffAuditLogs = useCallback(async () => {
    if (!isDeveloper) {
      setAuditData(null);
      return;
    }
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({
        date_mode: auditDateMode,
        page: String(auditPage),
        page_size: '10',
      });
      if (auditDateMode === 'SPECIFIC_DATE') {
        params.set('specific_date', auditSpecificDate);
      } else if (auditDateMode === 'DATE_RANGE') {
        params.set('date_from', auditDateFrom);
        params.set('date_to', auditDateTo);
      }
      const res = await apiFetch<PaginatedStaffAuditResponse>(
        `/api/v1/admin/staff/audit?${params.toString()}`,
      );
      setAuditData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff audit logs.');
    } finally {
      setAuditLoading(false);
    }
  }, [isDeveloper, auditDateMode, auditSpecificDate, auditDateFrom, auditDateTo, auditPage]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStaffDirectory(), loadStaffAuditLogs()]);
  }, [loadStaffDirectory, loadStaffAuditLogs]);

  useEffect(() => {
    void loadStaffDirectory();
  }, [loadStaffDirectory]);

  useEffect(() => {
    void loadStaffAuditLogs();
  }, [loadStaffAuditLogs]);

  // Close row actions portal menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!actionMenu) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-staff-menu-trigger="true"]')) return;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      setActionMenu(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActionMenu(null);
      }
    };

    const handleScroll = () => {
      // Ignore asynchronous scroll events emitted right after clicking a table-edge button on mobile
      if (performance.now() - menuOpenedAtRef.current < 250) return;
      setActionMenu(null);
    };

    const handleResize = () => {
      setActionMenu(null);
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);

    const focusTimer = window.setTimeout(() => {
      const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled])',
      );
      firstEnabled?.focus({ preventScroll: true });
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [actionMenu]);

  const openActionMenu = (staff: StaffUserDto, buttonEl: HTMLButtonElement) => {
    if (actionMenu?.staff.id === staff.id) {
      setActionMenu(null);
      return;
    }
    menuOpenedAtRef.current = performance.now();
    const rect = buttonEl.getBoundingClientRect();
    const estimatedHeight = 260;
    const top =
      rect.bottom + estimatedHeight > window.innerHeight
        ? Math.max(12, rect.top - estimatedHeight - 4)
        : rect.bottom + 4;
    const right = Math.max(12, window.innerWidth - rect.right);
    setActionMenu({ staff, top, right });
  };

  const openEditModal = (staff: StaffUserDto) => {
    setActionMenu(null);
    setEditTarget(staff);
    setEditFullName(staff.full_name);
    setEditEmail(staff.email);
    setEditPhone(staff.phone_number);
    setEditRole(staff.role);
    setEditError(null);
  };

  const handleToggleStatus = async (staff: StaffUserDto) => {
    setActionMenu(null);
    setError(null);
    const nextStatus = staff.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE';
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${staff.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change staff status.');
    }
  };

  const initiateRoleChangeConfirmation = (
    staff: StaffUserDto,
    nextRole: StaffRole,
    profileEdits?: PendingRoleChangeState['profileEdits'],
  ) => {
    if (nextRole === staff.role) return;
    setRoleChangeError(null);
    setPendingRoleChange({
      staff,
      nextRole,
      ...(profileEdits ? { profileEdits } : {}),
      step: 1,
    });
  };

  const handleEditSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setEditError(null);

    const trimmedName = editFullName.trim();
    const trimmedEmail = editEmail.trim();
    const trimmedPhone = editPhone.trim();

    if (!trimmedName) {
      setEditError('Full Name is required.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setEditError('Please enter a valid email address.');
      return;
    }
    if (!PHONE_ID_REGEX.test(trimmedPhone)) {
      setEditError('Phone number must be a valid Indonesian number (e.g. 081234567890).');
      return;
    }

    if (editRole !== editTarget.role) {
      initiateRoleChangeConfirmation(editTarget, editRole, {
        full_name: trimmedName,
        email: trimmedEmail,
        phone_number: trimmedPhone,
      });
      return;
    }

    setEditSaving(true);
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: trimmedName,
          email: trimmedEmail,
          phone_number: trimmedPhone,
        }),
      });
      setEditTarget(null);
      await refreshAll();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update staff account.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmStackedRoleChange = async () => {
    if (!pendingRoleChange) return;
    setApplyingRoleChange(true);
    setRoleChangeError(null);
    try {
      if (pendingRoleChange.profileEdits) {
        await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${pendingRoleChange.staff.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...pendingRoleChange.profileEdits,
            role: pendingRoleChange.nextRole,
          }),
        });
        setEditTarget(null);
      } else {
        await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${pendingRoleChange.staff.id}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: pendingRoleChange.nextRole }),
        });
      }
      setPendingRoleChange(null);
      await refreshAll();
    } catch (err) {
      setRoleChangeError(err instanceof Error ? err.message : 'Unable to update staff role.');
    } finally {
      setApplyingRoleChange(false);
    }
  };

  // Item #16: Open QR-only Google Authenticator setup modal for a staff account
  const handleOpenTotpSetup = async (staff: StaffUserDto) => {
    setActionMenu(null);
    setTotpSetupTarget(staff);
    setTotpSetupPayload(null);
    setTotpVerifyCode('');
    setTotpSetupError(null);
    setTotpBackupCodes(null);
    setBackupCodesCopied(false);
    setBackupSavedConfirmed(false);
    setTotpSetupLoading(true);
    try {
      const payload = await apiFetch<AdminTotpSetupResponse>(
        `/api/v1/admin/staff/${staff.id}/totp/setup`,
        { method: 'POST' },
      );
      setTotpSetupPayload(payload);
    } catch (err) {
      setTotpSetupError(
        err instanceof Error ? err.message : 'Unable to initialize Google Authenticator QR.',
      );
    } finally {
      setTotpSetupLoading(false);
    }
  };

  const handleConfirmTotpSetup = async (event: FormEvent) => {
    event.preventDefault();
    if (!totpSetupTarget || !totpSetupPayload) return;
    const cleaned = totpVerifyCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setTotpSetupError('Enter the 6-digit code shown in Google Authenticator.');
      return;
    }
    setTotpConfirming(true);
    setTotpSetupError(null);
    try {
      const res = await apiFetch<TotpSetupVerifyResponse>(
        `/api/v1/admin/staff/${totpSetupTarget.id}/totp/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({
            setup_token: totpSetupPayload.setup_token,
            totp_code: cleaned,
          }),
        },
      );
      setTotpBackupCodes(res.backup_codes);
      await refreshAll();
    } catch (err) {
      setTotpSetupError(
        err instanceof Error ? err.message : 'Incorrect 6-digit Google Authenticator code.',
      );
    } finally {
      setTotpConfirming(false);
    }
  };

  const handleCopyBackupCodes = async () => {
    if (!totpBackupCodes || totpBackupCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(totpBackupCodes.join('\n'));
      setBackupCodesCopied(true);
      window.setTimeout(() => setBackupCodesCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadBackupCodes = () => {
    if (!totpBackupCodes || totpBackupCodes.length === 0 || !totpSetupTarget) return;
    const content = [
      'StarsGlu Cafe — Staff 2FA Backup Recovery Codes',
      `Staff: ${totpSetupTarget.full_name} (@${totpSetupTarget.username}, ${totpSetupTarget.role})`,
      'Each code is single-use. Store offline in a secure place.',
      '',
      ...totpBackupCodes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `starsglu-2fa-backup-codes-${totpSetupTarget.username}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const closeTotpSetupModal = () => {
    if (totpBackupCodes && !backupSavedConfirmed) return;
    setTotpSetupTarget(null);
    setTotpSetupPayload(null);
    setTotpBackupCodes(null);
    setTotpVerifyCode('');
    setTotpSetupError(null);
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
      await refreshAll();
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
      await refreshAll();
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
      await refreshAll();
      setResetTarget(null);
      setResetPassword('');
      setResetRetype('');
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetting(false);
    }
  };

  const menuStaff = actionMenu?.staff ?? null;
  const menuIsSelf = menuStaff?.id === user?.id;
  const menuIsProtectedDeveloper =
    menuStaff?.role === 'DEVELOPER' && user?.role !== 'DEVELOPER';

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
        {error ? <ErrorBanner message={error} onRetry={() => void refreshAll()} /> : null}

        {/* Staff Directory Table */}
        <section className="rounded-lg bg-surface border border-border-subtle overflow-hidden">
          <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-text-primary">
                Staff Accounts (3-Tier RBAC)
              </h2>
              <p className="text-xs text-text-secondary">
                DEVELOPER, ADMIN, and CASHIER roles. Google Authenticator 2FA can be enabled opt-in via the row Actions (⋮) menu; deactivation revokes Redis sessions immediately.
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
                      Full Name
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
                              initiateRoleChangeConfirmation(staff, e.target.value as StaffRole)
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
                          <button
                            type="button"
                            data-staff-menu-trigger="true"
                            data-testid={`staff-actions-menu-${staff.username}`}
                            aria-label={`Actions for @${staff.username}`}
                            aria-haspopup="menu"
                            aria-expanded={actionMenu?.staff.id === staff.id}
                            onClick={(e) => openActionMenu(staff, e.currentTarget)}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-sm border border-border-strong bg-surface text-text-primary hover:bg-surface-subtle transition-colors cursor-pointer"
                          >
                            <MoreVertical className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Developer-Only Date-Filtered & Paginated Staff History Audit Ledger (Items #8, #11, #12) */}
        {isDeveloper ? (
          <section
            data-testid="staff-audit-log"
            className="rounded-lg bg-surface border border-border-subtle overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-text-primary">
                  Staff History Audit
                </h2>
                <p className="text-xs text-text-secondary">
                  Developer-only immutable ledger tracking onboarding, OTP, 2FA, password resets, role changes, and revocations
                </p>
              </div>
              <ShieldCheck className="w-4 h-4 text-accent-text" aria-hidden="true" />
            </div>

            <div className="px-5 py-3 border-b border-border-subtle bg-surface-subtle/50 flex flex-wrap items-end gap-3">
              <div className="inline-flex rounded-sm border border-border-strong bg-surface p-0.5">
                {(['ALL', 'SPECIFIC_DATE', 'DATE_RANGE'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`staff-audit-mode-${mode}`}
                    onClick={() => {
                      setAuditDateMode(mode);
                      setAuditPage(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-sm transition-colors cursor-pointer ${
                      auditDateMode === mode
                        ? 'bg-storm-green text-text-inverse'
                        : 'text-text-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {mode === 'ALL'
                      ? 'All'
                      : mode === 'SPECIFIC_DATE'
                        ? 'Specific Date'
                        : 'From Date – To Date'}
                  </button>
                ))}
              </div>

              {auditDateMode === 'SPECIFIC_DATE' ? (
                <div>
                  <label htmlFor="staff-audit-specific-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                    Date (WIB)
                  </label>
                  <input
                    id="staff-audit-specific-date"
                    data-testid="staff-audit-specific-date"
                    type="date"
                    value={auditSpecificDate}
                    onChange={(e) => {
                      setAuditSpecificDate(e.target.value);
                      setAuditPage(1);
                    }}
                    className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                  />
                </div>
              ) : null}

              {auditDateMode === 'DATE_RANGE' ? (
                <>
                  <div>
                    <label htmlFor="staff-audit-from-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                      From Date (WIB)
                    </label>
                    <input
                      id="staff-audit-from-date"
                      data-testid="staff-audit-from-date"
                      type="date"
                      value={auditDateFrom}
                      onChange={(e) => {
                        setAuditDateFrom(e.target.value);
                        setAuditPage(1);
                      }}
                      className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-audit-to-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                      To Date (WIB)
                    </label>
                    <input
                      id="staff-audit-to-date"
                      data-testid="staff-audit-to-date"
                      type="date"
                      value={auditDateTo}
                      onChange={(e) => {
                        setAuditDateTo(e.target.value);
                        setAuditPage(1);
                      }}
                      className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                    />
                  </div>
                </>
              ) : null}
            </div>

            {auditLoading ? (
              <div className="p-4">
                <Skeleton variant="table-row" count={3} />
              </div>
            ) : !auditData || auditData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No matching staff audit records"
                  description="Try changing the date filter above to inspect earlier activity."
                  icon={<ShieldCheck className="w-5 h-5" aria-hidden="true" />}
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                        <th scope="col" className="py-2.5 px-4">
                          Timestamp (WIB)
                        </th>
                        <th scope="col" className="py-2.5 px-4">
                          Full Name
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
                      {auditData.items.map((entry) => (
                        <tr key={entry.id} className="h-[52px]">
                          <td className="py-2.5 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                            {formatWibDateTime(entry.created_at)}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-semibold text-text-primary whitespace-nowrap">
                            {entry.actor_full_name || entry.actor_username}
                          </td>
                          <td className="py-2.5 px-4 text-xs font-mono text-text-secondary whitespace-nowrap">
                            @{entry.actor_username} ({entry.actor_role})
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

                <div
                  data-testid="staff-audit-pagination"
                  className="px-5 py-3 border-t border-border-subtle bg-surface-subtle/40 flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary tabular-nums"
                >
                  <span>
                    Page {auditData.page} of {auditData.total_pages} ({auditData.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={auditData.page <= 1}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={auditData.page >= auditData.total_pages}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setAuditPage((p) => Math.min(auditData.total_pages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        ) : null}
      </div>

      {/* Portal Three-Dots Action Dropdown Menu (Item #15) */}
      {actionMenu && menuStaff
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for @${menuStaff.username}`}
              data-testid={`staff-actions-dropdown-${menuStaff.username}`}
              style={{
                position: 'fixed',
                top: `${actionMenu.top}px`,
                right: `${actionMenu.right}px`,
              }}
              onKeyDown={(e) => {
                if (!menuRef.current) return;
                const items = Array.from(
                  menuRef.current.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])'),
                );
                if (items.length === 0) return;
                const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  items[(currentIdx + 1) % items.length]?.focus();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  items[(currentIdx - 1 + items.length) % items.length]?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  items[0]?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  items[items.length - 1]?.focus();
                }
              }}
              className="z-[70] w-56 rounded-md bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] py-1.5 text-xs"
            >
              {menuStaff.status === 'PENDING_EMAIL_VERIFICATION' ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`staff-menu-verify-otp-${menuStaff.username}`}
                  disabled={menuIsProtectedDeveloper}
                  onClick={() => {
                    setActionMenu(null);
                    setPendingOtpStaff(menuStaff);
                    setOnboardingOpen(true);
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-semibold text-accent-text hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <MailCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Verify OTP</span>
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                data-testid={`staff-menu-edit-${menuStaff.username}`}
                disabled={menuIsProtectedDeveloper}
                onClick={() => openEditModal(menuStaff)}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Edit Account / Role</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid={`staff-menu-reset-password-${menuStaff.username}`}
                disabled={menuIsProtectedDeveloper}
                onClick={() => {
                  setActionMenu(null);
                  setResetTarget(menuStaff);
                  setResetPassword('');
                  setResetRetype('');
                  setResetError(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Reset Password</span>
              </button>

              {!menuStaff.totp_enabled ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`staff-menu-setup-2fa-${menuStaff.username}`}
                  disabled={menuIsProtectedDeveloper || menuStaff.status !== 'ACTIVE'}
                  onClick={() => void handleOpenTotpSetup(menuStaff)}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Setup / Enable 2FA</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`staff-menu-reset-2fa-${menuStaff.username}`}
                  disabled={menuIsProtectedDeveloper}
                  onClick={() => {
                    setActionMenu(null);
                    setReset2faTarget(menuStaff);
                    setReset2faError(null);
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Reset / Disable 2FA</span>
                </button>
              )}

              {menuStaff.status !== 'PENDING_EMAIL_VERIFICATION' ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`staff-menu-toggle-status-${menuStaff.username}`}
                  disabled={menuIsSelf || menuIsProtectedDeveloper}
                  onClick={() => void handleToggleStatus(menuStaff)}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  {menuStaff.status === 'ACTIVE' ? (
                    <>
                      <UserMinus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Deactivate</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Activate</span>
                    </>
                  )}
                </button>
              ) : null}

              <div className="my-1 border-t border-border-subtle" role="separator" />

              <button
                type="button"
                role="menuitem"
                data-testid={`staff-menu-delete-${menuStaff.username}`}
                disabled={menuIsSelf || menuIsProtectedDeveloper}
                onClick={() => {
                  setActionMenu(null);
                  setDeleteTarget(menuStaff);
                  setDeleteError(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-semibold text-status-danger-text hover:bg-status-danger-bg disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>,
            document.body,
          )
        : null}

      <StaffOnboardingModal
        open={onboardingOpen}
        onClose={() => {
          setOnboardingOpen(false);
          setPendingOtpStaff(null);
        }}
        pendingStaff={pendingOtpStaff}
        canCreateDeveloper={isDeveloper}
        onCompleted={refreshAll}
      />

      {/* Edit Account / Role Modal (Items #5 & #11) */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => {
          setEditTarget(null);
          setEditError(null);
        }}
        title={editTarget ? `Edit Account — @${editTarget.username}` : 'Edit Account'}
        description="Update Full Name, Email, Phone Number, or Role. Changing the Role requires a two-step confirmation."
        maxWidthClass="max-w-[460px]"
        footer={
          editTarget ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setEditTarget(null);
                  setEditError(null);
                }}
                disabled={editSaving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="admin-edit-staff-form"
                variant="primary"
                loading={editSaving}
              >
                Save Changes
              </Button>
            </>
          ) : undefined
        }
      >
        <form
          id="admin-edit-staff-form"
          data-testid="edit-staff-modal"
          onSubmit={(e) => void handleEditSubmit(e)}
          className="space-y-3.5"
        >
          {editError ? <ErrorBanner message={editError} /> : null}

          <div>
            <label htmlFor="edit-staff-fullname" className="block text-xs font-semibold text-text-primary mb-1">
              Full Name <span className="text-status-danger-text">*</span>
            </label>
            <input
              id="edit-staff-fullname"
              data-testid="edit-staff-fullname-input"
              type="text"
              required
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-staff-email" className="block text-xs font-semibold text-text-primary mb-1">
              Email <span className="text-status-danger-text">*</span>
            </label>
            <input
              id="edit-staff-email"
              data-testid="edit-staff-email-input"
              type="email"
              required
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-staff-phone" className="block text-xs font-semibold text-text-primary mb-1">
              Phone Number (Indonesia) <span className="text-status-danger-text">*</span>
            </label>
            <input
              id="edit-staff-phone"
              data-testid="edit-staff-phone-input"
              type="tel"
              required
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="edit-staff-role" className="block text-xs font-semibold text-text-primary mb-1">
              Role
            </label>
            <select
              id="edit-staff-role"
              data-testid="edit-staff-role-select"
              disabled={editTarget?.id === user?.id}
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as StaffRole)}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong bg-surface text-sm font-semibold disabled:opacity-60"
            >
              {isDeveloper || editTarget?.role === 'DEVELOPER' ? (
                <option value="DEVELOPER">DEVELOPER</option>
              ) : null}
              <option value="ADMIN">ADMIN</option>
              <option value="CASHIER">CASHIER</option>
            </select>
          </div>
        </form>
      </Modal>

      {/* Stacked Step 1: Role Change Authorization Impact Confirmation (Item #5) */}
      <Modal
        open={Boolean(pendingRoleChange)}
        onClose={() => {
          if (!applyingRoleChange) {
            setPendingRoleChange(null);
            setRoleChangeError(null);
          }
        }}
        title="Step 1 of 2 — Confirm Role Change"
        description="Review the authorization impact before changing this staff member's access level."
        maxWidthClass="max-w-[460px]"
        footer={
          pendingRoleChange ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setPendingRoleChange(null);
                  setRoleChangeError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="highlight"
                data-testid="role-confirm-step1-next"
                onClick={() =>
                  setPendingRoleChange((prev) => (prev ? { ...prev, step: 2 } : null))
                }
              >
                Continue to Step 2
              </Button>
            </>
          ) : undefined
        }
      >
        {pendingRoleChange ? (
          <div data-testid="role-confirm-step1-modal" className="space-y-3 text-sm">
            <div className="rounded-md bg-surface-subtle/70 border border-border-subtle p-3.5 space-y-2">
              <p className="text-xs text-text-secondary">
                Staff Account:{' '}
                <strong className="text-text-primary">
                  {pendingRoleChange.profileEdits?.full_name ?? pendingRoleChange.staff.full_name}
                </strong>{' '}
                (<span className="font-mono text-text-primary">@{pendingRoleChange.staff.username}</span>)
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold">
                <span className="rounded-sm bg-surface border border-border-strong px-2 py-1 text-text-secondary">
                  {pendingRoleChange.staff.role}
                </span>
                <span aria-hidden="true" className="text-text-muted">→</span>
                <span className="rounded-sm bg-vivid-cyan-100 border border-status-info-border px-2 py-1 text-accent-text">
                  {pendingRoleChange.nextRole}
                </span>
              </div>
            </div>

            <div className="rounded-md border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-text flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p>{describeRoleImpact(pendingRoleChange.staff.role, pendingRoleChange.nextRole)}</p>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Stacked Step 2: Final Role Change Verification Modal (Item #5) */}
      <Modal
        open={Boolean(pendingRoleChange && pendingRoleChange.step === 2)}
        zIndexClass="z-[60]"
        onClose={() => {
          if (!applyingRoleChange) {
            setPendingRoleChange((prev) => (prev ? { ...prev, step: 1 } : null));
            setRoleChangeError(null);
          }
        }}
        title="Step 2 of 2 — Final Authorization Confirmation"
        description="This change immediately updates role permissions and writes an immutable entry to staff_audit_logs."
        maxWidthClass="max-w-[430px]"
        footer={
          pendingRoleChange ? (
            <>
              <Button
                variant="secondary"
                disabled={applyingRoleChange}
                onClick={() => {
                  setPendingRoleChange((prev) => (prev ? { ...prev, step: 1 } : null));
                  setRoleChangeError(null);
                }}
              >
                Back
              </Button>
              <Button
                variant="destructive"
                data-testid="role-confirm-step2-submit"
                loading={applyingRoleChange}
                onClick={() => void handleConfirmStackedRoleChange()}
              >
                Yes, Change Authorization Role
              </Button>
            </>
          ) : undefined
        }
      >
        {pendingRoleChange ? (
          <div data-testid="role-confirm-step2-modal" className="space-y-3 text-sm text-text-secondary">
            {roleChangeError ? <ErrorBanner message={roleChangeError} /> : null}
            <p>
              Confirm changing{' '}
              <strong className="text-text-primary">@{pendingRoleChange.staff.username}</strong> from{' '}
              <strong className="font-mono text-text-primary">{pendingRoleChange.staff.role}</strong>{' '}
              to{' '}
              <strong className="font-mono text-text-primary">{pendingRoleChange.nextRole}</strong>?
            </p>
          </div>
        ) : null}
      </Modal>

      {/* Opt-In QR-Only Connect Google Authenticator Modal (Item #16) */}
      <Modal
        open={Boolean(totpSetupTarget)}
        onClose={closeTotpSetupModal}
        closeOnBackdrop={!totpBackupCodes}
        title={
          totpBackupCodes
            ? 'Save Backup Recovery Codes'
            : totpSetupTarget
              ? `Connect Google Authenticator — @${totpSetupTarget.username}`
              : 'Connect Google Authenticator'
        }
        description={
          totpBackupCodes
            ? '2FA is now active. Store these 8 single-use recovery codes securely before closing.'
            : 'Scan the QR code directly with Google Authenticator, then enter the 6-digit code below.'
        }
        maxWidthClass="max-w-[440px]"
        footer={
          totpBackupCodes ? (
            <Button
              variant="highlight"
              disabled={!backupSavedConfirmed}
              data-testid="totp-setup-done-btn"
              onClick={closeTotpSetupModal}
            >
              Done
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={closeTotpSetupModal} disabled={totpConfirming}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="admin-totp-confirm-form"
                variant="highlight"
                data-testid="totp-setup-confirm-btn"
                loading={totpConfirming}
                disabled={totpSetupLoading || !totpSetupPayload}
              >
                Verify &amp; Enable 2FA
              </Button>
            </>
          )
        }
      >
        <div data-testid="admin-totp-setup-modal" className="space-y-4">
          {totpSetupError ? <ErrorBanner message={totpSetupError} /> : null}

          {totpBackupCodes ? (
            <div data-testid="totp-backup-codes-panel" className="space-y-4">
              <div
                data-testid="totp-backup-codes-list"
                className="grid grid-cols-2 gap-2 rounded-md border border-border-subtle bg-surface-subtle/60 p-3"
              >
                {totpBackupCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded-sm bg-surface border border-border-subtle px-2.5 py-1.5 font-mono text-xs font-semibold text-center text-text-primary tabular-nums"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyBackupCodes()}
                  leftIcon={
                    backupCodesCopied ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )
                  }
                >
                  {backupCodesCopied ? 'Copied All' : 'Copy Codes'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDownloadBackupCodes}
                  leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Download (.txt)
                </Button>
              </div>

              <label
                htmlFor="admin-totp-backup-saved"
                className="flex items-start gap-2.5 rounded-md border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-text cursor-pointer"
              >
                <input
                  id="admin-totp-backup-saved"
                  data-testid="totp-backup-saved-checkbox"
                  type="checkbox"
                  checked={backupSavedConfirmed}
                  onChange={(e) => setBackupSavedConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-storm-green cursor-pointer"
                />
                <span className="font-semibold">I have saved my recovery codes</span>
              </label>
            </div>
          ) : totpSetupLoading ? (
            <Skeleton variant="table-row" count={3} />
          ) : totpSetupPayload ? (
            <form
              id="admin-totp-confirm-form"
              onSubmit={(e) => void handleConfirmTotpSetup(e)}
              className="space-y-4"
            >
              <div className="rounded-md border border-border-subtle bg-surface-subtle/60 p-4 text-center space-y-2">
                <img
                  data-testid="totp-setup-qr"
                  src={totpSetupPayload.qr_code_data_url}
                  alt="Google Authenticator QR Code"
                  className="w-48 h-48 mx-auto rounded-md border border-border-subtle bg-surface p-2"
                />
                <p className="text-xs text-text-secondary">
                  Scan this QR code with Google Authenticator on your device.
                </p>
              </div>

              <div>
                <label
                  htmlFor="admin-totp-verify-code"
                  className="block text-xs font-semibold text-text-primary mb-1"
                >
                  6-digit Authenticator Code
                </label>
                <input
                  id="admin-totp-verify-code"
                  data-testid="totp-setup-code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={totpVerifyCode}
                  onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full h-11 rounded-sm bg-surface px-3 font-mono text-base tracking-[0.25em] text-center text-text-primary border border-border-strong tabular-nums"
                />
              </div>
            </form>
          ) : null}
        </div>
      </Modal>

      {/* Reset Password Modal */}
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
              {
                label: 'Uppercase + lowercase letters',
                ok: resetStrength.checks.hasUpper && resetStrength.checks.hasLower,
              },
              {
                label: 'At least 1 digit & 1 symbol',
                ok: resetStrength.checks.hasDigit && resetStrength.checks.hasSymbol,
              },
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

      {/* Reset / Disable 2FA Confirmation Modal */}
      <Modal
        open={Boolean(reset2faTarget)}
        onClose={() => {
          setReset2faTarget(null);
          setReset2faError(null);
        }}
        title={reset2faTarget ? `Reset / Disable 2FA — @${reset2faTarget.username}?` : 'Reset 2FA'}
        description="Disables Google Authenticator 2FA, clears secret and backup codes, and revokes active Redis sessions."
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
                Confirm Reset / Disable 2FA
              </Button>
            </>
          ) : undefined
        }
      >
        <div data-testid="reset-2fa-modal" className="space-y-3 text-sm text-text-secondary">
          {reset2faError ? <ErrorBanner message={reset2faError} /> : null}
          {reset2faTarget ? (
            <p>
              Are you sure you want to disable Google Authenticator 2FA for{' '}
              <strong className="text-text-primary">{reset2faTarget.full_name}</strong> (
              <span className="font-mono text-text-primary">@{reset2faTarget.username}</span>,{' '}
              {reset2faTarget.role})? Active sessions will be revoked immediately.
            </p>
          ) : null}
        </div>
      </Modal>

      {/* Delete Staff Account Confirmation Modal */}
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
