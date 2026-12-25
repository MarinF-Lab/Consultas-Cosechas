// Trabajadores del fundo: todos los registrados en cerezas y arándanos, con su ficha detallada.
import { alCambiarSesion } from './sesion.js';
import { CULTIVOS, FUNDO, FUNDOS, GENERAL, redondearCon } from './cultivo.js';
import { calcularPagoDia, SIN_ASIGNAR } from './calculo.js';
import { leerConfig, leerDias, leerDetalle } from './datos.js';
import * as X from './excel.js';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { abrirMenu, alMenu } from './menu.js';
import { db } from './firebase.js';
import {
  ajustesDe, claveDe, correccionesActuales, cuerpoDe, leerRut,
  COL_CORRECCIONES, COL_ENROLAMIENTOS,
} from './ajustes.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt0 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const fmt$ = (n) => `$${fmt0.format(Math.round(n))}`;
const fmtFecha = (iso) => iso.split('-').reverse().join('-');
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaSemana = (iso) => DIAS_SEMANA[new Date(`${iso}T12:00:00`).getDay()];
const r2 = (x) => Math.round(x * 100) / 100;
const NOMBRE_CULTIVO = { cerezas: 'Cerezas', arandanos: 'Arándanos' };
const COLOR = { principal: '#2e6b4f', claro: '#e7f2ec' };

// ---------- Identidad ----------
// En el Resumen general (/general/trabajadores) se juntan ambos fundos, solo lectura y sin valores.
const FUNDOS_PAGINA = GENERAL ? Object.values(FUNDOS).filter((f) => f.trabajadores) : [FUNDO];
const NOMBRE_FUNDO = Object.fromEntries(Object.values(FUNDOS).map((f) => [f.id, f.nombre]));
document.title = GENERAL ? 'Trabajadores · Resumen general' : `Trabajadores · ${FUNDO.nombre}`;
document.querySelectorAll('[data-fundo]').forEach((el) => {
  el.textContent = GENERAL ? FUNDOS_PAGINA.map((f) => f.nombre).join(' + ') : `Fundo ${FUNDO.nombre}`;
});
if (GENERAL) {
  document.body.classList.add('solo-lectura');
  const cultivo = new URLSearchParams(location.search).get('cultivo') || 'cerezas';
  $('.barra .titulo').insertAdjacentHTML('afterend', `<nav><a class="tab" href="/general?cultivo=${encodeURIComponent(cultivo)}">Dashboard</a><button class="tab activo" type="button">Trabajadores</button></nav>`);
  document.querySelectorAll('.pestanas [data-vista="ingresos"], .pestanas [data-vista="historial"], #t-valores, #ficha-valores, #ficha-editar, #ficha-eliminar, #ficha-correcciones')
    .forEach((el) => { el.hidden = true; });
  document.querySelectorAll('.pista').forEach((el) => { el.textContent = 'Toca un trabajador para ver su ficha. Solo lectura: para corregir datos entra a Trabajadores de cada fundo.'; });
  $('#t-fundo-caja').hidden = false;
}
{
  const r = document.documentElement.style;
  r.setProperty('--rojo', COLOR.principal);
  r.setProperty('--rojo-claro', COLOR.claro);
}
X.usarColores(COLOR.principal, COLOR.claro);

// ---------- Valores (pago): ocultos por defecto, igual que en la ficha de pago ----------
const CLAVE_VALORES = 'ficha-ocultar-valores';
let ocultarValores = GENERAL || localStorage.getItem(CLAVE_VALORES) !== '0';
function botonesValores() {
  document.querySelectorAll('#t-valores, #ficha-valores').forEach((b) => {
    b.textContent = ocultarValores ? 'Mostrar valores' : 'Ocultar valores';
    b.setAttribute('aria-pressed', String(ocultarValores));
    b.classList.toggle('activo', ocultarValores);
  });
}
document.querySelectorAll('#t-valores, #ficha-valores').forEach((b) => b.addEventListener('click', () => {
  ocultarValores = GENERAL || !ocultarValores;
  localStorage.setItem(CLAVE_VALORES, ocultarValores ? '1' : '0');
  botonesValores();
  if (registros.length) renderLista();
  if ($('#ficha').open) renderFicha();
}));
botonesValores();

// ---------- Datos ----------
// Un registro por trabajador, día, cultivo y contratista, con las correcciones y el contratista
// de las pulseras ya aplicados (ver ajustes.js). cantidad: totes (cerezas) o bandejas (arándanos);
// kilos: solo arándanos.
let registros = [];
let trabajadores = [];  // agregados por persona
let temporada = { desde: '', hasta: '' };
let fuentes = [];       // por cultivo: { c, config, dias } con el resumen original de la planilla
let ingresos = [];      // grabaciones de pulsera (app Enrolamiento), más recientes primero
let ingresosListos = false;
let usuarioActual = null;
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

alCambiarSesion(async (usuario) => {
  if (!usuario) { location.replace('/'); return; }
  usuarioActual = usuario;
  $('#vista-app').hidden = false;
  await cargar();
});

async function cargar() {
  try {
    const pares = FUNDOS_PAGINA.flatMap((f) => [CULTIVOS.cerezas, CULTIVOS.arandanos].map((c) => [f, c]));
    fuentes = await Promise.all(pares.map(async ([f, c]) => {
      const [config, dias] = await Promise.all([leerConfig(c, f), leerDias('0000-00-00', '9999-99-99', c, f)]);
      return { c, f, aj: ajustesDe(f), config, dias };
    }));
    FUNDOS_PAGINA.forEach((f) => ajustesDe(f).alCambiarAjustes(refrescar));
    cosechaLista = true;
    refrescar();
    datosListos = true;
    if (rutPendiente) { const t = rutPendiente; rutPendiente = null; buscarPorPulsera(t); }
    abrirDesdeEnlace();
  } catch (err) {
    console.error(err);
    $('#t-aviso').textContent = `Error al leer los datos: ${err.message}`;
  }
}

function construirRegistros() {
  registros = fuentes.flatMap(({ c, f, aj, config, dias }) => dias.flatMap((d) =>
    calcularPagoDia(aj.ajustarResumen(d.resumenPlanilla || [], d.fecha), d.fecha, config, c).map((p) => ({
      fundo: f.id, cultivo: c.id, fecha: d.fecha, contratista: p.contratista, trabajador: p.trabajador, rut: p.rut || '',
      cantidad: c.envase ? p.envases : p.totalTotes,
      kilos: c.campoPago === 'pesoNeto' ? redondearCon(p.totalTotes, c) : null,
      pago: p.pagoTotal, ajuste: p.ajustePiso, aplicaPiso: p.aplicaPiso, sinTarifa: p.sinTarifa,
      origenes: p.origenes || [], editado: p.editado, porPulsera: p.porPulsera,
    })))).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const fechas = registros.map((r) => r.fecha);
  temporada = { desde: fechas[0] || '', hasta: fechas[fechas.length - 1] || '' };
}

// Problemas que quedan después de las correcciones.
function problemasDe(r) {
  const p = [];
  if (r.trabajador === SIN_ASIGNAR) p.push('Sin nombre');
  if (!r.rut) p.push('Sin RUT');
  if (r.contratista === SIN_ASIGNAR) p.push('Sin contratista');
  return p;
}

// Lo que decía la planilla, cuando es distinto de lo que se muestra.
function textoPlanilla(r) {
  const partes = new Set();
  for (const o of r.origenes || []) {
    if (o.contratista !== r.contratista) partes.add(o.contratista);
    if (o.rut !== r.rut) partes.add(o.rut ? `RUT ${o.rut}` : 'sin RUT');
    if (o.trabajador !== r.trabajador) partes.add(o.trabajador === SIN_ASIGNAR ? 'sin nombre' : o.trabajador);
  }
  return [...partes].join(', ');
}
let cosechaLista = false;
let claveSiguiente = null;  // ficha a mostrar después de guardar una corrección

// Recalcula todo cuando llegan los datos de cosecha o cambian correcciones o pulseras.
function refrescar() {
  if (!cosechaLista) return;
  ingresos = FUNDOS_PAGINA.flatMap((f) => ajustesDe(f).ingresosActuales().map((i) => ({ ...i, fundo: f.id })))
    .sort((a, b) => `${b.fecha} ${b.hora || ''}`.localeCompare(`${a.fecha} ${a.hora || ''}`));
  ingresosListos = true;
  construirRegistros();
  agrupar();
  llenarContratistas();
  llenarEmpleadores();
  llenarListaContratistas();
  renderLista();
  renderIngresos();
  renderContratistas();
  renderHistorial();
  if (ficha && $('#ficha').open) {
    const clave = claveSiguiente || ficha.clave;
    claveSiguiente = null;
    ficha = trabajadores.find((t) => t.clave === clave) || trabajadores.find((t) => t.clave === ficha.clave) || ficha;
    const sel = $('#fi-contratista').value;
    $('#fi-contratista').innerHTML = '<option value="">Todos</option>' + [...ficha.contratistas].sort().map((c) => `<option>${esc(c)}</option>`).join('');
    $('#fi-contratista').value = ficha.contratistas.has(sel) ? sel : '';
    renderFicha();
  }
}

