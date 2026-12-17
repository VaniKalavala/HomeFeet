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

// HomeFeet balance: paid / used / refundable, top-ups and refund requests.
const balance = require('../lib/balance');
const owner = (handler) => async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    if (!team.canManageTeam(ws)) return res.status(403).json({ error: 'Only the account owner (or a team admin) can do this' });
    await handler(req, res, ws);
  } catch (err) {
    if (!err.status) console.error('[balance]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong. Please try again.' });
  }
};
router.get('/my-balance', owner(async (_req, res, ws) => res.json(await balance.statement(ws.builder._id))));
router.post('/my-balance/topup', owner(async (req, res, ws) => res.json(await balance.createTopupOrder(ws.builder._id, req.body?.amount))));
router.post('/my-balance/topup/verify', owner(async (req, res, ws) => {
  const { amount } = await balance.verifyTopup(ws.builder._id, req.body || {});
  res.json({ added: amount, statement: await balance.statement(ws.builder._id) });
}));
// GST tax invoices / credit notes and the builder's GST details.
router.get('/my-invoices', owner(async (_req, res, ws) => {
  const gst = require('../lib/gstInvoices');
  const User = require('../models/User');
  const u = await User.findById(ws.builder._id).select('gstDetails builderCompanyName').lean();
  res.json({ documents: await gst.documentsFor(ws.builder._id), gstDetails: u?.gstDetails || {}, company: u?.builderCompanyName || '', invoicesFrom: gst.INVOICE_FROM });
}));
router.put('/my-gst-details', owner(async (req, res, ws) => {
  res.json({ gstDetails: await require('../lib/gstInvoices').saveBuyerDetails(ws.builder._id, req.body || {}) });
}));
router.post('/my-balance/stop-campaign', owner(async (req, res, ws) => {
  const mode = req.body?.mode === 'pause' ? 'pause' : 'end';
  const c = await balance.stopCampaign(ws.builder._id, req.body?.campaignId, req.body?.reason, ws.user._id, mode);
  res.json({
    statement: await balance.statement(ws.builder._id),
    message: mode === 'pause'
      ? `${c.projectName || 'The campaign'} is paused. Your money stays with HomeFeet: resume it any time.`
      : `${c.projectName || 'The campaign'} is stopped. Its unspent ad budget is taken off your next ad campaign, or refunded if you ask (from 14 days after the campaign payment).`
  });
}));
router.post('/my-balance/resume-campaign', owner(async (req, res, ws) => {
  const c = await balance.resumeCampaign(ws.builder._id, req.body?.campaignId);
  res.json({ statement: await balance.statement(ws.builder._id), message: `${c.projectName || 'The campaign'} is running again.` });
}));
router.post('/my-balance/refund', owner(async (_req, res, ws) => {
  await balance.requestRefund(ws.builder._id, ws.user._id);
  res.json({ statement: await balance.statement(ws.builder._id), message: 'Refund asked. HomeFeet checks the final ad spend and refunds within 2 working days.' });
}));

module.exports = router;
