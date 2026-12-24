import { alCambiarSesion } from './sesion.js';
import { CULTIVO, CULTIVOS, FUNDO, rutaDe, redondear } from './cultivo.js';
import { parsearArchivoSGA } from './parser.js';
import { agruparPorFecha, calcularPagoDia, consolidarPeriodo, esFestivo, cambiosEnRango, SIN_ASIGNAR, TODAS } from './calculo.js';
import {
  leerConfig, guardarConfig, guardarVariedades, guardarDia, eliminarDias, fechasCargadas, leerDias, listarCargas,
  leerDetalle, modificarDia, claveRegistro, origenDe,
} from './datos.js';
import { calcularRango } from './rangos.js';
import * as X from './excel.js';
import { iniciarFicha, abrirFicha, olvidarDetalles } from './ficha.js';
import { leerLotes, aRegistros, marcarImportados, marcarEliminado, escucharLotes } from './pesaje.js';
import { iniciarRevision, abrirRevision } from './revision.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtN = new Intl.NumberFormat('es-CL', { maximumFractionDigits: CULTIVO.decimales });
const fmt$ = (n) => `$${fmtN.format(Math.round(n))}`;
const fmtFecha = (iso) => iso.split('-').reverse().join('-');
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaSemana = (iso) => DIAS_SEMANA[new Date(`${iso}T12:00:00`).getDay()];

// ---------- Identidad del cultivo (títulos y colores) ----------
const U = CULTIVO;
// Las direcciones antiguas (/cerezas, /arandanos) pasan a las del fundo.
if (!location.pathname.startsWith(`/${FUNDO.id}/`) && /^\/(cerezas|arandanos)(\/|$)/.test(location.pathname)) {
  history.replaceState(null, '', rutaDe(FUNDO, U) + location.search);
}
document.title = `${U.titulo} · ${FUNDO.nombre}`;
document.querySelectorAll('[data-titulo]').forEach((el) => { el.textContent = U.titulo; });
document.querySelectorAll('[data-fundo]').forEach((el) => { el.textContent = `Fundo ${FUNDO.nombre}`; });
document.querySelectorAll('[data-cultivo]').forEach((el) => { el.textContent = U.nombre; });
document.querySelectorAll('[data-medida]').forEach((el) => { el.textContent = U.colTotal; });
document.querySelectorAll('[data-unidad-tarifa]').forEach((el) => { el.textContent = U.unidadTarifa; });
{
  const r = document.documentElement.style;
  const c = U.colores;
  r.setProperty('--rojo', c.principal);
  r.setProperty('--rojo-claro', c.claro);
  r.setProperty('--hero-1', c.hero[0]);
  r.setProperty('--hero-2', c.hero[1]);
  r.setProperty('--hero-3', c.hero[2]);
  r.setProperty('--hero-sombra', c.sombra);
}

let config = { variedades: [], horario: { desde: '' }, feriados: [], pisos: {}, cambiosTarifa: [] };
let configLista = null; // promesa: la configuración ya se leyó de Firestore
let ultimoResultado = null; // { filas, variedades, desde, hasta, porDia, diasCargados }
let filasVisibles = [];     // filas de la tabla de pago, en el orden mostrado

iniciarFicha({ config: () => config });
iniciarRevision({ alCambiarDia: () => { olvidarDetalles(); refrescarTodo(); } });

/** Origen de los registros de un día: sga, pesaje o ambos (días antiguos: según sus archivos). */
function origenDia(d) {
  const o = d.origenes;
  if (o) return o.sga && o.pesaje ? 'ambos' : o.pesaje ? 'pesaje' : 'sga';
  return (d.archivos || []).some((a) => /^Pesaje /.test(a)) ? 'pesaje' : 'sga';
}
const diasConAmbos = (dias) => dias.filter((d) => origenDia(d) === 'ambos').map((d) => d.fecha);

// ---------- Sesión ----------
// El inicio de sesión está en la página principal; sin sesión se vuelve allí.
alCambiarSesion(async (usuario) => {
  if (!usuario) { location.replace('/'); return; }
  $('#vista-app').hidden = false;
  await iniciarApp();
});

// ---------- Pestañas ----------
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('activo', b === btn));
    btn.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `tab-${btn.dataset.tab}`; });
    if (btn.dataset.tab === 'carga') { renderCargas(); renderPesaje(); }
    if (btn.dataset.tab === 'dash') abrirDashboard();
    if (btn.dataset.tab === 'config') configLista?.then(renderConfig);
  });
});

async function iniciarApp() {
  configLista = leerConfig().then((c) => { config = c; });
  await configLista;
  const cargas = await listarCargas(1);
  const fecha = cargas[0]?.fecha || new Date().toISOString().slice(0, 10);
  dashListo = abrirDashboard();
  escucharPesaje();
  if (rangoPagoElegido) return; // el usuario ya eligió fechas mientras cargaba
  $('#f-desde').value = fecha;
  $('#f-hasta').value = fecha;
  if (cargas.length) await consultar();
  else $('#pago-aviso').textContent = 'Aún no hay días cargados. Ve a "Cargar archivo".';
}

// ---------- Dashboard (se carga bajo demanda) ----------
let dashboard = null;
let dashListo = null; // promesa: primera apertura del dashboard
async function abrirDashboard() {
  try {
    dashboard ||= await import('./dashboard.js');
    await configLista;
    await dashboard.iniciarDashboard({ config, abrirFicha });
    dashboard.redimensionar();
  } catch (err) {
    console.error(err);
    $('#d-estado').textContent = `Error en el dashboard: ${err.message}`;
  }
}

// ---------- Pago por trabajador ----------
$('#form-consulta').addEventListener('submit', (e) => { e.preventDefault(); consultar(); });
['#f-contratista', '#f-buscar'].forEach((s) => $(s).addEventListener('input', () => ultimoResultado && renderPago()));
$('#f-por-dia').addEventListener('change', () => consultar());
let rangoPagoElegido = false;
['#f-desde', '#f-hasta'].forEach((sel) => $(sel).addEventListener('change', () => { rangoPagoElegido = true; }));
document.querySelectorAll('[data-rango-pago]').forEach((b) => b.addEventListener('click', async () => {
  rangoPagoElegido = true;
  const r = await calcularRango(b.dataset.rangoPago);
  $('#f-desde').value = r.desde;
  $('#f-hasta').value = r.hasta;
  consultar();
}));
// Clic en un trabajador → ficha con su detalle.
$('#tabla-pago').addEventListener('click', (e) => {
  const f = filasVisibles[e.target.closest('tbody tr[data-i]')?.dataset.i];
  if (f) abrirFicha(f, ultimoResultado.desde, ultimoResultado.hasta);
});
$('#tabla-pago').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-i]')) e.target.click();
});