function agrupar() {
  const mapa = new Map();
  for (const r of registros) {
    const k = claveDe(r);
    let t = mapa.get(k);
    if (!t) {
      t = { clave: k, rut: r.rut, nombre: '', nombres: new Set(), contratistas: new Set(), cultivos: new Set(), fundos: new Set(),
        fechas: new Set(), primero: r.fecha, ultimo: r.fecha, totes: 0, kilos: 0, bandejas: 0, pago: 0, problemas: new Set(),
        editado: false, origenes: new Set() };
      mapa.set(k, t);
    }
    t.nombres.add(r.trabajador);
    if (!t.nombre && r.trabajador !== SIN_ASIGNAR) t.nombre = r.trabajador;
    problemasDe(r).forEach((x) => t.problemas.add(x));
    if (r.editado) t.editado = true;
    for (const o of r.origenes) t.origenes.add(claveDe(o));
    t.contratistas.add(r.contratista);
    t.cultivos.add(r.cultivo);
    t.fundos.add(r.fundo);
    t.fechas.add(r.fecha);
    t.ultimo = r.fecha;
    if (r.cultivo === 'cerezas') t.totes += r.cantidad;
    else { t.kilos += r.kilos; t.bandejas += r.cantidad; }
    t.pago += r.pago;
  }
  // Pulseras: se asocian por RUT (sin dígito verificador). Los RUT enrolados que aún no
  // tienen cosecha se agregan a la lista para poder encontrarlos.
  const porCuerpo = new Map();
  for (const i of ingresos) {
    const c = i.cuerpo || cuerpoDe(i.rut);
    (porCuerpo.get(c) || porCuerpo.set(c, []).get(c)).push(i);
  }
  for (const t of mapa.values()) {
    if (!t.nombre) {
      const enPulsera = (porCuerpo.get(cuerpoDe(t.rut)) || [])[0]?.nombre;
      t.nombre = enPulsera || (t.rut ? '(Sin nombre)' : `(Sin nombre ni RUT) · ${[...t.contratistas][0] || ''}`);
    }
    t.ingresos = (t.rut && porCuerpo.get(cuerpoDe(t.rut))) || [];
    if (t.rut) porCuerpo.delete(cuerpoDe(t.rut));
  }
  for (const [c, lista] of porCuerpo) {
    const ultimo = lista[0];
    mapa.set(`pulsera:${c}`, {
      clave: `pulsera:${c}`, rut: ultimo.rut, nombre: ultimo.nombre || '', nombres: new Set([ultimo.nombre]),
      contratistas: new Set(), cultivos: new Set(), fundos: new Set(lista.map((i) => i.fundo).filter(Boolean)), fechas: new Set(), primero: '', ultimo: '',
      totes: 0, kilos: 0, bandejas: 0, pago: 0, sinCosecha: true, ingresos: lista, problemas: new Set(), editado: false, origenes: new Set(),
    });
  }
  trabajadores = [...mapa.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
}

const textoPulsera = (t) => (t.ingresos.length ? `${t.ingresos[0].empleador} · ${fmtFecha(t.ingresos[0].fecha)}` : '');

const textoFundo = (t) => (t.fundos.size > 1 ? 'Ambos' : NOMBRE_FUNDO[[...t.fundos][0]] || '');

const textoCultivo = (t) => (t.cultivos.size > 1 ? 'Ambos' : NOMBRE_CULTIVO[[...t.cultivos][0]] || 'Sin cosecha');

function llenarContratistas() {
  const lista = [...new Set(registros.map((r) => r.contratista))].sort();
  $('#t-contratista').innerHTML = '<option value="">Todos</option>' + lista.map((c) => `<option>${esc(c)}</option>`).join('');
}

// ---------- Lista ----------
['#t-buscar', '#t-contratista', '#t-cultivo', '#t-pulsera', '#t-estado', '#t-fundo'].forEach((s) => $(s).addEventListener('input', renderLista));
$('#t-filtros').addEventListener('submit', (e) => e.preventDefault());

function filtrados() {
  const buscar = $('#t-buscar').value.trim().toLowerCase();
  const contratista = $('#t-contratista').value;
  const cultivo = $('#t-cultivo').value;
  const pulsera = $('#t-pulsera').value;
  const estado = $('#t-estado').value;
  const fundo = $('#t-fundo').value;
  return trabajadores.filter((t) => {
    if (fundo === 'ambos' && t.fundos.size < 2) return false;
    if (fundo && fundo !== 'ambos' && !t.fundos.has(fundo)) return false;
    if (estado === 'mal' && !t.problemas.size) return false;
    if (estado === 'bien' && t.problemas.size) return false;
    if (estado === 'editados' && !t.editado) return false;
    if (estado === 'multi' && t.contratistas.size < 2) return false;
    if (['Sin nombre', 'Sin RUT', 'Sin contratista'].includes(estado) && !t.problemas.has(estado)) return false;
    if (pulsera === 'con' && !t.ingresos.length) return false;
    if (pulsera === 'sin' && t.ingresos.length) return false;
    if (pulsera === 'sin-cosecha' && !t.sinCosecha) return false;
    if (buscar && !t.nombre.toLowerCase().includes(buscar) && !t.rut.toLowerCase().includes(buscar)) return false;
    if (contratista && !t.contratistas.has(contratista)) return false;
    if (cultivo === 'ambos' && t.cultivos.size < 2) return false;
    if (cultivo === 'cerezas' || cultivo === 'arandanos') { if (!t.cultivos.has(cultivo)) return false; }
    if (cultivo === 'solo-cerezas' && (t.cultivos.size > 1 || !t.cultivos.has('cerezas'))) return false;
    if (cultivo === 'solo-arandanos' && (t.cultivos.size > 1 || !t.cultivos.has('arandanos'))) return false;
    return true;
  });
}

// Indicadores que filtran la lista: cada uno fija un valor en uno de los filtros de arriba.
const KPIS_LISTA = [
  { id: 'todos', t: 'Trabajadores' },
  ...(GENERAL ? [
    ...FUNDOS_PAGINA.map((f) => ({ id: `f-${f.id}`, t: `En ${f.nombre}`, sel: '#t-fundo', v: f.id, f: (t) => t.fundos.has(f.id) })),
    { id: 'f-ambos', t: 'En ambos fundos', sel: '#t-fundo', v: 'ambos', f: (t) => t.fundos.size > 1 },
  ] : []),
  { id: 'cerezas', t: 'En cerezas', sel: '#t-cultivo', v: 'cerezas', f: (t) => t.cultivos.has('cerezas') },
  { id: 'arandanos', t: 'En arándanos', sel: '#t-cultivo', v: 'arandanos', f: (t) => t.cultivos.has('arandanos') },
  { id: 'ambos', t: 'En ambos', sel: '#t-cultivo', v: 'ambos', f: (t) => t.cultivos.size > 1 },
  { id: 'multi', t: 'Con más de un contratista', sel: '#t-estado', v: 'multi', f: (t) => t.contratistas.size > 1 },
  { id: 'pulsera', t: 'Con pulsera', sel: '#t-pulsera', v: 'con', f: (t) => t.ingresos.length },
  { id: 'mal', t: 'Mal ingresados', sel: '#t-estado', v: 'mal', f: (t) => t.problemas.size },
  { id: 'editados', t: 'Editados', sel: '#t-estado', v: 'editados', f: (t) => t.editado },
];
const FILTROS_LISTA = ['#t-buscar', '#t-contratista', '#t-cultivo', '#t-pulsera', '#t-estado', '#t-fundo'];
const kpiActivo = (k) => (k.sel ? $(k.sel).value === k.v : FILTROS_LISTA.every((s) => !$(s).value));
$('#t-kpis').addEventListener('click', (e) => {
  const k = KPIS_LISTA.find((x) => x.id === e.target.closest('[data-kpi]')?.dataset.kpi);
  if (!k) return;
  // Un indicador a la vez: reemplaza al anterior (se mantienen la búsqueda y el contratista).
  const activo = kpiActivo(k);
  (k.sel ? ['#t-cultivo', '#t-pulsera', '#t-estado', '#t-fundo'] : FILTROS_LISTA).forEach((s) => { $(s).value = ''; });
  if (k.sel && !activo) $(k.sel).value = k.v;
  renderLista();
});

function columnasLista() {
  return [
    { t: 'RUT', v: (t) => t.rut },
    { t: 'Nombre', v: (t) => t.nombre },
    ...(GENERAL ? [{ t: 'Fundo', v: textoFundo }] : []),
    { t: 'Contratistas', v: (t) => [...t.contratistas].join(', '), ancho: 34 },
    { t: 'Cultivo', v: textoCultivo },
    { t: 'Días', n: true, v: (t) => t.fechas.size },
    { t: 'Primer día', v: (t) => fmtFecha(t.primero) },
    { t: 'Último día', v: (t) => fmtFecha(t.ultimo) },
    { t: 'Totes cereza', n: true, v: (t) => t.totes },
    { t: 'Kilos arándano', n: true, kg: true, v: (t) => r2(t.kilos) },
    { t: 'Bandejas', n: true, v: (t) => t.bandejas },
    ...(ocultarValores ? [] : [{ t: 'Pago total', n: true, $: true, v: (t) => t.pago }]),
    { t: 'Pulsera', v: textoPulsera, ancho: 26 },
    { t: 'Revisar', v: (t) => [...t.problemas].join(', '), ancho: 24 },
  ];
}

let visibles = [];
function renderLista() {
  const lista = filtrados();
  visibles = lista;
  const cuenta = (fn) => trabajadores.filter(fn).length;
  $('#t-kpis').innerHTML = KPIS_LISTA.map((k) => `<button type="button" class="kpi filtro${kpiActivo(k) ? ' activo' : ''}" data-kpi="${k.id}"
    aria-pressed="${kpiActivo(k)}" title="${k.sel ? 'Filtrar la lista' : 'Quitar los filtros'}"><span>${k.t}</span><b>${fmt0.format(k.f ? cuenta(k.f) : trabajadores.length)}</b></button>`).join('');
  $('#t-aviso').textContent = registros.length
    ? `Temporada ${fmtFecha(temporada.desde)} a ${fmtFecha(temporada.hasta)} · mostrando ${fmt0.format(lista.length)} de ${fmt0.format(trabajadores.length)}.`
    : 'Aún no hay días cargados en este fundo.';

  const cols = columnasLista();
  const celda = (c, t) => {
    const v = c.v(t);
    if (c.$) return fmt$(v);
    if (c.n) return v ? (c.kg ? fmt2.format(v) : fmt0.format(v)) : '';
    if (c.t === 'Cultivo') return `<span class="etq ${v === 'Ambos' ? 'ambos' : v === 'Cerezas' ? 'cerezas' : v === 'Arándanos' ? 'arandanos' : 'nada'}">${esc(v)}</span>`;
    if (c.t === 'Fundo') return v ? `<span class="etq ${v === 'Ambos' ? 'ambos' : 'fundo'}">${esc(v)}</span>` : '';
    if (c.t === 'Pulsera') return v ? `<span class="etq pulsera">${esc(v)}</span>` : '';
    if (c.t === 'Revisar') return [...t.problemas].map((x) => `<span class="etq revisar">${esc(x)}</span>`).concat(t.editado ? ['<span class="etq editado">Editado</span>'] : []).join(' ');
    return esc(v);
  };
  $('#t-tabla').innerHTML = `<thead><tr>${cols.map((c) => `<th class="${c.n ? 'num' : ''}">${c.t}</th>`).join('')}</tr></thead>
    <tbody>${lista.map((t, i) => `<tr class="clicable" data-i="${i}" tabindex="0" title="Ver ficha de ${esc(t.nombre)}">${
      cols.map((c) => `<td class="${c.n ? 'num' : ''}${c.ancho ? ' envolver' : ''}">${celda(c, t)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  $('#t-exportar').disabled = !lista.length;
}

function menuTrabajador(e, t) {
  const items = [{ t: 'Ver ficha', fn: () => abrirFicha(t) }];
  if (!t.sinCosecha) {
    items.push({ t: 'Editar datos', fn: () => { abrirFicha(t); abrirEditar(); } });
    items.push({ t: 'Eliminar trabajador', peligro: true, fn: () => abrirAccion('eliminar-trabajador', t) });
  }
  abrirMenu(e, items, `${t.nombre}${t.rut ? ` · ${t.rut}` : ''}`);
}
$('#t-tabla').addEventListener('click', (e) => {
  const t = visibles[e.target.closest('tbody tr[data-i]')?.dataset.i];
  if (t) abrirFicha(t);
});
(GENERAL ? () => {} : alMenu)($('#t-tabla'), 'tbody tr[data-i]', (e, tr) => { const t = visibles[tr.dataset.i]; if (t) menuTrabajador(e, t); });
$('#t-tabla').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-i]')) e.target.click();
});

$('#t-exportar').addEventListener('click', async () => {
  const lista = filtrados();
  const cols = columnasLista();
  const datos = [
    X.titulo(`Trabajadores — Fundo ${FUNDO.nombre}`, cols.length),
    ...X.bloque([
      ['Temporada', `${fmtFecha(temporada.desde)} a ${fmtFecha(temporada.hasta)}`],
      ['Trabajadores', lista.length],
      ['Contratista', $('#t-contratista').value || 'Todos'],
      ['Cultivo', $('#t-cultivo').selectedOptions[0].textContent],
    ], [1, 2, 2, 2]),
    X.filaVacia(),
    X.encabezado(cols.map((c) => c.t)),
    ...lista.map((t, i) => X.fila(cols.map((c) => ({ v: c.v(t), f: c.$ ? X.FORMATO.pesos : c.kg ? X.FORMATO.kg : X.FORMATO.entero })), { zebra: i % 2 === 1 })),
  ];
  await X.guardar([{
    sheet: 'Trabajadores', data: datos, stickyRowsCount: 5, showGridLines: false,
    columns: X.anchos(cols.map((c) => (c.ancho || (c.t === 'Nombre' ? 28 : c.n ? 13 : 12)))),
  }], `trabajadores_${FUNDO.id}.xlsx`);
});

// ---------- Ficha detallada ----------
let ficha = null;            // trabajador abierto
const abiertos = new Set();  // filas desplegadas (fecha|cultivo|contratista)
const detalles = new Map();  // fecha|cultivo → entregas del día

const dlg = $('#ficha');
$('#ficha-cerrar').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
$('#ficha-filtros').addEventListener('submit', (e) => { e.preventDefault(); renderFicha(); });
['#fi-contratista', '#fi-cultivo'].forEach((s) => $(s).addEventListener('change', renderFicha));
$('#ficha-temporada').addEventListener('click', () => {
  $('#fi-desde').value = temporada.desde;
  $('#fi-hasta').value = temporada.hasta;
  renderFicha();
});
$('#ficha-tabla').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-fila]');
  if (tr) alternar(tr.dataset.fila);
});
$('#ficha-exportar').addEventListener('click', exportarFicha);

function abrirFicha(t) {
  ficha = t;
  abiertos.clear();
  $('#fi-desde').value = temporada.desde;
  $('#fi-hasta').value = temporada.hasta;
  $('#fi-contratista').innerHTML = '<option value="">Todos</option>' + [...t.contratistas].sort().map((c) => `<option>${esc(c)}</option>`).join('');
  $('#fi-cultivo').value = '';
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.ficha-caja').scrollTop = 0;
  renderFicha();
}

function filasFicha() {
  const desde = $('#fi-desde').value || '0000';
  const hasta = $('#fi-hasta').value || '9999';
  const contratista = $('#fi-contratista').value;
  const cultivo = $('#fi-cultivo').value;
  return registros.filter((r) => claveDe(r) === ficha.clave && r.fecha >= desde && r.fecha <= hasta
    && (!contratista || r.contratista === contratista) && (!cultivo || r.cultivo === cultivo));
}

const idFila = (r) => `${r.fecha}|${r.cultivo}|${r.fundo}|${r.contratista}`;
const etqFundo = (r) => (GENERAL ? ` <span class="etq fundo">${esc(NOMBRE_FUNDO[r.fundo])}</span>` : '');
const unidadDe = (cultivo) => (cultivo === 'cerezas' ? 'totes' : 'bandejas');

function renderFicha() {
  if (!ficha) return;
  const t = ficha;
  $('#ficha-nombre').textContent = t.nombre;
  $('#ficha-sub').textContent = [t.rut && `RUT ${t.rut}`, t.sinCosecha ? 'Con pulsera, sin registros de cosecha' : textoCultivo(t),
    GENERAL && textoFundo(t) && `Fundo: ${textoFundo(t)}`, [...t.contratistas].join(', ')].filter(Boolean).join(' · ');
  const filas = filasFicha();
  const suma = (lista, fn) => lista.reduce((s, r) => s + fn(r), 0);
  const cer = filas.filter((r) => r.cultivo === 'cerezas');
  const ara = filas.filter((r) => r.cultivo === 'arandanos');
  const dias = (lista) => new Set(lista.map((r) => r.fecha)).size;

  $('#ficha-kpis').innerHTML = [
    ['Días trabajados', fmt0.format(dias(filas))],
    ['Contratistas', fmt0.format(new Set(filas.map((r) => r.contratista)).size)],
    ...(cer.length ? [['Totes cereza', `${fmt0.format(suma(cer, (r) => r.cantidad))} <small>(${dias(cer)} días)</small>`]] : []),
    ...(ara.length ? [
      ['Kilos arándano', `${fmt2.format(r2(suma(ara, (r) => r.kilos)))} <small>(${dias(ara)} días)</small>`],
      ['Bandejas', fmt0.format(suma(ara, (r) => r.cantidad))],
    ] : []),
    ...(ocultarValores ? [] : [
      ['Pago total', fmt$(suma(filas, (r) => r.pago))],
      ['Ajuste por piso', fmt$(suma(filas, (r) => r.ajuste))],
    ]),
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');

  // Resumen por cultivo y contratista
  const grupos = new Map();
  for (const r of filas) {
    const k = `${r.cultivo}|${r.fundo}|${r.contratista}`;
    const g = grupos.get(k) || grupos.set(k, { fundo: r.fundo, cultivo: r.cultivo, contratista: r.contratista, fechas: [], cantidad: 0, kilos: 0, pago: 0 }).get(k);
    g.fechas.push(r.fecha); g.cantidad += r.cantidad; g.kilos += r.kilos || 0; g.pago += r.pago;
  }
  $('#ficha-partes').innerHTML = grupos.size ? `<table class="partes-tabla"><thead><tr><th>Cultivo</th><th>Contratista</th><th class="num">Días</th><th>Desde</th><th>Hasta</th><th class="num">Cantidad</th><th class="num">Kilos</th>${ocultarValores ? '' : '<th class="num">Pago</th>'}</tr></thead><tbody>${
    [...grupos.values()].map((g) => `<tr><td><span class="etq ${g.cultivo}">${NOMBRE_CULTIVO[g.cultivo]}</span>${etqFundo(g)}</td><td>${esc(g.contratista)}</td>
      <td class="num">${new Set(g.fechas).size}</td><td>${fmtFecha(g.fechas[0])}</td><td>${fmtFecha(g.fechas[g.fechas.length - 1])}</td>
      <td class="num">${fmt0.format(g.cantidad)} ${unidadDe(g.cultivo)}</td><td class="num">${g.cultivo === 'arandanos' ? fmt2.format(r2(g.kilos)) : ''}</td>
      ${ocultarValores ? '' : `<td class="num">${fmt$(g.pago)}</td>`}</tr>`).join('')}</tbody></table>` : '';

  const sinTarifa = [...new Set(filas.flatMap((r) => r.sinTarifa))];
  $('#ficha-aviso').textContent = filas.length
    ? `Toca un día para ver sus entregas.${!ocultarValores && sinTarifa.length ? `  ⚠ Variedades sin tarifa: ${sinTarifa.join(', ')}.` : ''}`
    : 'Sin entregas con estos filtros.';

  renderTablaFicha(filas);
  renderIngresosFicha();
  renderCorrecciones();
  $('#ficha-exportar').disabled = !filas.length;
  $('#ficha-editar').disabled = Boolean(ficha.sinCosecha);
  $('#ficha-eliminar').disabled = Boolean(ficha.sinCosecha);
}

function renderTablaFicha(filas) {
  const n = ocultarValores ? 6 : 8;
  const cuerpo = filas.map((r) => {
    const id = idFila(r);
    const abierto = abiertos.has(id);
    return `<tr class="dia${abierto ? ' abierto' : ''}" data-fila="${esc(id)}" tabindex="0" aria-expanded="${abierto}">
      <td class="flecha">${abierto ? '▾' : '▸'}</td>
      <td>${fmtFecha(r.fecha)} ${diaSemana(r.fecha)}</td>
      <td><span class="etq ${r.cultivo}">${NOMBRE_CULTIVO[r.cultivo]}</span>${etqFundo(r)}</td>
      <td>${esc(r.contratista)}${r.porPulsera ? ' <span class="etq pulsera" title="Contratista elegido al grabar la pulsera">por pulsera</span>' : ''}${
        r.editado ? ' <span class="etq editado" title="Corregido en Trabajadores">editado</span>' : ''}${
        problemasDe(r).map((x) => ` <span class="etq revisar">${esc(x)}</span>`).join('')}${
        textoPlanilla(r) ? `<br><small class="aviso">Planilla: ${esc(textoPlanilla(r))}</small>` : ''}</td>
      <td class="num">${fmt0.format(r.cantidad)} ${unidadDe(r.cultivo)}</td>
      <td class="num">${r.kilos != null ? fmt2.format(r.kilos) : ''}</td>
      ${ocultarValores ? '' : `<td class="num"><b>${fmt$(r.pago)}</b></td><td>${r.aplicaPiso ? 'Sí' : 'No'}</td>`}
    </tr>${abierto ? filaEntregas(r, n) : ''}`;
  }).join('');
  $('#ficha-tabla').innerHTML = `<thead><tr><th></th><th>Fecha</th><th>Cultivo</th><th>Contratista</th><th class="num">Cantidad</th><th class="num">Kilos</th>${
    ocultarValores ? '' : '<th class="num">Pago del día</th><th>Piso aplicado</th>'}</tr></thead><tbody>${cuerpo}</tbody>`;
}

const COLS_ENTREGA = [
  { t: 'Hora', v: (e) => (e.hora || '').slice(0, 5) },
  { t: 'Variedad', v: (e) => e.variedad },
  { t: 'Cuartel', v: (e) => e.cuartel },
  { t: 'Cantidad', n: true, v: (e) => e.cantidad || 0 },
  { t: 'Kg neto', n: true, kg: true, v: (e) => e.pesoNeto || 0 },
  { t: 'Digitador', v: (e) => e.digitador },
  { t: 'Registro', v: (e) => (e.id != null ? String(e.id) : '') },
];

const entregasDe = (r) => {
  const lista = detalles.get(`${r.fecha}|${r.cultivo}|${r.fundo}`);
  if (!Array.isArray(lista)) return lista;
  return lista.filter((e) => (e.empleador || SIN_ASIGNAR) === r.contratista
    && (r.rut ? e.rut === r.rut : (e.cosechero || SIN_ASIGNAR) === r.trabajador));
};

function filaEntregas(r, colspan) {
  const lista = entregasDe(r);
  let contenido;
  if (!lista) contenido = '<p class="aviso">Cargando entregas…</p>';
  else if (lista.error) contenido = `<p class="aviso">Error: ${esc(lista.error)}</p>`;
  else {
    contenido = `<table class="entregas"><thead><tr>${COLS_ENTREGA.map((c) => `<th class="${c.n ? 'num' : ''}">${c.t}</th>`).join('')}</tr></thead>
      <tbody>${lista.map((e) => `<tr>${COLS_ENTREGA.map((c) => {
        const v = c.v(e);
        return `<td class="${c.n ? 'num' : ''}">${c.n ? (c.kg ? fmt2.format(v) : fmt0.format(v)) : esc(v)}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table>
      <p class="aviso">${lista.length} ${lista.length === 1 ? 'entrega' : 'entregas'}.</p>`;
  }
  return `<tr class="entregas-fila"><td colspan="${colspan}"><div class="entregas-caja">${contenido}</div></td></tr>`;
}

async function cargarDetalle(fecha, cultivo, fundo = FUNDO.id) {
  const k = `${fecha}|${cultivo}|${fundo}`;
  if (Array.isArray(detalles.get(k))) return;
  try {
    detalles.set(k, ajustesDe(FUNDOS[fundo]).ajustarEntregas(await leerDetalle(fecha, CULTIVOS[cultivo], FUNDOS[fundo]), fecha));
  } catch (err) {
    console.error(err);
    detalles.set(k, { error: err.message });
  }
}

async function alternar(id) {
  if (abiertos.has(id)) abiertos.delete(id);
  else abiertos.add(id);
  renderTablaFicha(filasFicha());
  if (abiertos.has(id)) {
    const [fecha, cultivo, fundo] = id.split('|');
    await cargarDetalle(fecha, cultivo, fundo);
    renderTablaFicha(filasFicha());
  }
}

async function exportarFicha() {
  const filas = filasFicha();
  if (!filas.length) return;
  const boton = $('#ficha-exportar');
  const texto = boton.textContent;
  boton.disabled = true;
  boton.textContent = 'Preparando…';
  try {
    for (const r of filas) await cargarDetalle(r.fecha, r.cultivo, r.fundo);
    const conValores = !ocultarValores;
    const suma = (lista, fn) => lista.reduce((s, r) => s + fn(r), 0);
    const cer = filas.filter((r) => r.cultivo === 'cerezas');
    const ara = filas.filter((r) => r.cultivo === 'arandanos');
    const titulos = ['Fecha', 'Cultivo', 'Contratista', 'Hora', 'Variedad', 'Cuartel', 'Cantidad', 'Kg neto', 'Digitador', 'Registro',
      ...(conValores ? ['Pago del día', 'Piso aplicado'] : [])];
    const cabecera = [
      X.titulo(`Ficha del trabajador — ${GENERAL ? 'Resumen general' : `Fundo ${FUNDO.nombre}`}`, titulos.length),
      ...X.bloque([
        ['Trabajador', ficha.nombre],
        ['RUT', ficha.rut || '—'],
        ['Contratistas', [...new Set(filas.map((r) => r.contratista))].join(', ')],
        ['Periodo', `${fmtFecha($('#fi-desde').value)} a ${fmtFecha($('#fi-hasta').value)}`],
        ['Días trabajados', new Set(filas.map((r) => r.fecha)).size],
        ['Totes cereza', suma(cer, (r) => r.cantidad)],
        ['Kilos arándano', r2(suma(ara, (r) => r.kilos)), X.FORMATO.kg],
        ['Bandejas', suma(ara, (r) => r.cantidad)],
        ...(conValores ? [
          ['Pago total', Math.round(suma(filas, (r) => r.pago)), X.FORMATO.pesos],
          ['Ajuste por piso', Math.round(suma(filas, (r) => r.ajuste)), X.FORMATO.pesos],
        ] : []),
      ], [1, 3, 2, 3]),
      X.filaVacia(),
    ];
    const cuerpo = [];
    for (const r of filas) {
      const lista = entregasDe(r);
      const entregas = Array.isArray(lista) ? lista : [];
      const kg = r2(suma(entregas, (e) => e.pesoNeto || 0));
      cuerpo.push(X.fila([
        `${fmtFecha(r.fecha)} ${diaSemana(r.fecha)}`, GENERAL ? `${NOMBRE_CULTIVO[r.cultivo]} · ${NOMBRE_FUNDO[r.fundo]}` : NOMBRE_CULTIVO[r.cultivo], r.contratista, '', '', '',
        { v: r.cantidad, f: X.FORMATO.entero }, { v: kg, f: X.FORMATO.kg }, '',
        `${entregas.length} ${entregas.length === 1 ? 'entrega' : 'entregas'}`,
        ...(conValores ? [{ v: Math.round(r.pago), f: X.FORMATO.pesos }, r.aplicaPiso ? 'Sí' : 'No'] : []),
      ], { destacado: true }));
      entregas.forEach((e, i) => cuerpo.push(X.fila([
        '', '', '', (e.hora || '').slice(0, 5), e.variedad, e.cuartel,
        { v: e.cantidad || 0, f: X.FORMATO.entero }, { v: e.pesoNeto || 0, f: X.FORMATO.kg }, e.digitador,
        e.id != null ? String(e.id) : '', ...(conValores ? ['', ''] : []),
      ], { zebra: i % 2 === 1, estilo: { textColor: '#3d434b' } })));
    }
    const nombre = `ficha_${GENERAL ? 'general' : FUNDO.id}_${(ficha.rut || ficha.nombre).replace(/[^\w-]+/g, '_')}.xlsx`;
    await X.guardar([{
      sheet: 'Ficha', data: [...cabecera, X.encabezado(titulos), ...cuerpo], stickyRowsCount: cabecera.length + 1, showGridLines: false,
      columns: X.anchos([16, 11, 26, 8, 20, 9, 10, 10, 18, 12, ...(conValores ? [14, 10] : [])]),
    }], nombre);
  } catch (err) {
    console.error(err);
    $('#ficha-aviso').textContent = `Error al exportar: ${err.message}`;
  } finally {
    boton.textContent = texto;
    boton.disabled = false;
  }
}

// ---------- Pulseras NFC (Chrome en Android) ----------
// La pulsera trae el RUT escrito como texto (NDEF). Se compara solo el número, sin puntos ni dígito verificador.
let datosListos = false;
let rutPendiente = null;
let lectorNfc = null;

const cuerpoRut = (rut) => String(rut).split('-')[0].replace(/\D/g, '');
const formatoRut = (cuerpo, dv) => `${fmt0.format(Number(cuerpo))}${dv ? `-${dv.toUpperCase()}` : ''}`;

// Saca el RUT de un texto: "12.345.678-9", "12345678-9", "RUT: 12345678K" o "123456789".
function rutDePulsera(texto) {
  const t = String(texto || '');
  let m = t.match(/(\d{1,2}\.?\d{3}\.?\d{3})\s*-\s*([\dkK])\b/);
  if (m) return { cuerpos: [m[1].replace(/\D/g, '')], texto: formatoRut(m[1].replace(/\D/g, ''), m[2]) };
  m = t.match(/(\d{1,2}\.?\d{3}\.?\d{3})([kK])\b/);
  if (m) return { cuerpos: [m[1].replace(/\D/g, '')], texto: formatoRut(m[1].replace(/\D/g, ''), m[2]) };
  m = t.replace(/\./g, '').match(/\d{7,9}/);
  if (!m) return null;
  const d = m[0];
  // Sin guion no se sabe si el último dígito es el verificador: se prueban ambas formas.
  return { cuerpos: [d, d.slice(0, -1)], texto: d };
}

function estadoNfc(tipo, html) {
  const el = $('#t-nfc-estado');
  el.className = `nfc-estado ${tipo}`;
  el.innerHTML = html;
  el.hidden = false;
}

function buscarPorPulsera(texto) {
  const rut = rutDePulsera(texto);
  if (!rut) {
    if (dlg.open) dlg.close();
    estadoNfc('error', `La pulsera no tiene un RUT legible (contenido: “${esc(texto || 'vacío')}”).`);
    navigator.vibrate?.([200, 100, 200]);
    return;
  }
  if (!datosListos) { rutPendiente = texto; estadoNfc('info', `RUT ${esc(rut.texto)} leído. Cargando trabajadores…`); return; }
  const t = trabajadores.find((x) => x.rut && rut.cuerpos.includes(cuerpoRut(x.rut)));
  if (!t) {
    if (dlg.open) dlg.close();
    estadoNfc('error', `RUT ${esc(rut.texto)} no se encuentra registrado en Fundo ${esc(FUNDO.nombre)}.`);
    navigator.vibrate?.([200, 100, 200]);
    return;
  }
  estadoNfc('ok', `Encontrado: ${esc(t.nombre)} · RUT ${esc(t.rut)}${t.sinCosecha ? ' · con pulsera, aún sin registros de cosecha' : ''}`);
  navigator.vibrate?.(120);
  abrirFicha(t);
}

function textoDeRegistro(r) {
  if (!r.data) return '';
  try { return new TextDecoder(r.encoding || 'utf-8').decode(r.data); } catch { return ''; }
}

async function iniciarNfc() {
  const boton = $('#t-nfc');
  if (lectorNfc) {             // segundo toque: detener
    lectorNfc.abort();
    lectorNfc = null;
    boton.classList.remove('activo');
    boton.textContent = 'Escanear pulsera';
    estadoNfc('info', 'Lectura de pulseras detenida.');
    return;
  }
  const control = new AbortController();
  try {
    const lector = new NDEFReader();
    await lector.scan({ signal: control.signal });
    lectorNfc = control;
    boton.classList.add('activo');
    boton.textContent = 'Escaneando… (tocar para detener)';
    estadoNfc('info', 'Acerca la pulsera a la parte trasera del celular.');
    lector.addEventListener('reading', ({ message }) => {
      const textos = message.records.map(textoDeRegistro).filter(Boolean);
      buscarPorPulsera(textos.find((x) => rutDePulsera(x)) || textos.join(' '));
    }, { signal: control.signal });
    lector.addEventListener('readingerror', () => {
      estadoNfc('error', 'No se pudo leer la pulsera. Vuelve a acercarla.');
    }, { signal: control.signal });
  } catch (err) {
    control.abort();
    const msg = err.name === 'NotAllowedError' ? 'Permiso de NFC denegado. Actívalo en los permisos del sitio en Chrome.'
      : err.name === 'NotSupportedError' ? 'Este celular no tiene NFC o está apagado. Actívalo en Ajustes.'
        : `No se pudo iniciar el lector NFC: ${err.message}`;
    estadoNfc('error', esc(msg));
  }
}

if ('NDEFReader' in window) {
  $('#t-nfc').hidden = false;
  $('#t-nfc').addEventListener('click', iniciarNfc);
}

// ---------- Pestañas ----------
document.querySelectorAll('.pestanas [data-vista]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.pestanas [data-vista]').forEach((x) => x.classList.toggle('activa', x === b));
  ['lista', 'ingresos', 'contratistas', 'historial'].forEach((v) => { $(`#v-${v}`).hidden = b.dataset.vista !== v; });
}));

// ---------- Ingresos en la ficha ----------
function renderIngresosFicha() {
  const lista = ficha?.ingresos || [];
  const nombreCosecha = ficha && !ficha.sinCosecha ? ficha.nombre : '';
  $('#ficha-ingresos').innerHTML = lista.length ? `<p class="ingresos-titulo">Pulsera · ${lista.length === 1 ? '1 grabación' : `${lista.length} grabaciones`}</p>
    <table class="partes-tabla"><thead><tr><th>Fecha</th><th>Hora</th><th>Contratista</th><th>Nombre grabado</th><th>Pulsera</th><th>Antes tenía</th></tr></thead><tbody>${
    lista.map((i) => `<tr><td>${fmtFecha(i.fecha)}</td><td>${esc(i.hora)}</td><td>${esc(i.empleador)}</td>
      <td class="${nombreCosecha && normalizar(i.nombre) !== normalizar(nombreCosecha) ? 'distinto' : ''}">${esc(i.nombre)}</td>
      <td>${esc(i.serie)}</td><td>${esc(i.anterior || '')}</td></tr>`).join('')}</tbody></table>`
    : '<p class="ingresos-titulo sin-cosecha">Sin pulsera grabada con la app Enrolamiento.</p>';
}

// ---------- Registros de ingreso ----------
const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
let rangoIngresosElegido = false;

function llenarEmpleadores() {
  const sel = $('#i-empleador');
  const actual = sel.value;
  const lista = [...new Set(ingresos.map((i) => i.empleador).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">Todos</option>' + lista.map((e) => `<option>${esc(e)}</option>`).join('');
  if (lista.includes(actual)) sel.value = actual;
}

function rangoIngresos(tipo) {
  const hoy = hoyISO();
  if (tipo === 'hoy') { $('#i-desde').value = hoy; $('#i-hasta').value = hoy; }
  else if (tipo === '7') {
    const d = new Date(`${hoy}T12:00:00`); d.setDate(d.getDate() - 6);
    $('#i-desde').value = d.toISOString().slice(0, 10); $('#i-hasta').value = hoy;
  } else {
    const fechas = ingresos.map((i) => i.fecha).sort();
    $('#i-desde').value = fechas[0] || ''; $('#i-hasta').value = fechas[fechas.length - 1] > hoy ? fechas[fechas.length - 1] : hoy;
  }
}
document.querySelectorAll('[data-rango-ingresos]').forEach((b) => b.addEventListener('click', () => {
  rangoIngresosElegido = true;
  rangoIngresos(b.dataset.rangoIngresos);
  renderIngresos();
}));
['#i-desde', '#i-hasta'].forEach((s) => $(s).addEventListener('change', () => { rangoIngresosElegido = true; renderIngresos(); }));
['#i-empleador', '#i-buscar'].forEach((s) => $(s).addEventListener('input', renderIngresos));
$('#i-filtros').addEventListener('submit', (e) => e.preventDefault());

const trabajadorDe = (i) => trabajadores.find((t) => cuerpoDe(t.rut) === (i.cuerpo || cuerpoDe(i.rut)));

function ingresosFiltrados() {
  const desde = $('#i-desde').value || '0000';
  const hasta = $('#i-hasta').value || '9999';
  const empleador = $('#i-empleador').value;
  const buscar = $('#i-buscar').value.trim().toLowerCase();
  return ingresos.filter((i) => i.fecha >= desde && i.fecha <= hasta && (!empleador || i.empleador === empleador)
    && (!buscar || String(i.nombre).toLowerCase().includes(buscar) || String(i.rut).toLowerCase().includes(buscar)));
}

let ingresosVisibles = [];
let filtroIngresos = '';  // '', 'sin-cosecha' o 'distinto' (desde los indicadores)
const esSinCosecha = (x) => !x.t || x.t.sinCosecha;
const esDistinto = (x) => x.t && !x.t.sinCosecha && normalizar(x.i.nombre) !== normalizar(x.t.nombre);
$('#i-kpis').addEventListener('click', (e) => {
  const k = e.target.closest('[data-kpi]')?.dataset.kpi;
  if (k === undefined) return;
  filtroIngresos = k && filtroIngresos !== k ? k : '';
  renderIngresos();
});
function renderIngresos() {
  if (!ingresosListos) return;
  if (!rangoIngresosElegido) rangoIngresos('todo');
  const lista = ingresosFiltrados();
  const todos = lista.map((i) => ({ i, t: trabajadorDe(i) }));
  const sinCosecha = todos.filter(esSinCosecha).length;
  const distintos = todos.filter(esDistinto).length;
  ingresosVisibles = filtroIngresos === 'sin-cosecha' ? todos.filter(esSinCosecha)
    : filtroIngresos === 'distinto' ? todos.filter(esDistinto) : todos;
  const kpi = (id, t, v) => (id === null ? `<div class="kpi"><span>${t}</span><b>${v}</b></div>`
    : `<button type="button" class="kpi filtro${(id || '') === filtroIngresos ? ' activo' : ''}" data-kpi="${id}"><span>${t}</span><b>${v}</b></button>`);
  $('#i-kpis').innerHTML = [
    kpi('', 'Grabaciones', fmt0.format(lista.length)),
    kpi(null, 'Trabajadores', fmt0.format(new Set(lista.map((i) => i.cuerpo || cuerpoDe(i.rut))).size)),
    kpi(null, 'Contratistas', fmt0.format(new Set(lista.map((i) => i.empleador)).size)),
    kpi('sin-cosecha', 'Sin registros de cosecha', fmt0.format(sinCosecha)),
    kpi('distinto', 'Nombre distinto al de cosechas', fmt0.format(distintos)),
  ].join('');
  $('#i-aviso').textContent = ingresos.length
    ? `Mostrando ${fmt0.format(ingresosVisibles.length)} de ${fmt0.format(ingresos.length)} grabaciones (${fmtFecha($('#i-desde').value)} a ${fmtFecha($('#i-hasta').value)}).`
    : 'Aún no hay pulseras grabadas con la app Enrolamiento.';

  // Resumen por día
  const porDia = new Map();
  for (const { i } of ingresosVisibles) {
    const d = porDia.get(i.fecha) || porDia.set(i.fecha, { total: 0, emp: new Map() }).get(i.fecha);
    d.total++;
    d.emp.set(i.empleador, (d.emp.get(i.empleador) || 0) + 1);
  }
  $('#i-dias').innerHTML = porDia.size ? `<table class="partes-tabla"><thead><tr><th>Fecha</th><th class="num">Grabaciones</th><th>Por contratista</th></tr></thead><tbody>${
    [...porDia].map(([f, d]) => `<tr><td>${fmtFecha(f)} ${diaSemana(f)}</td><td class="num">${fmt0.format(d.total)}</td>
      <td class="envolver">${[...d.emp].sort((a, b) => b[1] - a[1]).map(([e, n]) => `${esc(e)} (${n})`).join(', ')}</td></tr>`).join('')}</tbody></table>` : '';

  $('#i-tabla').innerHTML = `<thead><tr><th>Fecha</th><th>Hora</th><th>RUT</th><th>Nombre grabado</th><th>Contratista</th><th>En cosechas</th><th class="num">Días cosecha</th><th>Pulsera</th></tr></thead>
    <tbody>${ingresosVisibles.map(({ i, t }, n) => {
      const enCosecha = t && !t.sinCosecha;
      const distinto = enCosecha && normalizar(i.nombre) !== normalizar(t.nombre);
      return `<tr class="clicable" data-n="${n}" tabindex="0"><td>${fmtFecha(i.fecha)}</td><td>${esc(i.hora)}</td><td>${esc(i.rut)}</td>
        <td class="${distinto ? 'distinto' : ''}">${esc(i.nombre)}</td><td>${esc(i.empleador)}</td>
        <td class="${enCosecha ? (distinto ? 'distinto' : '') : 'sin-cosecha'}">${enCosecha ? `${distinto ? '⚠ ' : ''}${esc(t.nombre)}` : 'Sin registros'}</td>
        <td class="num">${enCosecha ? fmt0.format(t.fechas.size) : ''}</td><td>${esc(i.serie)}</td></tr>`;
    }).join('')}</tbody>`;
  $('#i-exportar').disabled = !ingresosVisibles.length;
}

$('#i-tabla').addEventListener('click', (e) => {
  const x = ingresosVisibles[e.target.closest('tbody tr[data-n]')?.dataset.n];
  if (x?.t) abrirFicha(x.t);
});
(GENERAL ? () => {} : alMenu)($('#i-tabla'), 'tbody tr[data-n]', (e, tr) => {
  const x = ingresosVisibles[tr.dataset.n];
  if (!x) return;
  abrirMenu(e, [
    ...(x.t ? [{ t: 'Ver ficha', fn: () => abrirFicha(x.t) }] : []),
    { t: 'Editar grabación', fn: () => abrirMarca(x.i) },
    { t: 'Eliminar grabación', peligro: true, fn: () => eliminarMarca(x.i) },
  ], `${x.i.nombre || x.i.rut} · ${fmtFecha(x.i.fecha)} ${x.i.hora || ''}`);
});
$('#i-tabla').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-n]')) e.target.click();
});

$('#i-exportar').addEventListener('click', async () => {
  const cab = ['Fecha', 'Hora', 'RUT', 'Nombre grabado', 'Contratista', 'Nombre en cosechas', 'Días cosecha', 'Pulsera', 'Antes tenía', 'Usuario', 'Dispositivo'];
  const datos = [
    X.titulo(`Registros de ingreso (pulseras) — Fundo ${FUNDO.nombre}`, cab.length),
    ...X.bloque([
      ['Rango', `${fmtFecha($('#i-desde').value)} a ${fmtFecha($('#i-hasta').value)}`],
      ['Contratista', $('#i-empleador').value || 'Todos'],
      ['Grabaciones', ingresosVisibles.length],
    ], [1, 3]),
    X.filaVacia(),
    X.encabezado(cab),
    ...ingresosVisibles.map(({ i, t }, n) => X.fila([
      { v: fmtFecha(i.fecha) }, { v: i.hora || '' }, { v: i.rut }, { v: i.nombre || '' }, { v: i.empleador || '' },
      { v: t && !t.sinCosecha ? t.nombre : 'Sin registros' },
      { v: t && !t.sinCosecha ? t.fechas.size : '', f: X.FORMATO.entero },
      { v: i.serie || '' }, { v: i.anterior || '' }, { v: i.usuario || '' }, { v: i.dispositivo || '' },
    ], { zebra: n % 2 === 1 })),
  ];
  await X.guardar([{
    sheet: 'Ingresos', data: datos, stickyRowsCount: 6, showGridLines: false,
    columns: X.anchos([12, 8, 13, 30, 28, 30, 12, 22, 16, 28, 22]),
  }], `ingresos_pulseras_${FUNDO.id}.xlsx`);
});

// ---------- Correcciones manuales ----------
// Se guardan en Firestore (colección correcciones) y se aplican sobre la planilla, sin modificarla.
const edDlg = $('#editar');
const mayus = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase();

function abrirEditar() {
  if (!ficha || ficha.sinCosecha) return;
  const t = ficha;
  $('#ed-sub').textContent = `${t.nombre}${t.rut ? ` · RUT ${t.rut}` : ''} · ${[...t.contratistas].join(', ')}`;
  $('#ed-rut').value = t.rut || '';
  $('#ed-nombre').value = t.nombre.startsWith('(') ? '' : t.nombre;
  $('#ed-contratista').value = t.contratistas.size === 1 && !t.contratistas.has(SIN_ASIGNAR) ? [...t.contratistas][0] : '';
  $('#ed-contratista').placeholder = t.contratistas.size > 1 ? 'Varios: escribe uno para unificarlos' : '';
  edDlg.querySelector('[value="todo"]').checked = true;
  $('#ed-rango').hidden = true;
  $('#ed-desde').value = t.primero || temporada.desde;
  $('#ed-hasta').value = t.ultimo || temporada.hasta;
  $('#ed-nota').value = '';
  $('#ed-error').textContent = '';
  edDlg.showModal();
  $('#ed-rut').focus();
}

$('#ficha-editar').addEventListener('click', abrirEditar);
$('#ficha-eliminar').addEventListener('click', () => { if (ficha && !ficha.sinCosecha) abrirAccion('eliminar-trabajador', ficha); });
$('#ed-cancelar').addEventListener('click', () => edDlg.close());
edDlg.querySelectorAll('[name="ed-alcance"]').forEach((r) => r.addEventListener('change', () => {
  $('#ed-rango').hidden = !edDlg.querySelector('[value="rango"]').checked;
}));

$('#ed-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = ficha;
  const error = (m) => { $('#ed-error').textContent = m; };
  const cambios = {};
  const textoRut = $('#ed-rut').value.trim();
  if (textoRut && textoRut !== t.rut) {
    const r = leerRut(textoRut);
    if (!r) return error('RUT incompleto. Escríbelo con dígito verificador, por ejemplo 12345678-5.');
    if (!r.valido) return error(`RUT no válido: el dígito verificador de ${r.cuerpo} es ${r.esperado}.`);
    // Si el RUT ya existe se usa tal como está escrito, para que los registros se junten.
    const existente = trabajadores.find((x) => x.rut && cuerpoDe(x.rut) === r.cuerpo);
    const rut = existente?.rut || r.texto;
    if (rut !== t.rut) cambios.rut = rut;
  } else if (!textoRut && t.rut) return error('No se puede quitar el RUT; escribe el correcto.');
  const nombre = mayus($('#ed-nombre').value);
  if (nombre && nombre !== t.nombre) cambios.nombre = nombre;
  const contratista = mayus($('#ed-contratista').value);
  if (contratista && !(t.contratistas.size === 1 && t.contratistas.has(contratista))) cambios.contratista = contratista;
  if (!Object.keys(cambios).length) return error('No hay cambios que guardar.');

  let desde = '';
  let hasta = '';
  if (edDlg.querySelector('[value="rango"]').checked) {
    desde = $('#ed-desde').value;
    hasta = $('#ed-hasta').value;
    if (!desde || !hasta || desde > hasta) return error('Revisa el rango de fechas.');
  }
  const existente = cambios.rut && trabajadores.find((x) => x.rut === cambios.rut && x.clave !== t.clave);
  if (existente && !confirm(`El RUT ${cambios.rut} ya es de ${existente.nombre}. Los registros se juntarán con los suyos. ¿Continuar?`)) return;

  $('#ed-guardar').disabled = true;
  try {
    await addDoc(collection(db, COL_CORRECCIONES), {
      claveOrigen: t.clave,
      origen: { rut: t.rut || '', nombre: t.nombre, contratistas: [...t.contratistas] },
      cambios, desde, hasta,
      nota: $('#ed-nota').value.trim(),
      usuario: usuarioActual?.email || '',
      creado: new Date().toISOString(),
      ts: serverTimestamp(),
    });
    // La ficha sigue al trabajador con su nueva identidad.
    const r = { rut: cambios.rut || t.rut, trabajador: cambios.nombre || (t.nombre.startsWith('(') ? SIN_ASIGNAR : t.nombre),
      contratista: cambios.contratista || [...t.contratistas][0] };
    if (!desde) claveSiguiente = claveDe(r);
    edDlg.close();
  } catch (err) {
    console.error(err);
    error(`No se pudo guardar: ${err.message}`);
  } finally {
    $('#ed-guardar').disabled = false;
  }
});

const textoCambios = (k, c = {}) => (c.eliminar ? 'Eliminado' : '') || [
  k.rut && `RUT → ${k.rut}`, k.nombre && `Nombre → ${k.nombre}`, k.contratista && `Contratista → ${k.contratista}`,
].filter(Boolean).join(' · ');

function correccionesDe(t) {
  const claves = new Set([t.clave, ...t.origenes]);
  return correccionesActuales().filter((c) => claves.has(c.claveOrigen) || (t.rut && c.cambios?.rut === t.rut));
}

function renderCorrecciones() {
  if (GENERAL) return;
  const lista = ficha.sinCosecha ? [] : correccionesDe(ficha);
  $('#ficha-correcciones').innerHTML = lista.length ? `<h3 class="ingresos-titulo">Correcciones manuales</h3>
    <table class="partes-tabla"><thead><tr><th>Fecha</th><th>Usuario</th><th>Cambios</th><th>Aplica</th><th>Planilla decía</th><th>Nota</th><th></th></tr></thead><tbody>${
    [...lista].reverse().map((c) => `<tr><td>${esc(fmtFecha(String(c.creado).slice(0, 10)))} ${esc(String(c.creado).slice(11, 16))}</td>
      <td>${esc(String(c.usuario || '').split('@')[0])}</td><td>${esc(textoCambios(c.cambios || {}, c))}</td>
      <td>${c.desde ? `${fmtFecha(c.desde)} a ${fmtFecha(c.hasta)}` : 'Todos los días'}</td>
      <td>${esc([c.origen?.nombre, c.origen?.rut && `RUT ${c.origen.rut}`, (c.origen?.contratistas || []).join(', ')].filter(Boolean).join(' · '))}</td>
      <td>${esc(c.nota || '')}</td>
      <td><button type="button" class="secundario chico" data-deshacer="${esc(c.id)}">Deshacer</button></td></tr>`).join('')}</tbody></table>` : '';
}

$('#ficha-correcciones').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-deshacer]')?.dataset.deshacer;
  if (!id || !confirm('¿Deshacer esta corrección? Los registros vuelven a como estaban antes de ella.')) return;
  const c = correccionesActuales().find((x) => x.id === id);
  // Si la ficha existe solo por esta corrección, al deshacer se vuelve a la identidad de origen.
  if (c && !c.desde && ficha.clave !== c.claveOrigen) claveSiguiente = c.claveOrigen;
  e.target.disabled = true;
  try { await deleteDoc(doc(db, COL_CORRECCIONES, id)); } catch (err) {
    e.target.disabled = false;
    alert(`No se pudo deshacer: ${err.message}`);
  }
});

