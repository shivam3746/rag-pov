import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowUpRight, Compass, Files, Leaf, MessageSquare, MessagesSquare, Plus, ShieldCheck } from 'lucide-react';
import '@fontsource-variable/manrope';
import './styles.css';
import { Chat, conversationKey } from './chat.jsx';
import { Carbon } from './carbon.jsx';
import { Approvals, Documents, Metrics } from './workspace.jsx';

const pages = {
  carbon: { title: 'Carbon inventory', icon: Leaf, component: Carbon },
  chat: { title: 'Knowledge chat', icon: MessagesSquare },
  documents: { title: 'Documents', icon: Files, component: Documents },
  approvals: { title: 'Approvals', icon: ShieldCheck, component: Approvals },
  metrics: { title: 'Metrics', icon: Activity, component: Metrics },
};

const recentKey = 'atlas_recent_chats';

function readRecent() {
  try {
    const recent = JSON.parse(sessionStorage.getItem(recentKey));
    return Array.isArray(recent) ? recent : [];
  } catch {
    return [];
  }
}

function currentPage() {
  const page = location.hash.slice(1);
  return Object.hasOwn(pages, page) ? page : 'carbon';
}

function App() {
  const [page, setPage] = useState(currentPage);
  const [selection, setSelection] = useState(() => ({ key: 0, id: sessionStorage.getItem(conversationKey) }));
  const [recent, setRecent] = useState(readRecent);

  useEffect(() => {
    const syncPage = () => setPage(currentPage());
    window.addEventListener('hashchange', syncPage);
    return () => window.removeEventListener('hashchange', syncPage);
  }, []);

  useEffect(() => {
    sessionStorage.setItem(recentKey, JSON.stringify(recent));
  }, [recent]);

  function openChat(id = null) {
    if (id) sessionStorage.setItem(conversationKey, id);
    else sessionStorage.removeItem(conversationKey);
    setSelection((previous) => ({ key: previous.key + 1, id }));
    setPage('chat');
    location.hash = 'chat';
  }

  function rememberChat(id, title) {
    setSelection((previous) => ({ ...previous, id }));
    setRecent((previous) => [
      previous.find((item) => item.id === id) ?? { id, title },
      ...previous.filter((item) => item.id !== id),
    ].slice(0, 8));
  }

  const WorkspaceView = pages[page].component;
  return (
    <div className="shell">
      <a href="#workspace-main" className="skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById('workspace-main').focus();
      }}>Skip to content</a>
      <aside className="sidebar">
        <div className="sidebar-heading">
          <a className="brand" href="#carbon" aria-label="TonneTrail home">
            <span className="brand-mark"><Compass size={21} /></span>
            <span>TonneTrail</span>
          </a>
          <button className="button new-chat" type="button" onClick={() => openChat()}><Plus size={17} /> New chat</button>
        </div>
        <nav aria-label="Workspace">
          {Object.entries(pages).map(([key, { title, icon: Icon }]) => (
            <a key={key} href={`#${key}`} aria-current={key === page ? 'page' : undefined}>
              <Icon size={18} /> <span>{title}</span>
            </a>
          ))}
        </nav>
        {recent.length > 0 && <section className="recent" aria-labelledby="recent-title">
          <h2 id="recent-title">Recent chats</h2>
          <ul>{recent.map(({ id, title }) => <li key={id}>
            <button type="button" title={title} aria-current={page === 'chat' && id === selection.id ? 'true' : undefined}
              onClick={() => { if (id !== selection.id) openChat(id); else location.hash = 'chat'; }}>
              <MessageSquare size={15} /><span>{title}</span>
            </button>
          </li>)}</ul>
        </section>}
        <div className="sidebar-footer">
          <span className="workspace-avatar" aria-hidden="true">A</span>
          <div><strong>Demo workspace</strong><small>No sign-in required</small></div>
        </div>
      </aside>
      <main className="main" id="workspace-main" tabIndex={-1}>
        <header className="topbar">
          <div className="view-label">{pages[page].title}</div>
          <a className="button secondary api-link" href="/api/docs" target="_blank" rel="noreferrer">API docs <ArrowUpRight size={15} /></a>
        </header>
        <div className={`page ${page === 'chat' ? 'chat-page' : ''}`}>
          <div className="chat-surface" hidden={page !== 'chat'}>
            <Chat key={selection.key} focusComposer={selection.key > 0 && !selection.id}
              rememberChat={rememberChat} openApprovals={() => { location.hash = 'approvals'; }} />
          </div>
          {WorkspaceView && <WorkspaceView />}
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
