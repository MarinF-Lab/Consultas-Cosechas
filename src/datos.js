// Acceso a Firestore.
//
// Estructura:
//   config/general            { variedades: [{nombre, tarifa, cuarteles[]}], pisos: {"YYYY-MM-DD": monto} }
//   dias/{YYYY-MM-DD}          { fecha, archivo, registros, lotes, cargadoEn, resumen: [...] }
//   dias/{fecha}/lotes/{000}   { filas: [...] }  detalle en bloques de 500 filas
import {
  doc, getDoc, setDoc, getDocs, collection, query, where, orderBy, limit,
  documentId, writeBatch, serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase.js';
import { resumirDia } from './calculo.js';

const TAM_LOTE = 500;
const refConfig = doc(db, 'config', 'general');

export async function leerConfig() {
  const snap = await getDoc(refConfig);
  const data = snap.exists() ? snap.data() : {};
  return { variedades: data.variedades || [], pisos: data.pisos || {} };
}

export async function guardarConfig(config) {
  await setDoc(refConfig, { variedades: config.variedades, pisos: config.pisos, actualizadoEn: serverTimestamp() });
}

// Fila compacta para el detalle (Firestore no admite arreglos anidados).
const compactar = (r) => ({
  i: r.id, h: r.hora, p: r.proyecto, v: r.variedad, c: r.cuartel, r: r.rut,
  n: r.cosechero, d: r.digitador, f: r.formato, q: r.cantidad, w: r.pesoNeto, e: r.empleador,
});

/**
 * Guarda (o reemplaza) un día completo: resumen + detalle en lotes.
 */
export async function guardarDia(fecha, registros, nombreArchivo) {
  const refDia = doc(db, 'dias', fecha);
  const anterior = await getDoc(refDia);
  const lotesPrevios = anterior.exists() ? anterior.data().lotes || 0 : 0;

  const lotes = [];
  for (let i = 0; i < registros.length; i += TAM_LOTE) {
    lotes.push(registros.slice(i, i + TAM_LOTE).map(compactar));
  }

  const batch = writeBatch(db);
  batch.set(refDia, {
    fecha,
    archivo: nombreArchivo,
    registros: registros.length,
    totes: registros.reduce((s, r) => s + r.cantidad, 0),
    lotes: lotes.length,
    cargadoEn: serverTimestamp(),
    resumen: resumirDia(registros),
  });
  lotes.forEach((filas, n) => {
    batch.set(doc(db, 'dias', fecha, 'lotes', String(n).padStart(3, '0')), { filas });
  });
  for (let n = lotes.length; n < lotesPrevios; n++) {
    batch.delete(doc(db, 'dias', fecha, 'lotes', String(n).padStart(3, '0')));
  }
  await batch.commit();
  return { reemplazado: anterior.exists() };
}

export async function eliminarDia(fecha) {
  const refDia = doc(db, 'dias', fecha);
  const snap = await getDoc(refDia);
  if (!snap.exists()) return;
  const batch = writeBatch(db);
  for (let n = 0; n < (snap.data().lotes || 0); n++) {
    batch.delete(doc(db, 'dias', fecha, 'lotes', String(n).padStart(3, '0')));
  }
  batch.delete(refDia);
  await batch.commit();
}

/** Días cargados entre dos fechas (inclusive), con su resumen. */
export async function leerDias(desde, hasta) {
  const q = query(
    collection(db, 'dias'),
    where(documentId(), '>=', desde),
    where(documentId(), '<=', hasta),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data()).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Últimos días cargados (sin el resumen, solo metadatos). */
export async function listarCargas(max = 60) {
  const q = query(collection(db, 'dias'), orderBy(documentId(), 'desc'), limit(max));
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const { resumen, ...meta } = d.data();
    return { ...meta, trabajadores: resumen?.length || 0 };
  });
}
