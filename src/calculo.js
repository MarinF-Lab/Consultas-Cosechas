// Agregación de registros y cálculo de pago.
// "totes" en este archivo = unidad de pago del cultivo (totes en cerezas, kilos en arándanos).
import { CULTIVO, redondear as redondearActual, redondearCon } from './cultivo.js';

let redondear = redondearActual;

export const SIN_ASIGNAR = '(Sin asignar)';
export const SIN_CUARTEL = '(Sin cuartel)';
export const TIPOS_TARIFA = ['normal', 'horario', 'festivo'];

const claveTrabajador = (f) => `${f.contratista}|${f.trabajador}|${f.rut}`;

/**
 * Agrupa los registros de UN día por contratista + trabajador.
 * totes = { variedad: { "HHMM": cantidad } } para poder aplicar la tarifa
 * por horario al consultar, aunque cambie la hora configurada.
 */
export function resumirDia(registros) {
  const mapa = new Map();
  for (const r of registros) {
    const fila0 = {
      contratista: r.empleador || SIN_ASIGNAR,
      trabajador: r.cosechero || SIN_ASIGNAR,
      rut: r.rut,
    };
    const clave = claveTrabajador(fila0);
    let fila = mapa.get(clave);
    if (!fila) {
      fila = { ...fila0, totes: {} };
      if (CULTIVO.envase) fila.envases = 0;
      mapa.set(clave, fila);
    }
    const hhmm = (r.hora || '00:00').slice(0, 5).replace(':', '');
    const porHora = (fila.totes[r.variedad] ||= {});
    porHora[hhmm] = redondear((porHora[hhmm] || 0) + (r[CULTIVO.campoPago] || 0));
    if (CULTIVO.envase) fila.envases += r.cantidad || 0;
  }
  return [...mapa.values()].sort(
    (a, b) => a.contratista.localeCompare(b.contratista) || a.trabajador.localeCompare(b.trabajador),
  );
}

export function agruparPorFecha(registros) {
  const porFecha = new Map();
  for (const r of registros) {
    if (!porFecha.has(r.fecha)) porFecha.set(r.fecha, []);
    porFecha.get(r.fecha).push(r);
  }
  return porFecha;
}

/** true si la fecha (YYYY-MM-DD) es domingo o está en la lista de feriados. */
export function esFestivo(fecha, config) {
  const domingo = new Date(`${fecha}T12:00:00`).getDay() === 0;
  return domingo || (config.feriados || []).includes(fecha);
}

/**
 * Tarifa de un tote según la regla:
 *   1. Domingo/feriado → tarifaFestivo (todo el día)
 *   2. Hora >= horario.desde → tarifaHorario
 *   3. Si no, tarifa normal.
 * Una tarifa especial vacía o 0 cae en la normal.
 */
export const TODAS = 'Todas';
const CAMPOS_TARIFA = ['tarifa', 'tarifaHorario', 'tarifaFestivo'];

/**
 * Tarifas vigentes de una variedad en una fecha.
 * Parte de la tarifa inicial (tabla de variedades) y aplica, en orden de fecha,
 * cada cambio con "desde" <= fecha que corresponda a esa variedad o a "Todas".
 * Un campo vacío (null) en un cambio mantiene el valor anterior.
 */
export function tarifasVigentes(variedad, fecha, config) {
  const t = Object.fromEntries(CAMPOS_TARIFA.map((k) => [k, Number(variedad[k]) || 0]));
  const cambios = (config.cambiosTarifa || [])
    .filter((c) => c.desde && c.desde <= fecha && (c.variedad === TODAS || c.variedad === variedad.nombre))
    // misma fecha: primero "Todas" y luego el de la variedad, que manda
    .sort((a, b) => a.desde.localeCompare(b.desde) || (a.variedad === TODAS ? -1 : 1) - (b.variedad === TODAS ? -1 : 1));
  for (const c of cambios) {
    for (const k of CAMPOS_TARIFA) if (c[k] !== null && c[k] !== undefined && c[k] !== '') t[k] = Number(c[k]) || 0;
  }
  return { ...variedad, ...t };
}

