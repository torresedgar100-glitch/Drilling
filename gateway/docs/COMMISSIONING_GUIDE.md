# Guía de Puesta en Marcha en Taladro (Commissioning)

1. **Verificación de solo lectura**: Confirme con IT/proveedor del taladro que el usuario WITSML asignado carece de permisos `AddToStore` / `UpdateInStore` / `DeleteFromStore`.
2. **Red y TLS**: Despliegue la pasarela en la DMZ/VLAN de monitoreo. Active TLS (`wss://`) y restrinja `server.originAllowlist` y `security.witsmlHostAllowlist`.
3. **Prueba con simulador/loopback**: Valide con `npm test` y el mock antes de apuntar al store o puerto serie/TCP real.
4. **Mapeo y unidades**:
   - Verifique cada código RRII (WITS0) o mnemónico WITSML (`logCurveInfo.unit`).
   - Confirme explícitamente si la unidad de fuerza está en `klb`, `lbf`, `kN`, `daN` o `kdaN`.
   - En `app.html`, cualquier unidad no reconocida se marca como `"unidad no verificada"` y **no** se convierte automáticamente.
5. **Sincronización horaria**: Configure NTP en la pasarela y en el servidor del taladro; verifique el desfase mostrado en `app.html` (`Δ reloj`).
6. **Validación paralela (shadow check)**: Compare durante ≥ 30 min MD, TVD, ROP, WOB, Torque, SPP, Flow In, MW, ECD y Gas Total contra la consola oficial del taladro/mud logging.
7. **Contingencia**: Ante pérdida de enlace o datos obsoletos, la **Regla 13** cambia a `ÁMBAR/ROJO`. Nunca tome decisiones de control de pozo basándose únicamente en esta pantalla.
