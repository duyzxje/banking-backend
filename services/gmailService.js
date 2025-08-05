const { google } = require('googleapis');
const fs = require('fs').promises;
const path = require('path');
const logger = require('../utils/logger');
const Transaction = require('../models/Transaction');
const GmailHistory = require('../models/GmailHistory');
const emailParser = require('./emailParser');

class GmailService {
  constructor() {
    this.gmail = null;
    this.auth = null;
    this.initialized = false;
    this.lastCheckTime = null;
    this.lastHistoryId = null; // Track historyId for efficient polling
    this.processedMessages = new Set(); // Track processed message IDs
    this.credentials = null;
    this.tokens = null;
  }

  async initialize() {
    try {
      logger.info('Initializing Gmail service...');

      // Load credentials from environment or file
      await this.loadCredentials();

      // Setup OAuth2 client
      this.auth = new google.auth.OAuth2(
        this.credentials.client_id,
        this.credentials.client_secret,
        this.credentials.redirect_uri
      );

      // Load existing tokens or get new ones
      await this.loadTokens();

      // Create Gmail API instance
      this.gmail = google.gmail({ version: 'v1', auth: this.auth });

      // Test the connection
      await this.testConnection();

      // Load saved historyId if available
      await this.loadHistoryId();

      this.initialized = true;
      logger.info('Gmail service initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize Gmail service:', error);
      throw error;
    }
  }

  async loadCredentials() {
    try {
      // Try to load from environment variables first
      if (process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET) {
        this.credentials = {
          client_id: process.env.GMAIL_CLIENT_ID,
          client_secret: process.env.GMAIL_CLIENT_SECRET,
          redirect_uri: process.env.GMAIL_REDIRECT_URI || 'http://localhost:3000/auth/gmail/callback'
        };
        logger.info('Gmail credentials loaded from environment variables');
        return;
      }

      // Try to load from credentials.json file
      const credentialsPath = path.join(process.cwd(), 'credentials.json');
      const credentialsFile = await fs.readFile(credentialsPath, 'utf8');
      const credentials = JSON.parse(credentialsFile);

      this.credentials = credentials.installed || credentials.web;
      logger.info('Gmail credentials loaded from file');
    } catch (error) {
      throw new Error('Gmail credentials not found. Please set environment variables or create credentials.json file');
    }
  }

  async loadTokens() {
    try {
      // Try to load refresh token from environment
      if (process.env.GMAIL_REFRESH_TOKEN && process.env.GMAIL_REFRESH_TOKEN !== 'will_get_this_in_authorization_step') {
        this.tokens = {
          refresh_token: process.env.GMAIL_REFRESH_TOKEN
        };
        this.auth.setCredentials(this.tokens);
        logger.info('Gmail tokens loaded from environment variables');
        return;
      }

      // Try to load from token.json file
      const tokenPath = path.join(process.cwd(), 'token.json');
      const tokenFile = await fs.readFile(tokenPath, 'utf8');
      this.tokens = JSON.parse(tokenFile);
      this.auth.setCredentials(this.tokens);
      logger.info('Gmail tokens loaded from file');
    } catch (error) {
      throw new Error('Gmail tokens not found. Please run the authorization flow first');
    }
  }

  async saveTokens(tokens) {
    try {
      this.tokens = tokens;
      this.auth.setCredentials(tokens);

      // Save to file for persistence
      const tokenPath = path.join(process.cwd(), 'token.json');
      await fs.writeFile(tokenPath, JSON.stringify(tokens, null, 2));

      logger.info('Gmail tokens saved successfully');
    } catch (error) {
      logger.error('Failed to save Gmail tokens:', error);
    }
  }

  async testConnection() {
    try {
      const profile = await this.gmail.users.getProfile({ userId: 'me' });
      logger.info(`Gmail connection test successful. Email: ${profile.data.emailAddress}`);
      return profile.data;
    } catch (error) {
      logger.error('Gmail connection test failed:', error);
      throw error;
    }
  }

  async loadHistoryId() {
    try {
      this.lastHistoryId = await GmailHistory.getLatestHistoryId();
      if (this.lastHistoryId) {
        logger.info(`Loaded historyId from database: ${this.lastHistoryId}`);
      } else {
        logger.debug('No saved historyId found in database, will use timestamp-based polling initially');
      }
    } catch (error) {
      logger.debug('Failed to load historyId from database:', error.message);
    }
  }

  async getProfile() {
    if (!this.initialized) {
      throw new Error('Gmail service not initialized');
    }

    try {
      const response = await this.gmail.users.getProfile({ userId: 'me' });
      return response.data;
    } catch (error) {
      logger.error('Failed to get Gmail profile:', error);
      throw error;
    }
  }