async function consultar() {
  const desde = $('#f-desde').value;
  const hasta = $('#f-hasta').value;
  if (!desde || !hasta) return;
  $('#pago-aviso').textContent = 'Cargando…';
  try {
    const dias = await leerDias(desde, hasta);
    const porDia = $('#f-por-dia').checked;
    const filas = porDia
      ? dias.flatMap((d) => calcularPagoDia(d.resumen, d.fecha, config))
      : consolidarPeriodo(dias, config);
    const variedades = [...new Set(filas.flatMap((f) => Object.keys(f.totes)))].sort();
    ultimoResultado = { filas, variedades, desde, hasta, porDia, diasCargados: dias.map((d) => d.fecha), ambos: diasConAmbos(dias) };

    const sel = $('#f-contratista');
    const actual = sel.value;
    const contratistas = [...new Set(filas.map((f) => f.contratista))].sort();
    sel.innerHTML = '<option value="">Todos</option>' + contratistas.map((c) => `<option>${esc(c)}</option>`).join('');
    sel.value = contratistas.includes(actual) ? actual : '';
    renderPago();
  } catch (err) {
    console.error(err);
    $('#pago-aviso').textContent = `Error al consultar: ${err.message}`;
  }
}

function filasFiltradas() {
  const contratista = $('#f-contratista').value;
  const buscar = $('#f-buscar').value.trim().toLowerCase();
  return ultimoResultado.filas.filter((f) =>
    (!contratista || f.contratista === contratista) &&
    (!buscar || f.trabajador.toLowerCase().includes(buscar) || (f.rut || '').toLowerCase().includes(buscar)));
}

// Columnas de la tabla de pago (pantalla y Excel).
function columnasPago(variedades, porDia) {
  return [
    ...(porDia ? [{ t: 'Fecha', v: (f) => `${fmtFecha(f.fecha)} ${diaSemana(f.fecha)}`, x: (f) => fmtFecha(f.fecha) }] : []),
    { t: 'Contratista', v: (f) => f.contratista },
    { t: 'Trabajador', v: (f) => f.trabajador },
    { t: 'RUT', v: (f) => f.rut },
    ...variedades.map((v) => ({ t: `${U.colVar} ${v}`, n: true, v: (f) => f.totes[v] || 0 })),
    ...(U.envase ? [{ t: U.envase.nombre, n: true, v: (f) => f.envases }] : []),
    { t: U.colTotal, n: true, v: (f) => f.totalTotes },
    { t: `${U.unidadCorta} normal`, n: true, v: (f) => f.porTipo.normal },
    { t: `${U.unidadCorta} horario`, n: true, v: (f) => f.porTipo.horario },
    { t: `${U.unidadCorta} festivo`, n: true, v: (f) => f.porTipo.festivo },
    { t: `Pago ${U.unidad}`, n: true, $: true, v: (f) => f.pagoTotes },
    { t: 'Ajuste piso', n: true, $: true, v: (f) => f.ajustePiso },
    { t: 'Pago total', n: true, $: true, v: (f) => f.pagoTotal },
    ...(porDia
      ? [{ t: 'Piso aplicado', v: (f) => (f.aplicaPiso ? 'Sí' : 'No') }]
      : [{ t: 'Días', n: true, v: (f) => f.diasTrabajados }, { t: 'Días c/piso', n: true, v: (f) => f.diasConPiso }]),
  ];
}

