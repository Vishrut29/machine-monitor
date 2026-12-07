const STORAGE_KEY = 'machine_monitor_cfg_290107';

const DEFAULT_CONFIG = {
  brokerUrl: 'wss://broker.emqx.io:8084/mqtt',
  telemetryTopic: 'machine290107/telemetry',
  statusTopic: 'machine290107/status',
  warnRms: 0.035,
  critRms: 0.045,
  minRpm: 800,
  maxRpm: 3500,
  watchdogMs: 5000
};

function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { ...DEFAULT_CONFIG, ...saved };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

let config = loadConfig();
let mqttClient = null;
let watchdogTimer = null;
let hasReceivedLivePacket = false;
let soundEnabled = false;
let audioCtx = null;
let lastBeepAt = 0;
let healthyBaseline = [];

// DOM Elements
const statusPill = document.getElementById('statusPill');
const statusText = document.getElementById('statusText');
const alertBanner = document.getElementById('alertBanner');
const alertTitle = document.getElementById('alertTitle');
const alertMsg = document.getElementById('alertMsg');
const valRpm = document.getElementById('valRpm');
const valRms = document.getElementById('valRms');
const valFreq = document.getElementById('valFreq');
const fanStateTag = document.getElementById('fanStateTag');
const vibStateTag = document.getElementById('vibStateTag');
const lastSeen = document.getElementById('lastSeen');
const soundBtn = document.getElementById('soundBtn');

// Chart Setup
const MAX_POINTS = 40;
const ctx = document.getElementById('liveChart').getContext('2d');
const liveChart = new Chart(ctx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [
      {
        label: 'Vibration (g)',
        data: [],
        borderColor: '#3b82f6',
        backgroundColor: 'rgba(59, 130, 246, 0.12)',
        fill: true,
        tension: 0.3,
        pointRadius: 0,
        borderWidth: 2,
        yAxisID: 'yRms'
      },
      {
        label: 'Fan RPM',
        data: [],
        borderColor: '#22c55e',
        borderDash: [4, 4],
        fill: false,
        tension: 0.3,
        pointRadius: 0,
        borderWidth: 2,
        yAxisID: 'yRpm'
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { labels: { color: '#9ca3af', boxWidth: 12 } }
    },
    scales: {
      x: {
        ticks: { color: '#6b7280', maxTicksLimit: 6 },
        grid: { color: 'rgba(255,255,255,0.04)' }
      },
      yRms: {
        type: 'linear',
        position: 'left',
        beginAtZero: true,
        suggestedMax: 0.08,
        ticks: { color: '#93c5fd' },
        grid: { color: 'rgba(255,255,255,0.06)' },
        title: { display: true, text: 'RMS (g)', color: '#93c5fd' }
      },
      yRpm: {
        type: 'linear',
        position: 'right',
        beginAtZero: true,
        suggestedMax: 3000,
        ticks: { color: '#86efac' },
        grid: { drawOnChartArea: false },
        title: { display: true, text: 'RPM', color: '#86efac' }
      }
    }
  }
});

function setStatus(state, label) {
  statusPill.className = 'status-pill ' + state;
  statusText.textContent = label;
}

function playBeep(isCritical) {
  if (!soundEnabled) return;
  const now = Date.now();
  if (now - lastBeepAt < 3000) return;
  lastBeepAt = now;

  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = isCritical ? 'sawtooth' : 'sine';
    osc.frequency.value = isCritical ? 880 : 620;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.35);
  } catch {}
}

function showAlert(level, title, message) {
  alertBanner.className = 'alert-banner show ' + level;
  alertTitle.textContent = title;
  alertMsg.textContent = message;
  playBeep(level === 'critical');
}

function clearAlert() {
  alertBanner.className = 'alert-banner';
}

