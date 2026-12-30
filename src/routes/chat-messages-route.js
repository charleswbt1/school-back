const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const ChatMessageDto = require('../dto/chat-message-dto');
const { record, isAdmin, error, sendError } = require('../security/access');
const { conversationFor } = require('../security/resource-scope');
router.post('', auth, async (req, res) => {
    try {
        const conv = await conversationFor(req.user, req.body.conversation_id);
        if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > 4000) throw error(400, 'Mensaje inválido');
        const data = new ChatMessageDto({ conversation_id: conv.id, sender_id: req.user.id, sender_name: req.user.first_name, text: req.body.text.trim(), type: 'text' });
        return res.status(201).json(Repository.formatDates(await Repository.create(data, 'chat-messages', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
router.get('', auth, async (req, res) => {
    try {
        let data;
        if (req.query.id) { const m = await record('chat-messages', req.query.id); await conversationFor(req.user, m.conversation_id); data = [m]; }
        else {
            const conv = await conversationFor(req.user, req.query.conversation_id);
            const filters = [['conversation_id', '==', conv.id]];
            if (req.query.sender_id) filters.push(['sender_id', '==', req.query.sender_id]);
            data = await Repository.query('chat-messages', filters, { field: 'createdAt', direction: 'asc' });
        }
        return res.json(data.map(m => Repository.formatDates(m)));
    } catch (e) { return sendError(res, e); }
});
router.patch('', auth, async (req, res) => {
    try {
        const m = await record('chat-messages', req.query.id);
        await conversationFor(req.user, m.conversation_id);
        if (!isAdmin(req.user) && m.sender_id !== req.user.id) throw error(403, 'No puedes editar mensajes de otro usuario');
        if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > 4000) throw error(400, 'Mensaje inválido');
        return res.json(Repository.formatDates(await Repository.update(m.id, { text: req.body.text.trim() }, 'chat-messages', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
