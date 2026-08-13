'use strict';

const $ = (sel) => document.querySelector(sel);

const estadoUI = {
  desde: null,
  hasta: null,
  granularidad: 'mes',
  grupos: [],       // vacío = todos
  todosLosGrupos: [],
  rangoDatos: null, // { desde, hasta } de lo que hay en el caché
};

/* ---------------------------------- formato --------------------------------- */

// Foodie Market opera en Panamá (OADM.Country = 'PA'); la moneda del sistema es USD.
const fmtMoneda = new Intl.NumberFormat('es-PA', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const fmtMonedaExacta = new Intl.NumberFormat('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNumero = new Intl.NumberFormat('es-PA', { maximumFractionDigits: 0 });

const dinero = (n) => fmtMoneda.format(n || 0);
const dineroExacto = (n) => fmtMonedaExacta.format(n || 0);
const entero = (n) => fmtNumero.format(n || 0);
const porcentaje = (n) => `${(n * 100).toFixed(1)}%`;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** '2026-07-15' -> '15 jul', '2026-07' -> 'jul 2026', '2026' -> '2026' */
function etiquetaPeriodo(periodo) {
  const p = periodo.split('-');
  if (p.length === 3) return `${Number(p[2])} ${MESES[Number(p[1]) - 1]}`;
  if (p.length === 2) return `${MESES[Number(p[1]) - 1]} ${p[0]}`;
  return periodo;
}

const hoy = () => new Date().toISOString().slice(0, 10);

function desplazar(iso, dias) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/* ---------------------------------- atajos ---------------------------------- */

function rangoAtajo(clave) {
  const h = hoy();
  const [a, m] = h.split('-').map(Number);
  const ultimoDia = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
  const dosDigitos = (n) => String(n).padStart(2, '0');

  switch (clave) {
    case 'hoy':     return { desde: h, hasta: h, gran: 'dia' };
    case 'ayer':    return { desde: desplazar(h, -1), hasta: desplazar(h, -1), gran: 'dia' };
    case '7d':      return { desde: desplazar(h, -6), hasta: h, gran: 'dia' };
    case '30d':     return { desde: desplazar(h, -29), hasta: h, gran: 'dia' };
    case 'mes':     return { desde: `${a}-${dosDigitos(m)}-01`, hasta: h, gran: 'dia' };
    case 'mes-ant': {
      const anio = m === 1 ? a - 1 : a;
      const mes = m === 1 ? 12 : m - 1;
      return { desde: `${anio}-${dosDigitos(mes)}-01`, hasta: ultimoDia(anio, mes), gran: 'dia' };
    }
    case 'anio':    return { desde: `${a}-01-01`, hasta: h, gran: 'mes' };
    case 'todo':    return { desde: estadoUI.rangoDatos?.desde || `${a}-01-01`, hasta: h, gran: 'mes' };
    default:        return null;
  }
}

/* --------------------------------- gráfico ---------------------------------- */

/**
 * Gráfico de barras en SVG puro. Se dibuja a mano en vez de traer una librería
 * porque el sitio corre en la red local y no debe depender de ningún CDN.
 */
function dibujarGrafico(serie) {
  const cont = $('#grafico');
  cont.innerHTML = '';
  if (!serie.length) {
    cont.innerHTML = '<p class="sutil" style="padding:16px">Sin datos para el período seleccionado.</p>';
    return;
  }

  const anchoBarra = serie.length > 60 ? 10 : serie.length > 24 ? 18 : 34;
  const separacion = serie.length > 60 ? 2 : 6;
  const margen = { arriba: 16, derecha: 12, abajo: 46, izquierda: 74 };
  const alturaGrafico = 240;

  const ancho = margen.izquierda + margen.derecha + serie.length * (anchoBarra + separacion);
  const alto = alturaGrafico + margen.arriba + margen.abajo;
  const maximo = Math.max(...serie.map((d) => d.monto), 0) || 1;
  const escala = (v) => (v / maximo) * alturaGrafico;

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${ancho} ${alto}`);
  svg.setAttribute('height', alto);
  svg.setAttribute('width', ancho);

  const crear = (tag, attrs, texto) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (texto !== undefined) el.textContent = texto;
    return el;
  };

  const colorTexto = getComputedStyle(document.body).getPropertyValue('--sutil').trim();
  const colorBorde = getComputedStyle(document.body).getPropertyValue('--borde').trim();
  const colorAcento = getComputedStyle(document.body).getPropertyValue('--acento').trim();

  // Líneas guía horizontales con su valor
  for (let i = 0; i <= 4; i++) {
    const y = margen.arriba + alturaGrafico - (alturaGrafico * i) / 4;
    svg.appendChild(crear('line', {
      x1: margen.izquierda, y1: y, x2: ancho - margen.derecha, y2: y,
      stroke: colorBorde, 'stroke-width': 1,
    }));
    svg.appendChild(crear('text', {
      x: margen.izquierda - 8, y: y + 4, 'text-anchor': 'end',
      fill: colorTexto, 'font-size': 11,
    }, dinero((maximo * i) / 4)));
  }

  // Con muchas barras solo se rotula una de cada N para que no se encimen
  const paso = Math.ceil(serie.length / 26);

  serie.forEach((d, i) => {
    const x = margen.izquierda + i * (anchoBarra + separacion);
    const altoBarra = Math.max(escala(d.monto), d.monto > 0 ? 1 : 0);
    const y = margen.arriba + alturaGrafico - altoBarra;

    const barra = crear('rect', {
      x, y, width: anchoBarra, height: altoBarra, rx: 2, fill: colorAcento, opacity: .85,
    });
    barra.appendChild(crear('title', {}, `${etiquetaPeriodo(d.periodo)}\n${dineroExacto(d.monto)}\n${entero(d.docs)} documentos`));
    svg.appendChild(barra);

    if (i % paso === 0) {
      svg.appendChild(crear('text', {
        x: x + anchoBarra / 2, y: alto - 26, 'text-anchor': 'middle',
        fill: colorTexto, 'font-size': 11,
      }, etiquetaPeriodo(d.periodo)));
    }
  });

  cont.appendChild(svg);
}

/* --------------------------------- render ----------------------------------- */

function pintarKpis(datos) {
  const t = datos.totales;
  const c = datos.comparativo;

  const variacion = c.variacion === null
    ? '<span class="nota">sin datos del año anterior</span>'
    : `<span class="nota ${c.variacion >= 0 ? 'positivo' : 'negativo'}">${c.variacion >= 0 ? '▲' : '▼'} ${porcentaje(Math.abs(c.variacion))} vs. año anterior</span>`;

  const tarjetas = [
    { etiqueta: 'Venta neta', valor: dinero(t.monto), nota: variacion, crudo: true },
    { etiqueta: 'Facturado', valor: dinero(t.monto_fact), nota: `${entero(t.docs)} documentos` },
    { etiqueta: 'Notas de crédito', valor: dinero(t.monto_nc), nota: t.monto_fact > 0 ? `${porcentaje(t.monto_nc / t.monto_fact)} de lo facturado` : '—' },
    { etiqueta: 'Ticket promedio', valor: dineroExacto(t.ticketPromedio), nota: 'por documento' },
    { etiqueta: 'Promedio diario', valor: dinero(t.promedioDiario), nota: `${entero(t.dias)} días con ventas` },
    { etiqueta: 'Unidades', valor: entero(t.cantidad), nota: 'cantidad vendida neta' },
  ];

  $('#kpis').innerHTML = tarjetas
    .map((k) => `<div class="kpi"><div class="etiqueta">${k.etiqueta}</div><div class="valor">${k.valor}</div>${k.crudo ? k.nota : `<div class="nota">${k.nota}</div>`}</div>`)
    .join('');
}

function pintarTablaGrupos(filas) {
  const total = filas.reduce((s, f) => s + f.monto, 0);
  const maximo = Math.max(...filas.map((f) => f.monto), 0) || 1;

  $('#tabla-grupos tbody').innerHTML = filas.length
    ? filas.map((f) => {
        const parte = total > 0 ? f.monto / total : 0;
        return `<tr>
          <td><div class="celda-grupo"><span>${f.nombre || `Grupo ${f.cod}`}</span>
            <div class="barra-prop" style="width:${Math.max((f.monto / maximo) * 100, 0)}%"></div></div></td>
          <td class="num">${dineroExacto(f.monto)}</td>
          <td class="num">${porcentaje(parte)}</td>
          <td class="num">${entero(f.docs)}</td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="4" class="sutil">Sin datos.</td></tr>';
}

function pintarTablaSerie(serie) {
  $('#tabla-serie tbody').innerHTML = serie.length
    ? [...serie].reverse().map((d) => `<tr>
        <td>${etiquetaPeriodo(d.periodo)}</td>
        <td class="num">${dineroExacto(d.monto)}</td>
        <td class="num">${dineroExacto(d.monto_fact)}</td>
        <td class="num">${dineroExacto(d.monto_nc)}</td>
        <td class="num">${entero(d.docs)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5" class="sutil">Sin datos.</td></tr>';
}

function mostrarAviso(mensaje, esError = false) {
  const el = $('#aviso');
  el.hidden = !mensaje;
  el.textContent = mensaje || '';
  el.classList.toggle('error', esError);
}

/* --------------------------------- consulta --------------------------------- */

function queryString() {
  const p = new URLSearchParams({
    desde: estadoUI.desde,
    hasta: estadoUI.hasta,
    granularidad: estadoUI.granularidad,
  });
  if (estadoUI.grupos.length && estadoUI.grupos.length < estadoUI.todosLosGrupos.length) {
    p.set('grupos', estadoUI.grupos.join(','));
  }
  return p.toString();
}

async function consultar() {
  const boton = $('#btn-consultar');
  boton.disabled = true;
  mostrarAviso('');

  try {
    const r = await fetch(`/api/ventas?${queryString()}`);
    const datos = await r.json();
    if (!r.ok) throw new Error(datos.error || 'Error al consultar');

    const nombreGran = { dia: 'por día', mes: 'por mes', anio: 'por año' }[estadoUI.granularidad];
    $('#titulo-grafico').textContent = `${estadoUI.desde} a ${estadoUI.hasta} · ${nombreGran}`;
    $('#titulo-detalle').textContent = `${datos.serie.length} períodos`;

    pintarKpis(datos);
    dibujarGrafico(datos.serie);
    pintarTablaGrupos(datos.porGrupo);
    pintarTablaSerie(datos.serie);

    if (!datos.serie.length) mostrarAviso('No hay ventas registradas en ese rango.');
  } catch (err) {
    mostrarAviso(err.message, true);
  } finally {
    boton.disabled = false;
  }
}

/* ------------------------------- inicialización ------------------------------ */

function pintarSelectorGrupos() {
  $('#lista-grupos').innerHTML = estadoUI.todosLosGrupos
    .map((g) => `<label><input type="checkbox" value="${g.cod}" checked> ${g.nombre}</label>`)
    .join('');
  actualizarEtiquetaGrupos();
}

function actualizarEtiquetaGrupos() {
  const marcados = [...document.querySelectorAll('#lista-grupos input:checked')];
  estadoUI.grupos = marcados.map((i) => Number(i.value));

  const etiqueta = $('#etiqueta-grupos');
  if (marcados.length === estadoUI.todosLosGrupos.length) etiqueta.textContent = 'Todos los grupos';
  else if (marcados.length === 0) etiqueta.textContent = 'Ningún grupo';
  else if (marcados.length === 1) etiqueta.textContent = marcados[0].parentElement.textContent.trim();
  else etiqueta.textContent = `${marcados.length} grupos`;
}

function aplicarAtajo(clave) {
  const r = rangoAtajo(clave);
  if (!r) return;
  estadoUI.desde = r.desde;
  estadoUI.hasta = r.hasta;
  estadoUI.granularidad = r.gran;

  $('#desde').value = r.desde;
  $('#hasta').value = r.hasta;
  document.querySelectorAll('#granularidad button').forEach((b) => b.classList.toggle('activo', b.dataset.gran === r.gran));
  document.querySelectorAll('#atajos .chip').forEach((c) => c.classList.toggle('activo', c.dataset.atajo === clave));
}

function conectarEventos() {
  $('#atajos').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    aplicarAtajo(chip.dataset.atajo);
    consultar();
  });

  $('#granularidad').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    estadoUI.granularidad = b.dataset.gran;
    document.querySelectorAll('#granularidad button').forEach((x) => x.classList.toggle('activo', x === b));
    consultar();
  });

  for (const id of ['#desde', '#hasta']) {
    $(id).addEventListener('change', () => {
      estadoUI.desde = $('#desde').value;
      estadoUI.hasta = $('#hasta').value;
      document.querySelectorAll('#atajos .chip').forEach((c) => c.classList.remove('activo'));
    });
  }

  $('#btn-consultar').addEventListener('click', consultar);

  $('#btn-csv').addEventListener('click', () => {
    window.location.href = `/api/ventas.csv?${queryString()}`;
  });

  // panel de grupos
  $('#btn-grupos').addEventListener('click', () => {
    const panel = $('#panel-grupos');
    panel.hidden = !panel.hidden;
    $('#btn-grupos').setAttribute('aria-expanded', String(!panel.hidden));
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.selector-grupos')) {
      $('#panel-grupos').hidden = true;
      $('#btn-grupos').setAttribute('aria-expanded', 'false');
    }
  });

  $('#lista-grupos').addEventListener('change', actualizarEtiquetaGrupos);

  $('.panel-acciones').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    document.querySelectorAll('#lista-grupos input').forEach((i) => { i.checked = b.dataset.sel === 'todos'; });
    actualizarEtiquetaGrupos();
  });

  $('#btn-sincronizar').addEventListener('click', async () => {
    const b = $('#btn-sincronizar');
    b.disabled = true;
    b.textContent = 'Sincronizando...';
    mostrarAviso('Leyendo documentos nuevos desde SAP. Puede tardar varios minutos.');
    try {
      const r = await fetch('/api/sincronizar', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      mostrarAviso(`Sincronizado hasta ${d.hasta} en ${d.segundos}s.`);
      await cargarEstado();
      await consultar();
    } catch (err) {
      mostrarAviso(`Falló la sincronización: ${err.message}`, true);
    } finally {
      b.disabled = false;
      b.textContent = 'Sincronizar';
    }
  });
}

async function cargarEstado() {
  const e = await (await fetch('/api/estado')).json();
  estadoUI.rangoDatos = e.hayDatos ? { desde: e.desde, hasta: e.hasta } : null;
  $('#estado-cache').textContent = e.hayDatos
    ? `datos ${e.desde} → ${e.hasta}${e.ultimaSincronizacion ? ` · sincronizado ${new Date(e.ultimaSincronizacion).toLocaleString('es-PA')}` : ''}`
    : 'sin datos en el caché';
  return e;
}

async function iniciar() {
  conectarEventos();

  const e = await cargarEstado();
  estadoUI.todosLosGrupos = await (await fetch('/api/grupos')).json();
  pintarSelectorGrupos();

  if (!e.hayDatos) {
    mostrarAviso('El caché está vacío. Ejecutá "npm run sync:full" en el servidor para cargar las ventas desde SAP.', true);
    return;
  }

  aplicarAtajo('30d');
  await consultar();
}

iniciar();
