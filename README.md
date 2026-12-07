# ESP32 Wireless Fan Vibration & RPM Monitor

A real-time, wireless predictive maintenance and vibration monitoring system built with an **ESP32**, **MPU6050 accelerometer**, **native ESP-IDF (v5.5)**, **Cloud MQTT**, and a single-file **live web dashboard**.

**Live Dashboard:** `https://your-username.github.io/fan-monitor/`

---

## Features

* **High-Speed Vibration Sampling:** Samples Z-axis acceleration at an exact **500 Hz** over **400 kHz I2C** using `esp_timer`.
* **On-Device DSP (FFT & RMS):** Removes gravity (DC offset), computes live **RMS vibration (`g`)**, applies a Hann window, and runs a **256-point Radix-2 FFT** directly on the ESP32.
* **Noise Gating & Blade-Pass RPM:**
  * **0.015 g Noise Gate:** Reports `IDLE (0 RPM)` when the fan stops, preventing false high-frequency noise spikes.
  * **10 Hz High-Pass Cutoff:** Ignores slow frame or cable movement.
  * **7-Blade RPM Conversion:** Automatically divides dominant blade-pass frequencies above `100 Hz` by 7 to compute true rotor RPM.
* **Wireless Cloud MQTT:** Publishes lightweight JSON telemetry over 2.4 GHz Wi-Fi using native `esp_mqtt_client` with Last Will and Testament (LWT) online/offline detection.
* **Minimalist Web Dashboard:** Connects automatically over Secure WebSockets (`wss://`), plots live vibration/RPM trends, triggers high-vibration/abnormal-speed warnings, and tucks broker/topic settings behind a top-right gear icon.

---

## System Architecture

```text
[MPU6050 (I2C 400kHz)] ──► [ESP32 (500Hz FFT + RMS)]
                                    │
                        MQTT TCP (Port 1883)
                                    ▼
                        [MQTT Broker: broker.emqx.io]
                                    │
                    MQTT over Secure WebSockets (Port 8084)
                                    ▼
                 [Web Dashboard (index.html on GitHub Pages)]
```

---

## Hardware Wiring

Mount the MPU6050 flat on the stationary **back center hub** of the cooling fan (place electrical tape between the sensor and any exposed hub PCB solder pads to prevent shorts).

| MPU6050 Pin | ESP32 Pin |
| :--- | :--- |
| `VCC` | `3V3` |
| `GND` | `GND` |
| `SDA` | `GPIO 21` |
| `SCL` | `GPIO 22` |

---

## MQTT Topics & Payload Format

* **Broker (ESP32):** `mqtt://broker.emqx.io:1883`
* **Broker (Dashboard):** `wss://broker.emqx.io:8084/mqtt`
* **Telemetry Topic:** `esp32/fan1/telemetry`
* **Status Topic (LWT):** `esp32/fan1/status` (`online` / `offline`)

**Sample JSON Payload:**
```json
{
  "rms_g": 0.0224,
  "freq_hz": 240.23,
  "rpm": 2059,
  "status": "OK"
}
```

---

## Quick Start

### 1. Firmware (ESP-IDF 5.5)
1. Update `WIFI_SSID` and `WIFI_PASS` (must be a **2.4 GHz** network with internet access) in `main/hello_world_main.c`.
2. Ensure `main/CMakeLists.txt` includes:
   ```cmake
   PRIV_REQUIRES spi_flash driver esp_timer nvs_flash esp_wifi esp_event esp_netif mqtt
   ```
3. Build, flash, and monitor:
   ```bash
   idf.py -p COM16 flash monitor
   ```

### 2. Web Dashboard
* Open `index.html` directly in any browser or visit your **GitHub Pages** URL.
* To switch to a custom topic or a private/self-hosted MQTT broker later, click the **Settings (⚙️)** icon in the top-right corner of the dashboard and update the broker URL and topic name.

---

## Tech Stack

* **Firmware:** C, ESP-IDF v5.5, `esp_timer`, `driver/i2c`, `esp_wifi`, `esp_mqtt_client`
* **Frontend:** Single-file HTML, CSS, JavaScript, `MQTT.js`, `Chart.js`
* **Hosting:** GitHub Pages (HTTPS)

