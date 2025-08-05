const winston = require('winston');
const path = require('path');
const fs = require('fs');

// Custom transport for Telegram
class TelegramTransport extends winston.Transport {
  constructor(options = {}) {
    super(options);
    this.name = 'telegram';
    this.level = options.level || 'info';

    // Lazy load to avoid circular dependency
    this.telegramService = null;
  }

  getTelegramService() {
    if (!this.telegramService) {
      try {
        this.telegramService = require('../services/telegramService');
      } catch (error) {
        // Service not available yet
        return null;
      }
    }
    return this.telegramService;
  }

  log(info, callback) {
    setImmediate(() => {
      this.emit('logged', info);
    });

    // Send to Telegram (only for critical levels)
    if (['error', 'warn'].includes(info.level)) {
      try {
        const telegramService = this.getTelegramService();
        if (telegramService) {
          const { message, level, ...meta } = info;
          telegramService.addLog(level, message, meta);
        }
      } catch (error) {
        // Avoid infinite loop - don't log telegram errors
        console.error('Telegram transport error:', error.message);
      }
    }

    callback();
  }
}

// Create logs directory if it doesn't exist
const logDir = process.env.LOG_FILE_PATH || './logs';
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({
    format: 'YYYY-MM-DD HH:mm:ss'
  }),
  winston.format.errors({ stack: true }),
  winston.format.json()
);

// Define console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({
    format: 'HH:mm:ss'
  }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(meta).length > 0) {
      msg += ` ${JSON.stringify(meta)}`;
    }
    return msg;
  })
);

// Create logger instance
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: logFormat,
  defaultMeta: { service: 'banking-backend' },
  transports: [
    // Error log file
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      maxsize: 5242880, // 5MB
      maxFiles: 5,
      tailable: true
    }),

    // Combined log file
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log'),
      maxsize: 5242880, // 5MB
      maxFiles: 5,
      tailable: true
    }),

    // Gmail polling specific log
    new winston.transports.File({
      filename: path.join(logDir, 'gmail-polling.log'),
      level: 'info',
      maxsize: 5242880, // 5MB
      maxFiles: 3,
      tailable: true,
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      )
    }),

    // Telegram transport for critical logs only
    new TelegramTransport({ level: 'warn' })
  ]
});

// Add console transport for development
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: consoleFormat
  }));
}

// Create specialized loggers for different components
const gmailLogger = winston.createLogger({
  level: 'info',
  format: logFormat,
  defaultMeta: { service: 'gmail-service' },
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'gmail-polling.log'),
      maxsize: 5242880,
      maxFiles: 3,
      tailable: true
    })
  ]
});

const transactionLogger = winston.createLogger({
  level: 'info',
  format: logFormat,
  defaultMeta: { service: 'transaction-service' },
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'transactions.log'),
      maxsize: 5242880,
      maxFiles: 3,
      tailable: true
    })
  ]
});

// Export loggers
module.exports = {
  logger,
  gmailLogger,
  transactionLogger,
  // Default export
  info: logger.info.bind(logger),
  warn: logger.warn.bind(logger),
  error: logger.error.bind(logger),
  debug: logger.debug.bind(logger)
};
