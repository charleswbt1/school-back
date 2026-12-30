const express = require('express');
const router = express.Router();
const multer = require('multer');
const puppeteer = require("puppeteer");
const QRCode = require('qrcode');
const { getBucket } = require('../config/firebase');
const Repository = require('../repositories/repository');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1 } });
const { studentFor, error: accessError, sendError } = require('../security/access');
const { bucketPath, authorizePath } = require('../security/storage-scope');
const { randomUUID } = require('crypto');
const fs = require('fs').promises;
const path = require('path');
const escape = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const authenticateToken = require('../config/auth-middleware.js');


router.post(
    '/',
    authenticateToken,
    upload.fields([
        { name: 'reqFile', maxCount: 1 }
    ]),
    async (req, res) => {
        try {
            const { directory } = req.body;
            await authorizePath(req.user, directory);
            const bucket = getBucket();
            let path = null;
            if (
                req.files &&
                req.files.reqFile
            ) {
                let newName = 'doc';
                if (`${directory}`.includes('payment')) {
                    newName = 'payment';
                }
                const file = req.files.reqFile[0];
                const allowed = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
                const extension = allowed[file.mimetype];
                if (!extension) throw accessError(400, 'Tipo de archivo no permitido');
                path = `${directory}/${randomUUID()}-${newName}.${extension}`;
                const refBucket = bucket.file(path);

                await refBucket.save(
                    file.buffer,
                    {
                        metadata: {
                            contentType: file.mimetype
                        }
                    }
                );
            }
            if (!path) throw accessError(400, 'Archivo requerido');
            res.status(201).json({ url: `https://storage.googleapis.com/${bucket.name}/${path}` });
        } catch (error) {
            return sendError(res, error, 'Fallo al registrar archivo');
        }
    }
);
router.delete('/', authenticateToken, async (req, res) => {
    try {
        const { url } = req.body;
        const bucket = getBucket();
        const filePath = bucketPath(url, bucket);
        await authorizePath(req.user, filePath, { file: true });
        await bucket.file(filePath).delete();
        res.status(200).json({ message: "Archivo eliminado correctamente" });
    } catch (error) {
        return sendError(res, error, 'Fallo al borrar archivo');
    }
});
router.post('/pdf', authenticateToken, async (req, res) => {
    try {
        const { student_id, type, whom, additional_text } = req.body;
        if (!['credential', 'constancy'].includes(type)) throw accessError(400, 'Tipo de documento inválido');
        const student = await studentFor(req.user, student_id);
        const user = await Repository.getById(student.user_id, 'users');
        const course = await Repository.getById(student.course_id, 'courses');
        const date = new Date();
        const dateText = date.toLocaleDateString('es-MX', {
            day: 'numeric', month: 'long', year: 'numeric'
        });

        const studentId = student.school_id.replace('-', '') || student_id.replace('STU_', '');
        const curp = user.curp || 'N/A';
        const studentName = `${user.first_name} ${user.last_name} ${user.second_last_name}`;

        let html = (await fs.readFile(path.join(__dirname, `../templates/${type}.html`), 'utf8'))
            .replace('{{name}}', escape(studentName))
            .replaceAll('{{course}}', escape(course.name))
            .replace('{{schoolId}}', escape(studentId))
            .replace('{{date}}', escape(dateText))
            .replace('{{curp}}', escape(curp));
        if (type === 'credential') {
            const logo = await fs.readFile(path.join(__dirname, `../templates/logo.jpg`));
            const logoBase64 = `data:image/jpeg;base64,${logo.toString('base64')}`;
            const contentQr = `${studentId}\n${curp}\n${studentName}\n${course.name}`;
            const qr = await QRCode.toDataURL(contentQr);
            const perfilImage = typeof user.image === 'string' && user.image.startsWith('https://storage.googleapis.com/' + getBucket().name + '/') ? user.image : 'https://storage.googleapis.com/school-source/web/perfil.jpg'
            html = html.replace('{{logo}}', logoBase64)
                .replace('{{qr}}', qr)
                .replace('{{perfilImage}}', escape(perfilImage));
        }
        if (type === 'constancy') {
            const header = await fs.readFile(path.join(__dirname, `../templates/header.png`));
            const headerBase64 = `data:image/png;base64,${header.toString('base64')}`;
            const water = await fs.readFile(path.join(__dirname, `../templates/water.png`));
            const waterBase64 = `data:image/png;base64,${water.toString('base64')}`;
            const signature = await fs.readFile(path.join(__dirname, `../templates/signature.png`));
            const signatureBase64 = `data:image/png;base64,${signature.toString('base64')}`;
            html = html.replace('{{header}}', headerBase64)
                .replace('{{watermark}}', waterBase64)
                .replace('{{signature}}', signatureBase64)
                .replace('{{rvoe}}', escape(course.rvoe))
                .replace('{{months}}', escape(course.number_quota))
                .replace('{{date_init}}', escape(course.date_init))
                .replace('{{date_end}}', escape(course.date_end))
                .replace('{{whom}}', escape(whom))
                .replace('{{additional_text}}', escape(additional_text))

        }

        const browser = await puppeteer.launch({
            headless: 'new',
            args: ['--no-sandbox']
        });
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0' });
        await page.waitForSelector('img');
        await page.evaluate(async () => {
            const images = Array.from(document.images);
            await Promise.all(images.map(img => {
                if (img.complete) return Promise.resolve();
                return new Promise(resolve => {
                    img.onload = resolve;
                    img.onerror = resolve;
                });
            }));
        });

        const pdf = await page.pdf({
            format: 'A4',
        });
        await browser.close();

        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'inline; filename=certificado.pdf'
        });
        res.status(201).send(pdf);
    } catch (error) {
        return sendError(res, error, 'Fallo al generar documento');
    }
});

module.exports = router;