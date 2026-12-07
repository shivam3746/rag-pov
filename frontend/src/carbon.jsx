import { useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, Building2, Check, Plus, X } from 'lucide-react';
import { post } from './api.js';
import { ResourceStatus, useResource } from './workspace.jsx';

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });
const monthName = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const currentYear = new Date().getFullYear();
const activeFirmKey = 'atlas_carbon_firm';

function countriesByName(codes) {
  return codes.map((code) => ({ code, label: countryNames.of(code) }))
    .sort((first, second) => first.label.localeCompare(second.label));
}

function CountryField({ label, name = 'country', countries }) {
  return <label>{label}<select name={name} defaultValue="" required>
    <option value="" disabled>Choose a country or territory</option>
    {countries.map(({ code, label: country }) => <option key={code} value={code}>{country}</option>)}
  </select></label>;
}

function TextField({ label, name, optional, ...attributes }) {
  return <label>{label}<input name={name} required={!optional} {...attributes} /></label>;
}

function Editor({ title, description, submit, actionLabel, initiallyOpen, children }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setStatus(null);
    try {
      await submit(Object.fromEntries(new FormData(form)));
      form.reset();
      setStatus({ text: 'Saved.' });
    } catch (error) {
      setStatus({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  return <details className="panel inventory-editor" open={initiallyOpen || undefined}>
    <summary><Plus size={16} /> {title}</summary>
    {description && <p>{description}</p>}
    <form onSubmit={save}>
      <fieldset disabled={busy} className="inventory-fields">{children}</fieldset>
      <div className="inventory-actions">
        <button className="button primary" type="submit" disabled={busy}>{busy ? 'Saving…' : actionLabel}</button>
        {status && <p className={status.error ? 'inline-error' : ''} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
      </div>
    </form>
  </details>;
}

export function Carbon() {
  const firms = useResource('/api/carbon/firms');
  const [selected, setSelected] = useState(() => sessionStorage.getItem(activeFirmKey));
  const [year, setYear] = useState(currentYear);
  const active = firms.data?.firms.find(({ id }) => id === selected) ?? firms.data?.firms[0];

  function selectFirm(id) {
    sessionStorage.setItem(activeFirmKey, id);
    setSelected(id);
  }

  async function addFirm(body) {
    const firm = await post('/api/carbon/firms', body);
    selectFirm(firm.id);
    firms.refresh();
  }

  return <section className="inventory" aria-labelledby="inventory-title">
    <header className="section-heading"><div>
      <h1 id="inventory-title">Carbon inventory</h1>
      <p>Track purchased electricity and trace reported emissions back to your evidence.</p>
    </div></header>
    <ResourceStatus resource={firms} label="Firms" />
    {firms.data && <>
      <div className="inventory-toolbar panel">
        <div className="feature-icon" aria-hidden="true"><Building2 size={20} /></div>
        <label>Reporting firm<select value={active?.id ?? ''} onChange={(event) => selectFirm(event.target.value)}>
          {!active && <option value="">No firms yet</option>}
          {firms.data.firms.map((firm) => <option key={firm.id} value={firm.id}>
            {firm.name} · {countryNames.of(firm.registration_country)}
          </option>)}
        </select></label>
        <label>Reporting year<select value={year} onChange={(event) => setYear(Number(event.target.value))}>
          {Array.from({ length: currentYear + 2 - 1900 }, (_, offset) => currentYear + 1 - offset)
            .map((option) => <option key={option} value={option}>{option}</option>)}
        </select></label>
        {active && <a className="button secondary inventory-export" href={`/api/carbon/firms/${active.id}/export?year=${year}`}>
          <ArrowDownToLine size={16} /> Export inventory CSV
        </a>}
      </div>
      <Editor title="Add a firm" actionLabel="Create firm" submit={addFirm} initiallyOpen={!active}>
        <TextField label="Legal name" name="name" maxLength={160} />
        <CountryField label="Registration country or territory" name="registration_country" countries={countriesByName(firms.data.country_codes)} />
      </Editor>
      {active && <FirmInventory key={`${active.id}-${year}`} firmId={active.id} year={year} countries={countriesByName(firms.data.country_codes)} />}
    </>}
  </section>;
}

function FirmInventory({ firmId, year, countries }) {
  const endpoint = `/api/carbon/firms/${firmId}`;
  const report = useResource(`${endpoint}?year=${year}`);
  const inventory = report.data;
  async function save(path, body) {
    await post(endpoint + path, body);
    report.refresh();
  }

  return <>
    <ResourceStatus resource={report} label="Inventory" />
    {inventory && <>
      <div className="stat-grid inventory-stats">
        <article className="panel stat"><h2>Approved electricity</h2><strong className="stat-total">{number.format(inventory.summary.kwh)} <small>kWh</small></strong></article>
        <article className="panel stat"><h2>Scope 2 · location-based</h2><strong className="stat-total">{number.format(inventory.summary.tco2e)} <small>tCO₂e</small></strong></article>
        <article className="panel stat"><h2>Readings awaiting review</h2><strong className="stat-total">{inventory.summary.pending}</strong></article>
      </div>
      <div className="inventory-editors">
        <Editor title="Add operating site" actionLabel="Add site" submit={(body) => save('/sites', body)}>
          <TextField label="Site name" name="name" maxLength={160} />
          <CountryField label="Site country or territory" countries={countries} />
          <TextField label="Grid region or state (optional)" name="region" optional maxLength={160} />
        </Editor>
        <Editor title="Add reporting obligation" description="Track the frameworks this firm needs to review. This does not generate a framework filing."
          actionLabel="Add obligation" submit={(body) => save('/obligations', { ...body, reporting_year: year })}>
          <TextField label="Reporting jurisdiction or exchange" name="jurisdiction" maxLength={160} />
          <TextField label="Reporting framework" name="framework" maxLength={160} placeholder="For example, SEBI BRSR" />
        </Editor>
        {inventory.reviewer && <Editor title="Register electricity factor" description="Use a published location-based grid factor and record its year and version."
          actionLabel="Register factor" submit={(body) => save('/factors', body)}>
          <CountryField label="Factor country or territory" countries={countries} />
          <TextField label="Factor grid region (optional)" name="region" optional maxLength={160} />
          <TextField label="Factor year" name="factor_year" type="number" defaultValue={year} min={1900} max={2200} />
          <TextField label="Factor (kg CO₂e/kWh)" name="kg_co2e_per_kwh" type="number" min="0" step="0.0000000001" />
          <TextField label="Source title" name="source_title" maxLength={160} />
          <TextField label="Source version" name="source_version" maxLength={160} />
          <TextField label="Source URL" name="source_url" type="url" placeholder="https://…" />
        </Editor>}
        {inventory.sites.length > 0 && inventory.factors.length > 0 && inventory.documents.length > 0
          ? <ReadingEditor inventory={inventory} year={year} save={save} />
          : <div className="panel inventory-prerequisites">
            <h2>Record electricity use</h2><p>Add an operating site, register a grid factor, and <a href="#documents">upload evidence</a> before submitting a reading.</p>
          </div>}
      </div>
      <Readings readings={inventory.readings} reviewer={inventory.reviewer} endpoint={endpoint} save={save} />
      <div className="inventory-context">
        <div className="panel library">
          <div className="panel-heading"><h2>Site coverage</h2></div>
          {inventory.sites.length === 0 ? <p className="empty">Add your first operating site.</p> : <ul className="inventory-list">
            {inventory.sites.map((site, index) => {
              const months = inventory.coverage[index].months_without_approved_reading;
              return <li key={site.id}><strong>{site.name}</strong>
                <span>{countryNames.of(site.country)}{site.region && ` · ${site.region}`}</span>
                {months.length > 0 ? <small>Without an approved reading in closed months: {months
                  .map((month) => monthName.format(new Date(Date.UTC(year, month - 1, 1)))).join(', ')}</small>
                  : <small>{inventory.closed_months ? 'No gaps in closed months.' : 'No closed months in this reporting year.'}</small>}
              </li>;
            })}
          </ul>}
        </div>
        <div className="panel library">
          <div className="panel-heading"><h2>Reporting obligations · {year}</h2></div>
          {inventory.obligations.length === 0 ? <p className="empty">No reporting obligations recorded for this year.</p> :
            <ul className="inventory-list">{inventory.obligations.map((item) => <li key={item.id}><strong>{item.framework}</strong><span>{item.jurisdiction}</span></li>)}</ul>}
        </div>
      </div>
    </>}
  </>;
}

function ReadingEditor({ inventory, year, save }) {
  const [siteId, setSiteId] = useState(inventory.sites[0].id);
  const site = inventory.sites.find(({ id }) => id === siteId);
  const factors = inventory.factors.filter((factor) => factor.country === site.country && factor.factor_year <= year &&
    (!factor.region || factor.region.toLowerCase() === site.region.toLowerCase()));

  return <Editor title="Record electricity use" actionLabel="Submit for review"
    submit={({ month, ...body }) => save('/readings', { ...body, period: `${month}-01` })}>
    <label>Operating site<select name="site_id" value={siteId} onChange={(event) => setSiteId(event.target.value)} required>
      {inventory.sites.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <TextField label="Billing month" name="month" type="month" min={`${year}-01`} max={`${year}-12`} />
    <TextField label="Meter or account ID" name="meter" maxLength={160} />
    <TextField label="Electricity used (kWh)" name="kwh" type="number" min="0" step="0.000001" />
    <label>Grid factor<select key={siteId} name="factor_id" defaultValue="" required>
      <option value="" disabled>{factors.length ? 'Select a registered factor' : 'No matching factor. Register one above.'}</option>
      {factors.map((factor) => <option key={factor.id} value={factor.id}>
        {factor.factor_year} · {factor.region || countryNames.of(factor.country)} · {factor.source_title} ({factor.source_version})
      </option>)}
    </select></label>
    <label>Evidence document<select name="evidence_id" defaultValue="" required>
      <option value="" disabled>Choose a document</option>
      {inventory.documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
    </select></label>
    <TextField label="Evidence page" name="evidence_page" type="number" min={1} max={100000} defaultValue={1} />
  </Editor>;
}

function Readings({ readings, reviewer, endpoint, save }) {
  const [reviewing, setReviewing] = useState(null);
  const [error, setError] = useState('');

  async function review(id, approve) {
    setReviewing(id);
    setError('');
    try {
      await save(`/readings/${id}/decision`, { approve });
    } catch (exception) {
      setError(exception.message);
    } finally {
      setReviewing(null);
    }
  }

  return <div className="panel library inventory-readings">
    <div className="panel-heading"><h2>Electricity readings <span>{readings.length}</span></h2></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {readings.length === 0 ? <p className="empty">Submitted electricity readings will appear here.</p> :
      <div className="table-wrap"><table>
        <thead><tr>{['Month and site', 'Usage', 'Evidence and factor', 'Emissions', 'Review'].map((heading) => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{readings.map((row) => <tr key={row.id}>
          <th scope="row">{row.period.slice(0, 7)} · {row.site}<small>{row.meter}</small></th>
          <td>{number.format(row.kwh)} kWh</td>
          <td className="inventory-sources">
            <a href={`${endpoint}/evidence/${row.evidence_id}?page=${row.evidence_page}`} target="_blank" rel="noreferrer">
              {row.evidence_title} · p. {row.evidence_page} <ArrowUpRight size={13} />
            </a>
            <a href={row.source_url} target="_blank" rel="noreferrer">
              {row.source_title} · {row.source_version} <ArrowUpRight size={13} />
            </a>
            <small>{row.factor_year} · {number.format(row.factor)} kg CO₂e/kWh</small>
          </td>
          <td>{row.tco2e === null ? '—' : `${number.format(row.tco2e)} tCO₂e`}</td>
          <td><span className={`status status-${row.status}`}><span />{row.status}</span>
            {row.status === 'pending' && reviewer && <div className="reading-decisions">
              <button className="button secondary" type="button" disabled={reviewing !== null} onClick={() => review(row.id, false)}><X size={14} /> Reject</button>
              <button className="button primary" type="button" disabled={reviewing !== null} onClick={() => review(row.id, true)}><Check size={14} /> Approve</button>
            </div>}
            {row.reviewer && <small>{row.reviewer}</small>}
          </td>
        </tr>)}</tbody>
      </table></div>}
  </div>;
}
