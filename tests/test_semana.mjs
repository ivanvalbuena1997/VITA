/* Resumen semanal y exportación: node tests/test_semana.mjs gym.json fitcoock.json */
import fs from "node:fs";
import { importarCopias } from "../js/import.js";
import * as W from "../js/semana-calc.js";
const r = importarCopias({ gym: JSON.parse(fs.readFileSync(process.argv[2])), fit: JSON.parse(fs.readFileSync(process.argv[3])) });
r.ajustes.perfil.nacimiento = "1997-06-13"; r.ajustes.perfil.pesoReferencia = 64;
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log("FALLO:", m); } };
const R = W.resumenSemana("2026-10-05", r);
console.log(JSON.stringify({ entreno: { ...R.entreno, porGrupo: undefined }, comida: { ...R.comida, objetivo: undefined }, actividad: R.actividad, peso: R.peso }, null, 1).slice(0, 1800));
ok(Math.round(R.comida.kcal) === 2547, "kcal media 5-11 oct: " + R.comida.kcal);
const e = W.exportarSemana("2026-10-05", r, { version: "test" });
const json = JSON.stringify(e), txt = W.textoSemana(e);
console.log("JSON:", json.length, "caracteres · texto:", txt.length, "caracteres");
console.log(txt.slice(0, 2500));
ok(e.dias.length === 7, "7 días");
// Semana en curso: hoy cuenta para entreno pero no para las medias
const R2 = W.resumenSemana("2026-10-12", r, "2026-10-14");
ok(R2.completas.length === 2 && R2.comida.dias === 2, "hoy fuera de las medias: " + R2.comida.dias);
const e2 = W.exportarSemana("2026-10-12", r, { hoy: "2026-10-14" });
ok(e2.dias.length === 3 && e2.dias[2].en_curso === true, "día en curso marcado");
// Día libre (0.7.8): fuera de las medias según el motivo
{
  const A = await import("../js/actividad-calc.js");
  const base = W.resumenSemana("2026-10-05", r);
  const conDia = f => r.diario.find(d => d.fecha === f && Object.values(d.comidas || {}).some(l => l.length));
  const fecha = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"].find(conDia);
  const copia = (libre, extra = {}) => { const dias = r.dias.filter(d => d.fecha !== fecha); const d0 = r.dias.find(d => d.fecha === fecha) || { fecha };
    return { ...r, dias: [...dias, { ...d0, fecha, pasos: 2000, sueno: { min: 900 }, ...extra, libre }] }; };
  const ref = W.resumenSemana("2026-10-05", copia(undefined));
  const fu = W.resumenSemana("2026-10-05", copia("fuera")), en = W.resumenSemana("2026-10-05", copia("enfermo"));
  ok(fu.comida.dias === ref.comida.dias - 1 && en.comida.dias === ref.comida.dias - 1, `comida sin el día libre: ${ref.comida.dias} → ${fu.comida.dias}/${en.comida.dias}`);
  ok(fu.actividad.diasPasos === ref.actividad.diasPasos && en.actividad.diasPasos === ref.actividad.diasPasos - 1, "pasos: «fuera» cuenta, «enfermo» no");
  ok(fu.sueno.noches === ref.sueno.noches && en.sueno.noches === ref.sueno.noches - 1, "sueño: «fuera» cuenta, «enfermo» no");
  ok(fu.actividad.diasBalance <= ref.actividad.diasBalance && (ref.actividad.diasBalance === 0 || fu.actividad.diasBalance === ref.actividad.diasBalance - 1), `balance sin el día libre: ${ref.actividad.diasBalance} → ${fu.actividad.diasBalance}`);
  ok(fu.libres.length === 1 && fu.libres[0].motivo === "fuera" && base.libres.length === 0, "lista de días libres");
  const ex = W.exportarSemana("2026-10-05", copia("enfermo"), { version: "t" });
  ok(ex.dias.find(d => d.fecha === fecha).dia_libre === "enfermo" && ex.resumen.dias_libres.length === 1 && /DÍA LIBRE/.test(W.textoSemana(ex)), "exportación marca el día libre");
  ok(A.libreDia({ libre: "otro" }) === null && A.cuentaComida({ libre: "fuera" }) === false && A.cuentaActividad({ libre: "fuera" }) === true, "motivos");
  // calibración: un día libre deja de contar como día con comida
  const ctx = c => W.contexto(c).gctx;
  const c0 = A.calibracion("2026-10-11", ctx(copia(undefined))), c1 = A.calibracion("2026-10-11", ctx(copia("fuera")));
  ok(c1.diasComida === c0.diasComida - (r.diario.find(d => d.fecha === fecha) && c0.diasComida > 0 ? 1 : 0), `calibración sin el día libre: ${c0.diasComida} → ${c1.diasComida}`);
}
console.log(fallos ? `${fallos} FALLOS` : "TODO CORRECTO");
process.exit(fallos ? 1 : 0);