function resetWatchdog() {
  clearTimeout(watchdogTimer);
  watchdogTimer = setTimeout(() => {
    if (hasReceivedLivePacket) {
      setStatus('offline', 'ESP32 Offline');
      fanStateTag.className = 'state-tag crit';
      fanStateTag.textContent = 'SIGNAL LOST';
      showAlert('critical', 'ESP32 Signal Lost', 'No telemetry received for over 5 seconds.');
    }
  }, config.watchdogMs);
}

function evaluateAnomalies(rms, rpm, status) {
  const upperStatus = String(status).toUpperCase();

  // STATE 0: STOPPED / IDLE
  if (upperStatus === 'STOPPED' || upperStatus === 'IDLE') {
    clearAlert();
    vibStateTag.className = 'state-tag';
    vibStateTag.textContent = 'STOPPED';
    return;
  }

  // STATE 2: FAULT / IMBALANCE
  if (upperStatus.includes('FAULT') || rms >= config.critRms) {
    vibStateTag.className = 'state-tag crit';
    vibStateTag.textContent = 'IMBALANCE';
    showAlert('critical', 'Fault: Rotor Imbalance Detected', `RMS reached ${rms.toFixed(4)} g (limit: ${config.critRms} g).`);
    return;
  }

  const avgBase = healthyBaseline.length >= 6
    ? healthyBaseline.reduce((a, b) => a + b, 0) / healthyBaseline.length
    : null;

  if (avgBase && rms > 0.030 && rms > avgBase * 2.2) {
    vibStateTag.className = 'state-tag crit';
    vibStateTag.textContent = 'SPIKE';
    showAlert('critical', 'Sudden Vibration Spike', `Vibration jumped to ${rms.toFixed(4)} g vs ${avgBase.toFixed(4)} g baseline.`);
    return;
  }

  if (rms >= config.warnRms) {
    vibStateTag.className = 'state-tag warn';
    vibStateTag.textContent = 'ELEVATED';
    showAlert('warning', 'High Vibration Warning', `RMS is ${rms.toFixed(4)} g (warning level: ${config.warnRms} g).`);
    return;
  }

  if (rpm > 0 && (rpm < config.minRpm || rpm > config.maxRpm)) {
    vibStateTag.className = 'state-tag warn';
    vibStateTag.textContent = 'SPEED FAULT';
    showAlert('warning', 'Abnormal Fan Speed', `RPM is ${Math.round(rpm)} (normal range: ${config.minRpm}–${config.maxRpm}).`);
    return;
  }

  // STATE 1: HEALTHY
  clearAlert();
  vibStateTag.className = 'state-tag ok';
  vibStateTag.textContent = 'HEALTHY';
  healthyBaseline.push(rms);
  if (healthyBaseline.length > 10) healthyBaseline.shift();
}

function handleTelemetry(data) {
  const rms = Number(data.rms ?? data.rms_g) || 0;
  const freq = Number(data.freq ?? data.freq_hz) || 0;
  const rpm = Number(data.rpm) || 0;
  const status = data.status || (rms >= 0.015 ? 'HEALTHY' : 'STOPPED');
  const upperStatus = String(status).toUpperCase();

  hasReceivedLivePacket = true;
  setStatus('online', 'ESP32 Online');
  resetWatchdog();

  valRpm.textContent = Math.round(rpm);
  valRms.textContent = rms.toFixed(4);
  valFreq.textContent = freq.toFixed(2);

  if (upperStatus.includes('FAULT')) {
    fanStateTag.className = 'state-tag crit';
    fanStateTag.textContent = 'FAULT';
  } else if (upperStatus === 'HEALTHY' || upperStatus === 'OK') {
    fanStateTag.className = 'state-tag ok';
    fanStateTag.textContent = 'RUNNING';
  } else {
    fanStateTag.className = 'state-tag';
    fanStateTag.textContent = 'STOPPED';
  }

  const timeLabel = new Date().toLocaleTimeString([], { hour12: false });
  lastSeen.textContent = 'Updated ' + timeLabel;

  evaluateAnomalies(rms, rpm, status);

  liveChart.data.labels.push(timeLabel);
  liveChart.data.datasets[0].data.push(rms);
  liveChart.data.datasets[1].data.push(rpm);

  if (liveChart.data.labels.length > MAX_POINTS) {
    liveChart.data.labels.shift();
    liveChart.data.datasets[0].data.shift();
    liveChart.data.datasets[1].data.shift();
  }
  liveChart.update('none');
}

