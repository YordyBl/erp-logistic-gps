import { describe, expect, it } from 'vitest';

import type { TariffZone } from '../application/ports.js';
import { buildTariffsModule } from '../composition/composition-root.js';
import { TariffInvariantError, TariffNotFoundError, TariffValidationError } from '../domain/errors.js';
import { codCommission, quoteFreight } from '../domain/freight.js';
import { EMPTY_SURCHARGES, type Surcharges, type ZonePrices } from '../domain/TariffVersion.js';

const ORG = '0b7f2b4e-6a4c-4c1e-9a52-3f1d2c3b4a51';
const SUR = '1c7f2b4e-6a4c-4c1e-9a52-3f1d2c3b4a52';
const NORTE = '2c7f2b4e-6a4c-4c1e-9a52-3f1d2c3b4a53';
const PAUSED = '3c7f2b4e-6a4c-4c1e-9a52-3f1d2c3b4a54';

const SURCHARGES: Surcharges = {
  codPercentBp: 250,
  codMinimumCents: 100,
  retryPercentBp: 5000,
  returnPercentBp: 10000,
  outOfWindowCents: 400,
  fragileCents: 200,
  sameDayCents: 500,
};

function prices(zoneId: string, base = 1000): ZonePrices {
  return {
    zoneId,
    upTo1KgCents: base,
    upTo3KgCents: base + 100,
    upTo5KgCents: base + 250,
    upTo10KgCents: base + 400,
    extraKgCents: 120,
  };
}

/** A module whose clock the test moves; 15:00 UTC is 10:00 in Lima. */
function setup(zones: TariffZone[] = [{ id: SUR, active: true }, { id: NORTE, active: true }, { id: PAUSED, active: false }]) {
  const clock = { at: '2026-12-06T15:00:00.000Z', now() { return this.at; } };
  let sequence = 0;
  const module = buildTariffsModule({
    zones: { list: async () => zones },
    clock,
    idGenerator: { nextId: () => `9c7f2b4e-6a4c-4c1e-9a52-${String(++sequence).padStart(12, '0')}` },
  });
  return { module, clock };
}

async function publishVersion(module: ReturnType<typeof setup>['module'], effectiveFrom: string, base = 1000) {
  await module.createDraft.execute({ organizationId: ORG });
  await module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [prices(SUR, base), prices(NORTE, base)] });
  return (await module.publishDraft.execute({ organizationId: ORG, effectiveFrom })).version;
}

describe('quoteFreight (RN-TAR-02, RN-TAR-03 with real weight only)', () => {
  const sur = prices(SUR);

  it.each([
    [0.8, 1, 1000],
    [1, 1, 1000],
    [1.01, 3, 1100],
    [2.3, 3, 1100],
    [4.99, 5, 1250],
    [10, 10, 1400],
  ])('%s kg is priced in the up-to-%s kg range', (weightKg, bracketUpToKg, totalCents) => {
    expect(quoteFreight(sur, weightKg)).toMatchObject({ bracketUpToKg, extraKg: 0, totalCents });
  });

  it('rounds up to the next 0.1 kg without float noise', () => {
    expect(quoteFreight(sur, 2.3).billableWeightKg).toBe(2.3);
    expect(quoteFreight(sur, 2.31).billableWeightKg).toBe(2.4);
  });

  it('adds every started kg above 10', () => {
    expect(quoteFreight(sur, 10.05)).toMatchObject({ billableWeightKg: 10.1, extraKg: 1, extraCents: 120, totalCents: 1520 });
    expect(quoteFreight(sur, 12)).toMatchObject({ extraKg: 2, totalCents: 1640 });
  });

  it('rejects an impossible weight and a missing price', () => {
    expect(() => quoteFreight(sur, 0)).toThrow(TariffValidationError);
    expect(() => quoteFreight(sur, 501)).toThrow(TariffValidationError);
    expect(() => quoteFreight({ ...sur, upTo3KgCents: null }, 2)).toThrow(TariffInvariantError);
  });
});

describe('codCommission (RN-TAR-03)', () => {
  it('charges the percentage of the collected amount, never below the minimum', () => {
    expect(codCommission(SURCHARGES, 10_000)).toBe(250);
    expect(codCommission(SURCHARGES, 2_000)).toBe(100);
    expect(codCommission(SURCHARGES, 0)).toBe(0);
  });

  it('refuses a commission the tariff does not define, or a broken amount', () => {
    expect(() => codCommission(EMPTY_SURCHARGES, 10_000)).toThrow(TariffInvariantError);
    expect(() => codCommission(SURCHARGES, 10.5)).toThrow(TariffValidationError);
  });
});

