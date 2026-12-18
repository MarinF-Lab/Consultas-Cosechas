// Dashboard de cosecha: gráficos animados con ECharts (se carga solo al abrir la pestaña).
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, GraphicComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { UniversalTransition, LabelLayout } from 'echarts/features';
import { leerStats } from './datos.js';
import { SIN_ASIGNAR } from './calculo.js';
import { CULTIVO } from './cultivo.js';

echarts.use([
  BarChart, LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent,
  MarkLineComponent, GraphicComponent, CanvasRenderer,
  UniversalTransition, LabelLayout,
]);

// ---------- Paleta (validada para daltonismo; el color sigue a la variedad, no al ranking) ----------
const CATEGORICA = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const RAMPA = CULTIVO.colores.rampa; // secuencial del cultivo (claro → oscuro)
const FESTIVO = CULTIVO.colores.festivo;
const alfa = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
const SOMBRA = (a) => alfa(CULTIVO.colores.principal, a);

// Medida principal: totes (cerezas) o kilos (arándanos). "cant" = cantidad de envases.
const M = CULTIVO.stat;
const UNI = M === 'kg' ? 'kg' : 'totes';
const ES_KG = M === 'kg';
const TEXTO = '#1f2328';
const SUAVE = '#5f6670';
const GRILLA = '#eceef1';
const SIN_MOVIMIENTO = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const fmtN = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const fmt1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fechaCorta = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}`;
const diaSemana = (iso) => new Date(`${iso}T12:00:00`).getDay();
const sumarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

const ANIM = {
  animation: !SIN_MOVIMIENTO,
  animationDuration: 1100,
  animationEasing: 'cubicOut',
  animationDurationUpdate: 700,
  animationEasingUpdate: 'quinticInOut',
};
const TOOLTIP = {
  backgroundColor: 'rgba(255,255,255,.97)',
  borderColor: GRILLA,
  borderWidth: 1,
  padding: [8, 12],
  textStyle: { color: TEXTO, fontSize: 12 },
  extraCssText: 'box-shadow:0 8px 24px rgba(31,35,40,.12);border-radius:10px;',
};
const EJE = {
  axisLine: { show: false },
  axisTick: { show: false },
  axisLabel: { color: SUAVE, fontSize: 11 },
  splitLine: { lineStyle: { color: GRILLA } },
};
const EJE_VALOR = { type: 'value', ...EJE, axisLabel: { ...EJE.axisLabel, formatter: (v) => fmtN.format(v) } };

// ---------- Estado ----------
let ctx = null; // { config, alFiltrar, abrirFicha }
let dias = [];       // días del rango (con stats)
let diasPrevios = []; // periodo anterior de igual largo
let temporada = [];  // fechas de todos los días cargados
const filtro = { desde: '', hasta: '', contratista: '', variedad: '' };
const graficos = {};

function grafico(id) {
  if (!graficos[id]) {
    graficos[id] = echarts.init($(id), null, { renderer: 'canvas' });
  }
  return graficos[id];
}
// Pantallas angostas (celular): algunos gráficos cambian de diseño, no solo de tamaño.
const esAngosto = () => window.innerWidth < 700;
let angostoPrevio = esAngosto();
let esperaResize = null;
window.addEventListener('resize', () => {
  Object.values(graficos).forEach((g) => g.resize());
  clearTimeout(esperaResize);
  esperaResize = setTimeout(() => {
    if (esAngosto() !== angostoPrevio && dias.length) { angostoPrevio = esAngosto(); render(); }
  }, 250);
});

function colorVariedad(v) {
  const orden = (ctx.config.variedades || []).map((x) => x.nombre);
  const i = orden.indexOf(v);
  return CATEGORICA[(i >= 0 ? i : orden.length + todasVariedades().indexOf(v)) % CATEGORICA.length];
}
function todasVariedades() {
  const orden = (ctx.config.variedades || []).map((x) => x.nombre);
  const enDatos = [...new Set(dias.flatMap((d) => d.stats.cubo.map((x) => x.v)))];
  return [...orden.filter((v) => enDatos.includes(v)), ...enDatos.filter((v) => !orden.includes(v)).sort()];
}

// ---------- API pública ----------
export async function iniciarDashboard(contexto) {
  ctx = contexto;
  if (!filtro.desde) {
    const todos = await leerStats();
    temporada = todos.map((d) => d.fecha);
    filtro.desde = temporada[0] || new Date().toISOString().slice(0, 10);
    filtro.hasta = temporada[temporada.length - 1] || filtro.desde;
    $('#d-desde').value = filtro.desde;
    $('#d-hasta').value = filtro.hasta;
    conectarControles();
  }
  await recargar();
}

function conectarControles() {
  $('#d-filtros').addEventListener('submit', (e) => {
    e.preventDefault();
    filtro.desde = $('#d-desde').value;
    filtro.hasta = $('#d-hasta').value;
    recargar();
  });
  $('#d-contratista').addEventListener('change', (e) => { filtro.contratista = e.target.value; render(); });
  $('#d-variedad').addEventListener('change', (e) => { filtro.variedad = e.target.value; render(); });
  document.querySelectorAll('[data-rango]').forEach((b) => b.addEventListener('click', async () => {
    const todos = await leerStats();
    temporada = todos.map((d) => d.fecha);
    const ultimo = temporada[temporada.length - 1] || new Date().toISOString().slice(0, 10);
    const r = b.dataset.rango;
    filtro.hasta = ultimo;
    filtro.desde = r === 'temporada' ? (temporada[0] || ultimo) : r === 'ultimo' ? ultimo : sumarDias(ultimo, -Number(r) + 1);
    $('#d-desde').value = filtro.desde;
    $('#d-hasta').value = filtro.hasta;
    recargar();
  }));
  $('#d-chips').addEventListener('click', (e) => {
    const k = e.target.closest('[data-quitar-filtro]')?.dataset.quitarFiltro;
    if (!k) return;
    filtro[k] = '';
    $(`#d-${k}`).value = '';
    render();
  });
}

