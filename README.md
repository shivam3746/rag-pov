# TonneTrail

**Evidence-backed carbon reporting with RAG.**

TonneTrail combines retrieval-augmented generation (RAG) with an emissions inventory. A sustainability or finance team can find the utility bill behind a reported number, check which version of an emission factor was used, and export the approved calculation for review.

![Carbon inventory showing two operating sites, approved Scope 2 totals, and an electricity reading awaiting review](docs/images/carbon-inventory.png)

*Screenshots use a fictional company, sample invoices, and illustrative factors.*

## The reporting problem

A firm may have sites in several countries, electricity bills spread across folders, and emission factors that vary by location and year. The final spreadsheet can show a total, while the evidence and assumptions behind it take hours to reconstruct.

The app links the **firm, site, reporting month, bill page, factor version, and reviewer decision** in one workflow. The same inventory can support several reporting obligations. A team can maintain separate obligations by jurisdiction and year while reusing the underlying evidence.

## From electricity bill to reported emissions

1. **Onboard a firm.** Record its registration country or territory, then add operating sites in the countries where it uses electricity. Track reporting obligations separately by jurisdiction, framework, and year.
2. **Collect evidence.** Upload PDF, DOCX, TXT, or Markdown files through the document library. The app stores originals in S3 and indexes extracted passages for search.
3. **Prepare a reading.** Enter the billing month, meter, and usage in kWh. Link the reading to a document and page, then select a registered location-based factor with a published source and version.
4. **Review the inputs.** The app checks factor geography and prevents duplicate active site, meter, and month records. A reviewer approves or rejects the reading, and only approved readings contribute to totals.
5. **Export the inventory.** The CSV includes the calculation inputs, result, factor provenance, evidence reference, and reviewer record. The inventory also shows closed months without an approved reading.

For a synthetic July bill showing **12,400 kWh** and an illustrative factor of **0.72 kg CO₂e/kWh**, the calculation is **8.928 tCO₂e**. The reviewer can open the bill page and factor source directly from the reading.

## What RAG does in the workspace

Ask questions such as **“Which page of the July bill lists the Pune facility’s meter usage?”** or **“What does our Scope 2 guidance say about grid factors?”** The assistant retrieves relevant passages and uses them to produce a cited answer. If retrieval finds no supporting passages above the relevance threshold, the app returns a no-evidence response.

