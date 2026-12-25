'use strict';

// ============================================================================
// Estado Global de la Aplicación
// ============================================================================
const state = {
    activeTab: 'rack',
    pendingTab: null,
    pollDelayMs: 5000,
    pollTimer: null,
    selectedHostId: null,
    user: null,
    overview: null,
    historyCache: {},
    lastEventFlags: {},
    dbDataset: 'latest',
    dbRows: [],
    resendCooldownTimer: null,
    confirmCallback: null
};

// ============================================================================
// Utilidades de Formato y Seguridad
// ============================================================================
function esc(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fmtNum(value, decimals = 1) {
    if (value === null || value === undefined || value === '') return '0.0';
    const num = Number(value);
    return Number.isNaN(num) ? '0.0' : num.toFixed(decimals);
}

function fmtUptime(hours) {
    const h = parseInt(hours, 10);
    if (Number.isNaN(h)) return '--';
    const days = Math.floor(h / 24);
    const rem = h % 24;
    return days > 0 ? `${days}d ${rem}h` : `${rem}h`;
}

function fmtTime(iso) {
    if (!iso) return '--';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
}

function showToast(message, isError = false) {
    const region = document.getElementById('toastRegion');
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' is-err' : ''}`;
    toast.textContent = message;
    region.appendChild(toast);
    setTimeout(() => {
        toast.remove();
    }, 4500);
}

function appendConsoleLog(message, level = 'info') {
    const consoleEl = document.getElementById('eventConsole');
    if (!consoleEl) return;

    const now = new Date().toLocaleTimeString('es-MX', { hour12: false });
    const line = document.createElement('div');
    line.className = `log-line ${level === 'warn' ? 'is-warn' : level === 'crit' ? 'is-crit' : level === 'ok' ? 'is-ok' : ''}`;
    line.innerHTML = `<span class="log-ts">[${now}]</span>${esc(message)}`;
    consoleEl.prepend(line);

    // Mantener máximo 50 líneas
    while (consoleEl.children.length > 50) {
        consoleEl.removeChild(consoleEl.lastElementChild);
    }
}

function getTone(value, warnThreshold, critThreshold) {
    const n = Number(value);
    if (Number.isNaN(n)) return 'ok';
    if (n >= critThreshold) return 'crit';
    if (n >= warnThreshold) return 'warn';
    return 'ok';
}

function getNodeSeverity(node) {
    if (node.cpu_usage === null || node.cpu_usage === undefined) return 'off';
    const cpu = Number(node.cpu_usage);
    const temp = Number(node.temperature);
    const ram = Number(node.ram_usage_percent);
    if (cpu >= 85 || temp >= 75 || ram >= 90) return 'crit';
    if (cpu >= 65 || temp >= 62 || ram >= 75) return 'warn';
    return 'ok';
}

// ============================================================================
// Generación de Gráficas SVG Puras (Zero-Dependencies)
// ============================================================================
function buildSparklineSvg(values, strokeColor = '#10b981') {
    if (!Array.isArray(values) || values.length < 2) {
        return `<svg class="spark-svg" viewBox="0 0 120 30" aria-hidden="true">
            <line x1="0" y1="15" x2="120" y2="15" stroke="#232329" stroke-dasharray="2 2"/>
        </svg>`;
    }

    const w = 120;
    const h = 30;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;

    const coords = values.map((v, i) => {
        const x = (i / (values.length - 1)) * w;
        const y = h - 3 - ((v - min) / span) * (h - 6);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const areaPoints = `0,${h} ${coords.join(' ')} ${w},${h}`;

    return `<svg class="spark-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="${areaPoints}" fill="${strokeColor}" fill-opacity="0.12"></polygon>
        <polyline points="${coords.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="1.6"></polyline>
    </svg>`;
}

function buildAreaChartSvg(values, color, minFloor = 0, maxCeil = null) {
    if (!Array.isArray(values) || values.length < 2) {
        return '<div class="empty-state" style="padding:14px;">Esperando historial...</div>';
    }

    const w = 320;
    const h = 54;
    const padY = 4;
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const min = minFloor !== null ? Math.min(minFloor, rawMin) : rawMin;
    const max = maxCeil !== null ? Math.max(maxCeil, rawMax) : rawMax;
    const span = max - min || 1;

    const pts = values.map((v, i) => {
        const x = (i / (values.length - 1)) * w;
        const y = h - padY - ((v - min) / span) * (h - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const areaPts = `0,${h} ${pts.join(' ')} ${w},${h}`;

    return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Gráfica histórica">
        <line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#1c1c22" stroke-width="1" stroke-dasharray="3 3"/>
        <polygon points="${areaPts}" fill="${color}" fill-opacity="0.14"/>
        <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.7"/>
    </svg>`;
}

// ============================================================================
// Inicialización
// ============================================================================
document.addEventListener('DOMContentLoaded', async () => {
    bindEvents();
    await handleUrlVerification();
    await restoreSession();
    await refreshClusterOverview();
    startPolling();

    // Soportar hash #admin si viene redirigido desde /database
    if (window.location.hash === '#admin' || window.location.hash === '#db') {
        const target = window.location.hash === '#db' ? 'db' : 'admin';
        switchTab(target);
    }
});

