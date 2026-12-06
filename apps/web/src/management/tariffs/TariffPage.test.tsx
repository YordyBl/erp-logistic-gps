// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError, type CoverageZone, type FreightQuote, type TariffSurcharges, type TariffVersion, type TariffZonePrices,
} from '../../api/client.js';
import { SidebarProvider } from '../../components/ui/sidebar.js';
import { chooseOption, setupUser } from '../../test/ui.js';
import { TariffPage } from './TariffPage.js';
import { fromPriceDraft, textToCents } from './tariffs.js';

afterEach(cleanup);

/** La pantalla dentro del menú lateral de la app, que da el botón del menú en el celular. */
function renderPage(page: ReactElement) {
  return render(<SidebarProvider>{page}</SidebarProvider>);
}

function zone(id: string, name: string, status: CoverageZone['status'] = 'ACTIVE'): CoverageZone {
  return {
    id, name, color: '#0c7a4b', priority: 1, status, geometry: null, pendingGeometry: null,
    createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-05T10:00:00.000Z',
  };
}

const ZONES = [zone('sur', 'Sur'), zone('norte', 'Norte'), zone('nueva', 'Nueva', 'DRAFT')];

function prices(zoneId: string, base = 1000): TariffZonePrices {
  return { zoneId, upTo1KgCents: base, upTo3KgCents: base + 100, upTo5KgCents: base + 250, upTo10KgCents: base + 400, extraKgCents: 120 };
}

const SURCHARGES: TariffSurcharges = {
  codPercentBp: 250, codMinimumCents: 100, retryPercentBp: 5000, returnPercentBp: 10000,
  outOfWindowCents: 400, fragileCents: 200, sameDayCents: 500,
};

function version(overrides: Partial<TariffVersion>): TariffVersion {
  return {
    id: 'v1', number: 1, stage: 'CURRENT', effectiveFrom: '2026-11-01', prices: [prices('sur'), prices('norte')], surcharges: SURCHARGES,
    createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z', publishedAt: '2026-11-01T10:00:00.000Z',
    ...overrides,
  };
}

const QUOTE: FreightQuote = {
  versionId: 'v1', versionNumber: 1, zoneId: 'sur', billableWeightKg: 6.4, bracketUpToKg: 10,
  baseCents: 1400, extraKg: 0, extraCents: 0, codCents: 250, totalCents: 1650,
};

function client(versions: TariffVersion[]) {
  let stored = versions;
  return {
    listCoverageZones: vi.fn(async () => ZONES),
    listTariffVersions: vi.fn(async () => stored),
    createTariffDraft: vi.fn(async () => {
      const draft = version({ id: 'v2', number: 2, stage: 'DRAFT', effectiveFrom: null, publishedAt: null });
      stored = [draft, ...stored];
      return draft;
    }),
    updateTariffDraft: vi.fn(async (rows: readonly TariffZonePrices[], surcharges: TariffSurcharges) => {
      const saved = version({ id: 'v2', number: 2, stage: 'DRAFT', effectiveFrom: null, publishedAt: null, prices: rows, surcharges });
      stored = stored.map((item) => (item.id === saved.id ? saved : item));
      return saved;
    }),
    publishTariffDraft: vi.fn<(effectiveFrom: string) => Promise<TariffVersion>>(),
    discardTariffDraft: vi.fn(async () => {
      stored = stored.filter((item) => item.stage !== 'DRAFT');
    }),
    quoteFreight: vi.fn(async () => QUOTE),
  };
}

