const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  // Email metadata
  emailId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  emailSubject: {
    type: String,
    required: true
  },
  emailDate: {
    type: Date,
    required: true,
    index: true
  },
  emailSender: {
    type: String,
    required: true
  },
  historyId: {
    type: String,
    index: true // Index để query nhanh
  },

  // Transaction details
  transactionId: {
    type: String,
    sparse: true, // Allow null but unique if present
    index: true
  },
  amount: {
    type: Number,
    required: true,
    index: true
  },
  currency: {
    type: String,
    default: 'VND'
  },
  transactionType: {
    type: String,
    enum: ['INCOMING', 'OUTGOING', 'UNKNOWN'],
    default: 'UNKNOWN',
    index: true
  },

  // Sender/Receiver information
  senderName: {
    type: String,
    trim: true
  },
  senderAccount: {
    type: String,
    trim: true
  },
  senderBank: {
    type: String,
    trim: true
  },
  receiverName: {
    type: String,
    trim: true
  },
  receiverAccount: {
    type: String,
    trim: true
  },

  // Transaction details
  description: {
    type: String,
    trim: true
  },
  transactionTime: {
    type: Date,
    index: true
  },
  fee: {
    type: Number,
    default: 0
  },
  balance: {
    type: Number
  },
  transactionCategory: {
    type: String,
    trim: true
  },

  // Bank information
  bankName: {
    type: String,
    default: 'CAKE',
    index: true
  },

  // Processing metadata (tối ưu dung lượng)
  rawEmailContent: {
    type: String,
    required: false, // Chỉ lưu khi có lỗi
    select: false    // Không load mặc định
  },
  parsedSuccessfully: {
    type: Boolean,
    default: false,
    index: true
  },
  parseError: {
    type: String,    // Chỉ lưu message, không lưu stack
    select: false    // Không load mặc định
  },

  // Status tracking
  status: {
    type: String,
    enum: ['PENDING', 'PROCESSED', 'ERROR', 'DUPLICATE', 'SKIPPED'],
    default: 'PENDING',
    index: true
  },

  // Timestamps
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  updatedAt: {
    type: Date,
    default: Date.now
  },

  // Additional metadata (optional, để tiết kiệm dung lượng)
  notes: {
    type: String,
    trim: true,
    maxlength: 500  // Giới hạn độ dài
  }
}, {
  timestamps: true, // Automatically manage createdAt and updatedAt
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for better query performance
transactionSchema.index({ emailDate: -1 });
transactionSchema.index({ transactionTime: -1 });
transactionSchema.index({ amount: -1 });
transactionSchema.index({ transactionType: 1, emailDate: -1 });
transactionSchema.index({ bankName: 1, emailDate: -1 });
transactionSchema.index({ status: 1, createdAt: -1 });

// Compound indexes
transactionSchema.index({
  bankName: 1,
  transactionType: 1,
  emailDate: -1
});

// Virtual for formatted amount
transactionSchema.virtual('formattedAmount').get(function () {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: this.currency || 'VND'
  }).format(this.amount);
});

// Virtual for transaction age
transactionSchema.virtual('ageInDays').get(function () {
  const now = new Date();
  const transactionDate = this.transactionTime || this.emailDate;
  const diffTime = Math.abs(now - transactionDate);
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
});

// Pre-save middleware
transactionSchema.pre('save', function (next) {
  this.updatedAt = new Date();

  // Auto-detect transaction type based on keywords
  if (!this.transactionType || this.transactionType === 'UNKNOWN') {
    const content = (this.emailSubject + ' ' + this.description).toLowerCase();
    if (content.includes('nhận') || content.includes('chuyển đến') || content.includes('nạp')) {
      this.transactionType = 'INCOMING';
    } else if (content.includes('chuyển') || content.includes('thanh toán') || content.includes('rút')) {
      this.transactionType = 'OUTGOING';
    }
  }

  next();
});

// Static methods
transactionSchema.statics.findByDateRange = function (startDate, endDate) {
  return this.find({
    emailDate: {
      $gte: startDate,
      $lte: endDate
    }
  }).sort({ emailDate: -1 });
};

transactionSchema.statics.findByAmount = function (minAmount, maxAmount) {
  const query = {};
  if (minAmount !== undefined) query.$gte = minAmount;
  if (maxAmount !== undefined) query.$lte = maxAmount;

  return this.find({ amount: query }).sort({ amount: -1 });
};

transactionSchema.statics.getStatsByType = function () {
  return this.aggregate([
    {
      $group: {
        _id: '$transactionType',
        count: { $sum: 1 },
        totalAmount: { $sum: '$amount' },
        avgAmount: { $avg: '$amount' }
      }
    }
  ]);
};

// Instance methods
transactionSchema.methods.markAsProcessed = function () {
  this.status = 'PROCESSED';
  this.parsedSuccessfully = true;
  // Xóa rawEmailContent để tiết kiệm dung lượng
  this.rawEmailContent = undefined;
  return this.save();
};

transactionSchema.methods.markAsError = function (error) {
  this.status = 'ERROR';
  this.parsedSuccessfully = false;
  this.parseError = error.message || error;
  // Chỉ lưu rawEmailContent khi có lỗi để debug
  return this.save();
};

const Transaction = mongoose.model('Transaction', transactionSchema);

module.exports = Transaction;
