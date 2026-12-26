const pool = require('./database');

/**
 * Inicializa tablas y vistas adicionales al arrancar la aplicación.
 * Garantiza migraciones seguras incluso si el volumen de PostgreSQL ya existía.
 */
async function initDb() {
    const maxRetries = 10;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS admin_users (
                    id SERIAL PRIMARY KEY,
                    name VARCHAR(100) NOT NULL,
                    email VARCHAR(255) UNIQUE NOT NULL,
                    password_hash VARCHAR(255) NOT NULL,
                    is_verified BOOLEAN DEFAULT FALSE,
                    verification_code VARCHAR(10),
                    verification_token VARCHAR(128),
                    verification_expires_at TIMESTAMP,
                    reset_code VARCHAR(10),
                    reset_expires_at TIMESTAMP,
                    role VARCHAR(20) DEFAULT 'admin',
                    last_login_at TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
            `);

            await pool.query(`
                CREATE TABLE IF NOT EXISTS app_settings (
                    key VARCHAR(64) PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
            `);

            const defaultInterval = String(parseInt(process.env.METRICS_INTERVAL || '5000', 10) || 5000);
            await pool.query(
                `INSERT INTO app_settings (key, value)
                 VALUES ('metrics_interval_ms', $1)
                 ON CONFLICT (key) DO NOTHING`,
                [defaultInterval]
            );

            await pool.query(`
                CREATE OR REPLACE VIEW latest_metrics AS
                SELECT DISTINCT ON (m.host_id)
                    m.id,
                    m.host_id,
                    cn.hostname,
                    cn.location,
                    cn.cpu_cores,
                    cn.ram_total_gb,
                    m.cpu_usage,
                    m.ram_used_gb,
                    m.ram_usage_percent,
                    m.temperature,
                    m.disk_used_gb,
                    m.disk_usage_percent,
                    m.network_in_mbps,
                    m.network_out_mbps,
                    m.uptime_hours,
                    m.timestamp,
                    cn.status,
                    cn.disk_total_gb,
                    cn.os
                FROM metrics m
                JOIN cluster_nodes cn ON m.host_id = cn.host_id
                WHERE cn.deleted_at IS NULL
                ORDER BY m.host_id, m.timestamp DESC;
            `);

            console.log('✅ Esquema de base de datos verificado y listo');
            return true;
        } catch (err) {
            console.warn(`[initDb] Intento ${attempt}/${maxRetries} esperando PostgreSQL: ${err.message}`);
            if (attempt === maxRetries) {
                console.error('❌ No se pudo inicializar el esquema adicional de BD:', err.message);
                return false;
            }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
    return false;
}

module.exports = initDb;