// Enlace desde la ficha de Pago: /copihue/trabajadores?editar=<clave>
function abrirDesdeEnlace() {
  const params = new URLSearchParams(location.search);
  const clave = params.get('editar') || params.get('ficha');
  if (!clave) return;
  const editar = params.has('editar') && !GENERAL;
  params.delete('editar'); params.delete('ficha');
  history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : ''));
  const t = trabajadores.find((x) => x.clave === clave)
    || trabajadores.find((x) => x.rut && cuerpoDe(x.rut) && cuerpoDe(x.rut) === cuerpoDe(clave))
    || trabajadores.find((x) => x.origenes.has(clave));
  if (!t) { $('#t-aviso').textContent = 'No se encontró al trabajador del enlace.'; return; }
  abrirFicha(t);
  if (editar) abrirEditar();
}

// ---------- Lista de contratistas para los formularios ----------
function llenarListaContratistas() {
  $('#ed-contratistas').innerHTML = [...new Set([...registros.map((r) => r.contratista), ...ingresos.map((i) => i.empleador)])]
    .filter((c) => c && c !== SIN_ASIGNAR).sort().map((c) => `<option value="${esc(c)}">`).join('');
}

// ---------- Eliminar trabajador / renombrar o eliminar contratista ----------
const acDlg = $('#accion');
let accion = null;  // { tipo, t | contratista }
const TEXTOS_ACCION = {
  'eliminar-trabajador': { titulo: 'Eliminar trabajador', boton: 'Eliminar',
    explica: 'Sus registros dejan de contarse en Trabajadores y en Pago. La planilla no se modifica y se puede deshacer en Historial.' },
  'eliminar-contratista': { titulo: 'Eliminar contratista', boton: 'Eliminar',
    explica: 'Los registros de todos sus trabajadores dejan de contarse en Trabajadores y en Pago. La planilla no se modifica y se puede deshacer en Historial.' },
  'renombrar-contratista': { titulo: 'Renombrar contratista', boton: 'Guardar',
    explica: 'Cambia el contratista de todos sus trabajadores. Si escribes uno que ya existe, se juntan. Se puede deshacer en Historial.' },
};

