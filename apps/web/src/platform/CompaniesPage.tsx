import type { ColumnDef } from '@tanstack/react-table';
import { Building2, CircleAlert, FlaskConical, Wallet } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DataTable } from '../components/data-table/DataTable.js';
import { KpiCard } from '../components/KpiCard.js';
import { ErrorNotice, LoadingRows } from '../components/Notices.js';
import { PageHeader } from '../components/PageHeader.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { countLabel } from '../lib/format.js';
import { PLAN_BADGE, statusBadge } from './badges.js';
import { CompanySheet } from './CompanySheet.js';
import {
  COMPANY_SEGMENTS, companyStatusLabel, daysUntil, estimatedMonthlyRevenue, inSegment, needsAttention, nextMilestone, usageTone,
  type CompanySegment,
} from './rules.js';
import type { Company, Plan, PlanCatalog, PlatformClient } from './types.js';
import { UsageMeter } from './UsageMeter.js';

const SEGMENT_LABELS: Record<CompanySegment, string> = {
  all: 'Todas',
  requests: 'Piden más días',
  trial: 'En prueba',
  courier: 'Courier',
  pro: 'Pro',
  past_due: 'Pago vencido',
  restricted: 'Solo lectura o suspendidas',
};

const monthLabel = () => new Intl.DateTimeFormat('es-PE', { month: 'long', year: 'numeric', timeZone: 'America/Lima' }).format(new Date());

interface Row {
  readonly company: Company;
  readonly plan: Plan;
}

export function CompaniesPage({ client, canManage, segment, selectedId, onSegmentChange, onSelect }: {
  readonly client: PlatformClient;
  /** Solo Superadmin cambia el plan o suspende; Soporte responde solicitudes de prueba. */
  readonly canManage: boolean;
  readonly segment: CompanySegment;
  /** Empresa abierta en el panel lateral, desde la URL. */
  readonly selectedId: string | null;
  readonly onSegmentChange: (segment: CompanySegment) => void;
  readonly onSelect: (companyId: string | null) => void;
}) {
  const [companies, setCompanies] = useState<readonly Company[] | null>(null);
  const [catalog, setCatalog] = useState<PlanCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [list, plans] = await Promise.all([client.listCompanies(), client.getPlanCatalog()]);
      setCompanies(list);
      setCatalog(plans);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo<readonly Row[]>(() => {
    if (companies === null || catalog === null) return [];
    return companies.flatMap((company) => {
      const plan = catalog.plans.find((candidate) => candidate.id === company.planId);
      return plan === undefined ? [] : [{ company, plan }];
    });
  }, [companies, catalog]);

  const visible = useMemo(() => rows.filter((row) => inSegment(row.company, segment)), [rows, segment]);
  const columns = useMemo(() => companyColumns(onSelect), [onSelect]);
  const selected = companies?.find((company) => company.id === selectedId) ?? null;

  return (
    <section className="flex flex-col gap-6">
      <PageHeader title="Empresas" description={`Couriers que usan ERP Logistic · ${monthLabel()}`} />

      {companies === null && loading && <LoadingRows label="Cargando empresas…" />}
      {failed && !loading && (
        <ErrorNotice action={<Button variant="outline" className="mt-2" onClick={() => void load()}>Reintentar</Button>}>
          No se pudieron cargar las empresas. Inténtalo de nuevo.
        </ErrorNotice>
      )}

      {companies !== null && catalog !== null && (
        <>
          <Summary rows={rows} plans={catalog.plans} />

          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar empresas">
            {COMPANY_SEGMENTS.map((option) => {
              const count = rows.filter((row) => inSegment(row.company, option)).length;
              if (option !== 'all' && option !== segment && count === 0) return null;
              return (
                <Button key={option} variant={option === segment ? 'default' : 'outline'} aria-pressed={option === segment}
                  onClick={() => onSegmentChange(option)}>
                  {SEGMENT_LABELS[option]} <span className="tabular-nums">{count}</span>
                </Button>
              );
            })}
          </div>

          <DataTable label="Empresas" columns={columns} data={visible} searchPlaceholder="Buscar por nombre o RUC"
            onRowClick={(row) => onSelect(row.company.id)} />
        </>
      )}

      {selected !== null && catalog !== null && (
        <CompanySheet key={selected.id} client={client} canManage={canManage} company={selected} catalog={catalog} onClose={() => onSelect(null)}
          onChanged={(next) => setCompanies((list) => list?.map((company) => (company.id === next.id ? next : company)) ?? list)} />
      )}
    </section>
  );
}

