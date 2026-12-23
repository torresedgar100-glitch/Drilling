# Drilling ROPlog C.A. — Pasarela RT (WITSML / WITS0 → WebSocket v1)

Pasarela de **solo lectura por defecto** en Node.js ≥ 18 que conecta `app.html` con:
1. **WITSML Store API SOAP** (`1.4.1.1` preferido, `1.3.1.1` fallback) mediante polling incremental de objetos crecientes.
2. **WITS Level 0 (ASCII `&&...!!`)** por TCP cliente, TCP servidor o puerto serie opcional (`serialport`).

> **Nota operacional**: Esta herramienta es únicamente de monitoreo y análisis. No ejecuta `WMLS_AddToStore`, `WMLS_UpdateInStore` ni `WMLS_DeleteFromStore`, y no envía comandos al taladro.

## Instalación y arranque

```bash
cd gateway
npm install
cp config.example.json config.json
```

Configure credenciales únicamente mediante variables de entorno (nunca en `app.html` ni en git):

```bash
export GATEWAY_AUTH_TOKEN="<token-de-sesion-largo-y-aleatorio>"
export WITSML_USERNAME="<usuario-solo-lectura>"
export WITSML_PASSWORD="<clave-solo-lectura>"
npm start
```

## Pruebas automatizadas y mocks locales

```bash
npm test             # T2, T3a, T3b, T4, T5 y ráfaga T9
npm run mock:witsml  # Servidor SOAP mock en http://127.0.0.1:14080/witsml/store
npm run mock:wits0   # Emisor TCP mock en 127.0.0.1:14001
```

## Despliegue con TLS/WSS

Fuera de `localhost`, habilite TLS en `config.json`:

```json
"tls": {
  "enabled": true,
  "certPath": "/etc/roplog/tls/fullchain.pem",
  "keyPath": "/etc/roplog/tls/privkey.pem",
  "caPath": "/etc/roplog/tls/ca.pem",
  "requireClientCert": false
}
```

Alternativamente, ejecute detrás de un proxy inverso corporativo (NGINX/Caddy) que termine TLS/WSS y valide la lista de orígenes (`originAllowlist`).

## Diagnóstico y `/health`

- `GET /health` o `GET /metrics` retorna JSON sin secretos con `status`, `protocolVersion`, `readOnly`, `seq`, `witsmlVersion`, `wits0Enabled` y métricas (`rowsStreamed`, `decimatedRows`, `reconnects`, `wsActive`).
- **Error `403 Origin not allowed`**: añada el origen exacto de `app.html` en `server.originAllowlist`.
- **Error `UNAUTHORIZED`**: verifique que el token ingresado en memoria en `app.html` coincida con `GATEWAY_AUTH_TOKEN` (o con el token efímero impreso al arrancar).
- **WITS0 sin datos**: confirme modo (`tcp-client` vs `tcp-server`), puerto firewall y mapa `wits0-map.default.json`.
- **ETP / WITSML 2.0**: previsto como fase futura opcional sobre transporte binario Avro/WebSocket.