function renderPago() {
  const { variedades, porDia, diasCargados, desde, hasta } = ultimoResultado;
  const filas = filasFiltradas();
  const cols = columnasPago(variedades, porDia);
  const suma = (fn) => filas.reduce((s, f) => s + fn(f), 0);
  const trabajadores = new Set(filas.filter((f) => f.trabajador !== SIN_ASIGNAR).map((f) => `${f.contratista}|${f.trabajador}|${f.rut}`)).size;

  $('#kpis').innerHTML = [
    [`Total ${U.unidad}`, fmtN.format(suma((f) => f.totalTotes))],
    ...(U.envase ? [[`Total ${U.envase.nombre.toLowerCase()}`, fmtN.format(suma((f) => f.envases))]] : []),
    ['Total a pagar', fmt$(suma((f) => f.pagoTotal))],
    ['Ajuste por piso', fmt$(suma((f) => f.ajustePiso))],
    ['Trabajadores', fmtN.format(trabajadores)],
    ['Días cargados', fmtN.format(diasCargados.length)],
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');

  const avisos = [];
  if (ultimoResultado.ambos?.length) avisos.push(`⚠ Días con SGA y Pesaje (pueden estar duplicados): ${ultimoResultado.ambos.map(fmtFecha).join(', ')}. Revísalos en "Cargar archivo".`);
  if (!diasCargados.length) avisos.push(`No hay días cargados entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}.`);
  const sinTarifa = [...new Set(filas.flatMap((f) => f.sinTarifa))];
  if (sinTarifa.length) avisos.push(`⚠ Variedades sin tarifa configurada: ${sinTarifa.join(', ')} (tarifa $0). Complétalas en Configuración.`);
  const sinAsignar = filas.filter((f) => f.trabajador === SIN_ASIGNAR).reduce((s, f) => s + f.totalTotes, 0);
  if (sinAsignar) avisos.push(`⚠ ${fmtN.format(sinAsignar)} ${U.unidad} sin trabajador asignado (marcados en amarillo).`);
  for (const c of cambiosEnRango(config, desde, hasta, variedades)) avisos.push(`Cambio de tarifa ${textoCambio(c)}.`);
  const festivos = diasCargados.filter((d) => esFestivoUI(d));
  if (festivos.length) avisos.push(`Días festivos en el periodo: ${festivos.map((d) => `${fmtFecha(d)} (${diaSemana(d)})`).join(', ')}.`);
  $('#pago-aviso').textContent = avisos.join('  ');

  const celda = (c, f) => {
    const val = c.v(f);
    if (c.$) return c.t === 'Ajuste piso' && !val ? '' : (c.t === 'Pago total' ? `<b>${fmt$(val)}</b>` : fmt$(val));
    if (c.n) return val ? fmtN.format(val) : '';
    return esc(val);
  };
  const th = cols.map((c) => `<th class="${c.n ? 'num' : ''}">${esc(c.t)}</th>`).join('');
  filasVisibles = filas;
  const cuerpo = filas.map((f, i) => `<tr ${f.trabajador === SIN_ASIGNAR ? 'class="sin-asignar"' : `class="clicable" data-i="${i}" tabindex="0" title="Ver ficha de ${esc(f.trabajador)}"`}>${
    cols.map((c) => `<td class="${c.n ? 'num' : ''}">${celda(c, f)}</td>`).join('')}</tr>`).join('');
  const primeraNum = cols.findIndex((c) => c.n);
  const pie = filas.length ? `<tr class="total"><td colspan="${primeraNum}">Total</td>${
    cols.slice(primeraNum).map((c) => {
      if (['Días', 'Días c/piso', 'Piso aplicado'].includes(c.t)) return '<td></td>';
      const s = suma(c.v);
      return `<td class="num">${c.$ ? fmt$(s) : fmtN.format(s)}</td>`;
    }).join('')}</tr>` : '';

  $('#tabla-pago').innerHTML = `<thead><tr>${th}</tr></thead><tbody>${cuerpo}</tbody><tfoot>${pie}</tfoot>`;
  $('#btn-exportar').disabled = !filas.length;
}

const esFestivoUI = (fecha) => esFestivo(fecha, config);

/** "Suzi Blue desde 05-12: normal $300 → $350" */
function textoCambio(c) {
  const nombres = { tarifa: 'normal', tarifaHorario: 'horario', tarifaFestivo: 'domingo/feriado' };
  const partes = Object.entries(nombres)
    .filter(([k]) => c.antes[k] !== c.despues[k])
    .map(([k, n]) => `${n} ${fmt$(c.antes[k])} → ${fmt$(c.despues[k])}`);
  return `${c.variedad} desde ${fmtFecha(c.desde).slice(0, 5)}: ${partes.join(', ')}`;
}

// ---------- Exportar: ventana para elegir qué va en el archivo ----------
const CLAVE_EXPORTAR = `exportar-pago-${FUNDO.id}-${U.id}`;
const grupoDe = (c) => (c.$ ? 'valores' : c.n || c.t === 'Piso aplicado' ? 'cantidades' : 'trabajador');
const GRUPOS_EXP = [['trabajador', 'Trabajador'], ['cantidades', 'Cantidades'], ['valores', 'Valores ($)']];
const EXTRAS_EXP = [['totales', 'Fila de totales'], ['resumen', 'Resumen arriba (periodo y totales)'], ['tarifas', 'Hoja de tarifas']];
// Se guarda lo que se desmarcó, así las columnas nuevas (variedades) salen marcadas.
const leerEleccion = () => { try { return new Set(JSON.parse(localStorage.getItem(CLAVE_EXPORTAR)) || []); } catch { return new Set(); } };
const expDlg = $('#exportar');

$('#btn-exportar').addEventListener('click', () => {
  const { variedades, porDia } = ultimoResultado;
  const cols = columnasPago(variedades, porDia);
  const fuera = leerEleccion();
  const caja = (id, t, grupo) => `<label><input type="checkbox" data-col="${esc(id)}" data-grupo="${grupo}" ${fuera.has(id) ? '' : 'checked'} /> ${esc(t)}</label>`;
  $('#exp-grupos').innerHTML = GRUPOS_EXP.map(([g, nombre]) => {
    const deG = cols.filter((c) => grupoDe(c) === g);
    return deG.length ? `<fieldset class="exp-grupo"><legend><label><input type="checkbox" data-todo="${g}" /> ${nombre}</label></legend>
      ${deG.map((c) => caja(c.t, c.t, g)).join('')}</fieldset>` : '';
  }).join('') + `<fieldset class="exp-grupo"><legend>Además</legend>${EXTRAS_EXP.map(([k, t]) => caja(`extra:${k}`, t, 'extra')).join('')}</fieldset>`;
  actualizarGruposExp();
  $('#exp-error').textContent = '';
  expDlg.showModal();
});

function actualizarGruposExp() {
  for (const [g] of GRUPOS_EXP) {
    const todo = expDlg.querySelector(`[data-todo="${g}"]`);
    if (!todo) continue;
    const cs = [...expDlg.querySelectorAll(`[data-col][data-grupo="${g}"]`)];
    const n = cs.filter((c) => c.checked).length;
    todo.checked = n === cs.length;
    todo.indeterminate = n > 0 && n < cs.length;
  }
}
expDlg.addEventListener('change', (e) => {
  const g = e.target.dataset.todo;
  if (g) expDlg.querySelectorAll(`[data-col][data-grupo="${g}"]`).forEach((c) => { c.checked = e.target.checked; });
  actualizarGruposExp();
});
expDlg.querySelectorAll('[data-atajo]').forEach((b) => b.addEventListener('click', () => {
  const at = b.dataset.atajo;
  expDlg.querySelectorAll('[data-col]').forEach((c) => {
    const id = c.dataset.col;
    const g = c.dataset.grupo;
    c.checked = at === 'todo'
      || (at === 'sin-valores' && g !== 'valores' && id !== 'extra:tarifas')
      || (at === 'nombres' && ['Contratista', 'Trabajador', 'RUT'].includes(id));
  });
  actualizarGruposExp();
}));
$('#exp-cancelar').addEventListener('click', () => expDlg.close());
$('#exp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cajas = [...expDlg.querySelectorAll('[data-col]')];
  const elegidas = new Set(cajas.filter((c) => c.checked).map((c) => c.dataset.col));
  if (![...elegidas].some((id) => !id.startsWith('extra:'))) { $('#exp-error').textContent = 'Marca al menos una columna.'; return; }
  localStorage.setItem(CLAVE_EXPORTAR, JSON.stringify(cajas.filter((c) => !c.checked).map((c) => c.dataset.col)));
  expDlg.close();
  await exportarPago(elegidas);
});

