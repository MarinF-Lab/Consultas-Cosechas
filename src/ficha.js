// Ficha del trabajador: resumen, pago por día y entregas individuales en el rango elegido.
import { CULTIVO, FUNDO, redondear } from './cultivo.js';
import { calcularPagoDia, esFestivo, SIN_ASIGNAR } from './calculo.js';
import { leerDias, leerDetalle } from './datos.js';
import { calcularRango } from './rangos.js';
import * as X from './excel.js';
import { ACTIVO as CON_AJUSTES, ajustarEntregas, claveDe } from './ajustes.js';

const U = CULTIVO;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtN = new Intl.NumberFormat('es-CL', { maximumFractionDigits: U.decimales });
const fmt1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });
const fmtKg = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const fmt$ = (n) => `$${fmtN.format(Math.round(n))}`;
const fmtFecha = (iso) => iso.split('-').reverse().join('-');
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaSemana = (iso) => DIAS_SEMANA[new Date(`${iso}T12:00:00`).getDay()];

let obtenerConfig = () => ({});
let trab = null;        // { trabajador, contratista, rut }
let resultado = null;   // { desde, hasta, dias: [...], variedades }
const detalles = new Map(); // fecha → entregas del día (caché)
const abiertos = new Set();
let consulta = 0;       // descarta respuestas de consultas anteriores
const CLAVE_VALORES = 'ficha-ocultar-valores';
let ocultarValores = localStorage.getItem(CLAVE_VALORES) === '1';

/** Coincide por RUT; sin RUT, por nombre y contratista. */
// Solo los días con el contratista de la fila elegida (un trabajador puede tener varios).
const esDelTrabajador = (f) => f.trabajador !== SIN_ASIGNAR && f.contratista === trab.contratista
  && (trab.rut ? f.rut === trab.rut : f.trabajador === trab.trabajador);
const entregaDelTrabajador = (r) => (r.empleador || SIN_ASIGNAR) === trab.contratista
  && (trab.rut ? r.rut === trab.rut : r.cosechero === trab.trabajador);

export function iniciarFicha({ config }) {
  obtenerConfig = config;
  const dlg = $('#ficha');
  $('#ficha-cerrar').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('#ficha-filtros').addEventListener('submit', (e) => { e.preventDefault(); cargar(); });
  $('#ficha-temporada').addEventListener('click', async () => {
    const r = await calcularRango('temporada');
    $('#fi-desde').value = r.desde;
    $('#fi-hasta').value = r.hasta;
    cargar();
  });
  $('#ficha-valores').addEventListener('click', () => {
    ocultarValores = !ocultarValores;
    localStorage.setItem(CLAVE_VALORES, ocultarValores ? '1' : '0');
    botonValores();
    if (resultado) render();
  });
  botonValores();
  $('#ficha-tabla').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-fecha]');
    if (tr) alternarDia(tr.dataset.fecha);
  });
  $('#ficha-exportar').addEventListener('click', exportar);
  // Editar los datos del trabajador en la sección Trabajadores (solo fundos que la tienen).
  $('#ficha-editar').hidden = !CON_AJUSTES;
  $('#ficha-editar').addEventListener('click', () => {
    if (trab) location.href = `/${FUNDO.id}/trabajadores?editar=${encodeURIComponent(claveDe(trab))}`;
  });
}

function botonValores() {
  const b = $('#ficha-valores');
  b.textContent = ocultarValores ? 'Mostrar valores' : 'Ocultar valores';
  b.setAttribute('aria-pressed', String(ocultarValores));
  b.classList.toggle('activo', ocultarValores);
}

export function abrirFicha(trabajador, desde, hasta) {
  if (!trabajador || trabajador.trabajador === SIN_ASIGNAR) return;
  trab = trabajador;
  resultado = null;
  abiertos.clear();
  $('#ficha-nombre').textContent = trab.trabajador;
  $('#ficha-sub').textContent = [trab.rut && `RUT ${trab.rut}`, trab.contratista].filter(Boolean).join(' · ');
  $('#fi-desde').value = desde;
  $('#fi-hasta').value = hasta;
  $('#ficha-kpis').innerHTML = '';
  $('#ficha-grafico').innerHTML = '';
  $('#ficha-tabla').innerHTML = '';
  const dlg = $('#ficha');
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.ficha-caja').scrollTop = 0;
  cargar();
}

