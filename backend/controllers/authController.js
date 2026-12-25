const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { getJwtSecret } = require('../middleware/authMiddleware');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../services/emailService');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signToken(user) {
    return jwt.sign(
        {
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role || 'admin'
        },
        getJwtSecret(),
        { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );
}

function generateVerificationPair() {
    const code = String(crypto.randomInt(100000, 999999));
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    return { code, token, expiresAt };
}

function sanitizeUser(user) {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role || 'admin',
        is_verified: user.is_verified,
        last_login_at: user.last_login_at,
        created_at: user.created_at
    };
}

/**
 * POST /api/auth/register
 */
const register = async (req, res) => {
    const rawName = (req.body?.name || '').trim();
    const email = (req.body?.email || '').trim().toLowerCase();
    const password = req.body?.password || '';

    if (!rawName || rawName.length < 2) {
        return res.status(400).json({ success: false, error: 'El nombre debe tener al menos 2 caracteres.' });
    }
    if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ success: false, error: 'Introduce un correo electrónico válido.' });
    }
    if (password.length < 8) {
        return res.status(400).json({ success: false, error: 'La contraseña debe tener al menos 8 caracteres.' });
    }

    try {
        const existing = await pool.query('SELECT * FROM admin_users WHERE email = $1', [email]);
        if (existing.rows.length > 0 && existing.rows[0].is_verified) {
            return res.status(409).json({
                success: false,
                error: 'Este correo ya está registrado y verificado. Inicia sesión.'
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const { code, token, expiresAt } = generateVerificationPair();

        if (existing.rows.length > 0) {
            await pool.query(
                `UPDATE admin_users
                 SET name = $1, password_hash = $2, verification_code = $3,
                     verification_token = $4, verification_expires_at = $5
                 WHERE email = $6`,
                [rawName, passwordHash, code, token, expiresAt, email]
            );
        } else {
            await pool.query(
                `INSERT INTO admin_users (name, email, password_hash, verification_code, verification_token, verification_expires_at)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [rawName, email, passwordHash, code, token, expiresAt]
            );
        }

        await sendVerificationEmail({ to: email, name: rawName, code, token });

        return res.status(201).json({
            success: true,
            requiresVerification: true,
            email,
            message: `Hemos enviado un código de confirmación de 6 dígitos a ${email}.`
        });
    } catch (error) {
        console.error('Error en registro:', error);
        return res.status(500).json({
            success: false,
            error: error.message || 'No se pudo completar el registro.'
        });
    }
};

/**
 * POST /api/auth/verify
 */
const verifyEmail = async (req, res) => {
    const email = (req.body?.email || '').trim().toLowerCase();
    const code = (req.body?.code || '').trim();
    const token = (req.body?.token || '').trim();

    if (!token && (!email || !code)) {
        return res.status(400).json({
            success: false,
            error: 'Proporciona tu correo y el código de 6 dígitos (o un token válido).'
        });
    }

    try {
        const query = token
            ? 'SELECT * FROM admin_users WHERE verification_token = $1'
            : 'SELECT * FROM admin_users WHERE email = $1';
        const param = token ? [token] : [email];

        const result = await pool.query(query, param);
        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'No se encontró una solicitud de verificación válida.'
            });
        }

        const user = result.rows[0];
        if (user.is_verified) {
            const jwtToken = signToken(user);
            return res.json({
                success: true,
                message: 'La cuenta ya estaba verificada.',
                token: jwtToken,
                user: sanitizeUser(user)
            });
        }

        if (!token && user.verification_code !== code) {
            return res.status(400).json({
                success: false,
                error: 'El código de confirmación es incorrecto.'
            });
        }

        if (!user.verification_expires_at || new Date(user.verification_expires_at) < new Date()) {
            return res.status(400).json({
                success: false,
                expired: true,
                error: 'El código de confirmación ha expirado. Solicita uno nuevo.'
            });
        }

        const updated = await pool.query(
            `UPDATE admin_users
             SET is_verified = TRUE,
                 verification_code = NULL,
                 verification_token = NULL,
                 verification_expires_at = NULL,
                 last_login_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [user.id]
        );

        const verifiedUser = updated.rows[0];
        const jwtToken = signToken(verifiedUser);

        return res.json({
            success: true,
            message: 'Correo confirmado correctamente. Sesión iniciada.',
            token: jwtToken,
            user: sanitizeUser(verifiedUser)
        });
    } catch (error) {
        console.error('Error verificando correo:', error);
        return res.status(500).json({ success: false, error: 'Error interno al verificar correo.' });
    }
};

/**
 * POST /api/auth/resend-verification
 */
const resendVerification = async (req, res) => {
    const email = (req.body?.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ success: false, error: 'Correo inválido.' });
    }

    try {
        const result = await pool.query('SELECT * FROM admin_users WHERE email = $1', [email]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
        }

        const user = result.rows[0];
        if (user.is_verified) {
            return res.status(400).json({ success: false, error: 'Esta cuenta ya está verificada.' });
        }

        if (user.verification_expires_at) {
            const msRemaining = new Date(user.verification_expires_at).getTime() - Date.now();
            // Si fue emitido hace menos de 30 segundos (quedan más de 14m30s)
            if (msRemaining > 14.5 * 60 * 1000) {
                const waitSec = Math.ceil((msRemaining - 14.5 * 60 * 1000) / 1000);
                return res.status(429).json({
                    success: false,
                    error: `Espera ${waitSec}s antes de solicitar otro código.`
                });
            }
        }

        const { code, token, expiresAt } = generateVerificationPair();
        await pool.query(
            `UPDATE admin_users
             SET verification_code = $1, verification_token = $2, verification_expires_at = $3
             WHERE id = $4`,
            [code, token, expiresAt, user.id]
        );

        await sendVerificationEmail({ to: email, name: user.name, code, token });

        return res.json({
            success: true,
            message: `Nuevo código enviado a ${email}.`
        });
    } catch (error) {
        console.error('Error reenviando verificación:', error);
        return res.status(500).json({ success: false, error: error.message });
    }
};

/**
 * POST /api/auth/login
 */
const login = async (req, res) => {
    const email = (req.body?.email || '').trim().toLowerCase();
    const password = req.body?.password || '';

    if (!EMAIL_REGEX.test(email) || !password) {
        return res.status(400).json({
            success: false,
            error: 'Introduce tu correo y contraseña.'
        });
    }

    try {
        const result = await pool.query('SELECT * FROM admin_users WHERE email = $1', [email]);
        if (result.rows.length === 0) {
            return res.status(401).json({
                success: false,
                error: 'Credenciales inválidas.'
            });
        }

        const user = result.rows[0];
        const valid = await bcrypt.compare(password, user.password_hash);
        if (!valid) {
            return res.status(401).json({
                success: false,
                error: 'Credenciales inválidas.'
            });
        }

        if (!user.is_verified) {
            return res.status(403).json({
                success: false,
                needsVerification: true,
                email: user.email,
                error: 'Tu correo aún no está confirmado. Introduce el código enviado a tu bandeja.'
            });
        }

        const updated = await pool.query(
            'UPDATE admin_users SET last_login_at = NOW() WHERE id = $1 RETURNING *',
            [user.id]
        );

        const loggedUser = updated.rows[0];
        const token = signToken(loggedUser);

        return res.json({
            success: true,
            token,
            user: sanitizeUser(loggedUser)
        });
    } catch (error) {
        console.error('Error en login:', error);
        return res.status(500).json({ success: false, error: 'Error interno al iniciar sesión.' });
    }
};

/**
 * POST /api/auth/forgot-password
 */
const forgotPassword = async (req, res) => {
    const email = (req.body?.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ success: false, error: 'Introduce un correo electrónico válido.' });
    }

    try {
        const result = await pool.query('SELECT * FROM admin_users WHERE email = $1', [email]);
        if (result.rows.length > 0) {
            const user = result.rows[0];
            const code = String(crypto.randomInt(100000, 999999));
            const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

            await pool.query(
                'UPDATE admin_users SET reset_code = $1, reset_expires_at = $2 WHERE id = $3',
                [code, expiresAt, user.id]
            );

            await sendPasswordResetEmail({ to: email, name: user.name, code });
        }

        return res.json({
            success: true,
            message: 'Si el correo está registrado, recibirás un código de recuperación en unos segundos.'
        });
    } catch (error) {
        console.error('Error en forgot-password:', error);
        return res.status(500).json({ success: false, error: error.message });
    }
};

