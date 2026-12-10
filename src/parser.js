// Lee el archivo diario del SGA (.xls que en realidad es una tabla HTML).
// Ubica las columnas por el texto del encabezado, no por la posición.

const COLUMNAS = {
  id: '#',
  proyecto: 'Proyecto',
  fechaHora: 'Fecha y Hora',
  rut: 'Rut QR/NFC',
  cosechero: 'Cosechero',
  digitador: 'Digitador',
  formato: 'Formato',
  cantidad: 'Cantidad',
  pesoNeto: 'Peso Neto',
  empleador: 'Empleador',
  cuartel: 'Cuartel',
};

const normalizar = (s) => (s || '').replace(/\s+/g, ' ').trim();

// "09-12-2026 13:28:25" -> { fecha: "2026-12-09", hora: "13:28:25" }
function separarFecha(texto) {
  const m = /^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2}:\d{2})/.exec(texto);
  if (!m) return null;
  return { fecha: `${m[3]}-${m[2]}-${m[1]}`, hora: m[4] };
}

// "Cerezo Kordia 2020" -> "Kordia";  "Arandanos suzi Blue 2021" -> "Suzi Blue"
export function variedadDesdeProyecto(proyecto) {
  const limpio = normalizar(proyecto)
    .replace(/^(cerezos?|ar[aá]ndanos?)\s+/i, '')
    .replace(/\s+\d{4}$/, '')
    .split(' ')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
  return limpio || 'Sin variedad';
}

const aNumero = (s) => {
  const n = parseFloat(normalizar(s).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/**
 * @param {string} html contenido del archivo
 * @returns {{ registros: object[], errores: string[] }}
 */
export function parsearArchivoSGA(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tabla = doc.querySelector('table');
  if (!tabla) throw new Error('El archivo no contiene una tabla reconocible.');

  const encabezados = [...tabla.querySelectorAll('thead th')].map((th) => normalizar(th.textContent));
  const idx = {};
  for (const [clave, nombre] of Object.entries(COLUMNAS)) {
    idx[clave] = encabezados.indexOf(nombre);
  }
  const faltantes = ['fechaHora', 'cosechero', 'cantidad', 'empleador']
    .filter((k) => idx[k] === -1)
    .map((k) => COLUMNAS[k]);
  if (faltantes.length) {
    throw new Error(`Faltan columnas en el archivo: ${faltantes.join(', ')}`);
  }

  const registros = [];
  const errores = [];
  const filas = tabla.querySelectorAll('tbody tr');
  filas.forEach((tr, n) => {
    const celdas = tr.children;
    const celda = (k) => (idx[k] >= 0 && celdas[idx[k]] ? normalizar(celdas[idx[k]].textContent) : '');
    const f = separarFecha(celda('fechaHora'));
    if (!f) {
      errores.push(`Fila ${n + 1}: fecha inválida "${celda('fechaHora')}"`);
      return;
    }
    const proyecto = celda('proyecto');
    registros.push({
      id: celda('id'),
      fecha: f.fecha,
      hora: f.hora,
      proyecto,
      variedad: variedadDesdeProyecto(proyecto),
      cuartel: celda('cuartel'),
      rut: celda('rut'),
      cosechero: celda('cosechero'),
      digitador: celda('digitador'),
      formato: celda('formato'),
      cantidad: aNumero(celda('cantidad')),
      pesoNeto: aNumero(celda('pesoNeto')),
      empleador: celda('empleador'),
    });
  });

  return { registros, errores };
}
