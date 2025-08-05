const logger = require('../utils/logger');

class EmailParser {
  constructor() {
    // CAKE Bank email patterns (dựa trên HTML structure thực tế)
    this.patterns = {
      // Thông tin tài khoản - CAKE HTML format (patterns cải thiện)
      receiverAccount: /Tài khoản nhận[\s\S]*?(\d{10,16})\s*-\s*Tài khoản thanh toán/gi,
      senderAccount: /Tài khoản chuyển[\s\S]*?(\d{10,16})/gi,
      senderName: /Tên người chuyển[\s\S]*?<td[^>]*>\s*([A-Z\s]+(?:IBFT|BANK|IBF)?[A-Z\s]*?)\s*<\/td>/gi,
      senderBank: /Ngân hàng chuyển[\s\S]*?([A-Z]{2,4})(?=\s*<|$)/gi,

      // Thông tin giao dịch - CAKE HTML format
      transactionType: /Loại giao dịch[\s\S]*?<td[^>]*>\s*([A-Za-z\sàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđĐ]+?)\s*<\/td>/gi,
      transactionId: /Mã giao dịch[\s\S]*?(\d{8,12})/gi,
      transactionTime: /Ngày giờ[\s\S]*?(\d{2}\/\d{2}\/\d{4},\s*\d{2}:\d{2}:\d{2})/gi,
      amount: /Số tiền[\s\S]*?([+-])\s*([\d\s,\.]+)\s*đ/gi,
      fee: /Phí giao dịch[\s\S]*?([\d\s,\.]+)\s*đ/gi,
      description: /Nội dung giao dịch[\s\S]*?([A-Z\s]+(?:chuyen tien|chuyển tiền)?[^\n\r<>]*?)(?=\s*<|$)/gi,

      // Patterns cải thiện dựa trên HTML thực tế
      amountImproved: [
        /\+\s*([\d\s,\.]+)\s*đ/gi,
        /Số tiền[\s\S]*?\+\s*([\d\s,\.]+)\s*đ/gi,
        /([0-9,\.]+)[\s]*(?:VND|đ)/gi
      ],

      transactionIdImproved: [
        /Mã giao dịch[\s\S]*?(\d{8,12})/gi,
        /(\d{8,12})/g
      ],

      timeImproved: [
        /Ngày giờ giao dịch[\s\S]*?(\d{2}\/\d{2}\/\d{4},\s*\d{2}:\d{2}:\d{2})/gi,
        /(\d{2}\/\d{2}\/\d{4},?\s*\d{2}:\d{2}:\d{2})/gi,
        /(\d{1,2}\/\d{1,2}\/\d{4}[\s]+\d{1,2}:\d{2}:\d{2})/gi
      ],

      // Patterns cho nội dung giao dịch cải thiện - chỉ lấy sau "Nội dung giao dịch"
      descriptionImproved: [
        /Nội dung giao dịch[\s\S]*?([A-Z\s]+chuyen tien[^\n\r<>]*)/gi,
        /Nội dung giao dịch[\s\S]*?([A-Z\s]+chuyển tiền[^\n\r<>]*)/gi,
        /Nội dung giao dịch[\s\S]*?([^\n\r<>]+?)(?=\s*$|<)/gi,
        /([A-Z\s]+(?:chuyen tien|chuyển tiền)[^\n\r<>]*)/gi
      ],

      // Fallback patterns cho trường hợp khó extract
      senderNameFallback: [
        /MBBANK\s+IBFT/gi,
        /([A-Z]+\s+IBFT)/gi,
        /([A-Z]+\s+IBF)/gi,
        /Tên người chuyển[\s\S]*?([^\n\r<>]+?)(?=\s*Ngân hàng|$)/gi,
        /Tên người chuyển[\s\S]*?([A-Z\s]+)(?=\s*<|Ngân hàng|$)/gi
      ],

      // HTML-specific fallback patterns
      transactionTypeFallback: [
        /Loại giao dịch[\s\S]*?>\s*([^<]+?)\s*</gi,
        /Chuyển tiền[^<]*?([^<\n]+)/gi
      ],

      senderBankFallback: [
        /MBB/gi,
        /MBBANK/gi,
        /Ngân hàng chuyển[\s\S]*?([A-Z]{2,6})(?=\s|<|$)/gi
      ],
      descriptionFallback: [
        /LE ANH DUY chuyen tien/gi,
        /([A-Z\s]+chuyen tien)/gi,
        /Nội dung[\s\S]*?([^\n\r<>]+?)(?=\s*$|<)/gi
      ]
    };

    // Transaction type keywords
    this.transactionTypes = {
      incoming: [
        'nhận tiền', 'chuyển đến', 'nạp tiền', 'receive', 'credit',
        'tiền vào', 'cộng tiền', 'thu tiền'
      ],
      outgoing: [
        'chuyển tiền', 'thanh toán', 'rút tiền', 'transfer', 'debit',
        'tiền ra', 'trừ tiền', 'chi tiền', 'payment'
      ]
    };
  }

