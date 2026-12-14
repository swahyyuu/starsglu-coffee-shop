import nodemailer, { type Transporter } from 'nodemailer';
import { isProductionEnv, resolveEnvValue } from './config.js';

export interface Mailer {
  sendStaffOtpEmail(to: string, username: string, otp: string): Promise<void>;
}

export interface SmtpMailerConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
}

export function createSmtpMailer(config: SmtpMailerConfig = {}): Mailer {
  const host = config.host ?? resolveEnvValue('SMTP_HOST', 'localhost');
  const port = config.port ?? Number(resolveEnvValue('SMTP_PORT', '1025'));
  const user =
    config.user ??
    (isProductionEnv() ? resolveEnvValue('SMTP_USER', '') : (process.env.SMTP_USER ?? ''));
  const pass =
    config.pass ??
    (isProductionEnv() ? resolveEnvValue('SMTP_PASS', '') : (process.env.SMTP_PASS ?? ''));
  const from = config.from ?? resolveEnvValue('SMTP_FROM', 'noreply@starsglu.local');

  const transporter: Transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });

  return {
    async sendStaffOtpEmail(to: string, username: string, otp: string): Promise<void> {
      await transporter.sendMail({
        from,
        to,
        subject: 'StarsGlu Cafe — Staff Account Email Verification OTP',
        text: [
          `Hello ${username},`,
          '',
          `Your 6-digit StarsGlu Cafe staff verification OTP code is: ${otp}`,
          '',
          'This verification code expires in 10 minutes.',
          'Please share or enter this code in the StarsGlu Admin onboarding modal to activate your account.',
        ].join('\n'),
        html: `
          <div style="font-family: Arial, Helvetica, sans-serif; color: #0F282F; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="margin: 0 0 12px;">StarsGlu Cafe Staff Verification</h2>
            <p style="margin: 0 0 16px;">Hello <strong>${username}</strong>,</p>
            <p style="margin: 0 0 12px;">Use the 6-digit verification code below to activate your staff account:</p>
            <div style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; padding: 14px 18px; background: #F0FCFC; border: 1px solid #007A7C; border-radius: 8px; text-align: center; color: #0F282F;">
              ${otp}
            </div>
            <p style="margin: 16px 0 0; font-size: 13px; color: #4A6067;">
              This code expires in 10 minutes.
            </p>
          </div>
        `,
      });
    },
  };
}
