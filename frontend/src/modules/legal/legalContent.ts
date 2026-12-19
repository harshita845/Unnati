/** Built-in legal texts for the three apps (public links, used in the Play Store listings) */
export type LegalApp = 'customer' | 'seller' | 'delivery';

export interface LegalSection {
  heading: string;
  text?: string;
  points?: string[];
}

export const LEGAL_UPDATED = '19 December 2026';

export const LEGAL_APPS: Record<
  LegalApp,
  { label: string; privacy: string; terms: string; login: string; support: string }
> = {
  customer: { label: 'Customer app', privacy: '/privacy-policy', terms: '/terms', login: '/login', support: '/support' },
  seller: { label: 'Seller app', privacy: '/seller/privacy-policy', terms: '/seller/terms', login: '/seller/login', support: '/seller/support' },
  delivery: { label: 'Delivery app', privacy: '/delivery/privacy-policy', terms: '/delivery/terms', login: '/delivery/login', support: '/delivery/support' },
};

const COLLECTED: Record<LegalApp, string[]> = {
  customer: [
    'Account details: your name, mobile number, and email address if you give one.',
    'Delivery details: your saved addresses, and your location if you allow it or enter it yourself.',
    'Orders: the products you buy, amounts, payment method and status, returns, reviews and wishlist.',
    'Support: the messages and photos you send in support tickets.',
    'Device: a notification token, so that we can send order updates to your phone.',
  ],
  seller: [
    'Account details: your name, store name, mobile number and email address.',
    'Business details: PAN, tax (GST) number, FSSAI licence number where it applies, and ID and address proof if you upload them.',
    'Payout details: bank name, account holder name, account number and IFSC.',
    'Store details: address, map location, delivery radius, working hours, logo and banner.',
    'Business records: products, stock, orders, bills, your customers\' details entered at the counter (POS), wallet and subscription history.',
    'Supplier bills and product photos that you scan or upload.',
    'Support messages, and a notification token for your device.',
  ],
  delivery: [
    'Account details: your name, mobile number, email address, date of birth and address.',
    'Identity and vehicle details: driving licence, national identity card, vehicle number and vehicle type.',
    'Payout details: bank name, account holder name, account number and IFSC.',
    'Location: your GPS position while you are online or on a delivery.',
    'Work records: deliveries, earnings, and cash collected.',
    'Support messages, and a notification token for your device.',
  ],
};

const USES: Record<LegalApp, string[]> = {
  customer: [
    'To log you in with a one-time password (OTP).',
    'To show the stores that deliver to your location, and to deliver your orders.',
    'To take payments, process refunds and prepare invoices.',
    'To send order updates and reply to your support requests.',
    'To prevent misuse and keep the service secure.',
  ],
  seller: [
    'To log you in and to check your store before it is approved.',
    'To show your store and products to customers in your delivery area.',
    'To process orders, bills, payouts and subscription payments.',
    'To read the details from the bills you scan.',
    'To send order alerts and reply to your support requests.',
  ],
  delivery: [
    'To log you in and to check your details before you are approved.',
    'To offer you orders near you and to show directions.',
    'To let the customer and the store follow an order that you are delivering.',
    'To calculate and pay your earnings, and to track cash collected.',
    'To send order alerts and reply to your support requests.',
  ],
};

const SHARING: Record<LegalApp, string[]> = {
  customer: [
    'The store that you order from and the delivery partner who brings your order see the details they need, such as your name, phone number and address.',
  ],
  seller: [
    'Customers see your store name, address, contact details and products. Delivery partners see your store address and contact details for pickups.',
  ],
  delivery: [
    'The customer and the store see your name, phone number and live location for the order you are delivering.',
  ],
};

const PERMISSIONS: Record<LegalApp, string[]> = {
  customer: [
    'Location: to find stores near you and fill in your address. You can enter your location yourself instead.',
    'Microphone: only when you use voice search. Your device or browser\'s speech service turns your voice into text. We do not store the recording.',
    'Photos: only when you choose a photo to upload.',
    'Notifications: for order updates.',
  ],
  seller: [
    'Camera: to scan barcodes and bills and take product photos.',
    'Photos and files: only those you choose to upload.',
    'Location: to set your store on the map.',
    'Notifications: for new order alerts.',
  ],
  delivery: [
    'Location: needed while you are online or on a delivery. Go offline to stop sharing it when you have no active delivery.',
    'Photos and files: only those you choose to upload, such as your licence.',
    'Notifications: for new order alerts.',
  ],
};

