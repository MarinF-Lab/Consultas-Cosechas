import { iniciarSesion, cerrarSesion, alCambiarSesion } from './sesion.js';
import { parsearArchivoSGA } from './parser.js';
import { agruparPorFecha, calcularPagoDia, consolidarPeriodo, SIN_ASIGNAR } from './calculo.js';
import { leerConfig, guardarConfig, guardarDia, eliminarDia, leerDias, listarCargas } from './datos.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtN = new Intl.NumberFormat('es-CL');
const fmt$ = (n) => `$${fmtN.format(Math.round(n))}`;
const fmtFecha = (iso) => iso.split('-').reverse().join('-');

let config = { variedades: [], pisos: {} };
let ultimoResultado = null; // { filas, variedades, desde, hasta, porDia }

// ---------- Sesión ----------
alCambiarSesion(async (usuario) => {
  $('#vista-login').hidden = !!usuario;
  $('#vista-app').hidden = !usuario;
  if (usuario) await iniciarApp();
});

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  const boton = e.submitter;
  boton.disabled = true;
  try {
    await iniciarSesion($('#login-usuario').value, $('#login-clave').value);
  } catch {
    $('#login-error').textContent = 'Usuario o contraseña incorrectos.';
  } finally {
    boton.disabled = false;
  }
});
$('#btn-salir').addEventListener('click', () => cerrarSesion());

// ---------- Pestañas ----------
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('activo', b === btn));
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `tab-${btn.dataset.tab}`; });
    if (btn.dataset.tab === 'carga') renderCargas();
    if (btn.dataset.tab === 'config') renderConfig();
  });
});

async function iniciarApp() {
  config = await leerConfig();
  const cargas = await listarCargas(1);
  const fecha = cargas[0]?.fecha || new Date().toISOString().slice(0, 10);
  $('#f-desde').value = fecha;
  $('#f-hasta').value = fecha;
  if (cargas.length) await consultar();
  else $('#pago-aviso').textContent = 'Aún no hay días cargados. Ve a "Cargar archivo".';
}

// ---------- Pago por trabajador ----------
$('#form-consulta').addEventListener('submit', (e) => { e.preventDefault(); consultar(); });
['#f-contratista', '#f-buscar'].forEach((s) => $(s).addEventListener('input', () => ultimoResultado && renderPago()));
$('#f-por-dia').addEventListener('change', () => consultar());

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
    ultimoResultado = { filas, variedades, desde, hasta, porDia, diasCargados: dias.map((d) => d.fecha) };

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

function renderPago() {
  const { variedades, porDia, diasCargados, desde, hasta } = ultimoResultado;
  const filas = filasFiltradas();
  const tot = filas.reduce((a, f) => {
    a.totes += f.totalTotes; a.pagoTotes += f.pagoTotes; a.ajuste += f.ajustePiso; a.pago += f.pagoTotal;
    for (const v of variedades) a.porVar[v] = (a.porVar[v] || 0) + (f.totes[v] || 0);
    return a;
  }, { totes: 0, pagoTotes: 0, ajuste: 0, pago: 0, porVar: {} });
  const trabajadores = new Set(filas.filter((f) => f.trabajador !== SIN_ASIGNAR).map((f) => `${f.contratista}|${f.trabajador}|${f.rut}`)).size;

  $('#kpis').innerHTML = [
    ['Total totes', fmtN.format(tot.totes)],
    ['Total a pagar', fmt$(tot.pago)],
    ['Ajuste por piso', fmt$(tot.ajuste)],
    ['Trabajadores', fmtN.format(trabajadores)],
    ['Días cargados', fmtN.format(diasCargados.length)],
  ].map(([t, v]) => `<div class="kpi"><span>${t}</span><b>${v}</b></div>`).join('');

  const avisos = [];
  if (!diasCargados.length) avisos.push(`No hay días cargados entre ${fmtFecha(desde)} y ${fmtFecha(hasta)}.`);
  const sinTarifa = [...new Set(filas.flatMap((f) => f.sinTarifa))];
  if (sinTarifa.length) avisos.push(`⚠ Variedades sin tarifa configurada: ${sinTarifa.join(', ')} (tarifa $0). Complétalas en Configuración.`);
  const sinAsignar = filas.filter((f) => f.trabajador === SIN_ASIGNAR).reduce((s, f) => s + f.totalTotes, 0);
  if (sinAsignar) avisos.push(`⚠ ${sinAsignar} totes sin trabajador asignado (marcados en amarillo).`);
  $('#pago-aviso').textContent = avisos.join('  ');

  const cab = [
    ...(porDia ? ['Fecha'] : []), 'Contratista', 'Trabajador', 'RUT',
    ...variedades.map((v) => `Totes ${v}`), 'Totes', 'Pago totes', 'Ajuste piso', 'Pago total',
    porDia ? 'Piso' : 'Días',
  ];
  const numDesde = (porDia ? 1 : 0) + 3;
  const th = cab.map((c, i) => `<th class="${i >= numDesde ? 'num' : ''}">${esc(c)}</th>`).join('');

  const cuerpo = filas.map((f) => {
    const extra = porDia
      ? (f.aplicaPiso ? `<span class="etiqueta">Piso ${fmt$(f.piso)}</span>` : (f.piso ? fmt$(f.piso) : '—'))
      : `${f.diasTrabajados}${f.diasConPiso ? ` <span class="etiqueta">${f.diasConPiso} c/piso</span>` : ''}`;
    return `<tr class="${f.trabajador === SIN_ASIGNAR ? 'sin-asignar' : ''}">
      ${porDia ? `<td>${fmtFecha(f.fecha)}</td>` : ''}
      <td>${esc(f.contratista)}</td><td>${esc(f.trabajador)}</td><td>${esc(f.rut)}</td>
      ${variedades.map((v) => `<td class="num">${f.totes[v] ? fmtN.format(f.totes[v]) : ''}</td>`).join('')}
      <td class="num">${fmtN.format(f.totalTotes)}</td>
      <td class="num">${fmt$(f.pagoTotes)}</td>
      <td class="num">${f.ajustePiso ? fmt$(f.ajustePiso) : ''}</td>
      <td class="num"><b>${fmt$(f.pagoTotal)}</b></td>
      <td class="num">${extra}</td></tr>`;
  }).join('');

  const pie = filas.length ? `<tr class="total">
      <td colspan="${numDesde}">Total</td>
      ${variedades.map((v) => `<td class="num">${fmtN.format(tot.porVar[v] || 0)}</td>`).join('')}
      <td class="num">${fmtN.format(tot.totes)}</td><td class="num">${fmt$(tot.pagoTotes)}</td>
      <td class="num">${fmt$(tot.ajuste)}</td><td class="num">${fmt$(tot.pago)}</td><td></td></tr>` : '';

  $('#tabla-pago').innerHTML = `<thead><tr>${th}</tr></thead><tbody>${cuerpo}${pie}</tbody>`;
  $('#btn-exportar').disabled = !filas.length;
}

