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
// Left motor
const int IN1 = 2;
const int IN2 = 3;  // PWM

// Right motor
const int IN3 = 4;
const int IN4 = 5;  // PWM

// HC-SR04 ultrasonic sensor
const int TRIG = 9;
const int ECHO = 10;

// ================================
// CONFIG
// ================================
int currentSpeed = 180;
const int EMERGENCY_DISTANCE = 15;
const unsigned long SENSOR_INTERVAL = 200;
const unsigned long RECONNECT_INTERVAL = 3000;

// If one side spins backward, only change these:
const int LEFT_FORWARD = 1;
const int RIGHT_FORWARD = 1;

// ================================
// STATE
// ================================
WiFiClient client;

unsigned long lastSensorRead = 0;
unsigned long lastReconnectAttempt = 0;
bool emergencyStopActive = false;

String tcpBuffer = "";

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
  Serial.println("=== ROBOT WIFI + TCP TEST ===");
  Serial.println("Arduino UNO R4 WiFi");
  Serial.println();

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
  sendDistanceTelemetry();
}

// ================================
// WIFI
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
    Serial.print("RSSI: ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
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

// ================================
// TCP
// ================================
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

  Serial.print("MOVE | L=");
  Serial.print(leftCommand);
  Serial.print(" R=");
  Serial.println(rightCommand);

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
}

void stopMotors() {
  Serial.println("STOP");
  digitalWrite(IN1, LOW);
  analogWrite(IN2, 0);

  digitalWrite(IN3, LOW);
  analogWrite(IN4, 0);
}

// ================================
// SENSOR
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

// ================================
// COMMANDS FROM NODE
// Expects JSON lines terminated by '\n'
// Example: {"speedL":200,"speedR":200}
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

        if (JSON.typeof(obj) == "undefined") {
          Serial.println("Invalid JSON");
        } else if (obj.hasOwnProperty("speedL") && obj.hasOwnProperty("speedR")) {
          int sL = (int)obj["speedL"];
          int sR = (int)obj["speedR"];

          currentSpeed = max(abs(sL), abs(sR));

          if (emergencyStopActive && (sL > 0 || sR > 0)) {
            Serial.println("Forward command blocked: emergency stop active");
            stopMotors();
          } else {
            moveRobot(sL, sR);
          }
        } else {
          Serial.println("JSON without speedL/speedR");
        }
      }

      tcpBuffer = "";
    }
  }
}

// ================================
// TELEMETRY TO NODE
// Sends a JSON line terminated by '\n'
// Example: {"type":"distance","value":23}
// ================================
void sendDistanceTelemetry() {
  if (!client.connected()) return;
  if (millis() - lastSensorRead < SENSOR_INTERVAL) return;

  lastSensorRead = millis();

  long dist = getDistance();

  Serial.print("Distance: ");
  if (dist < 0) {
    Serial.println("no valid reading");
  } else {
    Serial.print(dist);
    Serial.println(" cm");
  }

  JSONVar telemetry;
  telemetry["type"] = "distance";
  telemetry["value"] = dist;

  String json = JSON.stringify(telemetry);
  client.println(json);

  Serial.print("Telemetry sent: ");
  Serial.println(json);

  if (dist > 0 && dist < EMERGENCY_DISTANCE) {
    if (!emergencyStopActive) {
      Serial.println("!!! EMERGENCY STOP !!!");
      stopMotors();
      emergencyStopActive = true;
    }
  } else {
    if (emergencyStopActive) {
      Serial.println("Emergency stop deactivated");
    }
    emergencyStopActive = false;
  }
}
