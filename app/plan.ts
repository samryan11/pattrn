// El plan automático: a partir de una descripción de la prenda, PATTRN elige las piezas de
// Patternpedia, las corta, quita lo que sobra y las cose. Usa las mismas operaciones que el
// lienzo: lo que arma se puede seguir corrigiendo a mano.
//
// Quién arma la descripción es otro tema: hoy son unas preguntas; más adelante puede ser una
// IA que mire la imagen y las conteste. El plan no cambia.

import { aplanar, enTalle, esPiernaDePinza, largoDeBorde, nuevaVersion, tramoDeBorde, type Fragmento } from "../nucleo";
import { armarMedidas, describirMedidas, piezasAMedida, type MedidasArmadas, type MedidasCm, type PiezaAMedida } from "./a-medida";
import { cajaDe, coser, cortarPieza, editarBorde, piezaDe, ponerFragmento, quitarPieza, traerPieza, type Lienzo, type PiezaL } from "./lienzo";
import { cargarFragmento, disenoDe, etiquetaDeTalle, talles, type PiezaDeArchivo } from "./patternpedia";

export interface Descripcion {
  prenda: "top" | "vestido" | "falda";
  /** Entallada: base con pinzas de busto y de cintura. Suelta: base recta, sin pinzas. */
  entalle: "ajustado" | "suelto";
  hombros: "cubiertos" | "descubiertos";
  mangas: "sin" | "cortas" | "largas";
  largo: "cadera" | "cintura";
  falda: "circular" | "tubo";
}

export const descripcionInicial = (): Descripcion => ({ prenda: "top", entalle: "ajustado", hombros: "cubiertos", mangas: "cortas", largo: "cadera", falda: "circular" });

/** Las preguntas, con sus respuestas posibles, y cuándo corresponde hacer cada una. */
export const PREGUNTAS: { clave: keyof Descripcion; pregunta: string; opciones: [string, string][]; siempreQue: (d: Descripcion) => boolean }[] = [
  { clave: "prenda", pregunta: "¿Qué querés hacer?", opciones: [["top", "Una prenda de arriba"], ["vestido", "Un vestido"], ["falda", "Una falda"]], siempreQue: () => true },
  { clave: "entalle", pregunta: "¿Cómo queda en el cuerpo?", opciones: [["ajustado", "Entallada, con pinzas"], ["suelto", "Suelta, sin pinzas"]], siempreQue: (d) => d.prenda !== "falda" },
  { clave: "hombros", pregunta: "¿Cómo van los hombros?", opciones: [["cubiertos", "Cubiertos"], ["descubiertos", "Descubiertos"]], siempreQue: (d) => d.prenda !== "falda" },
  { clave: "mangas", pregunta: "¿Lleva mangas?", opciones: [["sin", "Sin mangas"], ["cortas", "Cortas"], ["largas", "Largas"]], siempreQue: (d) => d.prenda !== "falda" },
  { clave: "largo", pregunta: "¿Hasta dónde llega?", opciones: [["cadera", "Hasta la cadera"], ["cintura", "Hasta la cintura"]], siempreQue: (d) => d.prenda === "top" && d.entalle === "suelto" },
  { clave: "falda", pregunta: "¿Cómo es la falda?", opciones: [["circular", "Con vuelo (circular)"], ["tubo", "Recta (tubo)"]], siempreQue: (d) => d.prenda === "falda" },
];

const SEPARACION = 5; // mm por debajo de la axila: el corte tiene que sacar toda la sisa

const pieza = (diseno: string, parte: string): PiezaDeArchivo => {
  const p = disenoDe(diseno)?.piezas.find((x) => x.parte === parte);
  if (!p) throw new Error(`Patternpedia no tiene ${diseno}/${parte}`);
  return p;
};
const nombreDe = (diseno: string) => disenoDe(diseno)!.nombre;
const bordePor = (f: Fragmento, etiqueta: string) => f.bordes.filter((b) => b.etiqueta === etiqueta);
const yDe = (f: Fragmento, vertice: string) => f.vertices[vertice][1];

