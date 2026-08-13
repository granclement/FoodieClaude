import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config.js';

let db = null;

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS grupos (
  cod    INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL
);

-- Un renglón por día y grupo de artículos. Es el agregado que reemplaza
-- el escaneo de los 11.6 millones de renglones de INV1 en SAP.
CREATE TABLE IF NOT EXISTS ventas_dia_grupo (
  fecha       TEXT    NOT NULL,          -- YYYY-MM-DD
  grupo_cod   INTEGER NOT NULL,
  monto       REAL    NOT NULL DEFAULT 0, -- neto: facturas menos notas de crédito
  monto_fact  REAL    NOT NULL DEFAULT 0,
  monto_nc    REAL    NOT NULL DEFAULT 0,
  cantidad    REAL    NOT NULL DEFAULT 0,
  docs        INTEGER NOT NULL DEFAULT 0, -- facturas distintas
  PRIMARY KEY (fecha, grupo_cod)
);

CREATE INDEX IF NOT EXISTS idx_vdg_fecha ON ventas_dia_grupo (fecha);

CREATE TABLE IF NOT EXISTS meta (
  clave TEXT PRIMARY KEY,
  valor TEXT
);
`;

export function abrirBaseLocal() {
  if (db) return db;
  mkdirSync(dirname(config.rutaBaseLocal), { recursive: true });
  db = new DatabaseSync(config.rutaBaseLocal);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(ESQUEMA);
  return db;
}

export function leerMeta(clave) {
  const fila = abrirBaseLocal().prepare('SELECT valor FROM meta WHERE clave = ?').get(clave);
  return fila ? fila.valor : null;
}

export function escribirMeta(clave, valor) {
  abrirBaseLocal()
    .prepare('INSERT INTO meta (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor')
    .run(clave, String(valor));
}

export function cerrarBaseLocal() {
  if (db) {
    db.close();
    db = null;
  }
}
