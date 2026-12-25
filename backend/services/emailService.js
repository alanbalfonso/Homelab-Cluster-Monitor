const nodemailer = require('nodemailer');

function createTransporter() {
    const host = (process.env.SMTP_HOST || '').trim();
    const port = parseInt(process.env.SMTP_PORT || '587', 10);
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');

    if (!host || !user || !pass) {
        return null;
    }

    return nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: {
            user,
            pass
        }
    });
}

function getSenderAddress() {
    const customFrom = (process.env.SMTP_FROM || '').trim();
    if (customFrom) return customFrom;
    const smtpUser = (process.env.SMTP_USER || 'no-reply@hcm.local').trim();
    return `"HCM Cluster Monitor" <${smtpUser}>`;
}

function buildEmailLayout({ title, subtitle, greeting, message, code, actionUrl, actionText, footerNote }) {
    const buttonHtml = actionUrl
        ? `<div style="margin: 24px 0;">
               <a href="${actionUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-family:'JetBrains Mono',Consolas,monospace;font-size:13px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:4px;letter-spacing:0.4px;">
                   ${actionText || 'CONFIRMAR ACCESO'}
               </a>
           </div>`
        : '';

    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px;background-color:#09090b;color:#f4f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#101013;border:1px solid #232329;border-radius:6px;overflow:hidden;">
    <tr>
      <td style="padding:18px 24px;border-bottom:1px solid #232329;background:#16161a;">
        <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:12px;color:#10b981;letter-spacing:0.6px;">
          ● HCM // HOMELAB CLUSTER MONITOR
        </div>
        <h1 style="margin:8px 0 2px;font-size:18px;font-weight:600;color:#f4f4f6;">${title}</h1>
        <p style="margin:0;font-size:12px;color:#a1a1aa;">${subtitle}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;color:#e4e4e7;">${greeting}</p>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#a1a1aa;">${message}</p>
        <div style="background:#09090b;border:1px solid #232329;border-radius:4px;padding:18px;text-align:center;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:1.2px;color:#71717a;margin-bottom:8px;font-family:'JetBrains Mono',Consolas,monospace;">
            Código de verificación (válido 15 min)
          </div>
          <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#10b981;">
            ${code}
          </div>
        </div>
        ${buttonHtml}
        <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#71717a;">${footerNote}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendVerificationEmail({ to, name, code, token }) {
    const baseUrl = (process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
    const verifyUrl = `${baseUrl}/?verify_token=${encodeURIComponent(token)}&email=${encodeURIComponent(to)}`;

    const html = buildEmailLayout({
        title: 'Confirmación de Operador',
        subtitle: 'Verificación de correo electrónico requerida',
        greeting: `Hola ${name},`,
        message: 'Se ha solicitado el registro de una cuenta de administrador en Homelab Cluster Monitor. Introduce el siguiente código de 6 dígitos en la interfaz o haz clic en el botón de confirmación:',
        code,
        actionUrl: verifyUrl,
        actionText: 'CONFIRMAR CUENTA AHORA',
        footerNote: `Si el botón no funciona, abre este enlace en tu navegador: ${verifyUrl}`
    });

    const transporter = createTransporter();
    if (!transporter) {
        console.log(`[Email] SMTP no configurado. Código de verificación para ${to}: ${code}`);
        return { delivered: false, mode: 'console' };
    }

    try {
        const info = await transporter.sendMail({
            from: getSenderAddress(),
            to,
            subject: `[HCM] Código de confirmación: ${code}`,
            text: `Hola ${name}, tu código de verificación en HCM es: ${code} (válido 15 min). Enlace directo: ${verifyUrl}`,
            html
        });
        console.log(`✉️  Correo de verificación enviado a ${to} (messageId: ${info.messageId})`);
        return { delivered: true, messageId: info.messageId };
    } catch (error) {
        console.error(`❌ Error enviando correo SMTP a ${to}:`, error.message);
        console.log(`ℹ️  [Respaldo] Código de verificación para ${to}: ${code}`);
        throw new Error(`No se pudo enviar el correo de confirmación (${error.message})`);
    }
}

async function sendPasswordResetEmail({ to, name, code }) {
    const html = buildEmailLayout({
        title: 'Recuperación de Acceso',
        subtitle: 'Restablecimiento de contraseña de administrador',
        greeting: `Hola ${name},`,
        message: 'Recibimos una solicitud para restablecer la contraseña de tu cuenta en Homelab Cluster Monitor. Utiliza el siguiente código de un solo uso:',
        code,
        actionUrl: null,
        actionText: null,
        footerNote: 'Si no solicitaste este cambio, puedes ignorar este mensaje. El código expira en 15 minutos.'
    });

    const transporter = createTransporter();
    if (!transporter) {
        console.log(`[Email] SMTP no configurado. Código de recuperación para ${to}: ${code}`);
        return { delivered: false, mode: 'console' };
    }

    try {
        const info = await transporter.sendMail({
            from: getSenderAddress(),
            to,
            subject: `[HCM] Código de recuperación de contraseña: ${code}`,
            text: `Hola ${name}, tu código para restablecer la contraseña en HCM es: ${code} (válido 15 min).`,
            html
        });
        console.log(`✉️  Correo de recuperación enviado a ${to} (messageId: ${info.messageId})`);
        return { delivered: true, messageId: info.messageId };
    } catch (error) {
        console.error(`❌ Error enviando correo de recuperación a ${to}:`, error.message);
        throw new Error(`No se pudo enviar el correo de recuperación (${error.message})`);
    }
}

module.exports = {
    sendVerificationEmail,
    sendPasswordResetEmail
};