function abrirAccion(tipo, objeto) {
  accion = { tipo, ...(tipo === 'eliminar-trabajador' ? { t: objeto } : { c: objeto }) };
  const x = TEXTOS_ACCION[tipo];
  $('#ac-titulo').textContent = x.titulo;
  $('#ac-explica').textContent = x.explica;
  $('#ac-guardar').textContent = x.boton;
  $('#ac-guardar').classList.toggle('peligro', tipo.startsWith('eliminar'));
  $('#ac-nombre-caja').hidden = tipo !== 'renombrar-contratista';
  $('#ac-nombre').value = tipo === 'renombrar-contratista' ? objeto.nombre : '';
  if (accion.t) {
    const t = accion.t;
    $('#ac-sub').textContent = `${t.nombre}${t.rut ? ` · RUT ${t.rut}` : ''} · ${[...t.contratistas].join(', ')} · ${t.fechas.size} día(s)`;
  } else {
    $('#ac-sub').textContent = `${objeto.nombre} · ${objeto.trabajadores.size} trabajador(es) · ${objeto.fechas.size} día(s)`;
  }
  acDlg.querySelector('[value="todo"]').checked = true;
  $('#ac-rango').hidden = true;
  $('#ac-desde').value = (accion.t || objeto).primero || temporada.desde;
  $('#ac-hasta').value = (accion.t || objeto).ultimo || temporada.hasta;
  $('#ac-nota').value = '';
  $('#ac-error').textContent = '';
  acDlg.showModal();
  (tipo === 'renombrar-contratista' ? $('#ac-nombre') : $('#ac-cancelar')).focus();
}
$('#ac-cancelar').addEventListener('click', () => acDlg.close());
acDlg.querySelectorAll('[name="ac-alcance"]').forEach((r) => r.addEventListener('change', () => {
  $('#ac-rango').hidden = !acDlg.querySelector('[value="rango"]').checked;
}));