  // Xác định giao dịch nhận vào hay chuyển đi
  isIncomingTransaction(content, amount) {
    // Kiểm tra dấu trong content
    const hasPlus = /\+\s*[\d\s,\.]+\s*đ/gi.test(content);
    const hasMinus = /-\s*[\d\s,\.]+\s*đ/gi.test(content);

    logger.debug(`Amount signs - Plus: ${hasPlus}, Minus: ${hasMinus}, Amount: ${amount}`);

    // Nếu có dấu + thì là incoming
    if (hasPlus && !hasMinus) {
      return true;
    }

    // Nếu có dấu - thì là outgoing
    if (hasMinus && !hasPlus) {
      return false;
    }

    // Fallback: dựa vào amount value (nếu âm thì là outgoing)
    return amount > 0;
  }

  // Decode base64 HTML content từ Gmail API (không cần thiết vì gmailService đã decode)
  decodeEmailBody(body) {
    try {
      // Nếu body là base64 encoded (từ Gmail API)
      if (body && typeof body === 'string' && body.length > 100 && !body.includes('<html')) {
        const decoded = Buffer.from(body, 'base64').toString('utf-8');
        logger.debug('Decoded base64 email body');
        return decoded;
      }

      // Nếu đã là HTML text
      return body || '';
    } catch (error) {
      logger.debug('Failed to decode base64 body, using as-is:', error.message);
      return body || '';
    }
  }

  async parseTransactionEmail(emailData) {
    try {
      const { subject, date, body, messageId } = emailData;

      logger.debug(`Parsing email: ${messageId}`);

      // Body đã được decode bởi gmailService, chỉ cần combine với subject
      const fullContent = `${subject}\n${body}`;

      logger.debug(`Email content length: ${fullContent.length}`);

      // Extract amount trước để xác định loại giao dịch
      const amount = this.extractAmount(fullContent);
      const isIncoming = this.isIncomingTransaction(fullContent, amount);

      // DEBUG: Log content snippet để debug
      const contentSnippet = fullContent.substring(0, 500) + '...';
      logger.info(`🔍 DEBUG - Content snippet: ${contentSnippet}`);
      logger.info(`🔍 Transaction type: ${isIncoming ? 'INCOMING (+)' : 'OUTGOING (-)'}, Amount: ${amount}`);

      // CHỈ LƯU GIAO DỊCH NHẬN VÀO
      if (!isIncoming) {
        logger.info(`⏭️ SKIPPING outgoing transaction (amount: ${amount})`);
        // Return null để gmailService biết không cần lưu vào DB
        return null;
      }

      // Extract transaction data cho INCOMING transaction
      const transactionData = {
        // Thông tin cơ bản
        amount: Math.abs(amount), // Đảm bảo amount dương
        currency: 'VND',
        transactionId: this.extractTransactionId(fullContent),
        transactionTime: this.extractTransactionTime(fullContent, date),
        transactionType: 'INCOMING',

        // Thông tin tài khoản (cho giao dịch nhận vào)
        senderName: this.extractSenderName(fullContent),
        senderAccount: this.extractSenderAccount(fullContent),
        senderBank: this.extractSenderBank(fullContent),
        receiverAccount: this.extractReceiverAccount(fullContent),

        // Thông tin giao dịch chi tiết
        description: this.extractDescription(fullContent),
        fee: this.extractFee(fullContent),

        // Loại giao dịch từ email (VD: "Chuyển tiền ngoài CAKE")
        transactionCategory: this.extractTransactionCategory(fullContent),

        // Metadata
        bankName: 'CAKE',
        status: 'PROCESSED',
        parsedSuccessfully: true
      };

      // Validate required fields
      if (!transactionData.amount || transactionData.amount <= 0) {
        throw new Error('Could not extract valid incoming transaction amount');
      }

      // Clean up extracted data
      this.cleanTransactionData(transactionData);

      logger.info(`✅ INCOMING transaction parsed:`, transactionData);

      return transactionData;
    } catch (error) {
      logger.error(`Failed to parse email ${emailData.messageId}:`, error);

      return {
        amount: 0,
        currency: 'VND',
        transactionType: 'UNKNOWN',
        bankName: 'CAKE',
        status: 'ERROR',
        parsedSuccessfully: false,
        parseError: error.message
      };
    }
  }

