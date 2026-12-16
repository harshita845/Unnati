import { useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAppContext } from '../../context/AppContext';
import { getPublicFAQs } from '../../services/api/appPagesService';
import { useLiveTick } from '../../utils/liveData';

interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

// Shown until the admin adds FAQs of their own (Admin > FAQ)
const DEFAULT_FAQS: FAQItem[] = [
  {
    id: '1',
    question: 'How do I place an order?',
    answer: 'To place an order, simply browse our products, add items to your cart, and proceed to checkout. You\'ll need to provide your delivery address and payment details. Once confirmed, your order will be processed and delivered to you.',
  },
  {
    id: '2',
    question: 'What are the delivery charges?',
    answer: 'Delivery charges vary based on your location and order value. We offer free delivery on orders above ₹199. For orders below this threshold, a nominal delivery fee applies. You can check the exact charges during checkout.',
  },
  {
    id: '3',
    question: 'How long does delivery take?',
    answer: 'We typically deliver within 17-20 minutes for most locations. Delivery time may vary based on your location, order size, and current demand. You\'ll receive real-time updates about your order status.',
  },
  {
    id: '4',
    question: 'Can I cancel my order?',
    answer: 'Yes, you can cancel your order before it\'s confirmed by the seller. Once confirmed, cancellation may not be possible. Please check our cancellation policy for more details. Refunds are processed within 5-7 business days.',
  },
  {
    id: '5',
    question: 'What payment methods do you accept?',
    answer: 'We accept various payment methods including credit/debit cards, UPI, net banking, and digital wallets. Cash on delivery (COD) is also available for select locations.',
  },
  {
    id: '6',
    question: 'How do I track my order?',
    answer: 'You can track your order in real-time through the Orders section in your account. We also send SMS and email notifications with order updates. For detailed tracking, visit the order details page.',
  },
  {
    id: '7',
    question: 'What is your return policy?',
    answer: 'Most products are returnable within 2 days of delivery. Some items like perishables may not be returnable. Please check the product details for specific return policies. Returns are subject to our terms and conditions.',
  },
  {
    id: '8',
    question: 'How do I apply a coupon code?',
    answer: 'During checkout, you\'ll see an option to "See all coupons". Click on it, browse available coupons, and click "Apply" on the coupon you want to use. The discount will be automatically applied to your order.',
  },
  {
    id: '9',
    question: 'Can I modify my delivery address?',
    answer: 'Yes, you can modify your delivery address before placing the order. You can also save multiple addresses in your Address Book for quick selection during checkout.',
  },
  {
    id: '10',
    question: 'What if I receive a damaged or wrong item?',
    answer: 'If you receive a damaged or incorrect item, please contact our customer support immediately. We offer 48-hour replacement guarantee. You can report the issue through the order details page or contact our support team.',
  },
  {
    id: '11',
    question: 'How do I add items to my wishlist?',
    answer: 'Simply click the heart icon on any product to add it to your wishlist. You can access your wishlist from the Account page. Items in your wishlist can be easily added to cart when you\'re ready to purchase.',
  },
  {
    id: '12',
    question: 'Is my personal information secure?',
    answer: 'Yes, we take your privacy seriously. All personal information is encrypted and stored securely. We never share your data with third parties without your consent. Please review our Privacy Policy for more details.',
  },
];