function connectMqtt() {
  if (mqttClient) {
    mqttClient.end(true);
    mqttClient = null;
  }
  clearTimeout(watchdogTimer);
  hasReceivedLivePacket = false;
  healthyBaseline = [];
  setStatus('waiting', 'Connecting...');

  mqttClient = mqtt.connect(config.brokerUrl, {
    clean: true,
    connectTimeout: 5000,
    reconnectPeriod: 3000
  });

  mqttClient.on('connect', () => {
    setStatus('waiting', 'Waiting for ESP32');
    mqttClient.subscribe([config.telemetryTopic, config.statusTopic]);
  });

  mqttClient.on('reconnect', () => {
    setStatus('waiting', 'Reconnecting...');
  });

  mqttClient.on('offline', () => {
    setStatus('offline', 'Broker Offline');
  });

  mqttClient.on('message', (topic, payload, packet) => {
    if (packet && packet.retain) return;
    const msg = payload.toString().trim();

    if (topic === config.statusTopic) {
      if (msg.toLowerCase() === 'offline') {
        clearTimeout(watchdogTimer);
        setStatus('offline', 'ESP32 Offline');
        fanStateTag.className = 'state-tag crit';
        fanStateTag.textContent = 'OFFLINE';
        showAlert('critical', 'ESP32 Disconnected', 'Device reported offline via Last Will.');
      }
      return;
    }

    if (topic === config.telemetryTopic) {
      try {
        handleTelemetry(JSON.parse(msg));
      } catch {}
    }
  });
}

// Controls
document.getElementById('dismissAlert').onclick = clearAlert;

soundBtn.onclick = () => {
  soundEnabled = !soundEnabled;
  soundBtn.textContent = soundEnabled ? '🔔' : '🔇';
  soundBtn.classList.toggle('active', soundEnabled);
  if (soundEnabled && !audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
};

const modal = document.getElementById('settingsModal');
document.getElementById('settingsBtn').onclick = () => {
  document.getElementById('cfgBroker').value = config.brokerUrl;
  document.getElementById('cfgTelemetry').value = config.telemetryTopic;
  document.getElementById('cfgStatus').value = config.statusTopic;
  document.getElementById('cfgWarnRms').value = config.warnRms;
  document.getElementById('cfgCritRms').value = config.critRms;
  modal.classList.add('open');
};

document.getElementById('closeCfg').onclick = () => modal.classList.remove('open');

document.getElementById('saveCfg').onclick = () => {
  config = {
    ...config,
    brokerUrl: document.getElementById('cfgBroker').value.trim() || DEFAULT_CONFIG.brokerUrl,
    telemetryTopic: document.getElementById('cfgTelemetry').value.trim() || DEFAULT_CONFIG.telemetryTopic,
    statusTopic: document.getElementById('cfgStatus').value.trim() || DEFAULT_CONFIG.statusTopic,
    warnRms: parseFloat(document.getElementById('cfgWarnRms').value) || DEFAULT_CONFIG.warnRms,
    critRms: parseFloat(document.getElementById('cfgCritRms').value) || DEFAULT_CONFIG.critRms
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  modal.classList.remove('open');
  connectMqtt();
};

document.getElementById('resetCfg').onclick = () => {
  localStorage.removeItem(STORAGE_KEY);
  config = { ...DEFAULT_CONFIG };
  modal.classList.remove('open');
  connectMqtt();
};

connectMqtt();