/** Altura de la axila: el vértice donde el lateral se encuentra con la sisa. */
function alturaDeAxila(f: Fragmento): number {
  const laterales = bordePor(f, "lateral"), sisas = bordePor(f, "sisa");
  if (!laterales.length || !sisas.length) throw new Error(`«${f.nombre}» no tiene lateral y sisa reconocibles.`);
  // con pinza de busto el costado tiene dos tramos: vale el que llega a la sisa
  const comun = laterales.flatMap((b) => [b.de, b.a]).find((v) => sisas.some((s) => s.de === v || s.a === v));
  if (!comun) throw new Error(`En «${f.nombre}» el lateral no toca la sisa.`);
  // en una base entallada la curva de la sisa baja un poco más que la axila: vale el punto más bajo
  const masBaja = Math.min(...sisas.flatMap((b) => aplanar(tramoDeBorde(f, b)).map((q) => q[1])));
  return Math.min(yDe(f, comun), masBaja);
}

/** Punto más alto del hombro: de ahí se mide el largo hasta la cintura. */
const alturaDeHombro = (f: Fragmento) => Math.max(...bordePor(f, "hombro").flatMap((b) => [yDe(f, b.de), yDe(f, b.a)]));

/** Altura del brazo donde termina la copa de la manga. */
function alturaDeCopa(f: Fragmento): number {
  const costuras = bordePor(f, "costura_manga");
  if (!costuras.length) throw new Error(`«${f.nombre}» no tiene costura de manga reconocible.`);
  return Math.max(...costuras.flatMap((b) => [yDe(f, b.de), yDe(f, b.a)]));
}

/** Corta la pieza con una horizontal a la altura dada (en coordenadas de la pieza) y devuelve [arriba, abajo]. */
async function cortarEnAltura(l: Lienzo, p: PiezaL, y: number, autor: string, fecha: string): Promise<[PiezaL, PiezaL]> {
  const r = await cortarPieza(l, p.id, [p.x - 5000, p.y - y], [p.x + 5000, p.y - y], autor, fecha);
  const arriba = r.nuevas.find((x) => x.nombre.endsWith("arriba"))!, abajo = r.nuevas.find((x) => x.nombre.endsWith("abajo"))!;
  return [arriba, abajo];
}

const bordeDelCorte = (p: PiezaL) => {
  const b = bordePor(p.fragmento, "linea_diseno");
  return b[b.length - 1]; // si se cortó dos veces, el último es el de este corte
};

/** Pone las piezas en fila, apoyadas en la misma base. */
export function acomodar(l: Lienzo) {
  let x = 0;
  for (const p of l.piezas) {
    const c = cajaDe(p);
    p.x += x - c.x0;
    p.y += -c.y1;
    x += c.x1 - c.x0 + 60;
  }
}

/** De dónde salen las piezas: del archivo en un talle, o dibujadas con las medidas de la persona. */
interface Origen {
  traer(l: Lienzo, diseno: string, parte: string): Promise<PiezaL>;
  /** La pieza tal como viene, para medir proporciones antes de cortar. */
  base(diseno: string, parte: string): Promise<Fragmento>;
  /** «en talle pecho 92 · con busto» o «a tu medida». */
  como: string;
}

function delArchivo(talle: string, fecha: string): Origen {
  return {
    traer: (l, diseno, parte) => traerPieza(l, pieza(diseno, parte), nombreDe(diseno), talle, fecha),
    base: (diseno, parte) => cargarFragmento(pieza(diseno, parte)),
    como: `en talle ${etiquetaDeTalle(talle)}`,
  };
}

function aMedida(a: MedidasArmadas, fecha: string): Origen {
  const hechas = new Map<string, Promise<PiezaAMedida[]>>();
  const buscar = async (diseno: string, parte: string) => {
    if (!hechas.has(diseno)) hechas.set(diseno, piezasAMedida(diseno, a, fecha));
    const x = (await hechas.get(diseno)!).find((p) => p.archivo.parte === parte);
    if (!x) throw new Error(`No se pudo dibujar a medida ${diseno}/${parte}.`);
    return x;
  };
  return {
    traer: async (l, diseno, parte) => { const x = await buscar(diseno, parte); return ponerFragmento(l, x.fragmento, x.archivo, nombreDe(diseno), "a medida"); },
    base: async (diseno, parte) => structuredClone((await buscar(diseno, parte)).fragmento),
    como: "a tu medida",
  };
}

