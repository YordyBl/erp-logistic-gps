import { isUuid } from '../../../shared/ids.js';
import { CoverageZoneInvariantError, CoverageZoneValidationError } from './errors.js';
import type { ZoneGeometry } from './ZoneGeometry.js';

export const COVERAGE_ZONE_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED'] as const;
export type CoverageZoneStatus = (typeof COVERAGE_ZONE_STATUSES)[number];

export const MAX_ZONE_PRIORITY = 999;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/;

export interface CoverageZoneProps {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly color: string;
  readonly priority: number;
  readonly status: CoverageZoneStatus;
  /** Published shape: what orders are matched against. Null only while DRAFT. */
  readonly geometry: ZoneGeometry | null;
  /** Edited shape waiting for «Publicar». Always present while DRAFT. */
  readonly pendingGeometry: ZoneGeometry | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CoverageZoneDetails {
  readonly name?: string | undefined;
  readonly color?: string | undefined;
  readonly priority?: number | undefined;
}

/**
 * A courier-defined delivery zone (RN-ZON-01).
 *
 * Status flow (RN-ZON-07): DRAFT → ACTIVE ⇄ PAUSED. A zone is born DRAFT and
 * is not matched to orders until published. Editing the shape of a published
 * zone stores it as pending, and only `publish()` makes it the shape orders
 * see; the name, colour and priority apply at once.
 */
export class CoverageZone {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly color: string;
  readonly priority: number;
  readonly status: CoverageZoneStatus;
  readonly geometry: ZoneGeometry | null;
  readonly pendingGeometry: ZoneGeometry | null;
  readonly createdAt: string;
  readonly updatedAt: string;

  private constructor(props: CoverageZoneProps) {
    this.id = props.id;
    this.organizationId = props.organizationId;
    this.name = props.name;
    this.color = props.color;
    this.priority = props.priority;
    this.status = props.status;
    this.geometry = props.geometry;
    this.pendingGeometry = props.pendingGeometry;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    Object.freeze(this);
  }

  /** Rebuilds a zone, re-checking every invariant (also used when reading rows). */
  static restore(props: CoverageZoneProps): CoverageZone {
    if (!isUuid(props.id)) {
      throw new CoverageZoneValidationError('id must be a UUID', { field: 'id' });
    }
    if (!isUuid(props.organizationId)) {
      throw new CoverageZoneValidationError('organizationId must be a UUID', { field: 'organizationId' });
    }
    if (!(COVERAGE_ZONE_STATUSES as readonly string[]).includes(props.status)) {
      throw new CoverageZoneValidationError('status is not a coverage zone status', { field: 'status' });
    }
    const shapeIsConsistent = props.status === 'DRAFT'
      ? props.geometry === null && props.pendingGeometry !== null
      : props.geometry !== null;
    if (!shapeIsConsistent) {
      throw new CoverageZoneInvariantError('A draft zone has only a pending shape; a published one always has a shape', {
        field: 'geometry',
      });
    }

    return new CoverageZone({
      ...props,
      name: normalizeZoneName(props.name),
      color: normalizeZoneColor(props.color),
      priority: requirePriority(props.priority),
    });
  }

  /** A new zone, drawn or imported: always a draft (RN-ZON-07). */
  static draft(props: Omit<CoverageZoneProps, 'status' | 'geometry' | 'pendingGeometry' | 'updatedAt'> & {
    readonly shape: ZoneGeometry;
  }): CoverageZone {
    const { shape, ...rest } = props;
    return CoverageZone.restore({
      ...rest,
      status: 'DRAFT',
      geometry: null,
      pendingGeometry: shape,
      updatedAt: props.createdAt,
    });
  }

  /** The shape being edited: the pending one if any, else the published one. */
  get currentGeometry(): ZoneGeometry {
    return (this.pendingGeometry ?? this.geometry) as ZoneGeometry;
  }

  withDetails(details: CoverageZoneDetails, updatedAt: string): CoverageZone {
    return this.with({
      name: details.name ?? this.name,
      color: details.color ?? this.color,
      priority: details.priority ?? this.priority,
      updatedAt,
    });
  }

  /** Replaces the shape; it waits as pending until the zone is published. */
  withShape(shape: ZoneGeometry, updatedAt: string): CoverageZone {
    return this.with({ pendingGeometry: shape, updatedAt });
  }

  /** Applies the pending shape; a draft becomes ACTIVE, a paused zone stays paused. */
  publish(updatedAt: string): CoverageZone {
    if (this.pendingGeometry === null) {
      throw new CoverageZoneInvariantError('The zone has no pending changes to publish', { field: 'status' });
    }
    return this.with({
      status: this.status === 'DRAFT' ? 'ACTIVE' : this.status,
      geometry: this.pendingGeometry,
      pendingGeometry: null,
      updatedAt,
    });
  }

  /** Stops matching new orders; orders already created keep their zone (RN-ZON-07). */
  pause(updatedAt: string): CoverageZone {
    if (this.status !== 'ACTIVE') {
      throw new CoverageZoneInvariantError('Only an active zone can be paused', { field: 'status' });
    }
    return this.with({ status: 'PAUSED', updatedAt });
  }

  resume(updatedAt: string): CoverageZone {
    if (this.status !== 'PAUSED') {
      throw new CoverageZoneInvariantError('Only a paused zone can be resumed', { field: 'status' });
    }
    return this.with({ status: 'ACTIVE', updatedAt });
  }

  private with(changes: Partial<CoverageZoneProps>): CoverageZone {
    return CoverageZone.restore({
      id: this.id,
      organizationId: this.organizationId,
      name: this.name,
      color: this.color,
      priority: this.priority,
      status: this.status,
      geometry: this.geometry,
      pendingGeometry: this.pendingGeometry,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      ...changes,
    });
  }
}

export function normalizeZoneName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 60) {
    throw new CoverageZoneValidationError('name must contain between 2 and 60 characters', { field: 'name' });
  }
  return name;
}

function normalizeZoneColor(value: unknown): string {
  const color = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!COLOR_PATTERN.test(color)) {
    throw new CoverageZoneValidationError('color must be a hex colour like #0c7a4b', { field: 'color' });
  }
  return color;
}

function requirePriority(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_ZONE_PRIORITY) {
    throw new CoverageZoneValidationError(`priority must be an integer from 1 to ${MAX_ZONE_PRIORITY}`, {
      field: 'priority',
    });
  }
  return value;
}