$('#btn-exportar').addEventListener('click', async () => {
  const { variedades, porDia, desde, hasta } = ultimoResultado;
  const filas = filasFiltradas();
  const negrita = (value) => ({ value, fontWeight: 'bold' });
  const cab = [
    ...(porDia ? ['Fecha'] : []), 'Contratista', 'Trabajador', 'RUT',
    ...variedades.map((v) => `Totes ${v}`), 'Totes', 'Pago totes', 'Ajuste piso', 'Pago total',
    porDia ? 'Piso aplicado' : 'Días trabajados', ...(porDia ? [] : ['Días con piso']),
  ];
  const datos = filas.map((f) => [
    ...(porDia ? [fmtFecha(f.fecha)] : []), f.contratista, f.trabajador, f.rut,
    ...variedades.map((v) => f.totes[v] || 0), f.totalTotes, f.pagoTotes, f.ajustePiso, f.pagoTotal,
    ...(porDia ? [f.aplicaPiso ? 'Sí' : 'No'] : [f.diasTrabajados, f.diasConPiso]),
  ]);
  const suma = (k) => filas.reduce((s, f) => s + f[k], 0);
  const hoja = [
    [negrita('PAGO DE COSECHA POR TRABAJADOR')],
    ['Periodo', `${fmtFecha(desde)} a ${fmtFecha(hasta)}`],
    ['Contratista', $('#f-contratista').value || 'Todos'],
    ['Total totes', suma('totalTotes'), 'Total a pagar', suma('pagoTotal')],
    [],
    cab.map(negrita),
    ...datos,
  ];
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const nombre = `pago_trabajadores_${desde}${desde !== hasta ? `_${hasta}` : ''}.xlsx`;
  await writeExcelFile(hoja, { columns: cab.map((c, i) => ({ width: i < 3 + (porDia ? 1 : 0) ? 28 : 14 })) }).toFile(nombre);
});

// ---------- Carga de archivos ----------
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
      const { registros, errores } = parsearArchivoSGA(await archivo.text());
      if (!registros.length) throw new Error('No se encontraron registros.');
      const porFecha = agruparPorFecha(registros);

      if (registrarVariedades(registros)) await guardarConfig(config);

      for (const [fecha, regs] of porFecha) {
        const { reemplazado } = await guardarDia(fecha, regs, archivo.name);
        log(`✅ <b>${esc(archivo.name)}</b> → ${fmtFecha(fecha)}: ${fmtN.format(regs.length)} registros ${reemplazado ? '(reemplazó la carga anterior)' : ''}`);
      }
      if (errores.length) log(`⚠ ${errores.length} filas omitidas: ${esc(errores.slice(0, 3).join('; '))}${errores.length > 3 ? '…' : ''}`);
      log(`<span class="aviso">Procesado en ${((performance.now() - t0) / 1000).toFixed(1)} s</span>`);
    } catch (err) {
      console.error(err);
      log(`❌ <b>${esc(archivo.name)}</b>: ${esc(err.message)}`);
    }
  }
  renderCargas();
}