  async checkNewEmails() {
    if (!this.initialized) {
      logger.warn('Gmail service not initialized, skipping email check');
      return;
    }

    try {
      logger.info('Checking for new emails...');

      // Build query to search for specific transaction emails only
      const bankSender = process.env.BANK_EMAIL_SENDER || 'notifications@cake.vn';
      let query = `from:${bankSender} subject:"[CAKE] Thông báo giao dịch thành công"`;

      // Sử dụng historyId nếu có (hiệu quả hơn timestamp)
      if (this.lastHistoryId) {
        logger.info(`Using historyId: ${this.lastHistoryId} for efficient polling`);

        try {
          // Sử dụng history API để lấy changes từ historyId
          const historyResponse = await this.gmail.users.history.list({
            userId: 'me',
            startHistoryId: this.lastHistoryId,
            labelId: 'INBOX',
            historyTypes: ['messageAdded']
          });

          const history = historyResponse.data.history || [];
          const newMessages = [];

          // Extract message IDs từ history
          history.forEach(h => {
            if (h.messagesAdded) {
              h.messagesAdded.forEach(msg => {
                newMessages.push({ id: msg.message.id });
              });
            }
          });

          // Filter messages từ bank sender với subject cụ thể
          const filteredMessages = [];
          for (const msg of newMessages) {
            const messageDetail = await this.gmail.users.messages.get({
              userId: 'me',
              id: msg.id,
              format: 'metadata',
              metadataHeaders: ['From', 'Subject']
            });

            const fromHeader = messageDetail.data.payload.headers.find(h => h.name === 'From');
            const subjectHeader = messageDetail.data.payload.headers.find(h => h.name === 'Subject');

            if (fromHeader && fromHeader.value.includes(bankSender) &&
              subjectHeader && subjectHeader.value === '[CAKE] Thông báo giao dịch thành công') {
              filteredMessages.push(msg);
            }
          }

          logger.info(`Found ${filteredMessages.length} new bank messages via historyId`);

          // Process messages using existing logic
          if (filteredMessages.length > 0) {
            logger.info(`📬 NEW MESSAGE IDs (via historyId):`, filteredMessages.map(m => m.id));

            let processedCount = 0;
            let errorCount = 0;

            for (const message of filteredMessages) {
              try {
                await this.processMessage(message.id);
                processedCount++;
              } catch (error) {
                logger.error(`Failed to process message ${message.id}:`, error);
                errorCount++;
              }
            }

            logger.info(`Email check completed (historyId). Processed: ${processedCount}, Errors: ${errorCount}`);
          }

          this.lastCheckTime = new Date();
          return;

        } catch (historyError) {
          logger.warn('History API failed, falling back to search:', {
            error: historyError.message,
            historyId: this.lastHistoryId,
            code: historyError.code
          });
          // Fall back to search method
        }
      }

      // Fallback: Add date filter if we have a last check time
      if (this.lastCheckTime) {
        const afterDate = Math.floor(this.lastCheckTime.getTime() / 1000);
        query += ` after:${afterDate}`;
      }

      logger.info(`Gmail query: ${query}`);

      // Search for messages
      const response = await this.gmail.users.messages.list({
        userId: 'me',
        q: query,
        maxResults: 50
      });

      // Không cần lưu list response, chỉ cần message IDs

      const messages = response.data.messages || [];
      logger.info(`Found ${messages.length} new messages`);

      if (messages.length > 0) {
        // LOG: Hiển thị message IDs được tìm thấy
        logger.info(`📬 NEW MESSAGE IDs:`, messages.map(m => m.id));
      }

      if (messages.length === 0) {
        this.lastCheckTime = new Date();
        return;
      }

      // Process each message
      let processedCount = 0;
      let errorCount = 0;

      for (const message of messages) {
        try {
          await this.processMessage(message.id);
          processedCount++;
        } catch (error) {
          logger.error(`Failed to process message ${message.id}:`, error);
          errorCount++;
        }
      }

      this.lastCheckTime = new Date();
      logger.info(`Email check completed. Processed: ${processedCount}, Errors: ${errorCount}`);
    } catch (error) {
      logger.error('Failed to check emails:', error);
      throw error;
    }
  }

