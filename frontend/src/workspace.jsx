import { useEffect, useState } from 'react';
import { Activity, Check, FileText, Files, RefreshCw, Search, ThumbsUp, Upload, X } from 'lucide-react';
import { api, post } from './api.js';

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const uploadLimit = 10 * 1024 * 1024;

function date(value) {
  return value ? dateFormatter.format(new Date(value)) : '—';
}

export function useResource(path) {
  const [result, setResult] = useState({ data: null, error: '', loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setResult((previous) => ({ ...previous, loading: true, error: '' }));
    api(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ data, error: '', loading: false }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResult((previous) => ({ ...previous, error: error.message, loading: false }));
      });
    return () => controller.abort();
  }, [path, version]);

  return { ...result, refresh: () => setVersion((previous) => previous + 1) };
}

function Header({ title, description, children }) {
  return <header className="section-heading"><div><h1>{title}</h1><p>{description}</p></div>{children}</header>;
}

function Refresh({ resource }) {
  return <button className="button secondary" type="button" disabled={resource.loading} onClick={resource.refresh}><RefreshCw size={16} /> Refresh</button>;
}

export function ResourceStatus({ resource, label }) {
  if (resource.error) return <p className="notice error" role="alert">{label}: {resource.error}</p>;
  if (resource.loading && !resource.data) return <p className="notice" role="status">Loading {label.toLowerCase()}…</p>;
  return null;
}

function Status({ value }) {
  return <span className={`status status-${value}`}><span />{value}</span>;
}

