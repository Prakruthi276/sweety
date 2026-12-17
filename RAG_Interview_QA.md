# RAG Pipeline — Interview Questions & Answers
### Project: Sweety (Blood Glucose Tracker)

---

## Section 1 — What is RAG

---

**Q1. What is RAG?**

RAG stands for Retrieval Augmented Generation. It is a technique where instead of asking an AI a question directly, you first retrieve relevant data from your own database, give that data to the AI as context, and then ask the question. The AI answers based on your actual data, not from its general training knowledge.

The three stages are:
- **Retrieval** — find relevant data from the database
- **Augmentation** — inject that data into the prompt as context
- **Generation** — send the enriched prompt to the LLM and get an answer

---

**Q2. Why did you use RAG in this project?**

Without RAG, if a user asks "why are my morning readings high?", GPT gives a generic medical answer that has nothing to do with the user's actual data. With RAG, GPT first sees the user's real readings and then answers based on those specific numbers. The answer is personalized and grounded in facts, not guessed.

---

**Q3. What problem does RAG solve that fine-tuning doesn't?**

Fine-tuning trains the model on your data permanently — it is expensive, slow, and the model becomes outdated as new data comes in. RAG is dynamic — every time a user asks a question, we fetch the latest data from the database and inject it fresh. No retraining needed. New readings are automatically available to the AI the moment they are saved.

---

## Section 2 — Ingestion

---

**Q4. What is ingestion in your RAG pipeline?**

Ingestion is the process of converting raw database records into vector embeddings and storing them so they can be searched later. In this project ingestion has two paths:

**Real time** — whenever a user creates or updates a reading, the embeddings service is called in the background (fire and forget). The reading is saved first, then the embedding is generated without blocking the API response.

**Backfill** — a one-time script called `backfillEmbeddings.js` that finds all readings with no embedding row and processes them in batches of 20.

---

**Q5. What is textification and why is it needed?**

Textification is converting a structured database row into a human readable sentence. The embedding model works on text — it cannot understand integers and enum values directly.

```
{ date: "2026-12-10", slot: "MORNING_FASTING", value: 112 }
           ↓
"On 2026-12-10 (morning fasting), blood glucose was 112 mg/dL."
```

This sentence is called a chunk. It is what gets embedded and stored.

---

**Q6. Did you use any chunking library?**

No. Chunking libraries like LangChain's text splitter are needed for large unstructured documents like PDFs. In this project each database row is already one small atomic fact — one reading = one chunk. The data is pre-chunked by nature. This is called record-level chunking and it is cleaner than text splitting because there are no overlap issues and each chunk has a clear owner via the userId and readingId.

---

**Q7. What is an embedding?**

An embedding is a list of 1536 numbers that represents the meaning of a sentence. These numbers are called a vector. The key property is — sentences with similar meaning produce vectors that are close to each other in space. So "why is my fasting glucose high?" will be geometrically close to "On 2026-12-10, morning fasting was 112 mg/dL" even though they share no keywords. This is how semantic search works.

---

**Q8. Which embedding model did you use and why?**

`text-embedding-3-small` from OpenAI. It produces 1536-dimensional vectors. It is fast, cheap, and accurate enough for this use case. The same model must be used for both converting readings and converting questions — both must be in the same vector space for similarity to work correctly.

---

**Q9. Where do you store the embeddings?**

In PostgreSQL using the pgvector extension. pgvector adds a native column type `vector(1536)` to Postgres. This means no separate vector database like Pinecone or Weaviate is needed. The vectors sit right next to the original data in the same database — one less infrastructure component.

---

**Q10. What is the ReadingEmbedding table?**

It is a new table added via a Prisma migration. It stores:

| Column | Purpose |
|---|---|
| readingId | Which reading this belongs to (unique) |
| userId | Which user owns it (for security scoping) |
| content | The human readable sentence |
| embedding | The 1536 numbers as a vector(1536) column |
| createdAt | Timestamp |

It has a cascade delete — when a Reading row is deleted, Postgres automatically deletes the matching ReadingEmbedding row via the foreign key constraint.

---

**Q11. What is fire and forget and why did you use it?**

Fire and forget means starting a task without waiting for it to finish. In `readings.service.js`, after saving a reading we call `embeddingsService.upsert(reading)` without `await`. The API response goes back to the user immediately after the reading saves (~50ms). The embedding is generated in the background (~200-500ms with the OpenAI API call).