$('#ac-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = (m) => { $('#ac-error').textContent = m; };
  let desde = '';
  let hasta = '';
  if (acDlg.querySelector('[value="rango"]').checked) {
    desde = $('#ac-desde').value;
    hasta = $('#ac-hasta').value;
    if (!desde || !hasta || desde > hasta) return error('Revisa el rango de fechas.');
  }
  const base = { desde, hasta, nota: $('#ac-nota').value.trim(), usuario: usuarioActual?.email || '',
    creado: new Date().toISOString(), ts: serverTimestamp() };
  let datos;
  if (accion.tipo === 'eliminar-trabajador') {
    const t = accion.t;
    datos = { claveOrigen: t.clave, origen: { rut: t.rut || '', nombre: t.nombre, contratistas: [...t.contratistas] }, eliminar: true };
  } else if (accion.tipo === 'eliminar-contratista') {
    datos = { tipo: 'contratista', contratistaOrigen: accion.c.nombre, eliminar: true };
  } else {
    const nuevo = mayus($('#ac-nombre').value);
    if (!nuevo) return error('Escribe el nuevo nombre.');
    if (nuevo === accion.c.nombre) return error('El nombre es el mismo.');
    datos = { tipo: 'contratista', contratistaOrigen: accion.c.nombre, cambios: { contratista: nuevo } };
  }
  $('#ac-guardar').disabled = true;
  try {
    await addDoc(collection(db, COL_CORRECCIONES), { ...datos, ...base });
    acDlg.close();
    if (accion.t && $('#ficha').open && ficha?.clave === accion.t.clave && !desde) dlg.close();
  } catch (err) {
    console.error(err);
    error(`No se pudo guardar: ${err.message}`);
  } finally {
    $('#ac-guardar').disabled = false;
  }
});

