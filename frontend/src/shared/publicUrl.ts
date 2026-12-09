/** Resolves the active deployment origin for customer-facing QR links without hardcoded localhost/IPs. */
export function resolvePublicAppOrigin(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL ?? '').trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  return typeof window !== 'undefined' ? window.location.origin : '';
}