/** Las piernas de pinza de una pieza, de a pares: cada par comparte la punta. */
function pinzasDe(f: Fragmento): [string, string][] {
  const piernas = f.bordes.filter(esPiernaDePinza), pares: [string, string][] = [];
  for (const b of piernas) {
    const otra = piernas.find((x) => x !== b && x.de === b.a);
    if (otra) pares.push([b.id, otra.id]);
  }
  return pares;
}

/** Cose cada pinza de la pieza: sus dos piernas, entre sí. */
function coserPinzas(l: Lienzo, p: PiezaL): number {
  const pares = pinzasDe(p.fragmento);
  for (const [a, b] of pares) coser(l, { pieza: p.id, borde: a }, { pieza: p.id, borde: b });
  return pares.length;
}

/**
 * Acorta las pinzas cuya punta pasa de la altura dada: la punta baja por el centro de la pinza
 * y las piernas quedan rectas. La boca de la pinza no cambia, así que la cintura tampoco.
 */
async function acortarPinzas(p: PiezaL, tope: number, fecha: string): Promise<number> {
  const largas = pinzasDe(p.fragmento).filter(([a]) => {
    const b = p.fragmento.bordes.find((x) => x.id === a)!;
    return yDe(p.fragmento, b.a) > tope;
  });
  if (!largas.length) return 0;
  p.fragmento = await nuevaVersion(p.fragmento, (f) => {
    for (const [a, b] of largas) {
      const pa = f.bordes.find((x) => x.id === a)!, pb = f.bordes.find((x) => x.id === b)!;
      const [x0, y0] = f.vertices[pa.de], [x1, y1] = f.vertices[pb.a], [xt, yt] = f.vertices[pa.a];
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, k = (tope - my) / (yt - my);
      f.vertices[pa.a] = [Math.round((mx + (xt - mx) * k) * 100) / 100, Math.round(tope * 100) / 100];
      for (const pierna of [pa, pb]) { delete pierna.curva; delete pierna.piquetes; }
    }
  }, fecha);
  return largas.length;
}

/** Un lado de costura con todos los bordes de esa etiqueta (por ejemplo, un costado partido por la pinza de busto). */
function ladoCon(p: PiezaL, etiqueta: string) {
  const [borde, ...mas] = bordePor(p.fragmento, etiqueta).map((b) => b.id);
  if (!borde) return null;
  return mas.length ? { pieza: p.id, borde, mas } : { pieza: p.id, borde };
}

/** Largo de un lado: la suma de sus bordes. */
const largoDeLado = (p: PiezaL, lado: { borde: string; mas?: string[] }) =>
  [lado.borde, ...(lado.mas ?? [])].reduce((t, b) => t + largoDeBorde(p.fragmento, b), 0);

/**
 * Arma el molde en un lienzo nuevo según la descripción. Devuelve el lienzo y lo que conviene
 * que la persona sepa: qué decidió el plan y qué quedó sin resolver. Con `medidas`, las piezas
 * se dibujan con esas medidas en lugar de traerse en el talle.
 */
