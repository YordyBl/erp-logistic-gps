import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { ApiError, api, isPlatformRole, type AuthSession } from './api/client.js';
import { LoginScreen } from './auth/LoginScreen.js';
import { BrandMark } from './components/BrandMark.js';
import { Button } from './components/ui/button.js';
import { Spinner } from './components/ui/spinner.js';
import { DriverWorkspace } from './delivery/DriverWorkspace.js';
import { EvidenceWorkspace } from './delivery/EvidenceWorkspace.js';
import { ControlTowerPage } from './management/ControlTowerPage.js';
import { CustomerCatalogPage } from './management/CustomerCatalogPage.js';
import { DeliveryOrderManagementPage } from './management/DeliveryOrderManagementPage.js';
import { DispatchDashboardPage } from './management/DispatchDashboardPage.js';
import { DispatchPlanningPage } from './management/DispatchPlanningPage.js';
import { DriverManagementPage } from './management/DriverManagementPage.js';
import { OrdersPage } from './management/OrdersPage.js';
import { ReportsPage } from './management/ReportsPage.js';
import { UserManagementPage } from './management/UserManagementPage.js';
import { TariffPage } from './management/tariffs/TariffPage.js';
import { ZonesPage } from './management/zones/ZonesPage.js';
import { VehicleManagementPage } from './management/VehicleManagementPage.js';
import { PlatformApp } from './platform/PlatformApp.js';
import { PLATFORM_BASE, PLATFORM_SEGMENT } from './platform/paths.js';
import { AppShell } from './shell/AppShell.js';
import { GlobalSearch, type SearchTarget } from './shell/GlobalSearch.js';
import { IncidentNotifications } from './shell/IncidentNotifications.js';
import { APP_BASE, canOpenView, orderPath, viewFromPath, viewPath, viewSegment, type OperatorView } from './shell/navigation.js';

/**
 * `/` belongs to the public site (still to come) and the ERP lives under `/app`.
 * The router itself is provided by `main.tsx` (and by `MemoryRouter` in tests).
 */
export function App() {
  return (
    <Routes>
      <Route path={`${APP_BASE}/*`} element={<ErpApp />} />
      <Route path="*" element={<Navigate to={APP_BASE} replace />} />
    </Routes>
  );
}

function ErpApp() {
  const navigate = useNavigate();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api.restoreSession()
      .then((restored) => { if (active) setSession(restored); })
      .catch(() => { if (active) setAuthError('No se pudo validar la sesión. Comprueba que el servicio esté disponible.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function signIn(email: string, password: string): Promise<void> {
    setAuthError(null);
    try {
      setSession(await api.login(email, password));
    } catch (error) {
      setAuthError(error instanceof ApiError && error.status === 401
        ? 'El correo o la contraseña no son correctos.'
        : 'No se pudo iniciar sesión. Inténtalo de nuevo.');
    }
  }

  async function signOut(): Promise<void> {
    await api.logout().catch(() => undefined);
    setSession(null);
    // The next account must not land on the previous one's screen.
    void navigate(APP_BASE, { replace: true });
  }

  if (loading) return <BootScreen />;
  if (session === null) return <LoginScreen onSubmit={signIn} error={authError} />;

  return <Workspace session={session} onSignOut={signOut} />;
}

function BootScreen() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4" role="status">
      <BrandMark />
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner aria-hidden="true" /> Preparando tu espacio de trabajo…</p>
    </div>
  );
}

function Workspace({ session, onSignOut }: { readonly session: AuthSession; readonly onSignOut: () => Promise<void> }) {
  const navigate = useNavigate();
  const activeView = viewFromPath(useLocation().pathname);

  // El equipo de ERP Logistic no opera ningún courier: solo ve el panel de plataforma.
  if (isPlatformRole(session.user.role)) {
    return (
      <Routes>
        <Route path={`${PLATFORM_SEGMENT}/*`} element={<PlatformApp session={session} onSignOut={() => void onSignOut()} />} />
        <Route path="*" element={<Navigate to={PLATFORM_BASE} replace />} />
      </Routes>
    );
  }

  if (session.user.role === 'DRIVER') {
    return (
      <AppShell session={session} activeView={activeView} pageId="mi-ruta" onSignOut={() => void onSignOut()}>
        <Routes>
          <Route index element={<DriverWorkspace client={api} />} />
          <Route path="*" element={<Navigate to={APP_BASE} replace />} />
        </Routes>
      </AppShell>
    );
  }

  return (
    <AppShell session={session} activeView={activeView} pageId={activeView} header={activeView !== 'zones' && activeView !== 'tariffs'}
      headerActions={(
        <div className="flex items-center gap-2">
          <GlobalSearch client={api} onOpen={(target) => void navigate(searchTargetPath(target))} />
          <IncidentNotifications client={api} refreshKey={activeView}
            onOpenOrder={(code) => void navigate(orderPath(code))} onOpenDispatch={() => void navigate(viewPath('routes'))} />
        </div>
      )}
      onSignOut={() => void onSignOut()}>
      <OperatorRoutes session={session} />
    </AppShell>
  );
}

