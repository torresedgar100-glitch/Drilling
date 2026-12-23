# Checklist de Seguridad (Pasarela y `app.html`)

- [x] **Solo lectura por defecto**: `allowWriteOperations: false`; llamadas `WMLS_AddToStore`/`UpdateInStore`/`DeleteFromStore` bloqueadas en código.
- [x] **Sin credenciales en `app.html` ni `localStorage`**: el token de sesión vive solo en memoria JS y se introduce en tiempo de ejecución.
- [x] **Credenciales WITSML en variables de entorno**: referenciadas por `usernameEnvVar`/`passwordEnvVar`/`bearerTokenEnvVar`.
- [x] **WSS/TLS obligatorio fuera de `localhost`**: `app.html` exige `wss://` para hosts no locales; advertencia explícita si se usa `ws://` en localhost.
- [x] **Lista blanca de orígenes (`originAllowlist`)** y límites de conexiones, payload y tasa (`maxRequestsPerSec`).
- [x] **Protección XML**: rechazo de `<!DOCTYPE` / `<!ENTITY` (XXE/billion laughs) y límite de tamaño.
- [x] **Guarda SSRF**: validación de esquema (`http:`/`https:`), `witsmlHostAllowlist` y bloqueo de loopback/metadata salvo bandera explícita de prueba.
- [x] **Redacción de secretos en logs JSON**: `password`, `token`, `authorization`, `cookie`, `secret` y headers `Bearer`/`Basic`.
- [x] **Escape de cadenas externas** (`escapeHtml`) en `app.html` para nombres de pozo, mnemónicos, mensajes y errores.
- [x] **Aislamiento de datos**: los pozos en vivo (`REAL`) nunca se mezclan con pozos `DEMO · SINTÉTICO`; `SIM` y `Modo Práctica` se deshabilitan en pozos reales.
- [x] **Sin `eval` ni `new Function`** en parser WITS0, Web Worker ni cliente.
- [ ] **Pendiente en despliegue real**: rotar `GATEWAY_AUTH_TOKEN`, instalar certificado TLS corporativo y ejecutar auditoría `npm audit` tras instalar paquetes en el entorno destino.
