import type { ColumnDef } from '@tanstack/react-table';
import { Check, Eye, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';

import { DataTable } from '../components/data-table/DataTable.js';
import { FormSheet } from '../components/FormSheet.js';
import { SelectField, TextField } from '../components/FormFields.js';
import { ErrorNotice, LoadingRows, SuccessNotice } from '../components/Notices.js';
import { PageHeader } from '../components/PageHeader.js';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.js';
import { Avatar, AvatarFallback } from '../components/ui/avatar.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { FieldDescription, FieldGroup } from '../components/ui/field.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.js';
import { countLabel, formatDateTime, formatTime, formatTimeAgo, initials } from '../lib/format.js';
import { platformPath } from './paths.js';
import type { PlatformClient, PlatformRole, PlatformUser, PlatformUserStatus, SupportSession } from './types.js';

const ROLE_LABELS: Record<PlatformRole, string> = { SUPERADMIN: 'Superadmin', SUPPORT: 'Soporte' };
const ROLE_OPTIONS = (['SUPPORT', 'SUPERADMIN'] as const).map((role) => ({ value: role, label: ROLE_LABELS[role] }));

const STATUS: Record<PlatformUserStatus, { readonly label: string; readonly variant: 'success' | 'warning' | 'secondary' }> = {
  active: { label: 'Activo', variant: 'success' },
  invited: { label: 'Invitación enviada', variant: 'warning' },
  disabled: { label: 'Desactivado', variant: 'secondary' },
};

/** Lo que el backend deberá aplicar a cada rol de plataforma. */
const PERMISSIONS: readonly { readonly label: string; readonly support: boolean }[] = [
  { label: 'Ver empresas, su plan y su uso', support: true },
  { label: 'Responder solicitudes y alargar pruebas', support: true },
  { label: 'Entrar en modo soporte (solo lectura)', support: true },
  { label: 'Cambiar el plan de una empresa', support: false },
  { label: 'Activar un módulo fuera del plan', support: false },
  { label: 'Suspender o dar de baja una empresa', support: false },
  { label: 'Editar planes, precios y límites', support: false },
  { label: 'Invitar usuarios de plataforma y cambiar roles', support: false },
  { label: 'Ver el historial completo', support: true },
];

export function PlatformUsersPage({ client, canManage }: {
  readonly client: PlatformClient;
  /** Solo Superadmin invita usuarios de plataforma. */
  readonly canManage: boolean;
}) {
  const [users, setUsers] = useState<readonly PlatformUser[] | null>(null);
  const [sessions, setSessions] = useState<readonly SupportSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [list, active] = await Promise.all([client.listPlatformUsers(), client.listSupportSessions()]);
      setUsers(list);
      setSessions(active);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const columns = useMemo(() => userColumns(), []);

  return (
    <section className="flex flex-col gap-6">
      <PageHeader title="Usuarios de plataforma" description={users === null ? 'Nuestro equipo.' : summaryLine(users)}>
        {canManage && <Button onClick={() => { setNotice(null); setInviting(true); }}><Plus data-icon="inline-start" aria-hidden="true" /> Invitar usuario</Button>}
      </PageHeader>

      {notice !== null && <SuccessNotice>{notice}</SuccessNotice>}

      {sessions.map((session) => (
        <Alert key={session.id}>
          <Eye aria-hidden="true" />
          <AlertTitle>En modo soporte ahora</AlertTitle>
          <AlertDescription>
            <p>
              {session.userName} está dentro de <strong>{session.company.name}</strong> desde las {formatTime(session.startedAt)} · solo lectura · «{session.reason}»
            </p>
            <Button asChild variant="outline" className="mt-2"><Link to={platformPath('history')}>Ver en el historial</Link></Button>
          </AlertDescription>
        </Alert>
      ))}

      {users === null && loading && <LoadingRows label="Cargando usuarios…" />}
      {failed && !loading && (
        <ErrorNotice action={<Button variant="outline" className="mt-2" onClick={() => void load()}>Reintentar</Button>}>
          No se pudieron cargar los usuarios de plataforma. Inténtalo de nuevo.
        </ErrorNotice>
      )}
      {users !== null && <DataTable label="Usuarios de plataforma" columns={columns} data={users} searchPlaceholder="Buscar nombre o correo" />}

      <section aria-labelledby="platform-permissions" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="platform-permissions" className="text-base font-semibold">Qué puede hacer cada rol</h2>
          <p className="text-sm text-muted-foreground">La verificación en dos pasos es obligatoria para ambos.</p>
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Permiso</TableHead>
                <TableHead className="text-center">Superadmin</TableHead>
                <TableHead className="text-center">Soporte</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {PERMISSIONS.map((permission) => (
                <TableRow key={permission.label}>
                  <TableCell className="min-w-56 whitespace-normal">{permission.label}</TableCell>
                  <TableCell className="text-center"><Check className="mx-auto size-4 text-primary" aria-label="Sí" role="img" /></TableCell>
                  <TableCell className="text-center">
                    {permission.support
                      ? <Check className="mx-auto size-4 text-primary" aria-label="Sí" role="img" />
                      : <Minus className="mx-auto size-4 text-muted-foreground" aria-label="No" role="img" />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {inviting && (
        <InviteSheet client={client} onClose={() => setInviting(false)}
          onInvited={(user) => {
            setInviting(false);
            setUsers((list) => (list === null ? [user] : [...list, user]));
            setNotice(`Se envió la invitación a ${user.email}. Deberá activar la verificación en dos pasos al ingresar.`);
          }} />
      )}
    </section>
  );
}

/** «5 usuarios · 2 Superadmin · 3 Soporte». */
function summaryLine(users: readonly PlatformUser[]): string {
  const count = (role: PlatformRole) => users.filter((user) => user.role === role).length;
  return `Nuestro equipo · ${countLabel(users.length, 'usuario', 'usuarios')} · ${count('SUPERADMIN')} Superadmin · ${count('SUPPORT')} Soporte`;
}

function userColumns(): readonly ColumnDef<PlatformUser, unknown>[] {
  return [
    {
      id: 'user',
      accessorFn: (user) => `${user.name} ${user.email}`,
      header: 'Usuario',
      enableHiding: false,
      cell: ({ row: { original: user } }) => (
        <span className="flex items-center gap-3">
          <Avatar><AvatarFallback>{initials(user.name)}</AvatarFallback></Avatar>
          <span className="flex flex-col">
            <span className="font-medium">{user.name}</span>
            <span className="text-muted-foreground">{user.email}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'role',
      accessorFn: (user) => ROLE_LABELS[user.role],
      header: 'Rol',
      meta: { title: 'Rol' },
      cell: ({ row: { original: user } }) => <Badge variant={user.role === 'SUPERADMIN' ? 'default' : 'info'}>{ROLE_LABELS[user.role]}</Badge>,
    },
    {
      id: 'twoFactor',
      header: 'Verificación en dos pasos',
      enableGlobalFilter: false,
      meta: { title: 'Verificación en dos pasos' },
      cell: ({ row: { original: user } }) => (
        <Badge variant={user.twoFactorEnabled ? 'success' : 'warning'}>{user.twoFactorEnabled ? 'Activa' : 'Pendiente'}</Badge>
      ),
    },
    {
      id: 'lastLoginAt',
      header: 'Último acceso',
      enableGlobalFilter: false,
      meta: { title: 'Último acceso' },
      cell: ({ row: { original: user } }) => (user.lastLoginAt === null
        ? <span className="text-muted-foreground">Nunca</span>
        : <time dateTime={user.lastLoginAt} title={formatDateTime(user.lastLoginAt)} className="tabular-nums">{formatTimeAgo(user.lastLoginAt)}</time>),
    },
    {
      id: 'status',
      header: 'Estado',
      enableGlobalFilter: false,
      meta: { title: 'Estado' },
      cell: ({ row: { original: user } }) => <Badge variant={STATUS[user.status].variant}>{STATUS[user.status].label}</Badge>,
    },
  ];
}

function InviteSheet({ client, onClose, onInvited }: {
  readonly client: PlatformClient;
  readonly onClose: () => void;
  readonly onInvited: (user: PlatformUser) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PlatformRole | ''>('');
  const [roleError, setRoleError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (role === '') {
      setRoleError('Elige el rol del usuario.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onInvited(await client.invitePlatformUser({ name: name.trim(), email: email.trim(), role }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo enviar la invitación. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormSheet open onOpenChange={(open) => { if (!open) onClose(); }} title="Invitar usuario"
      description="Recibe un correo para crear su contraseña y activar la verificación en dos pasos." formLabel="Invitar usuario"
      onSubmit={(event) => void submit(event)}
      footer={(
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Enviando…' : 'Enviar invitación'}</Button>
        </>
      )}>
      {error !== null && <ErrorNotice>{error}</ErrorNotice>}
      <FieldGroup className="gap-4">
        <TextField id="invite-name" label="Nombre completo" placeholder="Ej. Diego Vargas" autoComplete="off" required maxLength={120}
          value={name} onChange={(event) => setName(event.target.value)} />
        <TextField id="invite-email" label="Correo" placeholder="nombre@erplogistic.pe" type="email" autoComplete="off" required maxLength={254}
          value={email} onChange={(event) => setEmail(event.target.value)} />
        <div className="flex flex-col gap-2">
          <SelectField id="invite-role" label="Rol" placeholder="Selecciona un rol" value={role} options={ROLE_OPTIONS} error={roleError}
            onChange={(value) => { setRole(value); setRoleError(null); }} />
          <FieldDescription>Soporte ve y ayuda; solo Superadmin cambia planes, suspende empresas e invita.</FieldDescription>
        </div>
      </FieldGroup>
    </FormSheet>
  );
}
