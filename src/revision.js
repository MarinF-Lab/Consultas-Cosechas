// Revisión de un día que tiene registros del SGA y de la app Pesaje:
// comparación por trabajador, edición de cantidad y kilos, quitar registros,
// dejar una sola fuente y deshacer (historial en revisiones/).
import { CULTIVO } from './cultivo.js';
import { leerDia, modificarDia, listarRevisiones, deshacerRevision, claveRegistro, origenDe } from './datos.js';

const U = CULTIVO;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtC = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
const fmtKg = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const fmtFecha = (iso) => iso.split('-').reverse().join('-');
const ORIGEN = { sga: 'SGA', pesaje: 'Pesaje' };
const UNIDAD = U.envase ? U.envase.nombre : 'Totes';

let fecha = null;
let registros = [];
let quitar = new Set();       // claves marcadas para quitar
let cambios = new Map();      // clave → { cantidad, pesoNeto }
let abiertos = new Set();     // trabajadores desplegados
let alCambiar = () => {};

const dlg = () => $('#revision');
const quienDe = (r) => r.rut || `nombre:${r.cosechero || ''}`;
const valorDe = (r) => cambios.get(claveRegistro(r)) || r;

export function iniciarRevision({ alCambiarDia }) {
  alCambiar = alCambiarDia;
  $('#rev-cerrar').addEventListener('click', () => cerrar());
  dlg().addEventListener('click', (e) => { if (e.target === dlg()) cerrar(); });
  dlg().addEventListener('cancel', (e) => { if (pendientes() && !confirm('Hay cambios sin guardar. ¿Cerrar igual?')) e.preventDefault(); });
  $('#rev-solo-sga').addEventListener('click', () => dejarSolo('sga'));
  $('#rev-solo-pesaje').addEventListener('click', () => dejarSolo('pesaje'));
  $('#rev-guardar').addEventListener('click', guardar);
  $('#rev-descartar').addEventListener('click', () => { quitar = new Set(); cambios = new Map(); render(); });

  const tabla = $('#rev-tabla');
  tabla.addEventListener('click', (e) => {
    const fila = e.target.closest('tr.rev-trab');
    if (!fila) return;
    const k = fila.dataset.k;
    abiertos.has(k) ? abiertos.delete(k) : abiertos.add(k);
    render();
  });
  tabla.addEventListener('change', (e) => {
    const clave = e.target.closest('[data-clave]')?.dataset.clave;
    if (!clave) return;
    const r = registros.find((x) => claveRegistro(x) === clave);
    if (e.target.matches('.rev-quitar')) {
      e.target.checked ? quitar.add(clave) : quitar.delete(clave);
    } else {
      const fila = e.target.closest('tr');
      const cantidad = Number(fila.querySelector('.rev-cant').value) || 0;
      const pesoNeto = Number(fila.querySelector('.rev-kg').value) || 0;
      if (cantidad === r.cantidad && pesoNeto === (r.pesoNeto || 0)) cambios.delete(clave);
      else cambios.set(clave, { cantidad, pesoNeto });
    }
    render();
  });
  $('#rev-historial').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-deshacer]')?.dataset.deshacer;
    if (!id || !confirm('¿Deshacer este cambio? Los registros vuelven a como estaban.')) return;
    await ejecutar(() => deshacerRevision(id), '✅ Cambio deshecho.');
  });
}

const pendientes = () => quitar.size + cambios.size;
function cerrar() {
  if (pendientes() && !confirm('Hay cambios sin guardar. ¿Cerrar igual?')) return;
  dlg().close();
}

export async function abrirRevision(f) {
  fecha = f;
  quitar = new Set();
  cambios = new Map();
  abiertos = new Set();
  $('#rev-titulo').textContent = `Revisar ${fmtFecha(fecha)}`;
  $('#rev-estado').textContent = 'Cargando…';
  $('#rev-tabla').innerHTML = '';
  if (!dlg().open) dlg().showModal();
  await cargar();
}

async function cargar() {
  const dia = await leerDia(fecha);
  registros = dia?.registros || [];
  $('#rev-estado').textContent = dia ? '' : 'El día no tiene registros.';
  render();
  renderHistorial();
}

function totales(lista) {
  const t = { sga: { n: 0, c: 0, kg: 0 }, pesaje: { n: 0, c: 0, kg: 0 } };
  for (const r of lista) {
    if (quitar.has(claveRegistro(r))) continue;
    const v = valorDe(r);
    const x = t[origenDe(r)];
    x.n++; x.c += v.cantidad || 0; x.kg += v.pesoNeto || 0;
  }
  return t;
}

