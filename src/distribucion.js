// Distribución editable del dashboard: orden, ancho (de 12 columnas) y alto de cada gráfico.
// Se guarda en el navegador, por fundo y cultivo. En pantallas angostas todo va en una columna.
import { CULTIVO, FUNDO } from './cultivo.js';

// alto null = automático (el gráfico de cuarteles ajusta su alto a la cantidad de cuarteles).
const POR_DEFECTO = [
  { id: 'dias', col: 6, alto: 300 }, { id: 'variedad', col: 6, alto: 300 },
  { id: 'cuarteles', col: 12, alto: null },
  { id: 'contratista', col: 6, alto: 380 }, { id: 'top', col: 6, alto: 380 }, { id: 'hora', col: 6, alto: 300 },
];
const ANCHOS = [[3, '1/4'], [4, '1/3'], [6, '1/2'], [8, '2/3'], [9, '3/4'], [12, 'Completo']];
const CLAVE = `dash-distribucion-${FUNDO.id}-${CULTIVO.id}`;
const MIN = 200;
const MAX = 900;

const $ = (s) => document.querySelector(s);
let grid;
let dist = [];
let editando = false;
let alCambiarAlto = () => {};

function leer() {
  try {
    const d = JSON.parse(localStorage.getItem(CLAVE));
    if (Array.isArray(d) && d.length === POR_DEFECTO.length && POR_DEFECTO.every((x) => d.some((y) => y.id === x.id))) return d;
  } catch { /* sin almacenamiento */ }
  return POR_DEFECTO.map((x) => ({ ...x }));
}
const guardar = () => { try { localStorage.setItem(CLAVE, JSON.stringify(dist)); } catch { /* sin almacenamiento */ } };
const item = (id) => dist.find((x) => x.id === id);
const tarjeta = (id) => grid.querySelector(`.d-card[data-id="${id}"]`);
const anchoCercano = (col) => ANCHOS.reduce((m, [c]) => (Math.abs(c - col) < Math.abs(m - col) ? c : m), 12);

/** Alto elegido por el usuario para un gráfico, o null si es automático. */
export const altoManual = (id) => item(id)?.alto ?? null;

function aplicar(id) {
  const x = item(id);
  const card = tarjeta(id);
  card.style.gridColumn = `span ${x.col}`;
  const g = card.querySelector('.g');
  if (x.alto) g.style.height = `${x.alto}px`;
  card.querySelector('.d-ancho').value = String(anchoCercano(x.col));
}

function aplicarTodo() {
  for (const x of dist) grid.append(tarjeta(x.id));
  dist.forEach((x) => aplicar(x.id));
}

function ordenarSegunPantalla() {
  const orden = [...grid.querySelectorAll('.d-card')].map((c) => c.dataset.id);
  dist.sort((a, b) => orden.indexOf(a.id) - orden.indexOf(b.id));
  guardar();
}

export function iniciarDistribucion(opciones = {}) {
  grid = $('#d-grid');
  if (!grid || grid.dataset.listo) return;
  grid.dataset.listo = '1';
  alCambiarAlto = opciones.alCambiarAlto || alCambiarAlto;
  dist = leer();
  // Controles de edición en cada tarjeta (visibles solo en modo edición).
  for (const card of grid.querySelectorAll('.d-card')) {
    const titulo = card.querySelector('h3').textContent.replace(/\s+/g, ' ').trim();
    card.insertAdjacentHTML('afterbegin', `<div class="d-herr">
      <label>Ancho <select class="d-ancho" aria-label="Ancho de ${titulo}">${ANCHOS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('')}</select></label>
      <span>Alto</span><button type="button" class="secundario" data-acc="menos" aria-label="Más bajo">−</button><button type="button" class="secundario" data-acc="mas" aria-label="Más alto">+</button>
      <button type="button" class="secundario" data-acc="antes">◀ Antes</button><button type="button" class="secundario" data-acc="despues">Después ▶</button></div>`);
    card.querySelector('h3').insertAdjacentHTML('afterbegin', '<span class="d-mover" title="Arrastrar para mover" aria-hidden="true">⠿</span>');
    card.insertAdjacentHTML('beforeend', '<span class="d-esquina" title="Arrastrar para cambiar el tamaño" aria-hidden="true"></span>');
  }
  aplicarTodo();

  $('#d-editar').addEventListener('click', () => {
    editando = !editando;
    document.body.classList.toggle('d-editando', editando);
    $('#d-editar').setAttribute('aria-pressed', String(editando));
    $('#d-editar').textContent = editando ? 'Listo' : 'Editar distribución';
    $('#d-restablecer').hidden = !editando;
    $('#d-ayuda').hidden = !editando;
  });
  $('#d-restablecer').addEventListener('click', () => {
    dist = POR_DEFECTO.map((x) => ({ ...x }));
    grid.querySelectorAll('.g').forEach((g) => { g.style.height = ''; });
    guardar();
    aplicarTodo();
    alCambiarAlto('cuarteles');
  });

  grid.addEventListener('change', (e) => {
    if (!e.target.matches('.d-ancho')) return;
    const id = e.target.closest('.d-card').dataset.id;
    item(id).col = Number(e.target.value);
    aplicar(id);
    guardar();
  });
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-acc]');
    if (!b) return;
    const card = b.closest('.d-card');
    const id = card.dataset.id;
    const x = item(id);
    const acc = b.dataset.acc;
    if (acc === 'antes' || acc === 'despues') {
      const otra = acc === 'antes' ? card.previousElementSibling : card.nextElementSibling;
      if (otra) (acc === 'antes' ? otra.before(card) : otra.after(card));
      ordenarSegunPantalla();
      b.focus();
      return;
    }
    const actual = x.alto || card.querySelector('.g').offsetHeight;
    x.alto = Math.max(MIN, Math.min(MAX, actual + (acc === 'mas' ? 40 : -40)));
    aplicar(id);
    guardar();
    alCambiarAlto(id);
  });
  grid.addEventListener('pointerdown', (e) => {
    if (!editando) return;
    const card = e.target.closest('.d-card');
    if (!card) return;
    if (e.target.closest('.d-mover')) mover(e, card);
    else if (e.target.closest('.d-esquina')) redimensionar(e, card);
  });
}

