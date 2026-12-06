import { ExternalLink } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { DetailField, DetailFields, DetailSection } from '../components/DetailSheet.js';
import { SelectField } from '../components/FormFields.js';
import { ErrorNotice, LoadingRows, SuccessNotice } from '../components/Notices.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog.js';
import { Field, FieldError, FieldGroup, FieldLabel } from '../components/ui/field.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../components/ui/sheet.js';
import { Textarea } from '../components/ui/textarea.js';
import { formatDateOnly, formatDateTime } from '../lib/format.js';
import { PLAN_BADGE, statusBadge } from './badges.js';
import {
  canExtendTrial, companyStatusLabel, MAX_TRIAL_EXTENSIONS, orderCeiling, TRIAL_EXTENSION_DAYS, usagePercent, usageTone,
} from './rules.js';
import type { AuditEvent, Company, ModuleLevel, PlanCatalog, PlanId, PlatformClient } from './types.js';
import { UsageMeter } from './UsageMeter.js';

const DAY_MS = 86_400_000;

const LEVEL_BADGE: Record<ModuleLevel, { readonly label: string; readonly variant: 'success' | 'info' | 'secondary' }> = {
  full: { label: 'Incluido', variant: 'success' },
  basic: { label: 'Básico', variant: 'info' },
  none: { label: 'Fuera del plan', variant: 'secondary' },
};

/**
 * Detalle de una empresa en un panel ancho: solicitud de prórroga si la hay, suscripción, uso del mes,
 * módulos e historial. `onChanged` recibe la empresa actualizada para que la lista no tenga que recargar.
 */
