import express from 'express';
import { join } from 'node:path';
import { config, raizProyecto } from './config.js';
import { GRANULARIDADES, consultaCompleta, estado, listarGrupos, serie } from './consultas.js';
import { sincronizar } from './etl/sync.js';

const app = express();
app.use(express.json());

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Valida y normaliza los parámetros que llegan por query string. */
function parametros(req) {
  const { desde, hasta, granularidad = 'mes', grupos } = req.query;

  if (!RE_FECHA.test(desde || '')) throw new Error('Parámetro "desde" debe ser YYYY-MM-DD');
  if (!RE_FECHA.test(hasta || '')) throw new Error('Parámetro "hasta" debe ser YYYY-MM-DD');
  if (desde > hasta) throw new Error('"desde" no puede ser posterior a "hasta"');
  if (!GRANULARIDADES.includes(granularidad)) {
    throw new Error(`"granularidad" debe ser una de: ${GRANULARIDADES.join(', ')}`);
  }

  const codigos = (grupos || '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean)
    .map(Number);
  if (codigos.some((n) => !Number.isInteger(n))) throw new Error('"grupos" debe ser una lista de códigos numéricos');

  return { desde, hasta, granularidad, grupos: codigos };
}

function manejar(handler) {
  return (req, res) => {
    try {
      res.json(handler(req, res));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  };
}

app.get('/api/estado', manejar(() => estado()));
app.get('/api/grupos', manejar(() => listarGrupos()));
app.get('/api/ventas', manejar((req) => consultaCompleta(parametros(req))));

app.get('/api/ventas.csv', (req, res) => {
  try {
    const p = parametros(req);
    const filas = serie(p);
    const encabezado = 'periodo,venta_neta,facturado,notas_credito,cantidad,documentos';
    const cuerpo = filas.map((f) =>
      [
        f.periodo,
        f.monto.toFixed(2),
        f.monto_fact.toFixed(2),
        f.monto_nc.toFixed(2),
        f.cantidad.toFixed(2),
        f.docs, // conteo, sin decimales
      ].join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ventas_${p.desde}_${p.hasta}.csv"`);
    // BOM para que Excel en español respete los acentos
    res.send(`﻿${[encabezado, ...cuerpo].join('\r\n')}`);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Dispara una sincronización incremental bajo demanda. Se serializa con un flag
// porque un escaneo de SAP en paralelo con otro solo duplicaría la carga del servidor.
let sincronizando = false;
app.post('/api/sincronizar', async (_req, res) => {
  if (sincronizando) return res.status(409).json({ error: 'Ya hay una sincronización en curso' });
  sincronizando = true;
  try {
    const r = await sincronizar({ log: (m) => console.log(`[sync] ${m}`) });
    res.json({ ok: true, ...r });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    sincronizando = false;
  }
});

app.use(express.static(join(raizProyecto, 'public')));

app.listen(config.web.puerto, config.web.host, () => {
  const e = estado();
  console.log(`FoodieClaude escuchando en http://${config.web.host}:${config.web.puerto}`);
  console.log(
    e.hayDatos
      ? `Caché: ${e.renglones} renglones, ${e.desde} a ${e.hasta}`
      : 'Caché vacío — ejecutá "npm run sync:full" para cargar los datos',
  );
});
