import { Tag } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { ApiError, type ApiClient, type CoverageZone, type TariffVersion } from '../../api/client.js';
import { DateField } from '../../components/FormFields.js';
import { LoadingRows } from '../../components/Notices.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card.js';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../../components/ui/dialog.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../components/ui/empty.js';
import { SidebarTrigger } from '../../components/ui/sidebar.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs.js';
import { formatPlannedDate } from '../../lib/dates.js';
import { FreightSimulator } from './FreightSimulator.js';
import { PriceMatrix } from './PriceMatrix.js';
import { SurchargesList } from './SurchargesList.js';
import {
  STAGE_BADGES, STAGE_LABELS, fromPriceDraft, fromSurchargeDraft, latestPublished, limaToday, toPriceDraft, toSurchargeDraft,
  type PriceDraft, type PriceField, type SurchargeDraft, type SurchargeField,
} from './tariffs.js';

type TariffClient = Pick<ApiClient, 'listCoverageZones' | 'listTariffVersions' | 'createTariffDraft' | 'updateTariffDraft'
  | 'publishTariffDraft' | 'discardTariffDraft' | 'quoteFreight'>;

/**
 * Tarifario general (entrega 2, fase 2; RN-TAR-01, 02, 03 y 05). El administrador edita un borrador
 * con el flete por zona y rango de peso y lo publica desde una fecha; el operador lo consulta y simula.
 */
