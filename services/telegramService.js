const axios = require('axios');
const logger = require('../utils/logger');

class TelegramService {
  constructor() {
    this.botToken = process.env.TELEGRAM_BOT_TOKEN;
    this.chatId = process.env.TELEGRAM_CHAT_ID;
    this.logQueue = [];
    this.queueTimer = null;
    this.queueInterval = 10000; // 10 seconds
    this.maxMessageLength = 4000; // Telegram limit is 4096, leave some buffer
    this.enabled = false;

    this.init();
  }

  init() {
    if (!this.botToken || !this.chatId) {
      logger.debug('Telegram bot not configured (missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID)');
      return;
    }

    this.enabled = true;
    logger.info(`Telegram bot initialized. Chat ID: ${this.chatId}`);

    // Test connection
    this.testConnection();
  }

  async testConnection() {
    try {
      const response = await axios.get(`https://api.telegram.org/bot${this.botToken}/getMe`);
      if (response.data.ok) {
        logger.info(`Telegram bot connected: @${response.data.result.username}`);

        // Send startup message
        await this.sendMessage('🚀 Banking Notification Bot Started\n' +
          `Environment: ${process.env.NODE_ENV || 'development'}\n` +
          `Time: ${new Date().toLocaleString('vi-VN')}`);
      }
    } catch (error) {
      logger.error('Telegram bot connection test failed:', error.message);
      this.enabled = false;
    }
  }

  addLog(level, message, meta = {}) {
    if (!this.enabled) return;

    const timestamp = new Date().toLocaleString('vi-VN');
    const emoji = this.getLevelEmoji(level);

    // Format log entry
    let logEntry = `${emoji} [${timestamp}] ${level.toUpperCase()}: ${message}`;

    // Add metadata if present
    if (meta && Object.keys(meta).length > 0) {
      const metaStr = Object.entries(meta)
        .filter(([key, value]) => key !== 'service' && value !== undefined)
        .map(([key, value]) => `${key}: ${value}`)
        .join(', ');

      if (metaStr) {
        logEntry += `\n   📋 ${metaStr}`;
      }
    }

    this.logQueue.push(logEntry);

    // Only start timer if not already running
    if (!this.queueTimer) {
      this.queueTimer = setTimeout(() => {
        this.flushLogs();
      }, this.queueInterval);
    }
  }

  getLevelEmoji(level) {
    const emojis = {
      error: '🔴',
      warn: '🟡',
      info: '🔵',
      debug: '⚪',
      success: '🟢'
    };
    return emojis[level.toLowerCase()] || '⚪';
  }

  async flushLogs() {
    if (this.logQueue.length === 0) return;

    try {
      // Group logs into messages that fit Telegram's limit
      const messages = this.groupLogsIntoMessages();

      for (const message of messages) {
        await this.sendMessage(message);
        // Small delay between messages to avoid rate limiting
        if (messages.length > 1) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }

      logger.debug(`Sent ${this.logQueue.length} logs to Telegram in ${messages.length} message(s)`);

    } catch (error) {
      logger.error('Failed to send logs to Telegram:', error.message);
    } finally {
      // Clear queue and timer
      this.logQueue = [];
      this.queueTimer = null;
    }
  }

  groupLogsIntoMessages() {
    const messages = [];
    let currentMessage = '';

    for (const logEntry of this.logQueue) {
      // Check if adding this log would exceed the limit
      const testMessage = currentMessage + (currentMessage ? '\n' : '') + logEntry;

      if (testMessage.length > this.maxMessageLength && currentMessage) {
        // Save current message and start a new one
        messages.push(currentMessage);
        currentMessage = logEntry;
      } else {
        currentMessage = testMessage;
      }
    }

    // Add the last message if it has content
    if (currentMessage) {
      messages.push(currentMessage);
    }

    return messages;
  }

  async sendMessage(text) {
    if (!this.enabled) return;

    try {
      const response = await axios.post(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        chat_id: this.chatId,
        text: text,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      });

      return response.data;
    } catch (error) {
      // Don't log to avoid infinite loop
      console.error('Telegram send message failed:', error.response?.data || error.message);
      throw error;
    }
  }

  // Manual send for important notifications
  async sendImportantNotification(title, details = {}) {
    if (!this.enabled) return;

    const timestamp = new Date().toLocaleString('vi-VN');
    let message = `🚨 <b>${title}</b>\n`;
    message += `⏰ ${timestamp}\n\n`;

    // Add details
    for (const [key, value] of Object.entries(details)) {
      if (value !== undefined && value !== null) {
        message += `• <b>${key}:</b> ${value}\n`;
      }
    }

    try {
      await this.sendMessage(message);
    } catch (error) {
      logger.error('Failed to send important notification:', error.message);
    }
  }

  // Send transaction notification
  async sendTransactionNotification(transaction) {
    if (!this.enabled) return;

    const emoji = transaction.transactionType === 'INCOMING' ? '💰' : '💸';
    const amount = new Intl.NumberFormat('vi-VN').format(Math.abs(transaction.amount));

    const message = `${emoji} <b>Giao dịch mới</b>\n` +
      `💵 Số tiền: ${amount} ${transaction.currency}\n` +
      `👤 Người gửi: ${transaction.senderName || 'N/A'}\n` +
      `🏦 Ngân hàng: ${transaction.senderBank || 'N/A'}\n` +
      `📝 Nội dung: ${transaction.description || 'N/A'}\n` +
      `🔢 Mã GD: ${transaction.transactionId}\n` +
      `⏰ ${new Date(transaction.transactionTime).toLocaleString('vi-VN')}`;

    try {
      await this.sendMessage(message);
    } catch (error) {
      logger.error('Failed to send transaction notification:', error.message);
    }
  }

  // Graceful shutdown
  async shutdown() {
    if (this.queueTimer) {
      clearTimeout(this.queueTimer);
      await this.flushLogs(); // Send remaining logs
    }

    if (this.enabled) {
      await this.sendMessage('🛑 Banking Notification Bot Stopped\n' +
        `Time: ${new Date().toLocaleString('vi-VN')}`);
    }
  }
}

// Singleton instance
const telegramService = new TelegramService();

module.exports = telegramService;
