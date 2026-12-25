/**
 * API Client para HCM Unified Observatory & Admin
 */
const API_URL = `${window.location.origin}/api`;
const TOKEN_KEY = 'hcm_auth_token';

const api = {
    getToken() {
        return localStorage.getItem(TOKEN_KEY);
    },

    setToken(token) {
        if (token) {
            localStorage.setItem(TOKEN_KEY, token);
        } else {
            localStorage.removeItem(TOKEN_KEY);
        }
    },

    async request(endpoint, options = {}) {
        const token = api.getToken();
        const headers = {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(options.headers || {})
        };

        const response = await fetch(`${API_URL}${endpoint}`, {
            ...options,
            headers
        });

        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = { success: false, error: `HTTP ${response.status}` };
        }

        if (!response.ok) {
            if (response.status === 401 && token && !endpoint.startsWith('/auth/login')) {
                api.setToken(null);
                window.dispatchEvent(new CustomEvent('hcm:unauthorized'));
            }
            const err = new Error(payload?.error || `HTTP ${response.status}`);
            err.status = response.status;
            err.payload = payload;
            throw err;
        }

        return payload;
    },

    get(endpoint) {
        return api.request(endpoint, { method: 'GET' });
    },

    post(endpoint, data) {
        return api.request(endpoint, {
            method: 'POST',
            body: JSON.stringify(data || {})
        });
    },

    delete(endpoint) {
        return api.request(endpoint, { method: 'DELETE' });
    },

    cluster: {
        overview: () => api.get('/cluster/overview')
    },

    auth: {
        register: (data) => api.post('/auth/register', data),
        verify: (data) => api.post('/auth/verify', data),
        resendVerification: (email) => api.post('/auth/resend-verification', { email }),
        login: (data) => api.post('/auth/login', data),
        forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
        resetPassword: (data) => api.post('/auth/reset-password', data),
        me: () => api.get('/auth/me'),
        users: () => api.get('/auth/users')
    },

    stats: {
        get: () => api.get('/stats')
    },

    nodes: {
        getActive: () => api.get('/nodes'),
        getAll: () => api.get('/nodes/all'),
        create: (data) => api.post('/nodes', data),
        delete: (hostId, permanent = false) =>
            api.delete(`/nodes/${encodeURIComponent(hostId)}${permanent ? '?permanent=true' : ''}`),
        restore: (hostId) => api.post(`/nodes/${encodeURIComponent(hostId)}/restore`, {})
    },

    metrics: {
        getLatest: () => api.get('/metrics/latest'),
        getHistory: (hostId, limit = 40) =>
            api.get(`/metrics/history/${encodeURIComponent(hostId)}?limit=${limit}`),
        getSummary: () => api.get('/metrics/summary'),
        getRecent: (limit = 200, hostId = '') => {
            const params = new URLSearchParams({ limit: String(limit) });
            if (hostId) params.set('host_id', hostId);
            return api.get(`/metrics/recent?${params.toString()}`);
        },
        insertManual: (data) => api.post('/metrics/manual', data)
    },

    settings: {
        getInterval: () => api.get('/settings/metrics-interval'),
        setInterval: (ms) => api.post('/settings/metrics-interval', { metrics_interval_ms: ms })
    }
};
