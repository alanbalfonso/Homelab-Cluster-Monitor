const path = require('path');
const express = require('express');
const cors = require('cors');
const initDb = require('./config/initDb');
const authRoutes = require('./routes/auth');
const nodesRoutes = require('./routes/nodes');
const metricsRoutes = require('./routes/metrics');
const statsRoutes = require('./routes/stats');
const settingsRoutes = require('./routes/settings');
const clusterRoutes = require('./routes/cluster');
const { healthCheck } = require('./controllers/statsController');
const simulatorService = require('./simulator/simulatorService');

const app = express();

// Middlewares
app.use(express.json());
app.use(cors());

// Request logging middleware (omite estáticos repetitivos)
app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path === '/health') {
        console.log(`${req.method} ${req.path}`);
    }
    next();
});

// Ruta al frontend (estáticos)
const frontendPath = process.env.FRONTEND_PATH || path.join(__dirname, '../frontend');
app.use(express.static(frontendPath));

// Rutas de API REST
app.use('/api/auth', authRoutes);
app.use('/api/nodes', nodesRoutes);
app.use('/api/metrics', metricsRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/cluster', clusterRoutes);
app.get('/health', healthCheck);
app.get('/api/health', healthCheck);

// Endpoint de información de la API
app.get('/api', (req, res) => {
    res.json({
        name: 'HCM Unified App (Observatorio & Panel Admin)',
        version: '3.0.0',
        status: 'running',
        simulator_enabled: process.env.ENABLE_SIMULATOR !== 'false',
        endpoints: {
            dashboard: '/',
            overview: '/api/cluster/overview',
            auth: '/api/auth',
            nodes: '/api/nodes',
            metrics: '/api/metrics',
            stats: '/api/stats',
            settings: '/api/settings',
            health: '/health'
        }
    });
});

// Redirecciones de compatibilidad para rutas antiguas
app.get(['/database', '/database.html'], (req, res) => {
    res.redirect('/#admin');
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(500).json({
        success: false,
        error: 'Error interno del servidor',
        message: err.message
    });
});

// 404 handler
app.use((req, res) => {
    if (req.path.startsWith('/api')) {
        return res.status(404).json({
            success: false,
            error: 'Endpoint de API no encontrado'
        });
    }
    res.sendFile(path.join(frontendPath, 'index.html'));
});

// Iniciar servidor y verificar esquema
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', async () => {
    console.log(`
╔════════════════════════════════════════════════╗
║   HCM Observatory & Admin Server v3.0          ║
║   Puerto:    ${PORT}                              ║
║   UI:        http://localhost:${PORT}           ║
║   API:       http://localhost:${PORT}/api       ║
╚════════════════════════════════════════════════╝
    `);

    await initDb();

    const enableSimulator = process.env.ENABLE_SIMULATOR !== 'false';
    if (enableSimulator) {
        simulatorService.start();
    } else {
        console.log('ℹ️  Simulador deshabilitado (modo agente real)');
    }
});

module.exports = app;