// ---------- Contratistas ----------
let contratistasVisibles = [];
const nombreContratista = (c) => (c === SIN_ASIGNAR ? '(Sin contratista)' : c);

function renderContratistas() {
  const mapa = new Map();
  const de = (c) => mapa.get(c) || mapa.set(c, { nombre: c, trabajadores: new Set(), fechas: new Set(), totes: 0, kilos: 0,
    bandejas: 0, pulseras: new Set(), primero: '', ultimo: '' }).get(c);
  for (const r of registros) {
    const c = de(r.contratista);
    c.trabajadores.add(claveDe(r));
    c.fechas.add(r.fecha);
    if (!c.primero || r.fecha < c.primero) c.primero = r.fecha;
    if (r.fecha > c.ultimo) c.ultimo = r.fecha;
    if (r.cultivo === 'cerezas') c.totes += r.cantidad;
    else { c.kilos += r.kilos || 0; c.bandejas += r.cantidad; }
  }
  for (const i of ingresos) if (i.empleador) de(i.empleador).pulseras.add(i.cuerpo || cuerpoDe(i.rut));
  const buscar = normalizar($('#c-buscar').value);
  const todos = [...mapa.values()].sort((a, b) => b.trabajadores.size - a.trabajadores.size || a.nombre.localeCompare(b.nombre));
  contratistasVisibles = todos.filter((c) => !buscar || normalizar(c.nombre).includes(buscar));
  $('#c-aviso').textContent = registros.length || ingresos.length
    ? `${fmt0.format(contratistasVisibles.length)} de ${fmt0.format(todos.length)} contratistas.` : 'Aún no hay datos.';
  $('#c-tabla').innerHTML = `<thead><tr><th>Contratista</th><th class="num">Trabajadores</th><th class="num">Con pulsera</th><th class="num">Días</th>
    <th>Primer día</th><th>Último día</th><th class="num">Totes cereza</th><th class="num">Kilos arándano</th><th class="num">Bandejas</th></tr></thead>
    <tbody>${contratistasVisibles.map((c, n) => `<tr class="clicable" data-n="${n}" tabindex="0"><td>${esc(nombreContratista(c.nombre))}</td>
      <td class="num">${fmt0.format(c.trabajadores.size)}</td><td class="num">${c.pulseras.size ? fmt0.format(c.pulseras.size) : ''}</td>
      <td class="num">${c.fechas.size ? fmt0.format(c.fechas.size) : ''}</td><td>${c.primero ? fmtFecha(c.primero) : ''}</td><td>${c.ultimo ? fmtFecha(c.ultimo) : ''}</td>
      <td class="num">${c.totes ? fmt0.format(c.totes) : ''}</td><td class="num">${c.kilos ? fmt2.format(r2(c.kilos)) : ''}</td>
      <td class="num">${c.bandejas ? fmt0.format(c.bandejas) : ''}</td></tr>`).join('')}</tbody>`;
}
$('#c-buscar').addEventListener('input', renderContratistas);
$('#c-filtros').addEventListener('submit', (e) => e.preventDefault());

