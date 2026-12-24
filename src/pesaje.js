// Lotes de la app Pesaje (Android). Cada celular sube a Firestore
// `pesajes_lotes/{dispositivo_fecha_n}` un documento por lote con cabecera
// (fundo, producto, fecha, dispositivo, equipo, usuario, ts…) y `filas` con las
// mismas claves compactas del detalle (datos.js) más l (letra), t (tara) y
// g (grupo de cuadrilla).
//
// La web los importa como si fueran un archivo del SGA: se combinan por
// número de registro (i). En config/pesaje se anota qué lotes (y con qué ts)
// ya se importaron, para no procesarlos de nuevo.
import { collection, query, where, getDocs, doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase.js';
import { col, CULTIVO, FUNDO } from './cultivo.js';
import { variedadDesdeProyecto, parteDeBin } from './parser.js';

export const COLECCION = 'pesajes_lotes';
const refRegistro = () => doc(db, col('config'), 'pesaje');

const consulta = () => query(collection(db, COLECCION), where('fundo', '==', FUNDO.id), where('producto', '==', CULTIVO.id));

/** Avisa cada vez que un celular sube o cambia un lote de este fundo y cultivo (y una vez al empezar). */
export const escucharLotes = (cb) => onSnapshot(consulta(), () => cb(), (err) => console.error('Pesaje en vivo:', err));

/** Lotes del fundo y cultivo actuales, con su estado: pendiente, cambiado o importado. */
export async function leerLotes() {
  const [snap, reg] = await Promise.all([getDocs(consulta()), getDoc(refRegistro())]);
  const importados = reg.data()?.lotes || {};
  return snap.docs.map((d) => {
    const l = { id: d.id, ...d.data() };
    l.tsSeg = l.ts?.seconds ?? 0;
    const previo = importados[l.id];
    // Un lote eliminado en la web no vuelve a entrar solo, aunque el celular lo reenvíe.
    l.estado = !previo ? 'pendiente' : previo.eliminado ? 'eliminado' : previo.ts !== l.tsSeg ? 'cambiado' : 'importado';
    l.importadoEn = previo?.en || null;
    return l;
  }).sort((a, b) => b.fecha.localeCompare(a.fecha) || a.id.localeCompare(b.id, 'es', { numeric: true }));
}

/** Filas de un lote → registros con la misma forma que los del SGA. */
// En bins (manzanas, uvas) la parte del trabajador se toma del peso, igual que en el SGA.
const cantidadDe = (x) => (CULTIVO.kgBin && Number(x.w) > 0 ? parteDeBin(Number(x.w), CULTIVO.kgBin) : Number(x.q) || 0);
export const aRegistros = (lote) => (lote.filas || []).map((x) => ({
  id: x.i,
  fecha: lote.fecha,
  hora: x.h || '',
  proyecto: x.p || '',
  variedad: x.p ? variedadDesdeProyecto(x.p) : (x.v || ''),
  cuartel: x.c || '',
  rut: x.r || '',
  cosechero: x.n || '',
  digitador: x.d || '',
  formato: x.f || '',
  cantidad: cantidadDe(x),
  pesoNeto: Number(x.w) || 0,
  empleador: x.e || '',
  letra: x.l ?? null,
  tara: x.t ?? null,
  grupo: x.g ?? null,
  origen: 'pesaje',
}));

/** Anota los lotes como importados (con su ts, para detectar si el celular los vuelve a subir). */
export function marcarImportados(lotes) {
  const lotesReg = {};
  for (const l of lotes) lotesReg[l.id] = { ts: l.tsSeg, filas: (l.filas || []).length, en: Date.now(), eliminado: false };
  return setDoc(refRegistro(), { lotes: lotesReg }, { merge: true });
}

/** Anota un lote como eliminado: sus registros se quitaron del día y no se reimporta solo. */
export function marcarEliminado(lote) {
  return setDoc(refRegistro(), { lotes: { [lote.id]: { ts: lote.tsSeg, filas: (lote.filas || []).length, en: Date.now(), eliminado: true } } }, { merge: true });
}
