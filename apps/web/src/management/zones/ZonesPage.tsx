import { Download, Map as MapIcon, Maximize2, Minimize2, PenLine, Plus, Upload } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import {
  ApiError, type ApiClient, type CoverageZone, type CoverageZoneAction, type ZoneGeometry, type ZoneImportRecord, type ZoneOverlap,
} from '../../api/client.js';
import { ErrorNotice, LoadingRows, SuccessNotice } from '../../components/Notices.js';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '../../components/ui/card.js';
import { SidebarTrigger } from '../../components/ui/sidebar.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../components/ui/empty.js';
import { downloadBlob } from '../../lib/download.js';
import { ImportZonesSheet } from './ImportZonesSheet.js';
import { ZoneImportDetailSheet } from './ZoneImportDetailSheet.js';
import { ZoneDetailsSheet, type ZoneDetailsForm } from './ZoneDetailsSheet.js';
import { ZoneMap, type ZoneMapMode } from './ZoneMap.js';
import { ZONE_COLORS, ZONE_STATUS_BADGES, ZONE_STATUS_LABELS, describeImport, describeOverlaps, toExportFile } from './zones.js';

type ZonesClient = Pick<ApiClient, 'listCoverageZones' | 'latestCoverageZoneImport' | 'createCoverageZone' | 'updateCoverageZone'
  | 'changeCoverageZoneStatus' | 'previewCoverageZoneImport' | 'importCoverageZones'>;

const ACTION_DONE: Record<CoverageZoneAction, string> = {
  publish: 'publicada: los pedidos nuevos ya usan esta forma',
  pause: 'pausada: deja de asignarse a pedidos nuevos',
  resume: 'reactivada',
};

/**
 * Zonas de cobertura (entrega 2, RN-ZON-01 a 09). El administrador dibuja, importa, edita, publica
 * y pausa zonas; el operador solo las consulta.
 */
