const express = require('express');
const router = express.Router();
const metricsController = require('../controllers/metricsController');
const { requireAuth } = require('../middleware/authMiddleware');

// POST /api/metrics - Insertar métricas desde agentes o simuladores
router.post('/', metricsController.insertMetrics);

// Rutas públicas para observatorio
router.get('/latest', metricsController.getLatestMetrics);
router.get('/history/:host_id', metricsController.getNodeHistory);
router.get('/summary', metricsController.getSummary);

// Rutas administrativas protegidas
router.post('/manual', requireAuth, metricsController.insertManualMetrics);
router.get('/recent', requireAuth, metricsController.getRecentMetrics);

module.exports = router;