describe('TariffPage', () => {
  it('lets an admin edit a draft, shows the old price and saves before publishing', async () => {
    const user = setupUser();
    const api = client([version({})]);
    api.publishTariffDraft.mockResolvedValue(version({ id: 'v2', number: 2, stage: 'SCHEDULED', effectiveFrom: '2026-12-31' }));
    renderPage(<TariffPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Editar tarifas' }));
    const cell = await screen.findByRole('textbox', { name: 'Sur, 1–3 kg' });
    expect(cell).toHaveProperty('value', '11.00');
    expect(screen.queryByRole('textbox', { name: /^Nueva,/ })).toBeNull();

    await user.clear(cell);
    await user.type(cell, '11.5');
    expect(screen.getByText('antes 11.00')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Publicar' }));
    const sheet = await screen.findByRole('form', { name: 'Publicar el tarifario' });
    await user.click(within(sheet).getByRole('button', { name: 'Publicar' }));

    await waitFor(() => expect(api.publishTariffDraft).toHaveBeenCalled());
    expect(api.updateTariffDraft.mock.calls[0]?.[0]).toContainEqual({ ...prices('sur'), upTo3KgCents: 1150 });
    // Tras publicar vuelve a leer las versiones: al cargar, al crear el borrador y al publicar.
    await waitFor(() => expect(api.listTariffVersions).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('form', { name: 'Publicar el tarifario' })).toBeNull();
  });

  it('edits the surcharges in the draft and saves them with the prices', async () => {
    const user = setupUser();
    const api = client([version({})]);
    renderPage(<TariffPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Editar tarifas' }));
    const fragile = await screen.findByRole('textbox', { name: 'Paquete frágil' });
    expect(fragile).toHaveProperty('value', '2.00');
    await user.clear(fragile);
    await user.type(fragile, '2.5');
    expect(screen.getByText('antes 2.00')).toBeTruthy();

    const cod = screen.getByRole('textbox', { name: 'Comisión de contraentrega' });
    await user.clear(cod);
    await user.type(cod, '3');
    await user.click(screen.getByRole('button', { name: 'Guardar borrador' }));

    await waitFor(() => expect(api.updateTariffDraft).toHaveBeenCalled());
    expect(api.updateTariffDraft.mock.calls[0]?.[1]).toEqual({ ...SURCHARGES, fragileCents: 250, codPercentBp: 300 });
  });

  it('does not save a percentage above 100', async () => {
    const user = setupUser();
    const api = client([version({})]);
    renderPage(<TariffPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Editar tarifas' }));
    const retry = await screen.findByRole('textbox', { name: 'Reintento' });
    await user.clear(retry);
    await user.type(retry, '150');
    await user.click(screen.getByRole('button', { name: 'Guardar borrador' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('hasta 100'));
    expect(api.updateTariffDraft).not.toHaveBeenCalled();
  });

  it('names the active zones that still lack a price when publishing fails', async () => {
    const user = setupUser();
    const api = client([version({ id: 'v2', number: 2, stage: 'DRAFT', effectiveFrom: null, publishedAt: null })]);
    api.publishTariffDraft.mockRejectedValue(
      new ApiError('missing', 409, 'TARIFF_INVARIANT_VIOLATION', { field: 'prices', zoneIds: ['norte'] }),
    );
    renderPage(<TariffPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Publicar' }));
    const sheet = await screen.findByRole('form', { name: 'Publicar el tarifario' });
    await user.click(within(sheet).getByRole('button', { name: 'Publicar' }));

    expect(await within(sheet).findByText('Faltan precios en Norte. Toda zona activa necesita sus cinco precios.')).toBeTruthy();
  });

  it('asks before discarding the draft', async () => {
    const user = setupUser();
    const api = client([version({}), version({ id: 'v2', number: 2, stage: 'DRAFT', effectiveFrom: null, publishedAt: null })]);
    renderPage(<TariffPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Descartar borrador' }));
    await user.click(await screen.findByRole('button', { name: 'Descartar' }));

    expect(await screen.findByRole('button', { name: 'Editar tarifas' })).toBeTruthy();
    expect(api.discardTariffDraft).toHaveBeenCalledTimes(1);
  });

  it('shows the current prices, not the scheduled ones', async () => {
    const api = client([
      version({ id: 'v2', number: 2, stage: 'SCHEDULED', effectiveFrom: '2026-12-31', prices: [prices('sur', 2000)] }),
      version({}),
    ]);
    renderPage(<TariffPage client={api} canEdit={false} />);

    const cell = await screen.findByRole('textbox', { name: 'Sur, Hasta 1 kg' });
    expect(cell).toHaveProperty('value', '10.00');
  });

  it('shows an operator the current prices read-only and lets them simulate', async () => {
    const user = setupUser();
    const api = client([version({})]);
    renderPage(<TariffPage client={api} canEdit={false} />);

    expect(await screen.findByRole('textbox', { name: 'Sur, Hasta 1 kg' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Editar tarifas' })).toBeNull();

    await chooseOption(user, screen.getByRole('combobox', { name: 'Zona del destino' }), 'Sur');
    await user.type(screen.getByRole('textbox', { name: 'Peso (kg)' }), '6.4');
    await user.type(screen.getByRole('textbox', { name: 'Cobrar (S/)' }), '100');
    await user.click(screen.getByRole('button', { name: 'Calcular flete' }));

    const result = await screen.findByRole('region', { name: 'Vigente · versión 1' });
    expect(api.quoteFreight).toHaveBeenCalledWith({ zoneId: 'sur', weightKg: 6.4, versionId: 'v1', codAmountCents: 10000 });
    expect(within(result).getByText('Base 5–10 kg')).toBeTruthy();
    expect(within(result).getByText('Comisión de contraentrega')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Paquete frágil' })).toHaveProperty('disabled', true);

    await user.click(screen.getByRole('tab', { name: 'Historial de versiones' }));
    const history = await screen.findByRole('tabpanel', { name: 'Historial de versiones' });
    expect(within(history).getByText('Vigente')).toBeTruthy();
  });
});

describe('price cells', () => {
  it('reads soles with dot or comma and refuses anything else', () => {
    expect([textToCents('11'), textToCents('11,5'), textToCents(' 9.05 '), textToCents(''), textToCents('1.234')]).toEqual([
      1100, 1150, 905, null, undefined,
    ]);
    expect(fromPriceDraft({ sur: { upTo1KgCents: 'x', upTo3KgCents: '', upTo5KgCents: '', upTo10KgCents: '', extraKgCents: '' } })).toBeNull();
  });
});