/**
 * Cambios de precio que ocurren dentro de un rango (para avisar en el pago).
 * @returns {{variedad:string, desde:string, antes:object, despues:object}[]}
 */
export function cambiosEnRango(config, desde, hasta, variedades) {
  const fechas = [...new Set((config.cambiosTarifa || []).map((c) => c.desde))]
    .filter((f) => f && f > desde && f <= hasta).sort();
  const res = [];
  for (const f of fechas) {
    const previo = new Date(`${f}T12:00:00`);
    previo.setDate(previo.getDate() - 1);
    const fPrev = previo.toISOString().slice(0, 10);
    for (const v of (config.variedades || []).filter((x) => !variedades || variedades.includes(x.nombre))) {
      const antes = tarifasVigentes(v, fPrev, config);
      const despues = tarifasVigentes(v, f, config);
      if (CAMPOS_TARIFA.some((k) => antes[k] !== despues[k])) res.push({ variedad: v.nombre, desde: f, antes, despues });
    }
  }
  return res;
}

function tarifaDe(variedad, festivo, hhmm, config) {
  const v = variedad;
  const normal = Number(v.tarifa) || 0;
  if (festivo && Number(v.tarifaFestivo) > 0) return { tipo: 'festivo', monto: Number(v.tarifaFestivo) };
  const desde = (config.horario?.desde || '').replace(':', '');
  if (desde && hhmm >= desde && Number(v.tarifaHorario) > 0) return { tipo: 'horario', monto: Number(v.tarifaHorario) };
  return { tipo: 'normal', monto: normal };
}

/** Totes de una variedad: acepta el formato antiguo (número) y el nuevo ({HHMM: n}). */
const porHoraDe = (valor) => (typeof valor === 'number' ? { '0000': valor } : valor || {});
export const totalDe = (valor) => Object.values(porHoraDe(valor)).reduce((s, n) => s + n, 0);

/**
 * Calcula el pago de un día.
 * Pago = Σ totes × tarifa aplicable; si hay piso para la fecha y el pago
 * es menor, se paga el piso (solo a trabajadores identificados).
 */
/** Pago de un día; `cultivo` permite calcular otro cultivo (p. ej. en Trabajadores). */
export function calcularPagoDia(resumen, fecha, config, cultivo = CULTIVO) {
  const previo = redondear;
  redondear = (x) => redondearCon(x, cultivo);
  try {
    return pagoDia(resumen, fecha, config);
  } finally {
    redondear = previo;
  }
}

function pagoDia(resumen, fecha, config) {
  const variedades = Object.fromEntries((config.variedades || []).map((v) => [v.nombre, tarifasVigentes(v, fecha, config)]));
  const piso = Number(config.pisos?.[fecha]) || 0;
  const festivo = esFestivo(fecha, config);

  return resumen.map((f) => {
    const totes = {};
    const porTipo = { normal: 0, horario: 0, festivo: 0 };
    let totalTotes = 0;
    let pagoTotes = 0;
    const sinTarifa = new Set();

    for (const [nombre, valor] of Object.entries(f.totes)) {
      const v = variedades[nombre];
      for (const [hhmm, n] of Object.entries(porHoraDe(valor))) {
        totes[nombre] = (totes[nombre] || 0) + n;
        totalTotes += n;
        const t = v ? tarifaDe(v, festivo, hhmm, config) : { tipo: 'normal', monto: 0 };
        if (!t.monto) sinTarifa.add(nombre);
        porTipo[t.tipo] += n;
        pagoTotes += n * t.monto;
      }
    }

    for (const k of Object.keys(totes)) totes[k] = redondear(totes[k]);
    for (const k of TIPOS_TARIFA) porTipo[k] = redondear(porTipo[k]);
    totalTotes = redondear(totalTotes);
    const identificado = f.trabajador !== SIN_ASIGNAR;
    const aplicaPiso = identificado && piso > 0 && pagoTotes < piso;
    return {
      contratista: f.contratista, trabajador: f.trabajador, rut: f.rut,
      fecha, festivo, totes, porTipo, totalTotes, pagoTotes, envases: f.envases || 0,
      piso: identificado ? piso : 0,
      aplicaPiso,
      ajustePiso: aplicaPiso ? piso - pagoTotes : 0,
      pagoTotal: aplicaPiso ? piso : pagoTotes,
      sinTarifa: [...sinTarifa],
      // Ajustes (correcciones / pulsera) que vienen en el resumen, si los hay.
      origenes: f.origenes, editado: Boolean(f.editado), porPulsera: Boolean(f.porPulsera),
    };
  });
}

