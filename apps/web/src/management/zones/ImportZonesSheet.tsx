import { FileUp } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

import { ApiError, type ApiClient, type CoverageZone, type ZoneImportRow } from '../../api/client.js';
import { FileDropzone } from '../../components/FileDropzone.js';
import { FormSheet } from '../../components/FormSheet.js';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Field, FieldDescription, FieldLabel } from '../../components/ui/field.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';
import {
  REJECTION_LABELS, choiceProblem, defaultChoice, describeOverlaps, formatArea, toReviewedFile,
  type ImportChoice, type ImportDecision,
} from './zones.js';
import { KmlReadError, isKml, kmlToGeoJson } from './kml.js';

type ImportClient = Pick<ApiClient, 'previewCoverageZoneImport' | 'importCoverageZones'>;

/** RN-ZON-02: archivos de hasta 5 MB. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const DECISION_LABELS: Record<ImportDecision, string> = {
  create: 'Crear',
  replace: 'Reemplazar la forma',
  skip: 'No importar',
};

/**
 * Importa zonas de un GeoJSON (RN-ZON-02 a 04): se elige el archivo, la API lo revisa sin guardar
 * nada y el administrador decide qué hacer con cada polígono antes de crear las zonas.
 */
export function ImportZonesSheet({ open, client, zones, onOpenChange, onImported }: {
  readonly open: boolean;
  readonly client: ImportClient;
  readonly zones: readonly CoverageZone[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onImported: (summary: string) => void;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [fromKml, setFromKml] = useState(false);
  const [rows, setRows] = useState<readonly ZoneImportRow[] | null>(null);
  const [choices, setChoices] = useState<ReadonlyMap<number, ImportChoice>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = useMemo(() => new Map((rows ?? []).map((row) => {
    const choice = choices.get(row.index) ?? defaultChoice(row);
    return [row.index, choiceProblem(row, choice, choices, zones)] as const;
  })), [rows, choices, zones]);
  const included = (rows ?? []).filter((row) => (choices.get(row.index)?.decision ?? 'skip') !== 'skip');
  const blocked = [...problems.values()].some((problem) => problem !== null);

  function reset() {
    setFileName(null);
    setFromKml(false);
    setRows(null);
    setChoices(new Map());
    setError(null);
  }

  async function readFile(file: File | undefined) {
    reset();
    if (file === undefined) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('El archivo pesa más de 5 MB. Divídelo en partes más pequeñas.');
      return;
    }
    if (file.name.toLowerCase().endsWith('.kmz')) {
      setError('El KMZ es un KML comprimido. En Google My Maps marca «Exportar a un archivo .KML» o descomprímelo antes.');
      return;
    }
    setFileName(file.name);
    setBusy(true);
    try {
      const text = await file.text();
      const kml = isKml(file.name, text);
      setFromKml(kml);
      const preview = await client.previewCoverageZoneImport(kml ? kmlToGeoJson(text) : text);
      setRows(preview);
      setChoices(new Map(preview.map((row) => [row.index, defaultChoice(row)])));
    } catch (cause) {
      setError(cause instanceof KmlReadError
        ? 'El archivo no es un KML válido. Vuelve a exportarlo de Google My Maps.'
        : cause instanceof ApiError ? fileErrorMessage(cause) : 'No se pudo leer el archivo. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  function choose(index: number, change: Partial<ImportChoice>) {
    setChoices((current) => {
      const next = new Map(current);
      const previous = current.get(index);
      if (previous !== undefined) next.set(index, { ...previous, ...change });
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rows === null || included.length === 0 || blocked) return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.importCoverageZones(toReviewedFile(rows, choices, {
        fileName: fileName ?? 'zonas.geojson',
        format: fromKml ? 'KML' : 'GEOJSON',
      }));
      const parts = [
        result.created.length > 0 ? `${result.created.length} ${result.created.length === 1 ? 'zona creada' : 'zonas creadas'}` : '',
        result.replaced.length > 0 ? `${result.replaced.length} ${result.replaced.length === 1 ? 'forma reemplazada' : 'formas reemplazadas'}` : '',
      ].filter((part) => part !== '');
      reset();
      onImported(`Importación lista: ${parts.join(' y ')}. Quedan como borrador hasta que las publiques.`);
    } catch (cause) {
      setError(importErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const overlapRow = (rows ?? []).find((row) => row.overlaps.length > 0 && choices.get(row.index)?.decision !== 'skip');

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => { if (!next) reset(); onOpenChange(next); }}
      title="Importar zonas"
      description="GeoJSON (.geojson, .json) o KML exportado de Google My Maps."
      width="wider"
      onSubmit={(event) => void submit(event)}
      footer={(
        <>
          <Button type="button" variant="outline" onClick={() => { reset(); onOpenChange(false); }}>Cancelar</Button>
          <Button type="submit" disabled={busy || included.length === 0 || blocked}>
            {included.length === 1 ? 'Importar 1 zona' : `Importar ${included.length} zonas`}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-6">
        {rows === null ? (
          <Field>
            <FieldLabel htmlFor="zone-file">Archivo</FieldLabel>
            <FileDropzone
              id="zone-file" disabled={busy}
              accept=".geojson,.json,.kml,.kmz,application/geo+json,application/json,application/vnd.google-earth.kml+xml"
              supportText="GeoJSON (.geojson, .json) o KML · hasta 5 MB y 200 polígonos"
              onFile={(file) => void readFile(file)}
            />
            <FieldDescription>Nada se crea hasta que confirmes la revisión.</FieldDescription>
          </Field>
        ) : (
          <div className="flex items-center gap-3 rounded-lg border p-3">
            <FileUp className="size-6 shrink-0 text-primary" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-mono text-sm font-medium">{fileName}</span>
              <span className="text-xs text-muted-foreground">{fileSummary(rows, fromKml)}</span>
            </div>
            <Button type="button" variant="outline" onClick={reset}>Cambiar archivo</Button>
          </div>
        )}

        {error !== null && (
          <Alert variant="destructive">
            <AlertTitle>No se pudo importar</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {busy && rows === null && <p className="text-sm text-muted-foreground">Revisando {fileName}…</p>}

        {rows !== null && (
          <section aria-labelledby="zone-review" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 id="zone-review" className="text-sm font-medium">Revisa qué se va a crear</h3>
              <p className="text-xs text-muted-foreground">
                El nombre se toma de la propiedad «name» de cada polígono. Puedes cambiarlo y elegir qué hacer si ya existe una zona con ese nombre.
              </p>
            </div>
            <div className="overflow-hidden rounded-lg border">
            <Table className="min-w-2xl table-fixed">
              <TableHeader className="bg-muted">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[26%] px-3">Polígono del archivo</TableHead>
                  <TableHead className="w-[26%] px-3">Nombre de la zona</TableHead>
                  <TableHead className="w-[26%] px-3">Resultado</TableHead>
                  <TableHead className="w-[22%] px-3">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const choice = choices.get(row.index) ?? defaultChoice(row);
                  const problem = problems.get(row.index) ?? null;
                  const options: readonly ImportDecision[] = row.result === 'SKIPPED' ? ['skip']
                    : row.result === 'EXISTING' ? ['replace', 'create', 'skip'] : ['create', 'skip'];
                  return (
                    <TableRow key={row.index}>
                      <TableCell className="px-3 align-top font-mono text-xs break-words whitespace-normal">
                        {row.sourceType ?? 'Sin geometría'}{row.sourceName === null ? '' : ` · «${row.sourceName}»`}
                      </TableCell>
                      <TableCell className="px-3 align-top whitespace-normal has-[input:disabled]:select-none">
                        <Input
                          aria-label={`Nombre de la zona del polígono ${row.index}`} placeholder="Ej.: Moderna"
                          value={choice.name} disabled={choice.decision !== 'create'} aria-invalid={problem !== null || undefined}
                          onChange={(event) => choose(row.index, { name: event.target.value })}
                        />
                        {problem !== null && <p className="mt-1 text-xs text-destructive">{problem}</p>}
                      </TableCell>
                      <TableCell className="px-3 align-top whitespace-normal">
                        <div className="flex flex-col gap-1">
                          <ResultBadge row={row} />
                          <span className="text-xs text-muted-foreground">{resultNote(row)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="px-3 align-top">
                        <Select
                          value={choice.decision} disabled={options.length === 1}
                          onValueChange={(decision) => choose(row.index, {
                            decision: decision as ImportDecision,
                            ...(decision === 'create' && row.result === 'EXISTING' ? { name: '' } : {}),
                          })}
                        >
                          <SelectTrigger aria-label={`Qué hacer con el polígono ${row.index}`} className="w-full">
                            <SelectValue placeholder="Elige qué hacer" />
                          </SelectTrigger>
                          <SelectContent position="popper">
                            {options.map((option) => <SelectItem key={option} value={option}>{DECISION_LABELS[option]}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
            {overlapRow !== undefined && (
              <Alert>
                <AlertTitle>Hay zonas que se solapan</AlertTitle>
                <AlertDescription>
                  {overlapRow.name}: {describeOverlaps(overlapRow.overlaps).replace(/^Se/, 'se')}. Un pedido en esa franja toma la zona de
                  menor número de prioridad. Puedes recortar el polígono después en el mapa.
                </AlertDescription>
              </Alert>
            )}
            <p className="text-sm text-muted-foreground">
              Las zonas se crean como borrador y una forma reemplazada queda pendiente: los pedidos las usan recién cuando las publiques.
            </p>
          </section>
        )}
      </div>
    </FormSheet>
  );
}

/** «KML convertido a GeoJSON · 7 polígonos». */
function fileSummary(rows: readonly ZoneImportRow[], fromKml: boolean): string {
  const polygons = rows.filter((row) => row.sourceType === 'Polygon' || row.sourceType === 'MultiPolygon').length;
  return `${fromKml ? 'KML convertido a GeoJSON' : 'GeoJSON'} · ${polygons} ${polygons === 1 ? 'polígono' : 'polígonos'}`;
}

function ResultBadge({ row }: { readonly row: ZoneImportRow }) {
  if (row.result === 'NEW') return <Badge variant="success">Nueva</Badge>;
  if (row.result === 'EXISTING') return <Badge variant="warning">Ya existe</Badge>;
  if (row.result === 'DUPLICATE') return <Badge variant="warning">Nombre repetido</Badge>;
  return <Badge variant="destructive">Se omite</Badge>;
}

function resultNote(row: ZoneImportRow): string {
  if (row.result === 'SKIPPED') return row.reason === null ? 'No se puede importar' : REJECTION_LABELS[row.reason];
  if (row.result === 'DUPLICATE') return 'Otro polígono del archivo tiene este nombre';
  const notes = [
    row.result === 'EXISTING' ? 'Puedes reemplazar su forma' : '',
    row.areaKm2 === null ? '' : formatArea(row.areaKm2),
    row.overlaps.length > 0 ? describeOverlaps(row.overlaps) : '',
  ].filter((note) => note !== '');
  return notes.join(' · ');
}

function importErrorMessage(cause: unknown): string {
  const names = cause instanceof ApiError && typeof cause.details === 'object' && cause.details !== null
    ? (cause.details as { readonly names?: unknown }).names
    : undefined;
  if (cause instanceof ApiError && cause.status === 409 && Array.isArray(names)) {
    return `Estos nombres se repiten o ya existen: ${names.join(', ')}. Cámbialos o elige «Reemplazar la forma».`;
  }
  return 'No se pudieron crear las zonas. Revisa el archivo e inténtalo de nuevo.';
}

function fileErrorMessage(error: ApiError): string {
  const reason = typeof error.details === 'object' && error.details !== null
    ? (error.details as { readonly reason?: unknown }).reason
    : undefined;
  if (reason === 'NOT_JSON') return 'El archivo no es JSON. Si es un KML, conviértelo a GeoJSON primero.';
  if (reason === 'NOT_GEOJSON') return 'El archivo no es un GeoJSON con Features.';
  if (reason === 'NO_POLYGONS') return 'El archivo no tiene polígonos.';
  if (reason === 'TOO_MANY_POLYGONS') return 'El archivo tiene más de 200 polígonos.';
  if (error.status === 413) return 'El archivo pesa más de 5 MB.';
  return 'No se pudo leer el archivo. Revisa que sea un GeoJSON válido.';
}
