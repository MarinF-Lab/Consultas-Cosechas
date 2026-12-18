// Trabajadores del fundo: todos los registrados en cerezas y arándanos, con su ficha detallada.
import { alCambiarSesion } from './sesion.js';
import { CULTIVOS, FUNDO, redondearCon } from './cultivo.js';
import { calcularPagoDia, SIN_ASIGNAR } from './calculo.js';
import { leerConfig, leerDias, leerDetalle } from './datos.js';
import * as X from './excel.js';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from './firebase.js';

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
document.title = `Trabajadores · ${FUNDO.nombre}`;
document.querySelectorAll('[data-fundo]').forEach((el) => { el.textContent = `Fundo ${FUNDO.nombre}`; });
{
  const r = document.documentElement.style;
  r.setProperty('--rojo', COLOR.principal);
  r.setProperty('--rojo-claro', COLOR.claro);
}
X.usarColores(COLOR.principal, COLOR.claro);

// ---------- Valores (pago): ocultos por defecto, igual que en la ficha de pago ----------
const CLAVE_VALORES = 'ficha-ocultar-valores';
let ocultarValores = localStorage.getItem(CLAVE_VALORES) !== '0';
function botonesValores() {
  document.querySelectorAll('#t-valores, #ficha-valores').forEach((b) => {
    b.textContent = ocultarValores ? 'Mostrar valores' : 'Ocultar valores';
    b.setAttribute('aria-pressed', String(ocultarValores));
    b.classList.toggle('activo', ocultarValores);
  });
}
document.querySelectorAll('#t-valores, #ficha-valores').forEach((b) => b.addEventListener('click', () => {
  ocultarValores = !ocultarValores;
  localStorage.setItem(CLAVE_VALORES, ocultarValores ? '1' : '0');
  botonesValores();
  if (registros.length) renderLista();
  if ($('#ficha').open) renderFicha();
}));
botonesValores();

// ---------- Datos ----------
// Un registro por trabajador, día, cultivo y contratista.
// cantidad: totes (cerezas) o bandejas (arándanos); kilos: solo arándanos.
let registros = [];
let trabajadores = [];  // agregados por persona
let temporada = { desde: '', hasta: '' };
// Grabaciones de pulsera hechas con la app Enrolamiento (colección `enrolamientos`).
let ingresos = [];
let ingresosListos = false;
const cuerpoDe = (rut) => String(rut || '').split('-')[0].replace(/\D/g, '').replace(/^0+/, '');
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const horaDe = (i) => `${i.fecha} ${i.hora || ''}`;

alCambiarSesion(async (usuario) => {
  if (!usuario) { location.replace('/'); return; }
  $('#vista-app').hidden = false;
  escucharIngresos();
  await cargar();
});

async function cargar() {
  try {
    const partes = await Promise.all(Object.values(CULTIVOS).map(async (c) => {
      const [config, dias] = await Promise.all([leerConfig(c), leerDias('0000-00-00', '9999-99-99', c)]);
      return dias.flatMap((d) => calcularPagoDia(d.resumen || [], d.fecha, config, c)
        .map((p) => ({
          cultivo: c.id, fecha: d.fecha, contratista: p.contratista, contratistaPlanilla: p.contratista,
          trabajador: p.trabajador, rut: p.rut || '',
          cantidad: c.envase ? p.envases : p.totalTotes,
          kilos: c.campoPago === 'pesoNeto' ? redondearCon(p.totalTotes, c) : null,
          pago: p.pagoTotal, ajuste: p.ajustePiso, aplicaPiso: p.aplicaPiso, sinTarifa: p.sinTarifa,
        })));
    }));
    registros = partes.flat().sort((a, b) => a.fecha.localeCompare(b.fecha));
    const fechas = registros.map((r) => r.fecha);
    temporada = { desde: fechas[0] || '', hasta: fechas[fechas.length - 1] || '' };
    cosechaLista = true;
    refrescar();
    datosListos = true;
    if (rutPendiente) { const t = rutPendiente; rutPendiente = null; buscarPorPulsera(t); }
  } catch (err) {
    console.error(err);
    $('#t-aviso').textContent = `Error al leer los datos: ${err.message}`;
  }
}

