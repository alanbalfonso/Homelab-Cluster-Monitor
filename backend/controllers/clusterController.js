const pool = require('../config/database');
const { getMetricsIntervalMs } = require('./settingsController');

/**
 * GET /api/cluster/overview
 * Devuelve una instantánea consolidada del observatorio en tiempo real
 */
const getClusterOverview = async (req, res) => {
    try {
        const [
            nodeStatsRes,
            metricsStatsRes,
            nodesRes,
            summaryRes,
            sparklinesRes,
            metricsIntervalMs
        ] = await Promise.all([
            pool.query(`
                SELECT
                    COUNT(DISTINCT CASE WHEN deleted_at IS NULL THEN host_id END) AS active_nodes,
                    COUNT(DISTINCT CASE WHEN deleted_at IS NOT NULL THEN host_id END) AS deleted_nodes,
                    COUNT(DISTINCT host_id) AS total_nodes
                FROM cluster_nodes
            `),
            pool.query(`
                SELECT
                    COUNT(*) AS total_metrics_recorded,
                    COALESCE(AVG(temperature), 0) AS avg_temperature_1h,
                    COALESCE(AVG(cpu_usage), 0) AS avg_cpu_1h
                FROM metrics
                WHERE timestamp > NOW() - INTERVAL '1 hour'
            `),
            pool.query(`
                SELECT
                    cn.host_id,
                    cn.hostname,
                    cn.location,
                    cn.cpu_cores,
                    cn.ram_total_gb,
                    cn.disk_total_gb,
                    cn.os,
                    cn.status,
                    lm.cpu_usage,
                    lm.ram_used_gb,
                    lm.ram_usage_percent,
                    lm.temperature,
                    lm.disk_used_gb,
                    lm.disk_usage_percent,
                    lm.network_in_mbps,
                    lm.network_out_mbps,
                    lm.uptime_hours,
                    lm.timestamp AS last_seen
                FROM cluster_nodes cn
                LEFT JOIN latest_metrics lm ON cn.host_id = lm.host_id
                WHERE cn.deleted_at IS NULL
                ORDER BY cn.host_id
            `),
            pool.query('SELECT * FROM metrics_24h_avg ORDER BY host_id'),
            pool.query(`
                SELECT host_id, cpu_usage, ram_usage_percent, temperature, timestamp
                FROM (
                    SELECT
                        m.host_id,
                        m.cpu_usage,
                        m.ram_usage_percent,
                        m.temperature,
                        m.timestamp,
                        ROW_NUMBER() OVER (PARTITION BY m.host_id ORDER BY m.timestamp DESC) AS rn
                    FROM metrics m
                    JOIN cluster_nodes cn ON m.host_id = cn.host_id
                    WHERE cn.deleted_at IS NULL
                ) sub
                WHERE rn <= 24
                ORDER BY host_id, timestamp ASC
            `),
            getMetricsIntervalMs()
        ]);

        const sparklines = {};
        for (const row of sparklinesRes.rows) {
            if (!sparklines[row.host_id]) {
                sparklines[row.host_id] = { cpu: [], ram: [], temp: [] };
            }
            sparklines[row.host_id].cpu.push(parseFloat(row.cpu_usage) || 0);
            sparklines[row.host_id].ram.push(parseFloat(row.ram_usage_percent) || 0);
            sparklines[row.host_id].temp.push(parseFloat(row.temperature) || 0);
        }

        const totalMetricsAllRes = await pool.query('SELECT COUNT(*) AS total FROM metrics');
        const totalMetricsAll = parseInt(totalMetricsAllRes.rows[0].total, 10) || 0;

        const ns = nodeStatsRes.rows[0];
        const ms = metricsStatsRes.rows[0];

        return res.json({
            success: true,
            generated_at: new Date().toISOString(),
            stats: {
                total_nodes: parseInt(ns.total_nodes, 10),
                active_nodes: parseInt(ns.active_nodes, 10),
                deleted_nodes: parseInt(ns.deleted_nodes, 10),
                total_metrics_recorded: totalMetricsAll,
                metrics_last_hour: parseInt(ms.total_metrics_recorded, 10),
                avg_temperature_1h: parseFloat(ms.avg_temperature_1h).toFixed(2),
                avg_cpu_1h: parseFloat(ms.avg_cpu_1h).toFixed(2)
            },
            nodes: nodesRes.rows,
            summary24h: summaryRes.rows,
            sparklines,
            settings: {
                metrics_interval_ms: metricsIntervalMs,
                simulator_enabled: process.env.ENABLE_SIMULATOR !== 'false'
            }
        });
    } catch (error) {
        console.error('Error generando cluster overview:', error);
        return res.status(500).json({ success: false, error: error.message });
    }
};

module.exports = {
    getClusterOverview
};
