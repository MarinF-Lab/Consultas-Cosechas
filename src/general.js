// Resumen general: dashboard con los datos de ambos fundos juntos (solo lectura, sin valores).
// El cultivo va en la dirección (?cultivo=arandanos); el fundo se elige en un filtro.
import { alCambiarSesion } from './sesion.js';
import { CULTIVO, FUNDOS } from './cultivo.js';
import { leerConfig, leerStats } from './datos.js';

const $ = (s) => document.querySelector(s);
const CLAVE_FUNDO = 'general-fundo';

// ---------- Identidad ----------
document.title = `Resumen general · ${CULTIVO.nombre}`;
document.querySelectorAll('[data-medida]').forEach((el) => { el.textContent = CULTIVO.colTotal; });
{
  const r = document.documentElement.style;
  const c = CULTIVO.colores;
  r.setProperty('--rojo', c.principal);
  r.setProperty('--rojo-claro', c.claro);
  r.setProperty('--hero-1', c.hero[0]);
  r.setProperty('--hero-2', c.hero[1]);
  r.setProperty('--hero-3', c.hero[2]);
  r.setProperty('--hero-sombra', c.sombra);
}
$('#g-cultivo').value = CULTIVO.id;
$('#g-cultivo').addEventListener('change', (e) => {
  location.href = `/general?cultivo=${e.target.value}`;
});
$('#ir-trabajadores').href = `/general/trabajadores?cultivo=${CULTIVO.id}`;

let fundoElegido = localStorage.getItem(CLAVE_FUNDO) || '';
if (!FUNDOS[fundoElegido]) fundoElegido = '';
$('#g-fundo').value = fundoElegido;

/** Fundos que muestran este cultivo (manzanas y uvas son solo de Copihue). */
const fundosDelCultivo = () => Object.values(FUNDOS).filter((f) => !CULTIVO.fundos || CULTIVO.fundos.includes(f.id));
const fundosVisibles = () => fundosDelCultivo().filter((f) => !fundoElegido || f.id === fundoElegido);

/**
 * Estadísticas de los fundos elegidos, juntas por día. Los cuarteles llevan el nombre del
 * fundo delante cuando se ven ambos (los nombres se repiten entre fundos).
 */
async function leerGeneral(desde, hasta) {
  const fundos = fundosVisibles();
  const varios = fundos.length > 1;
  const listas = await Promise.all(fundos.map((f) => leerStats(desde, hasta, f).then((dias) => dias.map((d) => ({ d, f })))));
  const porFecha = new Map();
  for (const { d, f } of listas.flat()) {
    const cuar = varios ? d.stats.cuar.map((x) => ({ ...x, q: `${f.nombre} · ${x.q}` })) : d.stats.cuar;
    const x = porFecha.get(d.fecha);
    if (!x) {
      porFecha.set(d.fecha, { fecha: d.fecha, stats: { cubo: [...d.stats.cubo], trab: [...d.stats.trab], cuar: [...cuar] } });
      continue;
    }
    x.stats.cubo.push(...d.stats.cubo);
    x.stats.trab.push(...d.stats.trab);
    x.stats.cuar.push(...cuar);
  }
  return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Variedades de los fundos, en el orden de Copihue y luego las nuevas de Papelucho. Sin horario de tarifa. */
async function configGeneral() {
  const configs = await Promise.all(fundosDelCultivo().map((f) => leerConfig(CULTIVO, f)));
  const variedades = [];
  for (const c of configs) for (const v of c.variedades) if (!variedades.some((x) => x.nombre === v.nombre)) variedades.push({ nombre: v.nombre });
  return { variedades, horario: { desde: '' }, feriados: configs[0]?.feriados || [] };
}

// Clic en un trabajador del Top 15: su ficha en Trabajadores (general).
function abrirFicha(t) {
  const clave = t.rut || `nombre:${t.trabajador}`;
  location.href = `/general/trabajadores?cultivo=${CULTIVO.id}&ficha=${encodeURIComponent(clave)}`;
}

alCambiarSesion(async (usuario) => {
  if (!usuario) { location.replace('/'); return; }
  $('#vista-app').hidden = false;
  try {
    const [dashboard, config] = await Promise.all([import('./dashboard.js'), configGeneral()]);
    await dashboard.iniciarDashboard({ config, abrirFicha, leer: leerGeneral });
    dashboard.redimensionar();
    $('#g-fundo').addEventListener('change', async (e) => {
      fundoElegido = e.target.value;
      localStorage.setItem(CLAVE_FUNDO, fundoElegido);
      await dashboard.cambiarFuente();
    });
  } catch (err) {
    console.error(err);
    $('#d-estado').textContent = `Error en el dashboard: ${err.message}`;
  }
});
