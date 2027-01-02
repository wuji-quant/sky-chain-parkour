declare global {
  interface Env {
    ACCOUNTS: DurableObjectNamespace<import('./auth').AccountDO>;
    JWT_SECRET?: string;
    REVIEWER_PASSWORD?: string;
    ALLOWED_ORIGINS?: string;
  }
}

export {};
