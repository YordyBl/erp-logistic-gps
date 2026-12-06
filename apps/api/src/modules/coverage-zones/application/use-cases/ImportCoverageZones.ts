import { z } from 'zod';

import { CoverageZone } from '../../domain/CoverageZone.js';
import { CoverageZoneInvariantError, CoverageZoneValidationError } from '../../domain/errors.js';
import { readZoneFile, type ZoneFileFeature } from '../../domain/ZoneFile.js';
import type { ZoneImportLine } from '../../domain/ZoneImport.js';
import type { GeometryRejection, ZoneGeometry } from '../../domain/ZoneGeometry.js';
import { toCoverageZoneDto, toZoneImportDto, type CoverageZoneDto, type ZoneImportDto } from '../dto.js';
import type { Clock, CoverageZoneRepository, IdGenerator, ZoneOverlap, ZoneShapeInspector } from '../ports.js';
import { nextZoneDefaults, parseCommand } from '../validation.js';

/**
 * What the review step shows for one feature of the file (RN-ZON-03, 04):
 * - NEW: becomes a new draft zone.
 * - EXISTING: a zone with this name exists; the admin replaces its shape,
 *   renames the row or leaves it out.
 * - DUPLICATE: an earlier row of the same file has this name; rename it.
 * - SKIPPED: not a usable polygon; `reason` says why.
 */
export type ZoneImportResult = 'NEW' | 'EXISTING' | 'DUPLICATE' | 'SKIPPED';

export interface ZoneImportRowDto {
  readonly index: number;
  readonly sourceType: string | null;
  readonly sourceName: string | null;
  readonly name: string;
  readonly result: ZoneImportResult;
  readonly reason: GeometryRejection | null;
  readonly existingZoneId: string | null;
  readonly areaKm2: number | null;
  readonly overlaps: readonly ZoneOverlap[];
  readonly geometry: ZoneGeometry | null;
}

const commandSchema = z.strictObject({ organizationId: z.uuid(), file: z.string() });

const OMISSIONS = [
  'NOT_A_POLYGON', 'INVALID_COORDINATES', 'COORDINATES_OUT_OF_RANGE', 'RING_NOT_CLOSED',
  'TOO_FEW_VERTICES', 'TOO_MANY_VERTICES', 'SELF_INTERSECTION', 'LEFT_OUT',
] as const;

/**
 * `source` member of the reviewed FeatureCollection: the file the admin picked
 * and the features left out of the import, so the record can list them. It is
 * a GeoJSON foreign member, ignored by everything that reads the features.
 */
const sourceSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(255),
  format: z.enum(['GEOJSON', 'KML']),
  omitted: z.array(z.strictObject({
    name: z.string().trim().min(1).max(60),
    sourceType: z.string().trim().min(1).max(40).nullable(),
    reason: z.enum(OMISSIONS),
  })).max(1000),
});

interface ImportDependencies {
  readonly repository: CoverageZoneRepository;
  readonly inspector: ZoneShapeInspector;
}

/** Reads a GeoJSON file and reports what an import would do. Nothing is saved (RN-ZON-03). */
export class PreviewCoverageZoneImportUseCase {
  constructor(private readonly dependencies: ImportDependencies) {}

  async execute(input: unknown): Promise<{ readonly rows: ZoneImportRowDto[] }> {
    const command = parseCommand(commandSchema, input, 'Coverage zone import request is invalid');
    const rows = await analyzeFile(command.organizationId, readZoneFile(command.file), this.dependencies);
    return { rows };
  }
}

/**
 * Creates the zones of a reviewed file, all or none (RN-ZON-04).
 *
 * The web sends back the file as reviewed: left-out rows removed, names edited
 * in `properties.name`, and `properties.replaceExisting: true` on the rows that
 * replace the shape of an existing zone. The file is checked again here, so a
 * shape that is not valid, a repeated name or an existing name without
 * `replaceExisting` rejects the whole import.
 */
export class ImportCoverageZonesUseCase {
  constructor(private readonly dependencies: ImportDependencies & { readonly idGenerator: IdGenerator; readonly clock: Clock }) {}

