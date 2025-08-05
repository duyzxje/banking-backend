const express = require('express');
const Transaction = require('../models/Transaction');
const logger = require('../utils/logger');
const { requirePermission } = require('../middleware/auth');

const router = express.Router();

// Get all transactions with pagination and filtering
router.get('/', requirePermission('view_transactions'), async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      dateFrom,
      dateTo,
      transactionType,
      minAmount,
      maxAmount,
      search,
      status,
      senderBank,
      sortBy = 'transactionTime',
      sortOrder = 'desc'
    } = req.query;

    // Build filter object
    const filter = {};

    // Date range filter
    if (dateFrom || dateTo) {
      filter.transactionTime = {};
      if (dateFrom) filter.transactionTime.$gte = new Date(dateFrom);
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        filter.transactionTime.$lte = endDate;
      }
    }

    // Transaction type filter
    if (transactionType && transactionType !== 'ALL') {
      filter.transactionType = transactionType;
    }

    // Amount range filter
    if (minAmount || maxAmount) {
      filter.amount = {};
      if (minAmount) filter.amount.$gte = parseFloat(minAmount);
      if (maxAmount) filter.amount.$lte = parseFloat(maxAmount);
    }

    // Status filter
    if (status && status !== 'ALL') {
      filter.status = status;
    }

    // Sender bank filter
    if (senderBank) {
      filter.senderBank = senderBank;
    }

    // Search filter (search in description, sender name, etc.)
    if (search) {
      filter.$or = [
        { description: { $regex: search, $options: 'i' } },
        { senderName: { $regex: search, $options: 'i' } },
        { receiverName: { $regex: search, $options: 'i' } },
        { transactionId: { $regex: search, $options: 'i' } },
        { senderAccount: { $regex: search, $options: 'i' } },
        { receiverAccount: { $regex: search, $options: 'i' } },
        { emailSubject: { $regex: search, $options: 'i' } }
      ];
    }

    // Pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const limitNum = parseInt(limit);

    // Sort options
    const sortOptions = {};
    sortOptions[sortBy] = sortOrder === 'desc' ? -1 : 1;

    // Execute query
    const [transactions, totalCount] = await Promise.all([
      Transaction.find(filter)
        .sort(sortOptions)
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Transaction.countDocuments(filter)
    ]);

    // Calculate pagination info
    const totalPages = Math.ceil(totalCount / limitNum);
    const hasNextPage = page < totalPages;
    const hasPrevPage = page > 1;

    res.json({
      success: true,
      transactions,
      pagination: {
        currentPage: parseInt(page),
        totalPages,
        totalCount,
        hasNext: hasNextPage,
        hasPrev: hasPrevPage,
        limit: limitNum
      },
      filters: {
        startDate,
        endDate,
        transactionType,
        minAmount,
        maxAmount,
        search,
        status,
        sortBy,
        sortOrder
      }
    });
  } catch (error) {
    logger.error('Get transactions error:', error);
    res.status(500).json({
      error: 'Failed to fetch transactions',
      message: 'An error occurred while fetching transactions'
    });
  }
});

// Get single transaction by ID
router.get('/:id', requirePermission('view_transactions'), async (req, res) => {
  try {
    const transaction = await Transaction.findById(req.params.id);

    if (!transaction) {
      return res.status(404).json({
        error: 'Transaction not found',
        message: 'The requested transaction does not exist'
      });
    }

    res.json({ transaction });
  } catch (error) {
    logger.error('Get transaction error:', error);
    res.status(500).json({
      error: 'Failed to fetch transaction',
      message: 'An error occurred while fetching the transaction'
    });
  }
});

// Get transaction statistics
router.get('/stats/summary', requirePermission('view_transactions'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    // Build date filter
    const dateFilter = {};
    if (startDate || endDate) {
      dateFilter.emailDate = {};
      if (startDate) dateFilter.emailDate.$gte = new Date(startDate);
      if (endDate) dateFilter.emailDate.$lte = new Date(endDate);
    }

    // Get basic counts
    const [
      totalTransactions,
      processedTransactions,
      errorTransactions,
      incomingTransactions,
      outgoingTransactions
    ] = await Promise.all([
      Transaction.countDocuments(dateFilter),
      Transaction.countDocuments({ ...dateFilter, status: 'PROCESSED' }),
      Transaction.countDocuments({ ...dateFilter, status: 'ERROR' }),
      Transaction.countDocuments({ ...dateFilter, transactionType: 'INCOMING' }),
      Transaction.countDocuments({ ...dateFilter, transactionType: 'OUTGOING' })
    ]);

    // Get amount statistics
    const amountStats = await Transaction.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: '$amount' },
          avgAmount: { $avg: '$amount' },
          minAmount: { $min: '$amount' },
          maxAmount: { $max: '$amount' }
        }
      }
    ]);

    // Get amount by transaction type
    const amountByType = await Transaction.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: '$transactionType',
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' },
          avgAmount: { $avg: '$amount' }
        }
      }
    ]);

    // Get daily transaction counts for the last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const dailyStats = await Transaction.aggregate([
      {
        $match: {
          emailDate: { $gte: thirtyDaysAgo }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$emailDate'
            }
          },
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' }
        }
      },
      { $sort: { '_id': 1 } }
    ]);

    const stats = {
      summary: {
        totalTransactions,
        processedTransactions,
        errorTransactions,
        successRate: totalTransactions > 0 ? ((processedTransactions / totalTransactions) * 100).toFixed(2) : 0
      },
      transactionTypes: {
        incoming: incomingTransactions,
        outgoing: outgoingTransactions
      },
      amounts: amountStats[0] || {
        totalAmount: 0,
        avgAmount: 0,
        minAmount: 0,
        maxAmount: 0
      },
      amountByType,
      dailyStats,
      dateRange: {
        startDate,
        endDate
      }
    };

    res.json(stats);
  } catch (error) {
    logger.error('Get transaction stats error:', error);
    res.status(500).json({
      error: 'Failed to fetch transaction statistics',
      message: 'An error occurred while fetching statistics'
    });
  }
});

