import { useEffect, useState, type FormEvent } from 'react';
import { AtSign, CheckCircle2, Circle, Clock, Mail, MailCheck, Phone, RefreshCw, User } from 'lucide-react';
import {
  getPasswordStrengthSignal,
  OTP_CODE_REGEX,
  PHONE_ID_REGEX,
  USERNAME_REGEX,
  type StaffRole,
  type StaffUserDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, DisabledReasonTooltip, ErrorBanner, Modal } from '../../shared/components';

export interface StaffOnboardingModalProps {
  open: boolean;
  onClose: () => void;
  /** When provided, jumps straight to Step 2 Email-OTP verification for this pending user */
  pendingStaff?: StaffUserDto | null;
  canCreateDeveloper?: boolean;
  onCompleted: () => Promise<void> | void;
}

function formatSecondsMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function StaffOnboardingModal({
  open,
  onClose,
  pendingStaff = null,
  canCreateDeveloper = false,
  onCompleted,
}: StaffOnboardingModalProps) {
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [activeStaff, setActiveStaff] = useState<StaffUserDto | null>(null);

  // Step 1 fields
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<StaffRole>('CASHIER');
  const [password, setPassword] = useState('');
  const [retypePassword, setRetypePassword] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submittingStep1, setSubmittingStep1] = useState(false);
  const [step1Error, setStep1Error] = useState<string | null>(null);

  // Step 2 OTP fields
  const [otpCode, setOtpCode] = useState('');
  const [expirySeconds, setExpirySeconds] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const [submittingOtp, setSubmittingOtp] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (pendingStaff) {
      setStep('otp');
      setActiveStaff(pendingStaff);
    } else {
      setStep('form');
      setActiveStaff(null);
    }
    setEmail('');
    setPhoneNumber('');
    setUsername('');
    setFullName('');
    setRole('CASHIER');
    setPassword('');
    setRetypePassword('');
    setStep1Error(null);
    setTouched({});
    setOtpCode('');
    setExpirySeconds(600);
    setResendCooldown(60);
    setOtpError(null);
    setResendNotice(null);
  }, [open, pendingStaff]);

  useEffect(() => {
    if (!open || step !== 'otp') return;
    const timer = window.setInterval(() => {
      setExpirySeconds((prev) => Math.max(0, prev - 1));
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, step]);

  const strength = getPasswordStrengthSignal(password);
  const passwordsMatch = password.length > 0 && password === retypePassword;
  const showMismatch = retypePassword.length > 0 && password !== retypePassword;

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const phoneValid = PHONE_ID_REGEX.test(phoneNumber.trim());
  const usernameValid = USERNAME_REGEX.test(username.trim());
  const fullNameValid = fullName.trim().length > 0;

  const step1DisabledReasons: string[] = [];
  if (!email.trim()) {
    step1DisabledReasons.push('Email is required');
  } else if (!emailValid) {
    step1DisabledReasons.push('Email must be a valid email address');
  }
  if (!phoneNumber.trim()) {
    step1DisabledReasons.push('Phone number is required');
  } else if (!phoneValid) {
    step1DisabledReasons.push('Phone number must be a valid Indonesian number (e.g. 081234567890)');
  }
  if (!username.trim()) {
    step1DisabledReasons.push('Username is required');
  } else if (!usernameValid) {
    step1DisabledReasons.push('Username must be 3–50 letters, numbers, or underscores');
  }
  if (!fullNameValid) {
    step1DisabledReasons.push('Full name is required');
  }
  if (!strength.valid) {
    step1DisabledReasons.push(
      'Password must be at least 10 characters and include uppercase, lowercase, number, and symbol',
    );
  }
  if (!passwordsMatch) {
    step1DisabledReasons.push('Retype Password must match Password');
  }

  const canSubmitStep1 =
    emailValid &&
    fullNameValid &&
    phoneValid &&
    usernameValid &&
    strength.valid &&
    passwordsMatch;

  const handleStep1Submit = async (event: FormEvent) => {
    event.preventDefault();
    setStep1Error(null);

    if (!fullName.trim()) {
      setStep1Error('Full name is required.');
      return;
    }
    if (!PHONE_ID_REGEX.test(phoneNumber.trim())) {
      setStep1Error('Phone number must be a valid Indonesian number (e.g. 081234567890).');
      return;
    }
    if (!USERNAME_REGEX.test(username.trim())) {
      setStep1Error('Username must be 3–50 letters, digits, or underscores.');
      return;
    }
    if (!strength.valid) {
      setStep1Error('Password does not meet all 5 complexity requirements.');
      return;
    }
    if (!passwordsMatch) {
      setStep1Error('Passwords do not match.');
      return;
    }

    setSubmittingStep1(true);
    try {
      const created = await apiFetch<StaffUserDto>('/api/v1/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          phone_number: phoneNumber.trim(),
          username: username.trim(),
          full_name: fullName.trim(),
          role,
          password,
          retype_password: retypePassword,
        }),
      });
      setActiveStaff(created);
      setStep('otp');
      setExpirySeconds(600);
      setResendCooldown(60);
      setOtpCode('');
      setOtpError(null);
    } catch (err) {
      setStep1Error(err instanceof Error ? err.message : 'Unable to create staff account.');
    } finally {
      setSubmittingStep1(false);
    }
  };

  const handleVerifyOtp = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeStaff) return;
    setOtpError(null);

    const normalizedOtp = otpCode.replace(/\D/g, '').slice(0, 6);
    if (!OTP_CODE_REGEX.test(normalizedOtp)) {
      setOtpError('Please enter the 6-digit verification code.');
      return;
    }

    setSubmittingOtp(true);
    try {
      await apiFetch<StaffUserDto>(`/api/v1/admin/staff/${activeStaff.id}/verify-otp`, {
        method: 'POST',
        body: JSON.stringify({ otp_code: normalizedOtp }),
      });
      await onCompleted();
      onClose();
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setSubmittingOtp(false);
    }
  };

  const handleResendOtp = async () => {
    if (!activeStaff || resendCooldown > 0) return;
    setResendingOtp(true);
    setOtpError(null);
    setResendNotice(null);
    try {
      const res = await apiFetch<{ sent: boolean; cooldown_seconds: number }>(
        `/api/v1/admin/staff/${activeStaff.id}/resend-otp`,
        { method: 'POST' },
      );
      setExpirySeconds(600);
      setResendCooldown(res.cooldown_seconds || 60);
      setResendNotice(`A fresh 6-digit OTP was sent to ${activeStaff.email}.`);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Failed to resend OTP.');
    } finally {
      setResendingOtp(false);
    }
  };

  const passwordRules = [
    { key: 'minLength', label: 'At least 10 characters', ok: strength.checks.minLength },
    { key: 'hasUpper', label: '1 uppercase letter (A–Z)', ok: strength.checks.hasUpper },
    { key: 'hasLower', label: '1 lowercase letter (a–z)', ok: strength.checks.hasLower },
    { key: 'hasDigit', label: '1 number (0–9)', ok: strength.checks.hasDigit },
    { key: 'hasSymbol', label: '1 symbol (!@#$%^&*...)', ok: strength.checks.hasSymbol },
  ];

  const strengthLabelColor =
    strength.level === 'strong'
      ? 'text-status-success-text'
      : strength.level === 'medium'
        ? 'text-status-warning-text'
        : 'text-status-danger-text';

  const strengthSegmentCount =
    password.length === 0
      ? 0
      : strength.level === 'strong'
        ? 3
        : strength.level === 'medium'
          ? 2
          : 1;

  const strengthActiveBarClass =
    strength.level === 'strong'
      ? 'bg-status-success-text'
      : strength.level === 'medium'
        ? 'bg-status-warning-text'
        : 'bg-status-danger-text';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={step === 'form' ? 'Add Staff Account' : 'Verify Staff Email OTP'}
      description={
        step === 'form'
          ? 'Create a staff account and verify their email address before first sign-in.'
          : `Enter the 6-digit verification code sent to ${activeStaff?.email ?? 'staff email'}.`
      }
      maxWidthClass="max-w-[520px]"
      footer={
        step === 'form' ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={submittingStep1}>
              Cancel
            </Button>
            <DisabledReasonTooltip
              disabled={!canSubmitStep1}
              reasons={step1DisabledReasons}
              testId="staff-create-disabled-tooltip"
            >
              <Button
                type="submit"
                form="staff-step1-form"
                variant="primary"
                disabled={!canSubmitStep1}
                loading={submittingStep1}
              >
                Create &amp; Send OTP
              </Button>
            </DisabledReasonTooltip>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={submittingOtp}>
              Close
            </Button>
            <Button
              type="submit"
              form="staff-step2-otp-form"
              variant="highlight"
              loading={submittingOtp}
            >
              Verify OTP
            </Button>
          </>
        )
      }
    >
      {step === 'form' ? (
        <form id="staff-step1-form" onSubmit={(e) => void handleStep1Submit(e)} className="space-y-3.5">
          {step1Error ? <ErrorBanner message={step1Error} /> : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="staff-email" className="block text-xs font-semibold text-text-primary mb-1">
                Email
              </label>
              <div className="relative">
                <Mail
                  data-testid="staff-email-icon"
                  className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  id="staff-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
                  placeholder="name@starsglu.id"
                  aria-describedby="staff-email-verification-hint"
                  className="w-full h-[44px] pl-9 pr-3 rounded-sm border border-border-strong text-sm"
                />
              </div>
              <p
                id="staff-email-verification-hint"
                data-testid="staff-email-verification-hint"
                className="mt-1 text-[11px] text-text-secondary"
              >
                We send a 6-digit verification code to confirm this email address before first sign-in and optional 2FA setup.
              </p>
              {(touched.email || email.length > 0) && !emailValid ? (
                <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                  Enter a valid email address (e.g. name@starsglu.id).
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="staff-phone" className="block text-xs font-semibold text-text-primary mb-1">
                Phone Number
              </label>
              <div className="relative">
                <Phone
                  data-testid="staff-phone-icon"
                  className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  id="staff-phone"
                  type="tel"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  onBlur={() => setTouched((prev) => ({ ...prev, phone: true }))}
                  placeholder="081234567890"
                  className="w-full h-[44px] pl-9 pr-3 rounded-sm border border-border-strong text-sm tabular-nums"
                />
              </div>
              {(touched.phone || phoneNumber.length > 0) && !phoneValid ? (
                <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                  Use Indonesian format: 08..., +62..., or 62... (10–15 digits).
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="staff-username" className="block text-xs font-semibold text-text-primary mb-1">
                Username
              </label>
              <div className="relative">
                <AtSign
                  data-testid="staff-username-icon"
                  className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  id="staff-username"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  onBlur={() => setTouched((prev) => ({ ...prev, username: true }))}
                  placeholder="bima_pos"
                  className="w-full h-[44px] pl-9 pr-3 rounded-sm border border-border-strong text-sm"
                />
              </div>
              {(touched.username || username.length > 0) && !usernameValid ? (
                <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                  3–50 characters using letters, numbers, or underscores only.
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="staff-fullname" className="block text-xs font-semibold text-text-primary mb-1">
                Full Name <span className="text-status-danger-text">*</span>
              </label>
              <div className="relative">
                <User
                  data-testid="staff-fullname-icon"
                  className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  id="staff-fullname"
                  data-testid="staff-fullname-input"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  onBlur={() => setTouched((prev) => ({ ...prev, fullName: true }))}
                  placeholder="Bima Pratama"
                  className="w-full h-[44px] pl-9 pr-3 rounded-sm border border-border-strong text-sm"
                />
              </div>
              {touched.fullName && !fullNameValid ? (
                <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                  Full name is required.
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="staff-role" className="block text-xs font-semibold text-text-primary mb-1">
                Role
              </label>
              <select
                id="staff-role"
                value={role}
                onChange={(e) => setRole(e.target.value as StaffRole)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong bg-surface text-sm font-semibold"
              >
                <option value="CASHIER">CASHIER</option>
                <option value="ADMIN">ADMIN</option>
                {canCreateDeveloper ? <option value="DEVELOPER">DEVELOPER</option> : null}
              </select>
            </div>

            <div>
              <label htmlFor="staff-password" className="block text-xs font-semibold text-text-primary mb-1">
                Password
              </label>
              <input
                id="staff-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
              />
            </div>

            <div>
              <label htmlFor="staff-retype" className="block text-xs font-semibold text-text-primary mb-1">
                Retype Password
              </label>
              <input
                id="staff-retype"
                type="password"
                required
                value={retypePassword}
                onChange={(e) => setRetypePassword(e.target.value)}
                className={`w-full h-[44px] px-3 rounded-sm border text-sm ${
                  showMismatch ? 'border-status-danger-text' : 'border-border-strong'
                }`}
              />
              {showMismatch ? (
                <p role="alert" className="mt-1 text-xs font-medium text-status-danger-text">
                  Passwords do not match.
                </p>
              ) : null}
            </div>
          </div>

          {/* Live Password Strength Signal & 5-Rule Complexity Checklist */}
          <div className="rounded-md bg-surface-subtle/60 border border-border-subtle p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-text-primary">Password Strength</p>
              <span
                data-testid="password-strength-label"
                aria-live="polite"
                className={`text-xs font-bold ${password.length === 0 ? 'text-text-muted' : strengthLabelColor}`}
              >
                {strength.label}
              </span>
            </div>
            <div
              data-testid="password-strength-meter"
              role="meter"
              aria-label="Password strength"
              aria-valuemin={0}
              aria-valuemax={3}
              aria-valuenow={strengthSegmentCount}
              aria-valuetext={strength.label}
              className="grid grid-cols-3 gap-1.5"
            >
              {[1, 2, 3].map((segment) => (
                <div
                  key={segment}
                  className={`h-1.5 rounded-full transition-colors duration-150 ${
                    segment <= strengthSegmentCount ? strengthActiveBarClass : 'bg-border-subtle'
                  }`}
                />
              ))}
            </div>
            <p className="text-[11px] text-text-secondary">
              Use at least 10 characters with uppercase, lowercase, number, and symbol.
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs pt-0.5">
              {passwordRules.map((rule) => (
                <li
                  key={rule.key}
                  className={`flex items-center gap-1.5 ${
                    rule.ok ? 'text-status-success-text font-medium' : 'text-text-muted'
                  }`}
                >
                  {rule.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{rule.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </form>
      ) : (
        <form id="staff-step2-otp-form" onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
          <div className="rounded-md bg-vivid-cyan-100/70 border border-status-info-border p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <MailCheck className="w-5 h-5 text-accent-text shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-text-primary truncate">
                  {activeStaff?.email}
                </p>
                <p className="text-[11px] text-text-secondary">
                  {import.meta.env.VITE_USE_MOCKS === 'true' ? (
                    <>
                      Mock hint: enter <span className="font-mono font-bold">123456</span>
                    </>
                  ) : (
                    <>Check the staff inbox or Mailpit (:8025) for the 6-digit OTP.</>
                  )}
                </p>
              </div>
            </div>

            <span
              data-testid="otp-expiry-countdown"
              className="inline-flex items-center gap-1 rounded-full bg-surface border border-border-subtle px-2.5 py-1 font-mono text-xs font-semibold text-text-primary tabular-nums shrink-0"
            >
              <Clock className="w-3.5 h-3.5 text-accent-text" aria-hidden="true" />
              <span>{formatSecondsMmSs(expirySeconds)}</span>
            </span>
          </div>

          {otpError ? <ErrorBanner message={otpError} /> : null}
          {resendNotice ? (
            <p className="text-xs font-medium text-status-success-text">{resendNotice}</p>
          ) : null}

          <div className="space-y-2">
            <label htmlFor="otp-code-input" className="block text-xs font-semibold text-text-primary">
              6-digit OTP code
            </label>
            <input
              id="otp-code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              className="w-full h-[48px] px-4 rounded-sm border border-border-strong font-mono text-xl font-bold tracking-[0.4em] text-center text-text-primary tabular-nums"
            />

            {/* Segmented visual digit indicators */}
            <div className="grid grid-cols-6 gap-2 pt-1" aria-hidden="true">
              {Array.from({ length: 6 }, (_, idx) => {
                const char = otpCode[idx] ?? '';
                return (
                  <div
                    key={idx}
                    className={`h-10 rounded-sm border flex items-center justify-center font-mono text-base font-bold tabular-nums ${
                      char
                        ? 'border-storm-green bg-vivid-cyan-100/50 text-text-primary'
                        : 'border-border-subtle bg-surface-subtle text-text-muted'
                    }`}
                  >
                    {char || '•'}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="text-text-secondary">Didn&apos;t receive the email?</span>
            <button
              type="button"
              data-testid="otp-resend-button"
              disabled={resendCooldown > 0 || resendingOtp}
              onClick={() => void handleResendOtp()}
              className="inline-flex items-center gap-1.5 font-semibold text-accent-text disabled:text-text-muted disabled:cursor-not-allowed cursor-pointer tabular-nums"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${resendingOtp ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
