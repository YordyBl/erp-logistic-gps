import { TariffInvariantError, TariffValidationError } from './errors.js';
import type { PriceField, Surcharges, ZonePrices } from './TariffVersion.js';

/** S/ 100 000.00 to collect at the door: far above a real order, only there to stop typos. */
export const MAX_COD_AMOUNT_CENTS = 10_000_000;

/** Heavier parcels are out of scope for last-mile motorcycles; it also stops typos. */
export const MAX_WEIGHT_KG = 500;

const BRACKETS: ReadonlyArray<{ readonly upToKg: number; readonly field: PriceField }> = [
  { upToKg: 1, field: 'upTo1KgCents' },
  { upToKg: 3, field: 'upTo3KgCents' },
  { upToKg: 5, field: 'upTo5KgCents' },
  { upToKg: 10, field: 'upTo10KgCents' },
];

export interface FreightQuote {
  /** Real weight rounded up to the next 0.1 kg (RN-TAR-02, real weight only for now). */
  readonly billableWeightKg: number;
  /** The range whose price applies: 1, 3, 5 or 10 (kg). */
  readonly bracketUpToKg: number;
  readonly baseCents: number;
  /** Whole kg above 10, each started kg counts (10.2 kg → 1). */
  readonly extraKg: number;
  readonly extraCents: number;
  readonly totalCents: number;
}

/**
 * Freight of one parcel in one zone (RN-TAR-03 without surcharges or cash on
 * delivery, which arrive with entrega 4): the price of the weight range, and
 * above 10 kg the 5–10 kg price plus every extra kg.
 */
export function quoteFreight(prices: ZonePrices, weightKg: number): FreightQuote {
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
    throw new TariffValidationError(`weightKg must be above 0 and at most ${MAX_WEIGHT_KG}`, { field: 'weightKg' });
  }
  // toFixed first so 2.3 * 10 = 22.999999999999996 does not round up to 2.4.
  const billableWeightKg = Math.ceil(Number((weightKg * 10).toFixed(6))) / 10;
  const bracket = BRACKETS.find(({ upToKg }) => billableWeightKg <= upToKg) ?? (BRACKETS.at(-1) as (typeof BRACKETS)[number]);
  const extraKg = Math.max(0, Math.ceil(Number((billableWeightKg - 10).toFixed(6))));

  const baseCents = requirePrice(prices, bracket.field);
  const extraCents = extraKg === 0 ? 0 : extraKg * requirePrice(prices, 'extraKgCents');
  return {
    billableWeightKg,
    bracketUpToKg: bracket.upToKg,
    baseCents,
    extraKg,
    extraCents,
    totalCents: baseCents + extraCents,
  };
}

function requirePrice(prices: ZonePrices, field: PriceField): number {
  const value = prices[field];
  if (value === null) {
    throw new TariffInvariantError('The zone has no price for this weight', { field, zoneId: prices.zoneId });
  }
  return value;
}

/**
 * Cash-on-delivery commission (RN-TAR-03): the percentage of the amount collected at the door,
 * never below the minimum. Nothing to collect means no commission.
 */
export function codCommission(surcharges: Surcharges, amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0 || amountCents > MAX_COD_AMOUNT_CENTS) {
    throw new TariffValidationError(`codAmountCents must be a whole number from 0 to ${MAX_COD_AMOUNT_CENTS}`, {
      field: 'codAmountCents',
    });
  }
  if (amountCents === 0) {
    return 0;
  }
  const { codPercentBp, codMinimumCents } = surcharges;
  if (codPercentBp === null || codMinimumCents === null) {
    throw new TariffInvariantError('The tariff has no cash-on-delivery commission', { field: 'codAmountCents' });
  }
  return Math.max(codMinimumCents, Math.round((amountCents * codPercentBp) / 10_000));
}