/**
 * Consolida varios días: el piso se evalúa día a día y luego se suma.
 * @param {{fecha:string, resumen:object[]}[]} dias
 */
export function consolidarPeriodo(dias, config) {
  const mapa = new Map();
  for (const dia of dias) {
    for (const p of calcularPagoDia(dia.resumen, dia.fecha, config)) {
      const clave = claveTrabajador(p);
      let acc = mapa.get(clave);
      if (!acc) {
        acc = {
          contratista: p.contratista, trabajador: p.trabajador, rut: p.rut,
          totes: {}, porTipo: { normal: 0, horario: 0, festivo: 0 },
          totalTotes: 0, pagoTotes: 0, ajustePiso: 0, pagoTotal: 0, envases: 0,
          diasTrabajados: 0, diasConPiso: 0, sinTarifa: new Set(),
        };
        mapa.set(clave, acc);
      }
      for (const [v, n] of Object.entries(p.totes)) acc.totes[v] = redondear((acc.totes[v] || 0) + n);
      for (const t of TIPOS_TARIFA) acc.porTipo[t] = redondear(acc.porTipo[t] + p.porTipo[t]);
      acc.totalTotes = redondear(acc.totalTotes + p.totalTotes);
      acc.envases += p.envases;
      acc.pagoTotes += p.pagoTotes;
      acc.ajustePiso += p.ajustePiso;
      acc.pagoTotal += p.pagoTotal;
      acc.diasTrabajados += 1;
      if (p.aplicaPiso) acc.diasConPiso += 1;
      p.sinTarifa.forEach((v) => acc.sinTarifa.add(v));
    }
  }
  return [...mapa.values()]
    .map((a) => ({ ...a, sinTarifa: [...a.sinTarifa] }))
    .sort((a, b) => a.contratista.localeCompare(b.contratista) || a.trabajador.localeCompare(b.trabajador));
}

/**
 * Estadísticas livianas de un día para el dashboard (se guardan en cargas/{fecha}).
 *   cubo: [{c: contratista, v: variedad, h: "HH", t: totes, kg}]
 *   trab: [{n: trabajador, c: contratista, r: rut, v: variedad, t: totes, kg}]
 *   cuar: [{c: contratista, v: variedad, q: cuartel, t: totes, kg}]
 */
export function calcularStats(registros) {
  const cubo = new Map();
  const trab = new Map();
  const cuar = new Map();
  const redondear = (x) => Math.round(x * 100) / 100;
  for (const r of registros) {
    const c = r.empleador || SIN_ASIGNAR;
    const n = r.cosechero || SIN_ASIGNAR;
    const h = (r.hora || '00').slice(0, 2);
    const k1 = `${c}|${r.variedad}|${h}`;
    const a = cubo.get(k1) || cubo.set(k1, { c, v: r.variedad, h, t: 0, kg: 0 }).get(k1);
    a.t += r.cantidad; a.kg += r.pesoNeto || 0;
    const k2 = `${n}|${c}|${r.rut}|${r.variedad}`;
    const b = trab.get(k2) || trab.set(k2, { n, c, r: r.rut, v: r.variedad, t: 0, kg: 0 }).get(k2);
    b.t += r.cantidad; b.kg += r.pesoNeto || 0;
    const q = r.cuartel || SIN_CUARTEL;
    const k3 = `${c}|${r.variedad}|${q}`;
    const e = cuar.get(k3) || cuar.set(k3, { c, v: r.variedad, q, t: 0, kg: 0 }).get(k3);
    e.t += r.cantidad; e.kg += r.pesoNeto || 0;
  }
  const fin = (x) => ({ ...x, kg: redondear(x.kg) });
  return { cubo: [...cubo.values()].map(fin), trab: [...trab.values()].map(fin), cuar: [...cuar.values()].map(fin) };
}
