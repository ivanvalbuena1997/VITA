/* V.I.T.A. — buzón de entrada (sin pantalla: se prueba con node).
   Claude escribe filas en la hoja «V.I.T.A. buzón» de Drive; V.I.T.A. las lee,
   las valida y te las enseña para que aceptes o descartes cada una. Nada se
   guarda sin tu aceptación y nada se sustituye sin decirlo.

   Columnas: A id · B escrito (ISO) · C tipo · D datos (JSON) · E nota · F estado · G detalle
   Tipos y datos:
   - pesaje:  { fecha, peso?, grasaPct?, musculoKg? }
   - medidas: { fecha, medidas: { cintura: 80, brazoD: 34.5, … } }  (cm)
   - comida:  { fecha, comida: desayuno|almuerzo|comida|merienda|cena, modo?: "anadir"|"sustituir",
                items: [ { id, g } | { libre: true, nombre, kcal, prot?, hid?, gra?, fib? } ] }
   - menu:    { nombre, comidas: { desayuno: [items], … } }
   - alimento: { nombre, super?, unidad?: "g"|"ml", kcal, prot, hid, gra, fib?, precio? (€/kg o €/L), factor? }
               producto nuevo del catálogo; valores por 100 g o 100 ml
   - plato:   { nombre, raciones?, pesoFinal?, aceiteId?, ingredientes: [ { id, g, frito? } | { buzon, g, frito? } ] }
               plato nuevo del catálogo. { buzon: "<id de fila>" } enlaza un alimento nuevo de este mismo
               buzón: el plato espera a que se guarde ese alimento (al guardarlo queda con buzonId = id de fila). */

import { COMIDAS, SUPERS } from "./model.js";
import * as A from "./actividad-calc.js";
import * as K from "./comida-calc.js";

export const CABECERA = ["id", "escrito", "tipo", "datos (JSON)", "nota", "estado", "detalle"];
export const TIPOS = { pesaje: "Pesaje", medidas: "Medidas", comida: "Comida del diario", menu: "Menú", alimento: "Alimento nuevo", plato: "Plato nuevo" };
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const n = v => { const x = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : null; };
const r1 = v => Math.round(v * 10) / 10;
const f1 = v => r1(v).toLocaleString("es-ES", { maximumFractionDigits: 1 });
const nombreComida = k => (COMIDAS.find(m => m.k === k) || {}).n || k;

/* Filas de la hoja (sin la cabecera) → entradas. fila = número de fila en la hoja (2, 3, …) */
export function leerFilas(valores) {
  return (valores || []).map((v, i) => ({ fila: i + 2, id: String(v[0] ?? "").trim(), escrito: String(v[1] ?? ""), tipo: String(v[2] ?? "").trim().toLowerCase(),
    datosTxt: String(v[3] ?? ""), nota: String(v[4] ?? ""), estado: String(v[5] ?? "").trim(), detalle: String(v[6] ?? "") }))
    .filter(e => e.tipo || e.datosTxt);
}
export const pendientes = entradas => entradas.filter(e => !e.estado);

/* Valida una entrada frente a los datos actuales (S.buzon = entradas pendientes del buzón,
   para los platos que usan un alimento nuevo de la misma tanda). Devuelve
   { ok, error?, espera?, titulo, lineas[], avisos[], cambios } — «cambios» es lo que se guardará;
   «espera» = nombres de alimentos del buzón que hay que guardar antes (el plato aún no se puede). */
