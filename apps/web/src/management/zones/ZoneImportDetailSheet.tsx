import type { ZoneImportRecord } from '../../api/client.js';
import { Badge } from '../../components/ui/badge.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../../components/ui/sheet.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';
import { OMISSION_LABELS, describeImport } from './zones.js';

const DATE = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });

/** Lo que hizo la última importación con cada elemento del archivo (lienzo Zonas, «Ver el detalle»). */
export function ZoneImportDetailSheet({ record, open, onOpenChange }: {
  readonly record: ZoneImportRecord;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Detalle de la importación</SheetTitle>
          <SheetDescription>
            <span className="font-mono">{record.fileName}</span> · {DATE.format(new Date(record.importedAt))}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">
          <p className="text-sm text-muted-foreground">{describeImport(record)}</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Zona</TableHead>
                <TableHead>Resultado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {record.lines.map((line, position) => (
                <TableRow key={position}>
                  <TableCell className="font-medium">{line.name}</TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-col gap-1">
                      {line.outcome === 'CREATED' && <Badge variant="success" className="w-fit">Creada</Badge>}
                      {line.outcome === 'REPLACED' && <Badge variant="warning" className="w-fit">Forma reemplazada</Badge>}
                      {line.outcome === 'OMITTED' && <Badge variant="destructive" className="w-fit">Omitida</Badge>}
                      {line.reason !== null && <span className="text-xs text-muted-foreground">{OMISSION_LABELS[line.reason]}</span>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </SheetContent>
    </Sheet>
  );
}
