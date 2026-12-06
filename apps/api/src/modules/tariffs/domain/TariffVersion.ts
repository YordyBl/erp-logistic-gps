import { isUuid } from '../../../shared/ids.js';
import { TariffInvariantError, TariffValidationError } from './errors.js';

/**
 * The five prices of a zone (RN-TAR-01). The weight ranges are the same for
 * every courier (Kevin, 2026-12-06): up to 1 kg, 1–3, 3–5, 5–10, and a price
 * per extra kg above 10.
 */
export const PRICE_FIELDS = ['upTo1KgCents', 'upTo3KgCents', 'upTo5KgCents', 'upTo10KgCents', 'extraKgCents'] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];

/** S/ 10 000.00: far above any delivery price, only there to stop typos. */
export const MAX_PRICE_CENTS = 1_000_000;

/** One zone's prices in céntimos, IGV included. A draft may leave any of them empty (null). */
export type ZonePrices = { readonly zoneId: string } & { readonly [Field in PriceField]: number | null };

/**
 * Surcharges (RN-TAR-04), fixed like the weight ranges: each courier sets the values.
 * Percentages are basis points (2.5 % = 250) and amounts are céntimos.
 */
export const SURCHARGE_FIELDS = [
  'codPercentBp',
  'codMinimumCents',
  'retryPercentBp',
  'returnPercentBp',
  'outOfWindowCents',
  'fragileCents',
  'sameDayCents',
] as const;
export type SurchargeField = (typeof SURCHARGE_FIELDS)[number];

/** 100 %: no surcharge charges more than the base freight or the collected amount. */
export const MAX_PERCENT_BP = 10_000;

/** Null = empty while drafting. */
export type Surcharges = { readonly [Field in SurchargeField]: number | null };

export const EMPTY_SURCHARGES: Surcharges = Object.freeze(
  Object.fromEntries(SURCHARGE_FIELDS.map((field) => [field, null])) as Record<SurchargeField, null>,
);

export const TARIFF_VERSION_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type TariffVersionStatus = (typeof TARIFF_VERSION_STATUSES)[number];

/** What the screens show; SCHEDULED, CURRENT and ARCHIVED follow from the start dates. */
export type TariffVersionStage = 'DRAFT' | 'SCHEDULED' | 'CURRENT' | 'ARCHIVED';

export interface TariffVersionProps {
  readonly id: string;
  readonly organizationId: string;
  /** 1, 2, 3… per organization: «Versión 4». */
  readonly number: number;
  readonly status: TariffVersionStatus;
  /** Lima calendar date (YYYY-MM-DD) from which a published version applies; null while DRAFT. */
  readonly effectiveFrom: string | null;
  readonly prices: readonly ZonePrices[];
  readonly surcharges: Surcharges;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

/** What publishing needs to know besides the version itself. */
export interface PublishContext {
  readonly effectiveFrom: string;
  /** Today in Lima. */
  readonly today: string;
  /** The latest start date among the published versions, or null when none is published. */
  readonly latestEffectiveFrom: string | null;
  /** Zones that must be fully priced: the active ones (RN-TAR-01). */
  readonly activeZoneIds: readonly string[];
  readonly now: string;
}

/**
 * A version of the general tariff (RN-TAR-05).
 *
 * Editing creates a DRAFT; publishing fixes its start date. A published
 * version is never edited again, so an order that stores the version it was
 * confirmed with keeps its price.
 */
export class TariffVersion {
  readonly id: string;
  readonly organizationId: string;
  readonly number: number;
  readonly status: TariffVersionStatus;
  readonly effectiveFrom: string | null;
  readonly prices: readonly ZonePrices[];
  readonly surcharges: Surcharges;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;

  private constructor(props: TariffVersionProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.number = props.number;
    this.status = props.status;
    this.effectiveFrom = props.effectiveFrom;
    this.prices = props.prices;
    this.surcharges = props.surcharges;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.publishedAt = props.publishedAt;
    Object.freeze(this);
  }

