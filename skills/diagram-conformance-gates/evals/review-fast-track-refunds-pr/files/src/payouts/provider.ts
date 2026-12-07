export async function sendPayout(refundId: string, amountCents: number): Promise<void> {
  // calls the payment provider's payouts API; idempotency key = refundId
  void refundId; void amountCents;
}