export function validar(e, S) {
  const base = { titulo: TIPOS[e.tipo] || `Tipo «${e.tipo}»`, lineas: [], avisos: [] };
  const mal = error => ({ ...base, ok: false, error });
  let d;
  try { d = JSON.parse(e.datosTxt); } catch { return mal("Los datos no son un JSON válido."); }
  if (!d || typeof d !== "object") return mal("Faltan los datos.");
  if (!TIPOS[e.tipo]) return mal("Tipo desconocido (válidos: pesaje, medidas, comida, menu, alimento, plato).");
  if (e.tipo === "alimento") return validarAlimento(d, S, base, mal, e);
  if (e.tipo === "plato") return validarPlato(d, S, base, mal, e);

  if (e.tipo === "pesaje" || e.tipo === "medidas" || e.tipo === "comida") {
    if (!FECHA.test(d.fecha || "")) return mal("Falta la fecha (AAAA-MM-DD).");
    if (S.hoy && d.fecha > S.hoy) return mal("La fecha es futura.");
    base.titulo += ` · ${d.fecha}`;
  }
  const dia = S.dias.find(x => x.fecha === d.fecha) || {};

  if (e.tipo === "pesaje") {
    const campos = {};
    const lim = { peso: [30, 250], grasaPct: A.LIMITES_COMPOSICION.grasaPct, musculoKg: A.LIMITES_COMPOSICION.musculoKg };
    const nom = { peso: "Peso", grasaPct: "Grasa", musculoKg: "Masa muscular" }, u = { peso: "kg", grasaPct: "%", musculoKg: "kg" };
    for (const k of ["peso", "grasaPct", "musculoKg"]) {
      if (d[k] == null) continue;
      const v = n(d[k]); if (v == null || v < lim[k][0] || v > lim[k][1]) return mal(`${nom[k]} fuera de rango (${lim[k][0]}–${lim[k][1]} ${u[k]}).`);
      campos[k] = r1(v);
      base.lineas.push(`${nom[k]}: ${f1(v)} ${u[k]}${dia[k] ? ` (ahora ${f1(dia[k])} — se sustituye)` : ""}`);
      if (dia[k] && dia[k] !== campos[k]) base.avisos.push(`Sustituye ${nom[k].toLowerCase()} ${f1(dia[k])} → ${f1(v)}.`);
    }
    if (!Object.keys(campos).length) return mal("No trae peso, grasa ni masa muscular.");
    const peso = campos.peso || dia.peso;
    if (campos.musculoKg && peso && campos.musculoKg >= peso) return mal("La masa muscular no puede ser mayor que el peso.");
    return { ...base, ok: true, cambios: { col: "dias", id: d.fecha, campos: { fecha: d.fecha, ...campos } } };
  }

  if (e.tipo === "medidas") {
    const m = d.medidas; if (!m || typeof m !== "object") return mal("Faltan las medidas.");
    const nuevo = { ...(dia.medidas || {}) };
    for (const [c, val] of Object.entries(m)) {
      const def = A.medidaDe(c); if (!def) return mal(`Medida desconocida «${c}».`);
      const v = n(val); if (v == null || v < def.rango[0] || v > def.rango[1]) return mal(`${def.n}: fuera de rango (${def.rango[0]}–${def.rango[1]} cm).`);
      const lado = def.par ? (c.endsWith("D") ? " derecho" : " izquierdo") : "";
      base.lineas.push(`${def.n}${lado}: ${f1(v)} cm${nuevo[c] ? ` (ahora ${f1(nuevo[c])} — se sustituye)` : ""}`);
      nuevo[c] = r1(v);
    }
    if (!Object.keys(m).length) return mal("No trae ninguna medida.");
    return { ...base, ok: true, cambios: { col: "dias", id: d.fecha, campos: { fecha: d.fecha, medidas: nuevo } } };
  }

  // items de comida (diario o menú)
  const mapa = K.porId(S.alimentos);
  const items = (lista, donde) => {
    if (!Array.isArray(lista) || !lista.length) return { error: `${donde}: sin alimentos.` };
    const out = [];
    for (const it of lista) {
      if (it && it.libre) {
        const kcal = n(it.kcal); if (kcal == null || kcal < 0 || kcal > 5000) return { error: `${donde}: «${it.nombre || "comida fuera"}» necesita kcal (0–5000).` };
        const x = { libre: true, nombre: String(it.nombre || "Comida fuera").slice(0, 60), kcal };
        ["prot", "hid", "gra", "fib"].forEach(k => { const v = n(it[k]); x[k] = v != null && v >= 0 ? v : 0; });
        x.precio = 0; out.push(x); continue;
      }
      const a = it && mapa[it.id];
      if (!a) return { error: `${donde}: el alimento «${it && it.id}» no existe.` };
      if (a.archivado) return { error: `${donde}: «${a.nombre}» está borrado del catálogo.` };
      const g = n(it.g); if (g == null || g <= 0 || g > 5000) return { error: `${donde}: cantidad no válida para «${a.nombre}».` };
      out.push({ id: a.id, g: Math.round(g) });
    }
    return { items: out };
  };
  const desc = l => l.map(it => it.libre ? `${it.nombre} (fuera, ${Math.round(it.kcal)} kcal)` : `${mapa[it.id].nombre} ${it.g} ${K.unidad(mapa[it.id])}${K.factorDe(mapa[it.id]) ? " crudo" : ""}`).join(", ");
  const tot = comidas => K.totalComidas(comidas, mapa);

  if (e.tipo === "comida") {
    if (!COMIDAS.some(m => m.k === d.comida)) return mal(`Comida no válida (${COMIDAS.map(m => m.k).join(", ")}).`);
    const modo = d.modo === "sustituir" ? "sustituir" : "anadir";
    const r = items(d.items, nombreComida(d.comida)); if (r.error) return mal(r.error);
    const di = S.diario.find(x => x.fecha === d.fecha);
    const comidas = Object.fromEntries(COMIDAS.map(m => [m.k, ((di && di.comidas && di.comidas[m.k]) || []).map(x => ({ ...x }))]));
    const antes = comidas[d.comida].length;
    comidas[d.comida] = modo === "sustituir" ? r.items : [...comidas[d.comida], ...r.items];
    const t = tot({ [d.comida]: r.items });
    base.titulo += ` · ${nombreComida(d.comida)}`;
    base.lineas.push(desc(r.items), `${Math.round(t.kcal)} kcal · P ${f1(t.prot)} · H ${f1(t.hid)} · G ${f1(t.gra)} g`);
    if (antes) base.avisos.push(modo === "sustituir" ? `Sustituye los ${antes} alimentos que ya hay en ${nombreComida(d.comida).toLowerCase()}.` : `Se añade a los ${antes} alimentos que ya hay en ${nombreComida(d.comida).toLowerCase()}.`);
    return { ...base, ok: true, cambios: { col: "diario", id: d.fecha, doc: { fecha: d.fecha, origen: (di && di.origen) || null, comidas } } };
  }

  // menu
  const nombre = String(d.nombre || "").trim().slice(0, 60); if (!nombre) return mal("El menú necesita nombre.");
  if (!d.comidas || typeof d.comidas !== "object") return mal("Faltan las comidas del menú.");
  const comidas = Object.fromEntries(COMIDAS.map(m => [m.k, []]));
  let alguno = false;
  for (const [k, lista] of Object.entries(d.comidas)) {
    if (!COMIDAS.some(m => m.k === k)) return mal(`Comida no válida «${k}».`);
    if (!lista || !lista.length) continue;
    const r = items(lista, nombreComida(k)); if (r.error) return mal(r.error);
    comidas[k] = r.items; alguno = true;
    base.lineas.push(`${nombreComida(k)}: ${desc(r.items)}`);
  }
  if (!alguno) return mal("El menú no tiene alimentos.");
  const t = tot(comidas);
  base.titulo += ` · «${nombre}»`;
  base.lineas.push(`Total: ${Math.round(t.kcal)} kcal · P ${f1(t.prot)} · H ${f1(t.hid)} · G ${f1(t.gra)} g`);
  if (S.menus.some(m => m.nombre.trim().toLowerCase() === nombre.toLowerCase())) base.avisos.push("Ya tienes un menú con ese nombre: se creará otro aparte.");
  return { ...base, ok: true, cambios: { col: "menus", nuevo: true, doc: { nombre, comidas } } };
}