The inventory calculates location-based Scope 2 emissions in PostgreSQL using exact decimal inputs and `kWh × kg CO₂e/kWh ÷ 1,000`. Knowledge Chat is useful for reviewing documents and explaining methodology. The GHG Protocol Scope 2 Guidance provides the accounting context for purchased electricity. [GHG Protocol Scope 2 Guidance](https://ghgprotocol.org/scope-2-guidance)

![Knowledge Chat showing an answer with an expanded citation from a synthetic electricity bill](docs/images/evidence-chat.png)

## Architecture

```mermaid
flowchart LR
    UI["React workspace"] --> API["FastAPI"]
    UI -->|"Presigned upload"| S3["Amazon S3"]
    API -->|"Complete upload"| Worker["Python ingestion worker"]
    Worker -->|"Read and parse file"| S3
    Worker -->|"Embed chunks"| Titan["Titan Text Embeddings V2"]
    Worker -->|"Index chunks"| Pinecone["Pinecone"]
    API -->|"Run knowledge chat"| Graph["LangGraph"]
    Graph -->|"Embed question"| Titan
    Graph -->|"Retrieve relevant passages"| Pinecone
    Graph -->|"Generate cited answer"| Bedrock["Amazon Ergo via Bedrock"]
    API -->|"Inventory, reviews, audit, and chat history"| DB["PostgreSQL"]
```

| Layer | Technology | Role |
| --- | --- | --- |
| Frontend | React, Vite, Lucide | Inventory, evidence library, citations, approvals, and metrics |
| API | Python, FastAPI, Pydantic, Uvicorn | Validates requests and serves the production frontend build |
| Retrieval | LangGraph, Pinecone | Runs input checks, queries the vector index, and routes to generation or the no-evidence response |
| Model inference | Amazon Bedrock, Titan Text Embeddings V2, Amazon Ergo | Embeds documents and queries and generates answers grounded in retrieved passages |
| Document ingestion | Amazon S3, boto3, pypdf, python-docx | Handles presigned uploads, text extraction, chunking, and indexing |
| Persistence | PostgreSQL, psycopg | Stores inventory records, reviews, audit events, document metadata, and conversation history |
| Observability | Rius, optional | Traces pipeline stages with function inputs and outputs excluded |

## Run locally

Use Python 3.11+, Node.js 22.12+, and pnpm. You’ll also need a PostgreSQL database, an S3 bucket, access to the Bedrock models, and a Pinecone project.

From the repository root, create a Python environment and install the dependencies.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
```

On Windows PowerShell, activate the environment with `.\.venv\Scripts\Activate.ps1` and copy the configuration with `Copy-Item .env.example .env`.

Edit your local `.env` before continuing. [Example configuration](.env.example)

| Settings | What to configure |
| --- | --- |
| `DATABASE_URL` | Connection string for the project’s PostgreSQL database |
| `AWS_DEFAULT_REGION`, `BEDROCK_EMBED_MODEL`, `BEDROCK_CHAT_MODEL` | Region and model IDs that your AWS credentials can invoke. The app defaults to Titan Text Embeddings V2 and the US Amazon Ergo profile. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Set both for explicit credentials, or leave both empty to use boto3’s credential chain. |
| `S3_BUCKET_NAME`, `S3_BUCKET_REGION` | Bucket that the AWS identity can read from and write to. Set the bucket region separately if it differs from the Bedrock region. |
| `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_CLOUD`, `PINECONE_REGION` | Pinecone project and index configuration. Use a cosine index whose dimension matches `EMBED_DIMENSION`, which defaults to 1,024. |
| `RIUS_API_KEY`, `RIUS_DISABLED` | Optional tracing. Leave the key empty or set `RIUS_DISABLED=true` to disable it. |

For browser uploads, configure the S3 bucket’s CORS rules to allow `PUT` and the `Content-Type` header from the origin you use, such as `http://127.0.0.1:8000`.

```bash
python scripts/init_db.py
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend build
python -m uvicorn app.main:app --reload
```

Open [TonneTrail](http://127.0.0.1:8000/) to create a firm. The [interactive API docs](http://127.0.0.1:8000/api/docs) describe the inventory and document endpoints. For frontend development, leave FastAPI running and start Vite with `pnpm --dir frontend dev`. Vite proxies API requests to port 8000. Add the Vite origin to the bucket’s CORS configuration if you plan to upload files from it.

## Repository map

| Path | What lives there |
| --- | --- |
| [frontend/](frontend/) | React workspace and Vite build |
| [app/main.py](app/main.py) | Application entry point and document and chat APIs |
| [app/carbon.py](app/carbon.py) | Firm onboarding, sites, factors, readings, evidence links, and export |
| [app/graph.py](app/graph.py) | LangGraph retrieval and generation workflow |
| [worker/ingest.py](worker/ingest.py) | Document parsing, chunking, embedding, and indexing |
| [infra/schema.sql](infra/schema.sql) | PostgreSQL schema for the inventory and RAG application |
| [scripts/init_db.py](scripts/init_db.py) | Database initialization and schema verification |

## Current scope

- **Available today.** The pilot supports international firm and site records, manually entered electricity readings, manually registered factors, location-based Scope 2 calculations, evidence review, and a generic inventory CSV.
- **Reporting profiles.** The pilot records obligations by framework and year. Framework-specific filings, Scope 1 and Scope 3 inventories, market-based Scope 2, and automatic bill extraction are future work.
- **Workspace access.** The app currently runs with a shared demo identity. Use synthetic data in the demo. External onboarding needs sign-in and firm-level access control for both evidence and chat.