function escuchar(mov, fin) {
  const terminar = () => {
    removeEventListener('pointermove', mov);
    removeEventListener('pointerup', terminar);
    removeEventListener('pointercancel', terminar);
    fin();
  };
  addEventListener('pointermove', mov);
  addEventListener('pointerup', terminar);
  addEventListener('pointercancel', terminar);
}

// Arrastrar ⠿: la tarjeta sigue al puntero y un hueco marca dónde quedará.
function mover(e, card) {
  e.preventDefault();
  const r = card.getBoundingClientRect();
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  const hueco = document.createElement('div');
  hueco.className = 'd-hueco';
  hueco.style.gridColumn = card.style.gridColumn;
  hueco.style.height = `${r.height}px`;
  card.before(hueco);
  Object.assign(card.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
  card.classList.add('d-levantada');
  escuchar((ev) => {
    card.style.left = `${ev.clientX - dx}px`;
    card.style.top = `${ev.clientY - dy}px`;
    if (ev.clientY < 60) scrollBy(0, -14);
    else if (ev.clientY > innerHeight - 60) scrollBy(0, 14);
    const bajo = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.d-card:not(.d-levantada)');
    if (!bajo || !grid.contains(bajo)) return;
    const b = bajo.getBoundingClientRect();
    const ancha = b.width > grid.clientWidth * 0.8;
    const antes = ancha ? ev.clientY < b.top + b.height / 2 : ev.clientX < b.left + b.width / 2;
    if (antes && bajo.previousElementSibling !== hueco) bajo.before(hueco);
    else if (!antes && bajo.nextElementSibling !== hueco) bajo.after(hueco);
  }, () => {
    hueco.replaceWith(card);
    card.classList.remove('d-levantada');
    Object.assign(card.style, { width: '', left: '', top: '' });
    ordenarSegunPantalla();
  });
}

// Arrastrar la esquina: el ancho salta de a una columna (de 12) y el alto de a 10 px.
function redimensionar(e, card) {
  e.preventDefault();
  const id = card.dataset.id;
  const x = item(id);
  const g = card.querySelector('.g');
  const ancho0 = card.getBoundingClientRect().width;
  const alto0 = g.offsetHeight;
  const x0 = e.clientX;
  const y0 = e.clientY;
  const hueco = parseFloat(getComputedStyle(grid).columnGap) || 16;
  const paso = (grid.clientWidth + hueco) / 12;
  const unaColumna = getComputedStyle(grid).gridTemplateColumns.split(' ').length === 1;
  const etiqueta = document.createElement('span');
  etiqueta.className = 'd-medida';
  card.append(etiqueta);
  escuchar((ev) => {
    if (!unaColumna) x.col = Math.max(3, Math.min(12, Math.round((ancho0 + ev.clientX - x0 + hueco) / paso)));
    x.alto = Math.max(MIN, Math.min(MAX, Math.round((alto0 + ev.clientY - y0) / 10) * 10));
    card.style.gridColumn = `span ${x.col}`;
    g.style.height = `${x.alto}px`;
    etiqueta.textContent = `${unaColumna ? '' : `${x.col}/12 · `}${x.alto}px`;
  }, () => {
    etiqueta.remove();
    aplicar(id);
    guardar();
    alCambiarAlto(id);
  });
}
