// Rangos de fechas para los botones de filtrado rápido.
import { fechasCargadas } from './datos.js';

const dosDigitos = (n) => String(n).padStart(2, '0');

/** Fecha de hoy (hora local) en formato AAAA-MM-DD. */
export const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
};

export function sumarDias(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
}

/**
 * Rango para un botón rápido:
 *  ultimo | 7 | 30 | temporada → relativos al último día cargado;
 *  semana | semana-ant → lunes a domingo de esta semana o de la anterior.
 */
export async function calcularRango(tipo) {
  if (tipo === 'semana' || tipo === 'semana-ant') {
    const hoy = hoyISO();
    const desdeLunes = (new Date(`${hoy}T12:00:00`).getDay() + 6) % 7;
    const lunes = sumarDias(hoy, -desdeLunes - (tipo === 'semana-ant' ? 7 : 0));
    return { desde: lunes, hasta: sumarDias(lunes, 6) };
  }
  const fechas = (await fechasCargadas()).sort();
  const ultimo = fechas[fechas.length - 1] || hoyISO();
  if (tipo === 'temporada') return { desde: fechas[0] || ultimo, hasta: ultimo };
  if (tipo === 'ultimo') return { desde: ultimo, hasta: ultimo };
  return { desde: sumarDias(ultimo, -Number(tipo) + 1), hasta: ultimo };
}