export function Documents() {
  const resource = useResource('/api/documents');
  const [filter, setFilter] = useState('');
  const [file, setFile] = useState(null);
  const [stage, setStage] = useState('');
  const [notice, setNotice] = useState(null);
  const documents = resource.data?.documents ?? [];
  const results = documents.filter((document) => document.title.toLowerCase().includes(filter.trim().toLowerCase()));

  async function upload(event) {
    event.preventDefault();
    if (!file || stage) return;
    if (file.size > uploadLimit) {
      setNotice({ text: 'Choose a file that is 10 MiB or smaller.', error: true });
      return;
    }
    setNotice(null);
    setStage('Preparing upload…');
    try {
      const record = await post('/api/documents/uploads', { filename: file.name });
      setStage('Uploading to S3…');
      let response;
      try {
        response = await fetch(record.upload_url, { method: 'PUT', headers: record.headers, body: file });
      } catch {
        throw new Error('Could not reach S3. Check your connection and retry the upload.');
      }
      if (!response.ok) throw new Error(`S3 rejected the upload (HTTP ${response.status}).`);
      setStage('Indexing document…');
      await post('/api/documents/complete', { document_id: record.document_id });
      setFile(null);
      setNotice({ text: 'Document indexed and ready to search.' });
    } catch (error) {
      setNotice({ text: error.message, error: true });
    } finally {
      setStage('');
      resource.refresh();
    }
  }

  return (
    <section>
      <Header title="Documents" description="Upload and manage evidence for reporting and knowledge chat."><Refresh resource={resource} /></Header>
      <form className="upload-panel panel" onSubmit={upload}>
        <div className="feature-icon"><Upload size={22} /></div>
        <div><h2>Upload a document</h2><p>PDF, DOCX, TXT or Markdown. Up to 10 MiB.</p></div>
        <div className="upload-controls">
          <label className="button secondary file-picker" title={file?.name}>
            <input type="file" aria-label="Choose document" accept=".pdf,.docx,.txt,.md" disabled={Boolean(stage)}
              onClick={(event) => { event.currentTarget.value = ''; }}
              onChange={(event) => {
                const selected = event.currentTarget.files[0];
                if (selected) { setFile(selected); setNotice(null); }
              }} />
            <span>{file?.name || 'Choose file'}</span>
          </label>
          <button className="button primary" type="submit" disabled={!file || Boolean(stage)}><Upload size={16} /> Upload</button>
        </div>
        {stage && <p className="upload-notice" role="status">{stage}</p>}
        {notice && <p className={`upload-notice ${notice.error ? 'inline-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      </form>
      <ResourceStatus resource={resource} label="Documents" />
      {resource.data && <div className="panel library">
        <div className="panel-heading"><h2>Knowledge library <span>{documents.length}</span></h2>
          <label className="search-field"><Search size={16} /><input aria-label="Search documents" placeholder="Search documents" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
        </div>
        {results.length === 0 ? <p className="empty">{filter ? 'No documents match your search.' : 'Your uploaded documents will appear here.'}</p> :
          <div className="table-wrap"><table>
            <thead><tr><th scope="col">Document</th><th scope="col">Status</th><th scope="col">Version</th><th scope="col">Added</th></tr></thead>
            <tbody>{results.map((document) => <tr key={document.id}>
              <th scope="row"><span className="file-name"><FileText size={18} />{document.title}</span></th>
              <td><Status value={document.status} /></td><td>v{document.current_version}</td><td>{date(document.created_at)}</td>
            </tr>)}</tbody>
          </table></div>}
      </div>}
    </section>
  );
}

export function Approvals() {
  const resource = useResource('/api/approvals');
  const [deciding, setDeciding] = useState(null);
  const [notice, setNotice] = useState(null);
  const requests = resource.data?.approvals ?? [];

  async function decide(id, approve) {
    if (!window.confirm(`${approve ? 'Approve' : 'Reject'} this request? Your decision will be recorded.`)) return;
    setDeciding(id);
    setNotice(null);
    try {
      const result = await post(`/api/approvals/${id}/decision`, { approve });
      setNotice({ text: `Decision recorded: ${result.status}.` });
      resource.refresh();
    } catch (error) {
      setNotice({ text: error.message, error: true });
    } finally {
      setDeciding(null);
    }
  }

  return (
    <section>
      <Header title="Approvals" description="Review requests that require a decision."><Refresh resource={resource} /></Header>
      {notice && <p className={`notice ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <ResourceStatus resource={resource} label="Approvals" />
      {resource.data && <div className="panel library">
        <div className="panel-heading"><h2>Review queue <span>{requests.filter((request) => request.status === 'pending').length} pending</span></h2></div>
        {requests.length === 0 && <p className="empty">There are no approval requests yet.</p>}
        {requests.map((request) => <article className="approval-row" key={request.id}>
          <div><h3>{request.question}</h3><p>{request.requester} · {date(request.created_at)}</p>
            {request.reviewer && <p>Reviewed by {request.reviewer} · {date(request.reviewed_at)}</p>}</div>
          <div className="approval-actions"><Status value={request.status} />
            {request.status === 'pending' && <>
              <button className="button secondary" disabled={Boolean(deciding) || resource.loading} type="button" onClick={() => decide(request.id, false)}><X size={16} /> Reject</button>
              <button className="button primary" disabled={Boolean(deciding) || resource.loading} type="button" onClick={() => decide(request.id, true)}><Check size={16} /> Approve</button>
            </>}
          </div>
        </article>)}
      </div>}
    </section>
  );
}

function SummaryCard({ icon: Icon, title, rows }) {
  return <article className="panel stat"><div className="feature-icon"><Icon size={20} /></div><h2>{title}</h2>
    <strong className="stat-total">{rows.reduce((sum, row) => sum + row.total, 0)}</strong>
    {rows.length ? <dl>{rows.map(({ label, total }) => <div key={label}><dt>{label}</dt><dd>{total}</dd></div>)}</dl>
      : <p className="muted">No records yet.</p>}
  </article>;
}

export function Metrics() {
  const workspace = useResource('/api/admin/metrics');
  const guardrails = useResource('/api/admin/guardrails');
  const feedback = { '-1': 'Unhelpful', 0: 'Neutral', 1: 'Helpful' };
  const events = { guardrail_input_blocked: 'Input blocked', guardrail_output_blocked: 'Output blocked' };
  const loading = workspace.loading || guardrails.loading;
  return (
    <section>
      <Header title="Metrics" description="Track document indexing, feedback, and guardrail activity.">
        <button className="button secondary" type="button" disabled={loading} onClick={() => { workspace.refresh(); guardrails.refresh(); }}><RefreshCw size={16} /> Refresh</button>
      </Header>
      <ResourceStatus resource={workspace} label="Workspace metrics" /><ResourceStatus resource={guardrails} label="Guardrail metrics" />
      <div className="stat-grid">
        {workspace.data && <>
          <SummaryCard icon={Files} title="Documents" rows={workspace.data.documents.map((row) => ({ label: row.status, total: row.total }))} />
          <SummaryCard icon={ThumbsUp} title="Feedback" rows={workspace.data.feedback.map((row) => ({ label: feedback[row.rating], total: row.total }))} />
        </>}
        {guardrails.data && <SummaryCard icon={Activity} title="Guardrail events" rows={guardrails.data.events.map((row) => ({ label: events[row.action] ?? row.action, total: row.total }))} />}
      </div>
    </section>
  );
}
