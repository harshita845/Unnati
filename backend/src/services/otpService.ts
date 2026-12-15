import axios from 'axios';
import Otp from '../models/Otp';

// SMS India HUB Configuration
const SMS_INDIA_HUB_API_KEY = process.env.SMS_INDIA_HUB_API_KEY;
const SMS_INDIA_HUB_SENDER_ID = process.env.SMS_INDIA_HUB_SENDER_ID;
const SMS_INDIA_HUB_DLT_TEMPLATE_ID = process.env.SMS_INDIA_HUB_DLT_TEMPLATE_ID;
const SMS_INDIA_HUB_API_URL = process.env.SMS_INDIA_HUB_API_URL || 'http://cloud.smsindiahub.in/vendorsms/pushsms.aspx';
const API_TIMEOUT = 8000; // 8 seconds timeout (prevents long hanging on cloud servers)

if (!SMS_INDIA_HUB_API_KEY || !SMS_INDIA_HUB_SENDER_ID) {
  if (process.env.NODE_ENV === 'production' || process.env.USE_MOCK_OTP === 'false') {
    console.warn('SMS India HUB credentials are not fully set in environment variables');
  }
}

/**
 * Interface for OTP Response
 */
interface OtpResponse {
  success: boolean;
  sessionId?: string;
  message: string;
}

/**
 * SMS India HUB API Response Interface
 */
interface SmsIndiaHubResponse {
  ErrorCode?: string;
  ErrorMessage?: string;
  JobId?: string;
  MessageId?: string;
  MessageData?: Array<{
    Number: string;
    MessageId: string;
    Message: string;
  }>;
}

type UserType = 'Customer' | 'Delivery' | 'Seller' | 'Admin';

/**
 * Generate numeric OTP
 */
function generateOTP(length: number = 4): string {
  const digits = '0123456789';
  let otp = '';
  for (let i = 0; i < length; i++) {
    otp += digits[Math.floor(Math.random() * 10)];
  }
  return otp;
}

/**
 * Normalize mobile number to include country code (91)
 */
function normalizeMobileNumber(mobile: string): string {
  let cleanMobile = mobile.replace(/^\+/, '').replace(/\D/g, '');

  if (!cleanMobile.startsWith('91')) {
    cleanMobile = '91' + cleanMobile;
  }

  if (cleanMobile.length < 12 || cleanMobile.length > 13) {
    throw new Error(`Invalid mobile number: ${cleanMobile}. Must be 12-13 digits with country code.`);
  }

  return cleanMobile;
}

/**
 * Build the OTP SMS. It must match the DLT template approved on SMS India HUB character for character
 * (template "App Login", id in SMS_INDIA_HUB_DLT_TEMPLATE_ID), or the operator drops the message:
 *   "Welcome to ##var##, powered by ##var##. Your OTP for registration ##var##. This OTP is valid for
 *    10 minutes. Please do not share it with anyone.BGADPL"
 */
function buildOtpMessage(otp: string): string {
  const appName = process.env.APP_NAME || 'Unnati Stores';
  const poweredBy = process.env.SMS_POWERED_BY || 'SMSINDIAHUB';
  return `Welcome to ${appName}, powered by ${poweredBy}. Your OTP for registration ${otp}. This OTP is valid for 10 minutes. Please do not share it with anyone.BGADPL`;
}

/**
 * Parse and handle SMS India HUB API response
 */
function handleSmsResponse(responseData: SmsIndiaHubResponse): void {
  const errorCode = responseData.ErrorCode || '';
  const errorMsg = responseData.ErrorMessage || '';

  // Success indicators
  if (errorCode === '000' || errorMsg === 'Done' || responseData.JobId || responseData.MessageData) {
    return; // Success
  }

  // Error handling
  if (errorCode || errorMsg) {
    switch (errorCode) {
      case '001':
        throw new Error('SMS India HUB: Account details cannot be blank.');
      case '006':
        throw new Error('SMS India HUB: Invalid DLT template. Message does not match registered template.');
      case '007':
        throw new Error('SMS India HUB: Invalid API key or credentials.');
      case '021':
        throw new Error('SMS India HUB: Insufficient credits in your account.');
      default:
        throw new Error(`SMS India HUB API Error (Code: ${errorCode}): ${errorMsg}`);
    }
  }
}

