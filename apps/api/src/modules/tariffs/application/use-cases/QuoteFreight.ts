import { z } from 'zod';

import { TariffInvariantError, TariffNotFoundError } from '../../domain/errors.js';
import { codCommission, quoteFreight } from '../../domain/freight.js';
import { currentVersion, limaDate } from '../../domain/TariffVersion.js';
import type { FreightQuoteDto } from '../dto.js';
import type { Clock, TariffVersionRepository } from '../ports.js';
import { parseCommand } from '../validation.js';

const commandSchema = z.strictObject({
  organizationId: z.uuid(),
  zoneId: z.uuid(),
  weightKg: z.number(),
  /** Amount to collect at the door, in céntimos; without it there is no cash-on-delivery commission. */
  codAmountCents: z.number().optional(),
  /** A specific version, such as the draft being edited; without it, the current one. */
  versionId: z.uuid().optional(),
});

/** «Simular un flete»: the freight of a parcel in a zone with one version of the tariff. */
export class QuoteFreightUseCase {
  constructor(private readonly dependencies: { readonly repository: TariffVersionRepository; readonly clock: Clock }) {}

  async execute(input: unknown): Promise<{ readonly quote: FreightQuoteDto }> {
    const command = parseCommand(commandSchema, input, 'Quote freight request is invalid');
    const { repository, clock } = this.dependencies;

    const version =
      command.versionId === undefined
        ? currentVersion(await repository.list(command.organizationId), limaDate(clock.now()))
        : await repository.findById(command.organizationId, command.versionId);
    if (version === null) {
      throw new TariffNotFoundError(
        command.versionId === undefined ? 'There is no current tariff' : `Tariff version ${command.versionId} was not found`,
      );
    }

    const prices = version.priceFor(command.zoneId);
    if (prices === undefined) {
      throw new TariffInvariantError('The zone has no prices in this tariff', { field: 'zoneId', zoneId: command.zoneId });
    }
    const freight = quoteFreight(prices, command.weightKg);
    const codCents = codCommission(version.surcharges, command.codAmountCents ?? 0);
    return {
      quote: {
        versionId: version.id,
        versionNumber: version.number,
        zoneId: command.zoneId,
        ...freight,
        codCents,
        totalCents: freight.totalCents + codCents,
      },
    };
  }
}