// Por RUT; sin RUT, por nombre; sin RUT ni nombre, por contratista.
const claveDe = (r) => r.rut || (r.trabajador !== SIN_ASIGNAR ? `nombre:${r.trabajador}` : `sindatos:${r.contratistaPlanilla}`);

// Problemas de la planilla en un registro (lo corregido por la pulsera no cuenta).
function problemasDe(r) {
  const p = [];
  if (r.trabajador === SIN_ASIGNAR) p.push('Sin nombre');
  if (!r.rut) p.push('Sin RUT');
  if (r.contratista === SIN_ASIGNAR) p.push('Sin contratista');
  return p;
}

// Contratista por pulsera: desde la fecha de grabación manda el contratista elegido en la app
// (la grabación vigente en cada fecha). Los días anteriores quedan con el de la planilla.
function aplicarPulseras() {
  const porCuerpo = new Map();
  for (const i of [...ingresos].sort((a, b) => horaDe(a).localeCompare(horaDe(b)))) {
    if (!i.empleador) continue;
    const c = i.cuerpo || cuerpoDe(i.rut);
    (porCuerpo.get(c) || porCuerpo.set(c, []).get(c)).push(i);
  }
  for (const r of registros) {
    const lista = r.rut ? porCuerpo.get(cuerpoDe(r.rut)) : null;
    let vigente = null;
    for (const i of lista || []) if (i.fecha <= r.fecha) vigente = i;
    r.porPulsera = Boolean(vigente);
    r.contratista = vigente ? vigente.empleador : r.contratistaPlanilla;
  }
}
let cosechaLista = false;

function escucharIngresos() {
  onSnapshot(collection(db, `${FUNDO.prefijo}enrolamientos`), (snap) => {
    ingresos = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((i) => i.fecha && i.rut)
      .sort((a, b) => horaDe(b).localeCompare(horaDe(a)));
    ingresosListos = true;
    refrescar();
  }, (err) => {
    console.error(err);
    ingresosListos = true;
    $('#i-aviso').textContent = `Error al leer los registros de ingreso: ${err.message}`;
  });
}

// Recalcula todo cuando llegan los datos de cosecha o cambian los ingresos.
function refrescar() {
  if (!cosechaLista) return;
  aplicarPulseras();
  agrupar();
  llenarContratistas();
  llenarEmpleadores();
  renderLista();
  if (ingresosListos) renderIngresos();
  if (ficha && $('#ficha').open) {
    ficha = trabajadores.find((t) => t.clave === ficha.clave) || ficha;
    renderFicha();
  }
}

function agrupar() {
  const mapa = new Map();
  for (const r of registros) {
    const k = claveDe(r);
    let t = mapa.get(k);
    if (!t) {
      t = { clave: k, rut: r.rut, nombre: '', nombres: new Set(), contratistas: new Set(), cultivos: new Set(),
        fechas: new Set(), primero: r.fecha, ultimo: r.fecha, totes: 0, kilos: 0, bandejas: 0, pago: 0, problemas: new Set() };
      mapa.set(k, t);
    }
    t.nombres.add(r.trabajador);
    if (!t.nombre && r.trabajador !== SIN_ASIGNAR) t.nombre = r.trabajador;
    problemasDe(r).forEach((x) => t.problemas.add(x));
    t.contratistas.add(r.contratista);
    t.cultivos.add(r.cultivo);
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
      contratistas: new Set(), cultivos: new Set(), fechas: new Set(), primero: '', ultimo: '',
      totes: 0, kilos: 0, bandejas: 0, pago: 0, sinCosecha: true, ingresos: lista, problemas: new Set(),
    });
  }
  trabajadores = [...mapa.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
}

