const { PC_PROFILES } = require('./profiles');
const MetricsGenerator = require('./metricsGenerator');

const REQUEST_TIMEOUT_MS = 5000;

class SimulatorService {
    constructor() {
        this.apiUrl = (process.env.API_URL || 'http://localhost:3000').replace(/\/+$/, '');
        this.intervalMs = parseInt(process.env.METRICS_INTERVAL || '5000', 10) || 5000;
        this.timer = null;
        this.iteration = 0;
        this.generators = new Map();
        this.isRunning = false;

        // Inicializar generadores base para los perfiles predefinidos
        for (const [hostId, profile] of Object.entries(PC_PROFILES)) {
            this.generators.set(hostId, new MetricsGenerator(profile, this.intervalMs));
        }
    }

    /**
     * Construir perfil dinámico para nodos agregados por el administrador
     */
    _createDynamicProfile(node) {
        const ramTotal = parseInt(node.ram_total_gb, 10) || 8;
        const diskTotal = parseInt(node.disk_total_gb, 10) || 256;
        const cpuCores = parseInt(node.cpu_cores, 10) || 4;
        return {
            name: node.hostname || node.host_id,
            ram_total: ramTotal,
            disk_total: diskTotal,
            cpu_cores: cpuCores,
            baseTemp: 40,
            baseCpu: 28,
            baseRam: Math.max(1, Math.round(ramTotal * 0.42)),
            workloadPattern: 'medium'
        };
    }

    _fetchWithTimeout(url, options = {}) {
        return fetch(url, {
            ...options,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    }

    start() {
        if (this.isRunning) return;

        this.isRunning = true;
        console.log(`🚀 Simulador worker iniciado (API: ${this.apiUrl}, Intervalo inicial: ${this.intervalMs} ms)`);

        this.timer = setTimeout(() => {
            this.tick();
        }, 1500);
    }

    stop() {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.isRunning = false;
        console.log('🛑 Simulador worker detenido');
    }

    setInterval(newIntervalMs) {
        if (this.intervalMs === newIntervalMs) return;

        this.intervalMs = newIntervalMs;
        for (const generator of this.generators.values()) {
            generator.interval = newIntervalMs;
        }

        console.log(`⏱️ Intervalo del simulador actualizado a ${newIntervalMs} ms`);
    }

    async _syncIntervalFromApi() {
        const res = await this._fetchWithTimeout(`${this.apiUrl}/api/settings/metrics-interval`);
        if (!res.ok) return;

        const payload = await res.json();
        const remoteInterval = parseInt(payload?.metrics_interval_ms, 10);
        if (!isNaN(remoteInterval) && remoteInterval !== this.intervalMs) {
            this.setInterval(remoteInterval);
        }
    }

    async _fetchActiveNodes() {
        const res = await this._fetchWithTimeout(`${this.apiUrl}/api/nodes`);
        if (!res.ok) {
            throw new Error(`GET /api/nodes respondió ${res.status}`);
        }

        const payload = await res.json();
        return Array.isArray(payload?.data) ? payload.data : [];
    }

    async tick() {
        if (!this.isRunning) return;

        this.iteration++;

        try {
            await this._syncIntervalFromApi();
            const activeNodes = await this._fetchActiveNodes();

            const activeIds = new Set(activeNodes.map(node => node.host_id));
            for (const hostId of this.generators.keys()) {
                if (!activeIds.has(hostId)) {
                    this.generators.delete(hostId);
                }
            }

            let insertedCount = 0;

            for (const node of activeNodes) {
                if (!this.generators.has(node.host_id)) {
                    const profile = PC_PROFILES[node.host_id] || this._createDynamicProfile(node);
                    this.generators.set(node.host_id, new MetricsGenerator(profile, this.intervalMs));
                }

                const generator = this.generators.get(node.host_id);
                const m = generator.generate(node.host_id, this.iteration);

                const res = await this._fetchWithTimeout(`${this.apiUrl}/api/metrics`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(m)
                });

                if (res.ok) {
                    insertedCount++;
                } else {
                    console.warn(`[Simulador] POST /api/metrics para ${node.host_id} respondió ${res.status}`);
                }
            }

            if (this.iteration === 1 || this.iteration % 12 === 0) {
                console.log(`[Simulador] Enviadas métricas vía API para ${insertedCount}/${activeNodes.length} nodos (ciclo #${this.iteration})`);
            }
        } catch (error) {
            console.warn(`[Simulador] Esperando API en ${this.apiUrl}: ${error.message}`);
        } finally {
            if (this.isRunning) {
                this.timer = setTimeout(() => this.tick(), this.intervalMs);
            }
        }
    }
}

const simulatorInstance = new SimulatorService();

module.exports = simulatorInstance;
