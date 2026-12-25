const express = require('express');
const router = express.Router();
const clusterController = require('../controllers/clusterController');

router.get('/overview', clusterController.getClusterOverview);

module.exports = router;
