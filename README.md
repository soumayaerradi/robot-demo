# Robot Demo (RxJS + Resource API)

Demo completa per due demo:

- Demo 1: `RxJS + WebSocket` (stream realtime)
- Demo 2: `Resource API + HTTP` (stato async Angular-native)

## 1) Avvio bridge server

```bash
cd robot-bridge
npm install
npm start
```

Porte usate:

- WebSocket browser: `8080`
- TCP Arduino: `1337`
- HTTP API: `3000`

## 2) Avvio dashboard Angular

```bash
cd robot-dashboard
npm install
npm start
```

Apri `http://localhost:4200`.

## Payload attesi

- Telemetria distanza da Arduino (consigliato):

```json
{ "type": "distance", "value": 42 }
```

- Comando motori inviato da UI:

```json
{ "speedL": 200, "speedR": 200 }
```