export function ZonesPage({ client, canEdit }: {
  readonly client: ZonesClient;
  /** Solo ADMIN escribe (RN-ZON-01). */
  readonly canEdit: boolean;
}) {
  const [zones, setZones] = useState<readonly CoverageZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<ZoneMapMode>('view');
  const [shape, setShape] = useState<ZoneGeometry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [overlaps, setOverlaps] = useState<{ readonly zone: string; readonly overlaps: readonly ZoneOverlap[] } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'create' | 'edit' | null>(null);
  const [form, setForm] = useState<ZoneDetailsForm>({ name: '', color: '', priority: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [lastImport, setLastImport] = useState<ZoneImportRecord | null>(null);
  const [importDetail, setImportDetail] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loaded, latest] = await Promise.all([client.listCoverageZones(), client.latestCoverageZoneImport()]);
      setZones(loaded);
      setLastImport(latest);
    } catch {
      setLoadError('No se pudieron cargar las zonas. Comprueba la conexión e inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const selected = zones.find((zone) => zone.id === selectedId) ?? null;
  const activeCount = zones.filter((zone) => zone.status === 'ACTIVE').length;

  function clearMessages() {
    setNotice(null);
    setOverlaps(null);
    setActionError(null);
  }

  function replaceZone(zone: CoverageZone) {
    setZones((current) => {
      const others = current.filter((other) => other.id !== zone.id);
      return [...others, zone].sort((left, right) => left.priority - right.priority || left.name.localeCompare(right.name));
    });
  }

  function startDrawing() {
    clearMessages();
    setSelectedId(null);
    setShape(null);
    setMode('draw');
  }

  function startEditingShape() {
    clearMessages();
    setShape(null);
    setMode('edit');
  }

  function cancelShape() {
    setShape(null);
    setMode('view');
  }

  function openImport() {
    clearMessages();
    setFullscreen(false);
    setImporting(true);
  }

  function openCreate() {
    // Los datos de la zona se piden en un panel lateral: sale de la pantalla completa, sin perder el dibujo.
    setFullscreen(false);
    const used = new Set(zones.map((zone) => zone.color));
    const color = ZONE_COLORS.find((option) => !used.has(option.value))?.value ?? ZONE_COLORS[0]?.value ?? '#0c7a4b';
    const priority = zones.reduce((max, zone) => Math.max(max, zone.priority), 0) + 1;
    setForm({ name: '', color, priority: String(Math.min(priority, 999)) });
    setFormError(null);
    setSheet('create');
  }

  function openEditDetails(zone: CoverageZone) {
    clearMessages();
    setForm({ name: zone.name, color: zone.color, priority: String(zone.priority) });
    setFormError(null);
    setSheet('edit');
  }

  async function submitDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const priority = Number(form.priority);
    if (!Number.isInteger(priority) || priority < 1 || priority > 999) {
      setFormError('La prioridad debe ser un número entero entre 1 y 999.');
      return;
    }
    if (form.color === '') {
      setFormError('Elige un color para la zona.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const details = { name: form.name.trim(), color: form.color, priority };
      const saved = sheet === 'create' && shape !== null
        ? await client.createCoverageZone({ ...details, geometry: shape })
        : selected === null ? null : await client.updateCoverageZone(selected.id, details);
      if (saved === null) return;
      replaceZone(saved.zone);
      setSelectedId(saved.zone.id);
      setSheet(null);
      setShape(null);
      setMode('view');
      showSaved(saved.zone, saved.overlaps, sheet === 'create'
        ? `La zona ${saved.zone.name} se creó como borrador. Publícala para que los pedidos la usen.`
        : `La zona ${saved.zone.name} se actualizó.`);
    } catch (cause) {
      setFormError(cause instanceof ApiError && cause.status === 409
        ? 'Ya existe una zona con ese nombre.'
        : shapeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveShape() {
    if (selected === null || shape === null) return;
    setBusy(true);
    clearMessages();
    try {
      const saved = await client.updateCoverageZone(selected.id, { geometry: shape });
      replaceZone(saved.zone);
      setShape(null);
      setMode('view');
      showSaved(saved.zone, saved.overlaps, saved.zone.status === 'DRAFT'
        ? `Se guardó la forma de ${saved.zone.name}.`
        : `Se guardó la nueva forma de ${saved.zone.name}. Los pedidos siguen usando la anterior hasta que la publiques.`);
    } catch (cause) {
      setActionError(shapeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function showSaved(zone: CoverageZone, found: readonly ZoneOverlap[], message: string) {
    setNotice(message);
    setOverlaps(found.length > 0 ? { zone: zone.name, overlaps: found } : null);
  }

  async function changeStatus(zone: CoverageZone, action: CoverageZoneAction) {
    setBusy(true);
    clearMessages();
    try {
      const updated = await client.changeCoverageZoneStatus(zone.id, action);
      replaceZone(updated);
      setNotice(`Zona ${updated.name} ${ACTION_DONE[action]}.`);
    } catch (cause) {
      setActionError(cause instanceof ApiError && cause.status === 409
        ? 'La zona cambió mientras tanto. Recarga la página para ver su estado actual.'
        : 'No se pudo cambiar el estado de la zona. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  function exportZones() {
    downloadBlob(new Blob([toExportFile(zones)], { type: 'application/geo+json' }), 'zonas-de-cobertura.geojson');
  }

  const messages = (
    <>
      {loadError !== null && <ErrorNotice action={<Button variant="outline" onClick={() => void load()}>Reintentar</Button>}>{loadError}</ErrorNotice>}
      {actionError !== null && <ErrorNotice>{actionError}</ErrorNotice>}
      {notice !== null && <SuccessNotice>{notice}</SuccessNotice>}
      {overlaps !== null && (
        <Alert>
          <AlertTitle>{overlaps.zone} se solapa con otras zonas</AlertTitle>
          <AlertDescription>
            {describeOverlaps(overlaps.overlaps)}. Un pedido en esa franja toma la zona de menor número de prioridad.
          </AlertDescription>
        </Alert>
      )}
    </>
  );

  // Importar, exportar y dibujar: junto al título, o sobre el mapa en pantalla completa.
  const actions = mode === 'view' && (
    <>
      {canEdit && <Button variant="outline" onClick={openImport}><Upload />Importar GeoJSON o KML</Button>}
      <Button variant="outline" disabled={zones.length === 0} onClick={exportZones}><Download />Exportar GeoJSON</Button>
      {canEdit && <Button onClick={startDrawing}><Plus />Dibujar zona</Button>}
    </>
  );

  /** El mapa con sus controles encima. Se usa en la página y en la pantalla completa. */
  function mapSurface(inFullscreen: boolean) {
    return (
      <div className="relative size-full">
        {mapUnavailable ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon"><MapIcon /></EmptyMedia>
              <EmptyTitle>No se pudo cargar el mapa</EmptyTitle>
              <EmptyDescription>Revisa la conexión y recarga la página. La lista de zonas sigue disponible.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ZoneMap
            zones={zones} selectedId={selectedId} mode={mode} workingShape={shape}
            onSelect={(zoneId) => { clearMessages(); setSelectedId(zoneId); }}
            onShapeChange={setShape}
            onUnavailable={() => setMapUnavailable(true)}
          />
        )}

        <div className="absolute top-3 left-3 flex max-w-[calc(100%-5rem)] flex-col gap-2">
          {inFullscreen ? (
            <div className="flex flex-wrap gap-2">
              {actions}
              <Button variant="outline" onClick={() => setFullscreen(false)}><Minimize2 />Salir de pantalla completa</Button>
            </div>
          ) : (
            <Button variant="outline" size="icon" aria-label="Pantalla completa" title="Pantalla completa" onClick={() => setFullscreen(true)}>
              <Maximize2 />
            </Button>
          )}
          <div className="flex max-w-md flex-col gap-2 [&_[data-slot=alert-description]]:text-xs">{messages}</div>
        </div>

        {mode !== 'view' && (
          <div className="absolute bottom-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full border bg-background py-1.5 pr-1.5 pl-4 shadow-sm">
            <p className="truncate text-xs text-muted-foreground">
              {mode === 'draw'
                ? shape === null ? 'Clic en cada vértice; cierra en el primero' : 'Arrastra los vértices para ajustar'
                : <>Editando <strong className="text-foreground">{selected?.name}</strong> · arrastra los vértices</>}
            </p>
            <div className="flex shrink-0 gap-1.5">
              <Button variant="ghost" onClick={cancelShape}>Cancelar</Button>
              {mode === 'draw'
                ? <Button disabled={shape === null} onClick={openCreate}>Continuar</Button>
                : <Button disabled={shape === null || busy} onClick={() => void saveShape()}>{busy ? 'Guardando…' : 'Guardar forma'}</Button>}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Zonas va sin el header de la app: en el celular, el menú se abre desde aquí. */}
      <SidebarTrigger className="-ml-1 md:hidden" />
      <PageHeader
        title="Zonas de cobertura"
        description={zones.length === 0
          ? 'Define dónde repartes: dibuja tus zonas en el mapa o impórtalas de Google My Maps.'
          : `${activeCount} ${activeCount === 1 ? 'zona activa' : 'zonas activas'} de ${zones.length} · los pedidos usan una zona recién cuando la publicas`}
      >
        {actions}
      </PageHeader>

      {/* El alto descuenta el padding y el título: el mapa llena lo que queda de pantalla. */}
      <div className="flex flex-col gap-4 lg:h-[calc(100svh-9rem)] lg:min-h-[520px] lg:flex-row">
        <Card className="relative h-[60svh] min-h-[360px] gap-0 overflow-hidden p-0 lg:h-auto lg:flex-[1.6]">
          {fullscreen
            ? <p className="grid size-full place-items-center text-sm text-muted-foreground">El mapa está abierto en pantalla completa.</p>
            : mapSurface(false)}
        </Card>

        <Card className="max-h-96 min-w-0 gap-0 overflow-hidden py-0 lg:max-h-none lg:flex-1">
          <CardHeader className="border-b px-4 py-3 [.border-b]:pb-3">
            <CardTitle>Zonas</CardTitle>
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto p-0">
          {loading ? (
            <div className="p-4"><LoadingRows label="Cargando zonas" /></div>
          ) : zones.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><MapIcon /></EmptyMedia>
                <EmptyTitle>Aún no hay zonas</EmptyTitle>
                <EmptyDescription>
                  {canEdit
                    ? 'Dibuja la primera en el mapa o importa las que ya tienes en Google My Maps. Una zona se usa en pedidos recién cuando la publicas.'
                    : 'Un administrador debe crear las zonas de reparto.'}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul aria-label="Zonas de cobertura">
              {zones.map((zone) => (
                <ZoneItem
                  key={zone.id} zone={zone} selected={zone.id === selectedId} canEdit={canEdit && mode === 'view'} busy={busy}
                  onSelect={() => { clearMessages(); setSelectedId(zone.id); }}
                  onEditDetails={() => openEditDetails(zone)}
                  onEditShape={startEditingShape}
                  onAction={(action) => void changeStatus(zone, action)}
                />
              ))}
            </ul>
          )}
          </CardContent>
          {lastImport !== null && (
            <CardFooter className="flex-col items-start gap-1 border-t bg-muted/50 px-4 py-3 [.border-t]:pt-3">
              <span className="text-sm font-medium">Última importación</span>
              <p className="text-xs text-muted-foreground">
                <span className="font-mono text-foreground">{lastImport.fileName}</span> · {describeImport(lastImport)}
              </p>
              <Button variant="link" className="px-0" onClick={() => setImportDetail(true)}>Ver el detalle de la importación</Button>
            </CardFooter>
          )}
        </Card>
      </div>

      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent
          showCloseButton={false}
          className="h-[calc(100svh-2rem)] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0 sm:max-w-[calc(100vw-2rem)]"
        >
          <DialogTitle className="sr-only">Zonas de cobertura en pantalla completa</DialogTitle>
          <DialogDescription className="sr-only">Mapa de las zonas para verlas o dibujarlas con más espacio.</DialogDescription>
          {fullscreen && mapSurface(true)}
        </DialogContent>
      </Dialog>

      <ZoneDetailsSheet
        open={sheet !== null} creating={sheet === 'create'} form={form} saving={busy} error={formError}
        onChange={setForm} onOpenChange={(open) => { if (!open) setSheet(null); }}
        onSubmit={(event) => void submitDetails(event)}
      />
      {lastImport !== null && <ZoneImportDetailSheet record={lastImport} open={importDetail} onOpenChange={setImportDetail} />}
      <ImportZonesSheet
        open={importing} client={client} zones={zones} onOpenChange={setImporting}
        onImported={(summary) => { setImporting(false); setNotice(summary); void load(); }}
      />
    </div>
  );
}

function ZoneItem({ zone, selected, canEdit, busy, onSelect, onEditDetails, onEditShape, onAction }: {
  readonly zone: CoverageZone;
  readonly selected: boolean;
  readonly canEdit: boolean;
  readonly busy: boolean;
  readonly onSelect: () => void;
  readonly onEditDetails: () => void;
  readonly onEditShape: () => void;
  readonly onAction: (action: CoverageZoneAction) => void;
}) {
  const pendingChanges = zone.status !== 'DRAFT' && zone.pendingGeometry !== null;
  return (
    <li className={`border-b last:border-b-0 ${selected ? 'bg-muted/60' : ''}`}>
      <button
        type="button" aria-pressed={selected} onClick={onSelect}
        className="grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left"
      >
        <span aria-hidden="true" className="size-3.5 rounded-sm" style={{ backgroundColor: zone.color }} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{zone.name}</span>
          <span className="text-xs text-muted-foreground">Prioridad {zone.priority}</span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <Badge variant={ZONE_STATUS_BADGES[zone.status]}>{ZONE_STATUS_LABELS[zone.status]}</Badge>
          {pendingChanges && <Badge variant="info">Cambios sin publicar</Badge>}
        </span>
      </button>
      {selected && canEdit && (
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          {zone.pendingGeometry !== null && (
            <Button disabled={busy} onClick={() => onAction('publish')}>Publicar</Button>
          )}
          {zone.status === 'ACTIVE' && <Button variant="outline" disabled={busy} onClick={() => onAction('pause')}>Pausar</Button>}
          {zone.status === 'PAUSED' && <Button variant="outline" disabled={busy} onClick={() => onAction('resume')}>Reactivar</Button>}
          <Button variant="outline" disabled={busy} onClick={onEditShape}><PenLine />Editar forma</Button>
          <Button variant="outline" disabled={busy} onClick={onEditDetails}>Editar datos</Button>
        </div>
      )}
    </li>
  );
}

function shapeErrorMessage(cause: unknown): string {
  if (cause instanceof ApiError && typeof cause.details === 'object' && cause.details !== null
      && (cause.details as { readonly reason?: unknown }).reason === 'SELF_INTERSECTION') {
    return 'El borde de la zona se cruza consigo mismo. Mueve los vértices para que no se crucen.';
  }
  return 'No se pudo guardar la zona. Revisa los datos e inténtalo de nuevo.';
}