  extractAmount(content) {
    // Patterns cho cả + và - amounts
    const amountPatterns = [
      /Số tiền[\s\S]*?([+-])\s*([\d\s,\.]+)\s*đ/gi,
      /([+-])\s*([\d\s,\.]+)\s*đ/gi,
      /Số tiền[\s\S]*?([\d\s,\.]+)\s*đ/gi
    ];

    for (const pattern of amountPatterns) {
      pattern.lastIndex = 0;
      const match = pattern.exec(content);
      if (match) {
        let sign = 1;
        let amountStr = '';

        if (match.length === 3) {
          // Pattern có dấu: [full_match, sign, amount]
          sign = match[1] === '-' ? -1 : 1;
          amountStr = match[2];
        } else {
          // Pattern không có dấu: [full_match, amount]
          amountStr = match[1];
          // Kiểm tra dấu trong full match
          if (match[0].includes('-')) sign = -1;
        }

        const cleanAmount = amountStr.replace(/[\s,\.]/g, '');
        const amount = parseFloat(cleanAmount);

        if (!isNaN(amount) && amount > 0) {
          const finalAmount = amount * sign;
          logger.debug(`Amount extracted: ${finalAmount} (${sign > 0 ? '+' : '-'}${amount}) from "${match[0]}"`);
          return finalAmount;
        }
      }
    }

    // Thử patterns cải thiện dựa trên HTML thực tế
    for (const pattern of this.patterns.amountImproved) {
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        const amountStr = match[1].replace(/\s/g, '').replace(/,/g, '').replace(/\./g, '');
        const amount = parseFloat(amountStr);
        if (!isNaN(amount) && amount > 0) {
          logger.debug(`Amount extracted: ${amount} from "${match[0]}"`);
          return amount;
        }
      }
    }
    return null;
  }

  extractTransactionId(content) {
    // Thử pattern chính: "Mã giao dịch 297022938"
    this.patterns.transactionId.lastIndex = 0;
    let match = this.patterns.transactionId.exec(content);
    if (match) {
      logger.debug(`Transaction ID extracted: ${match[1]} from "${match[0]}"`);
      return match[1].trim();
    }

    // Thử patterns cải thiện
    for (const pattern of this.patterns.transactionIdImproved) {
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        const transactionId = match[1].trim();
        // Validate transaction ID (8-12 digits)
        if (/^\d{8,12}$/.test(transactionId)) {
          logger.debug(`Transaction ID extracted (fallback): ${transactionId}`);
          return transactionId;
        }
      }
    }

    logger.debug('No transaction ID found');
    return null;
  }

  extractSenderName(content) {
    logger.info('🔍 DEBUG - Extracting sender name...');
    logger.info(`Content snippet: ${content.substring(0, 500)}...`);

    // Try main pattern first: "Tên người chuyển MBBANK IBFT"
    this.patterns.senderName.lastIndex = 0;
    let match = this.patterns.senderName.exec(content);
    if (match) {
      const senderName = this.cleanName(match[1]);
      logger.info(`✅ Sender name extracted (main): "${senderName}" from "${match[0]}"`);
      return senderName;
    }
    logger.info('❌ Main sender name pattern failed');

    // Try fallback patterns
    for (let i = 0; i < this.patterns.senderNameFallback.length; i++) {
      const pattern = this.patterns.senderNameFallback[i];
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        const senderName = this.cleanName(match[1] || match[0]);
        logger.info(`✅ Sender name extracted (fallback ${i + 1}): "${senderName}" from "${match[0]}"`);
        return senderName;
      }
      logger.info(`❌ Fallback ${i + 1} sender name pattern failed`);
    }

    // Last fallback: extract từ description nếu có pattern "TEN NGUOI chuyen tien"
    const descriptionMatch = /([A-Z\s]+)\s+(?:chuyen tien|chuyển tiền)/gi.exec(content);
    if (descriptionMatch) {
      const senderName = this.cleanName(descriptionMatch[1]);
      logger.info(`✅ Sender name from description: "${senderName}" from "${descriptionMatch[0]}"`);
      return senderName;
    }

    logger.info('❌ No sender name found anywhere');
    return null;
  }

  extractReceiverAccount(content) {
    // Pattern: "Tài khoản nhận 0916496246 - Tài khoản thanh toán"
    this.patterns.receiverAccount.lastIndex = 0;
    const match = this.patterns.receiverAccount.exec(content);
    if (match) {
      const account = match[1].trim();
      logger.debug(`Receiver account extracted: ${account}`);
      return account;
    }
    return null;
  }

  extractSenderAccount(content) {
    // Pattern: "Tài khoản chuyển 0916496246"
    this.patterns.senderAccount.lastIndex = 0;
    const match = this.patterns.senderAccount.exec(content);
    if (match) {
      const account = match[1].trim();
      logger.debug(`Sender account extracted: ${account}`);
      return account;
    }
    return null;
  }

  extractDescription(content) {
    // Try main patterns first
    for (const pattern of this.patterns.descriptionImproved) {
      pattern.lastIndex = 0;
      const match = pattern.exec(content);
      if (match) {
        const description = match[1].trim();
        // Clean HTML entities và whitespace
        const cleanDescription = description
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();

        if (cleanDescription && cleanDescription.length > 2) {
          logger.debug(`Description extracted: "${cleanDescription}"`);
          return cleanDescription;
        }
      }
    }

    // Try fallback patterns
    for (const pattern of this.patterns.descriptionFallback) {
      pattern.lastIndex = 0;
      const match = pattern.exec(content);
      if (match) {
        const description = (match[1] || match[0]).trim();
        const cleanDescription = description
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();

        if (cleanDescription && cleanDescription.length > 2) {
          logger.debug(`Description extracted (fallback): "${cleanDescription}"`);
          return cleanDescription;
        }
      }
    }

    logger.debug('No description found');
    return null;
  }

  extractSenderBank(content) {
    // Try main pattern first: "Ngân hàng chuyển MBB"
    this.patterns.senderBank.lastIndex = 0;
    let match = this.patterns.senderBank.exec(content);
    if (match) {
      const bankName = match[1].trim();
      logger.debug(`Sender bank extracted: ${bankName}`);
      return bankName;
    }

    // Try fallback patterns
    for (const pattern of this.patterns.senderBankFallback) {
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        const bankName = match[1] ? match[1].trim() : match[0].trim();
        logger.debug(`Sender bank extracted (fallback): ${bankName}`);
        return bankName;
      }
    }

    logger.debug('No sender bank found');
    return null;
  }

  extractFee(content) {
    // Pattern: "Phí giao dịch 0 đ"
    this.patterns.fee.lastIndex = 0;
    const match = this.patterns.fee.exec(content);
    if (match) {
      const feeStr = match[1].replace(/[\s,\.]/g, '');
      const fee = parseInt(feeStr) || 0;
      logger.debug(`Fee extracted: ${fee}`);
      return fee;
    }
    return 0;
  }

  extractTransactionCategory(content) {
    logger.info('🔍 DEBUG - Extracting transaction category...');

    // Pattern: "Loại giao dịch Chuyển tiền ngoài CAKE"
    this.patterns.transactionType.lastIndex = 0;
    let match = this.patterns.transactionType.exec(content);
    if (match) {
      const category = match[1].trim();
      logger.info(`✅ Transaction category extracted (main): "${category}" from "${match[0]}"`);
      return category;
    }
    logger.info('❌ Main transaction category pattern failed');

    // Try fallback patterns
    for (let i = 0; i < this.patterns.transactionTypeFallback.length; i++) {
      const pattern = this.patterns.transactionTypeFallback[i];
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        const category = match[1].trim();
        logger.info(`✅ Transaction category extracted (fallback ${i + 1}): "${category}" from "${match[0]}"`);
        return category;
      }
      logger.info(`❌ Fallback ${i + 1} transaction category pattern failed`);
    }

    logger.info('❌ No transaction category found anywhere');
    return null;
  }

  extractBalance(content) {
    for (const pattern of this.patterns.balance) {
      const match = pattern.exec(content);
      if (match) {
        const balanceStr = match[1].replace(/,/g, '').replace(/\./g, '');
        const balance = parseFloat(balanceStr);
        if (!isNaN(balance)) {
          return balance;
        }
      }
    }
    return null;
  }

  extractTransactionTime(content, emailDate) {
    // Thử pattern chính: "Ngày giờ giao dịch 04/08/2025, 08:39:23"
    this.patterns.transactionTime.lastIndex = 0;
    let match = this.patterns.transactionTime.exec(content);
    if (match) {
      try {
        const timeStr = match[1];
        const parsedDate = this.parseVietnameseDate(timeStr);
        if (parsedDate) {
          return parsedDate;
        }
      } catch (error) {
        logger.debug('Failed to parse transaction time:', error);
      }
    }

    // Thử patterns cải thiện
    for (const pattern of this.patterns.timeImproved) {
      pattern.lastIndex = 0;
      match = pattern.exec(content);
      if (match) {
        try {
          const timeStr = match[1];
          logger.debug(`Trying to parse time: "${timeStr}"`);
          const parsedDate = this.parseVietnameseDate(timeStr);
          if (parsedDate) {
            logger.debug(`Transaction time extracted: ${parsedDate.toISOString()}`);
            return parsedDate;
          }
        } catch (error) {
          logger.debug('Failed to parse fallback time:', error);
        }
      }
    }

    // Fallback to email date
    return new Date(emailDate);
  }

  parseVietnameseDate(dateStr) {
    try {
      // Handle DD/MM/YYYY HH:mm format
      const ddmmyyyyPattern = /(\d{1,2})\/(\d{1,2})\/(\d{4})[\s]+(\d{1,2}):(\d{2})/;
      const match = ddmmyyyyPattern.exec(dateStr);

      if (match) {
        const [, day, month, year, hour, minute] = match;
        return new Date(year, month - 1, day, hour, minute);
      }

      // Handle ISO format
      const isoDate = new Date(dateStr);
      if (!isNaN(isoDate.getTime())) {
        return isoDate;
      }

      return null;
    } catch (error) {
      return null;
    }
  }

  determineTransactionType(content) {
    const lowerContent = content.toLowerCase();

    // Check for incoming transaction keywords
    for (const keyword of this.transactionTypes.incoming) {
      if (lowerContent.includes(keyword)) {
        return 'INCOMING';
      }
    }

    // Check for outgoing transaction keywords
    for (const keyword of this.transactionTypes.outgoing) {
      if (lowerContent.includes(keyword)) {
        return 'OUTGOING';
      }
    }

    return 'UNKNOWN';
  }

  cleanName(name) {
    if (!name) return null;

    return name
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[^\w\s\u00C0-\u024F\u1E00-\u1EFF]/g, '') // Keep Vietnamese characters
      .toUpperCase();
  }

  cleanTransactionData(data) {
    // Clean string fields
    if (data.senderName) {
      data.senderName = this.cleanName(data.senderName);
    }

    if (data.receiverName) {
      data.receiverName = this.cleanName(data.receiverName);
    }

    if (data.description) {
      data.description = data.description.trim();
    }

    if (data.transactionId) {
      data.transactionId = data.transactionId.trim().toUpperCase();
    }

    // Ensure numeric fields are numbers
    if (data.amount) {
      data.amount = parseFloat(data.amount);
    }

    if (data.balance) {
      data.balance = parseFloat(data.balance);
    }
  }

  // CAKE-specific extraction methods
  extractSenderAccount(content) {
    this.patterns.senderAccount.lastIndex = 0;
    const match = this.patterns.senderAccount.exec(content);
    return match ? match[1].trim() : null;
  }

  extractReceiverAccount(content) {
    this.patterns.receiverAccount.lastIndex = 0;
    const match = this.patterns.receiverAccount.exec(content);
    return match ? match[1].trim() : null;
  }

  extractSenderBank(content) {
    this.patterns.senderBank.lastIndex = 0;
    const match = this.patterns.senderBank.exec(content);
    return match ? match[1].trim() : null;
  }

  extractFee(content) {
    this.patterns.fee.lastIndex = 0;
    const match = this.patterns.fee.exec(content);
    if (match) {
      const feeStr = match[1].replace(/\s/g, '').replace(/,/g, '').replace(/\./g, '');
      const fee = parseFloat(feeStr);
      return !isNaN(fee) ? fee : 0;
    }
    return 0;
  }

  // Method to test parsing with sample email content
  testParsing(sampleContent) {
    return this.parseTransactionEmail({
      subject: 'Test Email',
      from: 'test@cake.vn',
      date: new Date().toISOString(),
      body: sampleContent,
      messageId: 'test-message-id'
    });
  }
}

// Create singleton instance
const emailParser = new EmailParser();

module.exports = emailParser;