function bindEvents() {
    // Tabs de navegación
    document.querySelectorAll('.nav-tab').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Frecuencia de refresco del navegador
    document.getElementById('uiRefreshSelect').addEventListener('change', (e) => {
        state.pollDelayMs = parseInt(e.target.value, 10) || 0;
        startPolling();
        appendConsoleLog(
            state.pollDelayMs > 0
                ? `Polling UI ajustado a ${state.pollDelayMs / 1000}s`
                : 'Polling UI pausado por el usuario'
        );
    });

    // Botón Auth en topbar
    document.getElementById('authTriggerBtn').addEventListener('click', () => {
        if (state.user) {
            logoutUser();
        } else {
            openAuthModal('login');
        }
    });

    // Cerrar modales y Escape global
    document.getElementById('closeAuthModalBtn').addEventListener('click', closeAuthModal);
    document.getElementById('authModal').addEventListener('click', (e) => {
        if (e.target.id === 'authModal') closeAuthModal();
    });

    document.getElementById('closeConfirmBtn').addEventListener('click', closeConfirmModal);
    document.getElementById('confirmCancelBtn').addEventListener('click', closeConfirmModal);
    document.getElementById('confirmProceedBtn').addEventListener('click', () => {
        if (typeof state.confirmCallback === 'function') {
            state.confirmCallback();
        }
        closeConfirmModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeAuthModal();
            closeConfirmModal();
        }
    });

    // Enlaces internos dentro del modal Auth
    document.querySelectorAll('[data-auth-view]').forEach(btn => {
        btn.addEventListener('click', () => setAuthView(btn.dataset.authView));
    });

    // Formularios Auth
    document.getElementById('loginForm').addEventListener('submit', handleLoginSubmit);
    document.getElementById('registerForm').addEventListener('submit', handleRegisterSubmit);
    document.getElementById('verifyForm').addEventListener('submit', handleVerifySubmit);
    document.getElementById('resendCodeBtn').addEventListener('click', handleResendCode);
    document.getElementById('forgotForm').addEventListener('submit', handleForgotSubmit);
    document.getElementById('resetForm').addEventListener('submit', handleResetSubmit);

    // Consola log
    document.getElementById('clearLogBtn').addEventListener('click', () => {
        document.getElementById('eventConsole').innerHTML = '';
        appendConsoleLog('Registro limpiado');
    });

    // Admin actions
    document.getElementById('addNodeForm').addEventListener('submit', handleAddNode);
    document.getElementById('applySimIntervalBtn').addEventListener('click', handleApplySimInterval);
    document.getElementById('manualMetricForm').addEventListener('submit', handleManualMetric);
    document.getElementById('refreshInventoryBtn').addEventListener('click', loadAdminInventory);

    // DB Inspector actions
    document.querySelectorAll('[data-dataset]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-dataset]').forEach(b => b.classList.remove('is-active'));
            btn.classList.add('is-active');
            state.dbDataset = btn.dataset.dataset;
            loadDbDataset();
        });
    });
    document.getElementById('dbSearchInput').addEventListener('input', renderDbTable);
    document.getElementById('refreshDbBtn').addEventListener('click', loadDbDataset);
    document.getElementById('exportJsonBtn').addEventListener('click', () => exportDbData('json'));
    document.getElementById('exportCsvBtn').addEventListener('click', () => exportDbData('csv'));

    // Sesión expirada global
    window.addEventListener('hcm:unauthorized', () => {
        state.user = null;
        updateAuthUi();
        switchTab('rack');
        showToast('Tu sesión ha expirado. Inicia sesión nuevamente.', true);
    });
}

// ============================================================================
// Polling & Observatorio Público (01 / RACK LIVE)
// ============================================================================
function startPolling() {
    if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }
    if (state.pollDelayMs > 0) {
        state.pollTimer = setInterval(refreshClusterOverview, state.pollDelayMs);
    }
}

async function refreshClusterOverview() {
    const t0 = performance.now();
    try {
        const data = await api.cluster.overview();
        const latencyMs = Math.round(performance.now() - t0);

        state.overview = data;
        setLiveStatus(true, latencyMs);
        renderBentoStrip(data);
        renderRackUnits(data);
        detectStreamEvents(data.nodes || []);

        if (data.settings) {
            const simBadge = document.getElementById('simModeBadge');
            const intervalSec = Math.round((data.settings.metrics_interval_ms || 5000) / 1000);
            simBadge.textContent = data.settings.simulator_enabled
                ? `SIMULADOR: ${intervalSec}s`
                : 'MODO AGENTE REAL';

            const simSelect = document.getElementById('simIntervalSelect');
            if (simSelect && document.activeElement !== simSelect) {
                simSelect.value = String(data.settings.metrics_interval_ms || 5000);
            }
        }

        const nodes = data.nodes || [];
        if (nodes.length > 0) {
            const exists = nodes.some(n => n.host_id === state.selectedHostId);
            if (!state.selectedHostId || !exists) {
                state.selectedHostId = nodes[0].host_id;
            }
            await refreshInspector(state.selectedHostId);
        }

        document.getElementById('lastUpdateClock').textContent = new Date().toLocaleTimeString('es-MX', { hour12: false });
    } catch (error) {
        setLiveStatus(false, '--');
        appendConsoleLog(`Fallo de conexión con API: ${error.message}`, 'crit');
    }
}

function setLiveStatus(online, latencyMs) {
    const indicator = document.getElementById('liveIndicator');
    const label = document.getElementById('liveLabel');
    const latency = document.getElementById('liveLatency');

    if (online) {
        indicator.classList.remove('is-offline');
        label.textContent = 'LIVE';
        latency.textContent = `${latencyMs}ms`;
    } else {
        indicator.classList.add('is-offline');
        label.textContent = 'OFFLINE';
        latency.textContent = 'ERR';
    }
}