  async processMessage(messageId) {
    try {
      // In-memory check first (faster)
      if (this.processedMessages.has(messageId)) {
        logger.debug(`Message ${messageId} already processed (in-memory), skipping`);
        return;
      }

      // Database check for persistence across restarts
      const existingTransaction = await Transaction.findOne({ emailId: messageId });
      if (existingTransaction) {
        logger.debug(`Message ${messageId} already processed (database), skipping`);
        this.processedMessages.add(messageId); // Add to in-memory cache
        return;
      }

      // 🔍 BƯỚC 2: Gọi messages.get() để lấy nội dung chi tiết email
      const response = await this.gmail.users.messages.get({
        userId: 'me',
        id: messageId,
        format: 'full'
      });

      const message = response.data;

      logger.debug(`Processing message: ${messageId}`);

      // Extract email metadata
      const headers = message.payload.headers;
      const subject = this.getHeader(headers, 'Subject') || '';
      const from = this.getHeader(headers, 'From') || '';
      const date = this.getHeader(headers, 'Date') || '';

      // Get email body
      const body = this.extractEmailBody(message.payload);

      // Parse transaction data
      const transactionData = await emailParser.parseTransactionEmail({
        subject,
        from,
        date,
        body,
        messageId
      });

      // LOG: Hiển thị JSON structure của parsed data
      // Kiểm tra nếu parser trả về null (OUTGOING transaction bị skip)
      if (transactionData === null) {
        logger.info(`⏭️ Transaction skipped for email ${messageId} - not saving to database`);

        // Vẫn cần update historyId cho OUTGOING transactions
        if (message.historyId) {
          this.lastHistoryId = message.historyId;
          logger.debug(`Updated historyId to: ${this.lastHistoryId} (OUTGOING)`);

          // Persist historyId to database
          try {
            await GmailHistory.updateHistoryId(this.lastHistoryId, messageId, 'OUTGOING');
            logger.debug(`HistoryId saved to database: ${this.lastHistoryId}`);
          } catch (writeError) {
            logger.debug('Failed to save historyId to database:', writeError.message);
          }
        }

        // Mark message as processed even if skipped
        this.processedMessages.add(messageId);

        return; // Không lưu vào DB
      }

      logger.info(`📧 PARSED EMAIL DATA for ${messageId}:`, {
        emailMetadata: {
          subject,
          from,
          date,
          messageId
        },
        parsedTransaction: transactionData
      });

      // Create transaction record (tối ưu dung lượng)
      const transaction = new Transaction({
        emailId: messageId,
        emailSubject: subject,
        emailDate: new Date(date),
        emailSender: from,
        historyId: message.historyId, // Lưu historyId của message
        // Tạm thời lưu rawEmailContent để debug
        rawEmailContent: body,
        ...transactionData
      });

      await transaction.save();

      // LOG: Hiển thị JSON structure của transaction đã lưu
      logger.info(`💾 SAVED TRANSACTION JSON:`, transaction.toJSON());

      logger.info(`Transaction created from email ${messageId}: ${transactionData.amount} ${transactionData.currency}`);

      // Send Telegram notification for new transaction
      try {
        const telegramService = require('./telegramService');
        await telegramService.sendTransactionNotification(transaction);
      } catch (telegramError) {
        logger.debug('Failed to send Telegram notification:', telegramError.message);
      }

      // Update historyId for efficient future polling
      if (message.historyId) {
        this.lastHistoryId = message.historyId;
        logger.debug(`Updated historyId to: ${this.lastHistoryId}`);

        // Persist historyId to database
        try {
          await GmailHistory.updateHistoryId(this.lastHistoryId, messageId, 'INCOMING');
          logger.debug(`HistoryId saved to database: ${this.lastHistoryId}`);
        } catch (writeError) {
          logger.debug('Failed to save historyId to database:', writeError.message);
        }
      }

      // Mark message as processed
      this.processedMessages.add(messageId);

    } catch (error) {
      logger.error(`Failed to process message ${messageId}:`, error);

      // Create error record
      try {
        const errorTransaction = new Transaction({
          emailId: messageId,
          emailSubject: 'Parse Error',
          emailDate: new Date(),
          emailSender: 'unknown',
          rawEmailContent: 'Error processing message', // Không có body trong scope
          status: 'ERROR',
          parsedSuccessfully: false,
          parseError: error.message,
          amount: 0 // Required field
        });
        await errorTransaction.save();
      } catch (saveError) {
        logger.error('Failed to save error transaction:', saveError);
      }

      throw error;
    }
  }

  getHeader(headers, name) {
    const header = headers.find(h => h.name.toLowerCase() === name.toLowerCase());
    return header ? header.value : null;
  }

  extractEmailBody(payload) {
    let body = '';

    if (payload.body && payload.body.data) {
      body = Buffer.from(payload.body.data, 'base64').toString('utf-8');
    } else if (payload.parts) {
      for (const part of payload.parts) {
        if (part.mimeType === 'text/plain' && part.body && part.body.data) {
          body += Buffer.from(part.body.data, 'base64').toString('utf-8');
        } else if (part.mimeType === 'text/html' && part.body && part.body.data && !body) {
          // Use HTML as fallback if no plain text
          body = Buffer.from(part.body.data, 'base64').toString('utf-8');
        } else if (part.parts) {
          // Recursive search in nested parts
          body += this.extractEmailBody(part);
        }
      }
    }

    return body;
  }

  isInitialized() {
    return this.initialized;
  }

  getAuthUrl() {
    if (!this.auth) {
      throw new Error('OAuth2 client not initialized');
    }

    const scopes = ['https://www.googleapis.com/auth/gmail.readonly'];

    return this.auth.generateAuthUrl({
      access_type: 'offline',
      scope: scopes,
      prompt: 'consent'
    });
  }

  async getTokenFromCode(code) {
    if (!this.auth) {
      throw new Error('OAuth2 client not initialized');
    }

    try {
      const { tokens } = await this.auth.getToken(code);
      await this.saveTokens(tokens);
      return tokens;
    } catch (error) {
      logger.error('Failed to get token from code:', error);
      throw error;
    }
  }
}

// Create singleton instance
const gmailService = new GmailService();

module.exports = gmailService;
