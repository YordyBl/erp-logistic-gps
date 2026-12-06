import type { FreightQuote } from '../domain/freight.js';
import {
  stageOf,
  type TariffVersion,
  type Surcharges,
  type TariffVersionStage,
  type ZonePrices,
} from '../domain/TariffVersion.js';

/** Serializable version returned by every tariff route. */
export interface TariffVersionDto {
  readonly id: string;
  readonly number: number;
  readonly stage: TariffVersionStage;
  readonly effectiveFrom: string | null;
  readonly prices: readonly ZonePrices[];
  readonly surcharges: Surcharges;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

export function toTariffVersionDto(
  version: TariffVersion,
  versions: readonly TariffVersion[],
  today: string,
): TariffVersionDto {
  return {
    id: version.id,
    number: version.number,
    stage: stageOf(version, versions, today),
    effectiveFrom: version.effectiveFrom,
    prices: version.prices,
    surcharges: version.surcharges,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    publishedAt: version.publishedAt,
  };
}

export interface FreightQuoteDto extends FreightQuote {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly zoneId: string;
  /** Cash-on-delivery commission, already added to `totalCents`. */
  readonly codCents: number;
}
