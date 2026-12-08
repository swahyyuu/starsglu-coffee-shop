interface MailpitAddress {
  Address?: string;
  Name?: string;
}

interface MailpitMessageSummary {
  ID: string;
  To?: MailpitAddress[];
  Subject?: string;
  Snippet?: string;
  Created?: string;
}

interface MailpitMessagesResponse {
  messages?: MailpitMessageSummary[];
}

interface MailpitMessageDetail {
  ID: string;
  Text?: string;
  HTML?: string;
}

const OTP_CODE_MATCHER = /\b(\d{6})\b/;

export async function fetchLatestOtpForEmail(
  email: string,
  mailpitBaseUrl = process.env.MAILPIT_URL ?? 'http://localhost:8025',
  timeoutMs = 15_000,
): Promise<string> {
  const normalizedBase = mailpitBaseUrl.replace(/\/+$/, '');
  const targetEmail = email.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${normalizedBase}/api/v1/messages?limit=50`);
    if (listRes.ok) {
      const payload = (await listRes.json()) as MailpitMessagesResponse;
      const match = (payload.messages ?? []).find((msg) =>
        (msg.To ?? []).some((recipient) => recipient.Address?.toLowerCase() === targetEmail),
      );

      if (match) {
        const detailRes = await fetch(`${normalizedBase}/api/v1/message/${match.ID}`);
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as MailpitMessageDetail;
          const bodyText = detail.Text ?? match.Snippet ?? detail.HTML ?? '';
          const otpMatch = bodyText.match(OTP_CODE_MATCHER);
          if (otpMatch?.[1]) {
            return otpMatch[1];
          }
        }
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for 6-digit OTP email in Mailpit for ${email}`);
}
