// Dashboard de cosecha: gráficos animados con ECharts (se carga solo al abrir la pestaña).
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart, HeatmapChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent, TooltipComponent, LegendComponent, CalendarComponent,
  VisualMapComponent, MarkLineComponent, GraphicComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { UniversalTransition, LabelLayout } from 'echarts/features';
import { leerStats } from './datos.js';
import { SIN_ASIGNAR } from './calculo.js';

echarts.use([
  BarChart, LineChart, PieChart, HeatmapChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent,
  CalendarComponent, VisualMapComponent, MarkLineComponent, GraphicComponent, CanvasRenderer,
  UniversalTransition, LabelLayout,
]);

// ---------- Paleta (validada para daltonismo; el color sigue a la variedad, no al ranking) ----------
const CATEGORICA = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const CEREZA = ['#fde8ec', '#f9c0cc', '#f28aa0', '#e05273', '#c2264d', '#9b1b30', '#6e1222'];
const TEXTO = '#1f2328';
const SUAVE = '#5f6670';
const GRILLA = '#eceef1';
const SIN_MOVIMIENTO = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const fmtN = new Intl.NumberFormat('es-CL');
const fmt1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];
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
let ctx = null; // { config, alFiltrar }
let dias = [];       // días del rango (con stats)
let diasPrevios = []; // periodo anterior de igual largo
let temporada = [];  // fechas de todos los días cargados (para el calendario)
const filtro = { desde: '', hasta: '', contratista: '', variedad: '' };
const graficos = {};

function grafico(id) {
  if (!graficos[id]) {
    graficos[id] = echarts.init($(id), null, { renderer: 'canvas' });
  }
  return graficos[id];
}
window.addEventListener('resize', () => Object.values(graficos).forEach((g) => g.resize()));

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
    totes: 0, kg: 0, porDiaVar: {}, porVar: {}, porContr: {}, porHora: {}, calor: {}, porFecha: {},
    trab: new Map(), trabDia: 0, diasCon: 0,
  };
  for (const d of lista) {
    let totesDia = 0;
    const trabHoy = new Set();
    for (const x of d.stats.cubo.filter(pasa)) {
      r.totes += x.t; r.kg += x.kg; totesDia += x.t;
      (r.porDiaVar[d.fecha] ||= {})[x.v] = (r.porDiaVar[d.fecha][x.v] || 0) + x.t;
      r.porVar[x.v] = (r.porVar[x.v] || 0) + x.t;
      r.porContr[x.c] = (r.porContr[x.c] || 0) + x.t;
      r.porHora[x.h] = (r.porHora[x.h] || 0) + x.t;
      const kc = `${diaSemana(d.fecha)}|${x.h}`;
      r.calor[kc] = (r.calor[kc] || 0) + x.t;
    }
    for (const x of d.stats.trab.filter(pasa)) {
      if (x.n === SIN_ASIGNAR) continue;
      const k = `${x.n}|${x.c}|${x.r}`;
      const a = r.trab.get(k) || r.trab.set(k, { n: x.n, c: x.c, t: 0, kg: 0 }).get(k);
      a.t += x.t; a.kg += x.kg;
      trabHoy.add(k);
    }
    r.porFecha[d.fecha] = totesDia;
    r.trabDia += trabHoy.size;
    if (totesDia) r.diasCon++;
  }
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
  renderCalor(a);
  renderCalendario(a);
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
    { id: 'totes', t: 'Totes cosechados', v: a.totes, f: (x) => fmtN.format(Math.round(x)), prev: p.totes },
    { id: 'kg', t: 'Kilos netos', v: a.kg, f: (x) => fmtN.format(Math.round(x)), prev: p.kg },
    { id: 'trab', t: 'Trabajadores', v: trabajadores, f: (x) => fmtN.format(Math.round(x)), prev: p.trab.size },
    { id: 'prom', t: 'Totes por trabajador al día', v: a.trabDia ? a.totes / a.trabDia : 0, f: (x) => fmt1.format(x), prev: p.trabDia ? p.totes / p.trabDia : 0 },
    { id: 'kgtote', t: 'Kilos por tote', v: a.totes ? a.kg / a.totes : 0, f: (x) => fmt1.format(x), prev: p.totes ? p.kg / p.totes : 0 },
    { id: 'dias', t: 'Días con cosecha', v: a.diasCon, f: (x) => fmtN.format(Math.round(x)), prev: p.diasCon },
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
      d.textContent = 'sin periodo anterior';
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
    tooltip: { ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(155,27,48,.06)' } } },
    xAxis: { type: 'category', data: fechas.map((f) => `${fechaCorta(f)}\n${DIAS[diaSemana(f)]}`), ...EJE, splitLine: { show: false } },
    yAxis: EJE_VALOR,
    series,
  }, { notMerge: true });
}

