// Distribución libre del dashboard (la del artefacto): grilla de 48 columnas y filas de 10 px.
// Cada gráfico ocupa su propio rectángulo {x, y, w, h}; nunca se superponen.
// Modo edición: arrastrar ⠿ a un espacio libre (o sobre otro gráfico para intercambiarlos),
// la esquina cambia ancho y alto, y cada tarjeta tiene botones de ancho, alto y mover.
// Se guarda en el navegador, por fundo y cultivo. En pantallas angostas va todo en una columna.
import { CULTIVO, FUNDO, GENERAL } from './cultivo.js';

export const COLS = 48;
const FILA = 10;          // alto de una fila de la grilla (px)
const EXTRA = 78;         // título, márgenes y separación de la tarjeta (px)
const MIN_W = 8;
const MIN_H = 26;
const MAX_H = Math.ceil((900 + EXTRA) / FILA);
const filasDe = (alto) => Math.ceil((alto + EXTRA) / FILA);
export const altoDe = (x) => x.h * FILA - EXTRA;

// Distribución inicial (la que se armó en el artefacto).
const POR_DEFECTO = [
  { id: 'dias', x: 0, y: 0, w: 24, h: filasDe(362) },
  { id: 'contratista', x: 24, y: 0, w: 12, h: filasDe(362) },
  { id: 'top', x: 36, y: 0, w: 12, h: filasDe(362) },
  { id: 'variedad', x: 0, y: filasDe(362), w: 15, h: filasDe(262) },
  { id: 'cuarteles', x: 15, y: filasDe(362), w: 33, h: filasDe(262) },
  { id: 'hora', x: 0, y: filasDe(362) + filasDe(262), w: 48, h: filasDe(312) },
];
const ANCHOS = [[12, '1/4'], [16, '1/3'], [24, '1/2'], [32, '2/3'], [36, '3/4'], [48, 'Completo']];
const CLAVE = `dash-libre-${GENERAL ? 'general' : FUNDO.id}-${CULTIVO.id}`;

const $ = (s) => document.querySelector(s);
let grid;
let dist = [];
let editando = false;
let alCambiar = () => {};

const copia = () => POR_DEFECTO.map((x) => ({ ...x }));
const valida = (d) => Array.isArray(d) && d.length === POR_DEFECTO.length
  && POR_DEFECTO.every((p) => d.some((x) => x.id === p.id))
  && d.every((x) => x.w >= MIN_W && x.x >= 0 && x.x + x.w <= COLS && x.y >= 0 && x.h >= MIN_H);