function renderBentoStrip(data) {
    const nodes = data.nodes || [];
    const stats = data.stats || {};
    const onlineNodes = nodes.filter(n => n.cpu_usage !== null && n.cpu_usage !== undefined);

    const avgCpu = onlineNodes.length
        ? onlineNodes.reduce((sum, n) => sum + Number(n.cpu_usage || 0), 0) / onlineNodes.length
        : 0;

    const totalRamGb = nodes.reduce((sum, n) => sum + Number(n.ram_total_gb || 0), 0);
    const usedRamGb = onlineNodes.reduce((sum, n) => sum + Number(n.ram_used_gb || 0), 0);
    const ramPct = totalRamGb > 0 ? (usedRamGb / totalRamGb) * 100 : 0;

    const temps = onlineNodes.map(n => Number(n.temperature || 0)).filter(Boolean);
    const avgTemp = temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : 0;
    const maxTemp = temps.length ? Math.max(...temps) : 0;

    const netIn = onlineNodes.reduce((sum, n) => sum + Number(n.network_in_mbps || 0), 0);
    const netOut = onlineNodes.reduce((sum, n) => sum + Number(n.network_out_mbps || 0), 0);

    const anyCrit = nodes.some(n => getNodeSeverity(n) === 'crit');
    const anyWarn = nodes.some(n => getNodeSeverity(n) === 'warn');

    document.getElementById('bentoNodesOnline').textContent = onlineNodes.length;
    document.getElementById('bentoNodesTotal').textContent = stats.active_nodes ?? nodes.length;
    const clusterStateEl = document.getElementById('bentoClusterState');
    clusterStateEl.textContent = anyCrit
        ? 'ESTADO: ALERTA CRÍTICA'
        : anyWarn
            ? 'ESTADO: CARGA ELEVADA'
            : 'ESTADO: NOMINAL';
    clusterStateEl.style.color = anyCrit ? 'var(--crimson)' : anyWarn ? 'var(--amber)' : 'var(--phosphor)';

    document.getElementById('bentoCpuAvg').textContent = fmtNum(avgCpu, 1);
    const cpuBar = document.getElementById('bentoCpuBar');
    cpuBar.style.width = `${Math.min(100, avgCpu)}%`;
    cpuBar.style.background = avgCpu >= 85 ? 'var(--crimson)' : avgCpu >= 65 ? 'var(--amber)' : 'var(--phosphor)';

    document.getElementById('bentoRamUsed').textContent = fmtNum(usedRamGb, 1);
    document.getElementById('bentoRamTotal').textContent = totalRamGb;
    document.getElementById('bentoRamPct').textContent = `${fmtNum(ramPct, 1)}% ASIGNADA`;

    document.getElementById('bentoTempAvg').textContent = fmtNum(avgTemp, 1);
    document.getElementById('bentoTempMax').textContent = `MAX: ${fmtNum(maxTemp, 1)}°C`;

    document.getElementById('bentoNetIn').textContent = fmtNum(netIn, 1);
    document.getElementById('bentoNetOut').textContent = fmtNum(netOut, 1);
    document.getElementById('bentoTotalMetrics').textContent = Number(stats.total_metrics_recorded || 0).toLocaleString();
}