function Summary({ rows, plans }: { readonly rows: readonly Row[]; readonly plans: readonly Plan[] }) {
  const now = Date.now();
  const paying = rows.filter(({ company }) => company.status === 'active' || company.status === 'past_due');
  const trials = rows.filter(({ company }) => company.status === 'trial');
  const endingThisWeek = trials.filter(({ company }) => company.trial !== null && daysUntil(company.trial.endsAt, now) <= 7).length;
  const requests = trials.filter(({ company }) => company.trialRequest !== null).length;
  const overdue = rows.filter(({ company }) => company.status === 'past_due').length;
  const nearLimit = rows.filter(({ company, plan }) => company.status !== 'past_due' && needsAttention(company, plan)).length;
  const byPlan = (id: Plan['id']) => paying.filter(({ company }) => company.planId === id).length;

  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-12" aria-label="Indicadores de empresas">
      <KpiCard icon={Building2} tone="primary" label="Empresas activas" value={paying.length}
        detail={`${byPlan('courier')} Courier · ${byPlan('pro')} Pro`} />
      <KpiCard icon={FlaskConical} tone="warning" label="En prueba" value={trials.length}
        detail={`${countLabel(endingThisWeek, 'termina', 'terminan')} esta semana · ${countLabel(requests, 'pide', 'piden')} más días`} />
      <KpiCard icon={Wallet} tone="success" label="Ingreso mensual estimado"
        value={`S/ ${estimatedMonthlyRevenue(rows.map((row) => row.company), plans).toLocaleString('es-PE')}`} detail="Precio de Courier y Pro de quienes operan" />
      <KpiCard icon={CircleAlert} tone="destructive" label="Requieren atención" value={overdue + nearLimit}
        detail={`${overdue} con pago vencido · ${nearLimit} sobre el 90 % de pedidos`} />
    </ul>
  );
}

function companyColumns(onSelect: (companyId: string) => void): readonly ColumnDef<Row, unknown>[] {
  const now = Date.now();
  const ratio = (used: number, limit: number) => <span className="font-mono tabular-nums">{used.toLocaleString('es-PE')} / {limit.toLocaleString('es-PE')}</span>;
  return [
    {
      id: 'company',
      accessorFn: ({ company }) => `${company.name} ${company.ruc}`,
      header: 'Empresa',
      enableHiding: false,
      cell: ({ row: { original: { company } } }) => (
        <span className="flex flex-col">
          <span className="font-medium">{company.name}</span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">RUC {company.ruc}</span>
        </span>
      ),
    },
    {
      id: 'plan',
      accessorFn: ({ plan }) => plan.name,
      header: 'Plan',
      meta: { title: 'Plan' },
      cell: ({ row: { original: { company, plan } } }) => <Badge variant={PLAN_BADGE[company.planId]}>{plan.name}</Badge>,
    },
    {
      id: 'status',
      accessorFn: ({ company }) => companyStatusLabel(company, now),
      header: 'Estado',
      meta: { title: 'Estado' },
      cell: ({ row: { original: { company } } }) => <Badge variant={statusBadge(company)}>{companyStatusLabel(company, now)}</Badge>,
    },
    {
      id: 'orders',
      accessorFn: ({ company }) => company.usage.orders,
      header: 'Pedidos del mes',
      enableGlobalFilter: false,
      meta: { title: 'Pedidos del mes' },
      cell: ({ row: { original: { company, plan } } }) => (
        <span className="flex min-w-32 flex-col gap-1.5">
          <span className={`text-sm ${usageTone(company.usage.orders, plan.limits.orders) === 'ok' ? '' : 'font-medium'}`}>
            {ratio(company.usage.orders, plan.limits.orders)}
          </span>
          <UsageMeter used={company.usage.orders} limit={plan.limits.orders} label={`Pedidos de ${company.name}`} />
        </span>
      ),
    },
    {
      id: 'drivers',
      header: 'Motorizados',
      enableGlobalFilter: false,
      meta: { title: 'Motorizados' },
      cell: ({ row: { original: { company, plan } } }) => ratio(company.usage.drivers, plan.limits.drivers),
    },
    {
      id: 'webUsers',
      header: 'Usuarios web',
      enableGlobalFilter: false,
      meta: { title: 'Usuarios web' },
      cell: ({ row: { original: { company, plan } } }) => ratio(company.usage.webUsers, plan.limits.webUsers),
    },
    {
      id: 'next',
      accessorFn: ({ company, plan }) => nextMilestone(company, plan),
      header: 'Próximo hito',
      enableGlobalFilter: false,
      meta: { title: 'Próximo hito' },
      cell: ({ getValue }) => <span className="text-sm whitespace-normal text-muted-foreground">{String(getValue())}</span>,
    },
    {
      id: 'open',
      enableHiding: false,
      cell: ({ row: { original: { company } } }) => (
        <Button variant="outline" aria-label={`Abrir ${company.name}`}
          onClick={(event) => { event.stopPropagation(); onSelect(company.id); }}>Abrir</Button>
      ),
    },
  ];
}
