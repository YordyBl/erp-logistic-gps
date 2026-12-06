import { z } from 'zod';

import { TariffInvariantError, TariffNotFoundError, TariffValidationError } from '../../domain/errors.js';
import { EMPTY_SURCHARGES, latestPublished, limaDate, TariffVersion, type Surcharges, type ZonePrices } from '../../domain/TariffVersion.js';
import { toTariffVersionDto, type TariffVersionDto } from '../dto.js';
import type { Clock, IdGenerator, TariffVersionRepository, TariffZoneDirectory } from '../ports.js';
import { parseCommand } from '../validation.js';

interface Dependencies {
  readonly repository: TariffVersionRepository;
  readonly zones: TariffZoneDirectory;
  readonly idGenerator: IdGenerator;
  readonly clock: Clock;
}

const organizationSchema = z.strictObject({ organizationId: z.uuid() });

const price = z.number().int().nullable();
const contentSchema = z.strictObject({
  organizationId: z.uuid(),
  prices: z
    .array(
      z.strictObject({
        zoneId: z.uuid(),
        upTo1KgCents: price,
        upTo3KgCents: price,
        upTo5KgCents: price,
        upTo10KgCents: price,
        extraKgCents: price,
      }),
    )
    .max(1000),
  surcharges: z.strictObject({
    codPercentBp: price,
    codMinimumCents: price,
    retryPercentBp: price,
    returnPercentBp: price,
    outOfWindowCents: price,
    fragileCents: price,
    sameDayCents: price,
  }),
});

const publishSchema = z.strictObject({ organizationId: z.uuid(), effectiveFrom: z.string() });

/** Every version of the general tariff, newest number first, with its stage (RN-TAR-05). */
export class ListTariffVersionsUseCase {
  constructor(private readonly dependencies: Pick<Dependencies, 'repository' | 'clock'>) {}

  async execute(input: unknown): Promise<{ readonly versions: TariffVersionDto[] }> {
    const { organizationId } = parseCommand(organizationSchema, input, 'List tariff versions request is invalid');
    const versions = await this.dependencies.repository.list(organizationId);
    const today = limaDate(this.dependencies.clock.now());
    return {
      versions: [...versions]
        .sort((left, right) => right.number - left.number)
        .map((version) => toTariffVersionDto(version, versions, today)),
    };
  }
}

/** Starts editing: a draft with the prices and surcharges of the latest published version, or empty. */
export class CreateTariffDraftUseCase {
  constructor(private readonly dependencies: Pick<Dependencies, 'repository' | 'idGenerator' | 'clock'>) {}

  async execute(input: unknown): Promise<{ readonly version: TariffVersionDto }> {
    const { organizationId } = parseCommand(organizationSchema, input, 'Create tariff draft request is invalid');
    const { repository, idGenerator, clock } = this.dependencies;
    const versions = await repository.list(organizationId);
    if (versions.some((version) => version.status === 'DRAFT')) {
      throw new TariffInvariantError('There is already a draft; edit or discard it', { field: 'status' });
    }

    const now = clock.now();
    const copied = latestPublished(versions);
    const draft = TariffVersion.draft({
      id: idGenerator.nextId(),
      organizationId,
      number: versions.reduce((max, version) => Math.max(max, version.number), 0) + 1,
      prices: copied?.prices ?? [],
      surcharges: copied?.surcharges ?? EMPTY_SURCHARGES,
      createdAt: now,
    });
    await repository.save(draft);
    return { version: toTariffVersionDto(draft, [...versions, draft], limaDate(now)) };
  }
}

/** Replaces every price and surcharge of the draft; only the organization's zones can be priced. */
export class UpdateTariffDraftUseCase {
  constructor(private readonly dependencies: Pick<Dependencies, 'repository' | 'zones' | 'clock'>) {}

  async execute(input: unknown): Promise<{ readonly version: TariffVersionDto }> {
    const command = parseCommand(contentSchema, input, 'Update tariff draft request is invalid');
    const { repository, zones, clock } = this.dependencies;
    const draft = await requireDraft(repository, command.organizationId);

    const knownZoneIds = new Set((await zones.list(command.organizationId)).map((zone) => zone.id));
    const unknown = command.prices.find((row) => !knownZoneIds.has(row.zoneId));
    if (unknown !== undefined) {
      throw new TariffValidationError('prices name a zone that does not exist', { field: 'prices', zoneId: unknown.zoneId });
    }

    const now = clock.now();
    const updated = draft.withContent(command.prices as ZonePrices[], command.surcharges as Surcharges, now);
    await repository.save(updated);
    return { version: toTariffVersionDto(updated, [updated], limaDate(now)) };
  }
}

export class DiscardTariffDraftUseCase {
  constructor(private readonly dependencies: Pick<Dependencies, 'repository'>) {}

  async execute(input: unknown): Promise<void> {
    const { organizationId } = parseCommand(organizationSchema, input, 'Discard tariff draft request is invalid');
    const draft = await requireDraft(this.dependencies.repository, organizationId);
    await this.dependencies.repository.deleteDraft(organizationId, draft.id);
  }
}

/** Publishes the draft from a start date; it becomes current on that date (RN-TAR-01, RN-TAR-05). */
export class PublishTariffDraftUseCase {
  constructor(private readonly dependencies: Pick<Dependencies, 'repository' | 'zones' | 'clock'>) {}

  async execute(input: unknown): Promise<{ readonly version: TariffVersionDto }> {
    const command = parseCommand(publishSchema, input, 'Publish tariff request is invalid');
    const { repository, zones, clock } = this.dependencies;
    const versions = await repository.list(command.organizationId);
    const draft = versions.find((version) => version.status === 'DRAFT');
    if (draft === undefined) {
      throw new TariffNotFoundError('There is no tariff draft to publish');
    }

    const now = clock.now();
    const today = limaDate(now);
    const published = draft.publish({
      effectiveFrom: command.effectiveFrom,
      today,
      latestEffectiveFrom: latestPublished(versions)?.effectiveFrom ?? null,
      activeZoneIds: (await zones.list(command.organizationId)).filter((zone) => zone.active).map((zone) => zone.id),
      now,
    });
    await repository.save(published);
    const after = versions.map((version) => (version.id === published.id ? published : version));
    return { version: toTariffVersionDto(published, after, today) };
  }
}

async function requireDraft(repository: TariffVersionRepository, organizationId: string): Promise<TariffVersion> {
  const draft = await repository.findDraft(organizationId);
  if (draft === null) {
    throw new TariffNotFoundError('There is no tariff draft');
  }
  return draft;
}
