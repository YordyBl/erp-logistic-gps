/** @vitest-environment jsdom */

import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import type { AuthSession, PlatformRole } from '../api/client.js';

import { setupUser } from '../test/ui.js';
import { createMockPlatformClient } from './mockPlatformApi.js';
import { PLATFORM_BASE } from './paths.js';
import { PlatformApp } from './PlatformApp.js';

function session(role: PlatformRole): AuthSession {
  return {
    accessToken: 'token', accessTokenExpiresAt: '2026-12-05T20:00:00.000Z', refreshTokenExpiresAt: '2026-12-12T20:00:00.000Z',
    user: { id: 'pu-1', organizationId: 'org-platform', email: 'luis@erplogistic.demo', role },
  };
}

function renderAt(path: string, role: PlatformRole = 'SUPERADMIN') {
  const client = createMockPlatformClient({ delayMs: 0 });
  render(
    <MemoryRouter initialEntries={[`${PLATFORM_BASE}/${path}`]}>
      <Routes>
        <Route path={`${PLATFORM_BASE}/*`} element={<PlatformApp session={session(role)} onSignOut={() => undefined} client={client} />} />
      </Routes>
    </MemoryRouter>,
  );
  return { user: setupUser(), client };
}

afterEach(cleanup);

describe('PlatformApp', () => {
  it('filters companies by segment and finds one by RUC', async () => {
    const { user } = renderAt('empresas');
    const table = await screen.findByRole('table', { name: 'Empresas' });
    expect(within(table).getByText('Reparto Surco Go')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^En prueba/ }));
    const trials = await screen.findByRole('table', { name: 'Empresas' });
    expect(within(trials).queryByText('Reparto Surco Go')).toBeNull();
    expect(within(trials).getByText('Courier Los Olivos')).toBeTruthy();

    await user.type(screen.getByRole('textbox', { name: 'Buscar por nombre o RUC' }), '10456789012');
    expect(within(trials).getByText('Courier Los Olivos')).toBeTruthy();
    expect(within(trials).queryByText('Rápido Sur Courier')).toBeNull();
  });

  it('extends a trial from its request and records it in the company history', async () => {
    const { user } = renderAt('empresas/cmp-los-olivos');
    const request = await screen.findByRole('form', { name: 'Solicitud de más días de prueba' });
    expect(within(request).getByText(/Prórroga 2 de 2: es la última permitida/)).toBeTruthy();

    // Sin motivo no se alarga: queda en el historial.
    await user.click(within(request).getByRole('button', { name: /^Alargar hasta el/ }));
    expect(within(request).getByText('Escribe el motivo: queda en el historial.')).toBeTruthy();

    await user.type(within(request).getByRole('textbox', { name: /Motivo/ }), 'Probar cierre de caja');
    await user.click(within(request).getByRole('button', { name: /^Alargar hasta el/ }));

    expect(await screen.findByText(/La prueba de Courier Los Olivos sigue hasta el/)).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Solicitud de más días de prueba' })).toBeNull();
    expect(await screen.findByText(/Prórroga 2 de 2 · «Probar cierre de caja»/)).toBeTruthy();
  });

  it('cycles a module level in a plan and publishes a new version', async () => {
    const { user } = renderAt('planes');
    await user.click(await screen.findByRole('button', { name: 'Novedades en Prueba gratis: No incluido. Cambiar' }));

    expect(screen.getByRole('button', { name: 'Novedades en Prueba gratis: Completo. Cambiar' })).toBeTruthy();
    expect(screen.getByText('Cambios sin guardar')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Publicar versión' }));
    expect(await screen.findByText(/Se publicó la versión 2/)).toBeTruthy();
    expect(screen.getByText('Publicada · versión 2')).toBeTruthy();
  });

  it('invites a platform user, who waits for the invitation', async () => {
    const { user } = renderAt('usuarios');
    await screen.findByRole('table', { name: 'Usuarios de plataforma' });
    await user.click(screen.getByRole('button', { name: 'Invitar usuario' }));

    await user.type(screen.getByRole('textbox', { name: 'Nombre completo' }), 'Lucía Vega');
    await user.type(screen.getByRole('textbox', { name: 'Correo' }), 'lucia@erplogistic.demo');
    await user.click(screen.getByRole('combobox', { name: 'Rol' }));
    await user.click(await screen.findByRole('option', { name: 'Soporte' }));
    await user.click(screen.getByRole('button', { name: 'Enviar invitación' }));

    expect(await screen.findByText(/Se envió la invitación a lucia@erplogistic.demo/)).toBeTruthy();
    const row = within(screen.getByRole('table', { name: 'Usuarios de plataforma' })).getByText('Lucía Vega').closest('tr')!;
    expect(within(row).getByText('Invitación enviada')).toBeTruthy();
  });

  it('filters the history by kind', async () => {
    const { user } = renderAt('historial');
    await screen.findByText(/Mostrando/);
    await user.click(screen.getByRole('button', { name: /^Suspensiones/ }));

    expect(screen.getByText('Mostrando 1 de 14')).toBeTruthy();
    expect(screen.getByText('Rutas del Este')).toBeTruthy();
    expect(screen.queryByText('Courier Los Olivos')).toBeNull();
  });

  it('lets SUPPORT answer trial requests but not change plans, suspend or invite', async () => {
    renderAt('empresas/cmp-los-olivos', 'SUPPORT');
    await screen.findByRole('form', { name: 'Solicitud de más días de prueba' });
    expect(screen.queryByRole('button', { name: 'Cambiar plan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suspender' })).toBeNull();
    cleanup();

    renderAt('planes', 'SUPPORT');
    expect(await screen.findByText('Solo lectura: solo Superadmin edita planes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publicar versión' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Novedades en Prueba gratis: No incluido. Cambiar' }) as HTMLButtonElement).matches(':disabled')).toBe(true);
    cleanup();

    renderAt('usuarios', 'SUPPORT');
    await screen.findByRole('table', { name: 'Usuarios de plataforma' });
    expect(screen.queryByRole('button', { name: 'Invitar usuario' })).toBeNull();
  });
});
