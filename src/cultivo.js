// Parámetros de cada cultivo. La misma app sirve /{fundo}/cerezas y /{fundo}/arandanos:
// fundo y cultivo se toman de la ruta (o de ?fundo= y ?cultivo= en desarrollo).
//
// "Unidad de pago" es lo que se multiplica por la tarifa:
//   cerezas   → totes (columna Cantidad)
//   arándanos → kilos (columna Peso Neto)
//   manzanas, uvas → bins (borrador, solo Copihue). Cada registro del SGA es la parte
//     de un trabajador en la entrega de su cuadrilla (C#): bins ÷ integrantes. Como la
//     Cantidad viene redondeada (0,33), la parte se toma de Peso Neto ÷ kilos por bin.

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
    nombreCant: 'Totes', singularCant: 'tote',  // columna Cantidad
    proyecto: /^cerez/i,      // texto del Proyecto en el SGA
    archivo: 'cereza',        // "Producción Cerezas" en el nombre del archivo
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
    nombreCant: 'Bandejas', singularCant: 'bandeja',
    proyecto: /^ar[aá]ndan/i,
    archivo: 'arandano',
    colores: {
      principal: '#3b3f9e', claro: '#ecedfb',
      rampa: ['#eceefc', '#c9cdf5', '#a0a5ec', '#7479dc', '#5054c2', '#3b3f9e', '#272a6e'],
      hero: ['#272a6e', '#3b3f9e', '#5b5fd0'],
      sombra: 'rgba(39, 42, 110, .55)',
      festivo: '#5054c2',
    },
  },
  manzanas: {
    id: 'manzanas',
    nombre: 'Manzanas',
    titulo: 'Consultas Manzanas',
    prefijo: 'manzanas_',
    campoPago: 'cantidad',
    unidad: 'bins',
    unidadCorta: 'B.',
    colVar: 'Bins',
    colTotal: 'Bins',
    unidadTarifa: 'por bin',
    decimales: 2,
    precision: 6,             // los cálculos guardan 6 decimales (partes de bin: 1/3, 1/7…)
    decimalesDash: 1,
    stat: 't',
    envase: null,
    nombreCant: 'Bins', singularCant: 'bin',
    kgBin: 370,               // Peso Neto de un bin completo (formato "BINS JUGO 370")
    cuadrillas: true,         // la columna C# es el número de cuadrilla
    borrador: true,
    fundos: ['copihue'],
    proyecto: /^manzan/i,
    archivo: 'manzana',
    colores: {
      principal: '#2e7d32', claro: '#e8f5e9',
      rampa: ['#e8f5e9', '#c8e6c9', '#a5d6a7', '#66bb6a', '#43a047', '#2e7d32', '#1b5e20'],
      hero: ['#1b5e20', '#2e7d32', '#43a047'],
      sombra: 'rgba(27, 94, 32, .55)',
      festivo: '#43a047',
    },
  },
  uvas: {
    id: 'uvas',
    nombre: 'Uvas',
    titulo: 'Consultas Uvas',
    prefijo: 'uvas_',
    campoPago: 'cantidad',
    unidad: 'bins',
    unidadCorta: 'B.',
    colVar: 'Bins',
    colTotal: 'Bins',
    unidadTarifa: 'por bin',
    decimales: 2,
    precision: 6,
    decimalesDash: 1,
    stat: 't',
    envase: null,
    nombreCant: 'Bins', singularCant: 'bin',
    kgBin: 370,
    cuadrillas: true,
    borrador: true,
    fundos: ['copihue'],
    proyecto: /^(vid|uva)/i,
    archivo: 'uva',
    colores: {
      principal: '#6a2c70', claro: '#f4e9f5',
      rampa: ['#f4e9f5', '#e2c6e5', '#c99bce', '#a8679f', '#8a4590', '#6a2c70', '#4a1d4f'],
      hero: ['#4a1d4f', '#6a2c70', '#8a4590'],
      sombra: 'rgba(74, 29, 79, .55)',
      festivo: '#8a4590',
    },
  },
};

/** Cultivos que se muestran en un fundo (los borradores solo donde se indica). */
export const cultivosDe = (fundo) => Object.values(CULTIVOS).filter((c) => !c.fundos || c.fundos.includes(fundo.id));

// Fundos de El Álamo. Copihue usa las colecciones originales; Papelucho las
// mismas con el prefijo "papelucho_", sin compartir ningún dato.
export const FUNDOS = {
  copihue: { id: 'copihue', nombre: 'Copihue', prefijo: '', trabajadores: true },
  papelucho: { id: 'papelucho', nombre: 'Papelucho', prefijo: 'papelucho_', trabajadores: true },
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
/** Resumen general: ambos fundos juntos, solo lectura y sin valores. */
export const GENERAL = location.pathname.split('/')[1] === 'general';
export const CULTIVO = RUTA.cultivo;
export const FUNDO = RUTA.fundo;

/** Dirección de la app de un fundo y cultivo. */
export const rutaDe = (fundo, cultivo) => `/${fundo.id}/${cultivo.id}`;

/** Nombre de la colección de Firestore para un fundo y cultivo. */
export const col = (nombre, cultivo = CULTIVO, fundo = FUNDO) => `${fundo.prefijo}${cultivo.prefijo}${nombre}`;

/** Redondeo para la unidad de pago de un cultivo (kilos con 2 decimales). */
export const redondearCon = (x, cultivo) => {
  const f = 10 ** (cultivo.precision ?? cultivo.decimales);
  return Math.round(x * f) / f;
};
export const redondear = (x) => redondearCon(x, CULTIVO);