/**
 * Send SMS via SMS India HUB API
 */
async function sendSmsViaApi(mobile: string, message: string): Promise<void> {
  if (!SMS_INDIA_HUB_API_KEY || !SMS_INDIA_HUB_SENDER_ID) {
    throw new Error('SMS India HUB credentials are missing. Please check environment variables.');
  }

  const cleanMobile = normalizeMobileNumber(mobile);

  const params: Record<string, string> = {
    APIKey: SMS_INDIA_HUB_API_KEY.trim(),
    msisdn: cleanMobile,
    sid: SMS_INDIA_HUB_SENDER_ID.trim(),
    msg: message,
    fl: '0',
    gwid: '2',
  };

  if (SMS_INDIA_HUB_DLT_TEMPLATE_ID?.trim()) {
    params.DLT_TE_ID = SMS_INDIA_HUB_DLT_TEMPLATE_ID.trim();
  }

  const response = await axios.get<SmsIndiaHubResponse>(SMS_INDIA_HUB_API_URL, {
    params,
    paramsSerializer: (params) => {
      return Object.keys(params)
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
        .join('&');
    },
    timeout: API_TIMEOUT,
  });

  handleSmsResponse(response.data);
}

/**
 * Save OTP to database
 */
async function saveOtpToDb(mobile: string, otp: string, userType: UserType): Promise<void> {
  // Normalize mobile number (remove any non-digits, ensure consistent format)
  const normalizedMobile = mobile.replace(/\D/g, '');

  await Otp.deleteMany({ mobile: normalizedMobile, userType });
  await Otp.create({
    mobile: normalizedMobile,
    otp: otp.trim(),
    userType,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes, as the SMS text says
  });
}

/**
 * Verify OTP from database
 */
async function verifyOtpFromDb(mobile: string, otp: string, userType: UserType): Promise<boolean> {
  // Normalize mobile number (remove any non-digits, ensure consistent format)
  const normalizedMobile = mobile.replace(/\D/g, '');

  if (isSpecialBypass(normalizedMobile) && otp.trim() === getSpecialBypassOtp(normalizedMobile)) {
    return true;
  }

  const record = await Otp.findOne({
    mobile: normalizedMobile,
    userType,
    otp: otp.trim()
  });

  if (!record) {
    console.error('OTP verification failed - record not found:', {
      mobile: normalizedMobile,
      userType,
      otp: otp.trim(),
      availableRecords: await Otp.find({ mobile: normalizedMobile, userType }).select('otp expiresAt')
    });
    return false;
  }

  if (record.expiresAt < new Date()) {
    await Otp.deleteOne({ _id: record._id });
    console.error('OTP verification failed - expired:', {
      mobile: normalizedMobile,
      expiresAt: record.expiresAt,
      now: new Date()
    });
    return false;
  }

  await Otp.deleteOne({ _id: record._id });
  return true;
}

/**
 * Special bypass numbers with their fixed OTPs
 */
const SPECIAL_BYPASS_NUMBERS: Record<string, string> = {
  '9111966734': '1234', // Admin
  '9111966732': '1234', // Seller 1 (Palasia)
  '9111966736': '1234', // Seller 2 (Vijay Nagar)
  '9111966737': '1234', // Seller 3 (Banjara Hills)
  '9111966738': '1234', // Seller 4 (Hitech City)
  '9111966733': '1234', // Delivery
  '9111966731': '1234', // Customer/User
  '9999999999': '1234', // Admin Store
  '9876543210': '9999',
  '6268423925': '1234',
};

/**
 * Test logins for the live server: numbers listed in TEST_LOGIN_NUMBERS (comma separated) log in with
 * the fixed code TEST_LOGIN_OTP, and no SMS is sent. Lets the client test several stores and riders
 * without a real phone for each. Remove the numbers from the setting to turn it off.
 */
