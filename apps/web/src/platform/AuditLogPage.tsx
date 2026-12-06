import { Download, History } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { ErrorNotice, LoadingRows } from '../components/Notices.js';
import { PageHeader } from '../components/PageHeader.js';
import { SearchInput } from '../components/SearchInput.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Card } from '../components/ui/card.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../components/ui/empty.js';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.js';
import { csvBlob, downloadBlob } from '../lib/download.js';
import { formatDateTime, formatTime } from '../lib/format.js';
import type { AuditEvent, AuditKind, PlatformClient } from './types.js';

const KINDS: Record<AuditKind, { readonly label: string; readonly filter: string; readonly variant: 'warning' | 'default' | 'info' | 'destructive' | 'secondary' | 'outline' }> = {
  trial: { label: 'Prueba', filter: 'Pruebas', variant: 'warning' },
  plan: { label: 'Plan', filter: 'Planes', variant: 'default' },
  support: { label: 'Modo soporte', filter: 'Modo soporte', variant: 'outline' },
  module: { label: 'Módulo', filter: 'Módulos', variant: 'info' },
  suspension: { label: 'Suspensión', filter: 'Suspensiones', variant: 'destructive' },
  team: { label: 'Equipo', filter: 'Equipo', variant: 'secondary' },
};

const RANGES = [
  { value: '7', label: 'Últimos 7 días' },
  { value: '30', label: 'Últimos 30 días' },
  { value: 'all', label: 'Todo el historial' },
] as const;
type Range = (typeof RANGES)[number]['value'];

const TIME_ZONE = 'America/Lima';
const limaDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(iso));
const longDay = (iso: string) => new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'short', timeZone: TIME_ZONE }).format(new Date(iso));

/** «Hoy · jueves, 27 nov», «Ayer · …» o solo la fecha. */
function dayLabel(iso: string, now: number): string {
  const day = limaDay(iso);
  if (day === limaDay(new Date(now).toISOString())) return `Hoy · ${longDay(iso)}`;
  if (day === limaDay(new Date(now - 86_400_000).toISOString())) return `Ayer · ${longDay(iso)}`;
  return longDay(iso);
}

const companyName = (event: AuditEvent) => event.company?.name ?? 'Plataforma';
const actorName = (event: AuditEvent) => event.actor?.name ?? 'Sistema';

/** Quién hizo qué en la plataforma, cuándo y por qué (RN-PLT-06). No se edita ni se borra. */
export function AuditLogPage({ client }: { readonly client: PlatformClient }) {
  const [events, setEvents] = useState<readonly AuditEvent[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<Range>('7');
  const [kind, setKind] = useState<AuditKind | 'all'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setEvents(await client.listAuditEvents());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const now = Date.now();
  // Rango y búsqueda primero: los números de cada tipo cuentan lo que se vería al elegirlo.
  const inRange = useMemo(() => {
    const since = range === 'all' ? -Infinity : Date.now() - Number(range) * 86_400_000;
    const needle = query.trim().toLocaleLowerCase('es-PE');
    return (events ?? []).filter((event) => Date.parse(event.occurredAt) >= since && (needle === ''
      || [companyName(event), actorName(event), event.summary, event.reason ?? ''].some((text) => text.toLocaleLowerCase('es-PE').includes(needle))));
  }, [events, range, query]);
  const visible = kind === 'all' ? inRange : inRange.filter((event) => event.kind === kind);

  const days = useMemo(() => {
    const groups = new Map<string, AuditEvent[]>();
    for (const event of visible) {
      const key = limaDay(event.occurredAt);
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
    return [...groups.values()];
  }, [visible]);

  function exportCsv() {
    downloadBlob(csvBlob([
      ['Fecha', 'Tipo', 'Empresa', 'Qué pasó', 'Motivo', 'Quién', 'Rol'],
      ...visible.map((event) => [
        formatDateTime(event.occurredAt), KINDS[event.kind].label, companyName(event), event.summary, event.reason, actorName(event), event.actor?.role ?? null,
      ]),
    ]), 'historial-plataforma.csv');
  }

  return (
    <section className="flex flex-col gap-6">
      <PageHeader title="Historial" description="Quién hizo qué en la plataforma, cuándo y por qué (RN-PLT-06). No se puede editar ni borrar.">
        <SearchInput value={query} onChange={setQuery} placeholder="Empresa, usuario o motivo" label="Buscar en el historial" />
        <Select value={range} onValueChange={(value) => setRange(value as Range)}>
          <SelectTrigger aria-label="Periodo"><SelectValue placeholder="Elige el periodo" /></SelectTrigger>
          <SelectContent position="popper">
            <SelectGroup>{RANGES.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup>
          </SelectContent>
        </Select>
        <Button variant="outline" disabled={visible.length === 0} onClick={exportCsv}><Download data-icon="inline-start" aria-hidden="true" /> Exportar</Button>
      </PageHeader>

      {events === null && loading && <LoadingRows label="Cargando historial…" />}
      {failed && !loading && (
        <ErrorNotice action={<Button variant="outline" className="mt-2" onClick={() => void load()}>Reintentar</Button>}>
          No se pudo cargar el historial. Inténtalo de nuevo.
        </ErrorNotice>
      )}

      {events !== null && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por tipo">
            <Button variant={kind === 'all' ? 'default' : 'outline'} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
              Todo <span className="tabular-nums">{inRange.length}</span>
            </Button>
            {(Object.keys(KINDS) as AuditKind[]).map((option) => (
              <Button key={option} variant={kind === option ? 'default' : 'outline'} aria-pressed={kind === option} onClick={() => setKind(option)}>
                {KINDS[option].filter} <span className="tabular-nums">{inRange.filter((event) => event.kind === option).length}</span>
              </Button>
            ))}
          </div>

          {visible.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon"><History aria-hidden="true" /></EmptyMedia>
                <EmptyTitle>Nada en este periodo</EmptyTitle>
                <EmptyDescription>Cambia el periodo, el tipo o la búsqueda.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Card className="gap-0 overflow-hidden py-0">
              {days.map((items) => (
                <section key={items[0]!.id} aria-label={dayLabel(items[0]!.occurredAt, now)}>
                  <h2 className="border-b bg-muted/50 px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {dayLabel(items[0]!.occurredAt, now)}
                  </h2>
                  <ol>
                    {items.map((event) => (
                      <li key={event.id} className="grid gap-x-4 gap-y-1 border-b px-4 py-3 text-sm last:border-b-0 sm:grid-cols-[5.5rem_8rem_minmax(0,1fr)_12rem]">
                        <time dateTime={event.occurredAt} className="font-mono whitespace-nowrap text-muted-foreground tabular-nums">{formatTime(event.occurredAt)}</time>
                        <span><Badge variant={KINDS[event.kind].variant}>{KINDS[event.kind].label}</Badge></span>
                        <span className="flex flex-col gap-1">
                          <span><span className="font-semibold">{companyName(event)}</span> · {event.summary}</span>
                          {event.reason !== null && <span className="text-muted-foreground">{event.reason}</span>}
                        </span>
                        <span className="flex flex-col">
                          <span>{actorName(event)}</span>
                          {event.actor !== null && <span className="text-xs text-muted-foreground">{event.actor.role}</span>}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
              <p className="border-t px-4 py-3 text-sm text-muted-foreground">Mostrando {visible.length} de {events.length}</p>
            </Card>
          )}
        </>
      )}
    </section>
  );
}