function renderVariedad(a) {
  const vars = todasVariedades().filter((v) => a.porVar[v]);
  const total = vars.reduce((s, v) => s + a.porVar[v], 0);
  const g = grafico('#g-variedad');
  g.setOption({
    ...ANIM,
    animationType: 'expansion',
    animationEasing: 'elasticOut',
    animationDuration: 1600,
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => `<b>${esc(x.name)}</b><br>${fmtN.format(x.value)} totes · ${fmt1.format(x.percent)}%` },
    graphic: [{
      type: 'group', left: 'center', top: 'center',
      children: [
        { type: 'text', style: { text: fmtN.format(total), fontSize: 26, fontWeight: 700, fill: TEXTO, textAlign: 'center' }, top: -16 },
        { type: 'text', style: { text: 'totes', fontSize: 12, fill: SUAVE, textAlign: 'center' }, top: 14 },
      ],
    }],
    series: [{
      type: 'pie',
      radius: ['52%', '78%'],
      padAngle: 3,
      itemStyle: { borderRadius: 10, borderColor: '#fff', borderWidth: 2 },
      label: { color: TEXTO, formatter: (x) => `${x.name}\n{p|${fmt1.format(x.percent)}%}`, rich: { p: { color: SUAVE, fontSize: 11 } } },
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
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => `<b>${esc(x.name)}</b><br>${fmtN.format(x.value)} totes` },
    xAxis: { type: 'value', ...EJE, axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category', data: filas.map(([c]) => c), ...EJE, axisLabel: { color: TEXTO, fontSize: 11, width: 150, overflow: 'truncate' } },
    series: [{
      type: 'bar',
      barMaxWidth: 22,
      data: filas.map(([, t]) => t),
      showBackground: true,
      backgroundStyle: { color: '#f6f7f9', borderRadius: 11 },
      itemStyle: { borderRadius: 11, color: degradado(CEREZA[3], CEREZA[5]) },
      label: { show: true, position: 'right', color: TEXTO, fontWeight: 600, formatter: (x) => fmtN.format(x.value) },
      emphasis: { itemStyle: { color: degradado(CEREZA[4], CEREZA[6]) } },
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
    tooltip: { ...TOOLTIP, trigger: 'item', formatter: (x) => { const t = top[x.dataIndex]; return `<b>${esc(t.n)}</b><br>${esc(t.c)}<br>${fmtN.format(t.t)} totes · ${fmtN.format(Math.round(t.kg))} kg`; } },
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
        itemStyle: { color: i >= n - 3 ? degradado(CEREZA[4], CEREZA[6]) : degradado(CEREZA[2], CEREZA[4]) },
      })),
      itemStyle: { borderRadius: 8 },
      label: { show: true, position: 'right', color: TEXTO, fontWeight: 600, valueAnimation: true },
      animationDelay: (idx) => (n - idx) * 60,
    }],
  }, { notMerge: true });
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
    tooltip: { ...TOOLTIP, trigger: 'axis', formatter: (x) => `<b>${x[0].axisValue}:00 – ${x[0].axisValue}:59</b><br>${fmtN.format(x[0].value)} totes` },
    xAxis: { type: 'category', boundaryGap: false, data: eje, ...EJE, axisLabel: { color: SUAVE, formatter: (h) => `${h}:00` }, splitLine: { show: false } },
    yAxis: EJE_VALOR,
    series: [{
      type: 'line',
      smooth: 0.45,
      symbol: 'circle',
      symbolSize: 9,
      showSymbol: true,
      lineStyle: { width: 3, color: CEREZA[5], shadowColor: 'rgba(155,27,48,.35)', shadowBlur: 12, shadowOffsetY: 6 },
      itemStyle: { color: CEREZA[5], borderColor: '#fff', borderWidth: 2 },
      areaStyle: { color: degradado('rgba(194,38,77,.38)', 'rgba(194,38,77,0)', false) },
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

function renderCalor(a) {
  const horas = [...new Set(Object.keys(a.calor).map((k) => k.split('|')[1]))].sort();
  const datos = [];
  let max = 0;
  ORDEN_DIAS.forEach((d, y) => horas.forEach((h, x) => {
    const v = a.calor[`${d}|${h}`] || 0;
    max = Math.max(max, v);
    datos.push([x, y, v || '-']);
  }));
  grafico('#g-calor').setOption({
    ...ANIM,
    grid: { left: 40, right: 12, top: 8, bottom: 56 },
    tooltip: { ...TOOLTIP, formatter: (x) => `<b>${DIAS[ORDEN_DIAS[x.value[1]]]} ${horas[x.value[0]]}:00</b><br>${x.value[2] === '-' ? 0 : fmtN.format(x.value[2])} totes` },
    xAxis: { type: 'category', data: horas.map((h) => `${h}h`), ...EJE, splitLine: { show: false } },
    yAxis: { type: 'category', data: ORDEN_DIAS.map((d) => DIAS[d]), ...EJE, splitLine: { show: false } },
    visualMap: {
      min: 0, max: max || 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
      itemWidth: 10, itemHeight: 120, textStyle: { color: SUAVE, fontSize: 10 }, inRange: { color: CEREZA },
    },
    series: [{
      type: 'heatmap',
      data: datos,
      itemStyle: { borderColor: '#fff', borderWidth: 3, borderRadius: 6 },
      emphasis: { itemStyle: { shadowBlur: 12, shadowColor: 'rgba(31,35,40,.3)' } },
      animationDelay: (idx) => idx * 6,
    }],
  }, { notMerge: true });
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** Calendario de pared: columnas L→D, una fila por semana, solo las semanas del rango. */
function renderCalendario(a) {
  const el = $('#g-calendario');
  const g = grafico('#g-calendario');
  const fechas = dias.map((d) => d.fecha);
  if (!fechas.length) { g.clear(); return; }

  // Lunes de la primera semana → domingo de la última.
  const lunes = sumarDias(fechas[0], -((diaSemana(fechas[0]) + 6) % 7));
  const domingo = sumarDias(fechas[fechas.length - 1], (7 - diaSemana(fechas[fechas.length - 1])) % 7);
  const celdas = [];
  for (let f = lunes; f <= domingo; f = sumarDias(f, 1)) celdas.push(f);
  const semanas = celdas.length / 7;
  const altoFila = 74;
  const alto = 30 + semanas * altoFila;
  if (el.style.height !== `${alto}px`) { el.style.height = `${alto}px`; g.resize(); }

  const enRango = new Set(fechas);
  const feriados = new Set(ctx.config.feriados || []);
  const max = Math.max(1, ...Object.values(a.porFecha));
  const unDia = filtro.desde === filtro.hasta;
  const oscuro = (v) => v / max > 0.45;

  const etiquetas = celdas.map((f, i) => {
    const t = a.porFecha[f] || 0;
    const dentro = enRango.has(f);
    const festivo = diaSemana(f) === 0 || feriados.has(f);
    const num = Number(f.slice(8, 10));
    const mes = num === 1 || i === 0 ? ` ${MESES[Number(f.slice(5, 7)) - 1]}` : '';
    const marca = feriados.has(f) ? '{fer|Feriado}' : '';
    const claro = dentro && t && oscuro(t);
    return {
      value: [f, t],
      dentro,
      label: {
        formatter: `{d|${num}${mes}}${marca}\n{t|${dentro ? (t ? fmtN.format(t) : '—') : ''}}`,
        rich: {
          d: { fontSize: 11, color: claro ? 'rgba(255,255,255,.85)' : !dentro ? '#b3b8bf' : festivo ? '#c2264d' : SUAVE, fontWeight: festivo ? 700 : 400, padding: [0, 4, 4, 0] },
          fer: { fontSize: 9, color: '#fff', backgroundColor: '#c2264d', borderRadius: 4, padding: [2, 4] },
          t: { fontSize: 16, fontWeight: 700, color: claro ? '#fff' : TEXTO },
        },
      },
    };
  });

  g.setOption({
    ...ANIM,
    tooltip: {
      ...TOOLTIP,
      formatter: (x) => {
        const f = x.value[0];
        if (!enRango.has(f)) return `<b>${fechaCorta(f)} ${DIAS[diaSemana(f)]}</b><br><span style="color:${SUAVE}">Fuera del rango</span>`;
        const fer = feriados.has(f) ? ' · Feriado' : '';
        const pista = unDia ? 'Clic para volver a la temporada' : 'Clic para ver solo este día';
        return `<b>${fechaCorta(f)} ${DIAS[diaSemana(f)]}${fer}</b><br>${fmtN.format(x.value[1])} totes<br><span style="color:${SUAVE};font-size:11px">${pista}</span>`;
      },
    },
    visualMap: { show: false, min: 0, max, seriesIndex: 0, inRange: { color: CEREZA } },
    calendar: {
      orient: 'vertical',
      range: [lunes, domingo],
      top: 26, left: 4, right: 4, bottom: 4,
      cellSize: ['auto', 'auto'],
      splitLine: { show: false },
      itemStyle: { borderColor: '#fff', borderWidth: 4, color: '#f6f7f9' },
      dayLabel: { firstDay: 1, position: 'start', margin: 8, nameMap: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'], color: SUAVE, fontSize: 11 },
      monthLabel: { show: false },
      yearLabel: { show: false },
    },
    series: [
      {
        type: 'heatmap',
        coordinateSystem: 'calendar',
        data: fechas.filter((f) => a.porFecha[f]).map((f) => [f, a.porFecha[f]]),
        itemStyle: { borderRadius: 10, borderColor: '#fff', borderWidth: 4 },
        emphasis: { itemStyle: { shadowBlur: 14, shadowColor: 'rgba(155,27,48,.35)' } },
      },
      {
        type: 'scatter',
        coordinateSystem: 'calendar',
        symbolSize: 1,
        itemStyle: { color: 'transparent' },
        data: etiquetas,
        label: { show: true, position: 'inside', align: 'center', lineHeight: 20 },
        emphasis: { scale: false },
        animationDelay: (i) => i * 25,
      },
    ],
  }, { notMerge: true });

  g.off('click');
  g.on('click', (p) => {
    const f = p.value?.[0];
    if (!f || !enRango.has(f)) return;
    if (unDia) {
      filtro.desde = temporada[0] || f;
      filtro.hasta = temporada[temporada.length - 1] || f;
    } else {
      filtro.desde = f;
      filtro.hasta = f;
    }
    $('#d-desde').value = filtro.desde;
    $('#d-hasta').value = filtro.hasta;
    recargar();
  });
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
