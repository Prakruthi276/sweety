import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { getAccessToken } from '../api/client';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const SLOT_LABELS = {
  MORNING_FASTING: 'Morning (fasting)',
  AFTER_BREAKFAST: 'After breakfast',
  AFTER_LUNCH: 'After lunch',
  AFTER_DINNER: 'After dinner',
};

export default function ChatPage() {
  const { chatMessages: messages, setChatMessages: setMessages, chatStreaming: streaming, setChatStreaming: setStreaming, chatError: error, setChatError: setError } = useOutletContext();
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(null); // { token, toolName, toolArgs }
  const bottomRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const appendAssistantToken = (id, token) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, content: m.content + token } : m))
    );
  };

  const finaliseAssistant = (id) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, streaming: false } : m))
    );
  };

  // Shared SSE reader — used by both sendMessage and confirmReading
  const readStream = async (res, assistantId) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6).trim();
        if (payload === '[DONE]') return;
        try {
          const parsed = JSON.parse(payload);
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.token) appendAssistantToken(assistantId, parsed.token);
          if (parsed.pending) {
            // LLM detected a tool call — show confirm card, stop streaming
            setPending(parsed.pending);
            return;
          }
          if (parsed.tool_call?.name === 'addReading') {
            const r = parsed.tool_call.result;
            setMessages((prev) => [
              ...prev,
              {
                id: Date.now(),
                role: 'tool',
                content: `✅ Reading saved — ${SLOT_LABELS[r.slot] ?? r.slot} on ${r.date}: ${r.value} mg/dL`,
              },
            ]);
          }
        } catch (parseErr) {
          if (parseErr.message !== 'skip') throw parseErr;
        }
      }
    }
  };

  const sendMessage = async (e) => {
    e.preventDefault();
    const question = input.trim();
    if (!question || streaming) return;

    setError('');
    setInput('');
    setPending(null);

    const userMsg = { id: Date.now(), role: 'user', content: question };
    const assistantId = Date.now() + 1;
    const assistantMsg = { id: assistantId, role: 'assistant', content: '', streaming: true };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    try {
      const token = getAccessToken();
      const controller = new AbortController();
      abortRef.current = controller;

      const res = await fetch(`${API_URL}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `Server error ${res.status}`);
      }

      await readStream(res, assistantId);
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Something went wrong. Please try again.');
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
    } finally {
      finaliseAssistant(assistantId);
      setStreaming(false);
      abortRef.current = null;
    }
  };

  // Called when user clicks Yes or No on the confirm card
  const confirmReading = async (confirmed) => {
    if (!pending) return;

    const { token: pendingToken, toolArgs } = pending;
    setPending(null);

    const assistantId = Date.now();
    const assistantMsg = { id: assistantId, role: 'assistant', content: '', streaming: true };
    setMessages((prev) => [...prev, assistantMsg]);
    setStreaming(true);

    try {
      const accessToken = getAccessToken();

      const res = await fetch(`${API_URL}/chat/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ token: pendingToken, cancelled: !confirmed }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `Server error ${res.status}`);
      }

      await readStream(res, assistantId);
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
    } finally {
      finaliseAssistant(assistantId);
      setStreaming(false);
    }
  };

  const clearChat = () => {
    abortRef.current?.abort();
    setMessages([]);
    setError('');
    setStreaming(false);
    setPending(null);
  };

  return (
    <section className="card chat-card">
      <div className="chat-header">
        <h2>Ask about your readings</h2>
        {messages.length > 0 && (
          <button type="button" className="secondary small-btn" onClick={clearChat}>
            Clear
          </button>
        )}
      </div>

      <div className="chat-messages" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && !pending && (
          <p className="chat-empty muted">
            Ask anything about your blood glucose history — trends, patterns, or specific dates.
          </p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`chat-bubble chat-bubble--${m.role}`}>
            <span className="chat-role">
              {m.role === 'user' ? 'You' : m.role === 'tool' ? 'Action' : 'Sweety AI'}
            </span>
            <p className="chat-text">
              {m.content}
              {m.streaming && <span className="chat-cursor" aria-hidden="true" />}
            </p>
          </div>
        ))}

        {/* Confirm card — shown when LLM detects an addReading intent */}
        {pending?.toolName === 'addReading' && (
          <div className="confirm-card" role="alertdialog" aria-label="Confirm reading">
            <p className="confirm-title">Add this reading?</p>
            <ul className="confirm-details">
              <li><span>Date</span><strong>{pending.toolArgs.date}</strong></li>
              <li><span>Slot</span><strong>{SLOT_LABELS[pending.toolArgs.slot] ?? pending.toolArgs.slot}</strong></li>
              <li><span>Value</span><strong>{pending.toolArgs.value} mg/dL</strong></li>
            </ul>
            <div className="confirm-actions">
              <button type="button" onClick={() => confirmReading(true)} disabled={streaming}>
                Yes, add it
              </button>
              <button type="button" className="secondary" onClick={() => confirmReading(false)} disabled={streaming}>
                No, cancel
              </button>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      <form className="chat-form" onSubmit={sendMessage}>
        <input
          type="text"
          placeholder="e.g. Add my morning fasting reading as 110 for today"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming || !!pending}
          maxLength={500}
          aria-label="Ask a question about your readings"
        />
        <button type="submit" disabled={streaming || !input.trim() || !!pending}>
          {streaming ? 'Thinking…' : 'Ask'}
        </button>
      </form>
    </section>
  );
}