export function TariffPage({ client, canEdit }: {
  readonly client: TariffClient;
  /** Solo ADMIN edita y publica. */
  readonly canEdit: boolean;
}) {
  const [zones, setZones] = useState<readonly CoverageZone[]>([]);
  const [versions, setVersions] = useState<readonly TariffVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prices, setPrices] = useState<PriceDraft | null>(null);
  const [surcharges, setSurcharges] = useState<SurchargeDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [publishError, setPublishError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const draft = versions.find((version) => version.stage === 'DRAFT') ?? null;
  const current = versions.find((version) => version.stage === 'CURRENT') ?? null;
  const base = latestPublished(versions);

  const showVersions = useCallback((loaded: readonly TariffVersion[]) => {
    setVersions(loaded);
    const loadedDraft = loaded.find((version) => version.stage === 'DRAFT');
    setPrices(loadedDraft === undefined ? null : toPriceDraft(loadedDraft.prices));
    setSurcharges(loadedDraft === undefined ? null : toSurchargeDraft(loadedDraft.surcharges));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loadedZones, loadedVersions] = await Promise.all([client.listCoverageZones(), client.listTariffVersions()]);
      // Las zonas en borrador aún no reciben pedidos; se tarifan cuando se publican.
      setZones(loadedZones.filter((zone) => zone.status !== 'DRAFT'));
      showVersions(loadedVersions);
    } catch {
      setLoadError('No se pudo cargar el tarifario. Comprueba la conexión e inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }, [client, showVersions]);

  useEffect(() => { void load(); }, [load]);

  function clearMessages() {
    setActionError(null);
  }

  function changePrice(zoneId: string, field: PriceField, text: string) {
    setPrices((before) => {
      const row = before?.[zoneId] ?? { upTo1KgCents: '', upTo3KgCents: '', upTo5KgCents: '', upTo10KgCents: '', extraKgCents: '' };
      return { ...before, [zoneId]: { ...row, [field]: text } };
    });
    setDirty(true);
  }

  function changeSurcharge(field: SurchargeField, text: string) {
    setSurcharges((before) => (before === null ? before : { ...before, [field]: text }));
    setDirty(true);
  }

  /** Guarda precios y recargos; devuelve false si alguno está mal escrito. */
  async function saveDraft(): Promise<boolean> {
    const rows = prices === null ? [] : fromPriceDraft(prices);
    const charges = surcharges === null ? null : fromSurchargeDraft(surcharges);
    if (rows === null || charges === null) {
      setActionError('Hay valores mal escritos. Usa números como 11 o 11.50; los porcentajes, hasta 100.');
      return false;
    }
    const saved = await client.updateTariffDraft(rows, charges);
    setVersions((before) => before.map((version) => (version.id === saved.id ? saved : version)));
    setDirty(false);
    return true;
  }

  async function run(action: () => Promise<void>, failure: string) {
    clearMessages();
    setBusy(true);
    try {
      await action();
    } catch {
      setActionError(failure);
    } finally {
      setBusy(false);
    }
  }

  function startDraft() {
    void run(async () => {
      await client.createTariffDraft();
      showVersions(await client.listTariffVersions());
    }, 'No se pudo empezar el borrador. Recarga la página e inténtalo de nuevo.');
  }

  function save() {
    void run(async () => {
      await saveDraft();
    }, 'No se pudo guardar el borrador. Inténtalo de nuevo.');
  }

  function discard() {
    setDiscarding(false);
    void run(async () => {
      await client.discardTariffDraft();
      showVersions(await client.listTariffVersions());
    }, 'No se pudo descartar el borrador. Inténtalo de nuevo.');
  }

  function openPublish() {
    clearMessages();
    setPublishError(null);
    setEffectiveFrom(limaToday());
    setPublishing(true);
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (effectiveFrom === '') return setPublishError('Elige desde qué día rige.');
    setPublishError(null);
    setBusy(true);
    try {
      if (dirty && !(await saveDraft())) {
        setPublishing(false);
        return;
      }
      await client.publishTariffDraft(effectiveFrom);
      setPublishing(false);
      showVersions(await client.listTariffVersions());
    } catch (cause) {
      setPublishError(publishErrorMessage(cause, zones));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingRows label="Cargando el tarifario" />;
  if (loadError !== null) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No se pudo cargar el tarifario</EmptyTitle>
          <EmptyDescription>{loadError}</EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" onClick={() => void load()}>Reintentar</Button>
      </Empty>
    );
  }

  const scheduled = versions.filter((version) => version.stage === 'SCHEDULED');
  const editing = draft !== null && canEdit;

  return (
    <div className="flex flex-col gap-6">
      {/* Tarifario va sin el header de la app: en el celular, el menú se abre desde aquí. */}
      <SidebarTrigger className="-ml-1 md:hidden" />
      <PageHeader title="Tarifario" description={describeState(draft, current, scheduled.at(0) ?? null)}>
        {canEdit && (draft === null ? (
          zones.length > 0 && <Button disabled={busy} onClick={startDraft}>{base === null ? 'Crear tarifario' : 'Editar tarifas'}</Button>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={() => setDiscarding(true)}>Descartar borrador</Button>
            <Button variant="outline" disabled={busy || !dirty} onClick={save}>Guardar borrador</Button>
            <Button disabled={busy} onClick={openPublish}>Publicar</Button>
          </>
        ))}
      </PageHeader>

      {actionError !== null && <p role="alert" className="-mt-4 text-sm text-destructive">{actionError}</p>}

      {zones.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon"><Tag /></EmptyMedia>
            <EmptyTitle>Primero publica tus zonas</EmptyTitle>
            <EmptyDescription>El flete se pone por zona. Publica al menos una zona de cobertura para armar el tarifario.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Tabs defaultValue="general" className="gap-6">
          <TabsList variant="line" aria-label="Tarifario">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="history">Historial de versiones</TabsTrigger>
          </TabsList>

          <TabsContent value="general" className="flex flex-col gap-6">
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
                <CardTitle>Flete base por zona y peso (S/, IGV incluido)</CardTitle>
                <span className="text-xs text-muted-foreground">
                  Peso real redondeado al siguiente 0.1 kg · sobre 10 kg suma cada kg adicional
                </span>
              </CardHeader>
              <CardContent className="p-0">
                {!editing && base === null ? (
                  <p className="p-4 text-sm text-muted-foreground">
                    {canEdit ? 'Aún no hay tarifas. Crea el tarifario para ponerle precio a cada zona.' : 'Un administrador debe crear el tarifario.'}
                  </p>
                ) : (
                  <PriceMatrix zones={zones} shown={current ?? base} base={base}
                    draft={editing ? prices : null} onChange={changePrice} />
                )}
              </CardContent>
            </Card>

            <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-start">
              <Card className="gap-0 py-0">
                <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
                  <CardTitle>Recargos y cobros adicionales</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <SurchargesList shown={(current ?? base)?.surcharges ?? null} base={base?.surcharges ?? null}
                    draft={editing ? surcharges : null} onChange={changeSurcharge} />
                </CardContent>
              </Card>

              <Card className="gap-0 py-0">
                <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
                  <CardTitle>Simular un flete</CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  {/* Con otras versiones el resultado anterior ya no vale: se vuelve a empezar. */}
                  <FreightSimulator key={`${current?.id}:${draft?.id}:${draft?.updatedAt}`} client={client} zones={zones} current={current} draft={editing ? draft : null} unsaved={dirty} />
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="history">
            <Card className="gap-0 py-0">
              <CardContent className="p-0">
                {versions.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Aún no hay versiones.</p> : (
                  <Table className="[&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-4">
                    <TableHeader>
                      <TableRow><TableHead>Versión</TableHead><TableHead>Estado</TableHead><TableHead>Rige desde</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {versions.map((version) => (
                        <TableRow key={version.id}>
                          <TableCell className="font-medium">Versión {version.number}</TableCell>
                          <TableCell><Badge variant={STAGE_BADGES[version.stage]}>{STAGE_LABELS[version.stage]}</Badge></TableCell>
                          <TableCell>{version.effectiveFrom === null ? '—' : formatPlannedDate(version.effectiveFrom)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      <Dialog open={publishing} onOpenChange={setPublishing}>
        <DialogContent>
          <form className="flex flex-col gap-6" aria-label="Publicar el tarifario" onSubmit={(event) => void publish(event)}>
            <DialogHeader>
              <DialogTitle>Publicar la versión {draft?.number ?? ''}</DialogTitle>
              <DialogDescription>Los pedidos confirmados antes conservan su flete.</DialogDescription>
            </DialogHeader>
            <DateField id="tariff-effective-from" label="Rige desde" placeholder="Elige el día"
              description="Hoy o un día futuro. Hasta esa fecha sigue rigiendo la versión actual."
              value={effectiveFrom} onChange={setEffectiveFrom} error={publishError} />
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose>
              <Button type="submit" disabled={busy}>{busy ? 'Publicando…' : 'Publicar'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={discarding} onOpenChange={setDiscarding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Descartar el borrador?</DialogTitle>
            <DialogDescription>Se pierden los precios que cambiaste. Las versiones publicadas no cambian.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Volver</Button></DialogClose>
            <Button variant="destructive" onClick={discard}>Descartar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function describeState(draft: TariffVersion | null, current: TariffVersion | null, scheduled: TariffVersion | null): string {
  const parts: string[] = [];
  if (draft !== null) parts.push(`Versión ${draft.number} en borrador`);
  if (current !== null) parts.push(`versión ${current.number} vigente desde el ${formatPlannedDate(current.effectiveFrom ?? '')}`);
  if (scheduled !== null) parts.push(`versión ${scheduled.number} programada desde el ${formatPlannedDate(scheduled.effectiveFrom ?? '')}`);
  if (parts.length === 0) return 'Pon precio a cada zona por rango de peso y publícalo desde la fecha que elijas.';
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function publishErrorMessage(cause: unknown, zones: readonly CoverageZone[]): string {
  const details = cause instanceof ApiError && typeof cause.details === 'object' && cause.details !== null
    ? cause.details as { readonly field?: unknown; readonly zoneIds?: unknown; readonly latestEffectiveFrom?: unknown }
    : null;
  if (details?.field === 'prices' && Array.isArray(details.zoneIds)) {
    const names = zones.filter((zone) => (details.zoneIds as unknown[]).includes(zone.id)).map((zone) => zone.name);
    return `Faltan precios en ${names.join(', ')}. Toda zona activa necesita sus cinco precios.`;
  }
  if (details?.field === 'surcharges') {
    return 'Faltan valores en los recargos. Pon 0 en los que no cobras.';
  }
  if (details?.field === 'effectiveFrom') {
    return typeof details.latestEffectiveFrom === 'string'
      ? `La fecha no puede ser anterior al ${formatPlannedDate(details.latestEffectiveFrom)}, cuando empieza la última versión publicada.`
      : 'La fecha no puede ser anterior a hoy.';
  }
  return 'No se pudo publicar. Inténtalo de nuevo.';
}