// Export transactions (CSV format)
router.get('/export/csv', requirePermission('export_transactions'), async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      transactionType,
      status
    } = req.query;

    // Build filter
    const filter = {};
    if (startDate || endDate) {
      filter.emailDate = {};
      if (startDate) filter.emailDate.$gte = new Date(startDate);
      if (endDate) filter.emailDate.$lte = new Date(endDate);
    }
    if (transactionType && transactionType !== 'ALL') {
      filter.transactionType = transactionType;
    }
    if (status && status !== 'ALL') {
      filter.status = status;
    }

    // Get transactions
    const transactions = await Transaction.find(filter)
      .sort({ emailDate: -1 })
      .lean();

    // Generate CSV content
    const csvHeaders = [
      'Date',
      'Type',
      'Amount',
      'Currency',
      'Sender',
      'Receiver',
      'Description',
      'Status',
      'Bank',
      'Transaction ID'
    ];

    const csvRows = transactions.map(t => [
      t.emailDate ? t.emailDate.toISOString().split('T')[0] : '',
      t.transactionType || '',
      t.amount || 0,
      t.currency || 'VND',
      t.senderName || '',
      t.receiverName || '',
      (t.description || '').replace(/"/g, '""'), // Escape quotes
      t.status || '',
      t.bankName || '',
      t.transactionId || ''
    ]);

    // Create CSV content
    const csvContent = [
      csvHeaders.join(','),
      ...csvRows.map(row => row.map(field => `"${field}"`).join(','))
    ].join('\n');

    // Set response headers
    const filename = `transactions_${new Date().toISOString().split('T')[0]}.csv`;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    logger.info(`Transaction export requested by user: ${req.user.email}, count: ${transactions.length}`);

    res.send(csvContent);
  } catch (error) {
    logger.error('Export transactions error:', error);
    res.status(500).json({
      error: 'Failed to export transactions',
      message: 'An error occurred while exporting transactions'
    });
  }
});

// Update transaction (admin only)
router.put('/:id', requirePermission('manage_settings'), async (req, res) => {
  try {
    const { description, tags, notes, status } = req.body;

    const transaction = await Transaction.findById(req.params.id);

    if (!transaction) {
      return res.status(404).json({
        error: 'Transaction not found',
        message: 'The requested transaction does not exist'
      });
    }

    // Update allowed fields
    if (description !== undefined) transaction.description = description;
    if (tags !== undefined) transaction.tags = tags;
    if (notes !== undefined) transaction.notes = notes;
    if (status !== undefined) transaction.status = status;

    await transaction.save();

    logger.info(`Transaction ${transaction._id} updated by user: ${req.user.email}`);

    res.json({
      message: 'Transaction updated successfully',
      transaction
    });
  } catch (error) {
    logger.error('Update transaction error:', error);
    res.status(500).json({
      error: 'Failed to update transaction',
      message: 'An error occurred while updating the transaction'
    });
  }
});

// Get transaction statistics
router.get('/stats', requirePermission('view_transactions'), async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Total transactions
    const totalTransactions = await Transaction.countDocuments();

    // Total incoming amount
    const incomingStats = await Transaction.aggregate([
      { $match: { transactionType: 'INCOMING' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalIncoming = incomingStats[0]?.total || 0;

    // Today's transactions
    const todayTransactions = await Transaction.countDocuments({
      transactionTime: { $gte: today, $lt: tomorrow }
    });

    // Today's amount
    const todayStats = await Transaction.aggregate([
      {
        $match: {
          transactionTime: { $gte: today, $lt: tomorrow },
          transactionType: 'INCOMING'
        }
      },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const todayAmount = todayStats[0]?.total || 0;

    // Recent transactions by bank
    const bankStats = await Transaction.aggregate([
      { $match: { transactionType: 'INCOMING' } },
      { $group: { _id: '$senderBank', count: { $sum: 1 }, total: { $sum: '$amount' } } },
      { $sort: { count: -1 } },
      { $limit: 5 }
    ]);

    res.json({
      success: true,
      stats: {
        totalTransactions,
        totalIncoming,
        todayTransactions,
        todayAmount,
        bankStats
      }
    });

  } catch (error) {
    logger.error('Get stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi khi tải thống kê'
    });
  }
});

module.exports = router;