function renderRackUnits(data) {
    const rackList = document.getElementById('rackList');
    const nodes = data.nodes || [];
    const summaryMap = new Map((data.summary24h || []).map(s => [s.host_id, s]));
    const sparklines = data.sparklines || {};

    if (nodes.length === 0) {
        rackList.innerHTML = '<div class="empty-state">No hay nodos activos montados en el rack.</div>';
        return;
    }

    rackList.innerHTML = nodes.map((node, index) => {
        const slotLabel = `U${String(index + 1).padStart(2, '0')}`;
        const sev = getNodeSeverity(node);
        const isSelected = node.host_id === state.selectedHostId;
        const hasMetrics = node.cpu_usage !== null && node.cpu_usage !== undefined;

        const cpu = Number(node.cpu_usage || 0);
        const ramPct = Number(node.ram_usage_percent || 0);
        const temp = Number(node.temperature || 0);
        const diskPct = Number(node.disk_usage_percent || 0);

        const s24 = summaryMap.get(node.host_id);
        const cpuDelta = s24 && hasMetrics ? cpu - Number(s24.avg_cpu || 0) : null;
        const cpuDeltaTxt = cpuDelta !== null
            ? `<span class="meter-delta">${cpuDelta >= 0 ? '+' : ''}${cpuDelta.toFixed(1)}</span>`
            : '';

        const cpuTone = getTone(cpu, 65, 85);
        const ramTone = getTone(ramPct, 75, 90);
        const tempTone = getTone(temp, 62, 75);
        const diskTone = getTone(diskPct, 75, 90);

        const sparkCpu = sparklines[node.host_id]?.cpu || [];
        const sparkStroke = cpuTone === 'crit' ? '#ef4444' : cpuTone === 'warn' ? '#f59e0b' : '#10b981';

        return `
        <article
            class="rack-unit${isSelected ? ' is-selected' : ''}"
            role="listitem"
            tabindex="0"
            data-host-id="${esc(node.host_id)}"
            aria-current="${isSelected ? 'true' : 'false'}"
            aria-label="Unidad ${slotLabel} ${esc(node.hostname)}, CPU ${hasMetrics ? fmtNum(cpu) + '%' : 'sin datos'}">
            <div class="rack-ear" aria-hidden="true">
                <span class="screw-hole"></span>
                <span class="rack-slot-label">${slotLabel}</span>
                <span class="screw-hole"></span>
            </div>

            <div class="rack-identity">
                <div>
                    <div class="rack-id-top">
                        <span class="led led-${sev}" aria-hidden="true"></span>
                        <span class="rack-hostname">${esc(node.hostname)}</span>
                    </div>
                    <div class="rack-hostid">${esc(node.host_id)} · ${esc(node.os || 'Linux')}</div>
                </div>
                <div class="rack-specs-row">${node.cpu_cores || 4}C · ${node.ram_total_gb || 8}GB · ${node.disk_total_gb || 256}GB</div>
                <div class="rack-loc-row">
                    <span>${esc(node.location || 'Homelab')}</span>
                    <span>UP ${fmtUptime(node.uptime_hours)}</span>
                </div>
            </div>

            <div class="rack-telemetry">
                <div class="meter">
                    <div class="meter-top">
                        <span class="meter-label">CPU</span>
                        <span class="meter-val">${hasMetrics ? fmtNum(cpu, 1) + '%' : '--'}${cpuDeltaTxt}</span>
                    </div>
                    <div class="meter-track"><div class="meter-fill tone-${cpuTone}" style="width:${hasMetrics ? Math.min(100, cpu) : 0}%"></div></div>
                </div>

                <div class="meter">
                    <div class="meter-top">
                        <span class="meter-label">RAM</span>
                        <span class="meter-val">${hasMetrics ? fmtNum(node.ram_used_gb, 1) + 'G (' + fmtNum(ramPct, 0) + '%)' : '--'}</span>
                    </div>
                    <div class="meter-track"><div class="meter-fill tone-${ramTone}" style="width:${hasMetrics ? Math.min(100, ramPct) : 0}%"></div></div>
                </div>

                <div class="meter">
                    <div class="meter-top">
                        <span class="meter-label">TEMP</span>
                        <span class="meter-val">${hasMetrics ? fmtNum(temp, 1) + '°C' : '--'}</span>
                    </div>
                    <div class="meter-track"><div class="meter-fill tone-${tempTone}" style="width:${hasMetrics ? Math.min(100, (temp / 85) * 100) : 0}%"></div></div>
                </div>

                <div class="meter">
                    <div class="meter-top">
                        <span class="meter-label">DISCO</span>
                        <span class="meter-val">${hasMetrics ? fmtNum(diskPct, 1) + '%' : '--'}</span>
                    </div>
                    <div class="meter-track"><div class="meter-fill tone-${diskTone}" style="width:${hasMetrics ? Math.min(100, diskPct) : 0}%"></div></div>
                </div>
            </div>

            <div class="rack-trend">
                <div class="spark-head">
                    <span>CPU TREND</span>
                    <span>${sparkCpu.length}p</span>
                </div>
                ${buildSparklineSvg(sparkCpu, sparkStroke)}
                <div class="net-mini">
                    <span class="net-in">↓${hasMetrics ? fmtNum(node.network_in_mbps, 1) : '0.0'}</span>
                    <span class="net-out">↑${hasMetrics ? fmtNum(node.network_out_mbps, 1) : '0.0'}</span>
                </div>
            </div>
        </article>`;
    }).join('');

    rackList.querySelectorAll('.rack-unit').forEach(el => {
        const selectUnit = () => {
            state.selectedHostId = el.dataset.hostId;
            renderRackUnits(state.overview);
            refreshInspector(state.selectedHostId);
        };
        el.addEventListener('click', selectUnit);
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectUnit();
            }
        });
    });
}