export default function FAQ() {
  const navigate = useNavigate();
  const { config } = useAppContext();
  const [openItems, setOpenItems] = useState<Set<string>>(new Set());
  const [faqs, setFaqs] = useState<FAQItem[]>(DEFAULT_FAQS);
  const liveTick = useLiveTick(['pages', 'settings']);

  useEffect(() => {
    getPublicFAQs()
      .then((saved) =>
        setFaqs(saved.length ? saved.map((f) => ({ id: f._id, question: f.question, answer: f.answer })) : DEFAULT_FAQS)
      )
      .catch(() => undefined); // keep what is on screen
  }, [liveTick]);

  const toggleItem = (id: string) => {
    const newOpenItems = new Set(openItems);
    if (newOpenItems.has(id)) {
      newOpenItems.delete(id);
    } else {
      newOpenItems.add(id);
    }
    setOpenItems(newOpenItems);
  };

  return (
    <div className="pb-24 md:pb-8 bg-[var(--brand-cream,#FDF9F2)] text-[var(--brand-ink,#1C2B20)] min-h-screen">
      {/* Header */}
      <div className="bg-gradient-to-b from-[var(--brand-leaf-tint,#EAF5E0)] via-[var(--brand-cream-soft,#F6EFE2)] to-[var(--brand-cream,#FDF9F2)] pb-6 md:pb-8 pt-12 md:pt-16">
        <div className="px-4 md:px-6 lg:px-8">
          <button
            onClick={() => navigate(-1)}
            className="mb-4 text-[var(--brand-ink,#1C2B20)] hover:text-[var(--brand-green,#236B34)] transition-colors"
            aria-label="Back"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path
                d="M15 18L9 12L15 6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <div className="flex flex-col items-center mb-4 md:mb-6">
            <div className="w-20 h-20 md:w-24 md:h-24 rounded-full bg-white flex items-center justify-center mb-3 md:mb-4 border border-[var(--brand-border,#E9E2D3)] shadow-[0_4px_16px_rgba(35,107,52,0.06)]">
              <svg
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                className="text-[var(--brand-green,#236B34)] md:w-12 md:h-12"
              >
                <path
                  d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h1 className="text-xl md:text-2xl font-display font-bold text-[var(--brand-green-deep,#14401F)] mb-2">
              Frequently Asked Questions
            </h1>
            <p className="text-sm md:text-base text-[var(--brand-ink-muted,#5B6B60)] text-center px-4">
              Find answers to common questions about our services
            </p>
          </div>
        </div>
      </div>

      {/* FAQ Content */}
      <div className="px-4 md:px-6 lg:px-8 py-6">
        <div className="max-w-3xl mx-auto">
          <div className="space-y-3">
            {faqs.map((item) => {
              const isOpen = openItems.has(item.id);
              return (
                <div
                  key={item.id}
                  className="bg-white rounded-2xl border border-[var(--brand-border,#E9E2D3)] shadow-[0_4px_16px_rgba(35,107,52,0.04)] overflow-hidden transition-all"
                >
                  <button
                    onClick={() => toggleItem(item.id)}
                    className="w-full flex items-center justify-between px-5 py-4 hover:bg-[var(--brand-cream-soft,#F6EFE2)]/40 transition-colors text-left"
                  >
                    <span className="text-sm md:text-base font-semibold text-[var(--brand-ink,#1C2B20)] pr-4">
                      {item.question}
                    </span>
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      className={`flex-shrink-0 text-[var(--brand-green,#236B34)] transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    >
                      <path
                        d="M6 9l6 6 6-6"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-5 pt-0">
                      <p className="text-sm md:text-base text-[var(--brand-ink-muted,#5B6B60)] leading-relaxed whitespace-pre-line border-t border-[var(--brand-border-light,#F2ECE0)] pt-3">
                        {item.answer}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Contact Support Section */}
          <div className="mt-8 bg-gradient-to-br from-[var(--brand-leaf-tint,#EAF5E0)] to-[var(--brand-cream-soft,#F6EFE2)] rounded-2xl p-6 border border-[var(--brand-border,#E9E2D3)] shadow-[0_4px_16px_rgba(35,107,52,0.06)]">
            <div className="text-center">
              <svg
                width="48"
                height="48"
                viewBox="0 0 24 24"
                fill="none"
                className="mx-auto mb-4 text-[var(--brand-green,#236B34)]"
              >
                <path
                  d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M13 8H7M17 12H7M17 16H7"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <h3 className="text-lg font-display font-bold text-[var(--brand-green-deep,#14401F)] mb-2">
                Still have questions?
              </h3>
              <p className="text-sm text-[var(--brand-ink-muted,#5B6B60)] mb-4">
                Our customer support team is here to help you 24/7
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                {config?.contactEmail && <a
                  href={`mailto:${config.contactEmail}`}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-[var(--brand-green,#236B34)] text-white rounded-xl font-semibold hover:bg-[var(--brand-green-dark,#1B5128)] shadow-sm transition-colors text-sm"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                  >
                    <path
                      d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <polyline
                      points="22,6 12,13 2,6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Email Us
                </a>}
                {config?.contactPhone && <a
                  href={`tel:${config.contactPhone}`}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-white text-[var(--brand-green,#236B34)] border-2 border-[var(--brand-green,#236B34)] rounded-xl font-semibold hover:bg-[var(--brand-leaf-tint,#EAF5E0)] transition-colors text-sm shadow-sm"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                  >
                    <path
                      d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Call Us
                </a>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