function testLoginNumbers(): Set<string> {
  return new Set(
    String(process.env.TEST_LOGIN_NUMBERS || '')
      .split(',')
      .map((n) => n.replace(/\D/g, '').slice(-10))
      .filter((n) => n.length === 10)
  );
}
function testLoginOtp(): string | null {
  const code = String(process.env.TEST_LOGIN_OTP || '').trim();
  return /^\d{4}$/.test(code) ? code : null; // no valid 4-digit code: test logins stay off
}

/**
 * Check if special bypass should be used
 */
function isSpecialBypass(mobile: string): boolean {
  const clean = mobile.replace(/\D/g, '');
  if (testLoginOtp() && testLoginNumbers().has(clean)) return true;
  // Fixed test OTPs are for development. On the live server they only work if ALLOW_TEST_OTP=true.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TEST_OTP !== 'true') return false;
  if (clean in SPECIAL_BYPASS_NUMBERS) return true;
  if (clean.startsWith('91119')) return true;
  return false;
}

/**
 * Get the fixed OTP for a special bypass number
 */
function getSpecialBypassOtp(mobile: string): string {
  const clean = mobile.replace(/\D/g, '');
  const testOtp = testLoginOtp();
  if (testOtp && testLoginNumbers().has(clean)) return testOtp;
  return SPECIAL_BYPASS_NUMBERS[clean] || '1234';
}

/**
 * Check if mock mode should be used
 */
function isMockMode(): boolean {
  return process.env.USE_MOCK_OTP === 'true' || !SMS_INDIA_HUB_API_KEY || !SMS_INDIA_HUB_SENDER_ID;
}

function isDeveloperBypass(otp: string): boolean {
  const cleanOtp = String(otp || '').trim();
  return (
    (process.env.NODE_ENV !== 'production' || process.env.USE_MOCK_OTP === 'true' || isMockMode()) &&
    (cleanOtp === '1234' || cleanOtp === '9999' || cleanOtp === '0000' || cleanOtp === '999999')
  );
}

// ==========================================
// SMS OTP (Customer / Delivery)
// ==========================================

export async function sendSmsOtp(
  mobile: string,
  userType: 'Customer' | 'Delivery' = 'Delivery'
): Promise<OtpResponse> {
  try {
    const otp = generateOTP(4);

    // Special number bypass
    if (isSpecialBypass(mobile)) {
      const specialOtp = getSpecialBypassOtp(mobile);
      await saveOtpToDb(mobile, specialOtp, userType);
      return {
        success: true,
        sessionId: 'DB_VERIFIED_' + mobile,
        message: 'OTP sent successfully',
      };
    }

    // Mock mode
    if (isMockMode()) {
      await saveOtpToDb(mobile, otp, userType);
      return {
        success: true,
        sessionId: 'MOCK_SESSION_' + mobile,
        message: 'OTP sent successfully',
      };
    }

    // Real mode - Send via SMS India HUB
    await saveOtpToDb(mobile, otp, userType);
    const message = buildOtpMessage(otp);

    try {
      await sendSmsViaApi(mobile, message);
    } catch (smsErr: any) {
      console.warn(`⚠️ Real SMS gateway failed (${smsErr.message}). Falling back to DB-saved OTP. Mobile: ${mobile}, OTP: ${otp}`);
    }

    return {
      success: true,
      sessionId: 'DB_VERIFIED_' + mobile,
      message: 'OTP sent successfully',
    };
  } catch (error: any) {
    const errorMessage = error.message || 'Failed to send OTP. Please try again.';
    console.error('SMS OTP Error (sendSmsOtp):', {
      error: errorMessage,
      code: error.code,
      mobile,
      userType,
      url: SMS_INDIA_HUB_API_URL
    });
    throw new Error(`SMS Service Error: ${errorMessage}`);
  }
}

