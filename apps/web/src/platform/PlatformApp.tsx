import { Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router';

import type { AuthSession } from '../api/client.js';
import { AuditLogPage } from './AuditLogPage.js';
import { CompaniesPage } from './CompaniesPage.js';
import { platformApi } from './mockPlatformApi.js';
import { companyPath, platformPath, platformSegment, SEGMENT_PARAM } from './paths.js';
import { PlansPage } from './PlansPage.js';
import { PlatformShell } from './PlatformShell.js';
import { PlatformUsersPage } from './PlatformUsersPage.js';
import { isCompanySegment } from './rules.js';
import type { PlatformClient } from './types.js';

/**
 * Panel de plataforma bajo `/app/plataforma`, para SUPERADMIN y SUPPORT. Soporte ve y ayuda, pero no
 * cambia planes, no suspende ni invita. `client` es el de prueba hasta que la API tenga empresas y planes.
 */
export function PlatformApp({ session, onSignOut, client = platformApi }: {
  readonly session: AuthSession;
  readonly onSignOut: () => void;
  readonly client?: PlatformClient;
}) {
  const canManage = session.user.role === 'SUPERADMIN';
  return (
    <PlatformShell client={client} user={session.user} onSignOut={onSignOut}>
      <Routes>
        <Route index element={<Navigate to={platformPath('companies')} replace />} />
        <Route path={`${platformSegment('companies')}/:companyId?`} element={<CompaniesRoute client={client} canManage={canManage} />} />
        <Route path={platformSegment('plans')} element={<PlansPage client={client} canManage={canManage} />} />
        <Route path={platformSegment('users')} element={<PlatformUsersPage client={client} canManage={canManage} />} />
        <Route path={platformSegment('history')} element={<AuditLogPage client={client} />} />
        <Route path="*" element={<Navigate to={platformPath('companies')} replace />} />
      </Routes>
    </PlatformShell>
  );
}

/** El filtro y la empresa abierta van en la URL, para compartirlos y volver con el botón atrás. */
function CompaniesRoute({ client, canManage }: { readonly client: PlatformClient; readonly canManage: boolean }) {
  const navigate = useNavigate();
  const { companyId } = useParams();
  const [params] = useSearchParams();
  const raw = params.get(SEGMENT_PARAM);
  const segment = raw !== null && isCompanySegment(raw) ? raw : 'all';
  const query = (next: string) => (next === 'all' ? '' : `?${new URLSearchParams({ [SEGMENT_PARAM]: next }).toString()}`);

  return (
    <CompaniesPage client={client} canManage={canManage} segment={segment} selectedId={companyId ?? null}
      onSegmentChange={(next) => void navigate(`${platformPath('companies')}${query(next)}`)}
      onSelect={(id) => void navigate(`${id === null ? platformPath('companies') : companyPath(id)}${query(segment)}`)} />
  );
}
