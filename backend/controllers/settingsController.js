const pool = require('../config/database');

const MIN_INTERVAL_MS = 2000;
const MAX_INTERVAL_MS = 60000;

function clampInterval(value) {
    const v = parseInt(value, 10);
    if (isNaN(v)) return null;
    if (v < MIN_INTERVAL_MS) return MIN_INTERVAL_MS;
    if (v > MAX_INTERVAL_MS) return MAX_INTERVAL_MS;
    return v;
}

const DEFAULT_INTERVAL_MS = clampInterval(process.env.METRICS_INTERVAL || '5000') || 5000;

async function getMetricsIntervalMs() {
    try {
        const { rows } = await pool.query(
            "SELECT value FROM app_settings WHERE key = 'metrics_interval_ms'"
        );
        if (rows.length > 0) {
            return clampInterval(rows[0].value) || DEFAULT_INTERVAL_MS;
        }
        return DEFAULT_INTERVAL_MS;
    } catch (error) {
        console.warn(`[settings] No se pudo leer metrics_interval_ms, usando ${DEFAULT_INTERVAL_MS} ms: ${error.message}`);
        return DEFAULT_INTERVAL_MS;
    }
}

const getMetricsInterval = async (req, res) => {
    const metricsIntervalMs = await getMetricsIntervalMs();
    res.json({
        success: true,
        metrics_interval_ms: metricsIntervalMs,
        min_ms: MIN_INTERVAL_MS,
        max_ms: MAX_INTERVAL_MS
    });
};

const updateMetricsInterval = async (req, res) => {
    const { metrics_interval_ms } = req.body || {};
    const clamped = clampInterval(metrics_interval_ms);

    if (clamped === null) {
        return res.status(400).json({
            success: false,
            error: `metrics_interval_ms debe ser un número entre ${MIN_INTERVAL_MS} y ${MAX_INTERVAL_MS} milisegundos`
        });
    }

    try {
        await pool.query(
            `INSERT INTO app_settings (key, value, updated_at)
             VALUES ('metrics_interval_ms', $1, CURRENT_TIMESTAMP)
             ON CONFLICT (key) DO UPDATE
             SET value = EXCLUDED.value,
                 updated_at = CURRENT_TIMESTAMP`,
            [String(clamped)]
        );
        console.log(`Intervalo de métricas actualizado a ${clamped} ms (persistido en PostgreSQL)`);

        res.json({
            success: true,
            metrics_interval_ms: clamped
        });
    } catch (error) {
        console.error('Error actualizando metrics_interval_ms:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
};

module.exports = {
    getMetricsInterval,
    getMetricsIntervalMs,
    updateMetricsInterval,
    MIN_INTERVAL_MS,
    MAX_INTERVAL_MS
};
