export type BotId = 'fable-5.1' | 'astra-6';
export type Channel = 'mention' | 'reply' | 'dm';

export type InboundMessage = {
  bot: BotId;
  channel: Channel;
  messageId: string;
  authorId: string;
  text: string;
};

export type ReplyInput = {
  bot: BotId;
  channel: Channel;
  messageId: string;
  authorId: string;
  text: string;
  idempotencyKey: string;
};

export type HistoryMessage = { role: 'user' | 'assistant'; content: string };
export type ModelMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type MessageRecord = InboundMessage & {
  id: string;
  mindId: string;
  model: string;
  status: 'queued' | 'running' | 'posting' | 'sent' | 'failed';
  createdAt: number;
  updatedAt: number;
  sessionId?: string;
  taskArn?: string;
  leaseUntil?: number;
  reply?: string;
  postId?: string;
};

export type SessionRecord = {
  id: string;
  sessionId: string;
  messageKey: string;
  bot: BotId;
  model: string;
  mindId: string;
  authorId: string;
  message: { id: string; text: string };
  status: 'running' | 'complete' | 'expired';
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
  attempt: number;
  modelCalls: number;
  paidMicros: number;
  limitReachedAt?: number;
  outOfFundsAt?: number;
  tenantRevision: number;
  reply?: string;
  history?: HistoryMessage[];
  workspaceKey?: string;
};

export type TenantRecord = {
  id: string;
  revision: number;
  bot: BotId;
  mindId: string;
  authorId: string;
  history?: HistoryMessage[];
  workspaceKey?: string;
  updatedAt: number;
};

