# Notas para Claude Code

Consulta de ventas de Foodie Market sobre SAP Business One. Ver `README.md` para
instalación, API y reglas de negocio.

## Restricciones que no son negociables

**El login de SAP es solo lectura.** El usuario `claude` es `db_datareader` en
`FoodieMarket`: no intentes crear tablas, índices, vistas ni procedimientos en SAP.
Cualquier estructura nueva va en el SQLite local.

**Nunca consultes SAP desde una petición web.** Agregar un mes desde `INV1`
(11.6 millones de renglones) toma ~142 segundos. Todo lo que sirva el sitio sale de
`data/ventas.db`. La única ruta que habla con SAP es `POST /api/sincronizar`.

**Toda consulta pesada a SAP va con `READ UNCOMMITTED`.** Es un ERP en producción con
usuarios trabajando.

**Esto no va a hosting serverless.** Ya se intentó desplegar en Vercel y falló, y no
por configuración: SAP está en una IP privada (`192.168.2.253`) que ninguna máquina en
la nube alcanza, y el caché es un archivo SQLite sobre un filesystem que allá es de
solo lectura. Si te piden acceso remoto, ver la sección "Alcance" del README — la salida
es un túnel o empujar los agregados a un Postgres alojado, no mover la app.

## Datos del entorno

- SAP: `192.168.2.253:1433`, base `FoodieMarket`, SQL Server 2016 Standard
- La empresa opera en Panamá (`OADM.Country = 'PA'`), moneda USD
- Sin sucursales: `OBPL` está vacía, así que no hay dimensión de tienda
- 19 grupos de artículos, ~24,000 artículos, facturas desde octubre 2020
- El caché arranca en 2024-01-01 (`ETL_DESDE`), no en 2020, por costo de carga

## Convenciones

- ES modules (`"type": "module"`), Node 22.5+ por `node:sqlite`
- Código y comentarios en español, igual que la interfaz
- Sin librerías de frontend: el sitio corre en red local sin salida a internet
- Las credenciales viven en `.env`, que está en `.gitignore`

## Al tocar el ETL

Si cambiás cómo se calculan los montos, revalidá contra SAP antes de dar por bueno el
resultado — compará un mes del caché contra un `SUM(LineTotal)` directo. Un error acá
no se nota en la interfaz, solo da cifras equivocadas.

Al cambiar el esquema de `ventas_dia_grupo` hay que correr `npm run sync:full`; el
incremental solo reprocesa los últimos días.
