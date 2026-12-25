const express = require('express');
const router = express.Router();
const nodesController = require('../controllers/nodesController');
const { requireAuth } = require('../middleware/authMiddleware');

// GET /api/nodes - Obtener nodos activos (público)
router.get('/', nodesController.getActiveNodes);

// Rutas administrativas protegidas
router.get('/all', requireAuth, nodesController.getAllNodes);
router.post('/', requireAuth, nodesController.createNode);
router.delete('/:host_id', requireAuth, nodesController.deleteNode);
router.post('/:host_id/restore', requireAuth, nodesController.restoreNode);

module.exports = router;