/**
 * POST /api/auth/reset-password
 */
const resetPassword = async (req, res) => {
    const email = (req.body?.email || '').trim().toLowerCase();
    const code = (req.body?.code || '').trim();
    const newPassword = req.body?.newPassword || '';

    if (!EMAIL_REGEX.test(email) || !code) {
        return res.status(400).json({ success: false, error: 'Correo y código de recuperación requeridos.' });
    }
    if (newPassword.length < 8) {
        return res.status(400).json({ success: false, error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
    }

    try {
        const result = await pool.query('SELECT * FROM admin_users WHERE email = $1', [email]);
        if (result.rows.length === 0) {
            return res.status(400).json({ success: false, error: 'Código inválido o expirado.' });
        }

        const user = result.rows[0];
        if (
            !user.reset_code ||
            user.reset_code !== code ||
            !user.reset_expires_at ||
            new Date(user.reset_expires_at) < new Date()
        ) {
            return res.status(400).json({ success: false, error: 'Código inválido o expirado.' });
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);
        await pool.query(
            `UPDATE admin_users
             SET password_hash = $1,
                 is_verified = TRUE,
                 reset_code = NULL,
                 reset_expires_at = NULL
             WHERE id = $2`,
            [passwordHash, user.id]
        );

        return res.json({
            success: true,
            message: 'Contraseña actualizada correctamente. Ya puedes iniciar sesión.'
        });
    } catch (error) {
        console.error('Error en reset-password:', error);
        return res.status(500).json({ success: false, error: 'No se pudo restablecer la contraseña.' });
    }
};

/**
 * GET /api/auth/me
 */
const getMe = async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM admin_users WHERE id = $1', [req.user.id]);
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
        }
        return res.json({
            success: true,
            user: sanitizeUser(result.rows[0])
        });
    } catch (error) {
        return res.status(500).json({ success: false, error: error.message });
    }
};

/**
 * GET /api/auth/users
 */
const listUsers = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, name, email, role, is_verified, last_login_at, created_at
             FROM admin_users
             ORDER BY created_at DESC`
        );
        return res.json({
            success: true,
            count: result.rows.length,
            data: result.rows
        });
    } catch (error) {
        return res.status(500).json({ success: false, error: error.message });
    }
};

module.exports = {
    register,
    verifyEmail,
    resendVerification,
    login,
    forgotPassword,
    resetPassword,
    getMe,
    listUsers
};
