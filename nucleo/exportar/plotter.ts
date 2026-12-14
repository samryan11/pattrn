// Archivos para plotter: el molde entero en una tira de papel de rollo, a escala real.
//
//   PDF de plotter   una sola hoja del ancho del rollo (91,4 cm por defecto), para la
//                    imprenta o copistería que plotea: no hay que pegar hojas.
//   PLT (HP-GL)      el mismo tendido, para plotters de dibujo y de corte que leen HP-GL.
//
// Las piezas se acomodan en filas, sin girarlas: el hilo queda como en el molde.

import { aplanar, derivadaEn, parametroEnLargo, puntoEn, type Punto } from "../geometria";
import { areaConSigno, tramoDeBorde } from "../fragmento";
import { lineaDeCorte } from "../margen";
import type { TipoBorde } from "../tipos";
import type { PiezaDxf } from "./dxf";
import { documentoPdf, Pagina } from "./pdf";

/** Ancho de rollo más común en plotters de moldería: 36 pulgadas. Si una pieza no entra, se usa el de 60. */
export const ANCHO_DE_ROLLO = 914;
export const ROLLO_ANCHO = 1524;
const BORDE = 15; // mm de papel libre a cada lado
const SEPARACION = 20; // mm entre piezas
const PIE = 120; // mm al final de cada hoja, para el cuadrado de control
const LARGO_MAXIMO = 5000; // mm por hoja: los lectores de PDF no abren hojas mucho más largas

type Capa = "corte" | "neta" | "doblez" | "hilo" | "piquete";
interface Linea { capa: Capa; puntos: Punto[]; cerrada?: boolean }
interface Texto { en: Punto; alto: number; texto: string }
/** Una pieza lista para dibujar, con el origen en la esquina inferior izquierda de su línea de corte. */
interface Dibujo { ancho: number; alto: number; lineas: Linea[]; textos: Texto[] }

const CAPA_DE: Record<TipoBorde, Capa> = { costura: "neta", dobladillo: "neta", doblez: "doblez", union: "neta", terminado: "neta" };

/** Gira el dibujo un cuarto de vuelta: en el papel no importa, el hilo gira con la pieza. */
function girar(d: Dibujo): Dibujo {
  const g = (q: Punto): Punto => [d.alto - q[1], q[0]];
  return {
    ancho: d.alto, alto: d.ancho,
    lineas: d.lineas.map((l) => ({ ...l, puntos: l.puntos.map(g) })),
    textos: d.textos.map((t) => ({ ...t, en: g(t.en) })),
  };
}