async function cargar() {
  const desde = $('#fi-desde').value;
  const hasta = $('#fi-hasta').value;
  if (!desde || !hasta || !trab) return;
  const id = ++consulta;
  $('#ficha-aviso').textContent = 'Cargando…';
  $('#ficha-exportar').disabled = true;
  try {
    const config = obtenerConfig();
    const leidos = await leerDias(desde, hasta);
    if (id !== consulta) return;
    const dias = [];
    for (const d of leidos) {
      const filas = d.resumen.filter(esDelTrabajador);
      if (filas.length) dias.push(combinar(calcularPagoDia(filas, d.fecha, config), d.fecha, config));
    }
    const variedades = [...new Set(dias.flatMap((d) => Object.keys(d.totes)))].sort();
    resultado = { desde, hasta, dias, variedades, diasCargados: leidos.length };
    abiertos.clear();
    render();
  } catch (err) {
    console.error(err);
    $('#ficha-aviso').textContent = `Error al consultar: ${err.message}`;
  }
}

/** Une las filas de un mismo día (p. ej. si trabajó con dos contratistas). */
function combinar(pagos, fecha, config) {
  const r = {
    fecha, festivo: esFestivo(fecha, config), totes: {}, totalTotes: 0, envases: 0,
    pagoTotes: 0, ajustePiso: 0, pagoTotal: 0, piso: 0, aplicaPiso: false, sinTarifa: new Set(), contratistas: new Set(),
  };
  for (const p of pagos) {
    for (const [v, n] of Object.entries(p.totes)) r.totes[v] = redondear((r.totes[v] || 0) + n);
    r.totalTotes = redondear(r.totalTotes + p.totalTotes);
    r.envases += p.envases || 0;
    r.pagoTotes += p.pagoTotes;
    r.ajustePiso += p.ajustePiso;
    r.pagoTotal += p.pagoTotal;
    r.piso = Math.max(r.piso, p.piso);
    r.aplicaPiso ||= p.aplicaPiso;
    p.sinTarifa.forEach((v) => r.sinTarifa.add(v));
    r.contratistas.add(p.contratista);
  }
  return r;
}

function columnas(variedades) {
  const todas = [
    { t: 'Fecha', v: (d) => `${fmtFecha(d.fecha)} ${diaSemana(d.fecha)}`, x: (d) => fmtFecha(d.fecha) },
    ...variedades.map((v) => ({ t: `${U.colVar} ${v}`, n: true, v: (d) => d.totes[v] || 0 })),
    ...(U.envase ? [{ t: U.envase.nombre, n: true, v: (d) => d.envases }] : []),
    { t: U.colTotal, n: true, v: (d) => d.totalTotes },
    { t: `Pago ${U.unidad}`, n: true, $: true, v: (d) => d.pagoTotes },
    { t: 'Ajuste piso', n: true, $: true, v: (d) => d.ajustePiso },
    { t: 'Pago total', n: true, $: true, v: (d) => d.pagoTotal },
    { t: 'Piso aplicado', $: true, v: (d) => (d.aplicaPiso ? 'Sí' : 'No') },
  ];
  return ocultarValores ? todas.filter((c) => !c.$) : todas;
}