export const privacySections = (app: LegalApp): LegalSection[] => [
  { heading: 'What we collect', points: COLLECTED[app] },
  { heading: 'How we use it', points: USES[app] },
  {
    heading: 'Who we share it with',
    text: 'We do not sell your personal data. We share it only as needed to run the service:',
    points: [
      ...SHARING[app],
      'Service providers that work for us: payment gateway (Razorpay), SMS provider for OTPs, Google services for maps and notifications, and hosting and image storage providers.' +
        (app === 'seller' ? ' Bills that you scan are read with a Google AI service.' : ''),
      'Authorities, when the law requires it.',
    ],
  },
  {
    heading: 'Payments',
    text: 'Online payments are handled by the payment gateway. We do not store your card number, CVV or UPI PIN.',
  },
  { heading: 'Permissions the app may ask for', text: 'You can change these at any time in your phone settings.', points: PERMISSIONS[app] },
  {
    heading: 'How long we keep it',
    text: 'We keep your data while your account is active. After your account is deleted, we keep only the records the law requires or that are needed to settle payments and disputes, such as invoices and transaction records.',
  },
  {
    heading: 'Security',
    text: 'Data sent between the app and our servers is encrypted (HTTPS), and access to it is limited. No system is completely secure, so please do not share your OTP with anyone.',
  },
  {
    heading: 'Your choices',
    text: 'You can ask us to show, correct or delete your personal data. To delete your account, use the account deletion page linked below.',
  },
  {
    heading: 'Children',
    text: app === 'customer'
      ? 'The app is meant for people aged 18 or over. Anyone younger should use it only with a parent or guardian.'
      : 'This app is only for people aged 18 or over.',
  },
  { heading: 'Changes', text: 'If we change this policy, we will update this page and the date at the top.' },
];

const TERMS: Record<LegalApp, LegalSection[]> = {
  customer: [
    { heading: 'Your account', text: 'Give correct details and keep your OTP private. You are responsible for orders placed from your account.' },
    { heading: 'Stores and products', text: 'Products are sold by independent stores on Unnati. Prices, stock and offers can change. Photos are for reference, and the actual product may look slightly different.' },
    { heading: 'Orders and payment', text: 'The total, including any delivery charge and fees, is shown before you place an order. You can pay with the methods shown at checkout. A store may cancel an order if an item is out of stock or cannot be delivered to your address.' },
    { heading: 'Delivery', text: 'Delivery times are estimates. Please give a correct address, stay reachable by phone, and share the delivery OTP only when you receive your order.' },
    { heading: 'Cancellations, returns and refunds', text: 'You can cancel or return an order when the app shows that option for it. Approved refunds for online payments go back to the original payment method or your Unnati wallet. If you receive a damaged or wrong item, contact support as soon as possible.' },
  ],
  seller: [
    { heading: 'Your account', text: 'Give correct business, tax and bank details and keep them up to date. We may check them before approving your store. You are responsible for what your staff do with their logins.' },
    { heading: 'Products', text: 'List only genuine products that you are allowed to sell. Keep prices, stock, photos and descriptions correct. You are responsible for product quality, licences, taxes and invoices.' },
    { heading: 'Orders', text: 'Accept and pack orders on time, and handle cancellations, returns and replacements fairly.' },
    { heading: 'Subscription plans', text: 'Some features and product categories need a paid plan. The price, duration and what is included are shown before you pay. If a plan ends, the features and products that depend on it may stop showing until you renew.' },
    { heading: 'Commission and payouts', text: 'Any commission or charges are deducted from your earnings as shown in the app. Payouts are sent to the bank account you have saved.' },
    { heading: 'Customer data', text: 'Use customer details only to fulfil orders and provide support. Do not share or sell them.' },
  ],
  delivery: [
    { heading: 'Your account', text: 'Give correct identity, licence, vehicle and bank details. We may check them before approving you. Do not let anyone else use your account.' },
    { heading: 'Pickup and delivery', text: 'Check the order at the store, handle it with care and deliver it to the correct address. Complete a delivery only with the OTP given by the customer.' },
    { heading: 'Cash on delivery', text: 'Collect only the amount shown in the app, and deposit the cash you collect as instructed.' },
    { heading: 'Road safety', text: 'Keep a valid driving licence and vehicle insurance, wear a helmet where required, and follow traffic laws. Safety comes before speed.' },
    { heading: 'Earnings', text: 'Your earnings are shown in the app and paid to the bank account you have saved.' },
    { heading: 'Customer data', text: 'Use customer details only to complete the delivery. Do not save or share them.' },
  ],
};

export const termsSections = (app: LegalApp): LegalSection[] => [
  { heading: 'Using the app', text: 'By using the Unnati app or website, you agree to these terms and to our Privacy Policy. If you do not agree, please do not use the service.' },
  ...TERMS[app],
  { heading: 'Misuse', text: 'Do not use the service for fraud, fake orders, abuse or anything illegal. We may suspend or close accounts that break these terms.' },
  { heading: 'Our responsibility', text: 'We try to keep the service available and correct, but it may sometimes be interrupted or have errors. Nothing in these terms limits the rights you have under the law.' },
  { heading: 'Law', text: 'These terms are governed by the laws of India.' },
  { heading: 'Changes', text: 'We may update these terms. The latest version is always on this page.' },
];
