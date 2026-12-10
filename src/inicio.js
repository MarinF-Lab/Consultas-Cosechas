// Página principal: inicio de sesión y acceso a cada cultivo.
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from './firebase.js';
import { iniciarSesion, cerrarSesion, alCambiarSesion } from './sesion.js';
import { CULTIVOS, col } from './cultivo.js';

const $ = (s) => document.querySelector(s);
const fmtN = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaTexto = (iso) => `${iso.split('-').reverse().join('-')} ${DIAS[new Date(`${iso}T12:00:00`).getDay()]}`;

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

/** Último día cargado y total de la temporada de cada cultivo. */
async function mostrarResumen() {
  await Promise.all(Object.values(CULTIVOS).map(async (c) => {
    const el = $(`#det-${c.id}`);
    try {
      const snap = await getDocs(query(collection(db, col('cargas', c)), orderBy('fecha', 'desc')));
      const dias = snap.docs.map((d) => d.data());
      if (!dias.length) { el.textContent = 'Aún no hay días cargados.'; return; }
      const medida = (d) => (c.campoPago === 'pesoNeto' ? d.kg || 0 : d.totes || 0);
      const total = dias.reduce((s, d) => s + medida(d), 0);
      el.innerHTML = `<b>${fmtN.format(total)}</b> ${c.unidad} en ${dias.length} día${dias.length === 1 ? '' : 's'}<br>` +
        `Último día: ${fechaTexto(dias[0].fecha)} · ${fmtN.format(medida(dias[0]))} ${c.unidad}`;
    } catch (err) {
      console.error(err);
      el.textContent = 'No se pudo leer el resumen.';
    }
  }));
}
