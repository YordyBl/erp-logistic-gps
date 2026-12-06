import type {
  CoverageZone,
  CoverageZoneStatus,
  ZoneGeometry,
  ZoneGeometryRejection,
  ZoneImportOmission,
  ZoneImportRecord,
  ZoneImportRow,
  ZoneOverlap,
} from '../../api/client.js';

export const ZONE_STATUS_LABELS: Record<CoverageZoneStatus, string> = {
  DRAFT: 'Borrador',
  ACTIVE: 'Activa',
  PAUSED: 'Pausada',
};

export const ZONE_STATUS_BADGES: Record<CoverageZoneStatus, 'success' | 'warning' | 'secondary'> = {
  DRAFT: 'warning',
  ACTIVE: 'success',
  PAUSED: 'secondary',
};

/** Por qué un polígono del archivo no se puede importar (RN-ZON-03). */
export const REJECTION_LABELS: Record<ZoneGeometryRejection, string> = {
  NOT_A_POLYGON: 'No es un polígono (punto o línea)',
  INVALID_COORDINATES: 'Coordenadas mal escritas',
  COORDINATES_OUT_OF_RANGE: 'Coordenadas fuera de rango',
  RING_NOT_CLOSED: 'El polígono no está cerrado',
  TOO_FEW_VERTICES: 'Tiene menos de 3 vértices',
  TOO_MANY_VERTICES: 'Tiene demasiados vértices',
  SELF_INTERSECTION: 'El borde se cruza consigo mismo',
};

/** Colores que se ofrecen al editar una zona (la paleta del lienzo). */
export const ZONE_COLORS: readonly { readonly value: string; readonly label: string }[] = [
  { value: '#0c7a4b', label: 'Verde' },
  { value: '#1d5aa0', label: 'Azul' },
  { value: '#b4232f', label: 'Rojo' },
  { value: '#7a2f70', label: 'Morado' },
  { value: '#e3a008', label: 'Ámbar' },
  { value: '#16201a', label: 'Negro' },
  { value: '#0f766e', label: 'Turquesa' },
  { value: '#c2410c', label: 'Naranja' },
];

/** La forma que se ve y se edita: la pendiente si hay, si no la publicada. */
export function currentShape(zone: CoverageZone): ZoneGeometry | null {
  return zone.pendingGeometry ?? zone.geometry;
}

const AREA = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 1 });

export function formatArea(km2: number): string {
  return `${AREA.format(km2)} km²`;
}

/** «Se solapa con Moderna (0.4 km²) y Centro (1.2 km²)». */
export function describeOverlaps(overlaps: readonly ZoneOverlap[]): string {
  const parts = overlaps.map((overlap) => `${overlap.name} (${formatArea(overlap.areaKm2)})`);
  const list = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
  return `Se solapa con ${list}`;
}

