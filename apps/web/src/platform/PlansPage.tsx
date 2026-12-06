import { Banknote, CircleCheck, Contrast, Minus, Route, ShieldCheck, Store, Warehouse, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { IconChip } from '../components/IconChip.js';
import { ErrorNotice, LoadingRows, SuccessNotice } from '../components/Notices.js';
import { PageHeader } from '../components/PageHeader.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card.js';
import { Field, FieldLabel } from '../components/ui/field.js';
import { Input } from '../components/ui/input.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.js';
import { countLabel } from '../lib/format.js';
import { PLAN_BADGE } from './badges.js';
import type { ModuleGroup, ModuleLevel, Plan, PlanCatalog, PlanLimits, PlatformClient } from './types.js';

const NEXT_LEVEL: Record<ModuleLevel, ModuleLevel> = { full: 'basic', basic: 'none', none: 'full' };

const LEVELS: Record<ModuleLevel, { readonly label: string; readonly icon: LucideIcon; readonly className: string }> = {
  full: { label: 'Completo', icon: CircleCheck, className: 'text-primary' },
  basic: { label: 'Básico', icon: Contrast, className: 'text-(--status-planned)' },
  none: { label: 'No incluido', icon: Minus, className: 'text-muted-foreground' },
};

const GROUP_ICONS: Record<ModuleGroup['id'], LucideIcon> = {
  operation: Route, money: Banknote, customers: Store, warehouse: Warehouse, account: ShieldCheck,
};

const LIMIT_FIELDS: readonly { readonly key: keyof PlanLimits; readonly label: string; readonly placeholder: string; readonly max: number }[] = [
  { key: 'orders', label: 'Pedidos al mes', placeholder: 'Ej. 2000', max: 1_000_000 },
  { key: 'tolerancePercent', label: 'Tolerancia (%)', placeholder: 'Ej. 10', max: 100 },
  { key: 'drivers', label: 'Motorizados', placeholder: 'Ej. 15', max: 10_000 },
  { key: 'webUsers', label: 'Usuarios web', placeholder: 'Ej. 5', max: 10_000 },
];

/** Planes, límites y módulos. Solo Superadmin los edita (RN-PLT-01); publicar crea una versión nueva (RN-PLT-05). */
export function PlansPage({ client, canManage }: {
  readonly client: PlatformClient;
  /** Solo Superadmin edita planes (RN-PLT-01); Soporte los ve en solo lectura. */
  readonly canManage: boolean;
}) {
  const [catalog, setCatalog] = useState<PlanCatalog | null>(null);
  const [plans, setPlans] = useState<readonly Plan[]>([]);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const next = await client.getPlanCatalog();
      setCatalog(next);
      setPlans(next.plans);
      setDirty(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  function update(planId: Plan['id'], change: (plan: Plan) => Plan) {
    setPlans((list) => list.map((plan) => (plan.id === planId ? change(plan) : plan)));
    setDirty(true);
    setNotice(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const publish = (event.nativeEvent as SubmitEvent).submitter?.dataset.action === 'publish';
    setSaving(true);
    setError(null);
    try {
      const saved = await client.savePlanCatalog({ plans }, { publish });
      setCatalog(saved);
      setPlans(saved.plans);
      setDirty(false);
      setNotice(publish
        ? `Se publicó la versión ${saved.version}. Las empresas reciben aviso antes de migrar.`
        : 'Borrador guardado. Las empresas no ven los cambios hasta que publiques.');
    } catch {
      setError('No se pudieron guardar los planes. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  if (catalog === null) {
    return (
      <section className="flex flex-col gap-6">
        <PageHeader title="Planes" description="Se cobra por pedidos confirmados al mes." />
        {loading && <LoadingRows label="Cargando planes…" />}
        {failed && !loading && (
          <ErrorNotice action={<Button variant="outline" className="mt-2" onClick={() => void load()}>Reintentar</Button>}>
            No se pudieron cargar los planes. Inténtalo de nuevo.
          </ErrorNotice>
        )}
      </section>
    );
  }

  const status = dirty ? 'Cambios sin guardar' : `${catalog.status === 'draft' ? 'Borrador' : 'Publicada'} · versión ${catalog.version}`;

  return (
    <form className="flex flex-col gap-6" aria-label="Planes" onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-2">
        <div><Badge variant={dirty || catalog.status === 'draft' ? 'warning' : 'success'}>{status}</Badge></div>
        <PageHeader title="Planes" description="Se cobra por pedidos confirmados al mes. Un cambio de precio o límite crea una versión nueva (RN-PLT-05).">
          {canManage ? (
            <>
              <Button type="submit" variant="outline" data-action="draft" disabled={saving || !dirty}>Guardar borrador</Button>
              <Button type="submit" data-action="publish" disabled={saving || (!dirty && catalog.status === 'published')}>{saving ? 'Guardando…' : 'Publicar versión'}</Button>
            </>
          ) : <Badge variant="secondary">Solo lectura: solo Superadmin edita planes</Badge>}
        </PageHeader>
      </div>

      {notice !== null && <SuccessNotice>{notice}</SuccessNotice>}
      {error !== null && <ErrorNotice>{error}</ErrorNotice>}

      {/* Deshabilitar el grupo apaga todos los campos y los íconos de la matriz para Soporte. */}
      <fieldset disabled={!canManage} className="contents">
        <div className="grid gap-4 lg:grid-cols-3">
          {plans.map((plan) => <PlanCard key={plan.id} plan={plan} onChange={(change) => update(plan.id, change)} />)}
        </div>

        <ModuleMatrix groups={catalog.moduleGroups} plans={plans}
          onCycle={(planId, moduleId) => update(planId, (plan) => ({
            ...plan, modules: { ...plan.modules, [moduleId]: NEXT_LEVEL[plan.modules[moduleId] ?? 'none'] },
          }))} />
      </fieldset>
    </form>
  );
}

function PlanCard({ plan, onChange }: { readonly plan: Plan; readonly onChange: (change: (plan: Plan) => Plan) => void }) {
  const isTrial = plan.trialDays !== null;
  const number = (value: string) => (value === '' ? 0 : Number(value));
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{plan.name}</CardTitle>
          <Badge variant={PLAN_BADGE[plan.id]}>{isTrial ? `${plan.trialDays} días` : 'Mensual'}</Badge>
        </div>
        <CardDescription>{plan.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isTrial ? (
          <Field>
            <FieldLabel htmlFor={`${plan.id}-days`}>Duración (días, sin tarjeta)</FieldLabel>
            <Input id={`${plan.id}-days`} type="number" inputMode="numeric" min={1} max={90} required placeholder="Ej. 14"
              value={plan.trialDays ?? ''} onChange={(event) => onChange((current) => ({ ...current, trialDays: number(event.target.value) }))} />
          </Field>
        ) : (
          <Field>
            <FieldLabel htmlFor={`${plan.id}-price`}>Precio al mes (S/)</FieldLabel>
            <Input id={`${plan.id}-price`} type="number" inputMode="decimal" min={0} step="0.01" required placeholder="Ej. 290"
              value={plan.monthlyPrice ?? ''} onChange={(event) => onChange((current) => ({ ...current, monthlyPrice: number(event.target.value) }))} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          {LIMIT_FIELDS.map((field) => (
            <Field key={field.key}>
              <FieldLabel htmlFor={`${plan.id}-${field.key}`}>{field.label}</FieldLabel>
              <Input id={`${plan.id}-${field.key}`} type="number" inputMode="numeric" min={0} max={field.max} required placeholder={field.placeholder}
                className="font-mono tabular-nums" value={plan.limits[field.key]}
                onChange={(event) => onChange((current) => ({ ...current, limits: { ...current.limits, [field.key]: number(event.target.value) } }))} />
            </Field>
          ))}
        </div>
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        {isTrial ? 'Al terminar sin plan: solo lectura 30 días (RN-SUS-04)' : `${countLabel(plan.companyCount, 'empresa', 'empresas')} en este plan`}
      </CardFooter>
    </Card>
  );
}

function ModuleMatrix({ groups, plans, onCycle }: {
  readonly groups: readonly ModuleGroup[];
  readonly plans: readonly Plan[];
  readonly onCycle: (planId: Plan['id'], moduleId: string) => void;
}) {
  const total = groups.reduce((sum, group) => sum + group.modules.length, 0);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <CardTitle><h2 id="module-matrix">Módulos por plan</h2></CardTitle>
            <CardDescription>Toca un ícono para cambiarlo. Un módulo no incluido se ve con candado y «Ver planes» (RN-PLA-06).</CardDescription>
          </div>
          <ul className="flex flex-wrap gap-4 text-xs" aria-label="Leyenda">
            {(Object.keys(LEVELS) as ModuleLevel[]).map((level) => {
              const { label, icon: Icon, className } = LEVELS[level];
              return <li key={level} className="flex items-center gap-1.5"><Icon className={`size-4 ${className}`} aria-hidden="true" />{label}</li>;
            })}
          </ul>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="overflow-x-auto rounded-lg border">
          <Table aria-labelledby="module-matrix">
            <TableHeader>
              <TableRow>
                <TableHead>Módulo</TableHead>
                {plans.map((plan) => {
                  const included = Object.values(plan.modules).filter((level) => level !== 'none').length;
                  return (
                    <TableHead key={plan.id} className="text-center">
                      <span className="flex flex-col items-center py-1">
                        <span className="font-semibold text-foreground">{plan.name}</span>
                        <span className="text-xs font-normal tabular-nums">{included} de {total} módulos</span>
                      </span>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.flatMap((group) => [
                <TableRow key={`group-${group.id}`} className="hover:bg-transparent">
                  <TableCell colSpan={plans.length + 1} className="bg-muted/50">
                    <span className="flex items-center gap-3">
                      <IconChip icon={GROUP_ICONS[group.id]} tone="primary" />
                      <span className="flex flex-col">
                        <span className="font-semibold">{group.title}</span>
                        <span className="text-xs text-muted-foreground">{group.description}</span>
                      </span>
                    </span>
                  </TableCell>
                </TableRow>,
                ...group.modules.map((module) => (
                  <TableRow key={module.id}>
                    <TableCell className="min-w-64 whitespace-normal">
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium">{module.name}</span>
                        <span className="text-xs text-muted-foreground">{module.description}</span>
                      </span>
                    </TableCell>
                    {plans.map((plan) => {
                      const level = plan.modules[module.id] ?? 'none';
                      const { label, icon: Icon, className } = LEVELS[level];
                      return (
                        <TableCell key={plan.id} className="text-center">
                          <Button type="button" variant="ghost" size="icon" aria-label={`${module.name} en ${plan.name}: ${label}. Cambiar`}
                            onClick={() => onCycle(plan.id, module.id)}>
                            <Icon className={className} aria-hidden="true" />
                          </Button>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                )),
              ])}
            </TableBody>
          </Table>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">Versión posterior</Badge> WhatsApp integrado y facturación electrónica SUNAT no se ofrecen todavía.
        </p>
      </CardContent>
    </Card>
  );
}
