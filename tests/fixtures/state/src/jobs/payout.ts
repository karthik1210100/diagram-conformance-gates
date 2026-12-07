declare const sql: (s: TemplateStringsArray) => Promise<void>;
export const markPaid = () => sql`UPDATE refunds SET status = 'paid' WHERE status = 'approved'`;