async function refreshInspector(hostId) {
    const nodes = state.overview?.nodes || [];
    const node = nodes.find(n => n.host_id === hostId);
    if (!node) return;

    const sev = getNodeSeverity(node);
    const pill = document.getElementById('inspectorStatus');
    pill.className = `status-pill ${sev === 'crit' ? 'is-crit' : sev === 'warn' ? 'is-warn' : sev === 'ok' ? 'is-ok' : ''}`;
    pill.textContent = sev === 'crit' ? 'CRÍTICO' : sev === 'warn' ? 'ELEVADO' : sev === 'ok' ? 'NOMINAL' : 'SIN DATOS';

    document.getElementById('inspectorHostname').textContent = node.hostname;
    document.getElementById('inspectorMeta').textContent = `${node.host_id} · ${node.location || 'Homelab'} · ${node.os || 'Linux'}`;
    document.getElementById('specCores').textContent = `${node.cpu_cores || '--'} vCPU`;
    document.getElementById('specRam').textContent = `${node.ram_total_gb || '--'} GB`;
    document.getElementById('specDisk').textContent = `${node.disk_total_gb || '--'} GB`;
    document.getElementById('specUptime').textContent = fmtUptime(node.uptime_hours);

    const summary24 = (state.overview?.summary24h || []).find(s => s.host_id === hostId);
    document.getElementById('avg24Cpu').textContent = summary24 ? `${fmtNum(summary24.avg_cpu, 1)}%` : '--';
    document.getElementById('avg24Ram').textContent = summary24 ? `${fmtNum(summary24.avg_ram, 1)}%` : '--';
    document.getElementById('avg24Temp').textContent = summary24
        ? `${fmtNum(summary24.min_temp, 0)}–${fmtNum(summary24.max_temp, 0)}°C`
        : '--';
    document.getElementById('avg24Samples').textContent = summary24 ? Number(summary24.samples).toLocaleString() : '0';

    try {
        const res = await api.metrics.getHistory(hostId, 40);
        const rows = (res.data || []).slice().reverse();

        const cpuArr = rows.map(r => Number(r.cpu_usage || 0));
        const ramArr = rows.map(r => Number(r.ram_usage_percent || 0));
        const tempArr = rows.map(r => Number(r.temperature || 0));

        document.getElementById('chartCpu').innerHTML = buildAreaChartSvg(cpuArr, '#10b981', 0, 100);
        document.getElementById('chartRam').innerHTML = buildAreaChartSvg(ramArr, '#06b6d4', 0, 100);
        document.getElementById('chartTemp').innerHTML = buildAreaChartSvg(tempArr, '#f59e0b', 20, 85);

        document.getElementById('chartCpuStat').textContent = cpuArr.length
            ? `últ: ${fmtNum(cpuArr[cpuArr.length - 1])}% · max: ${fmtNum(Math.max(...cpuArr))}%`
            : '--';
        document.getElementById('chartRamStat').textContent = ramArr.length
            ? `últ: ${fmtNum(ramArr[ramArr.length - 1])}% · max: ${fmtNum(Math.max(...ramArr))}%`
            : '--';
        document.getElementById('chartTempStat').textContent = tempArr.length
            ? `últ: ${fmtNum(tempArr[tempArr.length - 1])}°C · max: ${fmtNum(Math.max(...tempArr))}°C`
            : '--';
    } catch {
        // Silencioso para evitar parpadeo si hay un fallo temporal
    }
}

function detectStreamEvents(nodes) {
    for (const node of nodes) {
        const prev = state.lastEventFlags[node.host_id];
        const sev = getNodeSeverity(node);
        if (!prev) {
            state.lastEventFlags[node.host_id] = sev;
            continue;
        }
        if (prev !== sev) {
            if (sev === 'crit') {
                appendConsoleLog(`${node.host_id} (${node.hostname}) entró en estado CRÍTICO (CPU ${fmtNum(node.cpu_usage)}%, ${fmtNum(node.temperature)}°C)`, 'crit');
            } else if (sev === 'warn') {
                appendConsoleLog(`${node.host_id} carga elevada (CPU ${fmtNum(node.cpu_usage)}%)`, 'warn');
            } else if (sev === 'ok' && (prev === 'crit' || prev === 'warn')) {
                appendConsoleLog(`${node.host_id} volvió a operación nominal`, 'ok');
            }
            state.lastEventFlags[node.host_id] = sev;
        }
    }
}