  /** Rebuilds a version, re-checking every invariant (also used when reading rows). */
  static restore(props: TariffVersionProps): TariffVersion {
    if (!isUuid(props.id) || !isUuid(props.organizationId)) {
      throw new TariffValidationError('id and organizationId must be UUIDs', { field: 'id' });
    }
    if (!Number.isInteger(props.number) || props.number < 1) {
      throw new TariffValidationError('number must be a positive integer', { field: 'number' });
    }
    if (!(TARIFF_VERSION_STATUSES as readonly string[]).includes(props.status)) {
      throw new TariffValidationError('status is not a tariff version status', { field: 'status' });
    }
    const isDraft = props.status === 'DRAFT';
    if (isDraft !== (props.effectiveFrom === null && props.publishedAt === null)) {
      throw new TariffInvariantError('Only a published version has a start date', { field: 'effectiveFrom' });
    }
    if (props.effectiveFrom !== null) {
      requireDate(props.effectiveFrom);
    }
    return new TariffVersion({
      ...props,
      prices: normalizePrices(props.prices),
      surcharges: normalizeSurcharges(props.surcharges),
    });
  }

  /** A new draft, usually a copy of the latest published prices and surcharges. */
  static draft(
    props: Pick<TariffVersionProps, 'id' | 'organizationId' | 'number' | 'prices' | 'surcharges' | 'createdAt'>,
  ): TariffVersion {
    return TariffVersion.restore({
      ...props,
      status: 'DRAFT',
      effectiveFrom: null,
      updatedAt: props.createdAt,
      publishedAt: null,
    });
  }

  priceFor(zoneId: string): ZonePrices | undefined {
    return this.prices.find((row) => row.zoneId === zoneId);
  }

  withContent(prices: readonly ZonePrices[], surcharges: Surcharges, updatedAt: string): TariffVersion {
    this.requireDraft();
    return this.with({ prices, surcharges, updatedAt });
  }

  /**
   * Publishes the draft from a start date (RN-TAR-05). The date cannot be in
   * the past nor before another published version, so the order of the
   * published versions is the order of their dates; on the same date the
   * higher number wins. Every active zone needs its five prices (RN-TAR-01)
   * and every surcharge needs a value, 0 when it is not charged (RN-TAR-04).
   */
  publish(context: PublishContext): TariffVersion {
    this.requireDraft();
    const effectiveFrom = requireDate(context.effectiveFrom);
    if (effectiveFrom < context.today) {
      throw new TariffInvariantError('The start date cannot be in the past', { field: 'effectiveFrom' });
    }
    if (context.latestEffectiveFrom !== null && effectiveFrom < context.latestEffectiveFrom) {
      throw new TariffInvariantError('The start date cannot be before the latest published version', {
        field: 'effectiveFrom',
        latestEffectiveFrom: context.latestEffectiveFrom,
      });
    }
    const unpricedZoneIds = context.activeZoneIds.filter((zoneId) => {
      const row = this.priceFor(zoneId);
      return row === undefined || PRICE_FIELDS.some((field) => row[field] === null);
    });
    if (unpricedZoneIds.length > 0) {
      throw new TariffInvariantError('Every active zone needs all its prices before publishing', {
        field: 'prices',
        zoneIds: unpricedZoneIds,
      });
    }
    const emptySurcharges = SURCHARGE_FIELDS.filter((field) => this.surcharges[field] === null);
    if (emptySurcharges.length > 0) {
      throw new TariffInvariantError('Every surcharge needs a value before publishing; use 0 when it is not charged', {
        field: 'surcharges',
        surcharges: emptySurcharges,
      });
    }
    return this.with({ status: 'PUBLISHED', effectiveFrom, publishedAt: context.now, updatedAt: context.now });
  }

  private requireDraft(): void {
    if (this.status !== 'DRAFT') {
      throw new TariffInvariantError('A published version cannot be changed', { field: 'status' });
    }
  }

