// Parámetros de cada cultivo. La misma app sirve /cerezas y /arandanos:
// el cultivo se toma de la ruta (o de ?cultivo= en desarrollo).
//
// "Unidad de pago" es lo que se multiplica por la tarifa:
//   cerezas   → totes (columna Cantidad)
//   arándanos → kilos (columna Peso Neto)

export const CULTIVOS = {
  cerezas: {
    id: 'cerezas',
    nombre: 'Cerezas',
    titulo: 'Consultas Cerezos',
    prefijo: '',              // colecciones originales: config, dias, cargas
    campoPago: 'cantidad',    // campo del registro que se paga
    unidad: 'totes',          // plural en textos
    unidadCorta: 'T.',        // prefijo de columnas (T. normal…)
    colVar: 'Totes',          // columna por variedad (Totes Kordia)
    colTotal: 'Totes',        // columna total
    unidadTarifa: 'por tote',
    decimales: 0,
    stat: 't',                // medida principal del dashboard (t = cantidad, kg = peso)
    envase: null,             // segunda medida mostrada (null = no aplica)
    colores: {
      principal: '#9b1b30', claro: '#f8e8eb',
      rampa: ['#fde8ec', '#f9c0cc', '#f28aa0', '#e05273', '#c2264d', '#9b1b30', '#6e1222'],
      hero: ['#6e1222', '#9b1b30', '#c2264d'],
      sombra: 'rgba(110, 18, 34, .55)',
      festivo: '#c2264d',
    },
  },
  arandanos: {
    id: 'arandanos',
    nombre: 'Arándanos',
    titulo: 'Consultas Arándanos',
    prefijo: 'arandanos_',
    campoPago: 'pesoNeto',
    unidad: 'kilos',
    unidadCorta: 'Kg',
    colVar: 'Kg',
    colTotal: 'Kilos',
    unidadTarifa: 'por kilo',
    decimales: 2,
    stat: 'kg',
    envase: { campo: 't', nombre: 'Bandejas', singular: 'bandeja' },
    colores: {
      principal: '#3b3f9e', claro: '#ecedfb',
      rampa: ['#eceefc', '#c9cdf5', '#a0a5ec', '#7479dc', '#5054c2', '#3b3f9e', '#272a6e'],
      hero: ['#272a6e', '#3b3f9e', '#5b5fd0'],
      sombra: 'rgba(39, 42, 110, .55)',
      festivo: '#5054c2',
    },
  },
};

function cultivoActual() {
  const id = location.pathname.split('/')[1] || new URLSearchParams(location.search).get('cultivo');
  return CULTIVOS[id] || CULTIVOS.cerezas;
}

export const CULTIVO = cultivoActual();

/** Nombre de la colección de Firestore para este cultivo. */
export const col = (nombre, cultivo = CULTIVO) => `${cultivo.prefijo}${nombre}`;

/** Redondeo para la unidad de pago (kilos con 2 decimales). */
export const redondear = (x) => {
  const f = 10 ** CULTIVO.decimales;
  return Math.round(x * f) / f;
};