const textoPulsera = (t) => (t.ingresos.length ? `${t.ingresos[0].empleador} · ${fmtFecha(t.ingresos[0].fecha)}` : '');

const textoCultivo = (t) => (t.cultivos.size > 1 ? 'Ambos' : NOMBRE_CULTIVO[[...t.cultivos][0]] || 'Sin cosecha');

function llenarContratistas() {
  const lista = [...new Set(registros.map((r) => r.contratista))].sort();
  $('#t-contratista').innerHTML = '<option value="">Todos</option>' + lista.map((c) => `<option>${esc(c)}</option>`).join('');
}

// ---------- Lista ----------
['#t-buscar', '#t-contratista', '#t-cultivo', '#t-pulsera', '#t-estado'].forEach((s) => $(s).addEventListener('input', renderLista));
$('#t-filtros').addEventListener('submit', (e) => e.preventDefault());

function filtrados() {
  const buscar = $('#t-buscar').value.trim().toLowerCase();
  const contratista = $('#t-contratista').value;
  const cultivo = $('#t-cultivo').value;
  const pulsera = $('#t-pulsera').value;
  const estado = $('#t-estado').value;
  return trabajadores.filter((t) => {
    if (estado === 'mal' && !t.problemas.size) return false;
    if (estado === 'bien' && t.problemas.size) return false;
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

function columnasLista() {
  return [
    { t: 'RUT', v: (t) => t.rut },
    { t: 'Nombre', v: (t) => t.nombre },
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
  $('#t-kpis').innerHTML = [
    ['Trabajadores', fmt0.format(trabajadores.length)],
    ['En cerezas', fmt0.format(cuenta((t) => t.cultivos.has('cerezas')))],
    ['En arándanos', fmt0.format(cuenta((t) => t.cultivos.has('arandanos')))],
    ['En ambos', fmt0.format(cuenta((t) => t.cultivos.size > 1))],
    ['Con más de un contratista', fmt0.format(cuenta((t) => t.contratistas.size > 1))],
    ['Con pulsera', fmt0.format(cuenta((t) => t.ingresos.length))],
    ['Mal ingresados', fmt0.format(cuenta((t) => t.problemas.size))],
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');
  $('#t-aviso').textContent = registros.length
    ? `Temporada ${fmtFecha(temporada.desde)} a ${fmtFecha(temporada.hasta)} · mostrando ${fmt0.format(lista.length)} de ${fmt0.format(trabajadores.length)}.`
    : 'Aún no hay días cargados en este fundo.';

  const cols = columnasLista();
  const celda = (c, t) => {
    const v = c.v(t);
    if (c.$) return fmt$(v);
    if (c.n) return v ? (c.kg ? fmt2.format(v) : fmt0.format(v)) : '';
    if (c.t === 'Cultivo') return `<span class="etq ${v === 'Ambos' ? 'ambos' : v === 'Cerezas' ? 'cerezas' : v === 'Arándanos' ? 'arandanos' : 'nada'}">${esc(v)}</span>`;
    if (c.t === 'Pulsera') return v ? `<span class="etq pulsera">${esc(v)}</span>` : '';
    if (c.t === 'Revisar') return [...t.problemas].map((x) => `<span class="etq revisar">${esc(x)}</span>`).join(' ');
    return esc(v);
  };
  $('#t-tabla').innerHTML = `<thead><tr>${cols.map((c) => `<th class="${c.n ? 'num' : ''}">${c.t}</th>`).join('')}</tr></thead>
    <tbody>${lista.map((t, i) => `<tr class="clicable" data-i="${i}" tabindex="0" title="Ver ficha de ${esc(t.nombre)}">${
      cols.map((c) => `<td class="${c.n ? 'num' : ''}${c.ancho ? ' envolver' : ''}">${celda(c, t)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  $('#t-exportar').disabled = !lista.length;
}

$('#t-tabla').addEventListener('click', (e) => {
  const t = visibles[e.target.closest('tbody tr[data-i]')?.dataset.i];
  if (t) abrirFicha(t);
});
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
  $('#ficha-nombre').textContent = t.nombre;
  $('#ficha-sub').textContent = [t.rut && `RUT ${t.rut}`, t.sinCosecha ? 'Con pulsera, sin registros de cosecha' : textoCultivo(t),
    [...t.contratistas].join(', ')].filter(Boolean).join(' · ');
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

const idFila = (r) => `${r.fecha}|${r.cultivo}|${r.contratista}`;
const unidadDe = (cultivo) => (cultivo === 'cerezas' ? 'totes' : 'bandejas');

function renderFicha() {
  if (!ficha) return;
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
    const k = `${r.cultivo}|${r.contratista}`;
    const g = grupos.get(k) || grupos.set(k, { cultivo: r.cultivo, contratista: r.contratista, fechas: [], cantidad: 0, kilos: 0, pago: 0 }).get(k);
    g.fechas.push(r.fecha); g.cantidad += r.cantidad; g.kilos += r.kilos || 0; g.pago += r.pago;
  }
  $('#ficha-partes').innerHTML = grupos.size ? `<table class="partes-tabla"><thead><tr><th>Cultivo</th><th>Contratista</th><th class="num">Días</th><th>Desde</th><th>Hasta</th><th class="num">Cantidad</th><th class="num">Kilos</th>${ocultarValores ? '' : '<th class="num">Pago</th>'}</tr></thead><tbody>${
    [...grupos.values()].map((g) => `<tr><td><span class="etq ${g.cultivo}">${NOMBRE_CULTIVO[g.cultivo]}</span></td><td>${esc(g.contratista)}</td>
      <td class="num">${new Set(g.fechas).size}</td><td>${fmtFecha(g.fechas[0])}</td><td>${fmtFecha(g.fechas[g.fechas.length - 1])}</td>
      <td class="num">${fmt0.format(g.cantidad)} ${unidadDe(g.cultivo)}</td><td class="num">${g.cultivo === 'arandanos' ? fmt2.format(r2(g.kilos)) : ''}</td>
      ${ocultarValores ? '' : `<td class="num">${fmt$(g.pago)}</td>`}</tr>`).join('')}</tbody></table>` : '';

  const sinTarifa = [...new Set(filas.flatMap((r) => r.sinTarifa))];
  $('#ficha-aviso').textContent = filas.length
    ? `Toca un día para ver sus entregas.${!ocultarValores && sinTarifa.length ? `  ⚠ Variedades sin tarifa: ${sinTarifa.join(', ')}.` : ''}`
    : 'Sin entregas con estos filtros.';

  renderTablaFicha(filas);
  renderIngresosFicha();
  $('#ficha-exportar').disabled = !filas.length;
}

function renderTablaFicha(filas) {
  const n = ocultarValores ? 6 : 8;
  const cuerpo = filas.map((r) => {
    const id = idFila(r);
    const abierto = abiertos.has(id);
    return `<tr class="dia${abierto ? ' abierto' : ''}" data-fila="${esc(id)}" tabindex="0" aria-expanded="${abierto}">
      <td class="flecha">${abierto ? '▾' : '▸'}</td>
      <td>${fmtFecha(r.fecha)} ${diaSemana(r.fecha)}</td>
      <td><span class="etq ${r.cultivo}">${NOMBRE_CULTIVO[r.cultivo]}</span></td>
      <td>${esc(r.contratista)}${r.porPulsera ? ` <span class="etq pulsera" title="Contratista elegido al grabar la pulsera">por pulsera</span>${
        r.contratistaPlanilla !== r.contratista ? `<br><small class="aviso">Planilla: ${esc(r.contratistaPlanilla)}</small>` : ''}` : ''}${
        problemasDe(r).map((x) => ` <span class="etq revisar">${esc(x)}</span>`).join('')}</td>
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
  const lista = detalles.get(`${r.fecha}|${r.cultivo}`);
  if (!Array.isArray(lista)) return lista;
  return lista.filter((e) => (e.empleador || SIN_ASIGNAR) === r.contratistaPlanilla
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

async function cargarDetalle(fecha, cultivo) {
  const k = `${fecha}|${cultivo}`;
  if (Array.isArray(detalles.get(k))) return;
  try {
    detalles.set(k, await leerDetalle(fecha, CULTIVOS[cultivo]));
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
    const [fecha, cultivo] = id.split('|');
    await cargarDetalle(fecha, cultivo);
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
    for (const r of filas) await cargarDetalle(r.fecha, r.cultivo);
    const conValores = !ocultarValores;
    const suma = (lista, fn) => lista.reduce((s, r) => s + fn(r), 0);
    const cer = filas.filter((r) => r.cultivo === 'cerezas');
    const ara = filas.filter((r) => r.cultivo === 'arandanos');
    const titulos = ['Fecha', 'Cultivo', 'Contratista', 'Hora', 'Variedad', 'Cuartel', 'Cantidad', 'Kg neto', 'Digitador', 'Registro',
      ...(conValores ? ['Pago del día', 'Piso aplicado'] : [])];
    const cabecera = [
      X.titulo(`Ficha del trabajador — Fundo ${FUNDO.nombre}`, titulos.length),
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
        `${fmtFecha(r.fecha)} ${diaSemana(r.fecha)}`, NOMBRE_CULTIVO[r.cultivo], r.contratista, '', '', '',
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
    const nombre = `ficha_${FUNDO.id}_${(ficha.rut || ficha.nombre).replace(/[^\w-]+/g, '_')}.xlsx`;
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
function leerRut(texto) {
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
  const rut = leerRut(texto);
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
      buscarPorPulsera(textos.find((x) => leerRut(x)) || textos.join(' '));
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
  $('#v-lista').hidden = b.dataset.vista !== 'lista';
  $('#v-ingresos').hidden = b.dataset.vista !== 'ingresos';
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
function renderIngresos() {
  if (!rangoIngresosElegido) rangoIngresos('todo');
  const lista = ingresosFiltrados();
  ingresosVisibles = lista.map((i) => ({ i, t: trabajadorDe(i) }));
  const sinCosecha = ingresosVisibles.filter((x) => !x.t || x.t.sinCosecha).length;
  const distintos = ingresosVisibles.filter((x) => x.t && !x.t.sinCosecha && normalizar(x.i.nombre) !== normalizar(x.t.nombre)).length;
  $('#i-kpis').innerHTML = [
    ['Grabaciones', fmt0.format(lista.length)],
    ['Trabajadores', fmt0.format(new Set(lista.map((i) => i.cuerpo || cuerpoDe(i.rut))).size)],
    ['Contratistas', fmt0.format(new Set(lista.map((i) => i.empleador)).size)],
    ['Sin registros de cosecha', fmt0.format(sinCosecha)],
    ['Nombre distinto al de cosechas', fmt0.format(distintos)],
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');
  $('#i-aviso').textContent = ingresos.length
    ? `Mostrando ${fmt0.format(lista.length)} de ${fmt0.format(ingresos.length)} grabaciones (${fmtFecha($('#i-desde').value)} a ${fmtFecha($('#i-hasta').value)}).`
    : 'Aún no hay pulseras grabadas con la app Enrolamiento.';

  // Resumen por día
  const porDia = new Map();
  for (const i of lista) {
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
  $('#i-exportar').disabled = !lista.length;
}

$('#i-tabla').addEventListener('click', (e) => {
  const x = ingresosVisibles[e.target.closest('tbody tr[data-n]')?.dataset.n];
  if (x?.t) abrirFicha(x.t);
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
