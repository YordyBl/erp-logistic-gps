import { z } from 'zod';

import { CoverageZone } from '../../domain/CoverageZone.js';
import { coverageZoneNameInUse } from '../../domain/errors.js';
import { parseZoneGeometry } from '../../domain/ZoneGeometry.js';
import { toCoverageZoneDto, type SavedCoverageZoneDto } from '../dto.js';
import type { Clock, CoverageZoneRepository, IdGenerator, ZoneShapeInspector } from '../ports.js';
import { nextZoneDefaults, parseCommand, requireValidShape } from '../validation.js';

const commandSchema = z.strictObject({
  organizationId: z.uuid(),
  name: z.string(),
  color: z.string().optional(),
  priority: z.number().int().optional(),
  geometry: z.unknown(),
});

export interface CreateCoverageZoneDependencies {
  readonly repository: CoverageZoneRepository;
  readonly inspector: ZoneShapeInspector;
  readonly idGenerator: IdGenerator;
  readonly clock: Clock;
}

/**
 * Creates a zone drawn on the map (RN-ZON-01). It is born as a draft
 * (RN-ZON-07). Overlaps are allowed and returned as a warning (RN-ZON-06).
 */
export class CreateCoverageZoneUseCase {
  constructor(private readonly dependencies: CreateCoverageZoneDependencies) {}

  async execute(input: unknown): Promise<SavedCoverageZoneDto> {
    const command = parseCommand(commandSchema, input, 'Create coverage zone request is invalid');
    const { repository, inspector, idGenerator, clock } = this.dependencies;
    const shape = parseZoneGeometry(command.geometry);
    const existing = await repository.list(command.organizationId);
    const defaults = nextZoneDefaults(existing);

    const zone = CoverageZone.draft({
      id: idGenerator.nextId(),
      organizationId: command.organizationId,
      name: command.name,
      color: command.color ?? defaults.color,
      priority: command.priority ?? defaults.priority,
      shape,
      createdAt: clock.now(),
    });

    if (existing.some((other) => other.name.toLowerCase() === zone.name.toLowerCase())) {
      throw coverageZoneNameInUse(zone.name);
    }

    const [inspection] = await inspector.inspect(command.organizationId, [{ name: zone.name, geometry: shape }], []);
    const { overlaps } = requireValidShape(inspection);

    await repository.save(zone);
    return { zone: toCoverageZoneDto(zone), overlaps };
  }
}