This keeps reading creation fast regardless of OpenAI latency. If OpenAI is slow or down, the reading still saves successfully. The only tradeoff is that if the user asks a question immediately after adding a reading, the embedding might not be ready yet.

---

**Q12. How does the upsert work for embeddings?**

We use `ON CONFLICT ("readingId") DO UPDATE` in raw SQL:

```sql
INSERT INTO "ReadingEmbedding" (readingId, userId, content, embedding)
VALUES (...)
ON CONFLICT ("readingId") DO UPDATE
  SET content = EXCLUDED.content,
      embedding = EXCLUDED.embedding;
```

This means if the reading already has an embedding (edit case), we replace it with the new one. If it doesn't exist (create case), we insert it fresh. One function handles both cases.

---

## Section 3 — Retrieval

---

**Q13. How does retrieval work?**

When a user asks a question:
1. The question is embedded using the same `text-embedding-3-small` model
2. A similarity search runs in Postgres using pgvector's `<=>` cosine distance operator
3. Results are filtered by `userId` so users only see their own data
4. The top 10 most relevant reading sentences are returned

```sql
SELECT content FROM "ReadingEmbedding"
WHERE "userId" = $1
ORDER BY embedding <=> $2::vector
LIMIT 10
```

---

**Q14. What is cosine similarity?**

It measures how similar two vectors are based on the angle between them. If two sentences mean the same thing, their vectors point in the same direction — cosine similarity is high (close to 1). If they are unrelated, the angle is large — similarity is low. pgvector uses the `<=>` operator for cosine distance (lower = more similar).

---

**Q15. How do you prevent one user from seeing another user's data?**

Two layers of protection:

1. The `authenticate` middleware validates the JWT token and sets `req.userId` from the token payload — not from user input
2. Every retrieval query filters `WHERE "userId" = $userId`

So even if someone passes another user's ID in the request, the middleware overrides it with the authenticated user's ID from the JWT. User A can never retrieve User B's embeddings.

---

**Q16. Why did you retrieve top 10 chunks?**

Top 10 is a balance between context quality and token cost. Too few (top 3) and you might miss relevant readings. Too many (top 50) and the prompt becomes very long, increasing OpenAI API costs and potentially confusing the model with less relevant data. 10 gives enough context for meaningful pattern analysis without being excessive.

---

## Section 4 — Generation

---

**Q17. How does the generation step work?**

After retrieval we build a messages array with two entries:

**System message** — sets GPT's behaviour:
```
"You are a health assistant for Sweety.
 Answer ONLY based on the readings context provided.
 Do not invent data. Never diagnose or prescribe."
```

**User message** — combines the retrieved readings and the question:
```
"Here are the most relevant readings from my history:
 1. On 2026-12-10 (morning fasting), blood glucose was 112 mg/dL.
 2. On 2026-12-09 (morning fasting), blood glucose was 118 mg/dL.
 ...
 My question: why are my morning readings high?"
```

This goes to `gpt-4o-mini` with `temperature: 0.2` and `stream: true`.

---

**Q18. Why temperature 0.2?**

Temperature controls how creative vs factual the model is. At 0.0 the model is completely deterministic. At 1.0 it is very creative and may hallucinate. At 0.2 it stays close to the data provided, gives factual answers, and doesn't start guessing or inventing readings that aren't in the context. For health data, low temperature is the right choice.

---

**Q19. Why gpt-4o-mini and not gpt-4o?**

gpt-4o-mini is fast and cheap. For this use case — summarizing and analyzing 10 short glucose readings — it is more than capable. gpt-4o would give the same quality answer at 10x the cost. gpt-4o-mini is the right model for structured, low-complexity analysis tasks.

---

## Section 5 — Streaming

---

**Q20. What is streaming and why did you implement it?**

Instead of waiting for the full answer and sending it at once, streaming sends each word (token) the moment GPT generates it. The user sees the answer building in real time — just like ChatGPT. This makes the UI feel fast and alive even if GPT takes 3-4 seconds to generate a full answer.

---

**Q21. How did you implement streaming on the server?**

