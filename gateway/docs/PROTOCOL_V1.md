# Especificación del Protocolo App ⇄ Gateway (`v1`)

Transporte: WebSocket JSON UTF-8 (`wss://` obligatorio fuera de `localhost`). Todos los mensajes incluyen `"v": "v1"` y un tipo `"type"`.

## Mensajes Cliente → Pasarela

| `type` | Campos | Propósito |
|---|---|---|
| `hello` | `id`, `token` | Autenticación de sesión (token solo en memoria del cliente). |
| `list` | `id`, `scope` (`wells` \| `wellbores` \| `objects` \| `design` \| `wits0Map` \| `mnemonics`), `uidWell?`, `uidWellbore?`, `objectType?` | Descubrimiento read-only WITSML o mapas. |
| `subscribe` | `id`, `source` (`witsml` \| `wits0`), `uidWell?`, `uidWellbore?`, `uidLog?`, `startIndex?`, `curves?` | Suscripción a flujo creciente o WITS0. |
| `unsubscribe` | `id`, `subId` | Detiene la entrega para ese `subId`. |
| `resume` | `id`, `lastSeq` | Reenvía mensajes perdidos del ring buffer (`seq > lastSeq`). |
| `ping` | `id`, `clientTs` | Estimación de latencia y desfase de reloj (`serverTs - clientTs`). |

## Mensajes Pasarela → Cliente

| `type` | Campos | Propósito |
|---|---|---|
| `caps` | `seq`, `readOnly`, `sources`, `batchFlushMs`, `batchMaxRows`, `heartbeatMs`, `ringBufferSize` | Capacidades tras `hello` válido. |
| `items` | `id`, `scope`, `items` | Resultado de `list`. |
| `header` | `subId`, `source`, `header` / `map` | Metadatos de log o mapa WITS0 antes del streaming. |
| `data` | `seq`, `serverTs`, `source`, `subId`, `rows[]` | Lote de muestras (≤ 250 ms o ≤ 500 filas). |
| `status` | `seq`, `state`, `reason?`, `decimatedRows?`, `replayedCount?` | Estado de suscripción, backpressure o `RESUMED`/`GAP_WARNING`. |
| `event` | `seq`, `source`, `level`, `code`, `message` | Alertas técnicas (trama corrupta, reindexación, error de polling). |
| `hb` | `seq`, `serverTs`, `clientTs?` | Heartbeat cada 10 s para monitoreo de salud y reloj. |
| `error` | `id?`, `code`, `message` | Error estructurado sin fuga de credenciales. |

## Nota de unidades (`daN → klb`)

En el conversor de `app.html` (`CONFIG.UNITS_MAP`), `1 daN = 10 N = 0.002248089138 klb` (`1 N = 0.0002248089138 klb`, `1 kdaN = 2.248089138 klb`, `1 kN = 0.2248089138 klb`). Verifique siempre el factor del proveedor (`daN` vs `N` vs `kdaN`) en el Editor de Mapeo antes de conectar un taladro real.
