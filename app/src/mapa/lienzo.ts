import L from 'leaflet';
import '@geoman-io/leaflet-geoman-free';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import { colorDe, type Poligono, type ZonaMapa } from './colores.js';

/**
 * El mapa en sí (Leaflet, liviano para teléfonos baratos) y el dibujo de las orillas (Leaflet-Geoman).
 * La pantalla (Mapa.tsx) solo habla con esta interfaz: en las pruebas se cambia por una de mentira.
 */
export interface Lienzo {
  /** Fondo satelital de Esri con la llave de la finca. */
  fondoEsri(llave: string): void;
  /** Fondo con la foto de Sentinel-2 que arma el MCP (caja en grados: oeste, sur, este, norte). */
  fondoImagen(url: string, caja: [number, number, number, number]): void;
  pintar(zonas: ZonaMapa[], seleccion: string | null): void;
  centrar(centro: [number, number] | null): void;
  /** Muestra dónde está el teléfono. */
  marcarUbicacion(punto: [number, number]): void;
  /** Empieza a dibujar una orilla nueva; avisa con el dibujo cuando se cierra. */
  dibujar(alTerminar: (p: Poligono) => void): void;
  /** Deja mover las esquinas del dibujo de una zona. */
  corregir(zonaId: string): void;
  /** El dibujo corregido (o el nuevo), listo para guardar. */
  dibujoActual(): Poligono | null;
  cancelar(): void;
  destruir(): void;
}

const CR: L.LatLngBoundsExpression = [[8.0, -86.0], [11.3, -82.5]];
const aLatLng = (p: Poligono) => p.coordinates[0].slice(0, -1).map(([lon, lat]) => L.latLng(lat, lon));
const dePoligono = (capa: L.Polygon): Poligono => capa.toGeoJSON().geometry as Poligono;
/** El nombre va como texto, nunca como HTML: Leaflet pone un texto de etiqueta con innerHTML y el nombre lo escribe la gente. */
function etiqueta(nombre: string): HTMLElement {
  const s = document.createElement('span');
  s.textContent = nombre;
  return s;
}

export function crearLienzo(div: HTMLElement, o: { alTocar(zonaId: string): void }): Lienzo {
  const mapa = L.map(div, { zoomControl: false, attributionControl: true, maxZoom: 19, minZoom: 6 });
  // Abajo a la izquierda: arriba tapaban el aviso del mapa, y abajo quedan al alcance del pulgar.
  L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(mapa);
  mapa.fitBounds(CR);
  mapa.attributionControl.setPrefix(false);
  // La hoja de abajo se encoge al dibujar y el mapa crece: Leaflet solo se entera si se le avisa.
  const medida = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => mapa.invalidateSize({ pan: false }));
  medida?.observe(div);
  let fondo: L.Layer | null = null;
  const zonas = L.featureGroup().addTo(mapa);
  const capas = new Map<string, L.Polygon>();
  let nuevo: L.Polygon | null = null;
  let corrigiendo: L.Polygon | null = null;
  let ubicacion: L.CircleMarker | null = null;

  const ponerFondo = (capa: L.Layer) => {
    if (fondo) mapa.removeLayer(fondo);
    fondo = capa.addTo(mapa);
    (capa as L.GridLayer).bringToBack?.();
  };

  return {
    fondoEsri(llave) {
      // La app manda Referrer-Policy same-origin: para que Esri reconozca el sitio (la llave va limitada al sitio de la
      // finca), los cuadros piden mandando el origen.
      ponerFondo(L.tileLayer('https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token={llave}', {
        llave: encodeURIComponent(llave), maxZoom: 19, maxNativeZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin',
        attribution: 'Powered by Esri · Esri, Maxar, Earthstar Geographics',
      } as L.TileLayerOptions));
    },
    fondoImagen(url, [o, s, e, n]) {
      ponerFondo(L.imageOverlay(url, [[s, o], [n, e]], { attribution: 'Contiene datos de Copernicus Sentinel-2', interactive: false }));
      mapa.setMaxBounds(L.latLngBounds([[s, o], [n, e]]).pad(0.5));
    },
    pintar(lista, seleccion) {
      // Mientras se corrige un dibujo no se repinta: se perderían las esquinas movidas.
      if (corrigiendo) return;
      zonas.clearLayers();
      capas.clear();
      for (const z of lista) {
        if (!z.geometria) continue;
        const relleno = colorDe(z);
        const elegida = z.id === seleccion;
        const capa = L.polygon(aLatLng(z.geometria), {
          color: elegida ? '#FFFFFF' : relleno ?? '#FFFFFF', weight: elegida ? 4 : 2, dashArray: relleno ? undefined : '6 6',
          fillColor: relleno ?? '#FFFFFF', fillOpacity: relleno ? 0.55 : 0.08,
        });
        capa.bindTooltip(etiqueta(z.nombre), { permanent: true, direction: 'center', className: 'mapa-etiqueta' });
        capa.on('click', () => o.alTocar(z.id));
        capa.addTo(zonas);
        capas.set(z.id, capa);
      }
    },
    centrar(centro) {
      if (capas.size) mapa.fitBounds(zonas.getBounds().pad(0.15));
      else if (centro) mapa.setView([centro[1], centro[0]], 15);
    },
    marcarUbicacion([lon, lat]) {
      ubicacion?.remove();
      ubicacion = L.circleMarker([lat, lon], { radius: 8, color: '#FFFFFF', weight: 3, fillColor: '#0A84FF', fillOpacity: 1 }).addTo(mapa);
      mapa.setView([lat, lon], Math.max(mapa.getZoom(), 16));
    },
    dibujar(alTerminar) {
      nuevo?.remove();
      nuevo = null;
      mapa.off('pm:create');
      mapa.on('pm:create', (e) => {
        nuevo = (e as unknown as { layer: L.Polygon }).layer;
        mapa.pm.disableDraw();
        nuevo.pm.enable({ allowSelfIntersection: false });
        alTerminar(dePoligono(nuevo));
      });
      mapa.pm.enableDraw('Polygon', {
        allowSelfIntersection: false, snappable: true, tooltips: false,
        pathOptions: { color: '#FFFFFF', weight: 3, fillColor: '#FFFFFF', fillOpacity: 0.2 },
        templineStyle: { color: '#FFFFFF' }, hintlineStyle: { color: '#FFFFFF', dashArray: '5 5' },
      });
    },
    corregir(zonaId) {
      const capa = capas.get(zonaId);
      if (!capa) return;
      corrigiendo = capa;
      capa.unbindTooltip();
      capa.pm.enable({ allowSelfIntersection: false });
    },
    dibujoActual() {
      const capa = nuevo ?? corrigiendo;
      return capa ? dePoligono(capa) : null;
    },
    cancelar() {
      mapa.pm.disableDraw();
      mapa.off('pm:create');
      nuevo?.remove();
      nuevo = null;
      corrigiendo?.pm.disable();
      corrigiendo = null;
    },
    destruir() {
      medida?.disconnect();
      mapa.remove();
    },
  };
}
