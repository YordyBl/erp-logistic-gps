import type { DataSource } from 'typeorm';

import { SystemClock, type Clock } from '../../../shared/clock.js';
import { generateUuidV4 } from '../../../shared/ids.js';
import type { IdGenerator, TariffVersionRepository, TariffZoneDirectory } from '../application/ports.js';
import { QuoteFreightUseCase } from '../application/use-cases/QuoteFreight.js';
import {
  CreateTariffDraftUseCase,
  DiscardTariffDraftUseCase,
  ListTariffVersionsUseCase,
  PublishTariffDraftUseCase,
  UpdateTariffDraftUseCase,
} from '../application/use-cases/TariffVersions.js';
import { TariffInvariantError } from '../domain/errors.js';
import type { TariffVersion } from '../domain/TariffVersion.js';

/**
 * In-memory repository for unit and HTTP tests; production always composes
 * PostgreSQL through {@link createTariffsModuleFromDataSource}.
 */
export class InMemoryTariffVersionRepository implements TariffVersionRepository {
  private readonly versions = new Map<string, TariffVersion>();

  async list(organizationId: string): Promise<TariffVersion[]> {
    return [...this.versions.values()].filter((version) => version.organizationId === organizationId);
  }

  async findById(organizationId: string, versionId: string): Promise<TariffVersion | null> {
    const version = this.versions.get(versionId);
    return version !== undefined && version.organizationId === organizationId ? version : null;
  }

  async findDraft(organizationId: string): Promise<TariffVersion | null> {
    return (await this.list(organizationId)).find((version) => version.status === 'DRAFT') ?? null;
  }

  async save(version: TariffVersion): Promise<void> {
    const others = (await this.list(version.organizationId)).filter((other) => other.id !== version.id);
    if (others.some((other) => other.number === version.number || (version.status === 'DRAFT' && other.status === 'DRAFT'))) {
      throw new TariffInvariantError('There is already a draft; edit or discard it', { field: 'status' });
    }
    this.versions.set(version.id, version);
  }

  async deleteDraft(organizationId: string, versionId: string): Promise<void> {
    if ((await this.findById(organizationId, versionId))?.status === 'DRAFT') {
      this.versions.delete(versionId);
    }
  }
}

class CryptoIdGenerator implements IdGenerator {
  nextId(): string {
    return generateUuidV4();
  }
}

/** Reads the zones from the coverage-zones repository without depending on that module's types. */
export function tariffZonesFrom(zones: {
  list(organizationId: string): Promise<ReadonlyArray<{ readonly id: string; readonly status: string }>>;
}): TariffZoneDirectory {
  return {
    list: async (organizationId) =>
      (await zones.list(organizationId)).map((zone) => ({ id: zone.id, active: zone.status === 'ACTIVE' })),
  };
}

export interface TariffsModuleOptions {
  readonly zones: TariffZoneDirectory;
  readonly repository?: TariffVersionRepository;
  readonly idGenerator?: IdGenerator;
  readonly clock?: Clock;
}

export interface TariffsModule {
  readonly listVersions: ListTariffVersionsUseCase;
  readonly createDraft: CreateTariffDraftUseCase;
  readonly updateDraft: UpdateTariffDraftUseCase;
  readonly discardDraft: DiscardTariffDraftUseCase;
  readonly publishDraft: PublishTariffDraftUseCase;
  readonly quoteFreight: QuoteFreightUseCase;
}

/** Builds the module; the repository defaults to memory so tests need no database. */
export function buildTariffsModule(options: TariffsModuleOptions): TariffsModule {
  const repository = options.repository ?? new InMemoryTariffVersionRepository();
  const idGenerator = options.idGenerator ?? new CryptoIdGenerator();
  const clock = options.clock ?? new SystemClock();
  const { zones } = options;

  return {
    listVersions: new ListTariffVersionsUseCase({ repository, clock }),
    createDraft: new CreateTariffDraftUseCase({ repository, idGenerator, clock }),
    updateDraft: new UpdateTariffDraftUseCase({ repository, zones, clock }),
    discardDraft: new DiscardTariffDraftUseCase({ repository }),
    publishDraft: new PublishTariffDraftUseCase({ repository, zones, clock }),
    quoteFreight: new QuoteFreightUseCase({ repository, clock }),
  };
}

/** Production composition with PostgreSQL, imported lazily like the other modules. */
export async function createTariffsModuleFromDataSource(
  dataSource: DataSource,
  options: Omit<TariffsModuleOptions, 'repository'>,
): Promise<TariffsModule> {
  const { TariffVersionPostgresRepository } = await import('../infrastructure/TariffVersionPostgresRepository.js');
  return buildTariffsModule({ ...options, repository: new TariffVersionPostgresRepository(dataSource) });
}