function leer() {
  try {
    const d = JSON.parse(localStorage.getItem(CLAVE));
    if (valida(d)) return d;
  } catch { /* sin almacenamiento */ }
  return copia();
}
const guardar = () => { try { localStorage.setItem(CLAVE, JSON.stringify(dist)); } catch { /* sin almacenamiento */ } };
const item = (id) => dist.find((x) => x.id === id);
const tarjeta = (id) => grid.querySelector(`.d-card[data-id="${id}"]`);
const choca = (r, lista) => lista.some((o) => o.id !== r.id && r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
const lectura = (a, b) => a.y - b.y || a.x - b.x;
const unaColumna = () => getComputedStyle(grid).gridTemplateColumns.split(' ').length === 1;
const anchoCercano = (w) => ANCHOS.reduce((m, [c]) => (Math.abs(c - w) < Math.abs(m - w) ? c : m), COLS);
const nombreDe = (card) => card.querySelector('h3 .d-titulo')?.textContent.trim() || card.dataset.id;

function aviso(texto) {
  const d = document.createElement('div');
  d.className = 'd-toast';
  d.textContent = texto;
  document.body.append(d);
  setTimeout(() => d.remove(), 2200);
}

function aplicar(id) {
  const x = item(id);
  const card = tarjeta(id);
  card.style.gridColumn = `${x.x + 1} / span ${x.w}`;
  card.style.gridRow = `${x.y + 1} / span ${x.h}`;
  card.style.setProperty('--alto', `${altoDe(x)}px`);
  const sel = card.querySelector('.d-ancho');
  if (sel) sel.value = String(anchoCercano(x.w));
  guardar();
}
/** El orden del DOM sigue la lectura (arriba→abajo, izquierda→derecha): así se ve en el celular. */
function reordenarDom() {
  dist.sort(lectura);
  for (const x of dist) grid.append(tarjeta(x.id));
  guardar();
}
function aplicarTodo() {
  dist.forEach((x) => aplicar(x.id));
  reordenarDom();
}
function intentar(id, cambios) {
  const x = item(id);
  const r = { ...x, ...cambios };
  r.x = Math.max(0, Math.min(r.x, COLS - r.w));
  if (r.y < 0 || choca(r, dist)) return false;
  Object.assign(x, r);
  aplicar(id);
  alCambiar(id);
  return true;
}

export function iniciarDistribucion({ alCambiarTamano } = {}) {
  if (grid) return;
  grid = $('#d-grid');
  alCambiar = alCambiarTamano || (() => {});
  dist = leer();
  // Herramientas de cada tarjeta (visibles solo al editar).
  grid.querySelectorAll('.d-card').forEach((card) => {
    const nombre = nombreDe(card);
    card.querySelector('h3').insertAdjacentHTML('afterbegin', '<span class="d-mover" title="Arrastrar para mover" aria-hidden="true">⠿</span>');
    card.insertAdjacentHTML('afterbegin', `<div class="d-herr">
      <span class="d-herr-ancho"><span>Ancho</span><select class="d-ancho" aria-label="Ancho de ${nombre}">${ANCHOS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('')}</select><button type="button" class="secundario" data-acc="angosto" aria-label="Más angosto">−</button><button type="button" class="secundario" data-acc="ancho" aria-label="Más ancho">+</button></span>
      <span>Alto</span><button type="button" class="secundario" data-acc="menos" aria-label="Más bajo">−</button><button type="button" class="secundario" data-acc="mas" aria-label="Más alto">+</button>
      <span>Mover</span><button type="button" class="secundario" data-acc="izq" aria-label="Mover a la izquierda">◀</button><button type="button" class="secundario" data-acc="arr" aria-label="Mover arriba">▲</button><button type="button" class="secundario" data-acc="aba" aria-label="Mover abajo">▼</button><button type="button" class="secundario" data-acc="der" aria-label="Mover a la derecha">▶</button>
    </div>`);
    card.insertAdjacentHTML('beforeend', '<span class="d-esquina" title="Arrastrar para cambiar tamaño" aria-hidden="true"></span>');
  });
  aplicarTodo();

  $('#d-editar').addEventListener('click', () => {
    editando = !editando;
    document.body.classList.toggle('d-editando', editando);
    $('#d-editar').setAttribute('aria-pressed', editando);
    $('#d-editar').textContent = editando ? 'Listo' : 'Editar distribución';
    $('#d-restablecer').hidden = $('#d-copiar').hidden = $('#d-ayuda').hidden = !editando;
  });
  $('#d-restablecer').addEventListener('click', () => {
    dist = copia();
    aplicarTodo();
    dist.forEach((x) => alCambiar(x.id));
    aviso('Distribución restablecida');
  });
  $('#d-copiar').addEventListener('click', async () => {
    const txt = JSON.stringify(dist.map((x) => ({ grafico: nombreDe(tarjeta(x.id)), id: x.id, columna: x.x + 1, fila: x.y, ancho: `${x.w}/${COLS}`, alto: altoDe(x) })), null, 1);
    try { await navigator.clipboard.writeText(txt); aviso('Distribución copiada'); } catch { aviso('No se pudo copiar'); }
  });

  grid.addEventListener('change', (e) => {
    if (!e.target.matches('.d-ancho')) return;
    const id = e.target.closest('.d-card').dataset.id;
    if (!intentar(id, { w: Number(e.target.value) })) { aviso('No cabe: choca con otro gráfico'); aplicar(id); }
  });
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-acc]');
    if (!b) return;
    const id = b.closest('.d-card').dataset.id;
    const x = item(id);
    const acc = b.dataset.acc;
    if (acc === 'ancho' || acc === 'angosto') {
      const w = acc === 'ancho' ? Math.min(COLS, x.w + 2) : Math.max(MIN_W, x.w - 2);
      if (!intentar(id, { w })) aviso('No cabe: choca con otro gráfico');
      return;
    }
    if (acc === 'mas' || acc === 'menos') {
      const h = acc === 'mas' ? Math.min(MAX_H, x.h + 4) : Math.max(MIN_H, x.h - 4);
      if (!intentar(id, { h })) aviso('No cabe: choca con otro gráfico');
      return;
    }
    const paso = { izq: [-1, 0], der: [1, 0], arr: [0, -2], aba: [0, 2] }[acc];
    if (!paso) return;
    let ok = false;
    for (let i = 1; i < 400 && !ok; i++) {
      const nx = x.x + paso[0] * i;
      const bruto = x.y + paso[1] * i;
      if (nx < 0 || nx + x.w > COLS || (bruto < 0 && x.y + paso[1] * (i - 1) <= 0)) break;
      ok = intentar(id, { x: nx, y: Math.max(0, bruto) });
    }
    if (ok) { reordenarDom(); b.focus(); } else aviso('No hay espacio libre en esa dirección');
  });
  grid.addEventListener('pointerdown', (e) => {
    if (!editando) return;
    const card = e.target.closest('.d-card');
    if (!card) return;
    if (e.target.closest('.d-mover')) mover(e, card);
    else if (e.target.closest('.d-esquina')) redimensionar(e, card);
  });
}

