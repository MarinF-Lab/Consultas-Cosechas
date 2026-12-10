// Agregación de registros y cálculo de pago.

export const SIN_ASIGNAR = '(Sin asignar)';

/**
 * Agrupa los registros de UN día por contratista + trabajador,
 * sumando totes por variedad.
 */
export function resumirDia(registros) {
  const mapa = new Map();
  for (const r of registros) {
    const contratista = r.empleador || SIN_ASIGNAR;
    const trabajador = r.cosechero || SIN_ASIGNAR;
    const clave = `${contratista}|${trabajador}|${r.rut}`;
    let fila = mapa.get(clave);
    if (!fila) {
      fila = { contratista, trabajador, rut: r.rut, totes: {} };
      mapa.set(clave, fila);
    }
    fila.totes[r.variedad] = (fila.totes[r.variedad] || 0) + r.cantidad;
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

/**
 * Calcula el pago de un día.
 * Pago = Σ totes(variedad) × tarifa(variedad); si hay piso para la fecha
 * y el pago es menor, se paga el piso (solo a trabajadores identificados).
 */
export function calcularPagoDia(resumen, fecha, config) {
  const tarifas = Object.fromEntries(
    (config.variedades || []).filter((v) => Number(v.tarifa) > 0).map((v) => [v.nombre, Number(v.tarifa)]),
  );
  const piso = Number(config.pisos?.[fecha]) || 0;
  return resumen.map((f) => {
    let totalTotes = 0;
    let pagoTotes = 0;
    const sinTarifa = [];
    for (const [variedad, n] of Object.entries(f.totes)) {
      totalTotes += n;
      if (variedad in tarifas) pagoTotes += n * tarifas[variedad];
      else sinTarifa.push(variedad);
    }
    const identificado = f.trabajador !== SIN_ASIGNAR;
    const aplicaPiso = identificado && piso > 0 && pagoTotes < piso;
    return {
      ...f,
      fecha,
      totalTotes,
      pagoTotes,
      piso: identificado ? piso : 0,
      aplicaPiso,
      ajustePiso: aplicaPiso ? piso - pagoTotes : 0,
      pagoTotal: aplicaPiso ? piso : pagoTotes,
      sinTarifa,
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
      const clave = `${p.contratista}|${p.trabajador}|${p.rut}`;
      let acc = mapa.get(clave);
      if (!acc) {
        acc = {
          contratista: p.contratista, trabajador: p.trabajador, rut: p.rut,
          totes: {}, totalTotes: 0, pagoTotes: 0, ajustePiso: 0, pagoTotal: 0,
          diasTrabajados: 0, diasConPiso: 0, sinTarifa: new Set(),
        };
        mapa.set(clave, acc);
      }
      for (const [v, n] of Object.entries(p.totes)) acc.totes[v] = (acc.totes[v] || 0) + n;
      acc.totalTotes += p.totalTotes;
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
