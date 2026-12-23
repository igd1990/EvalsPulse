# Draft schema — ResearchDocument / DocumentChunk

Status: **implemented**. Migrations `20261208040000_research_kb` and `20261214190000_chat_kb_embeddings_traces`.  
Embeddings live as JSON on `DocumentChunk` until a Postgres/pgvector host swap.  
Target: extend current SQLite/Prisma model **without breaking** the feed (`Item` / labels / seen).

## Design principles

1. **Feed stays feed** — `Item` remains discovery metadata + abstract/snippet + labels.  
2. **KB is additive** — new tables for curated research docs and chunks.  
3. **Optional join** — a document *may* link to an existing `Item` (same arXiv abs URL / id).  
4. **Embeddings later** — design fields so Day 5 can add vectors (Postgres/pgvector) without reshaping chunk identity.  
5. **Week 1 P0** — arXiv papers (curated seed); news stays out of these tables.

---

## Proposed Prisma sketch

```prisma
/// Curated research document for chat KB (not the chronological feed row).
model ResearchDocument {
  id                 String   @id @default(cuid())
  /// Optional link to feed Item when the paper also appears in discovery.
  itemId             String?  @unique
  item               Item?    @relation(fields: [itemId], references: [id], onDelete: SetNull)

  /// Stable external keys (prefer arXiv id when present).
  arxivId            String?  // versionless, e.g. "2409.13740"
  doi                String?
  externalKey        String   // canonical key: arxiv:2409.13740 | doi:... | url:...
  version            String?  // arXiv version e.g. "v2", or content revision tag

  title              String
  authorsJson        String   @default("[]") // JSON string array
  abstract           String?
  year               Int?
  venue              String?
  primaryUrl         String   // abs page, DOI URL, or landing page
  pdfUrl             String?
  htmlUrl            String?

  sourceKind         String   // arxiv | manual | acl | openreview | other
  /// License / reuse posture for full text: open | restricted | unknown
  sourcePermission   String   @default("unknown")
  /// abstract_only | full_text | partial
  contentLevel       String   @default("abstract_only")

  ingestedAt         DateTime @default(now())
  updatedAt          DateTime @updatedAt
  /// Pipeline status: pending | extracted | chunked | failed
  ingestStatus       String   @default("pending")
  extractionQuality  String?  // high | medium | low | failed
  extractionNotes    String?
  contentHash        String?  // hash of normalized full text or abstract body

  tagsJson           String   @default("[]")
  chunks             DocumentChunk[]

  @@unique([externalKey])
  @@index([arxivId])
  @@index([doi])
  @@index([ingestedAt])
  @@index([ingestStatus])
}

model DocumentChunk {
  id                 String   @id @default(cuid())
  documentId         String
  document           ResearchDocument @relation(fields: [documentId], references: [id], onDelete: Cascade)

  chunkIndex         Int
  /// e.g. "3.2 Performance analysis" or "abstract"
  sectionPath        String?
  pageStart          Int?
  pageEnd            Int?
  text               String
  tokenCount         Int?
  contentHash        String
  /// Chunking recipe id/version for reproducibility
  chunkerVersion     String
  extractionQuality  String?  // inherited or per-chunk override
  createdAt          DateTime @default(now())

  /// Deferred until embeddings day — keep nullable placeholders or omit until Postgres.
  // embedding         Unsupported("vector")?
  // embeddingModel    String?

  @@unique([documentId, chunkIndex])
  @@index([documentId])
  @@index([contentHash])
}
```

### Required `Item` touch (non-breaking)

```prisma
model Item {
  // ... existing fields unchanged ...
  researchDocument ResearchDocument?
}
```

---

## Field notes

| Concern | Approach |
| --- | --- |
| Version | Store arXiv `version` separately; `externalKey` stays versionless so revisions update one document. |
| Ingestion timestamp | `ingestedAt` on document; chunk `createdAt` for rebuilds. |
| Source permissions | Explicit `sourcePermission` + `contentLevel`; refuse to chunk when `restricted` / unknown policy. |
| Extraction quality | Document-level default + optional per-chunk; drives retrieval confidence / UI badges later. |
| Join to feed | `itemId` optional — curated seed may exist before feed ingest, or vice versa. |
| News / secondary | Do **not** create `ResearchDocument` from Google News by default. Optional later: `aboutDocumentId` on a lightweight `SecondaryReport` or reuse feed `Item` only. |
| Duplicates | Enforce `externalKey` unique; normalize arXiv ids like adapters already do (`replace(/v\d+$/, "")`). |

---

## Compatibility with current types

| Existing | Relationship |
| --- | --- |
| `NormalizedItem` | Feed ingest DTO only; KB ingest should use a separate `NormalizedDocument` later. |
| `Item.summary` | Can seed `ResearchDocument.abstract` when linking; not a substitute for chunks. |
| Labels (`ItemLabel`) | Stay on feed items. Optional future: mirror taxonomy onto documents or query via `itemId`. |
| SQLite | Store text chunks in SQLite for early experiments; move to Postgres when adding vectors. |

---

## Day 2 decisions (recommended)

1. Ship a Prisma migration adding `ResearchDocument` + `DocumentChunk` **without** embedding columns.  
2. Seed the 20 papers from `research/seed-corpus-20.md` as `contentLevel=abstract_only` first (title/abstract/metadata), then backfill full text for arXiv HTML/PDF where permitted.  
3. Keep chunker in TypeScript initially (simple section/paragraph splits); introduce Python only if PDF quality demands it.  
4. Defer ACL/OpenReview source kinds until after arXiv full-text path works.
