const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settingsController');
const { requireAuth } = require('../middleware/authMiddleware');

// GET /api/settings/metrics-interval - obtener intervalo global de generación de métricas
router.get('/metrics-interval', settingsController.getMetricsInterval);

// POST /api/settings/metrics-interval - actualizar intervalo global de generación de métricas (admin)
router.post('/metrics-interval', requireAuth, settingsController.updateMetricsInterval);

module.exports = router;
