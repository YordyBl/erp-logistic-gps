// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CoverageZone, ZoneGeometry, ZoneImportRecord, ZoneImportRow } from '../../api/client.js';
import { SidebarProvider } from '../../components/ui/sidebar.js';
import { chooseOption, setupUser } from '../../test/ui.js';
import { ZonesPage } from './ZonesPage.js';
import { KmlReadError, isKml, kmlToGeoJson } from './kml.js';
import { choiceProblem, defaultChoice, toExportFile, toReviewedFile } from './zones.js';

const SHAPE: ZoneGeometry = {
  type: 'MultiPolygon',
  coordinates: [[[[-77.05, -12.12], [-77.04, -12.12], [-77.04, -12.11], [-77.05, -12.12]]]],
};

// El mapa real necesita WebGL; el doble expone lo que la página le pasa y deja «dibujar».
vi.mock('./ZoneMap.js', () => ({
  ZoneMap: ({ mode, zones, onShapeChange }: {
    readonly mode: string;
    readonly zones: readonly CoverageZone[];
    readonly onShapeChange: (shape: ZoneGeometry) => void;
  }) => (
    <div data-testid="zone-map" data-mode={mode} data-zones={zones.length}>
      <button type="button" onClick={() => onShapeChange(SHAPE)}>Cerrar polígono</button>
    </div>
  ),
}));

afterEach(cleanup);

/** La pantalla dentro del menú lateral de la app, que da el botón del menú en el celular. */
function renderPage(page: ReactElement) {
  return render(<SidebarProvider>{page}</SidebarProvider>);
}


