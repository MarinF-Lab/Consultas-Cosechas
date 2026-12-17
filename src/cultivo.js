// Parámetros de cada cultivo. La misma app sirve /{fundo}/cerezas y /{fundo}/arandanos:
// fundo y cultivo se toman de la ruta (o de ?fundo= y ?cultivo= en desarrollo).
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

// Fundos de El Álamo. Copihue usa las colecciones originales; Papelucho las
// mismas con el prefijo "papelucho_", sin compartir ningún dato.
export const FUNDOS = {
  copihue: { id: 'copihue', nombre: 'Copihue', prefijo: '', trabajadores: true },
  papelucho: { id: 'papelucho', nombre: 'Papelucho', prefijo: 'papelucho_' },
};

// Rutas: /{fundo}/{cultivo}. Las antiguas /cerezas y /arandanos son de Copihue.
function rutaActual() {
  const [, a, b] = location.pathname.split('/');
  const params = new URLSearchParams(location.search);
  if (FUNDOS[a]) return { fundo: FUNDOS[a], cultivo: CULTIVOS[b] || CULTIVOS[params.get('cultivo')] || CULTIVOS.cerezas };
  return {
    fundo: FUNDOS[params.get('fundo')] || FUNDOS.copihue,
    cultivo: CULTIVOS[a] || CULTIVOS[params.get('cultivo')] || CULTIVOS.cerezas,
  };
}

const RUTA = rutaActual();
export const CULTIVO = RUTA.cultivo;
export const FUNDO = RUTA.fundo;

/** Dirección de la app de un fundo y cultivo. */
export const rutaDe = (fundo, cultivo) => `/${fundo.id}/${cultivo.id}`;

/** Nombre de la colección de Firestore para un fundo y cultivo. */
export const col = (nombre, cultivo = CULTIVO, fundo = FUNDO) => `${fundo.prefijo}${cultivo.prefijo}${nombre}`;

/** Redondeo para la unidad de pago de un cultivo (kilos con 2 decimales). */
export const redondearCon = (x, cultivo) => {
  const f = 10 ** cultivo.decimales;
  return Math.round(x * f) / f;
};
export const redondear = (x) => redondearCon(x, CULTIVO);
