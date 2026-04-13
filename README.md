# Robot Demo (RxJS + WebSocket)

Real-time IoT demo using Angular + RxJS + WebSocket to control a micro-robot.

## Project Structure

- `robot-dashboard`: Angular UI for real-time control and telemetry
- `robot-bridge`: Node.js bridge (`WebSocket <-> TCP`) between browser and robot
- `robot-firmware`: Arduino UNO R4 WiFi firmware

## 1) Start bridge server

```bash
cd robot-bridge
npm install
npm start
```

Ports in use:

- Browser WebSocket: `8080`
- Arduino TCP: `1337`
- HTTP API: `3000`

## 2) Start Angular dashboard

```bash
cd robot-dashboard
npm install
npm start
```

Open `http://localhost:4200`.

## 3) Upload firmware

Open `robot-firmware/robot-firmware.ino` in the Arduino IDE, set:

- `ssid`
- `password`
- `server_host` (your machine IP on the same network as the board)

Then upload to **Arduino UNO R4 WiFi**.

## Expected Payloads

- Distance telemetry from Arduino:

```json
{ "type": "distance", "value": 42 }
```

- Motor command sent from UI:

```json
{ "speedL": 200, "speedR": 200 }
```

## Talks & Slides

- **09/04/26 - jsday 2026**  
  *RxJS in the real world: State Management for a self-driving micro-car*  
  Bologna, Italy  
  Slides: [Download](https://drive.google.com/file/d/17O-XjKAlkdN8YwUQzfBljluaXuNYBGcD/view?usp=sharing)

- **31/03/26 - Codemotion Roma 2026**  
  *From browser to motors: real-time IoT with Angular*  
  Rome, Italy  
  Slides: [Download](https://drive.google.com/file/d/1fBsXioHCBRY6b8gZhNWRkiHqGCTfbz10/view?usp=sharing)

- **30/03/26 - Webday 2026**  
  *Quando il codice prende vita: Controllare un micro-robot con JavaScript*  
  Milan, Italy  
  Slides: [Download](https://drive.google.com/file/d/1SfRdcGfLZKYYbCILZd4KJGUHNeMqXEVA/view?usp=sharing)