/** Archivo GeoJSON para usar las zonas en Google My Maps u otras herramientas (RN-ZON-09). */
export function toExportFile(zones: readonly CoverageZone[]): string {
  const features = zones.flatMap((zone) => {
    const geometry = zone.geometry ?? zone.pendingGeometry;
    return geometry === null ? [] : [{
      type: 'Feature',
      properties: { name: zone.name, color: zone.color, priority: zone.priority, status: zone.status },
      geometry,
    }];
  });
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

/** Lo que el administrador decide para cada fila del archivo (RN-ZON-04). */
export type ImportDecision = 'create' | 'replace' | 'skip';

export interface ImportChoice {
  readonly decision: ImportDecision;
  readonly name: string;
}

/** Decisión inicial: lo nuevo se crea, lo existente se reemplaza y lo demás se omite. */
export function defaultChoice(row: ZoneImportRow): ImportChoice {
  const decision: ImportDecision = row.result === 'NEW' ? 'create' : row.result === 'EXISTING' ? 'replace' : 'skip';
  return { decision, name: row.name };
}

/**
 * Problema de una fila con su decisión, o null si se puede importar. Repite lo que la API valida
 * para avisar antes de enviar: nombre de 2 a 60 caracteres, único en el archivo y sin chocar con
 * una zona existente salvo que la reemplace.
 */
export function choiceProblem(
  row: ZoneImportRow,
  choice: ImportChoice,
  choices: ReadonlyMap<number, ImportChoice>,
  zones: readonly CoverageZone[],
): string | null {
  if (choice.decision === 'skip' || choice.decision === 'replace') return null;
  const name = choice.name.trim();
  if (name.length < 2 || name.length > 60) return 'El nombre debe tener entre 2 y 60 caracteres.';
  const key = name.toLowerCase();
  if (zones.some((zone) => zone.name.toLowerCase() === key)) return 'Ya existe una zona con ese nombre.';
  const repeated = [...choices.entries()].some(([index, other]) =>
    index !== row.index && other.decision !== 'skip' && other.name.trim().toLowerCase() === key);
  return repeated ? 'Otra fila del archivo usa el mismo nombre.' : null;
}

/** Por qué no se importó un elemento del archivo, para el detalle de la importación. */
export const OMISSION_LABELS: Record<ZoneImportOmission, string> = {
  ...REJECTION_LABELS,
  LEFT_OUT: 'Se decidió no importarlo',
};

/** El archivo elegido, que la API guarda como registro de la importación. */
export interface ImportSource {
  readonly fileName: string;
  readonly format: 'GEOJSON' | 'KML';
}

/**
 * El archivo revisado que se envía para importar: sin las filas omitidas y con los nombres elegidos.
 * Las omitidas viajan en `source`, para que el registro de la importación diga qué quedó fuera y por qué.
 */
export function toReviewedFile(
  rows: readonly ZoneImportRow[],
  choices: ReadonlyMap<number, ImportChoice>,
  source: ImportSource,
): string {
  const included = (row: ZoneImportRow) => {
    const choice = choices.get(row.index);
    return choice !== undefined && choice.decision !== 'skip' && row.geometry !== null;
  };
  const omitted = rows.filter((row) => !included(row)).map((row) => ({
    name: row.name,
    sourceType: row.sourceType,
    reason: row.reason ?? 'LEFT_OUT',
  }));
  const features = rows.flatMap((row) => {
    const choice = choices.get(row.index);
    if (choice === undefined || !included(row)) return [];
    return [{
      type: 'Feature',
      properties: {
        name: choice.decision === 'replace' ? row.name : choice.name.trim(),
        ...(choice.decision === 'replace' ? { replaceExisting: true } : {}),
      },
      geometry: row.geometry,
    }];
  });
  return JSON.stringify({ type: 'FeatureCollection', features, source: { ...source, omitted } });
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * «KML · 7 polígonos leídos · 6 creados · 1 omitido: «Ate», no es un polígono (punto o línea)».
 * Con una sola omisión se nombra y se dice por qué, como en el lienzo; con más, va al detalle.
 */
export function describeImport(record: ZoneImportRecord): string {
  const omittedLines = record.lines.filter((line) => line.outcome === 'OMITTED');
  const onlyOmission = omittedLines.length === 1 ? omittedLines[0] : undefined;
  const parts = [
    record.format === 'KML' ? 'KML' : 'GeoJSON',
    plural(record.polygonsRead, 'polígono leído', 'polígonos leídos'),
    plural(record.created, 'creado', 'creados'),
    record.replaced > 0 ? plural(record.replaced, 'reemplazado', 'reemplazados') : '',
    record.omitted > 0 ? plural(record.omitted, 'omitido', 'omitidos') : '',
  ].filter((part) => part !== '');
  const reason = onlyOmission?.reason ?? null;
  const detail = onlyOmission === undefined || reason === null
    ? ''
    : `: «${onlyOmission.name}», ${OMISSION_LABELS[reason].charAt(0).toLowerCase()}${OMISSION_LABELS[reason].slice(1)}`;
  return `${parts.join(' · ')}${detail}.`;
}