function verTrabajadoresDe(c) {
  $('#t-contratista').value = [...$('#t-contratista').options].some((o) => o.value === c.nombre) ? c.nombre : '';
  $('#t-buscar').value = '';
  document.querySelector('.pestanas [data-vista="lista"]').click();
  renderLista();
}
$('#c-tabla').addEventListener('click', (e) => {
  const c = contratistasVisibles[e.target.closest('tbody tr[data-n]')?.dataset.n];
  if (c?.trabajadores.size) verTrabajadoresDe(c);
});
(GENERAL ? () => {} : alMenu)($('#c-tabla'), 'tbody tr[data-n]', (e, tr) => {
  const c = contratistasVisibles[tr.dataset.n];
  if (!c) return;
  const items = [];
  if (c.trabajadores.size) items.push({ t: 'Ver trabajadores', fn: () => verTrabajadoresDe(c) });
  if (c.nombre !== SIN_ASIGNAR && c.fechas.size) {
    items.push({ t: 'Renombrar', fn: () => abrirAccion('renombrar-contratista', c) });
    items.push({ t: 'Eliminar contratista', peligro: true, fn: () => abrirAccion('eliminar-contratista', c) });
  }
  if (!items.length) items.push({ t: 'Solo tiene pulseras: edítalas en Registros de ingreso', fn: () => {} });
  abrirMenu(e, items, nombreContratista(c.nombre));
});
$('#c-tabla').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('tr[data-n]')) e.target.click();
});