async function recargar() {
  $('#d-estado').textContent = 'Cargando datos…';
  const largo = Math.round((new Date(filtro.hasta) - new Date(filtro.desde)) / 864e5) + 1;
  const [actual, previo, todos] = await Promise.all([
    leerStats(filtro.desde, filtro.hasta),
    leerStats(sumarDias(filtro.desde, -largo), sumarDias(filtro.desde, -1)),
    temporada.length ? null : leerStats(),
  ]);
  if (todos) temporada = todos.map((d) => d.fecha);
  dias = actual;
  diasPrevios = previo;
  $('#d-estado').textContent = dias.length ? '' : 'No hay días cargados en este rango.';
  llenarSelect('#d-contratista', [...new Set(dias.flatMap((d) => d.stats.cubo.map((x) => x.c)))].sort(), filtro.contratista, 'contratista');
  llenarSelect('#d-variedad', todasVariedades(), filtro.variedad, 'variedad');
  render();
}

function llenarSelect(sel, valores, actual, clave) {
  const el = $(sel);
  el.innerHTML = '<option value="">Todos</option>' + valores.map((v) => `<option>${esc(v)}</option>`).join('');
  el.value = valores.includes(actual) ? actual : '';
  filtro[clave] = el.value;
}

// ---------- Agregaciones ----------
const pasa = (x) => (!filtro.contratista || x.c === filtro.contratista) && (!filtro.variedad || x.v === filtro.variedad);

function agregar(lista) {
  const r = {
    totes: 0, kg: 0, cant: 0, porDiaVar: {}, porVar: {}, porContr: {}, porHora: {}, porFecha: {},
    trab: new Map(), trabDia: 0,
  };
  for (const d of lista) {
    let totesDia = 0;
    const trabHoy = new Set();
    for (const x of d.stats.cubo.filter(pasa)) {
      const m = x[M];
      r.totes += m; r.kg += x.kg; r.cant += x.t; totesDia += m;
      (r.porDiaVar[d.fecha] ||= {})[x.v] = (r.porDiaVar[d.fecha][x.v] || 0) + m;
      r.porVar[x.v] = (r.porVar[x.v] || 0) + m;
      r.porContr[x.c] = (r.porContr[x.c] || 0) + m;
      r.porHora[x.h] = (r.porHora[x.h] || 0) + m;
    }
    for (const x of d.stats.trab.filter(pasa)) {
      if (x.n === SIN_ASIGNAR) continue;
      const k = `${x.n}|${x.c}|${x.r}`;
      const a = r.trab.get(k) || r.trab.set(k, { n: x.n, c: x.c, r: x.r, t: 0, kg: 0, q: 0 }).get(k);
      a.t += x[M]; a.kg += x.kg; a.q += x.t;
      trabHoy.add(k);
    }
    r.porFecha[d.fecha] = Math.round(totesDia * 100) / 100;
    r.trabDia += trabHoy.size;
  }
  r.totes = Math.round(r.totes * 100) / 100;
  return r;
}