async function exportarPago(elegidas) {
  const { variedades, porDia, desde, hasta } = ultimoResultado;
  const cols = columnasPago(variedades, porDia).filter((c) => elegidas.has(c.t));
  const conValores = cols.some((c) => c.$);
  let filas = filasFiltradas();
  // Sin columnas numéricas (p. ej. solo nombres) se deja una fila por persona.
  if (!cols.some((c) => c.n)) {
    const vistas = new Set();
    filas = filas.filter((f) => { const k = cols.map((c) => c.v(f)).join('|'); return !vistas.has(k) && vistas.add(k); });
  }
  const suma = (fn) => filas.reduce((s, f) => s + fn(f), 0);
  const formato = (c) => (c.$ ? X.FORMATO.pesos : ['Días', 'Días c/piso', U.envase?.nombre].includes(c.t) ? X.FORMATO.entero : X.FORMATO.unidad);
  const valor = (c, f) => {
    const v = c.x ? c.x(f) : c.v(f);
    return typeof v === 'number' ? (c.$ ? Math.round(v) : redondear(v)) : v;
  };
  const primeraNum = cols.findIndex((c) => c.n);
  const trabajadores = new Set(filas.filter((f) => f.trabajador !== SIN_ASIGNAR).map((f) => `${f.contratista}|${f.trabajador}|${f.rut}`)).size;
  const resumen = [
    ['Periodo', `${fmtFecha(desde)} a ${fmtFecha(hasta)}`],
    ['Contratista', $('#f-contratista').value || 'Todos'],
    [`Total ${U.unidad}`, redondear(suma((f) => f.totalTotes)), X.FORMATO.unidad],
    ['Trabajadores', trabajadores],
    ...(conValores ? [
      ['Total a pagar', Math.round(suma((f) => f.pagoTotal)), X.FORMATO.pesos],
      ['Ajuste por piso', Math.round(suma((f) => f.ajustePiso)), X.FORMATO.pesos],
    ] : []),
  ];
  const titulo = conValores ? 'Pago de cosecha por trabajador' : cols.some((c) => c.n) ? 'Cosecha por trabajador' : 'Cosecheros';
  const cabecera = [
    X.titulo(`${titulo} — ${U.nombre} · Fundo ${FUNDO.nombre}`, Math.max(cols.length, 4)),
    ...(elegidas.has('extra:resumen') ? [...X.bloque(resumen, cols.length >= 6 ? [1, 1, 2, 2] : [1, 1, 1, 1]), X.filaVacia()] : []),
  ];
  const datos = [
    ...cabecera,
    X.encabezado(cols.map((c) => c.t)),
    ...filas.map((f, i) => X.fila(cols.map((c) => ({ v: valor(c, f), f: c.n ? formato(c) : undefined })), {
      zebra: i % 2 === 1, estilo: f.trabajador === SIN_ASIGNAR ? { backgroundColor: '#fff3d6' } : {},
    })),
    ...(!elegidas.has('extra:totales') ? [] : [X.fila(cols.map((c, i) => {
      if (i === 0) return 'Total';
      if (i < primeraNum || !c.n || ['Días', 'Días c/piso'].includes(c.t)) return '';
      const s = suma(c.v);
      return { v: c.$ ? Math.round(s) : redondear(s), f: formato(c) };
    }), { total: true })]),
  ];

  // Hoja de tarifas usadas
  const nombresT = ['Normal', 'Horario', 'Domingo/feriado'];
  const pisos = Object.entries(config.pisos || {}).filter(([f, m]) => f >= desde && f <= hasta && m).sort();
  const cambios = [...(config.cambiosTarifa || [])].sort((a, b) => a.desde.localeCompare(b.desde));
  const tarifa = (v) => (v === null || v === undefined || v === '' ? '' : Number(v));
  const tarifas = [
    X.titulo(`Tarifas ${U.unidadTarifa}`, 5),
    ...X.bloque([['Tarifa horario desde', config.horario?.desde || 'Sin tarifa de horario']]),
    X.filaVacia(),
    X.encabezado(['Variedad', ...nombresT]),
    ...config.variedades.map((v, i) => X.fila([v.nombre, ...['tarifa', 'tarifaHorario', 'tarifaFestivo'].map((k) => ({ v: tarifa(v[k]), f: X.FORMATO.pesos }))], { zebra: i % 2 === 1 })),
    ...(cambios.length ? [
      X.filaVacia(),
      X.encabezado(['Cambio desde', 'Variedad', ...nombresT]),
      ...cambios.map((c, i) => X.fila([fmtFecha(c.desde), c.variedad, ...['tarifa', 'tarifaHorario', 'tarifaFestivo'].map((k) => ({ v: tarifa(c[k]), f: X.FORMATO.pesos }))], { zebra: i % 2 === 1 })),
    ] : []),
    ...(pisos.length ? [
      X.filaVacia(),
      X.encabezado(['Piso diario', 'Monto']),
      ...pisos.map(([f, m], i) => X.fila([`${fmtFecha(f)} ${diaSemana(f)}`, { v: Number(m), f: X.FORMATO.pesos }], { zebra: i % 2 === 1 })),
    ] : []),
  ];

  const nombre = `${conValores ? 'pago' : cols.some((c) => c.n) ? 'cosecha' : 'cosecheros'}_${FUNDO.id}_${U.id}_${desde}${desde !== hasta ? `_${hasta}` : ''}.xlsx`;
  await X.guardar([
    {
      sheet: conValores ? 'Pago' : cols.some((c) => c.n) ? 'Cosecha' : 'Cosecheros', data: datos, stickyRowsCount: cabecera.length + 1, showGridLines: false,
      columns: X.anchos(cols.map((c) => (c.t === 'Fecha' ? 13 : c.t === 'RUT' ? 13 : c.t === 'Piso aplicado' ? 9 : c.n ? (c.$ ? 14 : 11) : 30))),
    },
    ...(elegidas.has('extra:tarifas') ? [{ sheet: 'Tarifas', data: tarifas, showGridLines: false, columns: X.anchos([22, 18, 14, 14, 16]) }] : []),
  ], nombre);
}

// ---------- Carga de archivos ----------
const sinTildes = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** El SGA pone el fundo (F-Copihue) y el cultivo en el nombre del archivo. */
function validarNombreArchivo(nombre) {
  const n = sinTildes(nombre);
  const fundo = /_f-([a-z]+)_/.exec(n)?.[1];
  if (fundo && fundo !== FUNDO.id) {
    throw new Error(`el archivo es del fundo ${fundo.charAt(0).toUpperCase() + fundo.slice(1)} y estás en el Fundo ${FUNDO.nombre}. No se cargó.`);
  }
  const enNombre = /produccion ([a-z]+)/.exec(n)?.[1] || '';
  const otro = enNombre && !enNombre.startsWith(U.archivo) && Object.values(CULTIVOS).some((c) => enNombre.startsWith(c.archivo));
  if (otro) throw new Error(`el archivo no es de ${U.nombre} (revisa el nombre). No se cargó.`);
}

/** Rechaza archivos cuyo Proyecto es de otro cultivo (p. ej. cerezas en Arándanos). */
function validarCultivo(registros) {
  const ajenos = registros.filter((r) => r.proyecto && !U.proyecto.test(r.proyecto)).length;
  if (ajenos > registros.length / 2) {
    throw new Error(`los registros son de otro cultivo (Proyecto "${registros[0].proyecto}") y estás en ${U.nombre}. No se cargó.`);
  }
}

const zona = $('#zona-archivo');
['dragenter', 'dragover'].forEach((ev) => zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.add('sobre'); }));
['dragleave', 'drop'].forEach((ev) => zona.addEventListener(ev, () => zona.classList.remove('sobre')));
zona.addEventListener('drop', (e) => { e.preventDefault(); procesarArchivos([...e.dataTransfer.files]); });
$('#input-archivo').addEventListener('change', (e) => { procesarArchivos([...e.target.files]); e.target.value = ''; });

