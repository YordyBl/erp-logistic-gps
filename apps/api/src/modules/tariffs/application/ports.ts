import type { TariffVersion } from '../domain/TariffVersion.js';

export type { Clock } from '../../../shared/clock.js';

export interface IdGenerator {
  nextId(): string;
}

/** Persistence port. Every read is tenant-scoped: the organization is part of the key. */
export interface TariffVersionRepository {
  /** Every version of the organization, drafts included. */
  list(organizationId: string): Promise<TariffVersion[]>;

  findById(organizationId: string, versionId: string): Promise<TariffVersion | null>;

  findDraft(organizationId: string): Promise<TariffVersion | null>;

  /** Inserts or updates; a second draft or a repeated number is a TariffInvariantError. */
  save(version: TariffVersion): Promise<void>;

  /** Deletes the version only while it is a draft. */
  deleteDraft(organizationId: string, versionId: string): Promise<void>;
}

/** The courier's zones as the tariff needs them; coverage zones own them. */
export interface TariffZone {
  readonly id: string;
  readonly active: boolean;
}

export interface TariffZoneDirectory {
  list(organizationId: string): Promise<TariffZone[]>;
}