function zone(overrides: Partial<CoverageZone> = {}): CoverageZone {
  return {
    id: 'zone-1', name: 'Moderna', color: '#16201a', priority: 1, status: 'DRAFT',
    geometry: null, pendingGeometry: SHAPE, createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}

function row(overrides: Partial<ZoneImportRow>): ZoneImportRow {
  return {
    index: 1, sourceType: 'Polygon', sourceName: 'Sur', name: 'Sur', result: 'NEW', reason: null,
    existingZoneId: null, areaKm2: 18.6, overlaps: [], geometry: SHAPE, ...overrides,
  };
}

function client(zones: readonly CoverageZone[] = []) {
  return {
    listCoverageZones: vi.fn(async () => zones),
    latestCoverageZoneImport: vi.fn<() => Promise<ZoneImportRecord | null>>(async () => null),
    createCoverageZone: vi.fn(async (input: { name: string; color?: string; priority?: number; geometry: ZoneGeometry }) => ({
      zone: zone({ id: 'zone-2', name: input.name, priority: input.priority ?? 1, color: input.color ?? '#0c7a4b' }),
      overlaps: [{ zoneId: 'zone-1', name: 'Moderna', areaKm2: 0.4 }],
    })),
    updateCoverageZone: vi.fn(),
    changeCoverageZoneStatus: vi.fn<(zoneId: string, action: string) => Promise<CoverageZone>>(
      async () => zone({ status: 'ACTIVE', geometry: SHAPE, pendingGeometry: null }),
    ),
    previewCoverageZoneImport: vi.fn<(file: string) => Promise<readonly ZoneImportRow[]>>(async () => []),
    importCoverageZones: vi.fn<(file: string) => Promise<{ created: CoverageZone[]; replaced: CoverageZone[]; import: ZoneImportRecord }>>(
      async () => ({ created: [zone({ id: 'zone-3', name: 'Sur' })], replaced: [zone()], import: IMPORT }),
    ),
  };
}

describe('ZonesPage', () => {
  it('lets an ADMIN draw a zone, name it and see the overlap warning (RN-ZON-06)', async () => {
    const user = setupUser();
    const api = client([zone()]);
    renderPage(<ZonesPage client={api} canEdit />);
    await screen.findByText('Moderna');

    await user.click(screen.getByRole('button', { name: 'Dibujar zona' }));
    expect(screen.getByTestId('zone-map').dataset.mode).toBe('draw');
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('button', { name: 'Cerrar polígono' }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    await user.type(await screen.findByLabelText('Nombre'), 'Centro');
    expect(screen.getByLabelText('Prioridad')).toHaveProperty('value', '2');
    await user.click(screen.getByRole('button', { name: 'Crear zona' }));

    await waitFor(() => expect(api.createCoverageZone).toHaveBeenCalledWith({
      name: 'Centro', color: '#0c7a4b', priority: 2, geometry: SHAPE,
    }));
    expect(await screen.findByText(/se creó como borrador/)).toBeTruthy();
    expect(screen.getByText(/Se solapa con Moderna \(0[.,]4 km²\)/)).toBeTruthy();
    expect(screen.getByTestId('zone-map').dataset.mode).toBe('view');
  });

  it('draws in fullscreen and keeps the shape when it leaves fullscreen to name the zone', async () => {
    const user = setupUser();
    const api = client([zone()]);
    renderPage(<ZonesPage client={api} canEdit />);
    await screen.findByText('Moderna');

    await user.click(screen.getByRole('button', { name: 'Pantalla completa' }));
    const dialog = await screen.findByRole('dialog', { name: 'Zonas de cobertura en pantalla completa' });
    expect(screen.getAllByTestId('zone-map')).toHaveLength(1);
    expect(screen.getByText('El mapa está abierto en pantalla completa.')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Dibujar zona' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar polígono' }));
    await user.click(within(dialog).getByRole('button', { name: 'Continuar' }));

    await user.type(await screen.findByLabelText('Nombre'), 'Callao');
    await user.click(screen.getByRole('button', { name: 'Crear zona' }));
    await waitFor(() => expect(api.createCoverageZone).toHaveBeenCalledWith(expect.objectContaining({ name: 'Callao', geometry: SHAPE })));
    expect(screen.queryByRole('dialog', { name: 'Zonas de cobertura en pantalla completa' })).toBeNull();
  });

  it('publishes the selected draft', async () => {
    const user = setupUser();
    const api = client([zone()]);
    renderPage(<ZonesPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: /Moderna/ }));
    await user.click(screen.getByRole('button', { name: 'Publicar' }));

    await waitFor(() => expect(api.changeCoverageZoneStatus).toHaveBeenCalledWith('zone-1', 'publish'));
    expect(await screen.findByText(/Zona Moderna publicada/)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Zonas de cobertura' })).getByText('Activa')).toBeTruthy();
  });

  it('shows a DISPATCHER the zones without any way to change them', async () => {
    const user = setupUser();
    renderPage(<ZonesPage client={client([zone({ status: 'ACTIVE', geometry: SHAPE, pendingGeometry: null })])} canEdit={false} />);
    await user.click(await screen.findByRole('button', { name: /Moderna/ }));

    expect(screen.queryByRole('button', { name: 'Dibujar zona' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Importar GeoJSON o KML' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pausar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Exportar GeoJSON' })).toBeTruthy();
  });

  it('imports a reviewed file: replaces an existing zone, leaves out a line and renames a duplicate', async () => {
    const user = setupUser();
    const api = client([zone()]);
    api.previewCoverageZoneImport.mockResolvedValue([
      row({ index: 1, sourceName: 'Moderna', name: 'Moderna', result: 'EXISTING', existingZoneId: 'zone-1' }),
      row({ index: 2, sourceName: 'Sur', name: 'Sur' }),
      row({ index: 3, sourceType: 'LineString', sourceName: 'Ate', name: 'Ate', result: 'SKIPPED', reason: 'NOT_A_POLYGON', geometry: null, areaKm2: null }),
      row({ index: 4, sourceName: 'sur', name: 'sur', result: 'DUPLICATE' }),
    ]);
    renderPage(<ZonesPage client={api} canEdit />);
    await screen.findByText('Moderna');

    await user.click(screen.getByRole('button', { name: 'Importar GeoJSON o KML' }));
    const file = new File(['{"type":"FeatureCollection","features":[]}'], 'zonas.geojson', { type: 'application/geo+json' });
    await user.upload(await screen.findByLabelText('Archivo'), file);

    expect(await screen.findByText('No es un polígono (punto o línea)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Importar 2 zonas' })).toHaveProperty('disabled', false);

    await chooseOption(user, screen.getByRole('combobox', { name: 'Qué hacer con el polígono 4' }), 'Crear');
    expect(screen.getAllByText('Otra fila del archivo usa el mismo nombre.')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Importar 3 zonas' })).toHaveProperty('disabled', true);
    const name = screen.getByRole('textbox', { name: 'Nombre de la zona del polígono 4' });
    await user.clear(name);
    await user.type(name, 'Sur Este');
    await user.click(screen.getByRole('button', { name: 'Importar 3 zonas' }));

    await waitFor(() => expect(api.importCoverageZones).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(api.importCoverageZones.mock.calls[0]?.[0] ?? '{}');
    expect(sent.features.map((feature: { properties: unknown }) => feature.properties)).toEqual([
      { name: 'Moderna', replaceExisting: true },
      { name: 'Sur' },
      { name: 'Sur Este' },
    ]);
    expect(sent.source).toEqual({
      fileName: 'zonas.geojson',
      format: 'GEOJSON',
      omitted: [{ name: 'Ate', sourceType: 'LineString', reason: 'NOT_A_POLYGON' }],
    });
    expect(await screen.findByText(/1 zona creada y 1 forma reemplazada/)).toBeTruthy();
    expect(api.latestCoverageZoneImport).toHaveBeenCalledTimes(2);
  });

  it('converts a KML from Google My Maps to GeoJSON before the review', async () => {
    const user = setupUser();
    const api = client();
    api.previewCoverageZoneImport.mockResolvedValue([row({ index: 1, sourceName: 'Moderna', name: 'Moderna' })]);
    renderPage(<ZonesPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Importar GeoJSON o KML' }));
    const file = new File([KML], 'zonas-courier.kml', { type: 'application/vnd.google-earth.kml+xml' });
    await user.upload(await screen.findByLabelText('Archivo'), file);

    expect(await screen.findByText('KML convertido a GeoJSON · 1 polígono')).toBeTruthy();
    const sent = JSON.parse(api.previewCoverageZoneImport.mock.calls[0]?.[0] ?? '{}');
    expect(sent.features[0].properties).toEqual({ name: 'Moderna' });
    expect(sent.features[0].geometry.type).toBe('Polygon');

    await user.click(screen.getByRole('button', { name: 'Cambiar archivo' }));
    expect(screen.getByLabelText('Archivo')).toBeTruthy();
  });

  it('shows the last import under the list and its detail (lienzo «Última importación»)', async () => {
    const user = setupUser();
    const api = client([zone()]);
    api.latestCoverageZoneImport.mockResolvedValue(IMPORT);
    renderPage(<ZonesPage client={api} canEdit={false} />);

    expect(await screen.findByText('Última importación')).toBeTruthy();
    expect(screen.getByText(/KML · 7 polígonos leídos · 6 creados · 1 omitido: «Ate», no es un polígono \(punto o línea\)\./)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Ver el detalle de la importación' }));
    const detail = await screen.findByRole('dialog', { name: 'Detalle de la importación' });
    expect(within(detail).getByText('Omitida')).toBeTruthy();
    expect(within(detail).getByText('Creada')).toBeTruthy();
  });

  it('reviews a file dropped on the upload area', async () => {
    const user = setupUser();
    const api = client();
    api.previewCoverageZoneImport.mockResolvedValue([row({ index: 1 })]);
    renderPage(<ZonesPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Importar GeoJSON o KML' }));
    const area = (await screen.findByText(/o arrástralo aquí/)).closest('label');
    const file = new File(['{"type":"FeatureCollection","features":[]}'], 'zonas.geojson', { type: 'application/geo+json' });
    fireEvent.drop(area as HTMLElement, { dataTransfer: { files: [file] } });

    expect(await screen.findByText('GeoJSON · 1 polígono')).toBeTruthy();
    expect(api.previewCoverageZoneImport).toHaveBeenCalledWith('{"type":"FeatureCollection","features":[]}');
  });

  it('explains that a KMZ must be exported as KML', async () => {
    const user = setupUser();
    const api = client();
    renderPage(<ZonesPage client={api} canEdit />);

    await user.click(await screen.findByRole('button', { name: 'Importar GeoJSON o KML' }));
    await user.upload(await screen.findByLabelText('Archivo'), new File(['PK'], 'zonas.kmz'));

    expect(await screen.findByText(/marca «Exportar a un archivo .KML»/)).toBeTruthy();
    expect(api.previewCoverageZoneImport).not.toHaveBeenCalled();
  });
});

const IMPORT: ZoneImportRecord = {
  id: 'import-1', fileName: 'zonas-courier.kml', format: 'KML', importedAt: '2026-12-06T05:30:00.000Z',
  polygonsRead: 7, created: 6, replaced: 0, omitted: 1,
  lines: [
    { name: 'Moderna', sourceType: 'Polygon', outcome: 'CREATED', reason: null },
    { name: 'Ate', sourceType: 'LineString', outcome: 'OMITTED', reason: 'NOT_A_POLYGON' },
  ],
};

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>Zonas</name>
  <Placemark><name>Moderna</name><Polygon><outerBoundaryIs><LinearRing><coordinates>
    -77.05,-12.10,0 -77.03,-12.10,0 -77.03,-12.08,0 -77.05,-12.08,0 -77.05,-12.10,0
  </coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Folder></Document></kml>`;

describe('KML import', () => {
  it('reads polygons with holes, multi-part zones and keeps lines so the review can skip them', () => {
    const text = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Centro</name><Polygon>
        <outerBoundaryIs><LinearRing><coordinates>0,0 4,0 4,4 0,4 0,0</coordinates></LinearRing></outerBoundaryIs>
        <innerBoundaryIs><LinearRing><coordinates>1,1 2,1 2,2 1,2 1,1</coordinates></LinearRing></innerBoundaryIs>
      </Polygon></Placemark>
      <Placemark><name>Norte</name><MultiGeometry>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>5,5 6,5 6,6 5,5</coordinates></LinearRing></outerBoundaryIs></Polygon>
      </MultiGeometry></Placemark>
      <Placemark><name>Ate</name><LineString><coordinates>0,0 1,1</coordinates></LineString></Placemark>
    </Document></kml>`;

    const features = JSON.parse(kmlToGeoJson(text)).features;

    expect(features.map((feature: { properties: { name: string }; geometry: { type: string } }) =>
      [feature.properties.name, feature.geometry.type])).toEqual([['Centro', 'Polygon'], ['Norte', 'MultiPolygon'], ['Ate', 'LineString']]);
    expect(features[0].geometry.coordinates).toHaveLength(2);
    expect(features[1].geometry.coordinates).toHaveLength(2);
  });

  it('rejects text that is not KML and tells KML from GeoJSON', () => {
    expect(() => kmlToGeoJson('<html></html>')).toThrow(KmlReadError);
    expect(() => kmlToGeoJson('<kml><Placemark>')).toThrow(KmlReadError);
    expect(isKml('zonas.KML', '')).toBe(true);
    expect(isKml('zonas.json', '  <?xml version="1.0"?><kml/>')).toBe(true);
    expect(isKml('zonas.geojson', '{"type":"FeatureCollection"}')).toBe(false);
  });
});