function log(html) {
  $('#carga-estado').insertAdjacentHTML('beforeend', `<p>${html}</p>`);
}

async function procesarArchivos(archivos) {
  $('#carga-estado').innerHTML = '';
  for (const archivo of archivos) {
    const t0 = performance.now();
    try {
      validarNombreArchivo(archivo.name);
      const { registros, errores } = parsearArchivoSGA(await archivo.text(), { kgBin: U.kgBin, cuadrillas: U.cuadrillas });
      validarCultivo(registros);
      if (!registros.length) throw new Error('No se encontraron registros.');
      const porFecha = agruparPorFecha(registros);

      config = await leerConfig(); // siempre la versión guardada, para no pisar tarifas
      if (registrarVariedades(registros)) await guardarVariedades(config.variedades);

      for (const [fecha, regs] of porFecha) {
        const r = await guardarDia(fecha, regs, archivo.name);
        log(`✅ <b>${esc(archivo.name)}</b> → ${fmtFecha(fecha)}: ` +
          `<b>${fmtN.format(r.nuevos)}</b> nuevos, <b>${fmtN.format(r.actualizados)}</b> actualizados, ` +
          `${fmtN.format(r.sinCambios)} repetidos sin cambios. Total del día: ${fmtN.format(r.total)} registros.`);
      }
      if (errores.length) log(`⚠ ${errores.length} filas omitidas: ${esc(errores.slice(0, 3).join('; '))}${errores.length > 3 ? '…' : ''}`);
      log(`<span class="aviso">Procesado en ${((performance.now() - t0) / 1000).toFixed(1)} s</span>`);
    } catch (err) {
      console.error(err);
      log(`❌ <b>${esc(archivo.name)}</b>: ${esc(err.message)}`);
    }
  }
  olvidarDetalles();
  renderCargas();
}

/** Agrega a la configuración variedades/cuarteles nuevos detectados. */
function registrarVariedades(registros) {
  let cambio = false;
  for (const r of registros) {
    let v = config.variedades.find((x) => x.nombre === r.variedad);
    if (!v) {
      v = { nombre: r.variedad, tarifa: 0, tarifaHorario: 0, tarifaFestivo: 0, cuarteles: [] };
      config.variedades.push(v);
      cambio = true;
      log(`ℹ Nueva variedad detectada: <b>${esc(r.variedad)}</b>. Configura sus tarifas.`);
    }
    if (r.cuartel && !v.cuarteles.includes(r.cuartel)) {
      v.cuarteles.push(r.cuartel);
      v.cuarteles.sort();
      cambio = true;
    }
  }
  return cambio;
}

const ETIQUETA_ORIGEN = {
  sga: '<span class="etiqueta sga">SGA</span>',
  pesaje: '<span class="etiqueta pesaje">Pesaje</span>',
  ambos: '<span class="etiqueta alerta">SGA + Pesaje</span>',
};
const fmtKgC = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

function detalleOrigen(c) {
  if (origenDia(c) !== 'ambos') return '';
  const t = (x) => `${fmtN.format(x.registros)} reg · ${fmtKgC.format(x.kg)} kg`;
  return `<div class="aviso">SGA ${t(c.origenes.sga)}<br>Pesaje ${t(c.origenes.pesaje)}</div>`;
}

async function renderCargas() {
  const cargas = await listarCargas();
  $('#tabla-cargas').innerHTML = `<thead><tr><th><input type="checkbox" id="sel-todos" title="Seleccionar todos" /></th>
    <th>Fecha</th><th>Origen</th><th class="num">Registros</th>${U.envase ? `<th class="num">Kilos</th><th class="num">${U.envase.nombre}</th>` : `<th class="num">${U.nombreCant}</th>`}
    <th class="num">Trabajadores</th><th>Archivos</th><th>Última carga</th><th></th></tr></thead><tbody>${
    cargas.map((c) => `<tr class="${origenDia(c) === 'ambos' ? 'fila-ambos' : ''}"><td><input type="checkbox" class="sel-dia" value="${esc(c.fecha)}" /></td>
      <td>${fmtFecha(c.fecha)} ${diaSemana(c.fecha)}${esFestivoUI(c.fecha) ? ' <span class="etiqueta festivo">festivo</span>' : ''}</td>
      <td>${ETIQUETA_ORIGEN[origenDia(c)]}${detalleOrigen(c)}</td>
      <td class="num">${fmtN.format(c.registros)}</td>
      ${U.envase ? `<td class="num">${fmtN.format(c.kg || 0)}</td>` : ''}<td class="num">${fmtN.format(c.totes || 0)}</td><td class="num">${c.trabajadores}</td>
      <td>${c.archivos.map(esc).join('<br>')}</td><td>${c.cargadoEn?.toDate?.().toLocaleString('es-CL') || ''}</td>
      <td><button type="button" class="${origenDia(c) === 'ambos' ? '' : 'secundario'}" data-revisar="${esc(c.fecha)}">Revisar</button></td></tr>`).join('')
    || `<tr><td colspan="${U.envase ? 10 : 9}">Sin cargas.</td></tr>`}</tbody>`;
  actualizarSeleccion();
}
$('#tabla-cargas').addEventListener('click', (e) => {
  const f = e.target.closest('[data-revisar]')?.dataset.revisar;
  if (f) abrirRevision(f);
});

function seleccionadas() {
  return [...document.querySelectorAll('.sel-dia:checked')].map((c) => c.value);
}
function actualizarSeleccion() {
  const n = seleccionadas().length;
  $('#btn-borrar-sel').disabled = !n;
  $('#btn-borrar-sel').textContent = n ? `Eliminar seleccionados (${n})` : 'Eliminar seleccionados';
}
$('#tabla-cargas').addEventListener('change', (e) => {
  if (e.target.id === 'sel-todos') document.querySelectorAll('.sel-dia').forEach((c) => { c.checked = e.target.checked; });
  actualizarSeleccion();
});

async function borrar(fechas, descripcion) {
  if (!fechas.length) { $('#borrar-estado').textContent = 'No hay días para eliminar.'; return; }
  $('#borrar-estado').textContent = 'Eliminando…';
  try {
    await eliminarDias(fechas);
    $('#borrar-estado').textContent = `✅ Eliminados ${fechas.length} día(s) ${descripcion}.`;
  } catch (err) {
    $('#borrar-estado').textContent = `❌ ${err.message}`;
  }
  olvidarDetalles();
  await renderCargas();
  if (ultimoResultado) consultar();
}

