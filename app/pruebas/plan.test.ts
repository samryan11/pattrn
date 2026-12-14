// El plan automático: que el molde que arma calce en el cuerpo para el que se pidió.

import { describe, expect, test } from "vitest";
import { largoDeBorde } from "../../nucleo";
import { armarSegunPlan, descripcionInicial, type Descripcion } from "../plan";
import { estadoDeCosturas, type Lienzo, type PiezaL } from "../lienzo";
import tallesFS from "../../patternpedia/freesewing/talles.json";

const TALLE = "cisFemaleAdult36";
const cinturaDelTalle = (tallesFS as { id: string; cintura_mm: number }[]).find((t) => t.id === TALLE)!.cintura_mm;

/** Contorno de cintura de la prenda: los tramos de cintura de delantera y espalda, por la cantidad que se corta (o por dos si va al doblez). */
function contornoDeCintura(l: Lienzo, etiqueta = "cintura"): number {
  const veces = (p: PiezaL) => p.fragmento.bordes.some((b) => b.tipo === "doblez") ? 2 : p.cantidad;
  return ["Delantera", "Espalda"].reduce((total, nombre) => {
    const p = l.piezas.find((x) => x.nombre === nombre)!;
    return total + veces(p) * p.fragmento.bordes.filter((b) => b.etiqueta === etiqueta).reduce((t, b) => t + largoDeBorde(p.fragmento, b.id), 0);
  }, 0);
}

describe("plan automático", () => {
  test("el vestido entallado tiene la cintura del cuerpo más una holgura chica", async () => {
    const { lienzo } = await armarSegunPlan({ ...descripcionInicial(), prenda: "vestido" }, TALLE, "prueba", "2026-12-14");
    const holgura = contornoDeCintura(lienzo) - cinturaDelTalle;
    // antes el torso recto daba unos 34 cm de más en la cintura
    expect(holgura).toBeGreaterThan(0);
    expect(holgura).toBeLessThan(80);
  });

  test("las pinzas se cosen y los costados miden lo mismo", async () => {
    const { lienzo } = await armarSegunPlan({ ...descripcionInicial(), prenda: "vestido" }, TALLE, "prueba", "2026-12-14");
    const estados = estadoDeCosturas(lienzo);
    const pinzas = estados.filter((e) => e.costura.a.pieza === e.costura.b.pieza && lienzo.piezas.find((p) => p.id === e.costura.a.pieza)!.nombre !== "Manga");
    expect(pinzas.length).toBe(3);
    for (const e of estados) {
      if (!e.analisis) continue;
      expect(Math.abs(e.analisis.largoA - e.analisis.largoB) - Math.abs(e.costura.embebido_mm)).toBeLessThan(2);
    }
    const costado = estados.find((e) => (e.costura.a.mas ?? []).length > 0 && lienzo.piezas.find((p) => p.id === e.costura.b.pieza)!.nombre === "Espalda");
    expect(costado).toBeDefined();
  });

  test("a medida: la cintura sale de la cintura de la persona", async () => {
    const medidas = { pecho: 100, cintura: 70, cadera: 104, espalda: 41 };
    const { lienzo, notas } = await armarSegunPlan({ ...descripcionInicial(), prenda: "vestido" }, TALLE, "prueba", "2026-12-14", medidas);
    const holgura = contornoDeCintura(lienzo) - medidas.cintura * 10;
    expect(holgura).toBeGreaterThan(0);
    expect(holgura).toBeLessThan(80);
    expect(notas[0]).toMatch(/tus medidas/);
    // la falda se dibuja con la misma cintura que el torso: no hace falta embeber
    const conLaFalda = estadoDeCosturas(lienzo).filter((e) => lienzo.piezas.find((p) => p.id === e.costura.b.pieza)!.nombre === "Falda");
    expect(conLaFalda.length).toBe(2);
    expect(conLaFalda.every((e) => e.costura.embebido_mm === 0)).toBe(true);
  });

  test("a medida, otra cintura da otro molde", async () => {
    const d: Descripcion = { ...descripcionInicial(), prenda: "top", mangas: "sin" };
    const angosta = await armarSegunPlan(d, TALLE, "prueba", "2026-12-14", { pecho: 96, cintura: 66 });
    const ancha = await armarSegunPlan(d, TALLE, "prueba", "2026-12-14", { pecho: 96, cintura: 86 });
    const diferencia = contornoDeCintura(ancha.lienzo) - contornoDeCintura(angosta.lienzo);
    expect(diferencia).toBeGreaterThan(150);
    expect(diferencia).toBeLessThan(250);
  });

  test("todas las combinaciones se arman, por talle y a medida", async () => {
    const opciones: Partial<Record<keyof Descripcion, string[]>> = {
      prenda: ["top", "vestido", "falda"], entalle: ["ajustado", "suelto"], hombros: ["cubiertos", "descubiertos"],
      mangas: ["sin", "cortas", "largas"], largo: ["cadera", "cintura"],
    };
    let casos: Descripcion[] = [descripcionInicial()];
    for (const [clave, valores] of Object.entries(opciones)) casos = casos.flatMap((d) => valores!.map((v) => ({ ...d, [clave]: v })));
    for (const d of casos) {
      for (const medidas of [undefined, { pecho: 92, cintura: 74, cadera: 100 }]) {
        const r = await armarSegunPlan(d, TALLE, "prueba", "2026-12-14", medidas).catch((e: Error) => { throw new Error(`${JSON.stringify(d)} ${medidas ? "a medida" : ""}: ${e.message}`); });
        expect(r.lienzo.piezas.length).toBeGreaterThan(0);
      }
    }
  }, 120_000);
});
