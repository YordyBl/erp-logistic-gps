import { Building2, CalendarClock, History, LayoutList, UsersRound, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import type { AuthSession } from '../api/client.js';
import { BrandMark } from '../components/BrandMark.js';
import { Badge } from '../components/ui/badge.js';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar,
} from '../components/ui/sidebar.js';
import { TooltipProvider } from '../components/ui/tooltip.js';
import { NavUser } from '../shell/NavUser.js';
import { PageErrorBoundary } from '../shell/PageErrorBoundary.js';
import { platformPath, REQUESTS_SEGMENT, SEGMENT_PARAM, type PlatformView } from './paths.js';
import type { PlatformClient } from './types.js';

interface PlatformNavItem {
  readonly id: PlatformView | 'requests';
  readonly label: string;
  readonly icon: LucideIcon;
  readonly to: string;
}

const NAV_GROUPS: readonly { readonly label: string; readonly items: readonly PlatformNavItem[] }[] = [
  { label: 'Clientes', items: [
    { id: 'companies', label: 'Empresas', icon: Building2, to: platformPath('companies') },
    { id: 'requests', label: 'Solicitudes de prueba', icon: CalendarClock, to: `${platformPath('companies')}?${SEGMENT_PARAM}=${REQUESTS_SEGMENT}` },
  ] },
  { label: 'Producto', items: [
    { id: 'plans', label: 'Planes', icon: LayoutList, to: platformPath('plans') },
  ] },
  { label: 'Equipo', items: [
    { id: 'users', label: 'Usuarios de plataforma', icon: UsersRound, to: platformPath('users') },
    { id: 'history', label: 'Historial', icon: History, to: platformPath('history') },
  ] },
];

/** Qué ítem del menú corresponde a la URL; las solicitudes son Empresas con su filtro. */
function activeItem(pathname: string, search: string): PlatformNavItem['id'] | null {
  if (pathname.startsWith(platformPath('companies'))) {
    return new URLSearchParams(search).get(SEGMENT_PARAM) === REQUESTS_SEGMENT ? 'requests' : 'companies';
  }
  for (const view of ['plans', 'users', 'history'] as const) {
    if (pathname.startsWith(platformPath(view))) return view;
  }
  return null;
}

/** Marco del panel de plataforma: el mismo sidebar de shadcn que el ERP, con su propia navegación. */
export function PlatformShell({ client, user, onSignOut, children }: {
  readonly client: PlatformClient;
  readonly user: AuthSession['user'];
  readonly onSignOut: () => void;
  readonly children: ReactNode;
}) {
  const location = useLocation();
  const active = activeItem(location.pathname, location.search);

  return (
    <TooltipProvider>
      <SidebarProvider>
        <PlatformSidebar client={client} user={user} onSignOut={onSignOut} active={active} refreshKey={`${location.pathname}${location.search}`} />
        <SidebarInset className="min-w-0">
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Badge variant="warning">Datos de ejemplo</Badge>
          </header>
          <main className="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6" id={`plataforma-${active ?? 'inicio'}`}>
            <PageErrorBoundary key={active}>{children}</PageErrorBoundary>
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

function PlatformSidebar({ client, user, onSignOut, active, refreshKey }: {
  readonly client: PlatformClient;
  readonly user: AuthSession['user'];
  readonly onSignOut: () => void;
  readonly active: PlatformNavItem['id'] | null;
  /** Cambia al navegar, para que el número de solicitudes siga al día tras responder una. */
  readonly refreshKey: string;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const [requests, setRequests] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    client.listCompanies()
      .then((companies) => { if (alive) setRequests(companies.filter((company) => company.trialRequest !== null).length); })
      .catch(() => { if (alive) setRequests(null); });
    return () => { alive = false; };
  }, [client, refreshKey]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <BrandMark subtitle="Plataforma" className="p-2 group-data-[collapsible=icon]:p-0" />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Navegación de la plataforma">
          {NAV_GROUPS.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none">{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map(({ id, label, icon: Icon, to }) => (
                    <SidebarMenuItem key={id}>
                      <SidebarMenuButton asChild tooltip={label} isActive={active === id}>
                        <Link to={to} aria-current={active === id ? 'page' : undefined} onClick={() => { if (isMobile) setOpenMobile(false); }}>
                          <Icon aria-hidden="true" /> <span>{label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {id === 'requests' && requests !== null && requests > 0 && (
                        <SidebarMenuBadge aria-label={`${requests} sin responder`}>{requests}</SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} onSignOut={onSignOut} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
