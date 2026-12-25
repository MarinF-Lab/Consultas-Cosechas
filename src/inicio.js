// Página principal: inicio de sesión y acceso a cada cultivo.
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from './firebase.js';
import { iniciarSesion, cerrarSesion, alCambiarSesion } from './sesion.js';
import { CULTIVOS, FUNDOS, col, rutaDe, cultivosDe } from './cultivo.js';

const $ = (s) => document.querySelector(s);
const fmtN = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaTexto = (iso) => `${iso.split('-').reverse().join('-')} ${DIAS[new Date(`${iso}T12:00:00`).getDay()]}`;

// Una sección por fundo, con una tarjeta por cultivo.
$('#fundos').innerHTML = Object.values(FUNDOS).map((f) => `
  <section class="fundo-seccion" data-fundo="${f.id}">
    <h2 class="fundo-titulo">Fundo ${f.nombre}</h2>
    <div class="cultivos"></div>
  </section>`).join('');
for (const f of Object.values(FUNDOS)) {
  const caja = $(`[data-fundo="${f.id}"] .cultivos`);
  caja.append($('#tarjetas').content.cloneNode(true));
  const visibles = cultivosDe(f).map((c) => c.id);
  caja.querySelectorAll('a[data-cultivo]').forEach((a) => {
    if (!visibles.includes(a.dataset.cultivo)) { a.remove(); return; }
    a.href = rutaDe(f, CULTIVOS[a.dataset.cultivo]);
    a.querySelector('[data-detalle]').id = `det-${f.id}-${a.dataset.cultivo}`;
  });
  if (f.trabajadores) {
    caja.insertAdjacentHTML('beforeend', `
      <a class="cultivo trabajadores" href="/${f.id}/trabajadores">
        <svg class="icono" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="24" cy="22" r="9" fill="#2e6b4f"/>
          <path d="M8 50c0-10 7-17 16-17s16 7 16 17Z" fill="#2e6b4f"/>
          <circle cx="44" cy="25" r="7.5" fill="#6fae8c"/>
          <path d="M34 51c1-9 5-15 11-15 7 0 12 6 12 15Z" fill="#6fae8c"/>
        </svg>
        <div class="texto">
          <h2>Trabajadores</h2>
          <p class="detalle">Todos los registrados en cerezas y arándanos: RUT, contratistas, días y ficha de cada uno.</p>
        </div>
        <span class="entrar">Entrar →</span>
      </a>`);
  }
}

// Resumen general: ambos fundos juntos (solo lectura, sin valores).
$('#fundos').insertAdjacentHTML('beforeend', `
  <section class="fundo-seccion" data-fundo="general">
    <h2 class="fundo-titulo">Resumen general · ambos fundos</h2>
    <div class="cultivos">
      <a class="cultivo trabajadores general" href="/general">
        <svg class="icono" viewBox="0 0 64 64" aria-hidden="true">
          <rect x="8" y="34" width="10" height="20" rx="2" fill="#6fae8c"/>
          <rect x="22" y="22" width="10" height="32" rx="2" fill="#2e6b4f"/>
          <rect x="36" y="28" width="10" height="26" rx="2" fill="#6fae8c"/>
          <rect x="50" y="14" width="8" height="40" rx="2" fill="#2e6b4f"/>
        </svg>
        <div class="texto">
          <h2>Dashboard general</h2>
          <p class="detalle">Cosecha de Copihue y Papelucho juntos, por cultivo. Sin pagos ni valores.</p>
        </div>
        <span class="entrar">Entrar →</span>
      </a>
      <a class="cultivo trabajadores general" href="/general/trabajadores">
        <svg class="icono" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="24" cy="22" r="9" fill="#2e6b4f"/>
          <path d="M8 50c0-10 7-17 16-17s16 7 16 17Z" fill="#2e6b4f"/>
          <circle cx="44" cy="25" r="7.5" fill="#6fae8c"/>
          <path d="M34 51c1-9 5-15 11-15 7 0 12 6 12 15Z" fill="#6fae8c"/>
        </svg>
        <div class="texto">
          <h2>Trabajadores de ambos fundos</h2>
          <p class="detalle">Lista unificada con la ficha de cada persona. Solo lectura, sin valores.</p>
        </div>
        <span class="entrar">Entrar →</span>
      </a>
    </div>
  </section>`);

alCambiarSesion((usuario) => {
  $('#vista-login').hidden = !!usuario;
  $('#vista-inicio').hidden = !usuario;
  if (usuario) mostrarResumen();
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

/** Último día cargado y total de la temporada de cada fundo y cultivo. */
async function mostrarResumen() {
  const pares = Object.values(FUNDOS).flatMap((f) => cultivosDe(f).map((c) => [f, c]));
  await Promise.all(pares.map(async ([f, c]) => {
    const el = $(`#det-${f.id}-${c.id}`);
    try {
      const snap = await getDocs(query(collection(db, col('cargas', c, f)), orderBy('fecha', 'desc')));
      const dias = snap.docs.map((d) => d.data());
      if (!dias.length) { el.textContent = 'Aún no hay días cargados.'; return; }
      const medida = (d) => (c.campoPago === 'pesoNeto' ? d.kg || 0 : d.totes || 0);
      const total = dias.reduce((s, d) => s + medida(d), 0);
      const fmt = c.decimalesDash ? new Intl.NumberFormat('es-CL', { maximumFractionDigits: c.decimalesDash }) : fmtN;
      el.innerHTML = `<b>${fmt.format(total)}</b> ${c.unidad} en ${dias.length} día${dias.length === 1 ? '' : 's'}<br>` +
        `Último día: ${fechaTexto(dias[0].fecha)} · ${fmt.format(medida(dias[0]))} ${c.unidad}`;
    } catch (err) {
      console.error(err);
      el.textContent = 'No se pudo leer el resumen.';
    }
  }));
}
