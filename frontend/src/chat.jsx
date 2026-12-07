import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, BookOpen, Compass, FileText, Paperclip, ShieldCheck, ThumbsUp, UsersRound } from 'lucide-react';
import { api, post } from './api.js';

export const conversationKey = 'atlas_conversation_id';
const suggestions = [
  { icon: BookOpen, title: 'Scope 2 methods', description: 'Compare reporting methods.', question: 'What is the difference between location-based and market-based Scope 2?' },
  { icon: UsersRound, title: 'Emission factors', description: 'Check which factor applies.', question: 'What should I check before using a grid emission factor?' },
  { icon: ShieldCheck, title: 'Evidence checklist', description: 'Prepare for a reviewer.', question: 'What evidence should we retain for purchased electricity emissions?' },
];

function Sources({ sources }) {
  const [feedback, setFeedback] = useState('idle');
  async function sendFeedback() {
    setFeedback('saving');
    try {
      await post('/api/feedback', { rating: 1 });
      setFeedback('saved');
    } catch {
      setFeedback('failed');
    }
  }

  return (
    <div className="sources">
      <h3><BookOpen size={15} /> Sources <span>{sources.length}</span></h3>
      {sources.map((source) => (
        <details key={source.index}>
          <summary><FileText size={15} /> <span>[{source.index}] {source.title}</span><small>Page {source.page}</small></summary>
          <p>{source.excerpt}</p>
        </details>
      ))}
      <button className="text-button" type="button" disabled={feedback === 'saving' || feedback === 'saved'} onClick={sendFeedback}>
        <ThumbsUp size={15} /> {feedback === 'saved' ? 'Feedback saved' : 'Helpful'}
      </button>
      {feedback === 'failed' && <small role="alert">Could not save your feedback. Try again.</small>}
    </div>
  );
}

export function Chat({ focusComposer, openApprovals, rememberChat }) {
  const [initialId] = useState(() => sessionStorage.getItem(conversationKey));
  const conversation = useRef(initialId);
  const pendingRequest = useRef(null);
  const input = useRef(null);
  const thread = useRef(null);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(Boolean(initialId));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const showWelcome = !loadingHistory && messages.length === 0;

  useEffect(() => {
    if (focusComposer) input.current?.focus();
  }, [focusComposer]);

  useEffect(() => () => pendingRequest.current?.abort(), []);

  useEffect(() => {
    if (!initialId) return;
    const controller = new AbortController();
    api(`/api/conversations/${encodeURIComponent(initialId)}/messages`, { signal: controller.signal })
      .then((result) => {
        if (conversation.current === initialId) {
          setMessages(result.messages.map((message, index) => ({ ...message, id: `saved-${index}` })));
        }
      })
      .catch((exception) => {
        if (!controller.signal.aborted && conversation.current === initialId) setError(exception.message);
      })
      .finally(() => {
        if (!controller.signal.aborted && conversation.current === initialId) setLoadingHistory(false);
      });
    return () => controller.abort();
  }, [initialId]);

  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [messages, sending]);

  async function send(event) {
    event.preventDefault();
    const prompt = question.trim();
    if (prompt.length < 3 || pendingRequest.current || loadingHistory) return;
    const id = conversation.current ?? crypto.randomUUID();
    conversation.current = id;
    sessionStorage.setItem(conversationKey, id);
    const controller = new AbortController();
    pendingRequest.current = controller;
    setError('');
    setSending(true);
    setQuestion('');
    setMessages((previous) => [...previous, { id: crypto.randomUUID(), role: 'user', content: prompt }]);
    try {
      const result = await post('/api/chat', { question: prompt, conversation_id: id }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.conversation_id) rememberChat(result.conversation_id, prompt);
      setMessages((previous) => [...previous, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: result.answer,
        sources: result.sources,
        pendingApproval: result.status === 'pending_approval',
      }]);
    } catch (exception) {
      if (!controller.signal.aborted) setError(exception.message);
    } finally {
      if (pendingRequest.current === controller) {
        pendingRequest.current = null;
        setSending(false);
      }
    }
  }

  return (
    <section className={showWelcome ? 'chat chat-empty' : 'chat chat-active'} aria-labelledby="chat-title">
      {showWelcome ? <header className="welcome">
        <div className="welcome-mark" aria-hidden="true"><Compass size={39} strokeWidth={1.25} /></div>
        <h1 id="chat-title">Ask your <span>knowledge base.</span></h1>
        <p>Get answers from your workspace documents, with sources you can check.</p>
      </header> : <>
        <h1 id="chat-title" className="sr-only">Conversation</h1>
        <div className="thread" ref={thread}>
        {loadingHistory ? <p className="muted" role="status">Loading conversation…</p> : (
          <ol className="messages" aria-live="polite">
            {messages.map((message) => (
              <li className={`message ${message.role}`} key={message.id}>
                <div className="message-author">{message.role === 'user' ? 'You' : <><Compass size={16} /> TonneTrail</>}</div>
                <p>{message.content}</p>
                {message.sources?.length > 0 && <Sources sources={message.sources} />}
                {message.pendingApproval && <button className="text-button" onClick={openApprovals}>Review approval request <ArrowRight size={16} /></button>}
              </li>
            ))}
          </ol>
        )}
        {sending && <p className="searching" role="status"><span /> Searching workspace documents…</p>}
        </div>
      </>}
      <div className="composer-wrap">
        {error && <p className="notice error" role="alert">{error}</p>}
        <form className="composer" onSubmit={send}>
          <textarea ref={input} aria-label="Ask a question" placeholder="Ask about an emissions method or reporting document…" maxLength={2000} value={question}
            onChange={(event) => setQuestion(event.target.value)} rows={2}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send(event);
              }
            }} />
          <div className="composer-actions">
            <a className="composer-documents" href="#documents"><Paperclip size={15} /> Add documents</a>
            <button type="submit" className="button primary send" disabled={question.trim().length < 3 || sending || loadingHistory}>Send <ArrowUp size={16} /></button>
          </div>
        </form>
      </div>
      {showWelcome && <div className="suggestions" aria-label="Suggested questions">
        {suggestions.map(({ icon: Icon, title, description, question: suggested }) => (
          <button key={title} type="button" onClick={() => { setQuestion(suggested); input.current.focus(); }}>
            <Icon className="suggestion-icon" size={18} />
            <ArrowUpRight className="suggestion-arrow" size={15} />
            <strong>{title}</strong>
            <span>{description}</span>
          </button>
        ))}
      </div>}
      <p className="composer-note">Check the cited sources before acting on an answer.</p>
    </section>
  );
}
