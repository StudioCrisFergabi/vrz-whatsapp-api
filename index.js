const express = require('express');
const { makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const cors = require('cors');
const pino = require('pino');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

let sock = null;
let qrCodeData = null;
let isConnected = false;

async function connectWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    
    sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false
    });

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        
        if (qr) {
            qrCodeData = await QRCode.toDataURL(qr);
            isConnected = false;
            console.log('QR Code gerado!');
        }
        
        if (connection === 'close') {
            isConnected = false;
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) {
                console.log('Reconectando...');
                connectWhatsApp();
            }
        }
        
        if (connection === 'open') {
            isConnected = true;
            qrCodeData = null;
            console.log('WhatsApp conectado!');
        }
    });

    sock.ev.on('creds.update', saveCreds);
}

// Rota: Status
app.get('/status', (req, res) => {
    res.json({ connected: isConnected, hasQR: !!qrCodeData });
});

// Rota: QR Code
app.get('/qr', (req, res) => {
    if (isConnected) return res.json({ message: 'Já conectado!' });
    if (!qrCodeData) return res.json({ message: 'Aguardando QR...' });
    res.json({ qr: qrCodeData });
});

// Rota: Enviar mensagem
app.post('/send', async (req, res) => {
    const { phone, message, pdfBase64, fileName } = req.body;
    
    if (!isConnected) return res.status(503).json({ error: 'WhatsApp não conectado' });
    if (!phone || !message) return res.status(400).json({ error: 'phone e message são obrigatórios' });

    try {
        const jid = phone.replace(/\D/g, '') + '@s.whatsapp.net';
        
        await sock.sendMessage(jid, { text: message });
        
        if (pdfBase64) {
            const buffer = Buffer.from(pdfBase64, 'base64');
            await sock.sendMessage(jid, {
                document: buffer,
                mimetype: 'application/pdf',
                fileName: fileName || 'solicitacao.pdf'
            });
        }
        
        res.json({ success: true, message: 'Enviado!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// Rota: Enviar para múltiplos
app.post('/send-multiple', async (req, res) => {
    const { phones, message, pdfBase64, fileName } = req.body;
    
    if (!isConnected) return res.status(503).json({ error: 'WhatsApp não conectado' });
    
    const results = [];
    for (const phone of phones) {
        try {
            const jid = phone.replace(/\D/g, '') + '@s.whatsapp.net';
            await sock.sendMessage(jid, { text: message });
            if (pdfBase64) {
                const buffer = Buffer.from(pdfBase64, 'base64');
                await sock.sendMessage(jid, {
                    document: buffer,
                    mimetype: 'application/pdf',
                    fileName: fileName || 'solicitacao.pdf'
                });
            }
            results.push({ phone, success: true });
        } catch (err) {
            results.push({ phone, success: false, error: err.message });
        }
    }
    
    res.json({ results });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
    connectWhatsApp();
});