const dif = (a, b, fmt) => {
  const d = Math.round((a - b) * 1000) / 1000;
  return d ? `<span class="rev-dif">${d > 0 ? '+' : ''}${fmt.format(d)}</span>` : '<span class="rev-igual">=</span>';
};

function render() {
  const t = totales(registros);
  const hayAmbos = t.sga.n && t.pesaje.n;
  $('#rev-sub').textContent = `SGA: ${t.sga.n} registros · Pesaje: ${t.pesaje.n} registros` +
    (hayAmbos ? ' · se están sumando las dos fuentes' : '');
  $('#rev-solo-sga').disabled = !t.sga.n || !t.pesaje.n;
  $('#rev-solo-pesaje').disabled = !t.sga.n || !t.pesaje.n;
  const n = pendientes();
  $('#rev-guardar').disabled = !n;
  $('#rev-descartar').hidden = !n;
  $('#rev-guardar').textContent = n ? `Guardar cambios (${n})` : 'Guardar cambios';

  // Por trabajador
  const grupos = new Map();
  for (const r of registros) {
    const k = quienDe(r);
    if (!grupos.has(k)) grupos.set(k, { k, nombre: r.cosechero || '(sin nombre)', rut: r.rut, contratista: new Set(), regs: [] });
    const g = grupos.get(k);
    g.regs.push(r);
    if (r.empleador) g.contratista.add(r.empleador);
  }
  const lista = [...grupos.values()].map((g) => ({ ...g, t: totales(g.regs) }));
  // Primero los que no cuadran
  const desc = (g) => Math.abs(g.t.sga.c - g.t.pesaje.c) + Math.abs(g.t.sga.kg - g.t.pesaje.kg) / 100;
  lista.sort((a, b) => desc(b) - desc(a) || a.nombre.localeCompare(b.nombre));

  const cab = `<thead><tr><th rowspan="2">Trabajador</th><th rowspan="2">Contratista</th>
    <th colspan="3" class="rev-grupo">SGA</th><th colspan="3" class="rev-grupo">Pesaje</th><th colspan="2" class="rev-grupo">Diferencia</th></tr>
    <tr><th class="num">Reg.</th><th class="num">${UNIDAD}</th><th class="num">Kg</th>
    <th class="num">Reg.</th><th class="num">${UNIDAD}</th><th class="num">Kg</th>
    <th class="num">${UNIDAD}</th><th class="num">Kg</th></tr></thead>`;
  const filaTot = (x) => `<td class="num">${x.n}</td><td class="num">${fmtC.format(x.c)}</td><td class="num">${fmtKg.format(x.kg)}</td>`;
  const cuerpo = lista.map((g) => {
    const editado = g.regs.some((r) => quitar.has(claveRegistro(r)) || cambios.has(claveRegistro(r)));
    const fila = `<tr class="rev-trab${abiertos.has(g.k) ? ' abierto' : ''}${editado ? ' editado' : ''}" data-k="${esc(g.k)}">
      <td>${abiertos.has(g.k) ? '▾' : '▸'} ${esc(g.nombre)} <span class="aviso">${esc(g.rut || '')}</span></td>
      <td>${esc([...g.contratista].join(', '))}</td>
      ${filaTot(g.t.sga)}${filaTot(g.t.pesaje)}
      <td class="num">${dif(g.t.pesaje.c, g.t.sga.c, fmtC)}</td><td class="num">${dif(g.t.pesaje.kg, g.t.sga.kg, fmtKg)}</td></tr>`;
    return abiertos.has(g.k) ? fila + detalle(g.regs) : fila;
  }).join('');
  const pie = `<tfoot><tr><td colspan="2">Total del día</td>${filaTot(t.sga)}${filaTot(t.pesaje)}
    <td class="num">${dif(t.pesaje.c, t.sga.c, fmtC)}</td><td class="num">${dif(t.pesaje.kg, t.sga.kg, fmtKg)}</td></tr></tfoot>`;
  $('#rev-tabla').innerHTML = cab + `<tbody>${cuerpo || '<tr><td colspan="10">Sin registros.</td></tr>'}</tbody>` + pie;
}