/* Producto nuevo para el catálogo (Comida → Alimentos) */
function validarAlimento(d, S, base, mal, e = {}) {
  const nombre = String(d.nombre || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!nombre) return mal("El alimento necesita nombre.");
  const unidad = d.unidad === "ml" ? "ml" : "g", u100 = `100 ${unidad}`;
  const sup = SUPERS.includes(d.super) ? d.super : "generico";
  const v = {};
  for (const k of ["kcal", "prot", "hid", "gra", "fib"]) {
    const x = d[k] == null && k === "fib" ? 0 : n(d[k]);
    if (x == null) return mal(`Falta ${k === "kcal" ? "las kcal" : k} por ${u100}.`);
    if (x < 0 || (k === "kcal" ? x > 900 : x > 100)) return mal(`Valor imposible: ${k} = ${x} por ${u100}.`);
    v[k] = r1(x);
  }
  if (v.prot + v.hid + v.gra > 100.5) return mal(`Proteína + hidratos + grasas suman más de 100 g por ${u100}.`);
  const precio = d.precio == null ? 0 : n(d.precio);
  if (precio == null || precio < 0 || precio > 500) return mal("Precio no válido (€/kg o €/L).");
  const factor = d.factor == null ? 0 : n(d.factor);
  if (factor == null || factor < 0 || factor > 5) return mal("Factor de cocción no válido (0 = no se cocina; p. ej. arroz ≈ 2,5–3).");
  base.titulo += ` · «${nombre}»`;
  base.lineas.push(`Por ${u100}: ${Math.round(v.kcal)} kcal · P ${f1(v.prot)} · H ${f1(v.hid)} · G ${f1(v.gra)} · fibra ${f1(v.fib)} g`);
  base.lineas.push(`Súper: ${sup}${precio ? ` · ${f1(precio)} €/${unidad === "ml" ? "L" : "kg"}` : " · sin precio"}${factor ? ` · factor de cocción ${f1(factor)} (gramos en crudo)` : ""}`);
  const calc = K.kcalDeMacros(v);
  if (v.kcal > 0 && calc > 0 && Math.abs(calc - v.kcal) > Math.max(15, v.kcal * 0.12)) base.avisos.push(`De los macros salen unas ${Math.round(calc)} kcal, no ${Math.round(v.kcal)}: revisa la etiqueta.`);
  const par = K.parecidos(nombre, S.alimentos, null);
  if (par.length) base.avisos.push(`Ya tienes «${par[0].nombre}»: se creará otro aparte.`);
  return { ...base, ok: true, cambios: { col: "alimentos", nuevo: true, doc: { tipo: "basico", nombre, super: sup, unidad, precio, factor, ...v, ...(e.id ? { buzonId: e.id } : {}) } } };
}

