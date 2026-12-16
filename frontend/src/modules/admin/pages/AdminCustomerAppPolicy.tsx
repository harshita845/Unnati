import AppPolicyEditor from '../components/AppPolicyEditor';

// Starting text for the first policy; nothing is shown in the app until it is saved
const DRAFT = `Welcome to Unnati Stores!

By using our customer app, you agree to the following terms and conditions:

1. Account Registration
   - You must provide accurate and complete information when creating an account
   - You are responsible for maintaining the confidentiality of your account credentials
   - You must notify us immediately of any unauthorized use of your account

2. Order Placement
   - All orders are subject to product availability
   - Prices are subject to change without notice
   - We reserve the right to refuse or cancel any order

3. Payment Terms
   - Payment must be made at the time of order placement
   - We accept various payment methods as displayed in the app
   - All prices are inclusive of applicable taxes

4. Delivery
   - Delivery times are estimates and may vary
   - We are not responsible for delays due to circumstances beyond our control
   - You must be available to receive the delivery at the specified address

5. Returns and Refunds
   - Returns are accepted within 7 days of delivery
   - Products must be in original condition and packaging
   - Refunds will be processed within 5-7 business days

6. Privacy
   - We respect your privacy and handle your data in accordance with our Privacy Policy
   - Your personal information will not be shared with third parties without consent

7. Limitation of Liability
   - Our liability is limited to the value of the products purchased
   - We are not liable for any indirect or consequential damages

8. Changes to Terms
   - We reserve the right to modify these terms at any time
   - Continued use of the app constitutes acceptance of modified terms

For any questions or concerns, please contact our customer support team.`;

export default function AdminCustomerAppPolicy() {
  return <AppPolicyEditor type="customer" title="Customer App Policy" draft={DRAFT} />;
}
