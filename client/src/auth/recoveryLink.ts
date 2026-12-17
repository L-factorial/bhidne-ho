export type RecoveryLink = { purpose: 'verify_email' | 'reset_password'; token: string };
export function readRecoveryLink(value: string, expectedOrigin?: string): RecoveryLink | null {
  try {
    const url = new URL(value);
    const params = new URLSearchParams(url.hash.slice(1));
    const purpose = params.get('recovery'); const token = params.get('token');
    if (url.pathname === '/verify-email/') {
      if (purpose !== 'verify_email' || url.username || url.password ||
          (expectedOrigin && url.origin !== expectedOrigin) ||
          params.getAll('token').length !== 1 || params.getAll('recovery').length !== 1) return null;
    } else if (url.pathname !== '/' && !(url.protocol === 'bhidneho:' && url.hostname === 'recover')) return null;
    if ((purpose === 'verify_email' || purpose === 'reset_password') && token && /^[A-Za-z0-9_-]{43}$/.test(token)) return { purpose, token };
  } catch { /* Malformed links are not recovery links. */ }
  return null;
}
