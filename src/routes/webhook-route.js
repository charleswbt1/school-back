const express = require('express');
const router = express.Router();
const stripe = require('../config/stripe');
const Repository = require('../repositories/repository');
const { getDb } = require('../config/firebase');

router.post('/stripe', async (req, res) => {
    let event;
    try {
        if (!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).json({ message: 'Webhook no configurado' });
        event = stripe.webhooks.constructEvent(req.rawBody, req.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);
    } catch (e) { return res.status(400).json({ message: 'Firma inválida' }); }
    try {
        if (event.type !== 'checkout.session.completed' || event.data.object.payment_status !== 'paid') return res.sendStatus(200);
        const session = event.data.object;
        const db = getDb();
        const matches = await Repository.query('payments', [['stripe_id', '==', session.id]], null, 2);
        if (matches.length !== 1) return res.sendStatus(matches.length === 0 ? 200 : 409);
        const ref = db.collection('payments').doc(matches[0].id);
        await db.runTransaction(async tx => {
            const paymentDoc = await tx.get(ref);
            const payment = paymentDoc.data();
            if (!payment || payment.state !== 'active') return;
            if (session.currency !== 'mxn' || session.amount_total !== Math.round(Number(payment.amount) * 100)) throw new Error('Pago no coincide con checkout');
            const studentRef = db.collection('students').doc(payment.student_id);
            const studentDoc = await tx.get(studentRef);
            const student = studentDoc.data();
            if (!student) throw new Error('Alumno no encontrado');
            const courseDoc = await tx.get(db.collection('courses').doc(student.course_id));
            const course = courseDoc.data();
            if (!course || payment.team_id !== course.team_id) throw new Error('Pago fuera del equipo');
            const payments = Array.isArray(student.payments) ? student.payments : [];
            payments.push({ id: 'PAY_' + session.id, amount: payment.amount, type: payment.type, source: 'stripe', date: new Date(), year: String(payment.year), month: String(payment.month), extension: false, url: 'https://storage.googleapis.com/school-source/web/stripe.jpg' });
            let state = student.state;
            if (state === 'pending') {
                const total = payments.filter(p => String(p.year) === String(payment.year) && String(p.month) === String(payment.month)).reduce((s, p) => s + Number(p.amount || 0), 0);
                if (total >= Number(course.offer_cost_inscription) + Number(course.offer_cost_quota)) state = 'active';
            }
            tx.update(studentRef, { payments, state, cost_completed: Number(student.cost_completed || 0) + Number(payment.amount), updatedAt: new Date() });
            tx.update(ref, { state: 'validated', stripe_event_id: event.id, updatedAt: new Date() });
        });
        return res.sendStatus(200);
    } catch (e) { console.error('Webhook Stripe:', e.message); return res.sendStatus(500); }
});
router.get('/fix', async (req, res) => {
    try {
        return res.status(200).json({
            message: 'Migración finalizada',
            results
        });
    } catch (error) {
        return res.status(500).json({
            message: 'Fallo al ejecutar la migración'
        });
    }
});

module.exports = router;
