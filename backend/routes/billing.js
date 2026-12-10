// GET /api/my-billing - the account's payment history and running plans.
// Team members see the builder's billing only if they are a team admin.
const express = require('express');
const team = require('../lib/team');
const { billingFor } = require('../lib/billing');

const router = express.Router();

router.get('/my-billing', async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    if (!team.canManageTeam(ws)) return res.status(403).json({ error: 'Only the account owner (or a team admin) can see billing' });
    res.json(await billingFor(ws.builder._id));
  } catch (err) {
    console.error('[billing]', err);
    res.status(500).json({ error: 'Could not load billing' });
  }
});

module.exports = router;