// ============================================================================
// Navegación por Pestañas y Control de Acceso
// ============================================================================
function switchTab(tabName) {
    if ((tabName === 'admin' || tabName === 'db') && !state.user) {
        state.pendingTab = tabName;
        openAuthModal('login');
        return;
    }

    state.activeTab = tabName;

    document.querySelectorAll('.nav-tab').forEach(btn => {
        const active = btn.dataset.tab === tabName;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    document.querySelectorAll('.tab-panel').forEach(panel => {
        const isTarget = panel.id === `panel-${tabName}`;
        panel.classList.toggle('is-active', isTarget);
        panel.hidden = !isTarget;
    });

    if (tabName === 'admin') {
        loadAdminInventory();
    } else if (tabName === 'db') {
        loadDbDataset();
    }
}

// ============================================================================
// Autenticación, Confirmación por Correo (OTP + Enlace) y Recuperación
// ============================================================================
async function handleUrlVerification() {
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get('verify_token');
    if (!verifyToken) return;

    try {
        const res = await api.auth.verify({ token: verifyToken });
        if (res.success && res.token) {
            api.setToken(res.token);
            state.user = res.user;
            showToast('Correo confirmado exitosamente. Acceso de administrador habilitado.');
            appendConsoleLog(`Operador verificado vía enlace: ${res.user.email}`, 'ok');
        }
    } catch (error) {
        showToast(error.message || 'El enlace de verificación es inválido o expiró.', true);
    } finally {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
    }
}

async function restoreSession() {
    if (!api.getToken()) {
        updateAuthUi();
        return;
    }
    try {
        const res = await api.auth.me();
        if (res.success) {
            state.user = res.user;
        }
    } catch {
        api.setToken(null);
        state.user = null;
    }
    updateAuthUi();
}

function updateAuthUi() {
    const authBtn = document.getElementById('authTriggerBtn');
    const authLabel = document.getElementById('authBtnLabel');
    const adminLock = document.getElementById('adminLockBadge');
    const dbLock = document.getElementById('dbLockBadge');
    const adminChip = document.getElementById('adminUserChip');

    if (state.user) {
        authBtn.classList.add('is-authenticated');
        authLabel.textContent = `${state.user.name.split(' ')[0].toUpperCase()} · SALIR`;
        adminLock.textContent = 'ADMIN';
        adminLock.classList.add('is-unlocked');
        dbLock.textContent = 'ADMIN';
        dbLock.classList.add('is-unlocked');
        adminChip.textContent = `${state.user.name} (${state.user.email})`;
    } else {
        authBtn.classList.remove('is-authenticated');
        authLabel.textContent = 'ACCESO ADMIN';
        adminLock.textContent = 'LOCK';
        adminLock.classList.remove('is-unlocked');
        dbLock.textContent = 'LOCK';
        dbLock.classList.remove('is-unlocked');
    }
}

function logoutUser() {
    api.setToken(null);
    state.user = null;
    updateAuthUi();
    switchTab('rack');
    showToast('Sesión de administrador cerrada.');
    appendConsoleLog('Sesión de operador cerrada');
}

function openAuthModal(view = 'login', prefillEmail = '') {
    const modal = document.getElementById('authModal');
    modal.hidden = false;
    setAuthView(view, prefillEmail);
}

function closeAuthModal() {
    document.getElementById('authModal').hidden = true;
    setAuthFeedback('');
}

function setAuthView(view, prefillEmail = '') {
    const titles = {
        login: 'Acceso de Administrador',
        register: 'Registrar Operador',
        verify: 'Confirmar Correo Electrónico',
        forgot: 'Recuperar Contraseña',
        reset: 'Restablecer Contraseña'
    };

    document.getElementById('authModalTitle').textContent = titles[view] || 'Acceso';
    setAuthFeedback('');

    const forms = {
        login: document.getElementById('loginForm'),
        register: document.getElementById('registerForm'),
        verify: document.getElementById('verifyForm'),
        forgot: document.getElementById('forgotForm'),
        reset: document.getElementById('resetForm')
    };

    Object.entries(forms).forEach(([key, form]) => {
        form.hidden = key !== view;
    });

    if (prefillEmail) {
        if (view === 'verify') document.getElementById('verifyEmail').value = prefillEmail;
        if (view === 'reset') document.getElementById('resetEmail').value = prefillEmail;
        if (view === 'login') document.getElementById('loginEmail').value = prefillEmail;
    }

    const firstInput = forms[view]?.querySelector('input');
    if (firstInput) setTimeout(() => firstInput.focus(), 40);
}

function setAuthFeedback(message, isOk = false) {
    const el = document.getElementById('authFeedback');
    el.textContent = message;
    el.className = `auth-feedback${message ? (isOk ? ' is-ok' : ' is-err') : ''}`;
}

async function handleLoginSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    setAuthFeedback('Verificando credenciales...', true);

    try {
        const res = await api.auth.login({ email, password });
        if (res.success && res.token) {
            api.setToken(res.token);
            state.user = res.user;
            updateAuthUi();
            closeAuthModal();
            showToast(`Bienvenido, ${res.user.name}`);
            appendConsoleLog(`Sesión iniciada: ${res.user.email}`, 'ok');

            const dest = state.pendingTab || 'admin';
            state.pendingTab = null;
            switchTab(dest);
        }
    } catch (error) {
        if (error.payload?.needsVerification) {
            setAuthView('verify', error.payload.email || email);
            setAuthFeedback(error.message, false);
        } else {
            setAuthFeedback(error.message, false);
        }
    }
}

async function handleRegisterSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;

    setAuthFeedback('Creando cuenta y enviando correo de confirmación...', true);

    try {
        const res = await api.auth.register({ name, email, password });
        if (res.success) {
            setAuthView('verify', res.email || email);
            setAuthFeedback(res.message, true);
        }
    } catch (error) {
        setAuthFeedback(error.message, false);
    }
}

async function handleVerifySubmit(e) {
    e.preventDefault();
    const email = document.getElementById('verifyEmail').value.trim();
    const code = document.getElementById('verifyCode').value.trim();
    setAuthFeedback('Validando código...', true);

    try {
        const res = await api.auth.verify({ email, code });
        if (res.success && res.token) {
            api.setToken(res.token);
            state.user = res.user;
            updateAuthUi();
            closeAuthModal();
            showToast('Cuenta confirmada. Sesión iniciada.');
            appendConsoleLog(`Correo confirmado y sesión iniciada: ${res.user.email}`, 'ok');

            const dest = state.pendingTab || 'admin';
            state.pendingTab = null;
            switchTab(dest);
        }
    } catch (error) {
        setAuthFeedback(error.message, false);
    }
}

async function handleResendCode() {
    const email = document.getElementById('verifyEmail').value.trim();
    if (!email) {
        setAuthFeedback('Introduce tu correo electrónico primero.', false);
        return;
    }

    const btn = document.getElementById('resendCodeBtn');
    btn.disabled = true;

    try {
        const res = await api.auth.resendVerification(email);
        setAuthFeedback(res.message, true);
        let seconds = 30;
        if (state.resendCooldownTimer) clearInterval(state.resendCooldownTimer);
        state.resendCooldownTimer = setInterval(() => {
            seconds -= 1;
            if (seconds <= 0) {
                clearInterval(state.resendCooldownTimer);
                btn.disabled = false;
                btn.textContent = 'Reenviar código';
            } else {
                btn.textContent = `Reenviar (${seconds}s)`;
            }
        }, 1000);
    } catch (error) {
        btn.disabled = false;
        setAuthFeedback(error.message, false);
    }
}

async function handleForgotSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('forgotEmail').value.trim();
    setAuthFeedback('Enviando código de recuperación...', true);

    try {
        const res = await api.auth.forgotPassword(email);
        setAuthView('reset', email);
        setAuthFeedback(res.message, true);
    } catch (error) {
        setAuthFeedback(error.message, false);
    }
}

