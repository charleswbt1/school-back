const express = require('express');
const router = express.Router();
const session = require('../security/session');
const auth = require('../config/auth-middleware');
router.post('/login', session.login);
router.post('/logout', session.logout);
router.get('/session', auth, (req, res) => res.json(session.sessionData(req.user)));
router.post('/password', auth, session.password);
module.exports = router;
