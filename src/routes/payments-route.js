const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const stripe = require('../config/stripe');
const Repository = require('../repositories/repository');
const PaymentDto = require('../dto/payment-dto.js');

router.post('/account', authenticateToken, async (req, res) => {
    try {
        const { school_id, school_email } = req.body;
        ensureTeam(req.user, school_id);
        await record('teams', school_id);
        if (!school_email || !school_id) {
            throw new Error(`campos faltantes`)
        }
        const account = await stripe.accounts.create({
            type: 'express',
            country: 'MX',
            email: school_email,
            business_type: 'company',
            capabilities: {
                card_payments: {
                    requested: true
                },
                transfers: {
                    requested: true
                }
            },
            metadata: {
                school_id
            }
        });
        const accountLink = await stripe.accountLinks.create({
            account: account.id,
            refresh_url: "https://iuc-conecta.com/home/success.html",
            return_url: "https://iuc-conecta.com/home/result.html",
            type: "account_onboarding"
        });

        res.json({
            url: accountLink.url
        });
    } catch (error) {
        console.error('payments account', error);
        res.status(500).json({ message: 'Fallo al generar cuenta' });
    }
});
router.post('/checkout', authenticateToken, async (req, res) => {
    try {
        const { student_id, amount, year, month, type } = req.body;
        const student = await studentFor(req.user, student_id);
        if (student.user_id !== req.user.id && !isAdmin(req.user)) throw accessError(403, 'No tienes acceso al pago');
        const user = await Repository.getById(student.user_id, 'users');
        const course = await record('courses', student.course_id);
        const team = await record('teams', course.team_id);
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) throw accessError(400, 'Importe inválido');

        const amountInCents = Math.round(Number(amount) * 100);
        const platformFeePercentage = 0.04;
        const applicationFee = Math.round(amountInCents * platformFeePercentage) + 400;

        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            mode: 'payment',
            payment_intent_data: {
                application_fee_amount: applicationFee,
                transfer_data: {
                    destination: team.stripe_id
                }
            },
            line_items: [
                {
                    price_data: {
                        currency: "mxn",
                        product_data: {
                            name: 'IUC Conecta',
                            description: type
                        },
                        unit_amount: amountInCents
                    },
                    quantity: 1
                }
            ],
            success_url: `https://iuc-conecta.com/home/success.html?student_id=${student_id}`,
            cancel_url: 'https://iuc-conecta.com/home/result.html?state=cancel'
        });
        const payment = {
            stripe_id: session.id,
            stripe_data: session,
            student_id: student_id,
            team_id: course.team_id,
            amount: Number(amount),
            year: year,
            month: month,
            type: type
        }
        await Repository.create(payment, 'payments');
        res.json({ url: session.url });
    } catch (error) {
        return sendError(res, error, 'Fallo al iniciar pago');
    }
});

router.get('/info', authenticateToken, async (req, res) => {
    try {
        const team = await record('teams', req.query.team_id || req.user.team_id);
        ensureTeam(req.user, team.id);
        const account = await stripe.accounts.retrieve(team.stripe_id);
        return res.json({ charges_enabled: account.charges_enabled, payouts_enabled: account.payouts_enabled, capabilities: account.capabilities });
    } catch (e) { return sendError(res, e); }
});

module.exports = router;