async function handleResetSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('resetEmail').value.trim();
    const code = document.getElementById('resetCode').value.trim();
    const newPassword = document.getElementById('resetNewPassword').value;
    setAuthFeedback('Actualizando contraseña...', true);

    try {
        const res = await api.auth.resetPassword({ email, code, newPassword });
        setAuthView('login', email);
        setAuthFeedback(res.message, true);
    } catch (error) {
        setAuthFeedback(error.message, false);
    }
}

// ============================================================================
// Panel Administrador: Gestión de Rack (Tab 02)
// ============================================================================
async function loadAdminInventory() {
    const tbody = document.getElementById('inventoryBody');
    const manualSelect = document.getElementById('manualHostId');

    try {
        const res = await api.nodes.getAll();
        const nodes = res.data || [];

        const activeNodes = nodes.filter(n => !n.deleted_at);
        const currentManual = manualSelect.value;
        manualSelect.innerHTML = activeNodes
            .map(n => `<option value="${esc(n.host_id)}">${esc(n.host_id)} (${esc(n.hostname)})</option>`)
            .join('');
        if (currentManual && activeNodes.some(n => n.host_id === currentManual)) {
            manualSelect.value = currentManual;
        }

        if (nodes.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No hay nodos registrados en PostgreSQL</td></tr>';
            return;
        }

        tbody.innerHTML = nodes.map(n => {
            const isDeleted = Boolean(n.deleted_at);
            const badge = isDeleted
                ? '<span class="status-pill is-crit">DESMONTADO</span>'
                : '<span class="status-pill is-ok">ACTIVO</span>';

            const actions = isDeleted
                ? `<button type="button" class="btn-row-action is-ok" data-action="restore" data-host="${esc(n.host_id)}">RESTAURAR</button>
                   <button type="button" class="btn-row-action is-crit" data-action="purge" data-host="${esc(n.host_id)}">PURGAR</button>`
                : `<button type="button" class="btn-row-action is-warn" data-action="soft" data-host="${esc(n.host_id)}">DESMONTAR</button>
                   <button type="button" class="btn-row-action is-crit" data-action="purge" data-host="${esc(n.host_id)}">PURGAR</button>`;

            return `<tr>
                <td style="font-family:var(--font-mono);color:var(--text-primary);">${esc(n.host_id)}</td>
                <td>${esc(n.hostname)}</td>
                <td>${esc(n.location || '-')}</td>
                <td style="font-family:var(--font-mono);">${n.cpu_cores}C · ${n.ram_total_gb}G · ${n.disk_total_gb}G</td>
                <td>${esc(n.os || '-')}</td>
                <td>${badge}</td>
                <td class="text-right">${actions}</td>
            </tr>`;
        }).join('');

        tbody.querySelectorAll('[data-action]').forEach(btn => {
            btn.addEventListener('click', () => handleInventoryAction(btn.dataset.action, btn.dataset.host));
        });
    } catch (error) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">Error: ${esc(error.message)}</td></tr>`;
    }
}

async function handleInventoryAction(action, hostId) {
    if (action === 'soft') {
        try {
            await api.nodes.delete(hostId, false);
            showToast(`Nodo ${hostId} desmontado (Soft Delete).`);
            appendConsoleLog(`Admin desmontó nodo ${hostId} (soft delete)`, 'warn');
            await Promise.all([loadAdminInventory(), refreshClusterOverview()]);
        } catch (error) {
            showToast(error.message, true);
        }
        return;
    }

    if (action === 'restore') {
        try {
            await api.nodes.restore(hostId);
            showToast(`Nodo ${hostId} restaurado al rack.`);
            appendConsoleLog(`Admin restauró nodo ${hostId}`, 'ok');
            await Promise.all([loadAdminInventory(), refreshClusterOverview()]);
        } catch (error) {
            showToast(error.message, true);
        }
        return;
    }

    if (action === 'purge') {
        openConfirmModal(
            `¿Eliminar permanentemente "${hostId}" y todo su historial de métricas en PostgreSQL? Esta acción no se puede deshacer.`,
            async () => {
                try {
                    await api.nodes.delete(hostId, true);
                    showToast(`Nodo ${hostId} purgado definitivamente.`);
                    appendConsoleLog(`Admin purgó permanentemente nodo ${hostId}`, 'crit');
                    await Promise.all([loadAdminInventory(), refreshClusterOverview()]);
                } catch (error) {
                    showToast(error.message, true);
                }
            }
        );
    }
}

async function handleAddNode(e) {
    e.preventDefault();
    const fb = document.getElementById('addNodeFeedback');

    const payload = {
        host_id: document.getElementById('newHostId').value.trim(),
        hostname: document.getElementById('newHostname').value.trim(),
        location: document.getElementById('newLocation').value.trim() || 'Homelab',
        os: document.getElementById('newOs').value,
        cpu_cores: parseInt(document.getElementById('newCpuCores').value, 10) || 4,
        ram_total_gb: parseInt(document.getElementById('newRam').value, 10) || 8,
        disk_total_gb: parseInt(document.getElementById('newDisk').value, 10) || 256
    };

    try {
        const res = await api.nodes.create(payload);
        const msg = res.restored
            ? `Nodo ${payload.host_id} restaurado y reincorporado al rack.`
            : `Nodo ${payload.host_id} montado exitosamente en el rack.`;
        fb.textContent = msg;
        fb.className = 'inline-feedback is-ok';
        document.getElementById('addNodeForm').reset();
        appendConsoleLog(`Admin montó nodo ${payload.host_id} (${payload.hostname})`, 'ok');
        await Promise.all([loadAdminInventory(), refreshClusterOverview()]);
    } catch (error) {
        fb.textContent = error.message;
        fb.className = 'inline-feedback is-err';
    }
}

