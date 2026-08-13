# FoodieClaude

Sitio de consulta de ventas de **Foodie Market** sobre los datos de SAP Business One:
ventas diarias, mensuales y anuales, con desglose por grupo de artículos.

## Por qué existe un caché local

Consultar SAP en vivo no es viable. La tabla de renglones de factura `INV1` tiene
**11.6 millones de filas** y no hay un índice que sirva para filtrar por fecha, así que
agregar **un solo mes** toma **~142 segundos** — y cada consulta golpearía el servidor
de producción.

El job de sincronización hace ese escaneo una vez y guarda el resultado agregado por
día y grupo en SQLite: **~17,000 filas** en lugar de 11.6 millones. Sobre eso, las
consultas responden en milisegundos y el sitio nunca toca SAP.

```
SAP (solo lectura)  ──sync──>  data/ventas.db  ──>  API  ──>  navegador
  OINV/INV1                    ventas_dia_grupo
  ORIN/RIN1
```

## Alcance: esto corre en la red local, no en la nube

**No se puede desplegar en Vercel, Netlify ni ningún hosting serverless.** No es una
limitación del código: SAP vive en `192.168.2.253`, una IP privada de la red de la
oficina. Ningún servidor en la nube puede alcanzarla. A eso se suma que el caché es un
archivo SQLite en disco, y el filesystem de esas plataformas es de solo lectura y
efímero.

Si en algún momento hace falta acceso desde afuera, las opciones son:

- **Un túnel** (Cloudflare Tunnel) hacia esta misma máquina — no requiere cambios de
  código, pero la máquina tiene que estar encendida.
- **Postgres alojado**: un job local lee SAP y *empuja* los agregados a la nube; el
  sitio hospedado solo lee de ahí. SAP nunca queda expuesto porque la conexión sale
  desde adentro. Son ~17,000 filas, así que cabe de sobra en cualquier plan gratuito.

Lo que no hay que hacer es abrir el puerto 1433 de SAP a internet.

## Instalación

```sh
npm install
cp .env.example .env     # y completar SAP_PASSWORD
```

Requiere **Node 22.5+** (usa el módulo `node:sqlite` integrado, sin compilación nativa).

## Uso

```sh
npm run sync:full   # carga inicial desde ETL_DESDE (por defecto 2024-01-01)
npm run sync        # incremental: solo los días nuevos o corregidos
npm start           # levanta el sitio
```

Con `HOST=0.0.0.0` el sitio queda accesible desde la red local en
`http://<ip-del-servidor>:3000`. En Windows hay que abrir el puerto una vez:

```powershell
New-NetFirewallRule -DisplayName "FoodieClaude (puerto 3000)" -Direction Inbound `
  -Action Allow -Protocol TCP -LocalPort 3000 -Profile Private,Domain
```

### Sincronización automática

Para dejarlo actualizado cada noche, con el Programador de tareas de Windows:

```powershell
$acc = New-ScheduledTaskAction -Execute "node.exe" -Argument "src\etl\sync.js" `
  -WorkingDirectory "D:\Users\Administrator\Documents\Claude\FoodieClaude"
$dis = New-ScheduledTaskTrigger -Daily -At 2am
Register-ScheduledTask -TaskName "FoodieClaude sync" -Action $acc -Trigger $dis
```

El botón **Sincronizar** del sitio hace lo mismo bajo demanda.

## Cómo se calculan las ventas

| Concepto | Origen |
|---|---|
| Venta neta | `SUM(INV1.LineTotal)` − `SUM(RIN1.LineTotal)` |
| Facturado | `OINV` / `INV1` (facturas de deudores) |
| Notas de crédito | `ORIN` / `RIN1` |
| Grupo de artículos | `OITM.ItmsGrpCod` → `OITB.ItmsGrpNam` |
| Documentos cancelados | excluidos (`CANCELED = 'N'`) |

`LineTotal` viene neto de descuentos y **antes de impuestos**. La moneda del sistema es
USD (`OADM.Country = 'PA'`).

La sincronización incremental reprocesa los últimos **7 días** (`ETL_SOLAPAMIENTO`),
porque en SAP se cancelan y editan documentos con fecha retroactiva. Cada tramo se
borra y se reinserta, de modo que un documento anulado desaparece del caché.

Las consultas a SAP corren con `READ UNCOMMITTED` para no bloquear a los usuarios
del ERP.

## API

| Endpoint | Descripción |
|---|---|
| `GET /api/estado` | Rango de datos en el caché y fecha de la última sincronización |
| `GET /api/grupos` | Grupos de artículos con su venta acumulada |
| `GET /api/ventas` | Totales, serie temporal, desglose por grupo y comparativo interanual |
| `GET /api/ventas.csv` | La serie temporal en CSV (con BOM, para Excel) |
| `POST /api/sincronizar` | Dispara una sincronización incremental |

Parámetros de `/api/ventas` y `/api/ventas.csv`:

- `desde`, `hasta` — `YYYY-MM-DD` (obligatorios)
- `granularidad` — `dia` · `mes` · `anio` (por defecto `mes`)
- `grupos` — códigos separados por coma, ej. `101,103`. Omitir = todos

```sh
curl "http://localhost:3000/api/ventas?desde=2026-07-01&hasta=2026-07-31&granularidad=dia&grupos=101"
```

## Validación

Los totales del caché se contrastaron contra una consulta directa a SAP
(julio 2026): facturado `1,861,590.37` y notas de crédito `4,690.09` — **diferencia
de 0.00** en ambos.

## Estructura

```
src/
  config.js         variables de entorno y rutas
  consultas.js      consultas de ventas sobre el caché
  server.js         API REST + archivos estáticos
  db/sap.js         conexión de solo lectura a SAP
  db/local.js       esquema y apertura de SQLite
  etl/sync.js       sincronización SAP -> caché
public/             interfaz (HTML/CSS/JS sin dependencias externas)
data/ventas.db      caché local (no versionado)
```

El frontend no usa ninguna librería externa ni CDN: el sitio funciona en una red sin
salida a internet.
