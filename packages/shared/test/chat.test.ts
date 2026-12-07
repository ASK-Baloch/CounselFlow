import { describe, expect, it } from 'vitest';
import {
  EMPTY_QUESTION_MESSAGE,
  MAX_QUESTION_LENGTH,
  askQuestionRequestSchema,
  chatStreamEventSchema,
} from '../src/chat.js';
import { ERROR_CODES } from '../src/errors.js';

describe('askQuestionRequestSchema (SRS-25, UC-07 alt 3)', () => {
  it('trims the question', () => {
    expect(askQuestionRequestSchema.parse({ question: '  Who are the parties?  ' })).toEqual({
      question: 'Who are the parties?',
    });
  });

  it.each(['', '   \n\t '])('refuses an empty question (%j) with the UC-07 message', (question) => {
    const result = askQuestionRequestSchema.safeParse({ question });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(EMPTY_QUESTION_MESSAGE);
  });

  it('accepts exactly 1,000 characters and refuses 1,001', () => {
    expect(
      askQuestionRequestSchema.safeParse({ question: 'q'.repeat(MAX_QUESTION_LENGTH) }).success,
    ).toBe(true);
    expect(
      askQuestionRequestSchema.safeParse({ question: 'q'.repeat(MAX_QUESTION_LENGTH + 1) }).success,
    ).toBe(false);
  });
});

describe('chatStreamEventSchema (ADR-010)', () => {
  it('parses each event type', () => {
    const message = {
      id: 'm1',
      conversationId: 'c1',
      sender: 'assistant',
      textContent: 'Ninety days [1].',
      status: 'answered',
      citations: [
        {
          marker: 1,
          documentId: 'd1',
          pageStart: 2,
          pageEnd: 2,
          chunkIndex: 0,
          quote: 'ninety (90) days',
          score: 0.8,
        },
      ],
      timestamp: '2026-12-07T00:00:00.000Z',
    };
    const events = [
      { type: 'ready', conversationId: 'c1' },
      { type: 'token', text: 'Nin' },
      {
        type: 'done',
        userMessage: { ...message, sender: 'user', status: undefined, citations: [] },
        assistantMessage: message,
      },
      { type: 'error', code: 'SERVICE_UNAVAILABLE', message: 'x', retryAfterSeconds: 30 },
    ];
    for (const event of events) expect(chatStreamEventSchema.safeParse(event).success).toBe(true);
  });

  it('refuses a citation with a fractional page number', () => {
    const result = chatStreamEventSchema.safeParse({
      type: 'done',
      userMessage: {
        id: 'u',
        conversationId: 'c',
        sender: 'user',
        textContent: 'q',
        citations: [],
        timestamp: 't',
      },
      assistantMessage: {
        id: 'a',
        conversationId: 'c',
        sender: 'assistant',
        textContent: 'a',
        status: 'answered',
        citations: [
          {
            marker: 1,
            documentId: 'd',
            pageStart: 2.5,
            pageEnd: 3,
            chunkIndex: 0,
            quote: 'x',
            score: 1,
          },
        ],
        timestamp: 't',
      },
    });
    expect(result.success).toBe(false);
  });
});

describe('error catalogue (ADR-007 decision 14)', () => {
  it('includes the Phase 3 chat codes', () => {
    expect(ERROR_CODES).toContain('DOCUMENT_NOT_READY');
    expect(ERROR_CODES).toContain('CHAT_IN_PROGRESS');
  });
});
