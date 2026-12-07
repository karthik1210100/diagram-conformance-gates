declare const sql: (q: string, ...a: unknown[]) => Promise<void>;
export const changeEmail = (id: number, email: string) => sql("UPDATE users SET email = $1 WHERE id = $2", email, id);