/* Plato nuevo para el catálogo. Ingredientes del catálogo ({ id }) o alimentos nuevos de
   este buzón ({ buzon: id de su fila }). Los valores por 100 g se calculan como en la app. */
const MAX_INGREDIENTES = 40;
function validarPlato(d, S, base, mal, e = {}) {
  const nombre = String(d.nombre || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!nombre) return mal("El plato necesita nombre.");
  const lista = d.ingredientes;
  if (!Array.isArray(lista) || !lista.length) return mal("El plato no tiene ingredientes.");
  if (lista.length > MAX_INGREDIENTES) return mal(`Demasiados ingredientes (máximo ${MAX_INGREDIENTES}).`);
  const mapa = K.porId(S.alimentos), temporales = [], espera = [], ingredientes = [], desc = [];
  for (const it of lista) {
    if (!it || typeof it !== "object") return mal("Hay un ingrediente vacío.");
    let a;
    if (it.buzon != null) {
      const ref = String(it.buzon).trim();
      a = S.alimentos.find(x => x.buzonId === ref && !x.archivado);
      if (!a) {   // aún en el buzón: se usa su versión validada para calcular y el plato espera
        const pend = (S.buzon || []).find(x => x.id === ref && x.tipo === "alimento" && !x.estado);
        const v = pend && validar(pend, { ...S, buzon: [] });
        if (!v || !v.ok) return mal(`El ingrediente «${ref}» no es un alimento nuevo válido de este buzón (¿se descartó o tiene un error?).`);
        a = temporales.find(x => x.id === "buzon:" + ref) || { id: "buzon:" + ref, ...v.cambios.doc };
        if (!temporales.includes(a)) { temporales.push(a); espera.push(a.nombre); }
      }
    } else {
      a = mapa[it.id];
      if (!a) return mal(`El ingrediente «${it.id}» no existe en el catálogo.`);
      if (a.archivado) return mal(`«${a.nombre}» está borrado del catálogo.`);
    }
    const g = n(it.g); if (g == null || g <= 0 || g > 10000) return mal(`Cantidad no válida para «${a.nombre}» (1–10 000 ${K.unidad(a)}).`);
    const frito = it.frito == null ? 0 : n(it.frito);
    if (frito == null || frito < 0 || frito > 30) return mal(`«${a.nombre}»: % de aceite absorbido no válido (0–30; frito ≈ 8, rebozado ≈ 15).`);
    ingredientes.push({ id: a.id, g: r1(g), ...(frito > 0 ? { frito: r1(frito) } : {}) });
    desc.push(`${temporales.includes(a) ? "(nuevo) " : a.num ? `#${a.num} ` : ""}${a.nombre} ${f1(g)} ${K.unidad(a)}${K.factorDe(a) ? " crudo" : ""}${frito > 0 ? ` (frito, ${f1(frito)} %)` : ""}`);
  }
  const raciones = d.raciones == null ? 1 : n(d.raciones);
  if (raciones == null || raciones < 1 || raciones > 50 || !Number.isInteger(raciones)) return mal("Raciones no válidas (número entero de 1 a 50).");
  const pesoFinal = d.pesoFinal == null ? 0 : n(d.pesoFinal);
  if (pesoFinal == null || (pesoFinal !== 0 && (pesoFinal < 10 || pesoFinal > 30000))) return mal("Peso final no válido (0 = estimarlo; si no, 10–30 000 g).");
  let aceiteId = null;
  if (d.aceiteId != null && d.aceiteId !== "") {
    const ac = mapa[d.aceiteId];
    if (!ac || ac.archivado || K.esPlato(ac)) return mal(`El aceite «${d.aceiteId}» no es un producto del catálogo.`);
    aceiteId = ac.id;
  }
  const plato = { tipo: "plato", nombre, ingredientes, pesoFinal: Math.round(pesoFinal), raciones, ...(aceiteId && ingredientes.some(i => i.frito) ? { aceiteId } : {}) };
  const todos = [...S.alimentos, ...temporales], mp = K.porId(todos);
  const r = K.calcularPlato(plato, mp, todos), val = K.valoresPlato(plato, mp, todos);
  if (!(r.peso > 0)) return mal("No sale peso del plato: revisa los gramos.");
  const t100 = K.escalar(r.total, 100 / r.peso), tr = K.escalar(r.total, 1 / raciones);
  base.titulo += ` · «${nombre}»`;
  base.lineas.push(`Ingredientes: ${desc.join(", ")}`);
  base.lineas.push(`Por 100 g: ${Math.round(t100.kcal)} kcal · P ${f1(t100.prot)} · H ${f1(t100.hid)} · G ${f1(t100.gra)} · fibra ${f1(t100.fib)} g`);
  base.lineas.push(`Por ración (${Math.round(r.peso / raciones)} g): ${Math.round(tr.kcal)} kcal · P ${f1(tr.prot)} · H ${f1(tr.hid)} · G ${f1(tr.gra)} g`);
  base.lineas.push(`Plato entero: ${Math.round(r.peso)} g ${pesoFinal ? "(pesado)" : "(estimado)"} · ${raciones} ${raciones === 1 ? "ración" : "raciones"}${r.aceiteG > 0 && r.aceite ? ` · aceite absorbido ≈ ${Math.round(r.aceiteG)} g de ${r.aceite.nombre}` : ""}`);
  if (!pesoFinal) base.avisos.push(`Peso del plato hecho estimado (${Math.round(r.crudo)} g en crudo → ${Math.round(r.peso)} g con los factores de cocción). Si lo pesas ya hecho, pon el peso en la app: los valores por 100 g serán más exactos.`);
  const par = K.parecidos(nombre, S.alimentos.filter(K.esPlato), null);   // solo otros platos
  if (par.length) base.avisos.push(`Ya tienes el plato «${par[0].nombre}»: se creará otro aparte.`);
  if (espera.length) return { ...base, ok: false, espera, error: `Antes hay que guardar ${espera.map(x => `«${x}»`).join(", ")} (alimento nuevo de este buzón).` };
  return { ...base, ok: true, cambios: { col: "alimentos", nuevo: true, doc: { ...plato, ...val, ...(e.id ? { buzonId: e.id } : {}) } } };
}
