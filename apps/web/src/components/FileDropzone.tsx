import { Upload } from 'lucide-react';
import { useState, type DragEvent } from 'react';

/**
 * Zona para elegir o soltar un archivo, con su texto de apoyo (formatos y límites).
 * Es un `label` sobre un input de archivo oculto: el clic, el teclado y los lectores de pantalla
 * usan el input nativo; arrastrar y soltar entrega el mismo `File`.
 */
export function FileDropzone({ id, accept, disabled = false, supportText, onFile }: {
  readonly id: string;
  readonly accept: string;
  readonly disabled?: boolean;
  /** Formatos y límites, por ejemplo «GeoJSON o KML · hasta 5 MB». */
  readonly supportText: string;
  readonly onFile: (file: File | undefined) => void;
}) {
  const [dragging, setDragging] = useState(false);

  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (!disabled) onFile(event.dataTransfer.files[0]);
  }

  return (
    <label
      htmlFor={id}
      data-dragging={dragging || undefined}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
      className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center transition-colors hover:bg-muted/50 has-focus-visible:border-ring has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-50 data-dragging:border-primary data-dragging:bg-primary/5"
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Upload className="size-5" aria-hidden="true" />
      </span>
      <span className="text-sm">
        <span className="font-medium text-primary">Elige un archivo</span> o arrástralo aquí
      </span>
      <span className="text-xs text-muted-foreground">{supportText}</span>
      <input
        id={id} type="file" accept={accept} disabled={disabled} className="sr-only"
        onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = ''; }}
      />
    </label>
  );
}