describe('tariff versions (RN-TAR-01, RN-TAR-04, RN-TAR-05)', () => {
  it('needs every surcharge to publish, 0 when it is not charged', async () => {
    const { module } = setup();
    await module.createDraft.execute({ organizationId: ORG });
    await module.updateDraft.execute({
      organizationId: ORG,
      prices: [prices(SUR), prices(NORTE)],
      surcharges: { ...SURCHARGES, fragileCents: null, sameDayCents: 0 },
    });

    await expect(module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-06' })).rejects.toMatchObject({
      details: { field: 'surcharges', surcharges: ['fragileCents'] },
    });
    await expect(
      module.updateDraft.execute({ organizationId: ORG, prices: [], surcharges: { ...SURCHARGES, retryPercentBp: 10_001 } }),
    ).rejects.toThrow(TariffValidationError);
  });

  it('starts an empty draft, then copies the latest published prices into the next one', async () => {
    const { module } = setup();
    const first = (await module.createDraft.execute({ organizationId: ORG })).version;
    expect(first).toMatchObject({ number: 1, stage: 'DRAFT', prices: [], surcharges: EMPTY_SURCHARGES });

    await module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [prices(SUR), prices(NORTE)] });
    await module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-06' });

    const second = (await module.createDraft.execute({ organizationId: ORG })).version;
    expect(second.number).toBe(2);
    expect(second.prices).toEqual([prices(SUR), prices(NORTE)]);
    expect(second.surcharges).toEqual(SURCHARGES);
  });

  it('allows one draft at a time', async () => {
    const { module } = setup();
    await module.createDraft.execute({ organizationId: ORG });
    await expect(module.createDraft.execute({ organizationId: ORG })).rejects.toThrow(TariffInvariantError);
  });

  it('only prices the organization zones', async () => {
    const { module } = setup();
    await module.createDraft.execute({ organizationId: ORG });
    await expect(
      module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [prices('4c7f2b4e-6a4c-4c1e-9a52-3f1d2c3b4a55')] }),
    ).rejects.toThrow(TariffValidationError);
    await expect(
      module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [{ ...prices(SUR), upTo1KgCents: 9.5 }] }),
    ).rejects.toThrow(TariffValidationError);
  });

  it('needs every price of every active zone to publish; paused zones may stay empty', async () => {
    const { module } = setup();
    await module.createDraft.execute({ organizationId: ORG });
    await module.updateDraft.execute({
      organizationId: ORG,
      surcharges: SURCHARGES,
      prices: [prices(SUR), { ...prices(NORTE), extraKgCents: null }],
    });

    const attempt = module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-06' });
    await expect(attempt).rejects.toMatchObject({ details: { field: 'prices', zoneIds: [NORTE] } });

    await module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [prices(SUR), prices(NORTE)] });
    const published = await module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-06' });
    expect(published.version).toMatchObject({ stage: 'CURRENT', effectiveFrom: '2026-12-06' });
  });

  it('refuses a start date in the past (Lima) or before the latest published version', async () => {
    const { module } = setup();
    await module.createDraft.execute({ organizationId: ORG });
    await module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [prices(SUR), prices(NORTE)] });
    await expect(module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-05' })).rejects.toThrow(
      TariffInvariantError,
    );
    await expect(module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-02-30' })).rejects.toThrow(
      TariffValidationError,
    );
    await module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2027-01-01' });

    await module.createDraft.execute({ organizationId: ORG });
    await expect(module.publishDraft.execute({ organizationId: ORG, effectiveFrom: '2026-12-20' })).rejects.toThrow(
      TariffInvariantError,
    );
  });

  it('derives scheduled, current and archived from the start dates as days pass', async () => {
    const { module, clock } = setup();
    await publishVersion(module, '2026-12-06');
    await publishVersion(module, '2026-12-10');
    await module.createDraft.execute({ organizationId: ORG });

    const stages = async () =>
      (await module.listVersions.execute({ organizationId: ORG })).versions.map(({ number, stage }) => [number, stage]);
    expect(await stages()).toEqual([[3, 'DRAFT'], [2, 'SCHEDULED'], [1, 'CURRENT']]);

    clock.at = '2026-12-10T05:00:00.000Z'; // 00:00 in Lima
    expect(await stages()).toEqual([[3, 'DRAFT'], [2, 'CURRENT'], [1, 'ARCHIVED']]);
  });

  it('never edits a published version and discards only the draft', async () => {
    const { module } = setup();
    await publishVersion(module, '2026-12-06');
    await expect(module.updateDraft.execute({ organizationId: ORG, surcharges: SURCHARGES, prices: [] })).rejects.toThrow(TariffNotFoundError);
    await expect(module.discardDraft.execute({ organizationId: ORG })).rejects.toThrow(TariffNotFoundError);

    await module.createDraft.execute({ organizationId: ORG });
    await module.discardDraft.execute({ organizationId: ORG });
    expect((await module.listVersions.execute({ organizationId: ORG })).versions.map((version) => version.number)).toEqual([1]);
  });
});

describe('QuoteFreightUseCase («Simular un flete»)', () => {
  it('quotes with the current version, or with the draft when asked', async () => {
    const { module } = setup();
    const current = await publishVersion(module, '2026-12-06', 1000);
    await publishVersion(module, '2026-12-31', 2000);
    const draft = (await module.createDraft.execute({ organizationId: ORG })).version;

    const now = await module.quoteFreight.execute({ organizationId: ORG, zoneId: SUR, weightKg: 6.4 });
    expect(now.quote).toMatchObject({ versionId: current.id, versionNumber: 1, codCents: 0, totalCents: 1400 });

    const withCod = await module.quoteFreight.execute({ organizationId: ORG, zoneId: SUR, weightKg: 6.4, codAmountCents: 10_000 });
    expect(withCod.quote).toMatchObject({ baseCents: 1400, codCents: 250, totalCents: 1650 });

    const withDraft = await module.quoteFreight.execute({ organizationId: ORG, zoneId: SUR, weightKg: 6.4, versionId: draft.id });
    expect(withDraft.quote).toMatchObject({ versionNumber: 3, totalCents: 2400 });
  });

  it('says so when nothing is current yet or the zone has no prices', async () => {
    const { module } = setup();
    await expect(module.quoteFreight.execute({ organizationId: ORG, zoneId: SUR, weightKg: 1 })).rejects.toThrow(
      TariffNotFoundError,
    );
    await publishVersion(module, '2026-12-06');
    await expect(module.quoteFreight.execute({ organizationId: ORG, zoneId: PAUSED, weightKg: 1 })).rejects.toThrow(
      TariffInvariantError,
    );
  });
});
