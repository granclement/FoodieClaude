import sql from 'mssql';
import { config } from '../config.js';

let poolPromesa = null;

/**
 * Conexión de solo lectura al SAP Business One.
 * El login `claude` es db_datareader: cualquier escritura fallará por diseño.
 */
export function conectarSap() {
  if (!poolPromesa) {
    poolPromesa = new sql.ConnectionPool({
      ...config.sap,
      options: {
        encrypt: false,
        trustServerCertificate: true,
        // SQL Server 2016 puede negociar TLS antiguo; Node 24 lo rechaza por defecto.
        cryptoCredentialsDetails: { minVersion: 'TLSv1' },
      },
      pool: { max: 4, min: 0, idleTimeoutMillis: 30000 },
      requestTimeout: 30 * 60 * 1000, // los escaneos de INV1 tardan minutos
      connectionTimeout: 30 * 1000,
    }).connect();
  }
  return poolPromesa;
}

export async function cerrarSap() {
  if (poolPromesa) {
    const pool = await poolPromesa;
    await pool.close();
    poolPromesa = null;
  }
}

export { sql };
