// Ajustes sobre los datos de la planilla del SGA (solo fundos con sección Trabajadores).
// La planilla nunca se modifica; al leer los días se aplica, en este orden de prioridad:
//   planilla  <  contratista de la pulsera (app Enrolamiento, desde su fecha)  <  corrección manual
// Las correcciones se hacen en Trabajadores y se guardan en la colección `correcciones`:
//   por trabajador {claveOrigen, cambios | eliminar} o por contratista {tipo:'contratista', contratistaOrigen, cambios | eliminar}.
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from './firebase.js';
import { FUNDO } from './cultivo.js';
import { SIN_ASIGNAR } from './calculo.js';

export const ACTIVO = Boolean(FUNDO.trabajadores);
export const COL_CORRECCIONES = `${FUNDO.prefijo}correcciones`;
export const COL_ENROLAMIENTOS = `${FUNDO.prefijo}enrolamientos`;
const sumar = (a, b) => Math.round(((a || 0) + b) * 1e6) / 1e6;

export const cuerpoDe = (rut) => String(rut || '').split('-')[0].replace(/\D/g, '').replace(/^0+/, '');

/** Identidad de un trabajador: por RUT; sin RUT, por nombre; sin RUT ni nombre, por contratista. */
export const claveDe = (f) => f.rut || (f.trabajador !== SIN_ASIGNAR ? `nombre:${f.trabajador}` : `sindatos:${f.contratista}`);

