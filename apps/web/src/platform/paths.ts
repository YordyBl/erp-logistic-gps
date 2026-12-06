import { APP_BASE } from '../shell/navigation.js';

/** Segmento del panel de plataforma dentro de `/app`; solo lo abren SUPERADMIN y SUPPORT. */
export const PLATFORM_SEGMENT = 'plataforma';
export const PLATFORM_BASE = `${APP_BASE}/${PLATFORM_SEGMENT}`;

export type PlatformView = 'companies' | 'plans' | 'users' | 'history';

const SEGMENTS: Record<PlatformView, string> = {
  companies: 'empresas',
  plans: 'planes',
  users: 'usuarios',
  history: 'historial',
};

/** Segmento relativo de una vista, para `<Route path>`. */
export function platformSegment(view: PlatformView): string {
  return SEGMENTS[view];
}

export function platformPath(view: PlatformView): string {
  return `${PLATFORM_BASE}/${SEGMENTS[view]}`;
}

export function companyPath(companyId: string): string {
  return `${platformPath('companies')}/${encodeURIComponent(companyId)}`;
}

/** Parámetro de la URL con el filtro de Empresas; «Solicitudes de prueba» es ese filtro. */
export const SEGMENT_PARAM = 'segmento';
export const REQUESTS_SEGMENT = 'requests';