Using SSE (Server Sent Events). The controller:
1. Sets `Content-Type: text/event-stream` and flushes headers immediately
2. Loops through the OpenAI stream with `for await`
3. Writes each token as `data: {"token":"word"}\n\n`
4. Sends `data: [DONE]\n\n` when finished
5. Calls `res.end()` to close the connection

```js
for await (const chunk of stream) {
  const token = chunk.choices[0]?.delta?.content;
  if (token) {
    res.write(`data: ${JSON.stringify({ token })}\n\n`);
  }
}
res.write('data: [DONE]\n\n');
res.end();
```

---

**Q22. How did you implement streaming on the client?**

Using native `fetch` with a `ReadableStream` reader. Axios does not support streaming so `fetch` was used specifically for this endpoint. The client reads the stream line by line, parses each `data:` event, extracts the token, and appends it to the assistant's message bubble in real time.

---

**Q23. Why SSE and not WebSockets?**

SSE is one-directional — server sends data to client. WebSockets are two-directional. For streaming a chat response the client only needs to receive tokens, not send anything back while streaming. SSE is simpler, requires no extra setup, and works perfectly for this one-directional use case.

---

**Q24. What happens when an error occurs after headers are flushed?**

Once `res.flushHeaders()` is called, headers are already sent. You cannot send a new JSON error response. The normal Express error handler won't work. Instead we write the error into the SSE stream itself:

```js
catch (err) {
  res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
} finally {
  res.end();
}
```

The client reads the `error` field and displays it in the chat UI instead of crashing.

---

## Section 6 — Infrastructure

---

**Q25. Why do you need Docker for this project?**

pgvector is not part of standard PostgreSQL — it is a separate extension that needs to be compiled and installed. On Windows this requires C++ build tools and manual file copying. The Docker image `pgvector/pgvector:pg16` comes with pgvector pre-installed. One `docker compose up` command gives a fully working pgvector-enabled Postgres with no manual setup. The image is never pushed to GitHub — only the `docker-compose.yml` config file is committed. Anyone who clones the repo runs `docker compose up -d` and gets the database immediately.

---

**Q26. Why did you use raw SQL for vector operations instead of Prisma?**

Prisma does not natively support the `vector` type or the `<=>` cosine distance operator. When a column is defined as `Unsupported("vector(1536)")` in the Prisma schema, Prisma skips it in the generated client. So all vector insert, upsert, and similarity search operations use `$executeRaw` and `$queryRawUnsafe` with plain SQL. All other operations (users, readings, reports) still use Prisma's normal query builder.

---

**Q27. What does the init.sql file do?**

It runs once when the Docker container is first created (on fresh volume). It:
1. Enables the pgvector extension: `CREATE EXTENSION IF NOT EXISTS vector`
2. Sets the database timezone to avoid DBeaver connection issues

---

## Section 7 — Architecture decisions

---

**Q28. Why did you not use LangChain or LlamaIndex?**

Those frameworks are designed for complex pipelines — multiple data sources, PDF parsing, recursive chunking, agents, memory. This project has a simple and clean data model — structured database rows that are already pre-chunked. Adding LangChain would be over-engineering. We only needed three things: OpenAI SDK, pgvector, and Prisma raw SQL. That's the entire RAG stack.

---

**Q29. What are the limitations of your current RAG implementation?**

- If the user adds a reading and immediately asks a question, the new reading's embedding might not be ready yet (fire and forget delay)
- Top 10 retrieval is fixed — no date range filter to narrow context further
- No conversation memory — each question is independent, the AI doesn't remember previous questions in the same session
- Local Postgres cannot run the AI Chat feature because pgvector is not installed on standard Postgres

---

**Q30. How would you improve this pipeline in the future?**

- Add a date range filter to retrieval (e.g. only last 30 days) for tighter context
- Add conversation memory — pass previous messages to GPT so it can answer follow-up questions
- Add a cosine similarity threshold — only return chunks above a minimum similarity score, ignore irrelevant ones
- Cache embeddings for unchanged readings to avoid redundant API calls
- Add streaming error recovery on the client — retry the question if the stream fails midway

---

## One line summary for the interview opener

*"I built a RAG pipeline where user blood glucose readings are converted to vector embeddings using OpenAI's text-embedding-3-small model, stored in PostgreSQL with the pgvector extension via Docker, and retrieved by cosine similarity to answer user questions through a streaming chat interface powered by gpt-4o-mini."*
