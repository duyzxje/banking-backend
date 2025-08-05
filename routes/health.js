const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const logger = require('../utils/logger');
const Transaction = require('../models/Transaction');

// Basic health check
router.get('/', async (req, res) => {
  try {
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV,
      version: '1.0.0'
    };

    res.json(health);
  } catch (error) {
    logger.error('Health check error:', error);
    res.status(500).json({
      status: 'unhealthy',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Detailed health check
router.get('/detailed', async (req, res) => {
  try {
    const startTime = Date.now();
    
    // Check database connection
    const dbStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
    
    // Check database response time
    const dbStartTime = Date.now();
    await mongoose.connection.db.admin().ping();
    const dbResponseTime = Date.now() - dbStartTime;
    
    // Get recent transaction count
    const recentTransactions = await Transaction.countDocuments({
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
    });
    
    // Get last processed transaction
    const lastTransaction = await Transaction.findOne(
      { status: 'PROCESSED' },
      { emailDate: 1, createdAt: 1 },
      { sort: { createdAt: -1 } }
    );
    
    // Memory usage
    const memUsage = process.memoryUsage();
    
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      responseTime: Date.now() - startTime,
      
      // System info
      system: {
        uptime: process.uptime(),
        environment: process.env.NODE_ENV,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch
      },
      
      // Memory info
      memory: {
        rss: Math.round(memUsage.rss / 1024 / 1024), // MB
        heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024), // MB
        heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024), // MB
        external: Math.round(memUsage.external / 1024 / 1024) // MB
      },
      
      // Database info
      database: {
        status: dbStatus,
        responseTime: dbResponseTime,
        name: mongoose.connection.name,
        host: mongoose.connection.host,
        port: mongoose.connection.port
      },
      
      // Application metrics
      metrics: {
        recentTransactions24h: recentTransactions,
        lastTransactionProcessed: lastTransaction ? {
          emailDate: lastTransaction.emailDate,
          processedAt: lastTransaction.createdAt,
          ageMinutes: Math.round((Date.now() - lastTransaction.createdAt) / 1000 / 60)
        } : null,
        pollingInterval: process.env.POLLING_INTERVAL_SECONDS || 30
      }
    };

    res.json(health);
  } catch (error) {
    logger.error('Detailed health check error:', error);
    res.status(500).json({
      status: 'unhealthy',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Gmail service health
router.get('/gmail', async (req, res) => {
  try {
    const gmailService = require('../services/gmailService');
    
    const gmailHealth = {
      status: 'checking',
      timestamp: new Date().toISOString()
    };
    
    // Check if Gmail service is initialized
    if (!gmailService.isInitialized()) {
      gmailHealth.status = 'not_initialized';
      gmailHealth.error = 'Gmail service not initialized';
      return res.status(503).json(gmailHealth);
    }
    
    // Try to get profile info (lightweight test)
    try {
      const profile = await gmailService.getProfile();
      gmailHealth.status = 'healthy';
      gmailHealth.profile = {
        emailAddress: profile.emailAddress,
        messagesTotal: profile.messagesTotal,
        threadsTotal: profile.threadsTotal
      };
    } catch (gmailError) {
      gmailHealth.status = 'error';
      gmailHealth.error = gmailError.message;
      gmailHealth.errorCode = gmailError.code;
    }
    
    res.json(gmailHealth);
  } catch (error) {
    logger.error('Gmail health check error:', error);
    res.status(500).json({
      status: 'error',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// System stats
router.get('/stats', async (req, res) => {
  try {
    // Transaction statistics
    const totalTransactions = await Transaction.countDocuments();
    const processedTransactions = await Transaction.countDocuments({ status: 'PROCESSED' });
    const errorTransactions = await Transaction.countDocuments({ status: 'ERROR' });
    
    // Recent activity (last 24 hours)
    const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentActivity = await Transaction.countDocuments({
      createdAt: { $gte: last24h }
    });
    
    // Transaction types breakdown
    const typeStats = await Transaction.aggregate([
      {
        $group: {
          _id: '$transactionType',
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' }
        }
      }
    ]);
    
    // Daily transaction count for last 7 days
    const last7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const dailyStats = await Transaction.aggregate([
      {
        $match: {
          createdAt: { $gte: last7Days }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$createdAt'
            }
          },
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' }
        }
      },
      {
        $sort: { '_id': 1 }
      }
    ]);
    
    const stats = {
      timestamp: new Date().toISOString(),
      transactions: {
        total: totalTransactions,
        processed: processedTransactions,
        errors: errorTransactions,
        successRate: totalTransactions > 0 ? ((processedTransactions / totalTransactions) * 100).toFixed(2) : 0,
        recent24h: recentActivity
      },
      breakdown: {
        byType: typeStats,
        daily: dailyStats
      }
    };
    
    res.json(stats);
  } catch (error) {
    logger.error('Stats error:', error);
    res.status(500).json({
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

module.exports = router;
