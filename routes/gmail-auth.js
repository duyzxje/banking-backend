const express = require('express');
const gmailService = require('../services/gmailService');
const logger = require('../utils/logger');

const router = express.Router();

// Force reprocess recent emails (for debugging JSON structure)
router.post('/reprocess', async (req, res) => {
  try {
    // Reset lastCheckTime to 1 hour ago to reprocess recent emails
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    gmailService.lastCheckTime = oneHourAgo;

    logger.info('🔄 FORCING EMAIL REPROCESS - lastCheckTime reset to:', oneHourAgo);

    // Trigger immediate email check
    await gmailService.checkNewEmails();

    res.json({
      message: 'Email reprocessing triggered - check logs for JSON structure',
      lastCheckTime: oneHourAgo
    });
  } catch (error) {
    logger.error('Failed to reprocess emails:', error);
    res.status(500).json({ error: error.message });
  }
});

// Debug: Check recent transactions
router.get('/debug-transactions', async (req, res) => {
  try {
    const Transaction = require('../models/Transaction');

    const transactions = await Transaction.find()
      .sort({ createdAt: -1 })
      .limit(10)
      .select('amount transactionType status parsedSuccessfully createdAt emailSubject');

    res.json({
      count: transactions.length,
      transactions: transactions.map(t => ({
        amount: t.amount,
        type: t.transactionType,
        status: t.status,
        parsed: t.parsedSuccessfully,
        subject: t.emailSubject,
        createdAt: t.createdAt
      }))
    });

  } catch (error) {
    logger.error('Debug transactions failed:', error);
    res.status(500).json({ error: error.message });
  }
});

// Debug: Check Gmail history
router.get('/debug-history', async (req, res) => {
  try {
    const GmailHistory = require('../models/GmailHistory');

    const history = await GmailHistory.find()
      .sort({ lastProcessedAt: -1 })
      .limit(5);

    const latestHistoryId = await GmailHistory.getLatestHistoryId();

    res.json({
      latestHistoryId,
      count: history.length,
      history: history.map(h => h.toSummary())
    });

  } catch (error) {
    logger.error('Debug history failed:', error);
    res.status(500).json({ error: error.message });
  }
});

// Step 1: Get authorization URL
router.get('/authorize', async (req, res) => {
  try {
    // Initialize Gmail service to get auth client
    await gmailService.loadCredentials();

    const authUrl = gmailService.getAuthUrl();

    res.json({
      message: 'Please visit this URL to authorize the application',
      authUrl: authUrl,
      instructions: [
        '1. Click the URL above',
        '2. Sign in with your Gmail account',
        '3. Grant permissions to the app',
        '4. Copy the authorization code from the redirect URL',
        '5. Use the code in the /callback endpoint'
      ]
    });
  } catch (error) {
    logger.error('Failed to get authorization URL:', error);
    res.status(500).json({
      error: 'Failed to get authorization URL',
      message: error.message
    });
  }
});

// Step 2: Handle authorization callback
router.post('/callback', async (req, res) => {
  try {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({
        error: 'Authorization code required',
        message: 'Please provide the authorization code from Google'
      });
    }

    // Exchange code for tokens
    const tokens = await gmailService.getTokenFromCode(code);

    logger.info('Gmail authorization successful');

    res.json({
      message: 'Gmail authorization successful!',
      tokens: {
        access_token: tokens.access_token ? '[RECEIVED]' : '[NOT_RECEIVED]',
        refresh_token: tokens.refresh_token ? '[RECEIVED]' : '[NOT_RECEIVED]',
        expires_in: tokens.expiry_date
      },
      nextSteps: [
        '1. Copy the refresh_token to your .env file',
        '2. Restart the server',
        '3. Gmail polling will start automatically'
      ]
    });
  } catch (error) {
    logger.error('Failed to handle authorization callback:', error);
    res.status(500).json({
      error: 'Authorization failed',
      message: error.message
    });
  }
});

// Test Gmail connection
router.get('/test', async (req, res) => {
  try {
    if (!gmailService.isInitialized()) {
      await gmailService.initialize();
    }

    const profile = await gmailService.getProfile();

    res.json({
      message: 'Gmail connection successful!',
      profile: {
        emailAddress: profile.emailAddress,
        messagesTotal: profile.messagesTotal,
        threadsTotal: profile.threadsTotal
      }
    });
  } catch (error) {
    logger.error('Gmail test failed:', error);
    res.status(500).json({
      error: 'Gmail test failed',
      message: error.message,
      suggestion: 'Make sure you have completed the authorization flow'
    });
  }
});

// Manual email check
router.post('/check-emails', async (req, res) => {
  try {
    if (!gmailService.isInitialized()) {
      await gmailService.initialize();
    }

    await gmailService.checkNewEmails();

    res.json({
      message: 'Email check completed successfully',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Manual email check failed:', error);
    res.status(500).json({
      error: 'Email check failed',
      message: error.message
    });
  }
});

module.exports = router;
