import type { DataSource } from 'typeorm';

import { SystemClock, type Clock } from '../../../shared/clock.js';
import { generateUuidV4 } from '../../../shared/ids.js';
import type {
  CoverageZoneRepository,
  IdGenerator,
  ShapeInspection,
  ShapeToInspect,
  ZoneShapeInspector,
} from '../application/ports.js';
import { ChangeCoverageZoneStatusUseCase } from '../application/use-cases/ChangeCoverageZoneStatus.js';
import { CreateCoverageZoneUseCase } from '../application/use-cases/CreateCoverageZone.js';
import {
  GetLatestZoneImportUseCase,
  ImportCoverageZonesUseCase,
  PreviewCoverageZoneImportUseCase,
} from '../application/use-cases/ImportCoverageZones.js';
import { ListCoverageZonesUseCase } from '../application/use-cases/ListCoverageZones.js';
import { UpdateCoverageZoneUseCase } from '../application/use-cases/UpdateCoverageZone.js';
import type { CoverageZone } from '../domain/CoverageZone.js';
import { coverageZoneNameInUse } from '../domain/errors.js';
import type { Position } from '../domain/ZoneGeometry.js';
import type { ZoneImport } from '../domain/ZoneImport.js';

/**
 * In-memory repository for unit and HTTP tests. Data disappears with the
 * process; production always composes PostgreSQL through
 * {@link createCoverageZonesModuleFromDataSource}.
 */
export class InMemoryCoverageZoneRepository implements CoverageZoneRepository {
  private readonly zones = new Map<string, CoverageZone>();
  private readonly imports: ZoneImport[] = [];

  async list(organizationId: string): Promise<CoverageZone[]> {
    return [...this.zones.values()]
      .filter((zone) => zone.organizationId === organizationId)
      .sort((left, right) => left.priority - right.priority || left.name.localeCompare(right.name));
  }

  async findById(organizationId: string, zoneId: string): Promise<CoverageZone | null> {
    const zone = this.zones.get(zoneId);
    return zone !== undefined && zone.organizationId === organizationId ? zone : null;
  }

  async findByName(organizationId: string, name: string): Promise<CoverageZone | null> {
    const key = name.toLowerCase();
    return (await this.list(organizationId)).find((zone) => zone.name.toLowerCase() === key) ?? null;
  }

  async save(zone: CoverageZone): Promise<void> {
    await this.saveAll([zone]);
  }

  async saveAll(zones: readonly CoverageZone[]): Promise<void> {
    for (const zone of zones) {
      const sameName = await this.findByName(zone.organizationId, zone.name);
      if (sameName !== null && sameName.id !== zone.id) {
        throw coverageZoneNameInUse(zone.name);
      }
    }
    for (const zone of zones) {
      this.zones.set(zone.id, zone);
    }
  }

  async saveImport(zones: readonly CoverageZone[], record: ZoneImport): Promise<void> {
    await this.saveAll(zones);
    this.imports.push(record);
  }

  async latestImport(organizationId: string): Promise<ZoneImport | null> {
    return this.imports.filter((record) => record.organizationId === organizationId).at(-1) ?? null;
  }

  /** Bounding-box match only: enough for tests; PostgreSQL does the real point-in-polygon. */
  async locate(organizationId: string, [longitude, latitude]: Position): Promise<CoverageZone | null> {
    const zones = await this.list(organizationId);
    return (
      zones.find((zone) => {
        if (zone.status !== 'ACTIVE' || zone.geometry === null) {
          return false;
        }
        const box = boundingBox(zone.geometry.coordinates.flat(2));
        return longitude >= box.minX && longitude <= box.maxX && latitude >= box.minY && latitude <= box.maxY;
      }) ?? null
    );
  }
}

/**
 * Test inspector: every shape is valid, area 0, overlaps by bounding box.
 * PostGIS answers these for real in {@link PostgisZoneShapeInspector}.
 */
export class InMemoryZoneShapeInspector implements ZoneShapeInspector {
  constructor(private readonly repository: CoverageZoneRepository) {}