function detalle(regs) {
  const orden = [...regs].sort((a, b) => (a.hora || '').localeCompare(b.hora || '') || origenDe(a).localeCompare(origenDe(b)));
  const filas = orden.map((r) => {
    const clave = claveRegistro(r);
    const v = valorDe(r);
    const fuera = quitar.has(clave);
    return `<tr data-clave="${esc(clave)}" class="${fuera ? 'quitado' : ''}${cambios.has(clave) ? ' cambiado' : ''}">
      <td><span class="etiqueta ${origenDe(r) === 'pesaje' ? 'pesaje' : 'sga'}">${ORIGEN[origenDe(r)]}</span></td>
      <td>${esc((r.hora || '').slice(0, 5))}</td><td>${esc(r.variedad)}</td><td>${esc(r.cuartel)}</td>
      <td class="num"><input class="rev-cant" type="number" min="0" step="any" value="${v.cantidad ?? 0}" ${fuera ? 'disabled' : ''} /></td>
      <td class="num"><input class="rev-kg" type="number" min="0" step="any" value="${v.pesoNeto ?? 0}" ${fuera ? 'disabled' : ''} /></td>
      <td>${esc(r.digitador)}</td><td class="aviso">${esc(r.id)}</td>
      <td><label class="rev-check"><input type="checkbox" class="rev-quitar" ${fuera ? 'checked' : ''} /> Quitar</label></td></tr>`;
  }).join('');
  return `<tr class="rev-detalle"><td colspan="10"><table class="entregas rev-registros"><thead><tr>
    <th>Origen</th><th>Hora</th><th>Variedad</th><th>Cuartel</th><th class="num">${UNIDAD}</th><th class="num">Kg neto</th>
    <th>Digitador</th><th>Registro</th><th></th></tr></thead><tbody>${filas}</tbody></table></td></tr>`;
}

async function ejecutar(fn, ok) {
  for (const b of document.querySelectorAll('#revision button')) b.disabled = true;
  $('#rev-estado').textContent = 'Guardando…';
  try {
    await fn();
    quitar = new Set();
    cambios = new Map();
    await cargar();
    $('#rev-estado').textContent = ok;
    alCambiar(fecha);
  } catch (err) {
    console.error(err);
    $('#rev-estado').textContent = `❌ ${err.message}`;
  } finally {
    $('#rev-cerrar').disabled = false;
    render();
    renderHistorial();
  }
}

async function guardar() {
  const n = pendientes();
  if (!n || !confirm(`¿Guardar ${quitar.size} registro(s) quitados y ${cambios.size} modificados?`)) return;
  const q = [...quitar];
  const c = [...cambios].filter(([k]) => !quitar.has(k)).map(([clave, v]) => ({ clave, ...v }));
  await ejecutar(() => modificarDia(fecha, { quitar: q, cambiar: c },
    `Revisión manual: ${q.length} quitados, ${c.length} modificados`), '✅ Cambios guardados.');
}

async function dejarSolo(origen) {
  const otro = origen === 'sga' ? 'pesaje' : 'sga';
  const sacar = registros.filter((r) => origenDe(r) === otro);
  if (!confirm(`¿Dejar solo ${ORIGEN[origen]} el ${fmtFecha(fecha)}?\nSe quitan ${sacar.length} registros de ${ORIGEN[otro]}. Se puede deshacer en el historial.`)) return;
  const c = [...cambios].filter(([k]) => !quitar.has(k) && !sacar.some((r) => claveRegistro(r) === k)).map(([clave, v]) => ({ clave, ...v }));
  const q = [...new Set([...quitar, ...sacar.map(claveRegistro)])];
  await ejecutar(() => modificarDia(fecha, { quitar: q, cambiar: c }, `Dejar solo ${ORIGEN[origen]}`),
    `✅ Quedó solo ${ORIGEN[origen]}.`);
}

async function renderHistorial() {
  const revs = await listarRevisiones(fecha).catch(() => []);
  $('#rev-historial').innerHTML = revs.length
    ? `<ul class="rev-hist">${revs.map((r) => `<li><b>${esc(r.descripcion)}</b> · ${new Date(r.creado).toLocaleString('es-CL')}
        ${r.deshecho ? '<span class="etiqueta">Deshecho</span>' : `<button type="button" class="secundario" data-deshacer="${esc(r.id)}">Deshacer</button>`}</li>`).join('')}</ul>`
    : '<p class="aviso">Sin cambios en este día.</p>';
}
