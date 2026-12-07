# ADR-012: LLM model `openai/gpt-oss-120b` on Groq

- **Status:** Accepted (owner decision 2026-12-07)
- **Date:** 2026-12-07
- **Supersedes:** ADR-004
- **Deviation:** C25

## Context

The SRS names "Llama 3 via the Groq API" (SRS-27, SRS-28, UC-07 step 7, Ch3 SD 03). ADR-004 chose `llama-3.3-70b-versatile`, with `openai/gpt-oss-120b` as the fallback, and required a check that the model is still in production before use. That check was run on 2026-12-07:

| Source                                                                 | Result                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Groq deprecations](https://console.groq.com/docs/deprecations)        | Under "August 16, 2026: `llama-3.1-8b-instant` and `llama-3.3-70b-versatile`": shutdown date 08/16/26. "This deprecation applies to free and developer-tier usage; enterprise customers with a committed-spend contract are not affected." Recommended replacements: `openai/gpt-oss-120b` or `qwen/qwen3.6-27b`. |
| [Groq models](https://console.groq.com/docs/models)                    | Still lists `llama-3.3-70b-versatile` under Production Models, which contradicts the deprecations page.                                                                                                                                                                                                           |
| Live API, project key: `GET /openai/v1/models`                         | No Llama 3 chat model. Chat models: `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`.                                                                                                                                                                                                |
| Live API: chat completion with `llama-3.3-70b-versatile`               | 404 `model_not_found`                                                                                                                                                                                                                                                                                             |
| Live API: chat completion with `openai/gpt-oss-120b`, `temperature: 0` | 200                                                                                                                                                                                                                                                                                                               |
| Groq console, org limits for `openai/gpt-oss-120b` (owner, 2026-12-07) | 30 requests/min, 1K requests/day, 8K tokens/min, 200K tokens/day                                                                                                                                                                                                                                                  |

[Model page](https://console.groq.com/docs/model/openai/gpt-oss-120b) for `openai/gpt-oss-120b`: context window 131,072 tokens, maximum output 65,536 tokens. gpt-oss-120b is an open-weight model.

[Reasoning](https://console.groq.com/docs/reasoning) and the [API reference](https://console.groq.com/docs/api-reference):

- gpt-oss supports `reasoning_effort` `low`, `medium` and `high`, with medium as the default.
- `include_reasoning: false` "Excludes reasoning from the response".
- `reasoning_format` is not supported for gpt-oss.
- `temperature` ranges 0–2. The reasoning page recommends 0.5–0.7 to avoid repetition.
- `seed` gives best-effort determinism: "Determinism is not guaranteed".
- `max_tokens` is deprecated in favour of `max_completion_tokens`.

## Decision

1. **Model.** Use `openai/gpt-oss-120b` through Groq. The model ID is read from `GROQ_MODEL` and never hard-coded.
2. **Generation settings** (env or config):
   - `temperature=0`, per Ch3 SD 03 (accepted by the live API on 2026-12-07);
   - `seed` from env;
   - `reasoning_effort=low`;
   - `include_reasoning=false`;
   - `max_completion_tokens=1024`.

   Reasoning text is never shown, stored or logged. A test checks that no reasoning reaches the streamed answer.

3. **Measuring tokens.** Reasoning tokens count toward the token limits, so every question records its input, reasoning and output tokens from Groq's usage data. Latency is measured to the first **content** token, not the first reasoning token, against SRS §3.3's 800 ms target.
4. **Rate limits.** Design for 30 RPM, 1K RPD, 8K TPM and 200K TPD.
   - On a Groq 429 the gateway returns `SERVICE_UNAVAILABLE` with the UC-07 alt 2 message ("AI service temporarily unavailable. Please try again shortly.") and a `Retry-After` hint from Groq's reset header.
   - Retries happen only before the first token.
   - The eval runner throttles to the per-minute limit, stays within the daily limit, and resumes the next day if needed.
5. **Comparison run.** If the daily budget allows, the eval also runs `qwen/qwen3.8-27b` once, as a comparison only.

## Alternatives considered

- **Keep `llama-3.3-70b-versatile`.** Unavailable to this account (404). It now needs a Groq enterprise committed-spend contract, which is a paid service that needs owner approval.
- **`qwen/qwen3.6-27b`** (the deprecations page's suggestion). 404 on this account, which lists `qwen/qwen3.8-27b` instead.
- **`openai/gpt-oss-20b`.** Same rate limits and a smaller model, with no advantage under these limits.

## Consequences

- The SRS's "Llama 3" is not met. Recorded as deviation C25 with the evidence above. The RAG architecture, provider and grounding rules are unchanged.
- At about 5–6k tokens per question, 8K TPM allows about one question per minute and 200K TPD about 33 per day. This limits the demo and spreads the 60-question eval over two days.
- gpt-oss reasons before it answers, which adds latency. The SRS §3.3 targets are measured and reported, not assumed.
- A future model change is one env var plus a re-run of the eval set, as ADR-004 intended.
