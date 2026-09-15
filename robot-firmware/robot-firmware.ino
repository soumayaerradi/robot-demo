#include <WiFiS3.h>
#include <Arduino_JSON.h>

// ================================
// WIFI CONFIG
// ================================
const char* ssid = "";
const char* password = "";

// Mac IP on the same hotspot/network
const char* server_host = "172.20.10.3";
const uint16_t server_port = 1337;

// ================================
// HARDWARE PINS
// ================================
const int IN1 = 2;
const int IN2 = 3;
const int IN3 = 4;
const int IN4 = 5;
const int TRIG = 9;
const int ECHO = 10;

// ================================
// CONFIG
// ================================
int currentSpeed = 180;
const int EMERGENCY_DISTANCE = 15;
const unsigned long SENSOR_INTERVAL = 200;
const unsigned long RECONNECT_INTERVAL = 3000;

// Time-based motion calibration (tune on venue floor)
const float MS_PER_DEGREE = 18.0;

const int LEFT_FORWARD = 1;
const int RIGHT_FORWARD = 1;

// ================================
// STATE
// ================================
WiFiClient client;

unsigned long lastSensorRead = 0;
unsigned long lastReconnectAttempt = 0;
bool emergencyStopActive = false;
bool isMoving = false;

String tcpBuffer = "";

enum MotionKind { MOTION_NONE, MOTION_DRIVE, MOTION_TURN };
MotionKind activeMotion = MOTION_NONE;
unsigned long motionStartMs = 0;
unsigned long motionDurationMs = 0;
String pendingEvent = "";

// ================================
// FORWARD DECLARATIONS
// ================================
void stopMotors();
void moveRobot(int leftCommand, int rightCommand);
void sendTelemetry(JSONVar payload);
void sendEvent(const char* eventName);
void sendState();
void cancelMotion();
void startDrive(int speedL, int speedR, unsigned long durationMs);
void startTurn(const char* direction, int angleDeg, int speed);
void updateMotion();
void handleCommand(JSONVar obj);

// ================================
// SETUP
// ================================
void setup() {
  Serial.begin(9600);
  delay(1500);

  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  pinMode(IN3, OUTPUT);
  pinMode(IN4, OUTPUT);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);

  stopMotors();

  Serial.println();
  Serial.println("=== TOBORINO FIRMWARE ===");
  Serial.println("Arduino UNO R4 WiFi");

  connectToWiFi();
  connectToServer();
}

// ================================
// LOOP
// ================================
void loop() {
  maintainWiFi();
  maintainTCP();
  handleIncomingCommands();
  updateMotion();
  sendDistanceTelemetry();
}

// ================================
// WIFI / TCP (unchanged logic)
// ================================
void connectToWiFi() {
  Serial.print("Connecting to WiFi: ");
  Serial.println(ssid);
  WiFi.begin(ssid, password);

  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 15000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("WiFi connected!");
    Serial.print("Arduino IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("WiFi connection failed.");
  }
}

void maintainWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastReconnectAttempt < RECONNECT_INTERVAL) return;
  lastReconnectAttempt = now;
  Serial.println("WiFi disconnected. Reconnecting...");
  WiFi.end();
  connectToWiFi();
}

void connectToServer() {
  if (WiFi.status() != WL_CONNECTED) return;
  Serial.print("Connecting TCP to ");
  Serial.print(server_host);
  Serial.print(":");
  Serial.println(server_port);
  if (client.connect(server_host, server_port)) {
    Serial.println("TCP connected!");
  } else {
    Serial.println("TCP connection failed!");
  }
}

void maintainTCP() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (client.connected()) return;
  unsigned long now = millis();
  if (now - lastReconnectAttempt < RECONNECT_INTERVAL) return;
  lastReconnectAttempt = now;
  Serial.println("TCP disconnected. Reconnecting...");
  client.stop();
  connectToServer();
}

// ================================
// MOTORS
// ================================
void setLeftMotorRaw(int dir, int speed) {
  speed = constrain(speed, 0, 255);
  digitalWrite(IN1, dir > 0 ? HIGH : LOW);
  analogWrite(IN2, dir > 0 ? 255 - speed : speed);
}

void setRightMotorRaw(int dir, int speed) {
  speed = constrain(speed, 0, 255);
  digitalWrite(IN3, dir > 0 ? HIGH : LOW);
  analogWrite(IN4, dir > 0 ? 255 - speed : speed);
}

void moveRobot(int leftCommand, int rightCommand) {
  int leftDir = (leftCommand >= 0) ? 1 : -1;
  int rightDir = (rightCommand >= 0) ? 1 : -1;
  int leftSpeed = abs(leftCommand);
  int rightSpeed = abs(rightCommand);
  leftDir *= LEFT_FORWARD;
  rightDir *= RIGHT_FORWARD;

  if (leftSpeed == 0) {
    digitalWrite(IN1, LOW);
    analogWrite(IN2, 0);
  } else {
    setLeftMotorRaw(leftDir, leftSpeed);
  }

  if (rightSpeed == 0) {
    digitalWrite(IN3, LOW);
    analogWrite(IN4, 0);
  } else {
    setRightMotorRaw(rightDir, rightSpeed);
  }

  isMoving = leftSpeed > 0 || rightSpeed > 0;
}

void stopMotors() {
  digitalWrite(IN1, LOW);
  analogWrite(IN2, 0);
  digitalWrite(IN3, LOW);
  analogWrite(IN4, 0);
  isMoving = false;
}

