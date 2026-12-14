// Dibujar a medida: las piezas se generan con las medidas de la persona, no con un talle de la tabla.
//
// FreeSewing dibuja cada molde a partir de medidas del cuerpo; los talles de Patternpedia son
// solo las medidas de unas personas de referencia. Acá se parte de la persona de referencia más
// parecida y se reemplazan las medidas que la persona cargó en Mi espacio. Lo que no cargó
// (cuello, distancia entre pechos, bíceps…) sale de la referencia, y se dice cuál fue.

import { fragmentoDeFreeSewing, type CorteFS, type Fragmento, type ParteFS } from "../nucleo";
import { cargarFragmento, disenoDe, etiquetaDeTalle, talles, type PiezaDeArchivo } from "./patternpedia";

/** Las medidas de Mi espacio, en cm. */
export type MedidasCm = Partial<Record<"pecho" | "cintura" | "cadera" | "espalda" | "brazo" | "hombros", number>>;

type Patron = {
  draft(): Patron;
  getConfig(): { measurements: string[]; optionalMeasurements?: string[] };
  parts: Record<string, ParteFS>[];
  setStores: { cutlist: Record<string, CorteFS>; logs: { error: unknown[] } }[];
};
type Clase = new (o: object) => Patron;

// solo los diseños que usa el plan; cada uno se carga recién cuando se lo pide
const CLASES: Record<string, () => Promise<Clase>> = {
  bella: async () => (await import("@freesewing/bella")).Bella,
  sandy: async () => (await import("@freesewing/sandy")).Sandy,
  penelope: async () => (await import("@freesewing/penelope")).Penelope,
  teagan: async () => (await import("@freesewing/teagan")).Teagan,
  brian: async () => (await import("@freesewing/brian")).Brian,
};
export const disenosAMedida = Object.keys(CLASES);

const MARGEN = 10; // mm: el margen con el que se genera, para medir el de cada borde

/** Cuáles medidas alcanzan para dibujar a medida: sin pecho y cintura no tiene sentido. */
export const alcanzanParaAMedida = (m: MedidasCm) => (m.pecho ?? 0) > 0 && (m.cintura ?? 0) > 0;

export interface MedidasArmadas {
  medidas: Record<string, number>;
  /** El talle de referencia del que salen las medidas que la persona no cargó. */
  referencia: string;
  /** Las medidas de la persona que se usaron, para contarlo. */
  usadas: string[];
}

/** Las medidas para FreeSewing, en mm: las de la persona y, para el resto, las de la referencia. */
export async function armarMedidas(m: MedidasCm, grupo: "con_busto" | "recto"): Promise<MedidasArmadas> {
  if (!alcanzanParaAMedida(m)) throw new Error("Para dibujar a medida hacen falta al menos el pecho y la cintura.");
  const modelos = (await import("@freesewing/models")) as Record<string, Record<string, number>>;
  const referencia = talles.filter((t) => t.grupo === grupo)
    .reduce((a, b) => (Math.abs(b.pecho_cm - m.pecho!) < Math.abs(a.pecho_cm - m.pecho!) ? b : a)).id;
  const r = modelos[referencia], x = { ...r };
  const usadas: string[] = [];
  const mm = (cm: number) => Math.round(cm * 10);
  if (m.pecho) {
    // el contorno alto y el bajo busto se corren lo mismo que el pecho: la forma del busto se mantiene
    const d = mm(m.pecho) - r.chest;
    x.chest = mm(m.pecho); x.highBust = r.highBust + d; x.underbust = r.underbust + d;
    usadas.push("pecho");
  }
  if (m.cintura) { x.waist = mm(m.cintura); x.waistBack = Math.round(r.waistBack * x.waist / r.waist); usadas.push("cintura"); }
  if (m.cadera) {
    // la cadera que se mide es la parte más ancha: en FreeSewing, el asiento
    const d = mm(m.cadera) - r.seat;
    x.seat = mm(m.cadera); x.hips = r.hips + d; x.seatBack = Math.round(r.seatBack * x.seat / r.seat);
    usadas.push("cadera");
  }
  if (m.espalda) {
    const d = mm(m.espalda) - r.hpsToWaistBack;
    x.hpsToWaistBack = mm(m.espalda); x.hpsToWaistFront = r.hpsToWaistFront + d;
    usadas.push("largo de espalda");
  }
  if (m.hombros) { x.shoulderToShoulder = mm(m.hombros); usadas.push("ancho de hombros"); }
  if (m.brazo) { x.shoulderToWrist = mm(m.brazo); usadas.push("largo de brazo"); }
  return { medidas: x, referencia, usadas };
}

export interface PiezaAMedida { archivo: PiezaDeArchivo; fragmento: Fragmento }

/** Genera las piezas de un diseño con estas medidas, convertidas como las de Patternpedia. */
export async function piezasAMedida(diseno: string, a: MedidasArmadas, fecha: string, ajuste: { medidas?: Record<string, number>; opciones?: Record<string, unknown> } = {}): Promise<PiezaAMedida[]> {
  const clase = CLASES[diseno], d = disenoDe(diseno);
  if (!clase || !d) throw new Error(`Todavía no se puede dibujar a medida «${diseno}».`);
  const Diseno = await clase();
  const todas = { ...a.medidas, ...ajuste.medidas };
  const patron = new Diseno({ measurements: todas, sa: MARGEN, complete: true, ...(ajuste.opciones ? { options: ajuste.opciones } : {}) }).draft();
  if (patron.setStores[0].logs.error.length) throw new Error(`FreeSewing no pudo dibujar «${d.nombre}» con estas medidas. Revisalas en Mi espacio.`);
  const pedidas = [...patron.getConfig().measurements, ...(patron.getConfig().optionalMeasurements ?? [])];
  const medidas = Object.fromEntries(pedidas.filter((k) => typeof todas[k] === "number").map((k) => [k, todas[k]]));
  const salida: PiezaAMedida[] = [];
  for (const archivo of d.piezas) {
    const clave = Object.keys(patron.parts[0]).find((k) => k.split(".").pop() === archivo.parte);
    if (!clave) throw new Error(`FreeSewing no generó la pieza «${archivo.nombre}» de ${d.nombre}.`);
    // la fuente y la autoría son las de la misma pieza en Patternpedia: es el mismo molde
    const delArchivo = await cargarFragmento(archivo);
    const fuente = (delArchivo.origen as unknown as { fuente: { id: string; version: string; licencia: string; url: string; aviso: string } }).fuente;
    const r = await fragmentoDeFreeSewing({
      parte: patron.parts[0][clave], corte: patron.setStores[0].cutlist?.[clave], nombreParte: archivo.parte,
      nombre: `${delArchivo.nombre} · a medida`, id: `${delArchivo.id}-am`.slice(0, 36),
      fuente: { ...fuente, autor: (delArchivo.autoria as { autor: string }).autor },
      talleBase: "a_medida", medidas, fecha, ...(ajuste.opciones ? { opciones: ajuste.opciones } : {}),
    });
    salida.push({ archivo, fragmento: r.fragmento });
  }
  return salida;
}

/** Cómo contar de dónde salieron las medidas. */
export const describirMedidas = (a: MedidasArmadas) =>
  `Dibujado con tus medidas de Mi espacio (${a.usadas.join(", ")}). Las demás, como el cuello o la distancia entre pechos, salen de la persona de referencia de ${etiquetaDeTalle(a.referencia)}.`;
