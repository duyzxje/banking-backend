const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const cron = require('node-cron');

// Load environment variables
dotenv.config();

// Import services and routes
const logger = require('./utils/logger');
const connectDB = require('./config/database');
const authRoutes = require('./routes/auth');
const transactionRoutes = require('./routes/transactions');
const healthRoutes = require('./routes/health');
const gmailAuthRoutes = require('./routes/gmail-auth');
const gmailService = require('./services/gmailService');
const { authenticateToken } = require('./middleware/auth');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path} - ${req.ip}`);
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/transactions', authenticateToken, transactionRoutes);
app.use('/api/health', healthRoutes);
app.use('/api/gmail', gmailAuthRoutes);

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'Banking Notification Backend API',
    version: '1.0.0',
    status: 'running',
    timestamp: new Date().toISOString()
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Route not found',
    path: req.originalUrl
  });
});

// Gmail polling cron job
let pollingJob = null;

function startGmailPolling() {
  const interval = process.env.POLLING_INTERVAL_SECONDS || 30;

  // Run every X seconds
  pollingJob = cron.schedule(`*/${interval} * * * * *`, async () => {
    try {
      logger.info('Starting Gmail polling...');
      await gmailService.checkNewEmails();
      logger.info('Gmail polling completed');
    } catch (error) {
      logger.error('Gmail polling error:', error);
    }
  }, {
    scheduled: false // Don't start immediately
  });

  logger.info(`Gmail polling scheduled every ${interval} seconds`);
  return pollingJob;
}

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  if (pollingJob) {
    pollingJob.stop();
  }
  process.exit(0);
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  if (pollingJob) {
    pollingJob.stop();
  }
  process.exit(0);
});

// Start server
async function startServer() {
  try {
    // Connect to database
    await connectDB();

    // Initialize Gmail service (optional - sẽ skip nếu chưa có token)
    try {
      await gmailService.initialize();

      // Start polling nếu Gmail service khởi tạo thành công
      const job = startGmailPolling();
      job.start();
      logger.info('Gmail polling started successfully');
    } catch (error) {
      logger.warn('Gmail service not initialized - authorization required');
      logger.info('Visit /api/gmail/authorize to setup Gmail API');
    }

    // Start HTTP server
    app.listen(PORT, () => {
      logger.info(`Server running on port ${PORT}`);
      logger.info(`Environment: ${process.env.NODE_ENV}`);
      logger.info(`Gmail polling: ${process.env.POLLING_INTERVAL_SECONDS || 10}s interval`);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Start the application
startServer();

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');

  try {
    // Stop Gmail polling
    if (gmailService) {
      await gmailService.stopPolling();
    }

    // Shutdown Telegram service
    try {
      const telegramService = require('./services/telegramService');
      await telegramService.shutdown();
    } catch (telegramError) {
      logger.debug('Telegram shutdown error:', telegramError.message);
    }

    // Close database connection
    await mongoose.connection.close();
    logger.info('Database connection closed');

    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown:', error);
    process.exit(1);
  }
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down gracefully');

  try {
    // Stop Gmail polling
    if (gmailService) {
      await gmailService.stopPolling();
    }

    // Shutdown Telegram service
    try {
      const telegramService = require('./services/telegramService');
      await telegramService.shutdown();
    } catch (telegramError) {
      logger.debug('Telegram shutdown error:', telegramError.message);
    }

    // Close database connection
    await mongoose.connection.close();
    logger.info('Database connection closed');

    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown:', error);
    process.exit(1);
  }
});

module.exports = app;