  async execute(input: unknown): Promise<{
    readonly created: CoverageZoneDto[];
    readonly replaced: CoverageZoneDto[];
    readonly import: ZoneImportDto;
  }> {
    const command = parseCommand(commandSchema, input, 'Coverage zone import request is invalid');
    const { repository, idGenerator, clock } = this.dependencies;
    const features = readZoneFile(command.file);
    const source = readSource(command.file);
    const rows = await analyzeFile(command.organizationId, features, this.dependencies);

    const skipped = rows.filter((row) => row.result === 'SKIPPED');
    if (skipped.length > 0) {
      throw new CoverageZoneValidationError('Remove the features that cannot become zones before importing', {
        field: 'file',
        rows: skipped.map((row) => ({ index: row.index, reason: row.reason })),
      });
    }
    const duplicates = rows.filter((row) => row.result === 'DUPLICATE');
    const unconfirmed = rows.filter(
      (row) => row.result === 'EXISTING' && features.find((feature) => feature.index === row.index)?.replaceExisting !== true,
    );
    if (duplicates.length > 0 || unconfirmed.length > 0) {
      throw new CoverageZoneInvariantError('Some zone names are repeated or already exist', {
        field: 'name',
        names: [...duplicates, ...unconfirmed].map((row) => row.name),
      });
    }

    const now = clock.now();
    const existing = await repository.list(command.organizationId);
    const created: CoverageZone[] = [];
    const replaced: CoverageZone[] = [];

    for (const row of rows) {
      const shape = row.geometry as ZoneGeometry;
      const current = existing.find((zone) => zone.id === row.existingZoneId);
      if (current !== undefined) {
        replaced.push(current.withShape(shape, now));
        continue;
      }
      const defaults = nextZoneDefaults(existing, created.length);
      created.push(
        CoverageZone.draft({
          id: idGenerator.nextId(),
          organizationId: command.organizationId,
          name: row.name,
          color: defaults.color,
          priority: defaults.priority,
          shape,
          createdAt: now,
        }),
      );
    }

    const lines: ZoneImportLine[] = [
      ...rows.map((row) => ({
        name: row.name,
        sourceType: row.sourceType,
        outcome: row.existingZoneId === null ? 'CREATED' as const : 'REPLACED' as const,
        reason: null,
      })),
      ...source.omitted.map((line) => ({ ...line, outcome: 'OMITTED' as const })),
    ];
    const record = {
      id: idGenerator.nextId(),
      organizationId: command.organizationId,
      fileName: source.fileName,
      format: source.format,
      importedAt: now,
      lines,
    };

    await repository.saveImport([...created, ...replaced], record);
    return {
      created: created.map(toCoverageZoneDto),
      replaced: replaced.map(toCoverageZoneDto),
      import: toZoneImportDto(record),
    };
  }
}

/** The organization's last import, for the «Última importación» summary. */
export class GetLatestZoneImportUseCase {
  constructor(private readonly dependencies: { readonly repository: CoverageZoneRepository }) {}

  async execute(input: unknown): Promise<{ readonly import: ZoneImportDto | null }> {
    const command = parseCommand(z.strictObject({ organizationId: z.uuid() }), input, 'Coverage zone import request is invalid');
    const record = await this.dependencies.repository.latestImport(command.organizationId);
    return { import: record === null ? null : toZoneImportDto(record) };
  }
}

/** `readZoneFile` already proved the text is JSON, so only `source` is checked here. */
function readSource(file: string): z.infer<typeof sourceSchema> {
  const document: unknown = JSON.parse(file);
  const source = typeof document === 'object' && document !== null ? (document as { source?: unknown }).source : undefined;
  const parsed = sourceSchema.safeParse(source);
  if (!parsed.success) {
    throw new CoverageZoneValidationError('Describe the imported file in the `source` member', { field: 'source' });
  }
  return parsed.data;
}

async function analyzeFile(
  organizationId: string,
  features: readonly ZoneFileFeature[],
  { repository, inspector }: ImportDependencies,
): Promise<ZoneImportRowDto[]> {
  const existing = await repository.list(organizationId);
  const byName = new Map(existing.map((zone) => [zone.name.toLowerCase(), zone]));
  const seen = new Set<string>();

  const rows = features.map((feature) => {
    const key = feature.name.toLowerCase();
    const duplicate = feature.check.ok && seen.has(key);
    if (feature.check.ok) {
      seen.add(key);
    }
    const result: ZoneImportResult = !feature.check.ok
      ? 'SKIPPED'
      : duplicate
        ? 'DUPLICATE'
        : byName.has(key)
          ? 'EXISTING'
          : 'NEW';
    return {
      index: feature.index,
      sourceType: feature.sourceType,
      sourceName: feature.sourceName,
      name: feature.name,
      result,
      reason: feature.check.ok ? null : feature.check.reason,
      existingZoneId: result === 'EXISTING' ? (byName.get(key)?.id ?? null) : null,
      areaKm2: null as number | null,
      overlaps: [] as readonly ZoneOverlap[],
      geometry: feature.check.ok ? feature.check.geometry : null,
    };
  });

  const usable = rows.filter((row) => row.geometry !== null);
  const replacedIds = usable.flatMap((row) => (row.existingZoneId === null ? [] : [row.existingZoneId]));
  const inspections = await inspector.inspect(
    organizationId,
    usable.map((row) => ({ name: row.name, geometry: row.geometry as ZoneGeometry })),
    replacedIds,
  );

  return rows.map((row) => {
    const position = usable.indexOf(row);
    const inspection = position === -1 ? undefined : inspections[position];
    if (inspection === undefined) {
      return row;
    }
    if (!inspection.valid) {
      return { ...row, result: 'SKIPPED', reason: 'SELF_INTERSECTION', existingZoneId: null, geometry: null };
    }
    return { ...row, areaKm2: inspection.areaKm2, overlaps: inspection.overlaps };
  });
}