  private with(changes: Partial<TariffVersionProps>): TariffVersion {
    return TariffVersion.restore({
      id: this.id,
      organizationId: this.organizationId,
      number: this.number,
      status: this.status,
      effectiveFrom: this.effectiveFrom,
      prices: this.prices,
      surcharges: this.surcharges,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      publishedAt: this.publishedAt,
      ...changes,
    });
  }
}

/**
 * Orders the published versions by start date (then number) and tells which
 * one applies on `today`: the last one that already started. Later ones are
 * scheduled, earlier ones archived.
 */
export function stageOf(version: TariffVersion, versions: readonly TariffVersion[], today: string): TariffVersionStage {
  if (version.status === 'DRAFT') {
    return 'DRAFT';
  }
  const current = currentVersion(versions, today);
  if (current === null || compareVersions(version, current) > 0) {
    return 'SCHEDULED';
  }
  return version.id === current.id ? 'CURRENT' : 'ARCHIVED';
}

/** The version that prices orders on `today`, or null when none has started yet. */
export function currentVersion(versions: readonly TariffVersion[], today: string): TariffVersion | null {
  return (
    publishedInOrder(versions)
      .filter((version) => (version.effectiveFrom as string) <= today)
      .at(-1) ?? null
  );
}

/** The published version with the latest start date: what a new draft copies. */
export function latestPublished(versions: readonly TariffVersion[]): TariffVersion | null {
  return publishedInOrder(versions).at(-1) ?? null;
}

function publishedInOrder(versions: readonly TariffVersion[]): TariffVersion[] {
  return versions.filter((version) => version.status === 'PUBLISHED').sort(compareVersions);
}

function compareVersions(left: TariffVersion, right: TariffVersion): number {
  return (left.effectiveFrom as string).localeCompare(right.effectiveFrom as string) || left.number - right.number;
}

/** The Lima calendar date of an instant (Lima has no daylight saving). */
export function limaDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date(instant));
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function requireDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!DATE_PATTERN.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new TariffValidationError('effectiveFrom must be a date like 2026-12-01', { field: 'effectiveFrom' });
  }
  return value;
}

function normalizePrices(prices: readonly ZonePrices[]): ZonePrices[] {
  const seen = new Set<string>();
  return prices.map((row) => {
    if (!isUuid(row.zoneId) || seen.has(row.zoneId)) {
      throw new TariffValidationError('Each zone must appear once with a valid id', { field: 'prices', zoneId: row.zoneId });
    }
    seen.add(row.zoneId);
    for (const field of PRICE_FIELDS) {
      const value = row[field];
      if (value !== null && (!Number.isInteger(value) || value < 0 || value > MAX_PRICE_CENTS)) {
        throw new TariffValidationError(`${field} must be a whole number of céntimos from 0 to ${MAX_PRICE_CENTS}`, {
          field: 'prices',
          zoneId: row.zoneId,
          price: field,
        });
      }
    }
    const { zoneId, upTo1KgCents, upTo3KgCents, upTo5KgCents, upTo10KgCents, extraKgCents } = row;
    return { zoneId, upTo1KgCents, upTo3KgCents, upTo5KgCents, upTo10KgCents, extraKgCents };
  });
}

/** Fills missing fields with null (versions saved before a field existed) and checks the ranges. */
function normalizeSurcharges(surcharges: Partial<Surcharges>): Surcharges {
  return Object.fromEntries(SURCHARGE_FIELDS.map((field) => {
    const value = surcharges[field] ?? null;
    const max = field.endsWith('Bp') ? MAX_PERCENT_BP : MAX_PRICE_CENTS;
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > max)) {
      throw new TariffValidationError(`${field} must be a whole number from 0 to ${max}`, { field: 'surcharges', surcharge: field });
    }
    return [field, value];
  })) as Record<SurchargeField, number | null>;
}
