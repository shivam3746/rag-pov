CREATE TABLE IF NOT EXISTS documents (
 id uuid PRIMARY KEY, tenant_id text NOT NULL, title text NOT NULL, owner_sub text NOT NULL,
 allowed_groups text[] NOT NULL, s3_key text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('pending','processing','ready','failed','retired')),
 current_version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_acl_idx ON documents(tenant_id,status);
CREATE TABLE IF NOT EXISTS feedback (
 id bigserial PRIMARY KEY, tenant_id text NOT NULL, actor text NOT NULL,
 rating integer NOT NULL CHECK(rating BETWEEN -1 AND 1), note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_events (
 id bigserial PRIMARY KEY, actor text NOT NULL, tenant_id text NOT NULL,
 action text NOT NULL, detail jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_tenant_time ON audit_events(tenant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
 requester text NOT NULL, question text NOT NULL, status text NOT NULL DEFAULT 'pending',
 reviewer text, created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS approvals_tenant_idx ON approvals(tenant_id,status);

-- Persistent short-term conversation memory (Aurora, no local database).
CREATE TABLE IF NOT EXISTS chat_messages (
 id bigserial PRIMARY KEY,
 tenant_id text NOT NULL,
 conversation_id uuid NOT NULL,
 role text NOT NULL CHECK(role IN ('user','assistant')),
 content text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_session_idx ON chat_messages(tenant_id,conversation_id,id DESC);

CREATE TABLE IF NOT EXISTS carbon_firms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id text NOT NULL,
 name text NOT NULL,
 registration_country text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id, name, registration_country)
);

CREATE TABLE IF NOT EXISTS carbon_sites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 firm_id uuid NOT NULL REFERENCES carbon_firms(id),
 name text NOT NULL,
 country text NOT NULL,
 region text NOT NULL,
 UNIQUE (firm_id, id),
 UNIQUE (firm_id, name)
);

CREATE TABLE IF NOT EXISTS carbon_obligations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 firm_id uuid NOT NULL REFERENCES carbon_firms(id),
 jurisdiction text NOT NULL,
 framework text NOT NULL,
 reporting_year integer NOT NULL,
 UNIQUE (firm_id, jurisdiction, framework, reporting_year)
);

CREATE TABLE IF NOT EXISTS carbon_factors (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 firm_id uuid NOT NULL REFERENCES carbon_firms(id),
 country text NOT NULL,
 region text NOT NULL DEFAULT '',
 factor_year integer NOT NULL,
 kg_co2e_per_kwh numeric(18,10) NOT NULL CHECK (kg_co2e_per_kwh >= 0),
 source_title text NOT NULL,
 source_url text NOT NULL,
 source_version text NOT NULL,
 UNIQUE (firm_id, id),
 UNIQUE (firm_id, country, region, factor_year, source_title, source_version)
);

CREATE TABLE IF NOT EXISTS carbon_evidence (
 document_id uuid PRIMARY KEY REFERENCES documents(id),
 firm_id uuid NOT NULL REFERENCES carbon_firms(id),
 UNIQUE (firm_id, document_id)
);

CREATE TABLE IF NOT EXISTS carbon_electricity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 firm_id uuid NOT NULL REFERENCES carbon_firms(id),
 site_id uuid NOT NULL,
 factor_id uuid NOT NULL,
 evidence_id uuid NOT NULL,
 evidence_page integer NOT NULL CHECK (evidence_page > 0),
 meter text NOT NULL,
 period date NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),
 kwh numeric(18,6) NOT NULL CHECK (kwh >= 0),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
 reviewer text,
 reviewed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (firm_id, site_id) REFERENCES carbon_sites(firm_id, id),
 FOREIGN KEY (firm_id, factor_id) REFERENCES carbon_factors(firm_id, id),
 FOREIGN KEY (firm_id, evidence_id) REFERENCES carbon_evidence(firm_id, document_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS carbon_electricity_active_period
 ON carbon_electricity(firm_id, site_id, period, lower(meter)) WHERE status <> 'rejected';