function dibujar(pieza: PiezaDxf): Dibujo {
  const f = pieza.fragmento;
  const corte = lineaDeCorte(f);
  const contorno = corte.flatMap((t, i) => (i === 0 ? t.puntos : t.puntos.slice(1)));
  const xs = contorno.map((q) => q[0]), ys = contorno.map((q) => q[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const m = (q: Punto): Punto => [q[0] - x0, q[1] - y0];
  const sentido = areaConSigno(f) > 0 ? 1 : -1;
  const lineas: Linea[] = [{ capa: "corte", puntos: contorno.slice(0, -1).map(m), cerrada: true }];
  f.bordes.forEach((b, i) => {
    const t = tramoDeBorde(f, b);
    lineas.push({ capa: CAPA_DE[b.tipo], puntos: aplanar(t).map(m) });
    for (const pq of b.piquetes ?? []) {
      const u = parametroEnLargo(t, pq.pos_mm), q = puntoEn(t, u), d = derivadaEn(t, u), L = Math.hypot(d[0], d[1]);
      const h = corte[i].margen || 5;
      lineas.push({ capa: "piquete", puntos: [m(q), m([q[0] + (d[1] / L) * sentido * h, q[1] - (d[0] / L) * sentido * h])] });
    }
  });
  const a = (f.hilo.angulo_grados * Math.PI) / 180, largoHilo = 60;
  lineas.push({ capa: "hilo", puntos: [
    m([f.hilo.punto[0] - Math.cos(a) * largoHilo, f.hilo.punto[1] - Math.sin(a) * largoHilo]),
    m([f.hilo.punto[0] + Math.cos(a) * largoHilo, f.hilo.punto[1] + Math.sin(a) * largoHilo]),
  ] });
  const base = m([f.hilo.punto[0] + 8, f.hilo.punto[1]]);
  const textos: Texto[] = [{ en: base, alto: 8, texto: pieza.nombre }];
  if (pieza.detalle) textos.push({ en: [base[0], base[1] - 12], alto: 5, texto: pieza.detalle });
  return { ancho: Math.max(...xs) - x0, alto: Math.max(...ys) - y0, lineas, textos };
}

interface Ubicado { dibujo: Dibujo; x: number; y: number }

/** El rollo más angosto en el que entran todas las piezas, girándolas si hace falta. */
export function anchoDeRolloPara(piezas: PiezaDxf[]): number {
  const lado = Math.max(...piezas.map((p) => { const d = dibujar(p); return Math.min(d.ancho, d.alto); }));
  return lado <= ANCHO_DE_ROLLO - 2 * BORDE ? ANCHO_DE_ROLLO : ROLLO_ANCHO;
}

/** Acomoda las piezas en filas dentro del ancho útil del rollo. Devuelve una lista por hoja. */
function tender(piezas: PiezaDxf[], anchoRollo: number): { hojas: Ubicado[][]; largos: number[] } {
  const util = anchoRollo - 2 * BORDE;
  const dibujos = piezas.map((p) => {
    const d = dibujar(p);
    if (d.ancho <= util) return d;
    if (d.alto <= util) return girar(d);
    throw new Error(`«${p.nombre}» mide ${Math.round(Math.min(d.ancho, d.alto) / 10)} cm por su lado más corto y no entra en un rollo de ${Math.round(anchoRollo / 10)} cm.`);
  });
  // las más altas primero: las filas quedan más parejas
  const orden = dibujos.map((d, i) => i).sort((a, b) => dibujos[b].alto - dibujos[a].alto);
  const hojas: Ubicado[][] = [[]], largos: number[] = [];
  let x = BORDE, y = BORDE, altoFila = 0;
  for (const i of orden) {
    const d = dibujos[i];
    if (x + d.ancho > anchoRollo - BORDE) { x = BORDE; y += altoFila + SEPARACION; altoFila = 0; }
    if (y + d.alto + BORDE + PIE > LARGO_MAXIMO && hojas[hojas.length - 1].length) {
      largos.push(y - SEPARACION + BORDE + PIE); hojas.push([]); x = BORDE; y = BORDE; altoFila = 0;
    }
    hojas[hojas.length - 1].push({ dibujo: d, x, y });
    x += d.ancho + SEPARACION; altoFila = Math.max(altoFila, d.alto);
  }
  largos.push(y + altoFila + BORDE + PIE);
  return { hojas, largos };
}

const ESTILO: Record<Capa, { ancho: number; guiones?: number[]; color?: readonly [number, number, number] }> = {
  corte: { ancho: 0.5 },
  neta: { ancho: 0.25, guiones: [4, 2], color: [0.35, 0.35, 0.35] },
  doblez: { ancho: 0.35, guiones: [10, 2, 2, 2] },
  hilo: { ancho: 0.35 },
  piquete: { ancho: 0.35 },
};

/** PDF de una hoja por tramo de rollo, a escala real. */
export function exportarPlotterPdf(piezas: PiezaDxf[], titulo: string, anchoRollo = ANCHO_DE_ROLLO): Uint8Array {
  const { hojas, largos } = tender(piezas, anchoRollo);
  const paginas = hojas.map((ubicados, k) => {
    const largo = largos[k];
    const p = new Pagina([anchoRollo, largo]);
    // el PDF crece hacia arriba: la primera fila queda al principio del rollo
    const aHoja = (u: Ubicado, q: Punto): Punto => [u.x + q[0], largo - u.y - u.dibujo.alto + q[1]];
    for (const u of ubicados) {
      for (const l of u.dibujo.lineas) p.polilinea(l.puntos.map((q) => aHoja(u, q)), { ...ESTILO[l.capa], cerrado: l.cerrada });
      for (const t of u.dibujo.textos) p.texto(...aHoja(u, t.en), latin1(t.texto), t.alto * 0.7);
    }
    // cuadrado de control de 10 x 10 cm, para verificar la escala antes de cortar
    const cx = BORDE, cy = 10;
    p.rectangulo(cx, cy, 100, 100, { ancho: 0.3 });
    p.texto(cx + 104, cy + 4, `${titulo} - hoja ${k + 1} de ${hojas.length} - control 10 x 10 cm`.slice(0, 80), 2.5);
    return p;
  });
  return documentoPdf(paginas, `${titulo} - plotter`);
}

/** HP-GL: 40 unidades por milímetro. Pluma 1 corte, 2 línea neta y doblez, 3 hilo, piquetes y textos. */
export function exportarHpgl(piezas: PiezaDxf[], anchoRollo = ANCHO_DE_ROLLO): string {
  const { hojas, largos } = tender(piezas, anchoRollo);
  const u = (v: number) => Math.round(v * 40);
  const PLUMA: Record<Capa, number> = { corte: 1, neta: 2, doblez: 2, hilo: 3, piquete: 3 };
  const out: string[] = ["IN;", "PA;"];
  let desplazamiento = 0;
  hojas.forEach((ubicados, k) => {
    for (const ub of ubicados) {
      const pt = (q: Punto) => `${u(ub.x + q[0])},${u(desplazamiento + ub.y + q[1])}`;
      for (const l of ub.dibujo.lineas) {
        const pts = l.cerrada ? [...l.puntos, l.puntos[0]] : l.puntos;
        out.push(`SP${PLUMA[l.capa]};`, `PU${pt(pts[0])};`, `PD${pts.slice(1).map(pt).join(",")};`);
      }
      out.push("SP3;");
      for (const t of ub.dibujo.textos) {
        out.push(`PU${pt(t.en)};`, `SI${(t.alto * 0.07).toFixed(2)},${(t.alto * 0.1).toFixed(2)};`, `LB${ascii(t.texto)}\x03;`);
      }
    }
    desplazamiento += largos[k];
  });
  out.push("PU;", "SP0;");
  return out.join("\n") + "\n";
}

const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/·/g, "-").replace(/[^\x20-\x7e]/g, "?");
const latin1 = (s: string) => s.replace(/·/g, "-").replace(/[^\x00-\xff]/g, "?");
