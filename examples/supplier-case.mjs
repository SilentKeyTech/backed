// The demo case: an agent drafts a reply to a client from two source documents.
// All names, firms and figures are invented.
export const sources = [
  {
    id: 'quote-Q-2291',
    title: 'Quotation Q-2291',
    text: `Quotation Q-2291, issued 2 December 2026 to Haddad Interiors, attention Grace Haddad.
Item: acoustic ceiling panel AP-60, white. Quantity 240 panels at SAR 38.50 each.
Subtotal SAR 9,240. VAT 15% applies. Delivery to the Riyadh site on Tuesday 19 January 2027, between 09:00 and 13:00.
Payment: 30% deposit on order, balance within 30 days of delivery. This quotation is valid until 31 December 2026.
Contact: Omar Nasser, omar.nasser@example.com, +966 11 555 0142.`,
  },
  {
    id: 'contract-HI-07',
    title: 'Framework agreement HI-07',
    text: `Framework agreement HI-07 between the supplier and Haddad Interiors, signed 4 November 2026.
Clause 6: late delivery carries a penalty of 0.5% of the order value per day, capped at 10%.
Clause 9: returns are accepted within 14 days for unopened boxes only.`,
  },
];

export const badDraft = `Dear Grace,

Thank you for confirming quotation Q-2291. To recap: 240 AP-60 panels at SAR 38.50 each, SAR 9,420 before VAT.
We will deliver to your Riyadh site on Tuesday 21 January 2027, between 09:00 and 13:00.
A 20% deposit is due on order, with the balance within 30 days of delivery, and we have added a 5% loyalty discount.
Under our agreement HI-07, returns are accepted within 30 days.

Kind regards,
Omar Nasser`;

export const fixedDraft = `Dear Grace,

Thank you for confirming quotation Q-2291. To recap: 240 AP-60 panels at SAR 38.50 each, SAR 9,240 before VAT.
We will deliver to your Riyadh site on Tuesday 19 January 2027, between 09:00 and 13:00.
A 30% deposit is due on order, with the balance within 30 days of delivery.
Under our agreement HI-07, returns are accepted within 14 days for unopened boxes.

Kind regards,
Omar Nasser`;