void cancelMotion() {
  activeMotion = MOTION_NONE;
  motionDurationMs = 0;
  pendingEvent = "";
  stopMotors();
}

void startDrive(int speedL, int speedR, unsigned long durationMs) {
  if (emergencyStopActive && (speedL > 0 || speedR > 0)) {
    Serial.println("Drive blocked: emergency stop active");
    stopMotors();
    return;
  }

  currentSpeed = max(abs(speedL), abs(speedR));
  moveRobot(speedL, speedR);
  activeMotion = MOTION_DRIVE;
  motionStartMs = millis();
  motionDurationMs = durationMs;
  pendingEvent = "move_complete";
  sendState();
}

void startTurn(const char* direction, int angleDeg, int speed) {
  speed = constrain(speed, 50, 255);
  angleDeg = constrain(angleDeg, 1, 360);
  unsigned long durationMs = (unsigned long)(angleDeg * MS_PER_DEGREE);

  int turnSpeed = (int)(speed * 0.75);
  if (strcmp(direction, "left") == 0) {
    moveRobot(-turnSpeed, turnSpeed);
  } else {
    moveRobot(turnSpeed, -turnSpeed);
  }

  activeMotion = MOTION_TURN;
  motionStartMs = millis();
  motionDurationMs = durationMs;
  pendingEvent = "turn_complete";
  sendState();
}

void updateMotion() {
  if (activeMotion == MOTION_NONE) return;

  if (emergencyStopActive) {
    String event = pendingEvent;
    cancelMotion();
    sendEvent("emergency_stop");
    sendState();
    return;
  }

  if (millis() - motionStartMs >= motionDurationMs) {
    String event = pendingEvent;
    cancelMotion();
    if (event.length() > 0) {
      sendEvent(event.c_str());
    }
    sendState();
  }
}

// ================================
// SENSOR / TELEMETRY
// ================================
long getDistance() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  long duration = pulseIn(ECHO, HIGH, 30000);
  if (duration == 0) return -1;
  return duration * 0.034 / 2;
}

void sendTelemetry(JSONVar payload) {
  if (!client.connected()) return;
  String json = JSON.stringify(payload);
  client.println(json);
}

void sendEvent(const char* eventName) {
  JSONVar payload;
  payload["type"] = "event";
  payload["event"] = eventName;
  sendTelemetry(payload);
  Serial.print("Event sent: ");
  Serial.println(eventName);
}

void sendState() {
  JSONVar payload;
  payload["type"] = "state";
  payload["moving"] = isMoving;
  payload["emergencyStop"] = emergencyStopActive;
  sendTelemetry(payload);
}

void sendDistanceTelemetry() {
  if (!client.connected()) return;
  if (millis() - lastSensorRead < SENSOR_INTERVAL) return;
  lastSensorRead = millis();

  long dist = getDistance();

  JSONVar telemetry;
  telemetry["type"] = "distance";
  telemetry["value"] = dist;
  sendTelemetry(telemetry);

  bool wasEmergency = emergencyStopActive;
  if (dist > 0 && dist < EMERGENCY_DISTANCE) {
    if (!emergencyStopActive) {
      emergencyStopActive = true;
      cancelMotion();
      sendEvent("emergency_stop");
      sendState();
    }
  } else {
    emergencyStopActive = false;
  }

  if (wasEmergency != emergencyStopActive) {
    sendState();
  }
}

// ================================
// COMMANDS
// ================================
void handleIncomingCommands() {
  if (!client.connected()) return;

  while (client.available()) {
    char c = client.read();
    tcpBuffer += c;

    if (c == '\n') {
      tcpBuffer.trim();
      if (tcpBuffer.length() > 0) {
        Serial.print("Command received: ");
        Serial.println(tcpBuffer);
        JSONVar obj = JSON.parse(tcpBuffer);
        if (JSON.typeof(obj) != "undefined") {
          handleCommand(obj);
        }
      }
      tcpBuffer = "";
    }
  }
}

void handleCommand(JSONVar obj) {
  if (obj.hasOwnProperty("cmd")) {
    String cmd = (const char*)obj["cmd"];

    if (cmd == "stop") {
      cancelMotion();
      sendState();
      return;
    }

    if (cmd == "ping") {
      JSONVar pong;
      pong["type"] = "pong";
      sendTelemetry(pong);
      return;
    }

    if (cmd == "drive") {
      int sL = (int)obj["speedL"];
      int sR = (int)obj["speedR"];
      unsigned long durationMs = obj.hasOwnProperty("durationMs")
        ? (unsigned long)(double)obj["durationMs"]
        : 1000;
      startDrive(sL, sR, durationMs);
      return;
    }

    if (cmd == "turn") {
      const char* direction = obj.hasOwnProperty("direction")
        ? (const char*)obj["direction"]
        : "right";
      int angleDeg = obj.hasOwnProperty("angleDeg") ? (int)obj["angleDeg"] : 30;
      int speed = obj.hasOwnProperty("speed") ? (int)obj["speed"] : currentSpeed;
      startTurn(direction, angleDeg, speed);
      return;
    }
  }

  // Legacy manual control: { speedL, speedR }
  if (obj.hasOwnProperty("speedL") && obj.hasOwnProperty("speedR")) {
    cancelMotion();
    int sL = (int)obj["speedL"];
    int sR = (int)obj["speedR"];
    currentSpeed = max(abs(sL), abs(sR));

    if (emergencyStopActive && (sL > 0 || sR > 0)) {
      stopMotors();
    } else {
      moveRobot(sL, sR);
    }
    sendState();
  }
}
