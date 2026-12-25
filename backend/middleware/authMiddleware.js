const jwt = require('jsonwebtoken');

function getJwtSecret() {
    return process.env.JWT_SECRET || 'hcm_homelab_jwt_secret_key_2026_secure';
}

/**
 * Middleware para proteger rutas administrativas mediante Bearer JWT
 */
function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');

    if (scheme !== 'Bearer' || !token) {
        return res.status(401).json({
            success: false,
            error: 'Acceso restringido. Inicia sesión como administrador.'
        });
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        req.user = {
            id: decoded.id,
            email: decoded.email,
            name: decoded.name,
            role: decoded.role
        };
        return next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            error: error.name === 'TokenExpiredError'
                ? 'La sesión ha expirado. Vuelve a iniciar sesión.'
                : 'Token de sesión inválido.'
        });
    }
}

module.exports = {
    requireAuth,
    getJwtSecret
};