export function CompanySheet({ client, canManage, company, catalog, onClose, onChanged }: {
  readonly client: PlatformClient;
  /** Superadmin: cambiar plan y suspender. Soporte solo ve, responde solicitudes y (con la API) entra en modo soporte. */
  readonly canManage: boolean;
  readonly company: Company;
  readonly catalog: PlanCatalog;
  readonly onClose: () => void;
  readonly onChanged: (company: Company) => void;
}) {
  const [history, setHistory] = useState<readonly AuditEvent[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [dialog, setDialog] = useState<'plan' | 'suspend' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const now = Date.now();
  const plan = catalog.plans.find((candidate) => candidate.id === company.planId);

  // Vuelve a pedir el historial cada vez que la empresa cambia por una acción de este panel.
  useEffect(() => {
    let alive = true;
    setHistoryFailed(false);
    client.listAuditEvents({ companyId: company.id })
      .then((events) => { if (alive) setHistory(events); })
      .catch(() => { if (alive) setHistoryFailed(true); });
    return () => { alive = false; };
  }, [client, company]);

  function changed(next: Company, message: string) {
    setDialog(null);
    setNotice(message);
    onChanged(next);
  }

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
        <SheetHeader className="gap-3 border-b px-6 py-5 pr-14">
          <div className="flex flex-wrap gap-1.5">
            <Badge variant={PLAN_BADGE[company.planId]}>{plan?.name ?? company.planId}</Badge>
            <Badge variant={statusBadge(company)}>{companyStatusLabel(company, now)}</Badge>
          </div>
          <SheetTitle className="text-xl font-semibold">{company.name}</SheetTitle>
          <SheetDescription className="font-mono tabular-nums">RUC {company.ruc} · alta {formatDateOnly(company.createdAt)}</SheetDescription>
          <div className="flex flex-wrap gap-2">
            {canManage && <Button onClick={() => setDialog('plan')} disabled={company.status === 'suspended'}>Cambiar plan</Button>}
            <Button variant="outline" disabled title="Llega con la API: entra a la empresa en solo lectura y queda en el historial">
              <ExternalLink data-icon="inline-start" aria-hidden="true" /> Entrar en modo soporte
            </Button>
            {canManage && (
              <Button variant="outline" className="text-destructive" disabled={company.status === 'suspended'} onClick={() => setDialog('suspend')}>Suspender</Button>
            )}
          </div>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
          {notice !== null && <SuccessNotice>{notice}</SuccessNotice>}

          {company.trialRequest !== null && (
            <TrialRequest client={client} company={company} onDone={changed} />
          )}

          <DetailSection title="Suscripción">
            <DetailFields>
              <DetailField label="Plan">
                {plan === undefined ? company.planId : `${plan.name} · ${plan.limits.orders.toLocaleString('es-PE')} pedidos, ${plan.limits.drivers} motorizados, ${plan.limits.webUsers} usuarios web`}
              </DetailField>
              {company.trial !== null && (
                <>
                  <DetailField label="Prueba">
                    {formatDateOnly(company.trial.startedAt)} → {formatDateOnly(company.trial.endsAt)} · prórrogas {company.trial.extensionsUsed} de {MAX_TRIAL_EXTENSIONS}
                  </DetailField>
                  <DetailField label="Si no elige">
                    Solo lectura desde el {formatDateOnly(new Date(Date.parse(company.trial.endsAt) + DAY_MS).toISOString())} por 30 días (RN-SUS-04)
                  </DetailField>
                </>
              )}
              {company.billing.nextChargeAt !== null && <DetailField label="Próximo cobro">{formatDateOnly(company.billing.nextChargeAt)}</DetailField>}
              {company.billing.pastDueSince !== null && <DetailField label="Pago vencido">desde el {formatDateOnly(company.billing.pastDueSince)}</DetailField>}
              {company.billing.readOnlyAt !== null && <DetailField label="Solo lectura">{formatDateOnly(company.billing.readOnlyAt)}</DetailField>}
              {company.billing.suspendAt !== null && <DetailField label="Suspensión">{formatDateOnly(company.billing.suspendAt)} si no paga</DetailField>}
              <DetailField label="Administrador">{company.admin.name} · {company.admin.email} · {company.admin.phone}</DetailField>
            </DetailFields>
          </DetailSection>

          {plan !== undefined && (
            <DetailSection title="Uso del mes">
              <div className="grid gap-4 sm:grid-cols-3">
                <UsageBlock label="Pedidos" used={company.usage.orders} limit={plan.limits.orders} company={company.name}
                  note={usageTone(company.usage.orders, plan.limits.orders) === 'ok'
                    ? `${usagePercent(company.usage.orders, plan.limits.orders)} %`
                    : `${usagePercent(company.usage.orders, plan.limits.orders)} % · puede llegar a ${orderCeiling(plan.limits).toLocaleString('es-PE')} (RN-PLA-05)`} />
                <UsageBlock label="Motorizados activos" used={company.usage.drivers} limit={plan.limits.drivers} company={company.name}
                  note={company.usage.drivers >= plan.limits.drivers ? 'Cupo completo' : `Quedan ${plan.limits.drivers - company.usage.drivers}`} />
                <UsageBlock label="Usuarios web" used={company.usage.webUsers} limit={plan.limits.webUsers} company={company.name}
                  note={company.usage.webUsers >= plan.limits.webUsers ? 'Cupo completo' : `Quedan ${plan.limits.webUsers - company.usage.webUsers}`} />
              </div>
            </DetailSection>
          )}

          {plan !== undefined && (
            <DetailSection title="Módulos">
              <p className="text-xs text-muted-foreground">Activar uno fuera del plan: solo Superadmin, con fecha de fin (RN-PLT-04).</p>
              <ul className="flex flex-col divide-y rounded-lg border">
                {catalog.moduleGroups.flatMap((group) => group.modules).map((module) => {
                  const override = company.moduleOverrides.find((item) => item.moduleId === module.id);
                  const level = LEVEL_BADGE[plan.modules[module.id] ?? 'none'];
                  return (
                    <li key={module.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                      <span>{module.name}</span>
                      {override === undefined
                        ? <Badge variant={level.variant}>{level.label}</Badge>
                        : <Badge variant="default" title={override.reason}>Activado hasta el {formatDateOnly(override.until)}</Badge>}
                    </li>
                  );
                })}
              </ul>
            </DetailSection>
          )}

          <DetailSection title="Historial">
            {history === null && !historyFailed && <LoadingRows label="Cargando historial…" rows={2} />}
            {historyFailed && <ErrorNotice>No se pudo cargar el historial de la empresa.</ErrorNotice>}
            {history !== null && history.length === 0 && <p className="text-sm text-muted-foreground">Sin movimientos todavía.</p>}
            {history !== null && history.length > 0 && (
              <ol className="flex flex-col gap-3">
                {history.map((event) => (
                  <li key={event.id} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 text-sm">
                    <time dateTime={event.occurredAt} className="font-mono text-xs text-muted-foreground tabular-nums">{formatDateTime(event.occurredAt)}</time>
                    <span className="flex flex-col">
                      <span>{capitalize(event.summary)}{event.reason !== null && <> · {event.reason}</>}</span>
                      <span className="text-xs text-muted-foreground">{event.actor === null ? 'Sistema' : `${event.actor.name} · ${event.actor.role}`}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </DetailSection>
        </div>

        {dialog === 'plan' && (
          <ChangePlanDialog client={client} company={company} catalog={catalog} onClose={() => setDialog(null)}
            onDone={(next, planName) => changed(next, `${company.name} pasó al plan ${planName}.`)} />
        )}
        {dialog === 'suspend' && (
          <SuspendDialog client={client} company={company} onClose={() => setDialog(null)}
            onDone={(next) => changed(next, `${company.name} quedó suspendida.`)} />
        )}
      </SheetContent>
    </Sheet>
  );
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('es-PE') + text.slice(1);

function UsageBlock({ label, used, limit, note, company }: {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly note: string;
  readonly company: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="font-mono tabular-nums">{used.toLocaleString('es-PE')} / {limit.toLocaleString('es-PE')}</span>
      </span>
      <UsageMeter used={used} limit={limit} label={`${label} de ${company}`} />
      <span className={`text-xs ${usageTone(used, limit) === 'ok' ? 'text-muted-foreground' : 'text-warning-foreground'}`}>{note}</span>
    </div>
  );
}

function TrialRequest({ client, company, onDone }: {
  readonly client: PlatformClient;
  readonly company: Company;
  readonly onDone: (company: Company, message: string) => void;
}) {
  const request = company.trialRequest;
  const canExtend = canExtendTrial(company);
  const [days, setDays] = useState<string>(String(TRIAL_EXTENSION_DAYS[0]));
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (request === null) return null;

  const nextEnd = company.trial === null ? null : new Date(Date.parse(company.trial.endsAt) + Number(days) * DAY_MS).toISOString();
  const used = company.trial?.extensionsUsed ?? 0;

  async function run(action: () => Promise<Company>, message: string) {
    if (reason.trim() === '') {
      setReasonError('Escribe el motivo: queda en el historial.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onDone(await action(), message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo responder la solicitud. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  function extend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canExtend || nextEnd === null) return;
    void run(() => client.extendTrial(company.id, { days: Number(days), reason: reason.trim() }), `La prueba de ${company.name} sigue hasta el ${formatDateOnly(nextEnd)}.`);
  }

  return (
    <form onSubmit={extend} aria-label="Solicitud de más días de prueba" className="flex flex-col gap-3 rounded-lg border border-badge-warning-border bg-warning p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Pide más días de prueba</h3>
        <span className="text-xs text-warning-foreground">{formatDateTime(request.requestedAt)} · desde Plan y uso (RN-SUS-03)</span>
      </div>
      <blockquote className="rounded-md border bg-background px-3 py-2 text-sm leading-relaxed">
        «{request.message}» — {request.requestedBy}
      </blockquote>
      {error !== null && <ErrorNotice>{error}</ErrorNotice>}
      <FieldGroup className="grid gap-3 sm:grid-cols-2">
        <SelectField id="trial-days" label="Días a agregar" placeholder="Elige cuántos días" value={days} disabled={!canExtend}
          options={TRIAL_EXTENSION_DAYS.map((value) => ({ value: String(value), label: `${value} días` }))} onChange={setDays} />
        <Field data-invalid={reasonError !== null || undefined}>
          <FieldLabel htmlFor="trial-reason">Motivo (queda en el historial)</FieldLabel>
          <Textarea id="trial-reason" rows={1} placeholder="Ej. Probar cierre de caja con su equipo" maxLength={200} value={reason}
            aria-invalid={reasonError !== null || undefined} onChange={(event) => { setReason(event.target.value); setReasonError(null); }} />
          {reasonError !== null && <FieldError>{reasonError}</FieldError>}
        </Field>
      </FieldGroup>
      <div className="flex flex-wrap items-center gap-2">
        {canExtend && nextEnd !== null && <Button type="submit" disabled={saving}>Alargar hasta el {formatDateOnly(nextEnd)}</Button>}
        <Button type="button" variant="outline" disabled={saving}
          onClick={() => void run(() => client.rejectTrialRequest(company.id, { reason: reason.trim() }), `Se rechazó la solicitud de ${company.name}.`)}>
          Rechazar
        </Button>
        <span className="text-xs text-muted-foreground">
          {canExtend
            ? `Prórroga ${used + 1} de ${MAX_TRIAL_EXTENSIONS}${used + 1 === MAX_TRIAL_EXTENSIONS ? ': es la última permitida' : ''} (RN-SUS-02)`
            : `Ya usó sus ${MAX_TRIAL_EXTENSIONS} prórrogas (RN-SUS-02)`}
        </span>
      </div>
    </form>
  );
}

/** Diálogo con motivo obligatorio para las acciones que cambian la cuenta de la empresa. */
function ReasonDialog({ title, description, submitLabel, destructive = false, saving, error, reason, reasonError, onReason, onClose, onSubmit, children }: {
  readonly title: string;
  readonly description: string;
  readonly submitLabel: string;
  readonly destructive?: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly reason: string;
  readonly reasonError: string | null;
  readonly onReason: (value: string) => void;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (!saving) onSubmit(); }}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {error !== null && <ErrorNotice>{error}</ErrorNotice>}
          <FieldGroup className="gap-4">
            {children}
            <Field data-invalid={reasonError !== null || undefined}>
              <FieldLabel htmlFor="action-reason">Motivo (queda en el historial)</FieldLabel>
              <Textarea id="action-reason" placeholder="Ej. Lo pidió el administrador por correo" maxLength={200} value={reason}
                aria-invalid={reasonError !== null || undefined} onChange={(event) => onReason(event.target.value)} />
              {reasonError !== null && <FieldError>{reasonError}</FieldError>}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={saving}>{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useReasonAction() {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T>(action: (reason: string) => Promise<T>, onDone: (value: T) => void) {
    if (reason.trim() === '') {
      setReasonError('Escribe el motivo: queda en el historial.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onDone(await action(reason.trim()));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  return {
    run,
    fields: { reason, reasonError, saving, error, onReason: (value: string) => { setReason(value); setReasonError(null); } },
  };
}

function ChangePlanDialog({ client, company, catalog, onClose, onDone }: {
  readonly client: PlatformClient;
  readonly company: Company;
  readonly catalog: PlanCatalog;
  readonly onClose: () => void;
  readonly onDone: (company: Company, planName: string) => void;
}) {
  const options = catalog.plans.filter((plan) => plan.id !== company.planId && plan.id !== 'trial')
    .map((plan) => ({ value: plan.id, label: plan.monthlyPrice === null ? plan.name : `${plan.name} · S/ ${plan.monthlyPrice} al mes` }));
  const [planId, setPlanId] = useState<PlanId | ''>('');
  const [planError, setPlanError] = useState<string | null>(null);
  const action = useReasonAction();

  function submit() {
    if (planId === '') {
      setPlanError('Elige el plan nuevo.');
      return;
    }
    const name = catalog.plans.find((plan) => plan.id === planId)?.name ?? planId;
    void action.run((reason) => client.changePlan(company.id, { planId, reason }), (next) => onDone(next, name));
  }

  return (
    <ReasonDialog title="Cambiar plan" description={`${company.name} cambia de plan desde hoy; el cobro del mes se prorratea.`}
      submitLabel={action.fields.saving ? 'Guardando…' : 'Cambiar plan'} onClose={onClose} onSubmit={submit} {...action.fields}>
      <SelectField id="new-plan" label="Plan nuevo" placeholder="Selecciona un plan" value={planId} options={options} error={planError}
        onChange={(value) => { setPlanId(value); setPlanError(null); }} />
    </ReasonDialog>
  );
}

function SuspendDialog({ client, company, onClose, onDone }: {
  readonly client: PlatformClient;
  readonly company: Company;
  readonly onClose: () => void;
  readonly onDone: (company: Company) => void;
}) {
  const action = useReasonAction();
  return (
    <ReasonDialog title={`¿Suspender ${company.name}?`} destructive
      description="Nadie de la empresa podrá ingresar hasta que se reactive. Sus datos se conservan."
      submitLabel={action.fields.saving ? 'Suspendiendo…' : 'Suspender'} onClose={onClose}
      onSubmit={() => void action.run((reason) => client.suspendCompany(company.id, { reason }), onDone)} {...action.fields} />
  );
}