export async function armarSegunPlan(d: Descripcion, talle: string, autor: string, fecha: string, medidas?: MedidasCm): Promise<{ lienzo: Lienzo; notas: string[] }> {
  const l: Lienzo = { piezas: [], costuras: [], contador: 0 };
  const notas: string[] = [];
  const renombrar = (p: PiezaL, nombre: string) => { p.nombre = nombre; p.fragmento.nombre = nombre; };
  const grupo = talles.find((t) => t.id === talle)?.grupo ?? "con_busto";
  const armadas = medidas ? await armarMedidas(medidas, d.prenda !== "falda" && d.entalle === "ajustado" ? "con_busto" : grupo) : null;
  const origen = armadas ? aMedida(armadas, fecha) : delArchivo(talle, fecha);
  if (armadas) notas.push(describirMedidas(armadas));

  if (d.prenda === "falda") {
    const diseno = d.falda === "circular" ? "sandy" : "penelope";
    for (const p of disenoDe(diseno)!.piezas) await origen.traer(l, diseno, p.parte);
    notas.push(`Falda ${d.falda === "circular" ? "circular" : "tubo"} completa, ${origen.como}.`);
    acomodar(l);
    return { lienzo: l, notas };
  }

  // ---- torso. Entallado: la base con pinzas de busto y de cintura, que ya termina en la cintura.
  // Suelto: la remera si las mangas son cortas; el torso con manga larga en los demás casos.
  const entallado = d.entalle === "ajustado";
  const torso = entallado ? "bella" : d.mangas === "cortas" ? "teagan" : "brian";
  const parteDelantera = entallado ? "frontSideDart" : "front";
  let delantera = await origen.traer(l, torso, parteDelantera);
  let espalda = await origen.traer(l, torso, "back");
  let manga = d.mangas === "sin" ? null : await origen.traer(l, torso, "sleeve");
  notas.push(`Torso tomado de «${nombreDe(torso)}», ${origen.como}.`);
  if (entallado) renombrar(delantera, "Delantera");
  if (entallado) notas.push("Base entallada: pinza de busto al costado y pinzas de cintura adelante y atrás. La espalda se corta dos veces y se cose por el centro, o lleva el cierre ahí.");

  // la cintura se ubica con la proporción del molde: del hombro a la cintura sobre el alto total
  const base = await origen.base(torso, parteDelantera);
  const medidasBase = (base.origen as { medidas?: Record<string, number> }).medidas ?? {};
  const proporcion = medidasBase.hpsToWaistBack ? (alturaDeHombro(base) - medidasBase.hpsToWaistBack) / alturaDeHombro(base) : null;
  const alturaDeCintura = (f: Fragmento) => {
    if (proporcion === null) throw new Error("No se puede ubicar la cintura en este torso.");
    return alturaDeHombro(f) * proporcion;
  };
  // se calcula antes de cortar: después del corte el hombro ya no está. La base entallada ya llega justo a la cintura.
  const cintura = { delantera: 0, espalda: 0 };
  const cortarEnCintura = !entallado && (d.prenda === "vestido" || d.largo === "cintura");
  if (cortarEnCintura) { cintura.delantera = alturaDeCintura(delantera.fragmento); cintura.espalda = alturaDeCintura(espalda.fragmento); }

  if (d.hombros === "descubiertos") {
    for (const cual of ["delantera", "espalda"] as const) {
      const p = cual === "delantera" ? delantera : espalda;
      const altura = alturaDeAxila(p.fragmento) - SEPARACION;
      // una pinza que sube más arriba del corte lo cruzaría: se acorta para que termine 3 cm antes
      if (await acortarPinzas(p, altura - 30, fecha)) notas.push(`La pinza de la ${cual} subía más arriba de la axila: se acortó para que termine 3 cm debajo del borde.`);
      const [arriba, abajo] = await cortarEnAltura(l, p, altura, autor, fecha);
      quitarPieza(l, arriba.id);
      await editarBorde(abajo, bordeDelCorte(abajo).id, { tipo: "dobladillo", margen_mm: 20 }, fecha);
      renombrar(abajo, cual === "delantera" ? "Delantera" : "Espalda");
      if (cual === "delantera") delantera = abajo; else espalda = abajo;
    }
    notas.push("Hombros descubiertos: delantera y espalda cortadas en recta justo debajo de la axila. El borde de arriba es un dobladillo de 2 cm.");
    notas.push("Sin breteles, la prenda se sostiene sola: conviene achicar 2 o 3 cm de contorno arriba y sumar ballenas o elástico. Eso todavía no lo hace PATTRN.");
    if (manga) {
      const [arriba, abajo] = await cortarEnAltura(l, manga, alturaDeCopa(manga.fragmento) - SEPARACION, autor, fecha);
      quitarPieza(l, arriba.id);
      await editarBorde(abajo, bordeDelCorte(abajo).id, { tipo: "dobladillo", margen_mm: 20 }, fecha);
      renombrar(abajo, "Manga");
      manga = abajo;
      notas.push("Las mangas quedan como tubos sueltos, sin copa: no están cosidas al torso. Unilas donde las quieras.");
    }
  }

  // la manga de la base entallada es larga: para manga corta se corta 10 cm debajo de la axila
  if (manga && entallado && d.mangas === "cortas") {
    const tope = d.hombros === "descubiertos" ? Math.max(...manga.fragmento.bordes.flatMap((b) => [yDe(manga!.fragmento, b.de), yDe(manga!.fragmento, b.a)])) : alturaDeCopa(manga.fragmento);
    const [arriba, abajo] = await cortarEnAltura(l, manga, tope - 100, autor, fecha);
    quitarPieza(l, abajo.id);
    await editarBorde(arriba, bordeDelCorte(arriba).id, { tipo: "dobladillo", margen_mm: 20 }, fecha);
    renombrar(arriba, "Manga");
    manga = arriba;
    notas.push("Manga corta: la manga de la base cortada 10 cm debajo de la axila, con dobladillo de 2 cm.");
  }

  if (cortarEnCintura) {
    for (const cual of ["delantera", "espalda"] as const) {
      const p = cual === "delantera" ? delantera : espalda;
      const [arriba, abajo] = await cortarEnAltura(l, p, cintura[cual], autor, fecha);
      quitarPieza(l, abajo.id);
      if (d.prenda === "top") await editarBorde(arriba, bordeDelCorte(arriba).id, { tipo: "dobladillo", margen_mm: 20 }, fecha);
      renombrar(arriba, cual === "delantera" ? "Delantera" : "Espalda");
      if (cual === "delantera") delantera = arriba; else espalda = arriba;
    }
    notas.push(d.prenda === "top"
      ? "Cortado en la cintura, con dobladillo de 2 cm."
      : "Torso cortado en la cintura, para unirlo a la falda. La altura de la cintura sale de la proporción del molde original: revisala contra tu cuerpo.");
  }
  if (entallado && d.prenda === "top") {
    for (const p of [delantera, espalda]) for (const b of bordePor(p.fragmento, "cintura")) await editarBorde(p, b.id, { tipo: "dobladillo", margen_mm: 20 }, fecha);
    notas.push("La base entallada termina en la cintura: ahí lleva dobladillo de 2 cm.");
  }

  // ---- costuras del torso
  const unir = (a: PiezaL, etiquetaA: string, b: PiezaL, etiquetaB: string) => {
    const la = ladoCon(a, etiquetaA), lb = ladoCon(b, etiquetaB);
    if (!la || !lb) return null;
    const c = coser(l, la, lb);
    return { c, dif: largoDeLado(a, la) - largoDeLado(b, lb) };
  };
  if (entallado) {
    const pinzas = coserPinzas(l, delantera) + coserPinzas(l, espalda);
    if (pinzas) notas.push(`${pinzas} pinzas cosidas: cada una une sus dos piernas.`);
  }
  unir(delantera, "lateral", espalda, "lateral");
  if (d.hombros === "cubiertos") {
    const hombro = unir(delantera, "hombro", espalda, "hombro");
    // la base entallada trae el hombro de la espalda unos milímetros más largo, a propósito: se embebe
    if (hombro && Math.abs(hombro.dif) > 1 && Math.abs(hombro.dif) <= 10) {
      hombro.c.embebido_mm = Math.round(hombro.dif * 100) / 100;
      notas.push(`El hombro de la espalda mide ${Math.round(Math.abs(hombro.dif))} mm más: se embebe al coser, como pide el molde original.`);
    }
  }
  if (manga) {
    const costuras = bordePor(manga.fragmento, "costura_manga");
    if (costuras.length >= 2) coser(l, { pieza: manga.id, borde: costuras[0].id }, { pieza: manga.id, borde: costuras[1].id });
  }
  if (manga && d.hombros === "cubiertos") notas.push("La manga va cosida a la sisa como en el molde original. Esa costura no está marcada en el lienzo: junta la sisa de dos piezas y todavía no se puede dibujar.");
  if (!manga && d.hombros === "cubiertos") notas.push("Sin mangas: las sisas conservan 1 cm de margen. Si las terminás con vivo o dobladillo, cambiá el borde.");

  // ---- falda del vestido: circular, con la cintura que coincide con la del torso
  if (d.prenda === "vestido") {
    // la cintura del torso: el borde del corte, o los tramos de cintura de la base entallada (sin las pinzas)
    const ladoCintura = (p: PiezaL) => entallado ? ladoCon(p, "cintura")! : { pieza: p.id, borde: bordeDelCorte(p).id };
    const lados = [ladoCintura(delantera), ladoCintura(espalda)];
    const cinturaTorso = [largoDeLado(delantera, lados[0]), largoDeLado(espalda, lados[1])];
    // la cintura de la falda son sus dos arcos más cortos: el que toca el doblez va con la delantera
    const arcos = (f: Fragmento) => {
      const curvos = f.bordes.filter((b) => b.curva).sort((x, y) => largoDeBorde(f, x.id) - largoDeBorde(f, y.id)).slice(0, 2);
      const doblez = f.bordes.find((b) => b.tipo === "doblez");
      const delDoblez = curvos.find((b) => doblez && [b.de, b.a].some((v) => v === doblez.de || v === doblez.a)) ?? curvos[0];
      return { frente: delDoblez, espalda: curvos.find((b) => b !== delDoblez)! };
    };
    let falda: PiezaL;
    let elegido = talle;
    if (armadas) {
      // la falda se dibuja con la cintura del torso, a la altura de la cintura (no entre cintura y cadera)
      const total = 2 * (cinturaTorso[0] + cinturaTorso[1]);
      const hecha = (await piezasAMedida("sandy", armadas, fecha, { medidas: { waist: Math.round(total) }, opciones: { waistbandPosition: 0 } }))
        .find((p) => p.archivo.parte === "skirt")!;
      falda = ponerFragmento(l, hecha.fragmento, hecha.archivo, nombreDe("sandy"), "a medida");
    } else {
      const archivo = pieza("sandy", "skirt"), semilla = await cargarFragmento(archivo);
      let mejor = { talle, desvio: Infinity };
      for (const t of talles) {
        let f: Fragmento;
        try { f = await enTalle(semilla, t.id); } catch { continue; }
        const a = arcos(f);
        const desvio = Math.abs(largoDeBorde(f, a.frente.id) - cinturaTorso[0]) + Math.abs(largoDeBorde(f, a.espalda.id) - cinturaTorso[1]);
        if (desvio < mejor.desvio) mejor = { talle: t.id, desvio };
      }
      elegido = mejor.talle;
      falda = await traerPieza(l, archivo, nombreDe("sandy"), elegido, fecha);
    }
    const a = arcos(falda.fragmento);
    const c1 = coser(l, lados[0], { pieza: falda.id, borde: a.frente.id });
    const c2 = coser(l, lados[1], { pieza: falda.id, borde: a.espalda.id });
    // una diferencia de hasta 1 cm por costura se embebe al coser: se declara, no se esconde
    const dif = [cinturaTorso[0] - largoDeBorde(falda.fragmento, a.frente.id), cinturaTorso[1] - largoDeBorde(falda.fragmento, a.espalda.id)];
    [c1, c2].forEach((c, i) => { if (Math.abs(dif[i]) > 1 && Math.abs(dif[i]) <= 10) c.embebido_mm = Math.round(dif[i] * 100) / 100; });
    notas.push(armadas ? "Falda circular dibujada con la misma cintura que el torso."
      : elegido === talle ? "Falda circular en el mismo talle que el torso."
      : `Falda circular traída en talle ${etiquetaDeTalle(elegido)}: es el que tiene la cintura más parecida a la del torso.`);
    if (dif.some((x) => Math.abs(x) > 10)) notas.push("La cintura de la falda y la del torso no coinciden del todo: mirá el panel de costuras.");
    else if (dif.some((x) => Math.abs(x) > 1)) notas.push("La pequeña diferencia de cintura quedó declarada como embebido.");
  }

  acomodar(l);
  if (piezaDe(l, delantera.id) === null) throw new Error("El plan perdió una pieza: no debería pasar.");
  return { lienzo: l, notas };
}
