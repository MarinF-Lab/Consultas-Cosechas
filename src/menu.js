// Menú flotante de acciones (clic izquierdo o derecho sobre una fila).
let actual = null;

export function cerrarMenu() {
  actual?.remove();
  actual = null;
}

/** items: [{ t: 'Texto', fn: () => {}, peligro?: true }] — se abre junto al puntero o al elemento. */
export function abrirMenu(e, items, titulo = '') {
  cerrarMenu();
  const m = document.createElement('div');
  m.className = 'menu-acciones';
  m.setAttribute('role', 'menu');
  m.innerHTML = (titulo ? `<p class="menu-titulo"></p>` : '') + items.map((it, n) =>
    `<button type="button" role="menuitem" data-n="${n}" class="${it.peligro ? 'peligro' : ''}"></button>`).join('');
  if (titulo) m.querySelector('.menu-titulo').textContent = titulo;
  m.querySelectorAll('button').forEach((b) => { b.textContent = items[b.dataset.n].t; });
  m.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-n]');
    if (!b) return;
    cerrarMenu();
    items[b.dataset.n].fn();
  });
  m.addEventListener('keydown', (ev) => {
    const bs = [...m.querySelectorAll('button')];
    const i = bs.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); bs[(i + 1) % bs.length].focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
  });
  (e.target.closest('dialog[open]') || document.body).appendChild(m);
  let x = e.clientX;
  let y = e.clientY;
  if (!x && !y) { const r = e.target.getBoundingClientRect(); x = r.left + 20; y = r.bottom; }
  const { width, height } = m.getBoundingClientRect();
  m.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 8))}px`;
  m.style.top = `${Math.max(4, y + height > innerHeight - 8 ? y - height : y)}px`;
  actual = m;
  m.querySelector('button').focus({ preventScroll: true });
}

document.addEventListener('pointerdown', (e) => { if (actual && !actual.contains(e.target)) cerrarMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarMenu(); });
addEventListener('scroll', cerrarMenu, true);
addEventListener('resize', cerrarMenu);