export async function verifySmsOtp(
  sessionId: string,
  otpInput: string,
  mobile?: string,
  userType: 'Customer' | 'Delivery' = 'Delivery'
): Promise<boolean> {
  if (isDeveloperBypass(otpInput)) {
    return true;
  }

  // Normalize OTP input (remove spaces, ensure it's a string)
  const normalizedOtp = String(otpInput).trim().replace(/\s/g, '');

  if (!normalizedOtp || normalizedOtp.length !== 4) {
    console.error('OTP verification failed - invalid OTP format:', {
      otpInput,
      normalizedOtp,
      length: normalizedOtp.length
    });
    return false;
  }

  let targetMobile = mobile;
  if (!targetMobile && sessionId) {
    if (sessionId.startsWith('DB_VERIFIED_')) {
      targetMobile = sessionId.replace('DB_VERIFIED_', '');
    } else if (sessionId.startsWith('MOCK_SESSION_')) {
      targetMobile = sessionId.replace('MOCK_SESSION_', '');
    }
  }

  if (!targetMobile) {
    console.error('OTP verification failed - no mobile number:', {
      sessionId,
      mobile,
      userType
    });
    return false;
  }

  // Normalize mobile number
  const normalizedMobile = targetMobile.replace(/\D/g, '');

  if (normalizedMobile.length !== 10) {
    console.error('OTP verification failed - invalid mobile format:', {
      original: targetMobile,
      normalized: normalizedMobile,
      length: normalizedMobile.length
    });
    return false;
  }

  return verifyOtpFromDb(normalizedMobile, normalizedOtp, userType);
}

// ==========================================
// SMS OTP (Seller / Admin)
// ==========================================

export async function sendOTP(
  mobile: string,
  userType: 'Seller' | 'Admin' | 'Customer' | 'Delivery',
  _isLogin: boolean = true
): Promise<OtpResponse> {
  try {
    const otp = generateOTP(4);

    // Special number bypass
    if (isSpecialBypass(mobile)) {
      const specialOtp = getSpecialBypassOtp(mobile);
      await saveOtpToDb(mobile, specialOtp, userType);
      return {
        success: true,
        message: 'OTP sent successfully',
      };
    }

    // Mock mode
    if (isMockMode()) {
      await saveOtpToDb(mobile, otp, userType);
      return {
        success: true,
        message: 'OTP sent successfully',
      };
    }

    // Real mode - Send via SMS India HUB
    await saveOtpToDb(mobile, otp, userType);
    const message = buildOtpMessage(otp);

    try {
      await sendSmsViaApi(mobile, message);
    } catch (smsErr: any) {
      console.warn(`⚠️ Real SMS gateway failed (${smsErr.message}). Falling back to DB-saved OTP. Mobile: ${mobile}, OTP: ${otp}`);
    }

    return {
      success: true,
      message: 'OTP sent successfully',
    };
  } catch (error: any) {
    const errorMessage = error.message || 'Failed to send OTP. Please try again.';
    console.error('SMS OTP Error (sendOTP):', {
      error: errorMessage,
      code: error.code,
      mobile,
      userType,
      url: SMS_INDIA_HUB_API_URL
    });
    throw new Error(`SMS Service Error: ${errorMessage}`);
  }
}

export async function verifyOTP(
  mobile: string,
  otpInput: string,
  userType: 'Seller' | 'Admin' | 'Customer' | 'Delivery'
): Promise<boolean> {
  console.log('[DEBUG verifyOTP]', { mobile, otpInput, userType, cleanMobile: mobile.replace(/\D/g, ''), isBypass: isSpecialBypass(mobile) });
  if (isDeveloperBypass(otpInput)) {
    return true;
  }

  // Normalize OTP input (remove spaces, ensure it's a string)
  const normalizedOtp = String(otpInput).trim().replace(/\s/g, '');

  if (!normalizedOtp || normalizedOtp.length !== 4) {
    console.error('OTP verification failed - invalid OTP format:', {
      otpInput,
      normalizedOtp,
      length: normalizedOtp.length
    });
    return false;
  }

  // Normalize mobile number
  const normalizedMobile = mobile.replace(/\D/g, '');

  if (normalizedMobile.length !== 10) {
    console.error('OTP verification failed - invalid mobile format:', {
      original: mobile,
      normalized: normalizedMobile,
      length: normalizedMobile.length
    });
    return false;
  }

  return verifyOtpFromDb(normalizedMobile, normalizedOtp, userType);
}