function mover(e, card) {
  e.preventDefault();
  const id = card.dataset.id;
  const x = item(id);
  const r = card.getBoundingClientRect();
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  const una = unaColumna();
  const paso = grid.clientWidth / COLS;
  const hueco = document.createElement('div');
  hueco.className = 'd-hueco';
  hueco.style.gridColumn = card.style.gridColumn;
  hueco.style.gridRow = card.style.gridRow;
  hueco.style.height = `${r.height}px`;
  card.before(hueco);
  Object.assign(card.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
  card.classList.add('d-levantada');
  let cand = { x: x.x, y: x.y };
  let objetivo = null;
  const mov = (ev) => {
    card.style.left = `${ev.clientX - dx}px`;
    card.style.top = `${ev.clientY - dy}px`;
    const bajo = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.d-card:not(.d-levantada)') || null;
    if (objetivo !== bajo) { objetivo?.classList.remove('d-destino'); bajo?.classList.add('d-destino'); objetivo = bajo; }
    if (!una && !bajo) {
      const g0 = grid.getBoundingClientRect();
      const nx = Math.max(0, Math.min(COLS - x.w, Math.round((ev.clientX - dx - g0.left) / paso)));
      const ny = Math.max(0, Math.round((ev.clientY - dy - g0.top) / FILA));
      const p = [{ x: nx, y: ny }, { x: nx, y: cand.y }, { x: cand.x, y: ny }].find((c) => !choca({ ...x, ...c }, dist));
      if (p) { cand = p; hueco.style.gridColumn = `${p.x + 1} / span ${x.w}`; hueco.style.gridRow = `${p.y + 1} / span ${x.h}`; }
    }
    if (ev.clientY < 60) window.scrollBy(0, -14);
    else if (ev.clientY > window.innerHeight - 60) window.scrollBy(0, 14);
  };
  const fin = () => {
    removeEventListener('pointermove', mov); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
    hueco.remove();
    card.classList.remove('d-levantada');
    Object.assign(card.style, { width: '', left: '', top: '' });
    objetivo?.classList.remove('d-destino');
    if (objetivo && objetivo !== card) {
      // Soltado encima de otro gráfico: intercambian lugar (y tamaño si no caben).
      const o = item(objetivo.dataset.id);
      const resto = dist.filter((d) => d !== x && d !== o);
      let ra = { ...x, x: Math.min(o.x, COLS - x.w), y: o.y };
      let rb = { ...o, x: Math.min(x.x, COLS - o.w), y: x.y };
      if (choca(ra, resto) || choca(rb, resto) || choca({ ...ra, id: '' }, [rb])) {
        ra = { ...x, x: o.x, y: o.y, w: o.w, h: o.h };
        rb = { ...o, x: x.x, y: x.y, w: x.w, h: x.h };
      }
      Object.assign(x, ra); Object.assign(o, rb);
      aplicar(x.id); aplicar(o.id);
      alCambiar(x.id); alCambiar(o.id);
    } else if (!una) {
      Object.assign(x, cand);
      aplicar(id);
    }
    reordenarDom();
  };
  addEventListener('pointermove', mov); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
}

function redimensionar(e, card) {
  e.preventDefault();
  const id = card.dataset.id;
  const x = item(id);
  const r0 = card.getBoundingClientRect();
  const x0 = e.clientX;
  const y0 = e.clientY;
  const h0 = x.h;
  const paso = grid.clientWidth / COLS;
  const una = unaColumna();
  const etiqueta = document.createElement('span');
  etiqueta.className = 'd-medida';
  card.append(etiqueta);
  const mov = (ev) => {
    const nw = una ? x.w : Math.max(MIN_W, Math.min(COLS - x.x, Math.round((r0.width + ev.clientX - x0 + 16) / paso)));
    const nh = Math.max(MIN_H, Math.min(MAX_H, h0 + Math.round((ev.clientY - y0) / FILA)));
    const p = [{ w: nw, h: nh }, { w: nw, h: x.h }, { w: x.w, h: nh }].find((c) => !choca({ ...x, ...c }, dist));
    if (p) {
      Object.assign(x, p);
      card.style.gridColumn = `${x.x + 1} / span ${x.w}`;
      card.style.gridRow = `${x.y + 1} / span ${x.h}`;
      card.style.setProperty('--alto', `${altoDe(x)}px`);
    }
    etiqueta.textContent = `${una ? '' : `${Math.round((x.w / COLS) * 100)}% · `}${altoDe(x)}px`;
  };
  const fin = () => {
    removeEventListener('pointermove', mov); removeEventListener('pointerup', fin); removeEventListener('pointercancel', fin);
    etiqueta.remove();
    aplicar(id);
    alCambiar(id);
  };
  addEventListener('pointermove', mov); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
}
