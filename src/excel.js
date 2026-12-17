// Formato común de las planillas exportadas: títulos, bloques de datos y tablas con bordes.
import { CULTIVO } from './cultivo.js';

let PRINCIPAL = CULTIVO.colores.principal;
let CLARO = CULTIVO.colores.claro;

/** Cambia los colores de las planillas (p. ej. en Trabajadores, que no es de un cultivo). */
export function usarColores(principal, claro) { PRINCIPAL = principal; CLARO = claro; }
const BORDE = '#b8bec7';
const ZEBRA = '#f6f7f9';
const FUENTE = { fontFamily: 'Calibri', fontSize: 11 };

export const FORMATO = {
  pesos: '"$"#,##0',
  entero: '#,##0',
  kg: '#,##0.00',
  unidad: CULTIVO.decimales ? '#,##0.00' : '#,##0',
};

const bordes = (color = BORDE, estilo = 'thin') => ({ borderColor: color, borderStyle: estilo });
const vacio = (estilo = {}) => ({ type: String, value: '', ...FUENTE, ...estilo });

/** Celda con formato: número con su formato o texto. */
export function celda(valor, estilo = {}, formato) {
  if (valor === null || valor === undefined || valor === '') return vacio(estilo);
  if (typeof valor === 'number') return { type: Number, value: valor, format: formato || FORMATO.entero, align: 'right', ...FUENTE, ...estilo };
  return { type: String, value: String(valor), ...FUENTE, ...estilo };
}

/** Fila de título que ocupa `ancho` columnas. */
export function titulo(texto, ancho) {
  return [
    { type: String, value: texto, ...FUENTE, fontSize: 14, fontWeight: 'bold', textColor: PRINCIPAL, height: 24, alignVertical: 'center', columnSpan: Math.max(1, ancho) },
    ...Array(Math.max(0, ancho - 1)).fill(null),
  ];
}

/**
 * Bloque de datos "etiqueta | valor" (dos pares por fila).
 * pares: [[etiqueta, valor, formato?], ...]
 * spans: columnas que ocupa [etiqueta 1, valor 1, etiqueta 2, valor 2].
 */
export function bloque(pares, spans = [1, 1, 1, 1]) {
  const ancho = (n, contenido) => (n > 1
    ? [{ ...contenido, columnSpan: n }, ...Array(n - 1).fill(null)]
    : [contenido]);
  const filas = [];
  for (let i = 0; i < pares.length; i += 2) {
    filas.push(pares.slice(i, i + 2).flatMap(([et, val, fmt], k) => [
      ...ancho(spans[k * 2], celda(et, { ...bordes(), fontWeight: 'bold', backgroundColor: CLARO, textColor: PRINCIPAL })),
      ...ancho(spans[k * 2 + 1], celda(val, { ...bordes(), align: 'left' }, fmt)),
    ]));
  }
  return filas;
}

/** Fila de encabezado de tabla. */
export function encabezado(textos) {
  return textos.map((t) => celda(t, {
    ...bordes(PRINCIPAL), fontWeight: 'bold', textColor: '#ffffff', backgroundColor: PRINCIPAL,
    align: 'center', alignVertical: 'center', wrap: true, height: 32,
  }));
}

/**
 * Fila de datos. valores: [{ v, f? }] o valores simples.
 * opciones: { zebra, total, destacado }
 */
export function fila(valores, { zebra = false, total = false, destacado = false, estilo = {} } = {}) {
  const fondo = total ? '#e9ecf0' : destacado ? CLARO : zebra ? ZEBRA : undefined;
  return valores.map((x) => {
    const { v, f, e } = x && typeof x === 'object' && 'v' in x ? x : { v: x };
    return celda(v, {
      ...bordes(),
      ...(fondo ? { backgroundColor: fondo } : {}),
      ...(total || destacado ? { fontWeight: 'bold' } : {}),
      ...(total ? { topBorderStyle: 'medium', topBorderColor: '#5f6670' } : {}),
      ...estilo,
      ...(e || {}),
    }, f);
  });
}

export const filaVacia = () => [];

/** Ancho de columnas: textos anchos, números angostos. */
export const anchos = (lista) => lista.map((width) => ({ width }));

export async function guardar(hojas, nombre) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  await writeExcelFile(hojas, { fontFamily: 'Calibri', fontSize: 11 }).toFile(nombre);
}