/** Agrega a la configuración variedades/cuarteles nuevos detectados. */
function registrarVariedades(registros) {
  let cambio = false;
  for (const r of registros) {
    let v = config.variedades.find((x) => x.nombre === r.variedad);
    if (!v) {
      v = { nombre: r.variedad, tarifa: 0, cuarteles: [] };
      config.variedades.push(v);
      cambio = true;
      log(`ℹ Nueva variedad detectada: <b>${esc(r.variedad)}</b>. Configura su tarifa.`);
    }
    if (r.cuartel && !v.cuarteles.includes(r.cuartel)) {
      v.cuarteles.push(r.cuartel);
      v.cuarteles.sort();
      cambio = true;
    }
  }
  return cambio;
}

async function renderCargas() {
  const cargas = await listarCargas();
  $('#tabla-cargas').innerHTML = `<thead><tr><th>Fecha</th><th class="num">Registros</th><th class="num">Totes</th>
    <th class="num">Trabajadores</th><th>Archivo</th><th>Cargado</th><th></th></tr></thead><tbody>${
    cargas.map((c) => `<tr><td>${fmtFecha(c.fecha)}</td><td class="num">${fmtN.format(c.registros)}</td>
      <td class="num">${fmtN.format(c.totes || 0)}</td><td class="num">${c.trabajadores}</td>
      <td>${esc(c.archivo)}</td><td>${c.cargadoEn?.toDate?.().toLocaleString('es-CL') || ''}</td>
      <td><button class="peligro" data-borrar="${esc(c.fecha)}">Eliminar</button></td></tr>`).join('')
    || '<tr><td colspan="7">Sin cargas.</td></tr>'}</tbody>`;
}

$('#tabla-cargas').addEventListener('click', async (e) => {
  const fecha = e.target.dataset?.borrar;
  if (!fecha || !confirm(`¿Eliminar todos los datos del ${fmtFecha(fecha)}?`)) return;
  await eliminarDia(fecha);
  renderCargas();
});

// ---------- Configuración ----------
function renderConfig() {
  $('#tabla-variedades').innerHTML = `<thead><tr><th>Variedad</th><th>Tarifa por tote ($)</th><th>Cuarteles (separados por coma)</th><th></th></tr></thead><tbody>${
    config.variedades.map((v, i) => `<tr data-i="${i}">
      <td><input data-k="nombre" value="${esc(v.nombre)}" /></td>
      <td><input data-k="tarifa" type="number" min="0" step="1" value="${esc(v.tarifa)}" /></td>
      <td><input data-k="cuarteles" value="${esc(v.cuarteles.join(', '))}" /></td>
      <td><button class="peligro" data-quitar-var="${i}">Quitar</button></td></tr>`).join('')}</tbody>`;

  const pisos = Object.entries(config.pisos).sort(([a], [b]) => b.localeCompare(a));
  $('#tabla-pisos').innerHTML = `<thead><tr><th>Fecha</th><th>Piso ($)</th><th></th></tr></thead><tbody>${
    pisos.map(([f, m]) => `<tr>
      <td><input data-k="fecha" type="date" value="${esc(f)}" /></td>
      <td><input data-k="monto" type="number" min="0" step="1" value="${esc(m)}" /></td>
      <td><button class="peligro" data-quitar-piso>Quitar</button></td></tr>`).join('')}</tbody>`;
  $('#config-estado').textContent = '';
}

function leerFormularioConfig() {
  const variedades = [...$('#tabla-variedades').querySelectorAll('tbody tr')].map((tr) => ({
    nombre: tr.querySelector('[data-k=nombre]').value.trim(),
    tarifa: Number(tr.querySelector('[data-k=tarifa]').value) || 0,
    cuarteles: tr.querySelector('[data-k=cuarteles]').value.split(',').map((s) => s.trim()).filter(Boolean),
  })).filter((v) => v.nombre);
  const pisos = {};
  $('#tabla-pisos').querySelectorAll('tbody tr').forEach((tr) => {
    const f = tr.querySelector('[data-k=fecha]').value;
    const m = Number(tr.querySelector('[data-k=monto]').value) || 0;
    if (f && m > 0) pisos[f] = m;
  });
  return { variedades, pisos };
}

$('#btn-add-variedad').addEventListener('click', () => {
  config = leerFormularioConfig();
  config.variedades.push({ nombre: '', tarifa: 0, cuarteles: [] });
  renderConfig();
});
$('#btn-add-piso').addEventListener('click', () => {
  config = leerFormularioConfig();
  $('#tabla-pisos tbody').insertAdjacentHTML('afterbegin', `<tr>
    <td><input data-k="fecha" type="date" value="${esc($('#f-hasta').value)}" /></td>
    <td><input data-k="monto" type="number" min="0" step="1" /></td>
    <td><button class="peligro" data-quitar-piso>Quitar</button></td></tr>`);
});
$('#tab-config').addEventListener('click', (e) => {
  if (e.target.dataset.quitarVar !== undefined || e.target.hasAttribute('data-quitar-piso')) e.target.closest('tr').remove();
});
$('#btn-guardar-config').addEventListener('click', async () => {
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