$('#btn-borrar-sel').addEventListener('click', () => {
  const fechas = seleccionadas();
  if (confirm(`¿Eliminar ${fechas.length} día(s)?\n${fechas.map(fmtFecha).join(', ')}`)) borrar(fechas, 'seleccionados');
});
$('#btn-borrar-rango').addEventListener('click', async () => {
  const desde = $('#b-desde').value;
  const hasta = $('#b-hasta').value;
  if (!desde || !hasta || desde > hasta) { $('#borrar-estado').textContent = 'Indica un rango válido (desde ≤ hasta).'; return; }
  const fechas = await fechasCargadas(desde, hasta);
  if (!fechas.length) { $('#borrar-estado').textContent = 'No hay días cargados en ese rango.'; return; }
  if (confirm(`¿Eliminar ${fechas.length} día(s) entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}?`)) {
    borrar(fechas, `entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}`);
  }
});
$('#btn-borrar-todo').addEventListener('click', async () => {
  const fechas = await fechasCargadas();
  if (!fechas.length) { $('#borrar-estado').textContent = 'No hay días cargados.'; return; }
  const resp = prompt(`Se eliminarán TODOS los datos cargados (${fechas.length} días). La configuración de tarifas, feriados y pisos se mantiene.\n\nEscribe ELIMINAR para confirmar:`);
  if (resp === 'ELIMINAR') borrar(fechas, '(todos)');
  else if (resp !== null) $('#borrar-estado').textContent = 'Cancelado: no escribiste ELIMINAR.';
});

// ---------- App Pesaje ----------
let lotesPesaje = [];
let importandoPesaje = false;
const ESTADO_LOTE = {
  pendiente: '<span class="etiqueta alerta">Pendiente</span>',
  cambiado: '<span class="etiqueta alerta">Cambiado</span>',
  importado: '<span class="etiqueta">Importado</span>',
  eliminado: '<span class="etiqueta alerta">Eliminado</span>',
};
// Lotes que se importan solos: los nuevos y los que el celular volvió a subir (no los eliminados).
const porImportar = (l) => l.estado === 'pendiente' || l.estado === 'cambiado';

function logPesaje(html) {
  $('#pesaje-estado').insertAdjacentHTML('beforeend', `<p>${html}</p>`);
}

/**
 * Importa lotes de Pesaje: agrupa por fecha y celular y guarda cada grupo como
 * una carga más (se combina por número de registro). Devuelve los totales.
 */
