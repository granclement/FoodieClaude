import 'dotenv/config';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const raizProyecto = join(dirname(fileURLToPath(import.meta.url)), '..');

function requerido(clave) {
  const valor = process.env[clave];
  if (!valor) throw new Error(`Falta la variable ${clave} en el archivo .env`);
  return valor;
}

export const config = {
  sap: {
    server: requerido('SAP_HOST'),
    port: Number(process.env.SAP_PORT || 1433),
    database: requerido('SAP_DB'),
    user: requerido('SAP_USER'),
    password: requerido('SAP_PASSWORD'),
  },
  web: {
    puerto: Number(process.env.PORT || 3000),
    host: process.env.HOST || '0.0.0.0',
  },
  etl: {
    desde: process.env.ETL_DESDE || '2024-01-01',
    // Al sincronizar de forma incremental se reprocesan los últimos N días, porque
    // en SAP se cancelan y editan documentos con fecha retroactiva.
    diasSolapamiento: Number(process.env.ETL_SOLAPAMIENTO || 7),
  },
  rutaBaseLocal: join(raizProyecto, 'data', 'ventas.db'),
};
