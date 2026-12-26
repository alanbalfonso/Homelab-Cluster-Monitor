const simulatorService = require('./simulatorService');

const apiUrl = (process.env.API_URL || 'http://localhost:3000').replace(/\/+$/, '');
const initialInterval = parseInt(process.env.METRICS_INTERVAL || '5000', 10) || 5000;

console.log(`
╔════════════════════════════════════════════════╗
║   HCM Telemetry Simulator Worker               ║
║   API URL:   ${apiUrl.padEnd(33)}║
║   Intervalo: ${String(initialInterval + ' ms').padEnd(33)}║
╚════════════════════════════════════════════════╝
`);

function shutdown(signal) {
    console.log(`\nSeñal ${signal} recibida, deteniendo simulador...`);
    simulatorService.stop();
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

simulatorService.start();