describe('zone helpers', () => {
  it('exports the published shape, or the pending one of a draft (RN-ZON-09)', () => {
    const published = zone({ id: 'a', name: 'A', status: 'ACTIVE', geometry: SHAPE, pendingGeometry: { ...SHAPE, coordinates: [] } });
    const exported = JSON.parse(toExportFile([published, zone({ id: 'b', name: 'B' })]));

    expect(exported.features.map((feature: { properties: { name: string }; geometry: ZoneGeometry }) =>
      [feature.properties.name, feature.geometry.coordinates.length])).toEqual([['A', 1], ['B', 1]]);
  });

  it('flags a new name that an existing zone already uses', () => {
    const imported = row({ name: 'moderna' });
    const choices = new Map([[1, defaultChoice(imported)]]);

    expect(choiceProblem(imported, defaultChoice(imported), choices, [zone()])).toBe('Ya existe una zona con ese nombre.');
    const skipped = JSON.parse(toReviewedFile([imported], new Map([[1, { decision: 'skip', name: 'x' }]]), { fileName: 'z.kml', format: 'KML' }));
    expect(skipped.features).toEqual([]);
    expect(skipped.source.omitted).toEqual([{ name: 'moderna', sourceType: 'Polygon', reason: 'LEFT_OUT' }]);
  });
});