// ---------- Render ----------
function render() {
  const a = agregar(dias);
  const p = agregar(diasPrevios);
  renderChips();
  renderKpis(a, p);
  renderDias(a);
  renderVariedad(a);
  renderContratista(a);
  renderTop(a);
  renderHora(a);
  renderCuarteles();
}

function renderChips() {
  const chips = [['contratista', 'Contratista'], ['variedad', 'Variedad']]
    .filter(([k]) => filtro[k])
    .map(([k, t]) => `<button type="button" class="chip" data-quitar-filtro="${k}">${t}: ${esc(filtro[k])} ✕</button>`);
  $('#d-chips').innerHTML = chips.join('');
}

function contar(el, hasta, formato) {
  const desde = Number(el.dataset.valor || 0);
  el.dataset.valor = hasta;
  if (SIN_MOVIMIENTO) { el.textContent = formato(hasta); return; }
  const t0 = performance.now();
  const dur = 1100;
  const paso = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    const e = 1 - (1 - k) ** 4;
    el.textContent = formato(desde + (hasta - desde) * e);
    if (k < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

function renderKpis(a, p) {
  const trabajadores = a.trab.size;
  const kpis = [
    { id: 'totes', t: ES_KG ? 'Kilos netos' : 'Totes cosechados', v: a.totes, f: (x) => fmtN.format(Math.round(x)), prev: p.totes },
    ES_KG
      ? { id: 'kg', t: CULTIVO.envase.nombre, v: a.cant, f: (x) => fmtN.format(Math.round(x)), prev: p.cant }
      : { id: 'kg', t: 'Kilos netos', v: a.kg, f: (x) => fmtN.format(Math.round(x)), prev: p.kg },
    { id: 'trab', t: 'Trabajadores', v: trabajadores, f: (x) => fmtN.format(Math.round(x)), prev: p.trab.size },
    { id: 'prom', t: `${ES_KG ? 'Kilos' : 'Totes'} por trabajador al día`, v: a.trabDia ? a.totes / a.trabDia : 0, f: (x) => fmt1.format(x), prev: p.trabDia ? p.totes / p.trabDia : 0 },
    { id: 'kgtote', t: `Kilos por ${ES_KG ? CULTIVO.envase.singular : 'tote'}`, v: a.cant ? a.kg / a.cant : 0, f: (x) => fmt1.format(x), prev: p.cant ? p.kg / p.cant : 0 },
  ];
  const cont = $('#d-kpis');
  if (!cont.children.length) {
    cont.innerHTML = kpis.map((k) => `<div class="d-kpi"><span>${k.t}</span><b id="k-${k.id}">0</b><em id="k-${k.id}-d"></em></div>`).join('');
  }
  for (const k of kpis) {
    contar($(`#k-${k.id}`), k.v, k.f);
    const d = $(`#k-${k.id}-d`);
    if (k.prev > 0) {
      const pct = ((k.v - k.prev) / k.prev) * 100;
      d.textContent = `${pct >= 0 ? '▲' : '▼'} ${fmt1.format(Math.abs(pct))}% vs periodo anterior`;
      d.className = pct >= 0 ? 'sube' : 'baja';
    } else {
      d.textContent = '';
      d.className = '';
    }
  }
}

function renderDias(a) {
  const fechas = dias.map((d) => d.fecha);
  const vars = todasVariedades().filter((v) => !filtro.variedad || v === filtro.variedad);
  const series = vars.map((v, i) => ({
    name: v,
    type: 'bar',
    stack: 'totes',
    barMaxWidth: 34,
    itemStyle: {
      color: colorVariedad(v),
      borderColor: '#fff',
      borderWidth: 1,
      borderRadius: i === vars.length - 1 ? [6, 6, 0, 0] : 0,
    },
    emphasis: { focus: 'series' },
    data: fechas.map((f) => a.porDiaVar[f]?.[v] || 0),
    animationDelay: (idx) => idx * 45 + i * 120,
    universalTransition: true,
  }));
  // Tendencia: promedio móvil de 3 días (misma unidad, mismo eje).
  const totales = fechas.map((f) => a.porFecha[f] || 0);
  const movil = totales.map((_, i) => {
    const ventana = totales.slice(Math.max(0, i - 2), i + 1);
    return Math.round(ventana.reduce((s, x) => s + x, 0) / ventana.length);
  });
  if (fechas.length > 2) {
    series.push({
      name: 'Promedio 3 días', type: 'line', smooth: 0.4, symbol: 'none', z: 5,
      lineStyle: { width: 2, color: TEXTO, type: [6, 4] }, itemStyle: { color: TEXTO }, data: movil,
      animationDuration: 1800,
    });
  }
  grafico('#g-dias').setOption({
    ...ANIM,
    grid: { left: 48, right: 16, top: 36, bottom: 28 },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: TEXTO } },
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: SOMBRA(0.06) } },
      formatter: (ps) => {
        const f = fechas[ps[0].dataIndex];
        const filas = ps.filter((x) => x.value).map((x) =>
          `<div style="display:flex;gap:14px;justify-content:space-between">${x.marker}<span style="flex:1">${esc(x.seriesName)}</span><b>${fmtN.format(x.value)}</b></div>`);
        const total = a.porFecha[f] || 0;
        return `<b>${fechaCorta(f)} ${DIAS[diaSemana(f)]}</b> · ${fmtN.format(total)} ${UNI}${filas.length ? '<br>' : ''}${filas.join('')}`;
      },
    },
    xAxis: { type: 'category', data: fechas.map((f) => `${fechaCorta(f)}\n${DIAS[diaSemana(f)]}`), ...EJE, splitLine: { show: false } },
    yAxis: EJE_VALOR,
    series,
  }, { notMerge: true });
  const g = grafico('#g-dias');
  g.off('click');
  g.on('click', (p) => {
    diaCuartel = fechas[p.dataIndex] ?? diaCuartel;
    renderCuarteles();
    $('#c-cuarteles').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

function renderVariedad(a) {
  const vars = todasVariedades().filter((v) => a.porVar[v]);
  const total = vars.reduce((s, v) => s + a.porVar[v], 0);
  const g = grafico('#g-variedad');
  // En celular los nombres van en una leyenda abajo (alrededor de la dona se cortan).
  const angosto = esAngosto();
  const cy = angosto ? 0.42 : 0.5;
  g.setOption({
    ...ANIM,
    legend: angosto ? {
      bottom: 0, left: 'center', icon: 'circle', itemWidth: 10, itemHeight: 10, textStyle: { color: TEXTO },
      formatter: (n) => `${n} ${fmt1.format(total ? (a.porVar[n] / total) * 100 : 0)}%`,
    } : { show: false },
    animationType: 'expansion',
    animationEasing: 'elasticOut',
    animationDuration: 1600,
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => `<b>${esc(x.name)}</b><br>${fmtN.format(x.value)} ${UNI} · ${fmt1.format(x.percent)}%` },
    graphic: [{
      type: 'group', left: 'center', top: g.getHeight() * cy - 20,
      children: [
        { type: 'text', style: { text: fmtN.format(total), fontSize: 26, fontWeight: 700, fill: TEXTO, textAlign: 'center' }, top: -16 },
        { type: 'text', style: { text: ES_KG ? 'kilos' : 'totes', fontSize: 12, fill: SUAVE, textAlign: 'center' }, top: 14 },
      ],
    }],
    series: [{
      type: 'pie',
      radius: angosto ? ['46%', '70%'] : ['52%', '78%'],
      center: ['50%', `${cy * 100}%`],
      padAngle: 3,
      itemStyle: { borderRadius: 10, borderColor: '#fff', borderWidth: 2 },
      label: angosto ? { show: false } : { color: TEXTO, formatter: (x) => `${x.name}\n{p|${fmt1.format(x.percent)}%}`, rich: { p: { color: SUAVE, fontSize: 11 } } },
      labelLine: { length: 8, length2: 8, lineStyle: { color: '#c4c8ce' } },
      emphasis: { scale: true, scaleSize: 8, itemStyle: { shadowBlur: 18, shadowColor: 'rgba(31,35,40,.25)' } },
      data: vars.map((v) => ({ name: v, value: a.porVar[v], itemStyle: { color: colorVariedad(v) } })),
    }],
  }, { notMerge: true });
  g.off('click');
  g.on('click', (e) => filtrarPor('variedad', e.name));
}

function degradado(c1, c2, horizontal = true) {
  return new echarts.graphic.LinearGradient(0, 0, horizontal ? 1 : 0, horizontal ? 0 : 1, [
    { offset: 0, color: c1 }, { offset: 1, color: c2 },
  ]);
}

function renderContratista(a) {
  const filas = Object.entries(a.porContr).sort((x, y) => x[1] - y[1]);
  const g = grafico('#g-contratista');
  g.setOption({
    ...ANIM,
    grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => `<b>${esc(x.name)}</b><br>${fmtN.format(x.value)} ${UNI}` },
    xAxis: { type: 'value', ...EJE, axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category', data: filas.map(([c]) => c), ...EJE, axisLabel: { color: TEXTO, fontSize: 11, width: 150, overflow: 'truncate' } },
    series: [{
      type: 'bar',
      barMaxWidth: 22,
      data: filas.map(([, t]) => t),
      showBackground: true,
      backgroundStyle: { color: '#f6f7f9', borderRadius: 11 },
      itemStyle: { borderRadius: 11, color: degradado(RAMPA[3], RAMPA[5]) },
      label: { show: true, position: 'right', color: TEXTO, fontWeight: 600, formatter: (x) => fmtN.format(x.value) },
      emphasis: { itemStyle: { color: degradado(RAMPA[4], RAMPA[6]) } },
      animationDelay: (idx) => idx * 90,
    }],
  }, { notMerge: true });
  g.off('click');
  g.on('click', (e) => filtrarPor('contratista', e.name));
}

function renderTop(a) {
  const top = [...a.trab.values()].sort((x, y) => y.t - x.t).slice(0, 15).reverse();
  const medallas = ['🥇', '🥈', '🥉'];
  const n = top.length;
  grafico('#g-top').setOption({
    ...ANIM,
    grid: { left: 8, right: 48, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => { const t = top[x.dataIndex]; return `<b>${esc(t.n)}</b><br>${esc(t.c)}<br>${ES_KG ? `${fmt1.format(t.kg)} kg · ${fmtN.format(t.q)} ${CULTIVO.envase.nombre.toLowerCase()}` : `${fmtN.format(t.t)} totes · ${fmtN.format(Math.round(t.kg))} kg`}`; } },
    xAxis: { type: 'value', ...EJE, axisLabel: { show: false }, splitLine: { show: false }, max: 'dataMax' },
    yAxis: {
      type: 'category', inverse: false, data: top.map((t, i) => `${medallas[n - 1 - i] || `${n - i}.`} ${t.n}`),
      ...EJE, axisLabel: { color: TEXTO, fontSize: 11, width: 170, overflow: 'truncate' },
      animationDuration: 300, animationDurationUpdate: 300,
    },
    series: [{
      type: 'bar',
      barMaxWidth: 16,
      data: top.map((t, i) => ({
        value: t.t,
        itemStyle: { color: i >= n - 3 ? degradado(RAMPA[4], RAMPA[6]) : degradado(RAMPA[2], RAMPA[4]) },
      })),
      itemStyle: { borderRadius: 8 },
      label: { show: true, position: 'right', color: TEXTO, fontWeight: 600, formatter: (x) => fmt1.format(x.value) },
      animationDelay: (idx) => (n - idx) * 60,
      cursor: 'pointer',
    }],
  }, { notMerge: true });
  const g = grafico('#g-top');
  g.off('click');
  g.on('click', (e) => {
    const t = top[e.dataIndex];
    if (t) ctx.abrirFicha?.({ trabajador: t.n, contratista: t.c, rut: t.r }, filtro.desde, filtro.hasta);
  });
}

function renderHora(a) {
  const horas = Object.keys(a.porHora).sort();
  if (!horas.length) { grafico('#g-hora').clear(); return; }
  const min = Number(horas[0]);
  const max = Number(horas[horas.length - 1]);
  const eje = [];
  for (let h = min; h <= max; h++) eje.push(String(h).padStart(2, '0'));
  const desde = (ctx.config.horario?.desde || '').slice(0, 2);
  grafico('#g-hora').setOption({
    ...ANIM,
    animationDuration: 1800,
    grid: { left: 48, right: 16, top: 24, bottom: 28 },
    tooltip: { ...TOOLTIP, trigger: 'axis', formatter: (x) => `<b>${x[0].axisValue}:00 – ${x[0].axisValue}:59</b><br>${fmtN.format(x[0].value)} ${UNI}` },
    xAxis: { type: 'category', boundaryGap: false, data: eje, ...EJE, axisLabel: { color: SUAVE, formatter: (h) => `${h}:00` }, splitLine: { show: false } },
    yAxis: EJE_VALOR,
    series: [{
      type: 'line',
      smooth: 0.45,
      symbol: 'circle',
      symbolSize: 9,
      showSymbol: true,
      lineStyle: { width: 3, color: RAMPA[5], shadowColor: SOMBRA(0.35), shadowBlur: 12, shadowOffsetY: 6 },
      itemStyle: { color: RAMPA[5], borderColor: '#fff', borderWidth: 2 },
      areaStyle: { color: degradado(alfa(RAMPA[4], 0.38), alfa(RAMPA[4], 0), false) },
      data: eje.map((h) => a.porHora[h] || 0),
      markLine: desde && eje.includes(desde) ? {
        symbol: 'none',
        lineStyle: { color: SUAVE, type: 'dashed', width: 1.5 },
        label: { formatter: `Tarifa horario desde ${ctx.config.horario.desde}`, color: TEXTO, position: 'insideEndTop' },
        data: [{ xAxis: desde }],
      } : undefined,
    }],
  }, { notMerge: true });
}

// ---------- Variedades por cuartel (un día o todo el rango) ----------
let diaCuartel = null;  // fecha elegida; '' = todo el rango; null = aún no elegido
const naturales = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const COL_CANT = ES_KG ? 'Bandejas' : 'Totes';  // la otra medida que se muestra junto a la principal

function conectarCuarteles() {
  if (conectarCuarteles.listo) return;
  conectarCuarteles.listo = true;
  $('#cu-dia').addEventListener('change', (e) => { diaCuartel = e.target.value; renderCuarteles(); });
  const mover = (paso) => {
    const fechas = dias.map((d) => d.fecha);
    if (!fechas.length) return;
    const i = fechas.indexOf(diaCuartel);
    const j = i < 0 ? (paso > 0 ? 0 : fechas.length - 1) : Math.min(fechas.length - 1, Math.max(0, i + paso));
    diaCuartel = fechas[j];
    renderCuarteles();
  };
  $('#cu-ant').addEventListener('click', () => mover(-1));
  $('#cu-sig').addEventListener('click', () => mover(1));
}

function renderCuarteles() {
  conectarCuarteles();
  const fechas = dias.map((d) => d.fecha);
  if (diaCuartel === null || (diaCuartel && !fechas.includes(diaCuartel))) diaCuartel = fechas[fechas.length - 1] || '';
  $('#cu-dia').innerHTML = `<option value="">Todo el rango</option>${[...fechas].reverse()
    .map((f) => `<option value="${f}">${fechaCorta(f)}-${f.slice(0, 4)} ${DIAS[diaSemana(f)]}</option>`).join('')}`;
  $('#cu-dia').value = diaCuartel;
  $('#cu-ant').disabled = !diaCuartel || fechas.indexOf(diaCuartel) <= 0;
  $('#cu-sig').disabled = !diaCuartel || fechas.indexOf(diaCuartel) >= fechas.length - 1;

  // cuartel → variedad → { m: medida principal, t: envases, kg }
  const porCuartel = new Map();
  for (const d of dias.filter((x) => !diaCuartel || x.fecha === diaCuartel)) {
    for (const x of (d.stats.cuar || []).filter(pasa)) {
      const c = porCuartel.get(x.q) || porCuartel.set(x.q, new Map()).get(x.q);
      const v = c.get(x.v) || c.set(x.v, { m: 0, t: 0, kg: 0 }).get(x.v);
      v.m += x[M]; v.t += x.t; v.kg += x.kg;
    }
  }
  const cuarteles = [...porCuartel.keys()].sort(naturales.compare);
  const vars = todasVariedades().filter((v) => cuarteles.some((q) => porCuartel.get(q).has(v)));
  const totalDe = (q) => [...porCuartel.get(q).values()].reduce((s, x) => s + x.m, 0);
  const total = cuarteles.reduce((s, q) => s + totalDe(q), 0);
  const r2 = (x) => Math.round(x * 100) / 100;
  $('#cu-total').textContent = cuarteles.length
    ? `${fmtN.format(r2(total))} ${UNI} en ${cuarteles.length} ${cuarteles.length === 1 ? 'cuartel' : 'cuarteles'}`
    : 'Sin datos de cuartel para esta selección.';

  const g = grafico('#g-cuarteles');
  const angosto = esAngosto();
  g.setOption({
    ...ANIM,
    grid: angosto
      ? { left: 70, right: 16, top: 36, bottom: 8, containLabel: false }
      : { left: 48, right: 16, top: 36, bottom: 40 },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: TEXTO } },
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: SOMBRA(0.06) } },
      formatter: (ps) => {
        const q = cuarteles[ps[0].dataIndex];
        const filas = ps.filter((x) => x.value).map((x) =>
          `<div style="display:flex;gap:14px;justify-content:space-between">${x.marker}<span style="flex:1">${esc(x.seriesName)}</span><b>${fmtN.format(x.value)}</b></div>`);
        return `<b>Cuartel ${esc(q)}</b> · ${fmtN.format(r2(totalDe(q)))} ${UNI}<br>${filas.join('')}`;
      },
    },
    [angosto ? 'yAxis' : 'xAxis']: {
      type: 'category', data: cuarteles, inverse: angosto, ...EJE, splitLine: { show: false },
      axisLabel: { ...EJE.axisLabel, interval: 0, rotate: !angosto && cuarteles.length > 14 ? 45 : 0 },
    },
    [angosto ? 'xAxis' : 'yAxis']: EJE_VALOR,
    series: vars.map((v, i) => ({
      name: v, type: 'bar', stack: 'cuartel', barMaxWidth: 34,
      itemStyle: {
        color: colorVariedad(v), borderColor: '#fff', borderWidth: 1,
        borderRadius: i === vars.length - 1 ? (angosto ? [0, 6, 6, 0] : [6, 6, 0, 0]) : 0,
      },
      emphasis: { focus: 'series' },
      data: cuarteles.map((q) => r2(porCuartel.get(q).get(v)?.m || 0)),
      animationDelay: (idx) => idx * 30 + i * 100,
    })),
  }, { notMerge: true });
  // En celular, una barra horizontal por cuartel: el alto crece con la cantidad.
  const alto = angosto ? Math.max(260, 60 + cuarteles.length * 30) : 300;
  if ($('#g-cuarteles').offsetHeight !== alto) { $('#g-cuarteles').style.height = `${alto}px`; g.resize(); }

  // Tabla: una fila por cuartel y variedad, con subtotal por cuartel.
  const pct = (x) => (total ? `${fmt2.format(Math.round((x / total) * 1000) / 10)}%` : '');
  const num = (x, kg) => (x ? (kg ? fmt2.format(r2(x)) : fmtN.format(Math.round(x))) : '');
  const cab = `<thead><tr><th>Cuartel</th><th>Variedad</th><th class="num">${ES_KG ? 'Kilos' : 'Totes'}</th><th class="num">${ES_KG ? COL_CANT : 'Kilos'}</th><th class="num">% ${diaCuartel ? 'del día' : 'del rango'}</th></tr></thead>`;
  const filas = cuarteles.map((q) => {
    const vs = [...porCuartel.get(q)].sort((a, b) => b[1].m - a[1].m);
    const sub = vs.reduce((s, [, x]) => ({ m: s.m + x.m, t: s.t + x.t, kg: s.kg + x.kg }), { m: 0, t: 0, kg: 0 });
    const otra = (x) => (ES_KG ? num(x.t) : num(x.kg, true));
    return vs.map(([v, x], k) => `<tr><td>${k === 0 ? `<b>${esc(q)}</b>` : ''}</td><td><span class="punto" style="background:${colorVariedad(v)}"></span>${esc(v)}</td>
      <td class="num">${num(x.m, ES_KG)}</td><td class="num">${otra(x)}</td><td class="num">${pct(x.m)}</td></tr>`).join('')
      + (vs.length > 1 ? `<tr class="subtotal"><td></td><td>Total ${esc(q)}</td><td class="num">${num(sub.m, ES_KG)}</td><td class="num">${otra(sub)}</td><td class="num">${pct(sub.m)}</td></tr>` : '');
  }).join('');
  $('#cu-tabla').innerHTML = cuarteles.length ? `${cab}<tbody>${filas}</tbody>` : '';
}

function filtrarPor(clave, valor) {
  filtro[clave] = filtro[clave] === valor ? '' : valor;
  $(`#d-${clave}`).value = filtro[clave];
  render();
  ctx.alFiltrar?.();
}

/** Ajusta el tamaño de los gráficos cuando la pestaña se vuelve visible. */
export function redimensionar() {
  Object.values(graficos).forEach((g) => g.resize());
}