/** Dígito verificador del RUT. */
export function dvDe(cuerpo) {
  let suma = 0;
  let factor = 2;
  for (const c of String(cuerpo).split('').reverse()) {
    suma += Number(c) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}

/** "12.345.678-5" / "123456785" → { texto: "12345678-5", valido, esperado } o null si está incompleto. */
export function leerRut(texto) {
  const limpio = String(texto || '').toUpperCase().replace(/[^0-9K]/g, '');
  if (limpio.length < 7) return null;
  const cuerpo = limpio.slice(0, -1).replace(/^0+/, '');
  if (!/^\d{6,8}$/.test(cuerpo)) return null;
  const dv = limpio.slice(-1);
  return { texto: `${cuerpo}-${dv}`, cuerpo, valido: dvDe(cuerpo) === dv, esperado: dvDe(cuerpo) };
}

/**
 * Correcciones y pulseras de un fundo. Cada fundo tiene las suyas (prefijo de colección);
 * el Resumen general crea una instancia por fundo.
 */
export function crearAjustes(fundo) {
  const activo = Boolean(fundo.trabajadores);
  const colCorrecciones = `${fundo.prefijo}correcciones`;
  const colEnrolamientos = `${fundo.prefijo}enrolamientos`;
  // ---------- Datos en vivo ----------
  let correcciones = [];          // en orden de creación
  let ingresos = [];              // grabaciones de pulsera, más recientes primero
  let pulseras = new Map();       // cuerpo → grabaciones en orden cronológico
  const oyentes = new Set();
  let promesa = null;

  const horaDe = (i) => `${i.fecha} ${i.hora || ''}`;

  /** Empieza a escuchar correcciones y pulseras; resuelve con la primera lectura de ambas. */
  function iniciarAjustes() {
    if (!activo) return Promise.resolve();
    if (promesa) return promesa;
    promesa = new Promise((resolve) => {
      let pendientes = 2;
      const escuchar = (nombre, alLeer) => {
        let primera = true;
        const listo = () => {
          if (primera) { primera = false; if (--pendientes === 0) resolve(); } else oyentes.forEach((cb) => cb());
        };
        onSnapshot(collection(db, nombre), (snap) => { alLeer(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); listo(); },
          (err) => { console.error(`No se pudo leer ${nombre}`, err); listo(); });
      };
      escuchar(colCorrecciones, (docs) => {
        correcciones = docs.sort((a, b) => String(a.creado).localeCompare(String(b.creado)));
      });
      escuchar(colEnrolamientos, (docs) => {
        ingresos = docs.filter((i) => i.fecha && i.rut).sort((a, b) => horaDe(b).localeCompare(horaDe(a)));
        pulseras = new Map();
        for (const i of [...ingresos].reverse()) {
          if (!i.empleador) continue;
          const c = i.cuerpo || cuerpoDe(i.rut);
          (pulseras.get(c) || pulseras.set(c, []).get(c)).push(i);
        }
      });
    });
    return promesa;
  }

  /** Avisa cuando cambian las correcciones o las pulseras (después de la primera lectura). */
  const alCambiarAjustes = (cb) => oyentes.add(cb);
  const ingresosActuales = () => ingresos;
  const correccionesActuales = () => correcciones;

  // ---------- Aplicación ----------

  /** Identidad ajustada de una fila {contratista, trabajador, rut} en una fecha. */
  function ajustarFila(fila, fecha) {
    const r = { contratista: fila.contratista, trabajador: fila.trabajador, rut: fila.rut || '' };
    let manual = false;
    let editado = false;
    let eliminado = false;
    const vigente = (c) => !((c.desde && fecha < c.desde) || (c.hasta && fecha > c.hasta));
    for (const c of correcciones) {
      if (c.tipo === 'contratista' || !vigente(c)) continue;
      if (claveDe(r) !== c.claveOrigen) continue;
      if (c.eliminar) { eliminado = true; editado = true; continue; }
      const k = c.cambios || {};
      if (k.rut) r.rut = k.rut;
      if (k.nombre) r.trabajador = k.nombre;
      if (k.contratista) { r.contratista = k.contratista; manual = true; }
      editado = true;
    }
    let porPulsera = false;
    if (!manual && r.rut) {
      let ultima = null;
      for (const i of pulseras.get(cuerpoDe(r.rut)) || []) if (i.fecha <= fecha) ultima = i;
      if (ultima) { r.contratista = ultima.empleador; porPulsera = true; }
    }
    // Cambios por contratista (renombrar o eliminar), sobre el contratista ya ajustado.
    for (const c of correcciones) {
      if (c.tipo !== 'contratista' || !vigente(c) || r.contratista !== c.contratistaOrigen) continue;
      if (c.eliminar) eliminado = true;
      else if (c.cambios?.contratista) r.contratista = c.cambios.contratista;
      editado = true;
    }
    return { ...r, editado, porPulsera, eliminado };
  }

  /** Resumen de un día con los ajustes aplicados; junta las filas que quedan con la misma identidad. */
  function ajustarResumen(resumen, fecha) {
    if (!activo || (!correcciones.length && !pulseras.size)) return resumen;
    const mapa = new Map();
    for (const f of resumen || []) {
      const a = ajustarFila(f, fecha);
      if (a.eliminado) continue;
      const k = `${a.contratista}|${a.trabajador}|${a.rut}`;
      let fila = mapa.get(k);
      if (!fila) {
        fila = { contratista: a.contratista, trabajador: a.trabajador, rut: a.rut, totes: {}, origenes: [], editado: false, porPulsera: false };
        mapa.set(k, fila);
      }
      for (const [v, valor] of Object.entries(f.totes || {})) {
        const porHora = typeof valor === 'number' ? { '0000': valor } : valor || {};
        const destino = (fila.totes[v] ||= {});
        for (const [h, n] of Object.entries(porHora)) destino[h] = sumar(destino[h], n);
      }
      if ('envases' in f) fila.envases = (fila.envases || 0) + (f.envases || 0);
      fila.origenes.push({ contratista: f.contratista, trabajador: f.trabajador, rut: f.rut || '' });
      fila.editado ||= a.editado;
      fila.porPulsera ||= a.porPulsera;
    }
    return [...mapa.values()];
  }

  /** Entregas (detalle) con la identidad ajustada; conserva los datos originales de la planilla. */
  function ajustarEntregas(lista, fecha) {
    if (!activo || !Array.isArray(lista) || (!correcciones.length && !pulseras.size)) return lista;
    return lista.flatMap((e) => {
      const a = ajustarFila({ contratista: e.empleador || SIN_ASIGNAR, trabajador: e.cosechero || SIN_ASIGNAR, rut: e.rut || '' }, fecha);
      if (a.eliminado) return [];
      return [{
        ...e,
        empleador: a.contratista === SIN_ASIGNAR ? '' : a.contratista,
        cosechero: a.trabajador === SIN_ASIGNAR ? '' : a.trabajador,
        rut: a.rut,
        planilla: { empleador: e.empleador, cosechero: e.cosechero, rut: e.rut },
      }];
    });
  }

  return {
    activo, iniciarAjustes, alCambiarAjustes, ingresosActuales, correccionesActuales, ajustarFila, ajustarResumen, ajustarEntregas,
  };
}

export const ajustesDe = (() => {
  const cache = {};
  return (fundo) => (cache[fundo.id] ||= crearAjustes(fundo));
})();

// Instancia del fundo de la página actual.
const actual = ajustesDe(FUNDO);
export const {
  iniciarAjustes, alCambiarAjustes, ingresosActuales, correccionesActuales, ajustarFila, ajustarResumen, ajustarEntregas,
} = actual;
