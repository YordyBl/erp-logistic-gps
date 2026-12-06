import { z } from 'zod';

import { CoverageZoneNotFoundError, coverageZoneNameInUse } from '../../domain/errors.js';
import { parseZoneGeometry } from '../../domain/ZoneGeometry.js';
import { toCoverageZoneDto, type SavedCoverageZoneDto } from '../dto.js';
import type { Clock, CoverageZoneRepository, ZoneOverlap, ZoneShapeInspector } from '../ports.js';
import { parseCommand, requireValidShape } from '../validation.js';

const commandSchema = z
  .strictObject({
    organizationId: z.uuid(),
    zoneId: z.uuid(),
    name: z.string().optional(),
    color: z.string().optional(),
    priority: z.number().int().optional(),
    geometry: z.unknown().optional(),
  })
  .refine(
    (command) => [command.name, command.color, command.priority, command.geometry].some((value) => value !== undefined),
    { message: 'At least one zone field must be provided' },
  );

export interface UpdateCoverageZoneDependencies {
  readonly repository: CoverageZoneRepository;
  readonly inspector: ZoneShapeInspector;
  readonly clock: Clock;
}

/**
 * Edits a zone. Name, colour and priority apply at once; a new shape waits as
 * pending until the zone is published (RN-ZON-07), so orders keep matching the
 * published shape meanwhile (RN-ZON-08).
 */
export class UpdateCoverageZoneUseCase {
  constructor(private readonly dependencies: UpdateCoverageZoneDependencies) {}

  async execute(input: unknown): Promise<SavedCoverageZoneDto> {
    const command = parseCommand(commandSchema, input, 'Update coverage zone request is invalid');
    const { repository, inspector, clock } = this.dependencies;
    const zone = await repository.findById(command.organizationId, command.zoneId);
    if (zone === null) {
      throw new CoverageZoneNotFoundError(command.zoneId);
    }

    const now = clock.now();
    let updated = zone.withDetails({ name: command.name, color: command.color, priority: command.priority }, now);

    if (updated.name.toLowerCase() !== zone.name.toLowerCase()) {
      const sameName = await repository.findByName(command.organizationId, updated.name);
      if (sameName !== null && sameName.id !== zone.id) {
        throw coverageZoneNameInUse(updated.name);
      }
    }

    let overlaps: readonly ZoneOverlap[] = [];
    if (command.geometry !== undefined) {
      const shape = parseZoneGeometry(command.geometry);
      const [inspection] = await inspector.inspect(
        command.organizationId,
        [{ name: updated.name, geometry: shape }],
        [zone.id],
      );
      overlaps = requireValidShape(inspection).overlaps;
      updated = updated.withShape(shape, now);
    }

    await repository.save(updated);
    return { zone: toCoverageZoneDto(updated), overlaps };
  }
}
