const pool = require('../config/database');
const { PC_PROFILES } = require('./profiles');
const MetricsGenerator = require('./metricsGenerator');

class SimulatorService {
    constructor() {
        this.intervalMs = parseInt(process.env.METRICS_INTERVAL || '5000', 10);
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

    start() {
        if (this.isRunning) return;

        this.isRunning = true;
        console.log(`🚀 Simulador interno iniciado (Intervalo: ${this.intervalMs} ms)`);

        setTimeout(() => {
            this.tick();
        }, 1500);
    }

    stop() {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.isRunning = false;
        console.log('🛑 Simulador interno detenido');
    }

    setInterval(newIntervalMs) {
        if (this.intervalMs === newIntervalMs) return;

        this.intervalMs = newIntervalMs;
        for (const generator of this.generators.values()) {
            generator.interval = newIntervalMs;
        }

        console.log(`⏱️ Intervalo del simulador actualizado a ${newIntervalMs} ms`);

        if (this.isRunning) {
            if (this.timer) clearTimeout(this.timer);
            this.timer = setTimeout(() => this.tick(), this.intervalMs);
        }
    }

    async tick() {
        if (!this.isRunning) return;

        this.iteration++;

        try {
            const { rows: activeNodes } = await pool.query(
                `SELECT host_id, hostname, cpu_cores, ram_total_gb, disk_total_gb
                 FROM cluster_nodes
                 WHERE deleted_at IS NULL`
            );

            let insertedCount = 0;

            for (const node of activeNodes) {
                if (!this.generators.has(node.host_id)) {
                    const profile = PC_PROFILES[node.host_id] || this._createDynamicProfile(node);
                    this.generators.set(node.host_id, new MetricsGenerator(profile, this.intervalMs));
                }

                const generator = this.generators.get(node.host_id);
                const m = generator.generate(node.host_id, this.iteration);

                const query = `
                    INSERT INTO metrics (
                        host_id, cpu_usage, ram_used_gb, ram_usage_percent,
                        temperature, disk_used_gb, disk_usage_percent,
                        network_in_mbps, network_out_mbps, uptime_hours
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                `;

                const values = [
                    m.host_id,
                    m.cpu_usage,
                    m.ram_used_gb,
                    m.ram_usage_percent,
                    m.temperature,
                    m.disk_used_gb,
                    m.disk_usage_percent,
                    m.network_in_mbps,
                    m.network_out_mbps,
                    m.uptime_hours
                ];

                await pool.query(query, values);
                insertedCount++;
            }

            if (this.iteration === 1 || this.iteration % 12 === 0) {
                console.log(`[Simulador] Ingestadas métricas para ${insertedCount} nodos (ciclo #${this.iteration})`);
            }
        } catch (error) {
            console.warn(`[Simulador] Esperando disponibilidad de la BD: ${error.message}`);
        } finally {
            if (this.isRunning) {
                this.timer = setTimeout(() => this.tick(), this.intervalMs);
            }
        }
    }
}

const simulatorInstance = new SimulatorService();

module.exports = simulatorInstance;
