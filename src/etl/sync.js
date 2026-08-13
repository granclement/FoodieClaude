/**
 * Sincroniza las ventas de SAP hacia el caché local.
 *
 * Consultar SAP en vivo no es viable: agregar UN mes desde INV1 (11.6 millones de
 * renglones, sin índice por fecha) toma ~142 segundos. Este job hace ese escaneo una
 * sola vez por tramo y deja el resultado agregado por día y grupo en SQLite, donde la
 * misma consulta responde en milisegundos.
 *
 *   node src/etl/sync.js          -> incremental (desde la última fecha sincronizada)
 *   node src/etl/sync.js --full   -> recarga completa desde ETL_DESDE
 */
import { pathToFileURL } from 'node:url';
import { conectarSap, cerrarSap, sql } from '../db/sap.js';
import { abrirBaseLocal, escribirMeta, leerMeta, cerrarBaseLocal } from '../db/local.js';
import { config } from '../config.js';

const hoyISO = () => new Date().toISOString().slice(0, 10);

function sumarDias(fechaISO, dias) {
  const d = new Date(`${fechaISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Parte un rango en tramos anuales: menos escaneos que ir mes a mes, con avance visible. */
function tramosPorAnio(desde, hasta) {
  const tramos = [];
  let cursor = desde;
  while (cursor <= hasta) {
    const finDeAnio = `${cursor.slice(0, 4)}-12-31`;
    const fin = finDeAnio < hasta ? finDeAnio : hasta;
    tramos.push({ desde: cursor, hasta: fin });
    cursor = sumarDias(fin, 1);
  }
  return tramos;
}

// LineTotal ya viene neto de descuentos y antes de impuestos: es la venta real del renglón.
// CANCELED='N' descarta documentos anulados.
const SQL_DOCUMENTOS = (tablaCab, tablaLin) => `
  SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
  SELECT
    CONVERT(char(10), H.DocDate, 23) AS fecha,
    T.ItmsGrpCod                     AS grupo_cod,
    SUM(L.LineTotal)                 AS monto,
    SUM(L.Quantity)                  AS cantidad,
    COUNT(DISTINCT L.DocEntry)       AS docs
  FROM ${tablaLin} L
  JOIN ${tablaCab} H ON H.DocEntry = L.DocEntry
  JOIN OITM T        ON T.ItemCode = L.ItemCode
  WHERE H.DocDate >= @desde AND H.DocDate <= @hasta AND H.CANCELED = 'N'
  GROUP BY CONVERT(char(10), H.DocDate, 23), T.ItmsGrpCod
`;

async function consultar(pool, texto, desde, hasta) {
  const r = await pool
    .request()
    .input('desde', sql.Date, desde)
    .input('hasta', sql.Date, hasta)
    .query(texto);
  return r.recordset;
}

async function sincronizarGrupos(pool, db) {
  const grupos = await pool.request().query('SELECT ItmsGrpCod, ItmsGrpNam FROM OITB');
  const stmt = db.prepare(
    'INSERT INTO grupos (cod, nombre) VALUES (?, ?) ON CONFLICT(cod) DO UPDATE SET nombre = excluded.nombre',
  );
  db.exec('BEGIN');
  for (const g of grupos.recordset) stmt.run(g.ItmsGrpCod, g.ItmsGrpNam);
  db.exec('COMMIT');
  return grupos.recordset.length;
}

/** Combina facturas y notas de crédito en un solo renglón por (fecha, grupo). */
function combinar(facturas, notasCredito) {
  const mapa = new Map();
  const clave = (f) => `${f.fecha}|${f.grupo_cod}`;

  for (const f of facturas) {
    mapa.set(clave(f), {
      fecha: f.fecha,
      grupo_cod: f.grupo_cod,
      monto_fact: f.monto || 0,
      monto_nc: 0,
      cantidad: f.cantidad || 0,
      docs: f.docs || 0,
    });
  }
  for (const n of notasCredito) {
    const k = clave(n);
    const fila = mapa.get(k) || {
      fecha: n.fecha,
      grupo_cod: n.grupo_cod,
      monto_fact: 0,
      monto_nc: 0,
      cantidad: 0,
      docs: 0,
    };
    fila.monto_nc += n.monto || 0;
    fila.cantidad -= n.cantidad || 0; // la devolución resta unidades vendidas
    mapa.set(k, fila);
  }
  return [...mapa.values()];
}

function guardar(db, filas, desde, hasta) {
  const insertar = db.prepare(`
    INSERT INTO ventas_dia_grupo (fecha, grupo_cod, monto, monto_fact, monto_nc, cantidad, docs)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fecha, grupo_cod) DO UPDATE SET
      monto = excluded.monto, monto_fact = excluded.monto_fact, monto_nc = excluded.monto_nc,
      cantidad = excluded.cantidad, docs = excluded.docs
  `);
  db.exec('BEGIN');
  // Se borra el tramo completo antes de reinsertar: si en SAP se canceló un documento,
  // el renglón viejo debe desaparecer y no solo actualizarse.
  db.prepare('DELETE FROM ventas_dia_grupo WHERE fecha >= ? AND fecha <= ?').run(desde, hasta);
  for (const f of filas) {
    insertar.run(
      f.fecha,
      f.grupo_cod,
      f.monto_fact - f.monto_nc,
      f.monto_fact,
      f.monto_nc,
      f.cantidad,
      f.docs,
    );
  }
  db.exec('COMMIT');
}

export async function sincronizar({ completa = false, log = console.log } = {}) {
  const db = abrirBaseLocal();
  const pool = await conectarSap();
  const inicio = Date.now();

  const hasta = hoyISO();
  let desde = config.etl.desde;
  if (!completa) {
    const ultima = leerMeta('ultima_fecha_sincronizada');
    if (ultima) desde = sumarDias(ultima, -config.etl.diasSolapamiento);
  }
  if (desde > hasta) desde = hasta;

  log(`Sincronizando ventas de ${desde} a ${hasta}${completa ? ' (recarga completa)' : ''}`);

  const nGrupos = await sincronizarGrupos(pool, db);
  log(`  grupos de artículos: ${nGrupos}`);

  let totalFilas = 0;
  for (const tramo of tramosPorAnio(desde, hasta)) {
    const t0 = Date.now();
    log(`  tramo ${tramo.desde} .. ${tramo.hasta} — escaneando SAP...`);

    const facturas = await consultar(pool, SQL_DOCUMENTOS('OINV', 'INV1'), tramo.desde, tramo.hasta);
    const notas = await consultar(pool, SQL_DOCUMENTOS('ORIN', 'RIN1'), tramo.desde, tramo.hasta);

    const filas = combinar(facturas, notas);
    guardar(db, filas, tramo.desde, tramo.hasta);
    totalFilas += filas.length;

    const seg = ((Date.now() - t0) / 1000).toFixed(0);
    log(`    ${filas.length} renglones (${facturas.length} fact / ${notas.length} NC) en ${seg}s`);
  }

  escribirMeta('ultima_fecha_sincronizada', hasta);
  escribirMeta('ultima_sincronizacion', new Date().toISOString());
  escribirMeta('etl_desde', config.etl.desde);

  const seg = ((Date.now() - inicio) / 1000).toFixed(0);
  log(`Listo: ${totalFilas} renglones agregados en ${seg}s`);
  return { desde, hasta, filas: totalFilas, segundos: Number(seg) };
}

const ejecutadoDirectamente =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (ejecutadoDirectamente) {
  sincronizar({ completa: process.argv.includes('--full') })
    .then(() => {
      cerrarBaseLocal();
      return cerrarSap();
    })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Falló la sincronización:', err.message);
      process.exit(1);
    });
}
