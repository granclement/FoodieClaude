/**
 * Consultas de ventas sobre el caché local.
 *
 * Todo sale de `ventas_dia_grupo`, así que agrupar por día, mes o año es cuestión de
 * recortar la cadena de fecha: 'YYYY-MM-DD' -> 10 dígitos, 'YYYY-MM' -> 7, 'YYYY' -> 4.
 */
import { abrirBaseLocal, leerMeta } from './db/local.js';

const LARGO_PERIODO = { dia: 10, mes: 7, anio: 4 };

export const GRANULARIDADES = Object.keys(LARGO_PERIODO);

function expresionPeriodo(granularidad) {
  const largo = LARGO_PERIODO[granularidad];
  if (!largo) throw new Error(`Granularidad inválida: ${granularidad}`);
  return `substr(fecha, 1, ${largo})`;
}

/** Filtro opcional por grupos; devuelve el fragmento SQL y sus parámetros. */
function filtroGrupos(grupos, prefijo = '') {
  if (!grupos || grupos.length === 0) return { sql: '', params: [] };
  return {
    sql: ` AND ${prefijo}grupo_cod IN (${grupos.map(() => '?').join(',')})`,
    params: grupos.map(Number),
  };
}

export function estado() {
  const db = abrirBaseLocal();
  const rango = db
    .prepare('SELECT MIN(fecha) AS min_fecha, MAX(fecha) AS max_fecha, COUNT(*) AS renglones FROM ventas_dia_grupo')
    .get();
  return {
    desde: rango.min_fecha,
    hasta: rango.max_fecha,
    renglones: rango.renglones,
    ultimaSincronizacion: leerMeta('ultima_sincronizacion'),
    hayDatos: rango.renglones > 0,
  };
}

export function listarGrupos() {
  return abrirBaseLocal()
    .prepare(`
      SELECT g.cod, g.nombre, COALESCE(SUM(v.monto), 0) AS monto
      FROM grupos g
      LEFT JOIN ventas_dia_grupo v ON v.grupo_cod = g.cod
      GROUP BY g.cod, g.nombre
      ORDER BY monto DESC
    `)
    .all();
}

/** Serie temporal: un punto por período. */
export function serie({ desde, hasta, granularidad, grupos }) {
  const f = filtroGrupos(grupos);
  return abrirBaseLocal()
    .prepare(`
      SELECT ${expresionPeriodo(granularidad)} AS periodo,
             SUM(monto)      AS monto,
             SUM(monto_fact) AS monto_fact,
             SUM(monto_nc)   AS monto_nc,
             SUM(cantidad)   AS cantidad,
             SUM(docs)       AS docs
      FROM ventas_dia_grupo
      WHERE fecha >= ? AND fecha <= ?${f.sql}
      GROUP BY ${expresionPeriodo(granularidad)}
      ORDER BY periodo
    `)
    .all(desde, hasta, ...f.params);
}

/** Desglose por grupo de artículos para el rango completo. */
export function porGrupo({ desde, hasta, grupos }) {
  const f = filtroGrupos(grupos, 'v.');
  return abrirBaseLocal()
    .prepare(`
      SELECT v.grupo_cod       AS cod,
             g.nombre          AS nombre,
             SUM(v.monto)      AS monto,
             SUM(v.monto_fact) AS monto_fact,
             SUM(v.monto_nc)   AS monto_nc,
             SUM(v.cantidad)   AS cantidad,
             SUM(v.docs)       AS docs
      FROM ventas_dia_grupo v
      LEFT JOIN grupos g ON g.cod = v.grupo_cod
      WHERE v.fecha >= ? AND v.fecha <= ?${f.sql}
      GROUP BY v.grupo_cod, g.nombre
      ORDER BY monto DESC
    `)
    .all(desde, hasta, ...f.params);
}

export function totales({ desde, hasta, grupos }) {
  const f = filtroGrupos(grupos);
  const fila = abrirBaseLocal()
    .prepare(`
      SELECT COALESCE(SUM(monto), 0)      AS monto,
             COALESCE(SUM(monto_fact), 0) AS monto_fact,
             COALESCE(SUM(monto_nc), 0)   AS monto_nc,
             COALESCE(SUM(cantidad), 0)   AS cantidad,
             COALESCE(SUM(docs), 0)       AS docs,
             COUNT(DISTINCT fecha)        AS dias
      FROM ventas_dia_grupo
      WHERE fecha >= ? AND fecha <= ?${f.sql}
    `)
    .get(desde, hasta, ...f.params);
  fila.ticketPromedio = fila.docs > 0 ? fila.monto / fila.docs : 0;
  fila.promedioDiario = fila.dias > 0 ? fila.monto / fila.dias : 0;
  return fila;
}

/** Mismo rango corrido un año hacia atrás, para comparar contra el año pasado. */
export function rangoAnioAnterior(desde, hasta) {
  const restarAnio = (iso) => {
    const [a, m, d] = iso.split('-').map(Number);
    return `${a - 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  return { desde: restarAnio(desde), hasta: restarAnio(hasta) };
}

export function consultaCompleta({ desde, hasta, granularidad, grupos }) {
  const anterior = rangoAnioAnterior(desde, hasta);
  const totalActual = totales({ desde, hasta, grupos });
  const totalAnterior = totales({ ...anterior, grupos });

  const variacion =
    totalAnterior.monto > 0 ? (totalActual.monto - totalAnterior.monto) / totalAnterior.monto : null;

  return {
    parametros: { desde, hasta, granularidad, grupos: grupos || [] },
    totales: totalActual,
    comparativo: {
      rango: anterior,
      monto: totalAnterior.monto,
      variacion,
    },
    serie: serie({ desde, hasta, granularidad, grupos }),
    porGrupo: porGrupo({ desde, hasta, grupos }),
  };
}
