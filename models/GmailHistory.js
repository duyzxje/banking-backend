const mongoose = require('mongoose');

const gmailHistorySchema = new mongoose.Schema({
  historyId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  lastProcessedAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  lastMessageId: {
    type: String,
    required: true
  },
  messageCount: {
    type: Number,
    default: 1
  },
  stats: {
    totalProcessed: {
      type: Number,
      default: 1
    },
    incomingCount: {
      type: Number,
      default: 0
    },
    outgoingCount: {
      type: Number,
      default: 0
    },
    errorCount: {
      type: Number,
      default: 0
    }
  },
  metadata: {
    gmailEmail: String,
    serverVersion: String,
    environment: String
  }
}, {
  timestamps: true,
  collection: 'gmail_history'
});

// Indexes for efficient queries
gmailHistorySchema.index({ historyId: 1 });
gmailHistorySchema.index({ lastProcessedAt: -1 });

// Static methods
gmailHistorySchema.statics.getLatestHistoryId = async function() {
  const latest = await this.findOne().sort({ lastProcessedAt: -1 });
  return latest ? latest.historyId : null;
};

gmailHistorySchema.statics.updateHistoryId = async function(historyId, messageId, transactionType = 'UNKNOWN') {
  try {
    // Xóa tất cả records cũ
    await this.deleteMany({});
    
    // Tạo record mới
    const newHistory = new this({
      historyId,
      lastMessageId: messageId,
      lastProcessedAt: new Date(),
      messageCount: 1,
      stats: {
        totalProcessed: 1,
        incomingCount: transactionType === 'INCOMING' ? 1 : 0,
        outgoingCount: transactionType === 'OUTGOING' ? 1 : 0,
        errorCount: 0
      },
      metadata: {
        gmailEmail: process.env.GMAIL_USER || 'unknown',
        serverVersion: process.env.npm_package_version || '1.0.0',
        environment: process.env.NODE_ENV || 'development'
      }
    });
    
    await newHistory.save();
    return newHistory;
  } catch (error) {
    console.error('Failed to update historyId:', error);
    throw error;
  }
};

gmailHistorySchema.statics.incrementStats = async function(transactionType = 'UNKNOWN') {
  try {
    const latest = await this.findOne().sort({ lastProcessedAt: -1 });
    if (latest) {
      latest.stats.totalProcessed += 1;
      latest.messageCount += 1;
      
      if (transactionType === 'INCOMING') {
        latest.stats.incomingCount += 1;
      } else if (transactionType === 'OUTGOING') {
        latest.stats.outgoingCount += 1;
      } else if (transactionType === 'ERROR') {
        latest.stats.errorCount += 1;
      }
      
      latest.lastProcessedAt = new Date();
      await latest.save();
      return latest;
    }
  } catch (error) {
    console.error('Failed to increment stats:', error);
  }
};

// Instance methods
gmailHistorySchema.methods.toSummary = function() {
  return {
    historyId: this.historyId,
    lastProcessedAt: this.lastProcessedAt,
    messageCount: this.messageCount,
    stats: this.stats,
    environment: this.metadata.environment
  };
};

module.exports = mongoose.model('GmailHistory', gmailHistorySchema);