async function handleApplySimInterval() {
    const ms = parseInt(document.getElementById('simIntervalSelect').value, 10);
    const fb = document.getElementById('simIntervalFeedback');

    try {
        const res = await api.settings.setInterval(ms);
        fb.textContent = `Frecuencia global actualizada a ${res.metrics_interval_ms / 1000}s.`;
        fb.className = 'inline-feedback is-ok';
        appendConsoleLog(`Admin cambió intervalo global del simulador a ${res.metrics_interval_ms / 1000}s`, 'ok');
        await refreshClusterOverview();
    } catch (error) {
        fb.textContent = error.message;
        fb.className = 'inline-feedback is-err';
    }
}

async function handleManualMetric(e) {
    e.preventDefault();
    const fb = document.getElementById('manualMetricFeedback');

    const payload = {
        host_id: document.getElementById('manualHostId').value,
        cpu_usage: parseFloat(document.getElementById('manualCpu').value),
        ram_used_gb: parseFloat(document.getElementById('manualRam').value),
        temperature: parseFloat(document.getElementById('manualTemp').value)
    };

    try {
        await api.metrics.insertManual(payload);
        fb.textContent = `Muestra manual registrada para ${payload.host_id}.`;
        fb.className = 'inline-feedback is-ok';
        appendConsoleLog(`Muestra manual inyectada en ${payload.host_id} (CPU ${payload.cpu_usage}%)`);
        await refreshClusterOverview();
    } catch (error) {
        fb.textContent = error.message;
        fb.className = 'inline-feedback is-err';
    }
}

function openConfirmModal(message, onConfirm) {
    document.getElementById('confirmMessage').textContent = message;
    state.confirmCallback = onConfirm;
    document.getElementById('confirmModal').hidden = false;
    document.getElementById('confirmCancelBtn').focus();
}

function closeConfirmModal() {
    document.getElementById('confirmModal').hidden = true;
    state.confirmCallback = null;
}

// ============================================================================
// Panel Administrador: Inspector de Registros DB (Tab 03)
// ============================================================================
async function loadDbDataset() {
    const tbody = document.getElementById('dbTableBody');
    const thead = document.getElementById('dbTableHead');
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td class="empty-cell">Consultando PostgreSQL...</td></tr>';

    try {
        let rows = [];
        if (state.dbDataset === 'latest') {
            const res = await api.metrics.getLatest();
            rows = res.data || [];
        } else if (state.dbDataset === 'recent') {
            const res = await api.metrics.getRecent(100);
            rows = res.data || [];
        } else if (state.dbDataset === 'summary') {
            const res = await api.metrics.getSummary();
            rows = res.data || [];
        } else if (state.dbDataset === 'nodes') {
            const res = await api.nodes.getAll();
            rows = res.data || [];
        } else if (state.dbDataset === 'users') {
            const res = await api.auth.users();
            rows = res.data || [];
        }

        state.dbRows = rows;
        renderDbTable();
    } catch (error) {
        tbody.innerHTML = `<tr><td class="empty-cell">Error cargando registros: ${esc(error.message)}</td></tr>`;
    }
}

function renderDbTable() {
    const thead = document.getElementById('dbTableHead');
    const tbody = document.getElementById('dbTableBody');
    const meta = document.getElementById('dbMetaLine');
    const query = document.getElementById('dbSearchInput').value.trim().toLowerCase();

    const filtered = query
        ? state.dbRows.filter(row => JSON.stringify(row).toLowerCase().includes(query))
        : state.dbRows;

    meta.textContent = `${filtered.length} registros mostrados (de ${state.dbRows.length} totales)`;

    if (filtered.length === 0) {
        thead.innerHTML = '';
        tbody.innerHTML = '<tr><td class="empty-cell">Sin coincidencias en el conjunto de datos</td></tr>';
        return;
    }

    const columns = Object.keys(filtered[0]);
    thead.innerHTML = `<tr>${columns.map(col => `<th>${esc(col.toUpperCase())}</th>`).join('')}</tr>`;

    tbody.innerHTML = filtered.map(row => {
        return `<tr>${columns.map(col => {
            let val = row[col];
            if (col.includes('timestamp') || col.endsWith('_at')) {
                val = val ? fmtTime(val) : 'NULL';
            } else if (val === null || val === undefined) {
                val = 'NULL';
            } else if (typeof val === 'number' && !Number.isInteger(val)) {
                val = val.toFixed(2);
            }
            return `<td>${esc(val)}</td>`;
        }).join('')}</tr>`;
    }).join('');
}

function exportDbData(format) {
    if (!state.dbRows || state.dbRows.length === 0) {
        showToast('No hay registros cargados para exportar.', true);
        return;
    }

    let content = '';
    let mime = 'application/json';
    const filename = `hcm-${state.dbDataset}-${Date.now()}.${format}`;

    if (format === 'json') {
        content = JSON.stringify(state.dbRows, null, 2);
    } else {
        mime = 'text/csv;charset=utf-8';
        const cols = Object.keys(state.dbRows[0]);
        const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [
            cols.join(','),
            ...state.dbRows.map(r => cols.map(c => escapeCsv(r[c])).join(','))
        ];
        content = lines.join('\n');
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exportado ${filename}`);
}