function render() {
  const { dias, variedades, desde, hasta, diasCargados } = resultado;
  const suma = (fn) => dias.reduce((s, d) => s + fn(d), 0);
  const total = suma((d) => d.totalTotes);
  const pago = suma((d) => d.pagoTotal);
  const ajuste = suma((d) => d.ajustePiso);
  const conPiso = dias.filter((d) => d.aplicaPiso).length;

  $('#ficha-kpis').innerHTML = [
    [`Total ${U.unidad}`, fmtN.format(redondear(total))],
    ...(U.envase ? [[`Total ${U.envase.nombre.toLowerCase()}`, fmtN.format(suma((d) => d.envases))]] : []),
    ['Días trabajados', fmtN.format(dias.length)],
    [`Promedio por día`, `${fmt1.format(dias.length ? total / dias.length : 0)} ${U.unidad}`],
    ...(ocultarValores ? [] : [
      ['Pago total', fmt$(pago)],
      ['Ajuste por piso', ajuste ? `${fmt$(ajuste)} <small>(${conPiso} ${conPiso === 1 ? 'día' : 'días'})</small>` : '$0'],
    ]),
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');

  const avisos = [];
  if (!diasCargados) avisos.push(`No hay días cargados entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}.`);
  else if (!dias.length) avisos.push(`Sin entregas entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}.`);
  const sinTarifa = [...new Set(dias.flatMap((d) => [...d.sinTarifa]))];
  if (sinTarifa.length && !ocultarValores) avisos.push(`⚠ Variedades sin tarifa: ${sinTarifa.join(', ')}.`);
  if (dias.length) avisos.push('Toca un día para ver sus entregas.');
  $('#ficha-aviso').textContent = avisos.join('  ');

  renderGrafico(dias);
  renderTabla();
  $('#ficha-exportar').disabled = !dias.length;
}

// Barras simples con CSS (sin cargar la librería de gráficos).
function renderGrafico(dias) {
  if (dias.length < 2) { $('#ficha-grafico').innerHTML = ''; return; }
  const max = Math.max(...dias.map((d) => d.totalTotes)) || 1;
  const prom = dias.reduce((s, d) => s + d.totalTotes, 0) / dias.length;
  const ALTO = 110; // px de la barra más alta
  const px = (v) => Math.max(2, Math.round((v / max) * ALTO));
  $('#ficha-grafico').innerHTML = `
    <div class="fg-barras">
      <span class="fg-prom" style="bottom:calc(1.2rem + ${px(prom)}px)" title="Promedio ${fmt1.format(prom)}"></span>
      ${dias.map((d) => `
        <button type="button" class="fg-col${d.festivo ? ' festivo' : ''}${d.aplicaPiso && !ocultarValores ? ' piso' : ''}" data-ir="${d.fecha}"
          title="${fmtFecha(d.fecha)} ${diaSemana(d.fecha)}: ${fmtN.format(d.totalTotes)} ${U.unidad}${ocultarValores ? '' : ` · ${fmt$(d.pagoTotal)}`}">
          <span class="fg-pista">
            <span class="fg-val" style="bottom:${px(d.totalTotes) + 2}px">${fmt1.format(d.totalTotes)}</span>
            <span class="fg-barra" style="height:${px(d.totalTotes)}px"></span>
          </span>
          <span class="fg-dia">${d.fecha.slice(8, 10)}-${d.fecha.slice(5, 7)}</span>
        </button>`).join('')}
    </div>
    <p class="fg-leyenda"><i class="ley-prom"></i> promedio ${fmt1.format(prom)} ${U.unidad}/día
      <i class="ley-fest"></i> domingo/feriado${ocultarValores ? '' : ' <i class="ley-piso"></i> con piso'}</p>`;
  $('#ficha-grafico').querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => {
    const f = b.dataset.ir;
    if (!abiertos.has(f)) alternarDia(f);
    $(`#ficha-tabla tr[data-fecha="${f}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }));
}

function renderTabla() {
  const { dias, variedades } = resultado;
  const cols = columnas(variedades);
  const celda = (c, d) => {
    const val = c.v(d);
    if (!c.n) return esc(val);
    if (c.$) return c.t === 'Ajuste piso' && !val ? '' : (c.t === 'Pago total' ? `<b>${fmt$(val)}</b>` : fmt$(val));
    if (c.n) return val ? fmtN.format(val) : '';
    return esc(val);
  };
  const th = `<th></th>${cols.map((c) => `<th class="${c.n ? 'num' : ''}">${esc(c.t)}</th>`).join('')}`;
  const cuerpo = dias.map((d) => {
    const abierto = abiertos.has(d.fecha);
    const fila = `<tr class="dia${abierto ? ' abierto' : ''}${d.festivo ? ' es-festivo' : ''}" data-fecha="${d.fecha}" tabindex="0" aria-expanded="${abierto}">
      <td class="flecha">${abierto ? '▾' : '▸'}</td>${cols.map((c) => `<td class="${c.n ? 'num' : ''}">${celda(c, d)}</td>`).join('')}</tr>`;
    return abierto ? fila + filaEntregas(d.fecha, cols.length + 1) : fila;
  }).join('');
  const suma = (fn) => dias.reduce((s, d) => s + fn(d), 0);
  const pie = dias.length ? `<tr class="total"><td></td><td>Total</td>${cols.slice(1).map((c) => {
    if (!c.n) return '<td></td>';
    const s = suma(c.v);
    return `<td class="num">${c.$ ? fmt$(s) : fmtN.format(redondear(s))}</td>`;
  }).join('')}</tr>` : '';
  $('#ficha-tabla').innerHTML = `<thead><tr>${th}</tr></thead><tbody>${cuerpo}</tbody><tfoot>${pie}</tfoot>`;
}

const COLS_ENTREGA = [
  { t: 'Hora', v: (r) => (r.hora || '').slice(0, 5) },
  { t: 'Variedad', v: (r) => r.variedad },
  { t: 'Cuartel', v: (r) => r.cuartel },
  { t: 'Cuadrilla', v: (r) => r.grupo || '', pesaje: true },
  { t: 'Tara', n: true, kg: true, v: (r) => r.tara || 0, pesaje: true },
  { t: U.envase ? U.envase.nombre : 'Totes', n: true, v: (r) => r.cantidad || 0 },
  { t: 'Kg neto', n: true, kg: true, v: (r) => r.pesoNeto || 0 },
  { t: 'Digitador', v: (r) => r.digitador },
  { t: 'Registro', v: (r) => r.id },
];

function filaEntregas(fecha, colspan) {
  const lista = detalles.get(fecha);
  let contenido;
  if (!lista) contenido = '<p class="aviso">Cargando entregas…</p>';
  else if (lista.error) contenido = `<p class="aviso">Error: ${esc(lista.error)}</p>`;
  else {
    const propias = lista.filter(entregaDelTrabajador);
    // Cuadrilla y tara solo existen en registros de la app Pesaje.
    const cols = COLS_ENTREGA.filter((c) => !c.pesaje || propias.some((r) => r.grupo || r.tara));
    contenido = `<table class="entregas"><thead><tr>${cols.map((c) => `<th class="${c.n ? 'num' : ''}">${c.t}</th>`).join('')}</tr></thead>
      <tbody>${propias.map((r) => `<tr>${cols.map((c) => {
        const v = c.v(r);
        return `<td class="${c.n ? 'num' : ''}">${c.n ? (c.kg ? fmtKg.format(v) : fmtN.format(v)) : esc(v)}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table>
      <p class="aviso">${propias.length} ${propias.length === 1 ? 'entrega' : 'entregas'}.</p>`;
  }
  return `<tr class="entregas-fila"><td colspan="${colspan}"><div class="entregas-caja">${contenido}</div></td></tr>`;
}

async function alternarDia(fecha) {
  if (abiertos.has(fecha)) abiertos.delete(fecha);
  else abiertos.add(fecha);
  renderTabla();
  if (abiertos.has(fecha) && !detalles.has(fecha)) {
    await cargarDetalle(fecha);
    renderTabla();
  }
}

async function cargarDetalle(fecha) {
  try {
    // Con la identidad ajustada (correcciones y pulsera), igual que el resumen.
    detalles.set(fecha, ajustarEntregas(await leerDetalle(fecha), fecha));
  } catch (err) {
    console.error(err);
    detalles.set(fecha, { error: err.message });
  }
}

/** El caché de entregas se invalida al cargar o borrar días. */
export function olvidarDetalles() { detalles.clear(); }

async function exportar() {
  if (!resultado?.dias.length) return;
  const boton = $('#ficha-exportar');
  boton.disabled = true;
  const texto = boton.textContent;
  boton.textContent = 'Preparando…';
  try {
    const { dias, variedades, desde, hasta } = resultado;
    for (const d of dias) if (!detalles.has(d.fecha) || detalles.get(d.fecha).error) await cargarDetalle(d.fecha);
    const conValores = !ocultarValores;
    const suma = (lista, fn) => lista.reduce((s, x) => s + fn(x), 0);
    const total = suma(dias, (d) => d.totalTotes);
    const nombreCant = U.envase ? U.envase.nombre : 'Totes';

    // Hoja 1: la ficha como se ve abierta: cada día con sus entregas por hora.
    const titulos = ['Fecha', 'Hora', 'Variedad', 'Cuartel', nombreCant, 'Kg neto', 'Digitador', 'Registro',
      ...(conValores ? ['Pago del día', 'Piso aplicado'] : [])];
    const cabecera = [
      X.titulo(`Ficha del trabajador — ${U.nombre} · Fundo ${FUNDO.nombre}`, titulos.length),
      ...X.bloque([
        ['Trabajador', trab.trabajador],
        ['RUT', trab.rut || '—'],
        ['Contratista', [...new Set(dias.flatMap((d) => [...d.contratistas]))].join(', ') || trab.contratista],
        ['Periodo', `${fmtFecha(desde)} a ${fmtFecha(hasta)}`],
        [`Total ${U.unidad}`, redondear(total), X.FORMATO.unidad],
        ['Días trabajados', dias.length],
        ['Promedio por día', dias.length ? Math.round((total / dias.length) * 10) / 10 : 0, '#,##0.0'],
        ...(U.envase ? [[`Total ${U.envase.nombre.toLowerCase()}`, suma(dias, (d) => d.envases)]] : []),
        ...(conValores ? [
          ['Pago total', Math.round(suma(dias, (d) => d.pagoTotal)), X.FORMATO.pesos],
          ['Ajuste por piso', Math.round(suma(dias, (d) => d.ajustePiso)), X.FORMATO.pesos],
        ] : []),
      ], [1, 2, 2, 3]),
      X.filaVacia(),
    ];
    const cuerpo = [];
    let totCant = 0;
    let totKg = 0;
    for (const d of dias) {
      const lista = detalles.get(d.fecha);
      const propias = Array.isArray(lista) ? lista.filter(entregaDelTrabajador) : [];
      const cant = suma(propias, (r) => r.cantidad || 0);
      const kg = Math.round(suma(propias, (r) => r.pesoNeto || 0) * 100) / 100;
      totCant += cant;
      totKg += kg;
      cuerpo.push(X.fila([
        `${fmtFecha(d.fecha)} ${diaSemana(d.fecha)}`, '',
        Object.entries(d.totes).map(([v, n]) => `${v} ${fmtN.format(n)}`).join(' · '), '',
        { v: cant, f: X.FORMATO.entero }, { v: kg, f: X.FORMATO.kg }, '',
        `${propias.length} ${propias.length === 1 ? 'entrega' : 'entregas'}`,
        ...(conValores ? [{ v: Math.round(d.pagoTotal), f: X.FORMATO.pesos }, d.aplicaPiso ? 'Sí' : 'No'] : []),
      ], { destacado: true }));
      propias.forEach((r, i) => cuerpo.push(X.fila([
        '', (r.hora || '').slice(0, 5), r.variedad, r.cuartel,
        { v: r.cantidad || 0, f: X.FORMATO.entero }, { v: r.pesoNeto || 0, f: X.FORMATO.kg },
        r.digitador, r.id != null ? String(r.id) : '',
        ...(conValores ? ['', ''] : []),
      ], { zebra: i % 2 === 1, estilo: { textColor: '#3d434b' } })));
    }
    cuerpo.push(X.fila([
      'Total', '', '', '', { v: totCant, f: X.FORMATO.entero }, { v: Math.round(totKg * 100) / 100, f: X.FORMATO.kg }, '', '',
      ...(conValores ? [{ v: Math.round(suma(dias, (d) => d.pagoTotal)), f: X.FORMATO.pesos }, ''] : []),
    ], { total: true }));

    // Hoja 2: resumen por día (como la tabla de la ficha).
    const cols = columnas(variedades);
    const valor = (c, d) => {
      const v = c.x ? c.x(d) : c.v(d);
      if (typeof v !== 'number') return v;
      return { v: c.$ ? Math.round(v) : redondear(v), f: c.$ ? X.FORMATO.pesos : c.t === U.envase?.nombre ? X.FORMATO.entero : X.FORMATO.unidad };
    };
    const resumen = [
      X.titulo(`Resumen por día — ${trab.trabajador}`, cols.length),
      X.filaVacia(),
      X.encabezado(cols.map((c) => c.t)),
      ...dias.map((d, i) => X.fila(cols.map((c) => valor(c, d)), { zebra: i % 2 === 1 })),
      X.fila(cols.map((c, i) => {
        if (i === 0) return 'Total';
        if (!c.n) return '';
        return valor({ ...c, x: null, v: () => suma(dias, c.v) }, null);
      }), { total: true }),
    ];

    const nombre = `ficha_${FUNDO.id}_${U.id}_${(trab.rut || trab.trabajador).replace(/[^\w-]+/g, '_')}_${desde}${desde !== hasta ? `_${hasta}` : ''}.xlsx`;
    await X.guardar([
      {
        sheet: 'Ficha', data: [...cabecera, X.encabezado(titulos), ...cuerpo], stickyRowsCount: cabecera.length + 1, showGridLines: false,
        columns: X.anchos([16, 8, 26, 10, 11, 11, 18, 22, ...(conValores ? [14, 10] : [])]),
      },
      {
        sheet: 'Resumen por día', data: resumen, stickyRowsCount: 3, showGridLines: false,
        columns: X.anchos(cols.map((c) => (c.t === 'Fecha' ? 16 : c.$ ? 14 : 12))),
      },
    ], nombre);
  } catch (err) {
    console.error(err);
    $('#ficha-aviso').textContent = `Error al exportar: ${err.message}`;
  } finally {
    boton.textContent = texto;
    boton.disabled = false;
  }
}