// ---------- Historial de correcciones ----------
function renderHistorial() {
  const lista = [...correccionesActuales()].reverse();
  $('#h-aviso').textContent = lista.length ? `${fmt0.format(lista.length)} cambio(s).` : 'Aún no hay correcciones ni eliminaciones.';
  $('#h-tabla').innerHTML = lista.length ? `<thead><tr><th>Fecha</th><th>Usuario</th><th>Tipo</th><th>Sobre</th><th>Cambio</th><th>Aplica</th><th>Nota</th><th></th></tr></thead>
    <tbody>${lista.map((c) => {
      const sobre = c.tipo === 'contratista' ? nombreContratista(c.contratistaOrigen)
        : [c.origen?.nombre, c.origen?.rut && `RUT ${c.origen.rut}`, (c.origen?.contratistas || []).join(', ')].filter(Boolean).join(' · ');
      return `<tr><td>${esc(fmtFecha(String(c.creado).slice(0, 10)))} ${esc(String(c.creado).slice(11, 16))}</td>
        <td>${esc(String(c.usuario || '').split('@')[0])}</td><td>${c.tipo === 'contratista' ? 'Contratista' : 'Trabajador'}</td>
        <td class="envolver">${esc(sobre)}</td>
        <td>${c.eliminar ? '<span class="etq eliminado">Eliminado</span>' : esc(textoCambios(c.cambios || {}, c))}</td>
        <td>${c.desde ? `${fmtFecha(c.desde)} a ${fmtFecha(c.hasta)}` : 'Todos los días'}</td><td class="envolver">${esc(c.nota || '')}</td>
        <td><button type="button" class="secundario chico" data-deshacer="${esc(c.id)}">Deshacer</button></td></tr>`;
    }).join('')}</tbody>` : '';
}
$('#h-tabla').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-deshacer]');
  if (!b || !confirm('¿Deshacer este cambio? Los registros vuelven a como estaban antes de él.')) return;
  b.disabled = true;
  try { await deleteDoc(doc(db, COL_CORRECCIONES, b.dataset.deshacer)); } catch (err) {
    b.disabled = false;
    alert(`No se pudo deshacer: ${err.message}`);
  }
});

// ---------- Grabaciones de pulsera (marcas) ----------
const maDlg = $('#marca');
let marca = null;
function abrirMarca(i) {
  marca = i;
  $('#ma-sub').textContent = `Grabada el ${fmtFecha(i.fecha)} ${i.hora || ''}${i.serie ? ` · pulsera ${i.serie}` : ''}`;
  $('#ma-rut').value = i.rut || '';
  $('#ma-nombre').value = i.nombre || '';
  $('#ma-contratista').value = i.empleador || '';
  $('#ma-error').textContent = '';
  maDlg.showModal();
  $('#ma-rut').focus();
}
$('#ma-cancelar').addEventListener('click', () => maDlg.close());
$('#ma-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = (m) => { $('#ma-error').textContent = m; };
  const r = leerRut($('#ma-rut').value);
  if (!r) return error('RUT incompleto. Escríbelo con dígito verificador, por ejemplo 12345678-5.');
  if (!r.valido) return error(`RUT no válido: el dígito verificador de ${r.cuerpo} es ${r.esperado}.`);
  const empleador = mayus($('#ma-contratista').value);
  if (!empleador) return error('Escribe el contratista.');
  const cambios = { rut: r.texto, cuerpo: r.cuerpo, nombre: mayus($('#ma-nombre').value), empleador };
  if (cambios.rut === marca.rut && cambios.nombre === (marca.nombre || '') && empleador === marca.empleador) return error('No hay cambios que guardar.');
  $('#ma-guardar').disabled = true;
  try {
    await updateDoc(doc(db, COL_ENROLAMIENTOS, marca.id), {
      ...cambios, editadoWeb: { antes: { rut: marca.rut || '', nombre: marca.nombre || '', empleador: marca.empleador || '' },
        usuario: usuarioActual?.email || '', creado: new Date().toISOString() },
    });
    maDlg.close();
  } catch (err) {
    console.error(err);
    error(`No se pudo guardar: ${err.message}`);
  } finally {
    $('#ma-guardar').disabled = false;
  }
});

async function eliminarMarca(i) {
  if (!confirm(`¿Eliminar la grabación de pulsera de ${i.nombre || i.rut} (${fmtFecha(i.fecha)} ${i.hora || ''})?\n\n`
    + 'Desde esa fecha la pulsera deja de definir su contratista. Esto no se puede deshacer.')) return;
  try { await deleteDoc(doc(db, COL_ENROLAMIENTOS, i.id)); } catch (err) {
    alert(`No se pudo eliminar: ${err.message}`);
  }
}
