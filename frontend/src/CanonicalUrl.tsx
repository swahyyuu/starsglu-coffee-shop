import { useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { SGC_CODE_REGEX, TABLE_CODE_REGEX, type MenuResponse } from '@starsglu/contracts';
import { apiFetch } from './shared/apiClient';
import { getHomeRouteForRole } from './surfaces/auth/roleHome';
import { useAuth } from './surfaces/auth/useAuth';

/**
 * Rule D1 — strict canonical URLs.
 * Allowlist: `/menu?table=T01..T20` (active tables only), `/check-order?code=SGC-XXXXXX`,
 * and `/login?reason=timeout`. Every other query string is stripped with a `replace` navigation.
 */
const SYSTEM_TABLE_PARAMS = new Set(['COUNTER', 'TAKE_AWAY']);

function readAllowedTable(pathname: string, params: URLSearchParams): string | null {
  if (pathname !== '/menu') return null;
  const raw = params.get('table');
  if (!raw) return null;
  const normalized = raw.trim().toUpperCase();
  if (SYSTEM_TABLE_PARAMS.has(normalized)) return null;
  return TABLE_CODE_REGEX.test(normalized) ? normalized : null;
}

export function CanonicalUrlGuard() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!search) return;
    const params = new URLSearchParams(search);
    const keys = Array.from(params.keys());

    if (pathname === '/login') {
      if (keys.length === 1 && params.get('reason') === 'timeout') return;
      navigate(pathname, { replace: true, state });
      return;
    }

    if (pathname === '/check-order') {
      const rawCode = params.get('code');
      const normalizedCode = rawCode ? rawCode.trim().toUpperCase() : '';
      if (normalizedCode && SGC_CODE_REGEX.test(normalizedCode)) {
        const canonicalCheckSearch = `?code=${normalizedCode}`;
        if (search !== canonicalCheckSearch) {
          navigate({ pathname, search: canonicalCheckSearch }, { replace: true, state });
        }
        return;
      }
      navigate(pathname, { replace: true, state });
      return;
    }

    const table = readAllowedTable(pathname, params);
    if (!table) {
      navigate(pathname, { replace: true, state });
      return;
    }

    const canonicalSearch = `?table=${table}`;
    if (search !== canonicalSearch) {
      navigate({ pathname, search: canonicalSearch }, { replace: true, state });
    }

    // Validate against live active tables; deactivated/unknown tables fall back to clean /menu.
    let cancelled = false;
    apiFetch<MenuResponse>('/api/v1/menu')
      .then((menu) => {
        if (cancelled) return;
        if (!menu.tables.some((t) => t.is_active && t.table_code === table)) {
          navigate('/menu', { replace: true, state });
        }
      })
      .catch(() => {
        if (!cancelled) navigate('/menu', { replace: true, state });
      });
    return () => {
      cancelled = true;
    };
  }, [pathname, search, state, navigate]);

  return null;
}

/** Wildcard fallback: unknown paths never render stale pages. */
export function UnknownRouteRedirect() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const isStaffArea = pathname.startsWith('/admin') || pathname.startsWith('/cashier');
  return <Navigate to={user && isStaffArea ? getHomeRouteForRole(user.role) : '/'} replace />;
}