/** Pantalla que muestra lo elegido en el buscador global; las listas abren con la búsqueda escrita. */
function searchTargetPath(target: SearchTarget): string {
  const withQuery = (view: OperatorView, query: string) => `${viewPath(view)}?${new URLSearchParams({ q: query }).toString()}`;
  switch (target.kind) {
    case 'order': return orderPath(target.publicCode);
    case 'route': return withQuery(target.inProgress ? 'control-tower' : 'routes', target.publicCode);
    case 'driver': return withQuery('drivers', target.query);
    case 'vehicle': return withQuery('vehicles', target.query);
    case 'customer': return withQuery('customers', target.query);
  }
}

function OperatorRoutes({ session }: { readonly session: AuthSession }) {
  const navigate = useNavigate();
  const goTo = (view: OperatorView) => () => void navigate(viewPath(view));
  // La clave vuelve a montar la pantalla cuando el buscador global trae otra búsqueda a la misma lista.
  const initialQuery = useSearchParams()[0].get('q') ?? '';

  return (
    <Routes>
      <Route index element={(
        <DispatchDashboardPage client={api} userName={session.user.email.split('@')[0] ?? ''} onOpenOrders={goTo('orders')}
          onOpenDispatch={goTo('routes')} onOpenControlTower={goTo('control-tower')} />
      )} />
      <Route path={viewSegment('control-tower')} element={<ControlTowerPage key={initialQuery} client={api} initialQuery={initialQuery} />} />
      <Route path={`${viewSegment('orders')}/:codigo?`} element={<OrdersRoute />} />
      <Route path={viewSegment('orders-manage')} element={(
        <>
          <div>
            <Button variant="ghost" onClick={goTo('orders')}>
              <ArrowLeft data-icon="inline-start" aria-hidden="true" /> Volver a pedidos
            </Button>
          </div>
          <DeliveryOrderManagementPage client={api} />
        </>
      )} />
      <Route path={viewSegment('routes')} element={<DispatchPlanningPage key={initialQuery} client={api} initialQuery={initialQuery} />} />
      <Route path={viewSegment('drivers')} element={<DriverManagementPage key={initialQuery} client={api} canBindAccounts={session.user.role === 'ADMIN'} initialQuery={initialQuery} />} />
      <Route path={viewSegment('vehicles')} element={<VehicleManagementPage key={initialQuery} client={api} initialQuery={initialQuery} />} />
      <Route path={viewSegment('customers')} element={<CustomerCatalogPage key={initialQuery} client={api} initialQuery={initialQuery} />} />
      <Route path={viewSegment('evidence')} element={<EvidenceWorkspace client={api} />} />
      {canOpenView('reports', session.user.role) && (
        <Route path={viewSegment('reports')} element={<ReportsPage client={api} />} />
      )}
      {canOpenView('zones', session.user.role) && (
        <Route path={viewSegment('zones')} element={<ZonesPage client={api} canEdit={session.user.role === 'ADMIN'} />} />
      )}
      {canOpenView('tariffs', session.user.role) && (
        <Route path={viewSegment('tariffs')} element={<TariffPage client={api} canEdit={session.user.role === 'ADMIN'} />} />
      )}
      {canOpenView('users', session.user.role) && (
        <Route path={viewSegment('users')} element={<UserManagementPage client={api} currentUserId={session.user.id} />} />
      )}
      <Route path="*" element={<Navigate to={APP_BASE} replace />} />
    </Routes>
  );
}

/** Pedidos with the order detail driven by `/app/pedidos/:codigo`, so it can be shared and reloaded. */
function OrdersRoute() {
  const navigate = useNavigate();
  const { codigo } = useParams();
  return (
    <OrdersPage client={api} selectedCode={codigo ?? null}
      onSelectOrder={(code) => void navigate(code === null ? viewPath('orders') : orderPath(code))}
      onManage={() => void navigate(viewPath('orders-manage'))} />
  );
}