  async inspect(
    organizationId: string,
    shapes: readonly ShapeToInspect[],
    ignoreZoneIds: readonly string[],
  ): Promise<ShapeInspection[]> {
    const zones = (await this.repository.list(organizationId)).filter((zone) => !ignoreZoneIds.includes(zone.id));
    const boxOf = (shape: ShapeToInspect['geometry']) => boundingBox(shape.coordinates.flat(2));

    return shapes.map((shape, position) => {
      const box = boxOf(shape.geometry);
      const overlaps = [
        ...zones
          .filter((zone) => boxesOverlap(box, boxOf(zone.currentGeometry)))
          .map((zone) => ({ zoneId: zone.id as string | null, name: zone.name, areaKm2: 0 })),
        ...shapes
          .filter((other, otherPosition) => otherPosition !== position && boxesOverlap(box, boxOf(other.geometry)))
          .map((other) => ({ zoneId: null, name: other.name, areaKm2: 0 })),
      ];
      return { valid: true, areaKm2: 0, overlaps };
    });
  }
}

interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function boundingBox(positions: readonly Position[]): Box {
  const xs = positions.map(([x]) => x);
  const ys = positions.map(([, y]) => y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function boxesOverlap(left: Box, right: Box): boolean {
  return left.minX < right.maxX && right.minX < left.maxX && left.minY < right.maxY && right.minY < left.maxY;
}

class CryptoIdGenerator implements IdGenerator {
  nextId(): string {
    return generateUuidV4();
  }
}

export interface CoverageZonesModuleOptions {
  readonly repository?: CoverageZoneRepository;
  readonly inspector?: ZoneShapeInspector;
  readonly idGenerator?: IdGenerator;
  readonly clock?: Clock;
}

export interface CoverageZonesModule {
  readonly listZones: ListCoverageZonesUseCase;
  readonly createZone: CreateCoverageZoneUseCase;
  readonly updateZone: UpdateCoverageZoneUseCase;
  readonly changeZoneStatus: ChangeCoverageZoneStatusUseCase;
  readonly previewImport: PreviewCoverageZoneImportUseCase;
  readonly importZones: ImportCoverageZonesUseCase;
  readonly latestImport: GetLatestZoneImportUseCase;
  readonly repository: CoverageZoneRepository;
}

/** Builds the module; the defaults are in-memory so tests need no database. */
export function buildCoverageZonesModule(options: CoverageZonesModuleOptions = {}): CoverageZonesModule {
  const repository = options.repository ?? new InMemoryCoverageZoneRepository();
  const inspector = options.inspector ?? new InMemoryZoneShapeInspector(repository);
  const idGenerator = options.idGenerator ?? new CryptoIdGenerator();
  const clock = options.clock ?? new SystemClock();

  return {
    listZones: new ListCoverageZonesUseCase({ repository }),
    createZone: new CreateCoverageZoneUseCase({ repository, inspector, idGenerator, clock }),
    updateZone: new UpdateCoverageZoneUseCase({ repository, inspector, clock }),
    changeZoneStatus: new ChangeCoverageZoneStatusUseCase({ repository, clock }),
    previewImport: new PreviewCoverageZoneImportUseCase({ repository, inspector }),
    importZones: new ImportCoverageZonesUseCase({ repository, inspector, idGenerator, clock }),
    latestImport: new GetLatestZoneImportUseCase({ repository }),
    repository,
  };
}

/** Production composition with PostgreSQL + PostGIS, imported lazily like the other modules. */
export async function createCoverageZonesModuleFromDataSource(
  dataSource: DataSource,
  options: Omit<CoverageZonesModuleOptions, 'repository' | 'inspector'> = {},
): Promise<CoverageZonesModule> {
  const { CoverageZonePostgisRepository, PostgisZoneShapeInspector } = await import(
    '../infrastructure/CoverageZonePostgisRepository.js'
  );

  return buildCoverageZonesModule({
    ...options,
    repository: new CoverageZonePostgisRepository(dataSource),
    inspector: new PostgisZoneShapeInspector(dataSource),
  });
}
