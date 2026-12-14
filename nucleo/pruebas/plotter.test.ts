// Archivos para plotter: el tendido entra en el rollo y está a escala real.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  ANCHO_DE_ROLLO, anchoDeRolloPara, archivosDelPaquete, ROLLO_ANCHO, armarPaquete, exportarHpgl, exportarPlotterPdf, lineaDeCorte, MM_A_PT,
  type Fragmento, type PiezaDxf,
} from "../index";

const SEMILLA = join(__dirname, "..", "..", "patternpedia", "freesewing");
const leerDiseno = (d: string) => readdirSync(join(SEMILLA, d)).map((a) => JSON.parse(readFileSync(join(SEMILLA, d, a), "utf-8")) as Fragmento);
const piezas: PiezaDxf[] = [...leerDiseno("bella"), ...leerDiseno("penelope")].map((f) => ({ nombre: f.nombre, fragmento: f, detalle: "cortar 1" }));

/** Los trazos de una pluma, como listas de puntos en mm. */
function trazosHpgl(plt: string, pluma: number): [number, number][][] {
  const out: [number, number][][] = [];
  let actual = 0, inicio: [number, number] | null = null;
  for (const orden of plt.split(/;\n?/)) {
    if (orden.startsWith("SP")) actual = Number(orden.slice(2));
    else if (orden.startsWith("PU") && orden.length > 2) { const [x, y] = orden.slice(2).split(",").map(Number); inicio = [x / 40, y / 40]; }
    else if (orden.startsWith("PD") && actual === pluma && inicio) {
      const nums = orden.slice(2).split(",").map(Number), pts: [number, number][] = [inicio];
      for (let i = 0; i < nums.length; i += 2) pts.push([nums[i] / 40, nums[i + 1] / 40]);
      out.push(pts);
    }
  }
  return out;
}

describe("archivos para plotter", () => {
  test("el PDF es una hoja del ancho del rollo", () => {
    const pdf = new TextDecoder("latin1").decode(exportarPlotterPdf(piezas, "Prueba"));
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    const cajas = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];
    expect(cajas.length).toBeGreaterThanOrEqual(1);
    for (const c of cajas) {
      expect(Math.abs(Number(c[1]) / MM_A_PT - ANCHO_DE_ROLLO)).toBeLessThan(0.01);
      expect(Number(c[2]) / MM_A_PT).toBeLessThanOrEqual(5000);
    }
  });

  test("el HP-GL dibuja cada línea de corte a escala real, dentro del rollo", () => {
    const cortes = trazosHpgl(exportarHpgl(piezas), 1);
    expect(cortes).toHaveLength(piezas.length);
    const medidas = (pts: [number, number][]) => {
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    };
    const esperadas = piezas.map((p) => medidas(lineaDeCorte(p.fragmento).flatMap((t) => t.puntos) as [number, number][]));
    for (const c of cortes) {
      const [w, h] = medidas(c);
      // cada trazo coincide con una pieza, al cuarto de milímetro (la unidad de HP-GL es 0,025 mm)
      expect(esperadas.some(([ew, eh]) => Math.abs(ew - w) < 0.25 && Math.abs(eh - h) < 0.25)).toBe(true);
      for (const [x] of c) expect(x).toBeLessThanOrEqual(ANCHO_DE_ROLLO);
    }
  });

  test("una pieza más ancha que el rollo se gira, y si no entra de ningún modo se avisa", () => {
    expect(anchoDeRolloPara(piezas)).toBe(ANCHO_DE_ROLLO);
    const falda = leerDiseno("sandy").map((f) => ({ nombre: f.nombre, fragmento: f }));
    const rollo = anchoDeRolloPara(falda);
    expect([ANCHO_DE_ROLLO, ROLLO_ANCHO]).toContain(rollo);
    for (const c of trazosHpgl(exportarHpgl(falda, rollo), 1)) for (const [x] of c) expect(x).toBeLessThanOrEqual(rollo);
    expect(() => exportarHpgl(piezas, 200)).toThrow(/no entra en un rollo/);
  });

  test("el paquete los incluye cuando se piden", async () => {
    const pedido = {
      nombre: "Vestido", etiquetaTalle: "", base: "Bella y Sandy", formatos: { pdf: false, dxf: false, hoja: false, plotter: true },
      piezas: piezas.map((p) => ({ nombre: p.nombre, fragmento: p.fragmento, cantidad: 1, alDoblez: false })),
    };
    const r = await armarPaquete(pedido);
    expect(r.archivos).toEqual(archivosDelPaquete(pedido));
    expect(r.archivos).toContain("plotter/vestido.pdf");
    expect(r.archivos).toContain("plotter/vestido.plt");
  });
});
