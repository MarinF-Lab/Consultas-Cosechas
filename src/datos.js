// Acceso a Firestore.
//
// Estructura (en arándanos, cada colección lleva el prefijo "arandanos_"):
//   config/general  { variedades: [{nombre, tarifa, tarifaHorario, tarifaFestivo, cuarteles[]}],  (tarifas iniciales)
//                     cambiosTarifa: [{desde, variedad|"Todas", tarifa, tarifaHorario, tarifaFestivo}],  (null = sin cambio)
//                     horario: {desde: "HH:MM"}, feriados: ["YYYY-MM-DD"], pisos: {"YYYY-MM-DD": monto} }
//   dias/{YYYY-MM-DD}          { fecha, archivos[], registros, totes, lotes, cargadoEn, resumen: [...] }
//   dias/{fecha}/lotes/{000}   { filas: [...] }  detalle en bloques de 500 filas
//   cargas/{YYYY-MM-DD}        metadatos livianos del día (para listar sin leer el resumen)
//
// Al cargar, los registros se COMBINAN por número de registro (#):
// los nuevos se agregan, los existentes con cambios se actualizan.
import {
  doc, getDoc, setDoc, getDocs, collection, query, where, orderBy, limit,
  documentId, writeBatch, serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase.js';
import { resumirDia, calcularStats } from './calculo.js';
import { col, CULTIVO, FUNDO } from './cultivo.js';
import { ajustesDe } from './ajustes.js';

const TAM_LOTE = 500;
const MAX_OPS_BATCH = 450;
const refConfig = doc(db, col('config'), 'general');
const refConfigDe = (cultivo, fundo = FUNDO) => doc(db, col('config', cultivo, fundo), 'general');
const idLote = (n) => String(n).padStart(3, '0');

// Feriados de Chile en la temporada 2026-2027 (editables en Configuración).
const FERIADOS_INICIALES = ['2026-12-08', '2026-12-25', '2027-01-01', '2027-03-26', '2027-03-27'];

export async function leerConfig(cultivo = CULTIVO, fundo = FUNDO) {
  const snap = await getDoc(refConfigDe(cultivo, fundo));
  const data = snap.exists() ? snap.data() : {};
  return {
    variedades: data.variedades || [],
    horario: data.horario || { desde: '' },
    feriados: data.feriados || FERIADOS_INICIALES,
    pisos: data.pisos || {},
    cambiosTarifa: data.cambiosTarifa || [],
  };
}

export async function guardarConfig(config) {
  await setDoc(refConfig, {
    variedades: config.variedades,
    horario: config.horario,
    feriados: config.feriados,
    pisos: config.pisos,
    cambiosTarifa: config.cambiosTarifa || [],
    actualizadoEn: serverTimestamp(),
  });
}

/** Actualiza solo la lista de variedades (sin tocar feriados, pisos ni horario). */
export async function guardarVariedades(variedades) {
  await setDoc(refConfig, { variedades, actualizadoEn: serverTimestamp() }, { merge: true });
}

// Fila compacta para el detalle (Firestore no admite arreglos anidados).
// Los registros de la app Pesaje traen además letra (l), tara (t) y grupo de
// cuadrilla (g); se guardan solo si vienen (Firestore no acepta undefined).
const EXTRAS = [['l', 'letra'], ['t', 'tara'], ['g', 'grupo'], ['o', 'origen']];
const compactar = (r) => {
  const x = {
    i: r.id, h: r.hora, p: r.proyecto, v: r.variedad, c: r.cuartel, r: r.rut,
    n: r.cosechero, d: r.digitador, f: r.formato, q: r.cantidad, w: r.pesoNeto, e: r.empleador,
  };
  for (const [k, campo] of EXTRAS) if (r[campo] != null) x[k] = r[campo];
  return x;
};
const expandir = (fecha, x) => {
  const r = {
    id: x.i, fecha, hora: x.h, proyecto: x.p, variedad: x.v, cuartel: x.c, rut: x.r,
    cosechero: x.n, digitador: x.d, formato: x.f, cantidad: x.q, pesoNeto: x.w, empleador: x.e,
  };
  for (const [k, campo] of EXTRAS) if (x[k] != null) r[campo] = x[k];
  return r;
};
export const claveRegistro = (r) => r.id || `${r.fecha}|${r.hora}|${r.rut}|${r.cuartel}|${r.variedad}`;

/** Origen de un registro: 'pesaje' (app Pesaje) o 'sga' (archivo del SGA). */
export const origenDe = (r) => r.origen || (/^[0-9a-f]{8}-\d+$/i.test(String(r.id || '')) ? 'pesaje' : 'sga');
const esArchivoPesaje = (a) => /^Pesaje /.test(a);

/** Registros, cantidad y kilos por origen. Solo se guarda el origen que tiene registros. */
function resumirOrigenes(todos) {
  const o = {};
  for (const r of todos) {
    const x = (o[origenDe(r)] ||= { registros: 0, cantidad: 0, kg: 0 });
    x.registros++;
    x.cantidad += r.cantidad || 0;
    x.kg += r.pesoNeto || 0;
  }
  for (const x of Object.values(o)) { x.cantidad = Math.round(x.cantidad * 1000) / 1000; x.kg = Math.round(x.kg * 100) / 100; }
  return o;
}

/** Escribe el día completo (resumen, metadatos y detalle) a partir de todos sus registros. */
async function escribirDia(fecha, todos, archivos, lotesPrevios = 0) {
  todos = [...todos].sort((a, b) => a.hora.localeCompare(b.hora) || String(a.id).localeCompare(String(b.id)));
  const lotes = [];
  for (let i = 0; i < todos.length; i += TAM_LOTE) lotes.push(todos.slice(i, i + TAM_LOTE).map(compactar));
  const resumen = resumirDia(todos);
  const metaDia = {
    fecha,
    archivos,
    registros: todos.length,
    totes: todos.reduce((s, r) => s + r.cantidad, 0),
    kg: Math.round(todos.reduce((s, r) => s + (r.pesoNeto || 0), 0) * 100) / 100,
    trabajadores: resumen.length,
    lotes: lotes.length,
    origenes: resumirOrigenes(todos),
    cargadoEn: serverTimestamp(),
  };
  const batch = writeBatch(db);
  batch.set(doc(db, col('dias'), fecha), { ...metaDia, resumen });
  batch.set(doc(db, col('cargas'), fecha), { ...metaDia, stats: calcularStats(todos) });
  lotes.forEach((filas, n) => batch.set(doc(db, col('dias'), fecha, 'lotes', idLote(n)), { filas }));
  for (let n = lotes.length; n < lotesPrevios; n++) batch.delete(doc(db, col('dias'), fecha, 'lotes', idLote(n)));
  await batch.commit();
}

export async function leerDetalle(fecha, cultivo = CULTIVO, fundo = FUNDO) {
  const snap = await getDocs(collection(db, col('dias', cultivo, fundo), fecha, 'lotes'));
  return snap.docs.flatMap((d) => d.data().filas.map((x) => expandir(fecha, x)));
}

/**
 * Combina los registros nuevos con los ya guardados para el día.
 * @returns {{ nuevos:number, actualizados:number, sinCambios:number, total:number }}
 */
export async function guardarDia(fecha, registros, nombreArchivo) {
  const refDia = doc(db, col('dias'), fecha);
  const anterior = await getDoc(refDia);
  const meta = anterior.exists() ? anterior.data() : null;

  const mapa = new Map();
  if (meta) for (const r of await leerDetalle(fecha)) mapa.set(claveRegistro(r), r);

  let nuevos = 0;
  let actualizados = 0;
  let sinCambios = 0;
  for (const r of registros) {
    const clave = claveRegistro(r);
    const previo = mapa.get(clave);
    if (!previo) nuevos++;
    else if (JSON.stringify(compactar(previo)) !== JSON.stringify(compactar(r))) actualizados++;
    else sinCambios++;
    mapa.set(clave, r);
  }

  const todos = [...mapa.values()];
  const archivos = [...new Set([...(meta?.archivos || (meta?.archivo ? [meta.archivo] : [])), nombreArchivo])];
  await escribirDia(fecha, todos, archivos, meta?.lotes || 0);

  return { nuevos, actualizados, sinCambios, total: todos.length };
}

// ---------- Revisión de días con SGA y Pesaje ----------
// Cada cambio guarda las versiones previas de los registros quitados o
// modificados en revisiones/{id} (+ filas/{000} en bloques), para deshacerlo.
const refRevisiones = () => collection(db, col('revisiones'));

/** Registros y archivos de un día. */
export async function leerDia(fecha) {
  const snap = await getDoc(doc(db, col('dias'), fecha));
  if (!snap.exists()) return null;
  return { meta: snap.data(), registros: await leerDetalle(fecha) };
}

async function guardarPrevios(id, previos) {
  const bloques = [];
  for (let i = 0; i < previos.length; i += TAM_LOTE) bloques.push(previos.slice(i, i + TAM_LOTE).map(compactar));
  for (let i = 0; i < bloques.length; i += MAX_OPS_BATCH) {
    const batch = writeBatch(db);
    bloques.slice(i, i + MAX_OPS_BATCH).forEach((filas, k) => batch.set(doc(refRevisiones(), id, 'filas', idLote(i + k)), { filas }));
    await batch.commit();
  }
}

/** Archivos que siguen teniendo registros en el día (los de Pesaje solo si quedan registros de Pesaje). */
function archivosVigentes(archivos, todos) {
  const hay = new Set(todos.map(origenDe));
  return archivos.filter((a) => (esArchivoPesaje(a) ? hay.has('pesaje') : hay.has('sga')));
}

/**
 * Quita registros y/o cambia cantidad y kilos de otros, y anota la revisión.
 * @param {{ quitar?: string[], cambiar?: {clave:string, cantidad:number, pesoNeto:number}[] }} cambios
 */
export async function modificarDia(fecha, { quitar = [], cambiar = [] }, descripcion) {
  const dia = await leerDia(fecha);
  if (!dia) throw new Error('El día ya no existe.');
  const sacar = new Set(quitar);
  const porClave = new Map(cambiar.map((c) => [c.clave, c]));
  const previos = [];
  const todos = [];
  for (const r of dia.registros) {
    const k = claveRegistro(r);
    if (sacar.has(k)) { previos.push(r); continue; }
    const c = porClave.get(k);
    if (c && (c.cantidad !== r.cantidad || c.pesoNeto !== r.pesoNeto)) {
      previos.push(r);
      todos.push({ ...r, cantidad: c.cantidad, pesoNeto: c.pesoNeto });
    } else todos.push(r);
  }
  if (!previos.length) return null;
  const archivos = dia.meta.archivos || [];
  const ref = doc(refRevisiones());
  await guardarPrevios(ref.id, previos);
  await setDoc(ref, {
    fecha, descripcion, creado: new Date().toISOString(), deshecho: false,
    quitados: quitar.length, cambiados: previos.length - quitar.length, previos: previos.length, archivos,
  });
  if (todos.length) await escribirDia(fecha, todos, archivosVigentes(archivos, todos), dia.meta.lotes || 0);
  else await eliminarDias([fecha]);
  return { id: ref.id, quitados: quitar.length, cambiados: previos.length - quitar.length };
}

/** Revisiones de un día (más recientes primero). */
export async function listarRevisiones(fecha) {
  const snap = await getDocs(query(refRevisiones(), where('fecha', '==', fecha)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.creado.localeCompare(a.creado));
}

/** Devuelve al día los registros como estaban antes de la revisión. */
export async function deshacerRevision(id) {
  const ref = doc(refRevisiones(), id);
  const rev = (await getDoc(ref)).data();
  if (!rev || rev.deshecho) throw new Error('La revisión ya se deshizo.');
  const filas = (await getDocs(collection(db, col('revisiones'), id, 'filas'))).docs
    .sort((a, b) => a.id.localeCompare(b.id)).flatMap((d) => d.data().filas.map((x) => expandir(rev.fecha, x)));
  const dia = await leerDia(rev.fecha);
  const mapa = new Map((dia?.registros || []).map((r) => [claveRegistro(r), r]));
  for (const r of filas) mapa.set(claveRegistro(r), r);
  const todos = [...mapa.values()];
  const archivos = [...new Set([...(dia?.meta.archivos || []), ...(rev.archivos || [])])];
  await escribirDia(rev.fecha, todos, archivosVigentes(archivos, todos), dia?.meta.lotes || 0);
  await setDoc(ref, { deshecho: true, deshechoEn: new Date().toISOString() }, { merge: true });
}

/** Elimina uno o varios días completos (resumen + detalle). */
export async function eliminarDias(fechas) {
  const ops = [];
  for (const fecha of fechas) {
    const snap = await getDoc(doc(db, col('dias'), fecha));
    if (!snap.exists()) continue;
    for (let n = 0; n < (snap.data().lotes || 0); n++) ops.push(doc(db, col('dias'), fecha, 'lotes', idLote(n)));
    ops.push(doc(db, col('dias'), fecha));
  }
  for (const fecha of fechas) ops.push(doc(db, col('cargas'), fecha));
  for (let i = 0; i < ops.length; i += MAX_OPS_BATCH) {
    const batch = writeBatch(db);
    ops.slice(i, i + MAX_OPS_BATCH).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  return fechas.length;
}

/** Fechas cargadas, opcionalmente dentro de un rango. */
export async function fechasCargadas(desde, hasta, cultivo = CULTIVO) {
  const filtros = [];
  if (desde) filtros.push(where('fecha', '>=', desde));
  if (hasta) filtros.push(where('fecha', '<=', hasta));
  const snap = await getDocs(query(collection(db, col('cargas', cultivo)), ...filtros));
  return snap.docs.map((d) => d.id);
}

/**
 * Días cargados entre dos fechas (inclusive), con su resumen.
 * `resumen` trae aplicadas las correcciones de Trabajadores y el contratista de las pulseras;
 * `resumenPlanilla` es el original del SGA.
 */
export async function leerDias(desde, hasta, cultivo = CULTIVO, fundo = FUNDO) {
  const { iniciarAjustes, ajustarResumen } = ajustesDe(fundo);
  const q = query(
    collection(db, col('dias', cultivo, fundo)),
    where(documentId(), '>=', desde),
    where(documentId(), '<=', hasta),
  );
  const [snap] = await Promise.all([getDocs(q), iniciarAjustes()]);
  return snap.docs.map((d) => {
    const dia = d.data();
    return { ...dia, resumenPlanilla: dia.resumen, resumen: ajustarResumen(dia.resumen, dia.fecha) };
  }).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/**
 * Datos del dashboard: metadatos + estadísticas de los días en el rango.
 * Si un día se cargó con una versión anterior (sin stats o sin el resumen por
 * cuartel), se calculan desde el detalle y se guardan para la próxima vez.
 */
export async function leerStats(desde, hasta, fundo = FUNDO) {
  const filtros = [];
  if (desde) filtros.push(where('fecha', '>=', desde));
  if (hasta) filtros.push(where('fecha', '<=', hasta));
  const snap = await getDocs(query(collection(db, col('cargas', CULTIVO, fundo)), ...filtros));
  const dias = snap.docs.map((d) => d.data());
  for (const d of dias.filter((x) => !x.stats?.cuar)) {
    d.stats = calcularStats(await leerDetalle(d.fecha, CULTIVO, fundo));
    await setDoc(doc(db, col('cargas', CULTIVO, fundo), d.fecha), { stats: d.stats }, { merge: true });
  }
  return dias.sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Últimos días cargados (metadatos livianos, sin resumen). */
export async function listarCargas(max = 120) {
  const q = query(collection(db, col('cargas')), orderBy('fecha', 'desc'), limit(max));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data());
}