async function importarLotes(lotes) {
  const tot = { nuevos: 0, actualizados: 0, sinCambios: 0, dias: new Set() };
  if (!lotes.length) return tot;
  config = await leerConfig();
  const grupos = new Map();
  for (const l of lotes) {
    const k = `${l.fecha}|${l.dispositivo}`;
    if (!grupos.has(k)) grupos.set(k, { fecha: l.fecha, dispositivo: l.dispositivo, regs: [] });
    grupos.get(k).regs.push(...aRegistros(l));
  }
  const todos = [...grupos.values()].flatMap((g) => g.regs);
  if (registrarVariedades(todos)) await guardarVariedades(config.variedades);
  for (const g of [...grupos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    if (!g.regs.length) continue;
    const r = await guardarDia(g.fecha, g.regs, `Pesaje ${g.dispositivo}`);
    tot.nuevos += r.nuevos; tot.actualizados += r.actualizados; tot.sinCambios += r.sinCambios;
    tot.dias.add(g.fecha);
  }
  await marcarImportados(lotes);
  olvidarDetalles();
  return tot;
}

const textoImportacion = (t) => `<b>${fmtN.format(t.nuevos)}</b> nuevos, <b>${fmtN.format(t.actualizados)}</b> actualizados, ` +
  `${fmtN.format(t.sinCambios)} sin cambios en ${t.dias.size} día(s): ${[...t.dias].sort().map(fmtFecha).join(', ')}.`;

// En vivo: al abrir la app y cada vez que un celular sube un lote, se importan
// solos los lotes nuevos o que el celular volvió a subir.
let escuchando = false;
let otraVuelta = false;
let esperaPesaje = null;
function escucharPesaje() {
  if (escuchando) return;
  escuchando = true;
  escucharLotes(() => {
    clearTimeout(esperaPesaje);
    esperaPesaje = setTimeout(importarPesajeEnVivo, 1500); // junta varios lotes seguidos
  });
}

async function importarPesajeEnVivo() {
  if (importandoPesaje) { otraVuelta = true; return; }
  importandoPesaje = true;
  try {
    lotesPesaje = await leerLotes();
    const pendientes = lotesPesaje.filter(porImportar);
    if (!pendientes.length) {
      if (!$('#tab-carga').hidden) renderPesajeTabla();
      return;
    }
    const t = await importarLotes(pendientes);
    const n = t.nuevos + t.actualizados;
    const hora = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const aviso = $('#pesaje-aviso');
    aviso.innerHTML = `📲 ${hora}: se importaron ${fmtN.format(n)} registros de Pesaje (${pendientes.length} lote${pendientes.length === 1 ? '' : 's'}, ${[...t.dias].sort().map(fmtFecha).join(', ')}). <button type="button" class="enlace" data-cerrar>Cerrar</button>`;
    aviso.hidden = false;
    await refrescarTodo();
  } catch (err) {
    console.error('Pesaje:', err);
  } finally {
    importandoPesaje = false;
    if (otraVuelta) { otraVuelta = false; importarPesajeEnVivo(); }
  }
}
$('#pesaje-aviso').addEventListener('click', (e) => { if (e.target.matches('[data-cerrar]')) $('#pesaje-aviso').hidden = true; });

async function refrescarTodo() {
  lotesPesaje = await leerLotes();
  if (!$('#tab-carga').hidden) { renderCargas(); renderPesajeTabla(); }
  await dashListo;
  if (dashboard) await dashboard.actualizarTemporada();
  if (ultimoResultado) consultar();
}

async function renderPesaje() {
  try {
    lotesPesaje = await leerLotes();
    renderPesajeTabla();
  } catch (err) {
    $('#tabla-pesaje').innerHTML = `<tbody><tr><td>❌ ${esc(err.message)}</td></tr></tbody>`;
  }
}

function renderPesajeTabla() {
  const pend = lotesPesaje.filter(porImportar).length;
  $('#btn-pesaje').textContent = pend ? `Importar desde Pesaje (${pend})` : 'Importar desde Pesaje';
  $('#tabla-pesaje').innerHTML = `<thead><tr><th>Fecha</th><th>Lote</th><th>Celular</th><th>Usuario</th><th>Horario</th>
    <th class="num">Registros</th><th class="num">Kilos</th><th>Estado</th><th></th></tr></thead><tbody>${
    lotesPesaje.map((l) => `<tr><td>${fmtFecha(l.fecha)} ${diaSemana(l.fecha)}</td>
      <td>${esc(l.id.split('_').pop())}</td><td>${esc(l.equipo || '')} <span class="aviso">${esc(l.dispositivo || '')}</span></td>
      <td>${esc(l.usuario || '')}</td><td>${esc((l.desde || '').slice(0, 5))}–${esc((l.hasta || '').slice(0, 5))}</td>
      <td class="num">${fmtN.format((l.filas || []).length)}</td><td class="num">${fmtN.format(l.totalKg || 0)}</td>
      <td>${ESTADO_LOTE[l.estado]}${l.importadoEn ? ` <span class="aviso">${new Date(l.importadoEn).toLocaleString('es-CL')}</span>` : ''}</td>
      <td class="botones-lote"><button type="button" class="secundario" data-reimportar="${esc(l.id)}">${['importado', 'eliminado'].includes(l.estado) ? 'Reimportar' : 'Importar'}</button>${
        ['importado', 'cambiado'].includes(l.estado) ? ` <button type="button" class="peligro" data-eliminar-lote="${esc(l.id)}">Eliminar</button>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="9">Aún no hay lotes de Pesaje para este fundo y cultivo.</td></tr>'}</tbody>`;
}

async function importarManual(lotes) {
  if (importandoPesaje) return;
  importandoPesaje = true;
  $('#pesaje-estado').innerHTML = '';
  try {
    if (!lotes.length) { logPesaje('No hay lotes pendientes.'); return; }
    logPesaje('Importando…');
    const t = await importarLotes(lotes);
    $('#pesaje-estado').innerHTML = '';
    logPesaje(`✅ ${lotes.length} lote(s): ${textoImportacion(t)}`);
    await refrescarTodo();
    renderPesajeTabla();
  } catch (err) {
    console.error(err);
    logPesaje(`❌ ${esc(err.message)}`);
  } finally {
    importandoPesaje = false;
  }
}

$('#btn-pesaje').addEventListener('click', async () => {
  lotesPesaje = await leerLotes();
  importarManual(lotesPesaje.filter(porImportar));
});
$('#btn-pesaje-lista').addEventListener('click', renderPesaje);
$('#tabla-pesaje').addEventListener('click', (e) => {
  const idEliminar = e.target.closest('[data-eliminar-lote]')?.dataset.eliminarLote;
  if (idEliminar) { eliminarLote(lotesPesaje.find((l) => l.id === idEliminar), e.target); return; }
  const id = e.target.closest('[data-reimportar]')?.dataset.reimportar;
  const lote = lotesPesaje.find((l) => l.id === id);
  if (!lote) return;
  if (lote.estado === 'eliminado' && !confirm(`Este lote se eliminó. Sus registros volverán a entrar al ${fmtFecha(lote.fecha)}. ¿Reimportar?`)) return;
  if (lote.estado === 'importado' && !confirm(`Este lote ya se importó. Si en el ${fmtFecha(lote.fecha)} se dejó solo el SGA o se quitaron registros, volverán a entrar. ¿Reimportar?`)) return;
  importarManual([lote]);
});

/** Quita del día los registros que entraron desde Pesaje con este lote (los del SGA no se tocan). */
async function eliminarLote(lote, boton) {
  if (!lote) return;
  const n = lote.id.split('_').pop();
  if (!confirm(`¿Eliminar el lote ${n} de Pesaje (${fmtFecha(lote.fecha)}, ${(lote.filas || []).length} registros)?\n\n`
    + 'Se quitan del día solo sus registros de Pesaje; lo del SGA se mantiene. El lote no se vuelve a importar solo '
    + '(se puede Reimportar) y el cambio se puede deshacer en Revisar.')) return;
  boton.disabled = true;
  // Si justo se está importando en vivo, espera a que termine.
  if (importandoPesaje) logPesaje('Esperando a que termine la importación en curso…');
  for (let i = 0; importandoPesaje && i < 240; i++) await new Promise((r) => setTimeout(r, 500));
  importandoPesaje = true;
  $('#pesaje-estado').innerHTML = '';
  try {
    const delLote = new Set(aRegistros(lote).map(claveRegistro));
    const quitar = (await leerDetalle(lote.fecha))
      .filter((r) => origenDe(r) === 'pesaje' && delLote.has(claveRegistro(r))).map(claveRegistro);
    const r = quitar.length ? await modificarDia(lote.fecha, { quitar }, `Eliminar lote ${n} de Pesaje`) : null;
    await marcarEliminado(lote);
    logPesaje(`🗑 Lote ${esc(n)} eliminado: se quitaron ${fmtN.format(r?.quitados || 0)} registro(s) del ${fmtFecha(lote.fecha)}.`);
    lotesPesaje = await leerLotes();
    await refrescarTodo();
    renderPesajeTabla();
  } catch (err) {
    console.error(err);
    logPesaje(`❌ ${esc(err.message)}`);
    boton.disabled = false;
  } finally {
    importandoPesaje = false;
  }
}

// ---------- Configuración ----------
const inputNum = (k, val) => `<input data-k="${k}" type="number" min="0" step="any" value="${val ? esc(val) : ''}" />`;
const btnQuitar = '<button type="button" class="peligro" data-quitar>Quitar</button>';
// En cambios de tarifa el vacío significa "sin cambio" (distinto de 0).
const inputCambio = (k, val) => `<input data-k="${k}" type="number" min="0" step="any" placeholder="sin cambio" value="${val === null || val === undefined ? '' : esc(val)}" />`;
function filaCambio(c = {}) {
  const opciones = [TODAS, ...config.variedades.map((v) => v.nombre)];
  if (c.variedad && !opciones.includes(c.variedad)) opciones.push(c.variedad);
  return `<tr>
    <td data-et="Desde"><input data-k="desde" type="date" value="${esc(c.desde || '')}" /></td>
    <td data-et="Variedad"><select data-k="variedad">${opciones.map((o) => `<option${o === (c.variedad || TODAS) ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></td>
    <td data-et="Tarifa normal ($)">${inputCambio('tarifa', c.tarifa)}</td>
    <td data-et="Tarifa horario ($)">${inputCambio('tarifaHorario', c.tarifaHorario)}</td>
    <td data-et="Tarifa domingo/feriado ($)">${inputCambio('tarifaFestivo', c.tarifaFestivo)}</td>
    <td>${btnQuitar}</td></tr>`;
}

function renderConfig() {
  $('#cfg-horario').value = config.horario?.desde || '';
  $('#tabla-variedades').innerHTML = `<thead><tr><th>Variedad</th><th>Tarifa normal ($)</th><th>Tarifa horario ($)</th>
    <th>Tarifa domingo/feriado ($)</th><th>Cuarteles (separados por coma)</th><th></th></tr></thead><tbody>${
    config.variedades.map((v) => `<tr>
      <td data-et="Variedad"><input data-k="nombre" value="${esc(v.nombre)}" /></td>
      <td data-et="Tarifa normal ($)">${inputNum('tarifa', v.tarifa)}</td>
      <td data-et="Tarifa horario ($)">${inputNum('tarifaHorario', v.tarifaHorario)}</td>
      <td data-et="Tarifa domingo/feriado ($)">${inputNum('tarifaFestivo', v.tarifaFestivo)}</td>
      <td data-et="Cuarteles"><input data-k="cuarteles" value="${esc((v.cuarteles || []).join(', '))}" /></td>
      <td>${btnQuitar}</td></tr>`).join('')}</tbody>`;

  $('#tabla-cambios').innerHTML = `<thead><tr><th>Desde</th><th>Variedad</th><th>Tarifa normal ($)</th><th>Tarifa horario ($)</th>
    <th>Tarifa domingo/feriado ($)</th><th></th></tr></thead><tbody>${
    [...(config.cambiosTarifa || [])].sort((a, b) => b.desde.localeCompare(a.desde)).map(filaCambio).join('')}</tbody>`;

  $('#tabla-feriados').innerHTML = `<thead><tr><th>Fecha</th><th></th></tr></thead><tbody>${
    [...(config.feriados || [])].sort().map((f) => `<tr>
      <td><input data-k="fecha" type="date" value="${esc(f)}" /></td><td>${btnQuitar}</td></tr>`).join('')}</tbody>`;

  const pisos = Object.entries(config.pisos).sort(([a], [b]) => b.localeCompare(a));
  $('#tabla-pisos').innerHTML = `<thead><tr><th>Fecha</th><th>Piso ($)</th><th></th></tr></thead><tbody>${
    pisos.map(([f, m]) => `<tr>
      <td data-et="Fecha"><input data-k="fecha" type="date" value="${esc(f)}" /></td>
      <td data-et="Piso ($)">${inputNum('monto', m)}</td><td>${btnQuitar}</td></tr>`).join('')}</tbody>`;
  $('#config-estado').textContent = '';
}

function leerFormularioConfig() {
  const val = (tr, k) => tr.querySelector(`[data-k=${k}]`).value;
  const variedades = [...$('#tabla-variedades').querySelectorAll('tbody tr')].map((tr) => ({
    nombre: val(tr, 'nombre').trim(),
    tarifa: Number(val(tr, 'tarifa')) || 0,
    tarifaHorario: Number(val(tr, 'tarifaHorario')) || 0,
    tarifaFestivo: Number(val(tr, 'tarifaFestivo')) || 0,
    cuarteles: val(tr, 'cuarteles').split(',').map((s) => s.trim()).filter(Boolean),
  })).filter((v) => v.nombre);
  const feriados = [...new Set([...$('#tabla-feriados').querySelectorAll('tbody tr')].map((tr) => val(tr, 'fecha')).filter(Boolean))].sort();
  const pisos = {};
  $('#tabla-pisos').querySelectorAll('tbody tr').forEach((tr) => {
    const f = val(tr, 'fecha');
    const m = Number(val(tr, 'monto')) || 0;
    if (f && m > 0) pisos[f] = m;
  });
  const numONull = (v) => (v === '' ? null : Number(v) || 0);
  const cambiosTarifa = [...$('#tabla-cambios').querySelectorAll('tbody tr')].map((tr) => ({
    desde: val(tr, 'desde'),
    variedad: val(tr, 'variedad'),
    tarifa: numONull(val(tr, 'tarifa')),
    tarifaHorario: numONull(val(tr, 'tarifaHorario')),
    tarifaFestivo: numONull(val(tr, 'tarifaFestivo')),
  })).filter((c) => c.desde && (c.tarifa !== null || c.tarifaHorario !== null || c.tarifaFestivo !== null));
  return { variedades, horario: { desde: $('#cfg-horario').value || '' }, feriados, pisos, cambiosTarifa };
}

$('#btn-add-variedad').addEventListener('click', () => {
  $('#tabla-variedades tbody').insertAdjacentHTML('beforeend', `<tr>
    <td data-et="Variedad"><input data-k="nombre" /></td><td data-et="Tarifa normal ($)">${inputNum('tarifa')}</td>
    <td data-et="Tarifa horario ($)">${inputNum('tarifaHorario')}</td><td data-et="Tarifa domingo/feriado ($)">${inputNum('tarifaFestivo')}</td>
    <td data-et="Cuarteles"><input data-k="cuarteles" /></td><td>${btnQuitar}</td></tr>`);
});
$('#btn-copiar-tarifas').addEventListener('click', () => {
  const filas = [...$('#tabla-variedades').querySelectorAll('tbody tr')];
  if (filas.length < 2) return;
  for (const k of ['tarifa', 'tarifaHorario', 'tarifaFestivo']) {
    const valor = filas[0].querySelector(`[data-k=${k}]`).value;
    filas.slice(1).forEach((tr) => { tr.querySelector(`[data-k=${k}]`).value = valor; });
  }
  $('#config-estado').textContent = 'Tarifas copiadas a todas las variedades. Recuerda guardar.';
});
$('#btn-add-cambio').addEventListener('click', () => {
  $('#tabla-cambios tbody').insertAdjacentHTML('afterbegin', filaCambio({ desde: $('#f-hasta').value }));
});
$('#btn-add-feriado').addEventListener('click', () => {
  $('#tabla-feriados tbody').insertAdjacentHTML('afterbegin', `<tr>
    <td><input data-k="fecha" type="date" /></td><td>${btnQuitar}</td></tr>`);
});
$('#btn-add-piso').addEventListener('click', () => {
  $('#tabla-pisos tbody').insertAdjacentHTML('afterbegin', `<tr>
    <td data-et="Fecha"><input data-k="fecha" type="date" value="${esc($('#f-hasta').value)}" /></td>
    <td data-et="Piso ($)">${inputNum('monto')}</td><td>${btnQuitar}</td></tr>`);
});
$('#tab-config').addEventListener('click', (e) => {
  if (e.target.hasAttribute('data-quitar')) e.target.closest('tr').remove();
});
$('#btn-guardar-config').addEventListener('click', async () => {
  if (!$('#tabla-variedades tbody')) return; // la configuración aún no se ha mostrado
  try {
    config = leerFormularioConfig();
    await guardarConfig(config);
    renderConfig();
    $('#config-estado').textContent = '✅ Configuración guardada.';
    if (ultimoResultado) consultar();
  } catch (err) {
    $('#config-estado').textContent = `❌ ${err.message}`;
  }
});
